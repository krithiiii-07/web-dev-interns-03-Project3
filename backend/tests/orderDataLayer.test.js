jest.mock('../src/config/db', () => ({
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
const { createOrder } = require('../src/services/orderDataLayer');

function makeConnection() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

function validOrder(overrides = {}) {
  return {
    userId: 7,
    shippingAddressId: 12,
    billingAddressId: null,
    currency: 'INR',
    discountMinorUnits: 300,
    taxMinorUnits: 100,
    shippingMinorUnits: 50,
    totalMinorUnits: 1,
    items: [
      {
        productId: 4,
        nameSnapshot: 'Desk Lamp',
        descriptionSnapshot: 'Adjustable task light',
        skuSnapshot: 'LAMP-04',
        quantity: 2,
        unitPriceMinorUnits: 1299,
      },
      {
        productId: 9,
        nameSnapshot: 'Notebook',
        descriptionSnapshot: null,
        quantity: 1,
        unitPriceMinorUnits: 500,
      },
    ],
    ...overrides,
  };
}

describe('Order data layer', () => {
  beforeEach(() => jest.clearAllMocks());

  test('calculates totals from integer item snapshots and commits order plus items', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ insertId: 81 }])
      .mockResolvedValueOnce([{}])
      .mockResolvedValueOnce([{}]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const result = await createOrder(validOrder());

    expect(result.id).toBe(81);
    expect(result.subtotalMinorUnits).toBe(3098);
    expect(result.totalMinorUnits).toBe(2948);
    expect(result.paymentStatus).toBe('unpaid');
    expect(result.items[0].lineTotalMinorUnits).toBe(2598);
    expect(connection.execute.mock.calls[0][0]).toContain('payment_status');
    expect(connection.execute.mock.calls[0][1]).toEqual([
      result.orderNumber,
      7,
      12,
      null,
      'INR',
      3098,
      300,
      100,
      50,
      2948,
    ]);
    expect(connection.execute.mock.calls[1][0]).toContain('description_snapshot');
    expect(connection.execute.mock.calls[1][1]).toEqual([
      81,
      4,
      'Desk Lamp',
      'Adjustable task light',
      'LAMP-04',
      2,
      1299,
    ]);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects fractional minor-unit prices before acquiring a connection', async () => {
    const order = validOrder();
    order.items[0].unitPriceMinorUnits = 12.5;

    await expect(createOrder(order)).rejects.toThrow(
      'unitPriceMinorUnits must be a non-negative safe integer'
    );
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rejects empty orders and discounts above subtotal', async () => {
    await expect(createOrder(validOrder({ items: [] }))).rejects.toThrow(
      'At least one order item is required'
    );
    await expect(createOrder(validOrder({ discountMinorUnits: 3099 }))).rejects.toThrow(
      'discountMinorUnits cannot exceed the order subtotal'
    );
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rolls back the order if an item snapshot insert fails', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ insertId: 82 }])
      .mockRejectedValueOnce(new Error('item insert failed'));
    pool.getConnection.mockResolvedValueOnce(connection);

    await expect(createOrder(validOrder())).rejects.toThrow('item insert failed');
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});
