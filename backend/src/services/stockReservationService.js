const pool = require('../config/db');
const { getReservedQuantity, syncLowStockAlert } = require('./inventoryService');

class ReservationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReservationError';
    this.status = 409;
  }
}

async function recordOrderActivity(connection, activity) {
  await connection.execute(
    `INSERT INTO order_activity
     (order_id, actor_user_id, event_type, from_status, to_status, reason, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      activity.orderId,
      activity.actorUserId ?? null,
      activity.eventType,
      activity.fromStatus ?? null,
      activity.toStatus ?? null,
      activity.reason ?? null,
      activity.details ? JSON.stringify(activity.details) : null,
    ]
  );
}

async function reserveStockForOrder(
  connection,
  { orderId, actorUserId, items, reservationMinutes }
) {
  const configuredMinutes = Number(
    reservationMinutes ?? process.env.STOCK_RESERVATION_MINUTES ?? 15
  );
  const minutes =
    Number.isInteger(configuredMinutes) && configuredMinutes >= 1 && configuredMinutes <= 120
      ? configuredMinutes
      : 15;
  const expiresAt = new Date(Date.now() + minutes * 60 * 1000);
  const sortedItems = [...items].sort((left, right) => left.product_id - right.product_id);

  for (const item of sortedItems) {
    const [products] = await connection.execute(
      `SELECT id, sku, name, stock_quantity, reorder_threshold, is_active
       FROM products WHERE id = ? FOR UPDATE`,
      [item.product_id]
    );
    if (!products.length || !products[0].is_active) {
      throw new ReservationError(`Product is unavailable: ${item.name}`);
    }

    const product = products[0];
    const reservedQuantity = await getReservedQuantity(connection, item.product_id);
    const availableQuantity = Number(product.stock_quantity) - reservedQuantity;
    if (availableQuantity < item.quantity) {
      throw new ReservationError(`Insufficient available stock: ${item.name}`);
    }

    await connection.execute(
      `INSERT INTO stock_reservations (order_id, product_id, quantity, status, expires_at)
       VALUES (?, ?, ?, 'reserved', ?)`,
      [orderId, item.product_id, item.quantity, expiresAt]
    );
  }

  await recordOrderActivity(connection, {
    orderId,
    actorUserId,
    eventType: 'stock_reserved',
    fromStatus: 'unreserved',
    toStatus: 'reserved',
    reason: 'Checkout reservation',
    details: { expiresAt: expiresAt.toISOString(), itemCount: sortedItems.length },
  });
  return { expiresAt };
}

async function captureOrderReservations(connection, { orderId, actorUserId }) {
  const [reservationProducts] = await connection.execute(
    `SELECT product_id FROM stock_reservations
     WHERE order_id = ? AND status = 'reserved' ORDER BY product_id`,
    [orderId]
  );
  if (!reservationProducts.length)
    return { captured: false, reason: 'No active stock reservation' };

  const productIds = [...new Set(reservationProducts.map((reservation) => reservation.product_id))];
  const productsById = new Map();
  for (const productId of productIds) {
    const [products] = await connection.execute(
      `SELECT id, stock_quantity, reorder_threshold, is_active
       FROM products WHERE id = ? FOR UPDATE`,
      [productId]
    );
    if (products.length) productsById.set(productId, products[0]);
  }

  const [reservations] = await connection.execute(
    `SELECT id, product_id, quantity, expires_at
     FROM stock_reservations WHERE order_id = ? AND status = 'reserved'
     ORDER BY product_id FOR UPDATE`,
    [orderId]
  );
  if (!reservations.length) return { captured: false, reason: 'No active stock reservation' };

  const now = Date.now();
  if (reservations.some((reservation) => new Date(reservation.expires_at).getTime() <= now)) {
    return { captured: false, reason: 'Stock reservation expired' };
  }

  for (const reservation of reservations) {
    const product = productsById.get(reservation.product_id);
    if (!product || Number(product.stock_quantity) < reservation.quantity) {
      return { captured: false, reason: 'Reserved stock is no longer available' };
    }

    await connection.execute(
      `UPDATE products SET stock_quantity = stock_quantity - ?
       WHERE id = ? AND stock_quantity >= ?`,
      [reservation.quantity, reservation.product_id, reservation.quantity]
    );
    await connection.execute(
      `INSERT INTO inventory_movements
       (product_id, actor_user_id, order_id, movement_type, quantity_delta, note)
       VALUES (?, ?, ?, 'sale', ?, 'Verified payment captured reservation')`,
      [reservation.product_id, actorUserId ?? null, orderId, -reservation.quantity]
    );
    await connection.execute(
      `UPDATE stock_reservations SET status = 'captured' WHERE id = ? AND status = 'reserved'`,
      [reservation.id]
    );
    product.stock_quantity = Number(product.stock_quantity) - reservation.quantity;
    await syncLowStockAlert(connection, product);
  }

  await recordOrderActivity(connection, {
    orderId,
    actorUserId,
    eventType: 'stock_captured',
    fromStatus: 'reserved',
    toStatus: 'captured',
    reason: 'Verified payment',
  });
  return { captured: true };
}

async function releaseOrderReservations(
  connection,
  { orderId, actorUserId, status = 'released', reason }
) {
  const [result] = await connection.execute(
    `UPDATE stock_reservations SET status = ?
     WHERE order_id = ? AND status = 'reserved'`,
    [status, orderId]
  );
  if (result.affectedRows > 0) {
    await recordOrderActivity(connection, {
      orderId,
      actorUserId,
      eventType: `stock_${status}`,
      fromStatus: 'reserved',
      toStatus: status,
      reason,
      details: { reservationCount: result.affectedRows },
    });
  }
  return result.affectedRows;
}

async function expireStockReservations() {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [candidates] = await connection.query(
      `SELECT id, order_id, product_id FROM stock_reservations
       WHERE status = 'reserved' AND expires_at <= CURRENT_TIMESTAMP
       ORDER BY expires_at LIMIT 100`
    );
    if (!candidates.length) {
      await connection.commit();
      return 0;
    }

    const orderIds = [...new Set(candidates.map((reservation) => reservation.order_id))];
    let expiredCount = 0;
    for (const orderId of orderIds) {
      await connection.execute('SELECT id FROM orders WHERE id = ? FOR UPDATE', [orderId]);
      const productIds = [
        ...new Set(
          candidates
            .filter((reservation) => reservation.order_id === orderId)
            .map((reservation) => reservation.product_id)
        ),
      ];
      for (const productId of productIds) {
        await connection.execute('SELECT id FROM products WHERE id = ? FOR UPDATE', [productId]);
      }
      const [reservations] = await connection.execute(
        `SELECT id FROM stock_reservations
         WHERE order_id = ? AND status = 'reserved' AND expires_at <= CURRENT_TIMESTAMP
         ORDER BY product_id FOR UPDATE`,
        [orderId]
      );
      for (const reservation of reservations) {
        await connection.execute(
          `UPDATE stock_reservations SET status = 'expired'
           WHERE id = ? AND status = 'reserved'`,
          [reservation.id]
        );
        expiredCount += 1;
      }
      if (!reservations.length) continue;
      await connection.execute(
        `UPDATE payment_attempts SET status = 'failed', failure_reason = 'Stock reservation expired'
         WHERE order_id = ? AND status IN ('initiated', 'pending')`,
        [orderId]
      );
      await connection.execute(
        `UPDATE orders SET payment_status = 'failed'
         WHERE id = ? AND payment_status IN ('unpaid', 'initiated', 'pending')`,
        [orderId]
      );
      await recordOrderActivity(connection, {
        orderId,
        eventType: 'stock_expired',
        fromStatus: 'reserved',
        toStatus: 'expired',
        reason: 'Payment reservation timed out',
      });
    }
    await connection.commit();
    return expiredCount;
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
}

module.exports = {
  ReservationError,
  captureOrderReservations,
  expireStockReservations,
  recordOrderActivity,
  releaseOrderReservations,
  reserveStockForOrder,
};
