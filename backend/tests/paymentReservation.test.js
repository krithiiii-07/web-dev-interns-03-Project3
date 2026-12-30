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
    query: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

function authorizeCustomer() {
  pool.execute.mockResolvedValueOnce([
    [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
  ]);
}

function setPaymentEventQueries(connection, attempt) {
  connection.query
    .mockResolvedValueOnce([[{ order_id: attempt.order_id }]])
    .mockResolvedValueOnce([
      [
        {
          id: attempt.order_id,
          user_id: attempt.user_id,
          total_minor_units: attempt.total_minor_units,
          currency: attempt.order_currency,
          status: attempt.order_status,
        },
      ],
    ])
    .mockResolvedValueOnce([[attempt]])
    .mockResolvedValueOnce([{}])
    .mockResolvedValueOnce([{}])
    .mockResolvedValueOnce([{}])
    .mockResolvedValueOnce([{}]);
}

describe('Payment-driven inventory reservations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.MOCK_PAYMENT_ENABLED;
  });

  test('captures stock only after a successful payment event', async () => {
    authorizeCustomer();
    const connection = makeConnection();
    setPaymentEventQueries(connection, {
      id: 55,
      order_id: 101,
      user_id: 7,
      status: 'initiated',
      amount_minor_units: 1299,
      currency: 'INR',
      total_minor_units: 1299,
      order_currency: 'INR',
      order_status: 'pending',
    });
    connection.execute
      .mockResolvedValueOnce([[{ product_id: 2 }]])
      .mockResolvedValueOnce([[{ id: 2, stock_quantity: 1, reorder_threshold: 2, is_active: 1 }]])
      .mockResolvedValueOnce([
        [{ id: 5, product_id: 2, quantity: 1, expires_at: new Date(Date.now() + 60000) }],
      ])
      .mockResolvedValueOnce([[{ id: 2, stock_quantity: 1, reorder_threshold: 2, is_active: 1 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 10 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 11 }])
      .mockResolvedValueOnce([{ insertId: 12 }])
      .mockResolvedValueOnce([{ insertId: 13 }]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`)
      .send({ paymentAttemptId: 55, eventId: 'evt-success-1', status: 'succeeded' });

    expect(response.status).toBe(200);
    expect(connection.execute.mock.calls[3][0]).toContain('stock_quantity - ?');
    expect(connection.execute.mock.calls[4][0]).toContain('inventory_movements');
    expect(connection.query.mock.calls[4][0]).toContain('UPDATE payment_attempts');
    expect(connection.query.mock.calls[5][0]).toContain('UPDATE orders');
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('releases stock on failed payment without decrementing inventory', async () => {
    authorizeCustomer();
    const connection = makeConnection();
    setPaymentEventQueries(connection, {
      id: 56,
      order_id: 102,
      user_id: 7,
      status: 'pending',
      amount_minor_units: 1299,
      currency: 'INR',
      total_minor_units: 1299,
      order_currency: 'INR',
      order_status: 'pending',
    });
    connection.execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 1 }])
      .mockResolvedValueOnce([{ insertId: 2 }]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ paymentAttemptId: 56, eventId: 'evt-failed-1', status: 'failed' });

    expect(response.status).toBe(200);
    expect(connection.execute.mock.calls[0][0]).toContain('UPDATE stock_reservations');
    expect(connection.execute.mock.calls.some(([sql]) => sql.includes('stock_quantity - ?'))).toBe(
      false
    );
    expect(connection.query.mock.calls[4][0]).toContain('UPDATE payment_attempts');
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('does not mark an order paid when its stock reservation expired', async () => {
    authorizeCustomer();
    const connection = makeConnection();
    setPaymentEventQueries(connection, {
      id: 57,
      order_id: 103,
      user_id: 7,
      status: 'initiated',
      amount_minor_units: 1299,
      currency: 'INR',
      total_minor_units: 1299,
      order_currency: 'INR',
      order_status: 'pending',
    });
    connection.execute
      .mockResolvedValueOnce([[{ product_id: 2 }]])
      .mockResolvedValueOnce([[{ id: 2, stock_quantity: 1, reorder_threshold: 2, is_active: 1 }]])
      .mockResolvedValueOnce([
        [{ id: 6, product_id: 2, quantity: 1, expires_at: new Date(Date.now() - 1000) }],
      ])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 1 }])
      .mockResolvedValueOnce([{ insertId: 2 }])
      .mockResolvedValueOnce([{ insertId: 3 }]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'c'.repeat(43)}`)
      .send({ paymentAttemptId: 57, eventId: 'evt-expired-1', status: 'succeeded' });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/Out-of-order/);
    expect(
      connection.query.mock.calls.some(
        ([sql]) => sql.includes("payment_status = 'paid'") || sql.includes('SET payment_status = ?')
      )
    ).toBe(false);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('ignores a duplicate provider event without capturing stock twice', async () => {
    authorizeCustomer();
    const connection = makeConnection();
    connection.query
      .mockResolvedValueOnce([[{ order_id: 104 }]])
      .mockResolvedValueOnce([
        [{ id: 104, user_id: 7, total_minor_units: 1299, currency: 'INR', status: 'pending' }],
      ])
      .mockResolvedValueOnce([
        [
          {
            id: 58,
            order_id: 104,
            user_id: 7,
            status: 'initiated',
            amount_minor_units: 1299,
            currency: 'INR',
          },
        ],
      ])
      .mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'d'.repeat(43)}`)
      .send({ paymentAttemptId: 58, eventId: 'evt-duplicate', status: 'succeeded' });

    expect(response.status).toBe(200);
    expect(response.body.message).toMatch(/Duplicate event/);
    expect(connection.execute).not.toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.rollback).toHaveBeenCalledTimes(1);
  });

  test('ignores out-of-order events after the payment attempt is terminal', async () => {
    authorizeCustomer();
    const connection = makeConnection();
    connection.query
      .mockResolvedValueOnce([[{ order_id: 105 }]])
      .mockResolvedValueOnce([
        [{ id: 105, user_id: 7, total_minor_units: 1299, currency: 'INR', status: 'pending' }],
      ])
      .mockResolvedValueOnce([
        [
          {
            id: 59,
            order_id: 105,
            user_id: 7,
            status: 'failed',
            amount_minor_units: 1299,
            currency: 'INR',
          },
        ],
      ])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'e'.repeat(43)}`)
      .send({ paymentAttemptId: 59, eventId: 'evt-late-success', status: 'succeeded' });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/Out-of-order/);
    expect(connection.execute).not.toHaveBeenCalled();
    expect(connection.query.mock.calls[4][0]).toContain('ignored_reason');
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('disables the mock payment simulator in production', async () => {
    process.env.NODE_ENV = 'production';
    authorizeCustomer();

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'f'.repeat(43)}`)
      .send({ paymentAttemptId: 60, eventId: 'evt-prod', status: 'succeeded' });

    expect(response.status).toBe(404);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });
});

describe('Mock payment event validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.MOCK_PAYMENT_ENABLED;
  });

  function authorize() {
    pool.execute.mockResolvedValueOnce([
      [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    ]);
  }

  test.each([
    [{ paymentAttemptId: 0, eventId: 'evt-1', status: 'succeeded' }],
    [{ paymentAttemptId: -1, eventId: 'evt-2', status: 'succeeded' }],
    [{ paymentAttemptId: 55, eventId: '', status: 'succeeded' }],
    [{ paymentAttemptId: 55, eventId: 'evt-3', status: 'pending' }],
    [{ paymentAttemptId: 55, eventId: 'evt-4', status: 'unknown' }],
    [{ paymentAttemptId: 1.5, eventId: 'evt-5', status: 'failed' }],
  ])('rejects invalid payment event data: %j', async (payload) => {
    authorize();

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'d'.repeat(43)}`)
      .send(payload);

    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/Invalid payment event/);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('does not allow a customer to confirm another customer payment', async () => {
    authorize();

    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest
        .fn()
        .mockResolvedValueOnce([[{ order_id: 101 }]])
        .mockResolvedValueOnce([
          [{ id: 101, user_id: 99, total_minor_units: 1299, currency: 'INR', status: 'pending' }],
        ]),
      commit: jest.fn(),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'e'.repeat(43)}`)
      .send({ paymentAttemptId: 55, eventId: 'evt-owner-check', status: 'succeeded' });

    expect(response.status).toBe(404);
    expect(response.body.message).toMatch(/not found/i);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['amount', 999, 'INR'],
    ['currency', 1299, 'USD'],
  ])('ignores a payment with mismatched %s', async (_type, amount, currency) => {
    authorize();

    const connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest
        .fn()
        .mockResolvedValueOnce([[{ order_id: 101 }]])
        .mockResolvedValueOnce([
          [{ id: 101, user_id: 7, total_minor_units: 1299, currency: 'INR', status: 'pending' }],
        ])
        .mockResolvedValueOnce([
          [{
            id: 55,
            order_id: 101,
            user_id: 7,
            status: 'initiated',
            amount_minor_units: amount,
            currency,
          }],
        ])
        .mockResolvedValueOnce([{ insertId: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
      execute: jest.fn(),
      commit: jest.fn().mockResolvedValue(undefined),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
    };
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/payments/mock-confirm')
      .set('Authorization', `Bearer ${'f'.repeat(43)}`)
      .send({ paymentAttemptId: 55, eventId: `evt-mismatch-${_type}`, status: 'succeeded' });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/Out-of-order/);
    expect(connection.query.mock.calls[4][0]).toContain('processing_status');
    expect(connection.execute).not.toHaveBeenCalled();
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});
