jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

describe('Payment initiation reservation guard', () => {
  beforeEach(() => jest.clearAllMocks());

  test('rejects payment retry after the stock reservation has expired', async () => {
    pool.execute.mockResolvedValueOnce([
      [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    ]);
    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest
        .fn()
        .mockResolvedValueOnce([
          [
            {
              id: 81,
              user_id: 7,
              status: 'pending',
              payment_status: 'failed',
              total_minor_units: 1299,
              currency: 'INR',
            },
          ],
        ])
        .mockResolvedValueOnce([[{ product_id: 4 }]])
        .mockResolvedValueOnce([[{ id: 4 }]])
        .mockResolvedValueOnce([[]]),
      commit: jest.fn().mockResolvedValue(undefined),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`)
      .send({ orderId: 81 });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/reservation expired/);
    expect(connection.query).toHaveBeenCalledTimes(4);
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.rollback).toHaveBeenCalledTimes(1);
  });
});

describe('Payment initiation validation', () => {
  beforeEach(() => jest.clearAllMocks());

  function authorize() {
    pool.execute.mockResolvedValueOnce([
      [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    ]);
  }

  test.each([0, -1, 1.5, 'invalid'])(
    'rejects invalid order ID: %s',
    async (orderId) => {
      authorize();

      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${'a'.repeat(43)}`)
        .send({ orderId });

      expect(response.status).toBe(400);
      expect(pool.getConnection).not.toHaveBeenCalled();
    }
  );

  test('rejects an order that does not belong to the customer', async () => {
    authorize();

    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValueOnce([[]]),
      commit: jest.fn(),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ orderId: 81 });

    expect(response.status).toBe(404);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects payment initiation for an already-paid order', async () => {
    authorize();

    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValueOnce([
        [{ id: 81, user_id: 7, payment_status: 'paid' }],
      ]),
      commit: jest.fn(),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${'c'.repeat(43)}`)
      .send({ orderId: 81 });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/already paid/i);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});
