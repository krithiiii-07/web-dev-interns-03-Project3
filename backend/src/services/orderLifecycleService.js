const { recordOrderActivity, releaseOrderReservations } = require('./stockReservationService');
const { syncLowStockAlert } = require('./inventoryService');

async function cancelOrder(connection, { orderId, actorUserId, ownerUserId, reason }) {
  const ownerClause = ownerUserId == null ? '' : ' AND user_id = ?';
  const parameters = ownerUserId == null ? [orderId] : [orderId, ownerUserId];
  const [orders] = await connection.execute(
    `SELECT * FROM orders WHERE id = ?${ownerClause} FOR UPDATE`,
    parameters
  );
  if (!orders.length) return { error: 'Order not found', status: 404 };

  const order = orders[0];
  if (!['pending', 'processing'].includes(order.status)) {
    return { error: 'Only unshipped orders can be cancelled', status: 409 };
  }

  const [items] = await connection.execute(
    `SELECT product_id, quantity FROM order_items
     WHERE order_id = ? AND product_id IS NOT NULL ORDER BY product_id FOR UPDATE`,
    [orderId]
  );
  const productsById = new Map();
  for (const item of items) {
    if (productsById.has(item.product_id)) continue;
    const [products] = await connection.execute(
      `SELECT id, stock_quantity, reorder_threshold, is_active
       FROM products WHERE id = ? FOR UPDATE`,
      [item.product_id]
    );
    if (products.length) productsById.set(item.product_id, products[0]);
  }

  await releaseOrderReservations(connection, {
    orderId,
    actorUserId,
    status: 'cancelled',
    reason,
  });

  let refundId = null;
  if (order.payment_status === 'paid') {
    for (const item of items) {
      const product = productsById.get(item.product_id);
      if (!product) continue;
      const [result] = await connection.execute(
        `UPDATE products SET stock_quantity = stock_quantity + ?
         WHERE id = ? AND stock_quantity <= 2147483647 - ?`,
        [item.quantity, item.product_id, item.quantity]
      );
      if (!result.affectedRows) throw new Error('Cannot restore cancelled order stock');
      await connection.execute(
        `INSERT INTO inventory_movements
         (product_id, actor_user_id, order_id, movement_type, quantity_delta, note)
         VALUES (?, ?, ?, 'return', ?, ?)`,
        [item.product_id, actorUserId, orderId, item.quantity, `Order cancellation: ${reason}`]
      );
      product.stock_quantity = Number(product.stock_quantity) + item.quantity;
      await syncLowStockAlert(connection, product);
    }

    const [attempts] = await connection.execute(
      `SELECT id FROM payment_attempts
       WHERE order_id = ? AND status = 'succeeded'
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [orderId]
    );
    if (attempts.length) {
      const [refund] = await connection.execute(
        `INSERT INTO refunds
         (payment_attempt_id, amount_minor_units, status, reason, requested_by)
         VALUES (?, ?, 'requested', ?, ?)`,
        [attempts[0].id, order.total_minor_units, reason, actorUserId]
      );
      refundId = refund.insertId;
      await recordOrderActivity(connection, {
        orderId,
        actorUserId,
        eventType: 'refund_requested',
        fromStatus: null,
        toStatus: 'requested',
        reason,
        details: { refundId, amountMinorUnits: Number(order.total_minor_units) },
      });
    }
  }

  await connection.execute(
    `UPDATE orders SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP,
       cancellation_reason = ?,
       payment_status = CASE WHEN payment_status IN ('unpaid', 'initiated', 'pending')
         THEN 'failed' ELSE payment_status END
     WHERE id = ?`,
    [reason, orderId]
  );
  await connection.execute(
    `UPDATE payment_attempts SET status = 'cancelled', failure_reason = ?
     WHERE order_id = ? AND status IN ('initiated', 'pending')`,
    [reason, orderId]
  );
  await recordOrderActivity(connection, {
    orderId,
    actorUserId,
    eventType: 'order_cancelled',
    fromStatus: order.status,
    toStatus: 'cancelled',
    reason,
  });
  return { data: { orderId, status: 'cancelled', refundId } };
}

async function requestRefund(connection, { orderId, userId, amountMinorUnits, reason }) {
  const [orders] = await connection.execute(
    'SELECT * FROM orders WHERE id = ? AND user_id = ? FOR UPDATE',
    [orderId, userId]
  );
  if (!orders.length) return { error: 'Order not found', status: 404 };
  const order = orders[0];
  if (order.payment_status !== 'paid' || order.status === 'cancelled') {
    return { error: 'Only paid, non-cancelled orders can be refunded', status: 409 };
  }

  const [attempts] = await connection.execute(
    `SELECT id FROM payment_attempts
     WHERE order_id = ? AND status = 'succeeded'
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [orderId]
  );
  if (!attempts.length) return { error: 'No successful payment attempt exists', status: 409 };

  const [priorRefunds] = await connection.execute(
    `SELECT COALESCE(SUM(amount_minor_units), 0) AS total
     FROM refunds WHERE payment_attempt_id = ?
       AND status NOT IN ('rejected', 'failed', 'cancelled')`,
    [attempts[0].id]
  );
  const remaining = Number(order.total_minor_units) - Number(priorRefunds[0].total);
  const refundAmount = amountMinorUnits == null ? remaining : amountMinorUnits;
  if (!Number.isSafeInteger(refundAmount) || refundAmount < 1) {
    return { error: 'Refund amount must be a positive integer in minor units', status: 400 };
  }
  if (refundAmount > remaining) {
    return { error: 'Refund amount exceeds the remaining paid amount', status: 400 };
  }

  const [result] = await connection.execute(
    `INSERT INTO refunds
     (payment_attempt_id, amount_minor_units, status, reason, requested_by)
     VALUES (?, ?, 'requested', ?, ?)`,
    [attempts[0].id, refundAmount, reason, userId]
  );
  await recordOrderActivity(connection, {
    orderId,
    actorUserId: userId,
    eventType: 'refund_requested',
    fromStatus: null,
    toStatus: 'requested',
    reason,
    details: { refundId: result.insertId, amountMinorUnits: refundAmount },
  });
  return {
    data: { refundId: result.insertId, amountMinorUnits: refundAmount, status: 'requested' },
  };
}

module.exports = { cancelOrder, requestRefund };
