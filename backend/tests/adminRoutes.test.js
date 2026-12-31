jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

function makeConnection(results = []) {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
    results,
  };
}

describe('Administrator catalog API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('denies a customer before opening a database transaction', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 4, name: 'Customer', email: 'c@example.com', role: 'customer' }],
    ]);

    const response = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ name: 'New Product', categoryId: 1, priceMinorUnits: 1299 });

    expect(response.status).toBe(403);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('allows an administrator to create a product and records opening stock', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ insertId: 15 }])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${'c'.repeat(43)}`)
      .send({ name: 'Desk Lamp', categoryId: 2, priceMinorUnits: 1299, stockQuantity: 6 });

    expect(response.status).toBe(201);
    expect(response.body.data.id).toBe(15);
    expect(connection.execute).toHaveBeenCalledTimes(3);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects fractional minor-unit prices', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);

    const response = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${'d'.repeat(43)}`)
      .send({ name: 'Desk Lamp', categoryId: 2, priceMinorUnits: 12.5 });

    expect(response.status).toBe(400);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('returns a conflict for a duplicate SKU', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${'h'.repeat(43)}`)
      .send({ name: 'Desk Lamp', sku: 'LAMP-01', categoryId: 2, priceMinorUnits: 1299 });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/SKU is already assigned/);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
  });

  test('records a stock adjustment atomically with the new stock count', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [
          {
            id: 15,
            sku: 'LAMP-15',
            name: 'Lamp',
            stock_quantity: 4,
            reorder_threshold: 5,
            is_active: 1,
          },
        ],
      ])
      .mockResolvedValueOnce([[{ reserved_quantity: 1 }]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .patch('/api/admin/products/15/stock')
      .set('Authorization', `Bearer ${'e'.repeat(43)}`)
      .send({ stockQuantity: 9, note: 'Restocked' });

    expect(response.status).toBe(200);
    expect(response.body.data.quantityDelta).toBe(5);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.rollback).not.toHaveBeenCalled();
  });

  test('rejects legacy stock corrections without a reason', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);

    const response = await request(app)
      .patch('/api/admin/products/15/stock')
      .set('Authorization', `Bearer ${'f'.repeat(43)}`)
      .send({ stockQuantity: 9 });

    expect(response.status).toBe(400);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });
});

describe('Server-side product price validation', () => {
  beforeEach(() => jest.clearAllMocks());

  const token = 'p'.repeat(43);

  async function createProduct(priceMinorUnits) {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'admin@example.com', role: 'admin' }],
      [],
    ]);

    return request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Price Test Product',
        categoryId: 1,
        priceMinorUnits,
      });
  }

  test.each([
    -1,
    10000000000,
    12.5,
    '1299',
    null,
    NaN,
  ])('rejects invalid price value: %s', async (price) => {
    const response = await createProduct(price);

    expect(response.status).toBe(400);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('accepts zero as a valid price boundary', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ insertId: 20 }])
      .mockResolvedValueOnce([{}]);

    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await createProduct(0);

    expect(response.status).toBe(201);
    expect(response.body.data.priceMinorUnits).toBe(0);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('accepts the maximum supported price', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ insertId: 21 }])
      .mockResolvedValueOnce([{}]);

    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await createProduct(9999999999);

    expect(response.status).toBe(201);
    expect(response.body.data.priceMinorUnits).toBe(9999999999);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });
});


describe('Administrator authentication security', () => {
  beforeEach(() => jest.clearAllMocks());

  test('rejects admin requests without a token', async () => {
    const response = await request(app)
      .post('/api/admin/products')
      .send({
        name: 'Unauthorized Product',
        categoryId: 1,
        priceMinorUnits: 1299,
      });

    expect(response.status).toBe(401);
    expect(pool.execute).not.toHaveBeenCalled();
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rejects malformed tokens on admin routes', async () => {
    const response = await request(app)
      .post('/api/admin/products')
      .set('Authorization', 'Bearer invalid token')
      .send({
        name: 'Unauthorized Product',
        categoryId: 1,
        priceMinorUnits: 1299,
      });

    expect(response.status).toBe(401);
    expect(pool.execute).not.toHaveBeenCalled();
    expect(pool.getConnection).not.toHaveBeenCalled();
  });
});
