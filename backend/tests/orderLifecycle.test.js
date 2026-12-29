jest.mock('../src/config/db', () => ({
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
const { changeOrderStatus } = require('../src/services/orderLifecycle');

function mockConnection(order, items = []) {
  const connection = {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };

  connection.execute
    .mockResolvedValueOnce([[order], []])
    .mockResolvedValueOnce([items, []]);

  pool.getConnection.mockResolvedValueOnce(connection);
  return connection;
}

describe('Order lifecycle service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('cancels an unpaid order and restores stock', async () => {
    const connection = mockConnection(
      {
        id: 10,
        order_number: 'ORD-TEST-10',
        user_id: 5,
        status: 'pending',
        payment_status: 'unpaid',
      },
      [{ product_id: 3, quantity: 2 }]
    );

    connection.execute
      .mockResolvedValueOnce([{}, []])
      .mockResolvedValueOnce([{}, []])
      .mockResolvedValueOnce([{}, []])
      .mockResolvedValueOnce([{}, []]);

    const result = await changeOrderStatus({
      orderId: 10,
      newStatus: 'cancelled',
      actorUserId: 5,
      customerUserId: 5,
    });

    expect(result.status).toBe('cancelled');
    expect(connection.execute).toHaveBeenCalledTimes(6);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects cancellation when payment is already paid', async () => {
    const connection = mockConnection({
      id: 11,
      order_number: 'ORD-TEST-11',
      user_id: 5,
      status: 'confirmed',
      payment_status: 'paid',
    });

    await expect(
      changeOrderStatus({
        orderId: 11,
        newStatus: 'cancelled',
        actorUserId: 5,
        customerUserId: 5,
      })
    ).rejects.toThrow('Only unpaid or failed-payment orders can be cancelled');

    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('rejects an invalid order status transition', async () => {
    const connection = mockConnection({
      id: 12,
      order_number: 'ORD-TEST-12',
      user_id: 5,
      status: 'delivered',
      payment_status: 'paid',
    });

    await expect(
      changeOrderStatus({
        orderId: 12,
        newStatus: 'processing',
        actorUserId: 1,
      })
    ).rejects.toThrow('Cannot change order status');

    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.commit).not.toHaveBeenCalled();
  });

  test('returns 404 when the order does not exist', async () => {
    const connection = mockConnection(null);

    connection.execute.mockReset();
    connection.execute.mockResolvedValueOnce([[], []]);

    await expect(
      changeOrderStatus({
        orderId: 999,
        newStatus: 'cancelled',
        actorUserId: 1,
      })
    ).rejects.toThrow('Order not found');

    expect(connection.rollback).toHaveBeenCalledTimes(1);
  });
});
