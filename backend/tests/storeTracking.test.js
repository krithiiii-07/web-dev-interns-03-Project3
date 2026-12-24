jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

const customerToken = 't'.repeat(43);

function authenticateCustomer() {
  pool.execute.mockResolvedValueOnce([
    [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
  ]);
}

describe('Customer order tracking API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('lists only the authenticated customer orders', async () => {
    authenticateCustomer();

    pool.execute
      .mockResolvedValueOnce([[
        { id: 21, order_number: 'ORD-021', status: 'shipped', payment_status: 'paid' },
      ]])
      .mockResolvedValueOnce([[
        { status: 'shipped', description: 'Package dispatched', location: 'Chennai' },
      ]]);

    const response = await request(app)
      .get('/api/store/orders/tracking')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].order_number).toBe('ORD-021');
    expect(response.body.data[0].trackingEvents).toHaveLength(1);
  });

  test('returns the authenticated customer order timeline', async () => {
    authenticateCustomer();

    pool.execute
      .mockResolvedValueOnce([[
        { id: 21, order_number: 'ORD-021', status: 'shipped', payment_status: 'paid' },
      ]])
      .mockResolvedValueOnce([[
        { status: 'processing', description: 'Order packed', location: 'Warehouse' },
        { status: 'shipped', description: 'Package dispatched', location: 'Chennai' },
      ]]);

    const response = await request(app)
      .get('/api/store/orders/21/tracking')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data.order_number).toBe('ORD-021');
    expect(response.body.data.trackingEvents).toHaveLength(2);
  });

  test('does not expose another customer order', async () => {
    authenticateCustomer();
    pool.execute.mockResolvedValueOnce([[]]);

    const response = await request(app)
      .get('/api/store/orders/99/tracking')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(404);
    expect(pool.execute).toHaveBeenCalledTimes(2);
  });

  test('rejects an invalid order ID', async () => {
    authenticateCustomer();

    const response = await request(app)
      .get('/api/store/orders/invalid/tracking')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(400);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });
});
