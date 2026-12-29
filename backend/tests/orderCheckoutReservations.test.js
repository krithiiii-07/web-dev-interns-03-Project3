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

function authorizeCustomer() {
  pool.execute.mockResolvedValue([
    [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    [],
  ]);
}

function checkoutConnection(reservedQuantity) {
  const connection = makeConnection();
  connection.execute
    .mockResolvedValueOnce([[{ id: 5 }]])
    .mockResolvedValueOnce([[{ id: 11 }]])
    .mockResolvedValueOnce([
      [
        {
          product_id: 3,
          quantity: 1,
          name: 'Desk Lamp',
          description: 'Adjustable lamp',
          price_minor_units: 500,
          stock_quantity: 1,
          is_active: 1,
        },
      ],
    ])
    .mockResolvedValueOnce([{ insertId: 90 }])
    .mockResolvedValueOnce([{ insertId: 1 }])
    .mockResolvedValueOnce([{ insertId: 2 }])
    .mockResolvedValueOnce([
      [
        {
          id: 3,
          sku: 'LAMP-03',
          name: 'Desk Lamp',
          stock_quantity: 1,
          reorder_threshold: 2,
          is_active: 1,
        },
      ],
    ])
    .mockResolvedValueOnce(reservedQuantity ? [[{ quantity: reservedQuantity }]] : [[]]);
  if (reservedQuantity === 0) {
    connection.execute
      .mockResolvedValueOnce([{ insertId: 4 }])
      .mockResolvedValueOnce([{ insertId: 5 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);
  }
  return connection;
}

describe('Checkout stock reservations', () => {
  beforeEach(() => jest.clearAllMocks());

  test('creates order snapshots and a timed reservation without decrementing stock', async () => {
    authorizeCustomer();
    const connection = checkoutConnection(0);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/orders/checkout')
      .set('Authorization', `Bearer ${'a'.repeat(43)}`)
      .send({ shippingAddressId: 5, price: 1, totalMinorUnits: 1, paid: true });

    expect(response.status).toBe(201);
    expect(response.body.data.totalMinorUnits).toBe(500);
    expect(response.body.data.reservationExpiresAt).toBeTruthy();
    expect(
      connection.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO stock_reservations'))
    ).toBe(true);
    expect(
      connection.execute.mock.calls.some(([sql]) =>
        sql.includes('UPDATE products SET stock_quantity = stock_quantity -')
      )
    ).toBe(false);
    expect(
      connection.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO inventory_movements'))
    ).toBe(false);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('rejects an item reserved by another order and rolls back the new order', async () => {
    authorizeCustomer();
    const connection = checkoutConnection(1);
    pool.getConnection.mockResolvedValueOnce(connection);

    const response = await request(app)
      .post('/api/orders/checkout')
      .set('Authorization', `Bearer ${'b'.repeat(43)}`)
      .send({ shippingAddressId: 5 });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/Insufficient available stock/);
    expect(
      connection.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO stock_reservations'))
    ).toBe(false);
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.commit).not.toHaveBeenCalled();
  });
});



