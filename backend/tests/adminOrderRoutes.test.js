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

function authorizeAsAdmin() {
  pool.execute.mockResolvedValueOnce([
    [{ id: 1, name: 'Admin', email: 'admin@example.com', role: 'admin' }],
  ]);
}

describe('Administrator order lifecycle API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('denies a customer access to admin order routes', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 2, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    ]);

    const response = await request(app)
      .get('/api/admin/orders')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`);

    expect(response.status).toBe(403);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rejects moving an unpaid order into processing', async () => {
    authorizeAsAdmin();
    const connection = makeConnection();
    connection.execute.mockResolvedValueOnce([
      [{ id: 12, status: 'pending', payment_status: 'unpaid' }],
    ]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .patch('/api/admin/orders/12/status')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ status: 'processing' });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/paid orders/);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  test('requires carrier and tracking number to mark an order shipped', async () => {
    authorizeAsAdmin();

    const response = await request(app)
      .patch('/api/admin/orders/12/status')
      .set('Authorization', `Bearer ${'c'.repeat(43)}`)
      .send({ status: 'shipped' });

    expect(response.status).toBe(400);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('advances a paid order to shipped and records shipment activity', async () => {
    authorizeAsAdmin();
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([[{ id: 12, status: 'processing', payment_status: 'paid' }]])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .patch('/api/admin/orders/12/status')
      .set('Authorization', `Bearer ${'d'.repeat(43)}`)
      .send({ status: 'shipped', carrier: 'Parcel Co', trackingNumber: 'TRACK-12' });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      orderId: 12,
      status: 'shipped',
      carrier: 'Parcel Co',
      trackingNumber: 'TRACK-12',
    });
    expect(connection.execute.mock.calls[1][0]).toContain('tracking_number');
    expect(connection.execute.mock.calls[2][0]).toContain('order_activity');
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('rejects a refund transition that skips approval and processing', async () => {
    authorizeAsAdmin();
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([[{ id: 12, total_minor_units: 1000 }]])
      .mockResolvedValueOnce([
        [
          {
            id: 6,
            order_id: 12,
            payment_attempt_id: 44,
            status: 'requested',
            amount_minor_units: 1000,
          },
        ],
      ]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .patch('/api/admin/orders/12/refunds/6')
      .set('Authorization', `Bearer ${'e'.repeat(43)}`)
      .send({ status: 'refunded' });

    expect(response.status).toBe(409);
    expect(response.body.error).toContain('requested to refunded');
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.execute).toHaveBeenCalledTimes(2);
  });
});
