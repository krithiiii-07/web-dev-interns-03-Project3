jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
}));

const bcrypt = require('bcryptjs');
const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

describe('Authentication API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('registers a customer and returns an expiring session', async () => {
    pool.execute.mockResolvedValueOnce([{ insertId: 7 }]).mockResolvedValueOnce([{}]);

    const response = await request(app).post('/api/auth/register').send({
      name: 'Test Customer',
      email: 'CUSTOMER@example.com',
      password: 'strongpass1',
      role: 'admin',
    });

    expect(response.status).toBe(201);
    expect(response.body.data.user.role).toBe('customer');
    expect(response.body.data.token).toHaveLength(43);
    expect(response.body.data.expiresAt).toBeTruthy();
    expect(pool.execute.mock.calls[0][0]).toContain("'customer'");
  });

  test('rejects invalid registration without writing to the database', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ name: 'A', email: 'not-an-email', password: 'short' });

    expect(response.status).toBe(400);
    expect(pool.execute).not.toHaveBeenCalled();
  });

  test('reports duplicate email addresses as a conflict', async () => {
    pool.execute.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });

    const response = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Test Customer', email: 'customer@example.com', password: 'strongpass1' });

    expect(response.status).toBe(409);
  });

  test('creates a session for valid credentials', async () => {
    const passwordHash = await bcrypt.hash('strongpass1', 4);
    pool.execute
      .mockResolvedValueOnce([
        [
          {
            id: 8,
            name: 'Demo Admin',
            email: 'admin@example.com',
            password_hash: passwordHash,
            role: 'admin',
          },
        ],
      ])
      .mockResolvedValueOnce([{}]);

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ADMIN@example.com', password: 'strongpass1' });

    expect(response.status).toBe(200);
    expect(response.body.data.user.role).toBe('admin');
    expect(response.body.data.user.password_hash).toBeUndefined();
    expect(response.body.data.token).toHaveLength(43);
  });

  test('rejects invalid credentials with a generic error', async () => {
    pool.execute.mockResolvedValueOnce([[]]);

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer@example.com', password: 'wrongpass' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Invalid email or password');
  });

  test('revokes the active session on logout', async () => {
    pool.execute
      .mockResolvedValueOnce([
        [
          {
            id: 7,
            name: 'Test Customer',
            email: 'customer@example.com',
            role: 'customer',
          },
        ],
      ])
      .mockResolvedValueOnce([{}]);

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`);

    expect(response.status).toBe(204);
    expect(pool.execute.mock.calls[1][0]).toContain('revoked_at');
  });

  test('returns the current user for a valid session', async () => {
    pool.execute.mockResolvedValueOnce([
      [
        {
          id: 8,
          name: 'Demo Admin',
          email: 'admin@example.com',
          role: 'admin',
        },
      ],
    ]);

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${'f'.repeat(43)}`);

    expect(response.status).toBe(200);
    expect(response.body.data.user).toEqual({
      id: 8,
      name: 'Demo Admin',
      email: 'admin@example.com',
      role: 'admin',
    });
  });
});


describe('Authentication security checks', () => {
  beforeEach(() => jest.clearAllMocks());

  test('rejects requests without an authorization header', async () => {
    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Authentication required');
    expect(pool.execute).not.toHaveBeenCalled();
  });

  test.each([
    'Basic abc123',
    'Bearer',
    'Bearer invalid token',
    'Bearer token@123',
    'bearer abc123',
  ])('rejects malformed authorization header: %s', async (authorization) => {
    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', authorization);

    expect(response.status).toBe(401);
    expect(pool.execute).not.toHaveBeenCalled();
  });

  test('rejects an invalid or expired session', async () => {
    pool.execute.mockResolvedValueOnce([[]]);

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${'x'.repeat(43)}`);

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('Invalid or expired session');

    const query = pool.execute.mock.calls[0][0];
    expect(query).toContain('revoked_at IS NULL');
    expect(query).toContain('expires_at > CURRENT_TIMESTAMP');
  });

  test('returns an error when session verification fails in the database', async () => {
    pool.execute.mockRejectedValueOnce(new Error('Database unavailable'));

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${'z'.repeat(43)}`);

    expect(response.status).toBe(500);
    expect(response.body.error).toBe('Unable to authenticate request');
  });
});
