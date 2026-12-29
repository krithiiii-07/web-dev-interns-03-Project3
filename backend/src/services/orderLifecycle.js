const pool = require('../config/db');

const transitions = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
  refunded: [],
};

async function changeOrderStatus({
  orderId,
  newStatus,
  actorUserId,
  note = null,
  customerUserId = null,
}) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const where = customerUserId === null
      ? 'id = ?'
      : 'id = ? AND user_id = ?';

    const params = customerUserId === null
      ? [orderId]
      : [orderId, customerUserId];

    const [orders] = await connection.execute(
      `SELECT id, order_number, user_id, status, payment_status
       FROM orders WHERE ${where} FOR UPDATE`,
      params
    );

    if (!orders.length) {
      const error = new Error('Order not found');
      error.status = 404;
      throw error;
    }

    const order = orders[0];

    if (order.status === newStatus) {
      const error = new Error('Order already has this status');
      error.status = 409;
      throw error;
    }

    if (!transitions[order.status]?.includes(newStatus)) {
      const error = new Error(
        `Cannot change order status from ${order.status} to ${newStatus}`
      );
      error.status = 400;
      throw error;
    }

    if (newStatus === 'cancelled') {
      if (!['unpaid', 'failed'].includes(order.payment_status)) {
        const error = new Error(
          'Only unpaid or failed-payment orders can be cancelled'
        );
        error.status = 409;
        throw error;
      }

      const [items] = await connection.execute(
        `SELECT product_id, quantity
         FROM order_items WHERE order_id = ? FOR UPDATE`,
        [orderId]
      );

      for (const item of items) {
        if (!item.product_id) continue;

        await connection.execute(
          `UPDATE products
           SET stock_quantity = stock_quantity + ?
           WHERE id = ?`,
          [item.quantity, item.product_id]
        );

        await connection.execute(
          `INSERT INTO inventory_movements
           (product_id, actor_user_id, order_id, movement_type,
            quantity_delta, note)
           VALUES (?, ?, ?, 'return', ?, ?)`,
          [
            item.product_id,
            actorUserId || null,
            orderId,
            item.quantity,
            `Order cancellation: ${order.order_number}`,
          ]
        );
      }
    }

    await connection.execute(
      'UPDATE orders SET status = ? WHERE id = ?',
      [newStatus, orderId]
    );

    await connection.execute(
      `INSERT INTO order_status_history
       (order_id, changed_by_user_id, previous_status, new_status, note)
       VALUES (?, ?, ?, ?, ?)`,
      [orderId, actorUserId || null, order.status, newStatus, note]
    );

    await connection.commit();

    return {
      id: order.id,
      orderNumber: order.order_number,
      previousStatus: order.status,
      status: newStatus,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { changeOrderStatus };
