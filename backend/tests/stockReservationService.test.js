jest.mock('../src/config/db', () => ({
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
const {
  ReservationError,
  captureOrderReservations,
  expireStockReservations,
  releaseOrderReservations,
  reserveStockForOrder,
} = require('../src/services/stockReservationService');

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

function createLastUnitDatabase() {
  let reserved = 0;
  let locked = false;
  const waiters = [];
  const acquire = async () => {
    if (!locked) {
      locked = true;
      return;
    }
    await new Promise((resolve) => waiters.push(resolve));
  };
  const unlock = () => {
    const next = waiters.shift();
    if (next) next();
    else locked = false;
  };

  const connect = () => {
    let pendingReservation = 0;
    let ownsLock = false;
    return {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      execute: jest.fn(async (sql, parameters) => {
        if (sql.includes('FROM products WHERE id = ? FOR UPDATE')) {
          await acquire();
          ownsLock = true;
          return [
            [
              {
                id: Number(parameters[0]),
                sku: 'LAST-ONE',
                name: 'Last Unit',
                stock_quantity: 1,
                reorder_threshold: 1,
                is_active: 1,
              },
            ],
          ];
        }
        if (sql.includes('SELECT quantity') && sql.includes('stock_reservations')) {
          return reserved ? [[{ quantity: reserved }]] : [[]];
        }
        if (sql.includes('INSERT INTO stock_reservations')) {
          pendingReservation = Number(parameters[2]);
          return [{ insertId: 1 }];
        }
        if (sql.includes('INSERT INTO order_activity')) return [{ insertId: 1 }];
        throw new Error(`Unexpected query: ${sql}`);
      }),
      commit: jest.fn(async () => {
        reserved += pendingReservation;
        if (ownsLock) unlock();
      }),
      rollback: jest.fn(async () => {
        if (ownsLock) unlock();
      }),
      release: jest.fn(),
    };
  };

  return { connect, getReserved: () => reserved };
}

describe('Stock reservation service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('serializes parallel reservations so only one buyer gets the last unit', async () => {
    const database = createLastUnitDatabase();
    const submitCheckout = async (orderId) => {
      const connection = database.connect();
      await connection.beginTransaction();
      try {
        await reserveStockForOrder(connection, {
          orderId,
          actorUserId: orderId,
          items: [{ product_id: 1, quantity: 1, name: 'Last Unit' }],
        });
        await connection.commit();
        return 'reserved';
      } catch (error) {
        await connection.rollback();
        if (error instanceof ReservationError) return 'unavailable';
        throw error;
      }
    };

    const results = await Promise.all([submitCheckout(101), submitCheckout(102)]);

    expect(results.sort()).toEqual(['reserved', 'unavailable']);
    expect(database.getReserved()).toBe(1);
  });

  test('captures a reservation by decrementing stock and writing a sale movement', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([[{ product_id: 1 }]])
      .mockResolvedValueOnce([[{ id: 1, stock_quantity: 5, reorder_threshold: 4, is_active: 1 }]])
      .mockResolvedValueOnce([
        [{ id: 33, product_id: 1, quantity: 2, expires_at: new Date(Date.now() + 60000) }],
      ])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 9 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 10 }]);

    const result = await captureOrderReservations(connection, { orderId: 101, actorUserId: 7 });

    expect(result).toEqual({ captured: true });
    expect(connection.execute.mock.calls[0][0]).toContain('SELECT product_id');
    expect(connection.execute.mock.calls[2][0]).toContain("status = 'reserved'");
    expect(connection.execute.mock.calls[3][0]).toContain('stock_quantity - ?');
    expect(connection.execute.mock.calls[4][0]).toContain('inventory_movements');
    expect(connection.execute.mock.calls[4][1]).toEqual([1, 7, 101, -2]);
    expect(connection.execute.mock.calls[5][0]).toContain("status = 'captured'");
  });

  test('releases active reservations without decrementing stock', async () => {
    const connection = makeConnection();
    connection.execute
      .mockResolvedValueOnce([{ affectedRows: 2 }])
      .mockResolvedValueOnce([{ insertId: 1 }]);

    const released = await releaseOrderReservations(connection, {
      orderId: 101,
      actorUserId: 7,
      reason: 'Payment failed',
    });

    expect(released).toBe(2);
    expect(connection.execute.mock.calls[0][0]).toContain("status = 'reserved'");
    expect(connection.execute.mock.calls[1][0]).toContain('order_activity');
    expect(connection.execute).toHaveBeenCalledTimes(2);
  });

  test('expires reservations and fails pending order payments', async () => {
    const connection = makeConnection();
    connection.query.mockResolvedValueOnce([
      [
        { id: 1, order_id: 101, product_id: 3 },
        { id: 2, order_id: 101, product_id: 3 },
      ],
    ]);
    connection.execute
      .mockResolvedValueOnce([[{ id: 101 }]])
      .mockResolvedValueOnce([[{ id: 3 }]])
      .mockResolvedValueOnce([[{ id: 1 }, { id: 2 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 1 }]);
    pool.getConnection.mockResolvedValueOnce(connection);

    const expired = await expireStockReservations();

    expect(expired).toBe(2);
    expect(connection.query.mock.calls[0][0]).toContain('ORDER BY expires_at LIMIT 100');
    expect(connection.execute.mock.calls[5][0]).toContain('payment_attempts');
    expect(connection.execute.mock.calls[6][0]).toContain('UPDATE orders');
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});
