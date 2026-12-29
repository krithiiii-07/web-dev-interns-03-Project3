const express = require('express');
const pool = require('../config/db');
const { changeOrderStatus } = require('../services/orderLifecycle');
const { authorize, requireAuth } = require('../middleware/auth');
const { cancelOrder } = require('../services/orderLifecycleService');
const { recordOrderActivity } = require('../services/stockReservationService');

const router = express.Router();
router.use(requireAuth, authorize('admin'));

const orderStatuses = new Set([
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
]);
const paymentStatuses = new Set(['unpaid', 'initiated', 'pending', 'paid', 'failed', 'refunded']);
const fulfillmentTransitions = {
  pending: ['processing'],
  processing: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
  refunded: [],
  confirmed: ['processing'],
};
const refundTransitions = {
  requested: ['approved', 'rejected', 'cancelled'],
  approved: ['processing', 'rejected', 'cancelled'],
  processing: ['refunded', 'failed'],
  refunded: [],
  rejected: [],
  failed: [],
  cancelled: [],
};

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/', async (req, res) => {
  const { status, paymentStatus } = req.query;
  if (status && !orderStatuses.has(status)) {
    return res.status(400).json({ error: 'Invalid order status filter' });
  }
  if (paymentStatus && !paymentStatuses.has(paymentStatus)) {
    return res.status(400).json({ error: 'Invalid payment status filter' });
  }

  const conditions = [];
  const parameters = [];
  if (status) {
    conditions.push('o.status = ?');
    parameters.push(status);
  }
  if (paymentStatus) {
    conditions.push('o.payment_status = ?');
    parameters.push(paymentStatus);
  }

  try {
    const [rows] = await pool.execute(
      `SELECT o.id, o.order_number, o.user_id, u.name AS customer_name,
              o.status, o.payment_status, o.currency, o.total_minor_units,
              o.carrier, o.tracking_number, o.placed_at, o.shipped_at, o.delivered_at,
              (SELECT r.id FROM refunds r JOIN payment_attempts p ON p.id = r.payment_attempt_id
               WHERE p.order_id = o.id ORDER BY r.id DESC LIMIT 1) AS latest_refund_id,
              (SELECT r.status FROM refunds r JOIN payment_attempts p ON p.id = r.payment_attempt_id
               WHERE p.order_id = o.id ORDER BY r.id DESC LIMIT 1) AS latest_refund_status,
              (SELECT r.amount_minor_units FROM refunds r JOIN payment_attempts p ON p.id = r.payment_attempt_id
               WHERE p.order_id = o.id ORDER BY r.id DESC LIMIT 1) AS latest_refund_amount_minor_units
       FROM orders o JOIN users u ON u.id = o.user_id
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
       ORDER BY o.placed_at DESC LIMIT 100`,
      parameters
    );
    return res.json({ data: rows });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to load orders' });
  }
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }

  try {
    const [orders] = await pool.execute(
      'SELECT * FROM orders WHERE id = ? LIMIT 1',
      [id]
    );

    if (!orders.length) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const [items] = await pool.execute(
      'SELECT * FROM order_items WHERE order_id = ?',
      [id]
    );

    const [history] = await pool.execute(
      `SELECT id, previous_status, new_status, note, created_at
       FROM order_status_history
       WHERE order_id = ?
       ORDER BY created_at ASC, id ASC`,
      [id]
    );

    return res.json({
      data: { ...orders[0], items, statusHistory: history },
    });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to retrieve order details' });
  }
});


router.get('/:orderId/activity', async (req, res) => {
  const orderId = parseId(req.params.orderId);
  if (!orderId) return res.status(400).json({ error: 'Invalid order ID' });

  try {
    const [rows] = await pool.execute(
      `SELECT a.id, a.actor_user_id, u.name AS actor_name, a.event_type,
              a.from_status, a.to_status, a.reason, a.details, a.created_at
       FROM order_activity a
       LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE a.order_id = ? ORDER BY a.created_at, a.id`,
      [orderId]
    );
    return res.json({ data: rows });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to load order activity' });
  }
});

router.patch('/:orderId/status', async (req, res) => {
  const orderId = parseId(req.params.orderId);
  const { status, carrier, trackingNumber } = req.body || {};
  if (!orderId) return res.status(400).json({ error: 'Invalid order ID' });

  if (['confirmed', 'cancelled'].includes(status)) {
    try {
      const data = await changeOrderStatus({
        orderId,
        newStatus: status,
        actorUserId: req.user.id,
        note: req.body?.note || 'Status updated by administrator',
      });
      return res.json({ message: 'Order status updated', data });
    } catch (error) {
      return res.status(error.status || 500).json({
        error: error.status ? error.message : 'Unable to update order status',
      });
    }
  }

  if (!['processing', 'shipped', 'delivered'].includes(status)) {
    return res.status(400).json({ error: 'Unsupported fulfillment status' });
  }
  if (
    status === 'shipped' &&
    (typeof carrier !== 'string' ||
      !carrier.trim() ||
      carrier.trim().length > 100 ||
      typeof trackingNumber !== 'string' ||
      !trackingNumber.trim() ||
      trackingNumber.trim().length > 120)
  ) {
    return res.status(400).json({ error: 'Carrier and tracking number are required for shipment' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [orders] = await connection.execute('SELECT * FROM orders WHERE id = ? FOR UPDATE', [
      orderId,
    ]);
    if (!orders.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = orders[0];
    if (!fulfillmentTransitions[order.status]?.includes(status)) {
      await connection.rollback();
      return res
        .status(409)
        .json({ error: `Cannot transition fulfillment from ${order.status} to ${status}` });
    }
    if (status === 'processing' && order.payment_status !== 'paid') {
      await connection.rollback();
      return res.status(409).json({ error: 'Only paid orders can be processed' });
    }

    await connection.execute(
      `UPDATE orders SET status = ?,
         carrier = CASE WHEN ? = 'shipped' THEN ? ELSE carrier END,
         tracking_number = CASE WHEN ? = 'shipped' THEN ? ELSE tracking_number END,
         shipped_at = CASE WHEN ? = 'shipped' THEN CURRENT_TIMESTAMP ELSE shipped_at END,
         delivered_at = CASE WHEN ? = 'delivered' THEN CURRENT_TIMESTAMP ELSE delivered_at END
       WHERE id = ?`,
      [
        status,
        status,
        carrier?.trim() || null,
        status,
        trackingNumber?.trim() || null,
        status,
        status,
        orderId,
      ]
    );
    await recordOrderActivity(connection, {
      orderId,
      actorUserId: req.user.id,
      eventType: 'fulfillment_status_changed',
      fromStatus: order.status,
      toStatus: status,
      reason: status === 'shipped' ? `Shipment via ${carrier.trim()}` : null,
      details:
        status === 'shipped'
          ? { carrier: carrier.trim(), trackingNumber: trackingNumber.trim() }
          : null,
    });
    await connection.commit();
    return res.json({
      data: {
        orderId,
        status,
        carrier: carrier?.trim() || null,
        trackingNumber: trackingNumber?.trim() || null,
      },
    });
  } catch (_error) {
    if (connection) await connection.rollback();
    return res.status(500).json({ error: 'Unable to update order status' });
  } finally {
    if (connection) connection.release();
  }
});

router.post('/:orderId/cancel', async (req, res) => {
  const orderId = parseId(req.params.orderId);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!orderId) return res.status(400).json({ error: 'Invalid order ID' });
  if (!reason || reason.length > 500) {
    return res.status(400).json({ error: 'A cancellation reason of 1-500 characters is required' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const result = await cancelOrder(connection, {
      orderId,
      actorUserId: req.user.id,
      reason,
    });
    if (result.error) {
      await connection.rollback();
      return res.status(result.status).json({ error: result.error });
    }
    await connection.commit();
    return res.json({ data: result.data });
  } catch (_error) {
    if (connection) await connection.rollback();
    return res.status(500).json({ error: 'Unable to cancel order' });
  } finally {
    if (connection) connection.release();
  }
});

router.patch('/:orderId/refunds/:refundId', async (req, res) => {
  const orderId = parseId(req.params.orderId);
  const refundId = parseId(req.params.refundId);
  const { status, reason } = req.body || {};
  if (!orderId || !refundId) return res.status(400).json({ error: 'Invalid order or refund ID' });
  if (!refundTransitions[status]) return res.status(400).json({ error: 'Invalid refund status' });
  if (
    ['rejected', 'failed'].includes(status) &&
    (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500)
  ) {
    return res.status(400).json({ error: 'A reason is required for rejected or failed refunds' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      'SELECT id, total_minor_units FROM orders WHERE id = ? FOR UPDATE',
      [orderId]
    );
    if (!orders.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'Order not found' });
    }
    const [refunds] = await connection.execute(
      `SELECT r.*, p.order_id FROM refunds r
       JOIN payment_attempts p ON p.id = r.payment_attempt_id
       WHERE r.id = ? AND p.order_id = ? FOR UPDATE`,
      [refundId, orderId]
    );
    if (!refunds.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'Refund not found' });
    }

    const refund = refunds[0];
    if (!refundTransitions[refund.status]?.includes(status)) {
      await connection.rollback();
      return res
        .status(409)
        .json({ error: `Cannot transition refund from ${refund.status} to ${status}` });
    }
    const isReview = ['approved', 'rejected'].includes(status);
    const isProcessing = ['processing', 'refunded', 'failed'].includes(status);
    await connection.execute(
      `UPDATE refunds SET status = ?,
         reviewed_by = CASE WHEN ? THEN ? ELSE reviewed_by END,
         reviewed_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE reviewed_at END,
         processed_by = CASE WHEN ? THEN ? ELSE processed_by END,
         failure_reason = CASE WHEN ? IN ('rejected', 'failed') THEN ? ELSE failure_reason END
       WHERE id = ?`,
      [
        status,
        isReview,
        req.user.id,
        isReview,
        isProcessing,
        req.user.id,
        status,
        reason?.trim() || null,
        refundId,
      ]
    );

    if (status === 'refunded') {
      const [totals] = await connection.execute(
        `SELECT COALESCE(SUM(amount_minor_units), 0) AS refunded_minor_units
         FROM refunds WHERE payment_attempt_id = ? AND status = 'refunded'`,
        [refund.payment_attempt_id]
      );
      if (Number(totals[0].refunded_minor_units) >= Number(orders[0].total_minor_units)) {
        await connection.execute("UPDATE orders SET payment_status = 'refunded' WHERE id = ?", [
          orderId,
        ]);
      }
    }

    await recordOrderActivity(connection, {
      orderId,
      actorUserId: req.user.id,
      eventType: 'refund_status_changed',
      fromStatus: refund.status,
      toStatus: status,
      reason: reason?.trim() || null,
      details: { refundId, amountMinorUnits: Number(refund.amount_minor_units) },
    });
    await connection.commit();
    return res.json({ data: { refundId, status } });
  } catch (_error) {
    if (connection) await connection.rollback();
    return res.status(500).json({ error: 'Unable to update refund status' });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;


