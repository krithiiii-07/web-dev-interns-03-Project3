jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const pool = require('../src/config/db');
const { hashToken } = require('../src/middleware/auth');
const cartRoutes = require('../src/routes/cartRoutes');

const app = express();
app.use(express.json());
app.use('/api/cart', cartRoutes);

const token = 'cart-test-token';
const userId = 7;

async function authenticate() {
  pool.execute.mockResolvedValueOnce([[
    {
      token_hash: hashToken(token),
      id: userId,
      name: 'Test Customer',
      email: 'customer@example.com',
      role: 'customer'
    }
  ], []]);
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Cart API', () => {
  test('rejects unauthenticated requests', async () => {
    const response = await request(app).get('/api/cart');
    expect(response.status).toBe(401);
  });

  test('rejects invalid quantity', async () => {
    await authenticate();

    const response = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: 1, quantity: 0 });

    expect(response.status).toBe(400);
  });

  test('rejects quantities above the allowed limit', async () => {
    await authenticate();

    const response = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: 1, quantity: 100 });

    expect(response.status).toBe(400);
  });

  test('rejects adding an out-of-stock product', async () => {
    await authenticate();

    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(),
      commit: jest.fn().mockResolvedValue(),
      rollback: jest.fn().mockResolvedValue(),
      release: jest.fn(),
      execute: jest.fn().mockResolvedValueOnce([[
        { id: 1, stock_quantity: 0, is_active: 1 }
      ], []])
    };

    pool.getConnection.mockResolvedValue(connection);

    const response = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: 1, quantity: 1 });

    expect(response.status).toBe(409);
    expect(connection.execute).toHaveBeenCalledTimes(1);
  });

  test('scopes cart item deletion to the authenticated user', async () => {
    await authenticate();
    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }, []]);

    const response = await request(app)
      .delete('/api/cart/items/55')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(204);
    expect(pool.execute).toHaveBeenLastCalledWith(
      expect.stringContaining('c.user_id = ?'),
      [userId, 55]
    );
  });
});
