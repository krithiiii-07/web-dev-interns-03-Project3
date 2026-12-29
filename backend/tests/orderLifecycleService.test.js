jest.mock('../src/config/db', () => ({}));

const { cancelOrder, requestRefund } = require('../src/services/orderLifecycleService');

function makeConnection() {
  return {
    execute: jest.fn(),
  };
}

describe('Order cancellation and refund request service', () => {
  test('rejects cancellation after shipment without changing state', async () => {
    const connection = makeConnection();
    connection.execute.mockResolvedValueOnce([
      [{ id: 8, status: 'shipped', payment_status: 'paid' }],
    ]);

    const result = await cancelOrder(connection, {
      orderId: 8,
      actorUserId: 2,
      ownerUserId: 2,
      reason: 'Changed my mind',
    });

    expect(result).toEqual({ error: 'Only unshipped orders can be cancelled', status: 409 });
    expect(connection.execute).toHaveBeenCalledTimes(1);
  });

  test('cancels a paid unshipped order, restores stock, records movement, and requests a refund', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [{ id: 9, status: 'processing', payment_status: 'paid', total_minor_units: 1299 }],
      ])
      .mockResolvedValueOnce([[{ product_id: 3, quantity: 1 }]])
      .mockResolvedValueOnce([[{ id: 3, stock_quantity: 4, reorder_threshold: 5, is_active: 1 }]])
      .mockResolvedValueOnce([{ affectedRows: 0 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ id: 17 }]])
      .mockResolvedValueOnce([{ insertId: 22 }])
      .mockResolvedValueOnce([{ insertId: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 2 }]);

    const result = await cancelOrder(connection, {
      orderId: 9,
      actorUserId: 2,
      ownerUserId: 2,
      reason: 'Customer cancellation',
    });

    expect(result.data).toEqual({ orderId: 9, status: 'cancelled', refundId: 22 });
    expect(connection.execute.mock.calls[4][0]).toContain('stock_quantity + ?');
    expect(connection.execute.mock.calls[5][0]).toContain('inventory_movements');
    expect(connection.execute.mock.calls[8][0]).toContain("'requested'");
    expect(connection.execute.mock.calls[8][1]).toEqual([17, 1299, 'Customer cancellation', 2]);
    expect(connection.execute.mock.calls[9][1][2]).toBe('refund_requested');
    expect(connection.execute.mock.calls[10][0]).toContain("status = 'cancelled'");
  });

  test('creates a server-bounded refund request from the paid order total', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [{ id: 10, status: 'delivered', payment_status: 'paid', total_minor_units: 2500 }],
      ])
      .mockResolvedValueOnce([[{ id: 18 }]])
      .mockResolvedValueOnce([[{ total: 500 }]])
      .mockResolvedValueOnce([{ insertId: 23 }])
      .mockResolvedValueOnce([{ insertId: 1 }]);

    const result = await requestRefund(connection, {
      orderId: 10,
      userId: 4,
      reason: 'Damaged item',
    });

    expect(result.data).toEqual({ refundId: 23, amountMinorUnits: 2000, status: 'requested' });
    expect(connection.execute.mock.calls[3][1]).toEqual([18, 2000, 'Damaged item', 4]);
  });

  test('rejects refund amounts above the remaining paid balance', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([
        [{ id: 10, status: 'delivered', payment_status: 'paid', total_minor_units: 2500 }],
      ])
      .mockResolvedValueOnce([[{ id: 18 }]])
      .mockResolvedValueOnce([[{ total: 2200 }]]);

    const result = await requestRefund(connection, {
      orderId: 10,
      userId: 4,
      amountMinorUnits: 400,
      reason: 'Partial refund',
    });

    expect(result).toEqual({
      error: 'Refund amount exceeds the remaining paid amount',
      status: 400,
    });
    expect(connection.execute).toHaveBeenCalledTimes(3);
  });
});
