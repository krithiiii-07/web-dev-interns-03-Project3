jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

function makeConnection() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('Administrator inventory API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('denies a customer access to inventory', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 3, name: 'Customer', email: 'c@example.com', role: 'customer' }],
    ]);

    const response = await request(app)
      .get('/api/admin/inventory')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`);

    expect(response.status).toBe(403);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });

  test('refreshes alerts for existing low-stock active products before listing them', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([
        [{ product_id: 12, sku: 'MUG-12', name: 'Mug', stock_quantity: 2, reorder_threshold: 5 }],
      ]);

    const response = await request(app)
      .get('/api/admin/inventory/alerts')
      .set('Authorization', `Bearer ${'g'.repeat(43)}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(pool.execute.mock.calls[1][0]).toContain('INSERT INTO low_stock_alerts');
    expect(pool.execute.mock.calls[1][0]).toContain('stock_quantity <= reorder_threshold');
    expect(pool.execute.mock.calls[2][0]).toContain('UPDATE low_stock_alerts');
  });

  test('requires a reason and valid action for stock adjustments', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const response = await request(app)
      .post('/api/admin/inventory/12/adjustments')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ action: 'remove', quantity: 1 });

    expect(response.status).toBe(400);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('records an add adjustment and synchronizes the low-stock alert atomically', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [
          {
            id: 12,
            sku: 'MUG-12',
            name: 'Mug',
            stock_quantity: 3,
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
      .post('/api/admin/inventory/12/adjustments')
      .set('Authorization', `Bearer ${'c'.repeat(43)}`)
      .send({ action: 'add', quantity: 4, reason: 'Supplier delivery' });

    expect(response.status).toBe(200);
    expect(response.body.data.stockQuantity).toBe(7);
    expect(connection.execute.mock.calls[3][0]).toContain('inventory_movements');
    expect(connection.execute.mock.calls[3][1]).toEqual([12, 1, 'restock', 4, 'Supplier delivery']);
    expect(connection.execute.mock.calls[4][0]).toContain('low_stock_alerts');
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects removing stock reserved by active orders', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [
          {
            id: 12,
            sku: 'MUG-12',
            name: 'Mug',
            stock_quantity: 3,
            reorder_threshold: 1,
            is_active: 1,
          },
        ],
      ])
      .mockResolvedValueOnce([[{ quantity: 2 }]]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/admin/inventory/12/adjustments')
      .set('Authorization', `Bearer ${'d'.repeat(43)}`)
      .send({ action: 'remove', quantity: 2, reason: 'Damage' });

    expect(response.status).toBe(409);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.execute).toHaveBeenCalledTimes(2);
  });

  test('updates a threshold and evaluates an alert in the same transaction', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 1, name: 'Admin', email: 'a@example.com', role: 'admin' }],
    ]);
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([[{ id: 12, stock_quantity: 2, reorder_threshold: 1, is_active: 1 }]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .patch('/api/admin/inventory/12/threshold')
      .set('Authorization', `Bearer ${'e'.repeat(43)}`)
      .send({ reorderThreshold: 4 });

    expect(response.status).toBe(200);
    expect(connection.execute.mock.calls[2][0]).toContain('low_stock_alerts');
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });
});
