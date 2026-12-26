const express = require('express');
const crypto = require('crypto');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const {
  captureOrderReservations,
  recordOrderActivity,
  releaseOrderReservations,
} = require('../services/stockReservationService');

const router = express.Router();
router.use(requireAuth);

function mockPaymentsEnabled() {
  return process.env.NODE_ENV !== 'production' && process.env.MOCK_PAYMENT_ENABLED !== 'false';
}

async function processMockEvent(userId, body) {
  const { paymentAttemptId, eventId, status } = body;

  const normalizedAttemptId = Number(paymentAttemptId);
  if (
    !Number.isSafeInteger(normalizedAttemptId) ||
    normalizedAttemptId < 1 ||
    typeof eventId !== 'string' ||
    !eventId.trim() ||
    eventId.length > 191 ||
    !['succeeded', 'failed'].includes(status)
  ) {
    return { error: 'Invalid payment event', code: 400 };
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [references] = await connection.query(
      `SELECT order_id FROM payment_attempts
       WHERE id = ? AND provider = 'mock' LIMIT 1`,
      [normalizedAttemptId]
    );
    if (!references.length) {
      await connection.rollback();
      return { error: 'Payment attempt not found', code: 404 };
    }

    const [orders] = await connection.query(
      `SELECT id, user_id, total_minor_units, currency, status
       FROM orders WHERE id = ? FOR UPDATE`,
      [references[0].order_id]
    );
    if (!orders.length || Number(orders[0].user_id) !== userId) {
      await connection.rollback();
      return { error: 'Payment attempt not found', code: 404 };
    }

    const [attempts] = await connection.query(
      `SELECT * FROM payment_attempts
       WHERE id = ? AND order_id = ? AND provider = 'mock' FOR UPDATE`,
      [normalizedAttemptId, references[0].order_id]
    );
    if (!attempts.length) {
      await connection.rollback();
      return { error: 'Payment attempt not found', code: 404 };
    }

    const attempt = {
      ...attempts[0],
      user_id: orders[0].user_id,
      total_minor_units: orders[0].total_minor_units,
      order_currency: orders[0].currency,
      order_status: orders[0].status,
    };
    const provider = 'mock';
    const eventType = `payment.${status}`;
    const payload = JSON.stringify(body);
    const hash = crypto.createHash('sha256').update(payload).digest('hex');

    try {
      await connection.query(
        `INSERT INTO payment_events
        (payment_attempt_id, provider, provider_event_id, event_type, payload_sha256, processing_status)
        VALUES (?, ?, ?, ?, ?, 'applied')`,
        [attempt.id, provider, eventId, eventType, hash]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        await connection.rollback();
        return { duplicate: true };
      }
      throw error;
    }

    if (!['initiated', 'pending'].includes(attempt.status)) {
      await connection.query(
        `UPDATE payment_events SET processing_status = 'ignored',
         ignored_reason = 'Payment attempt already reached a terminal state',
         processed_at = CURRENT_TIMESTAMP
         WHERE provider = ? AND provider_event_id = ?`,
        [provider, eventId]
      );
      await connection.commit();
      return { ignored: true, currentStatus: attempt.status };
    }

    if (
      Number(attempt.amount_minor_units) !== Number(attempt.total_minor_units) ||
      attempt.currency !== attempt.order_currency ||
      attempt.order_status === 'cancelled'
    ) {
      await connection.query(
        `UPDATE payment_events SET processing_status = 'ignored',
         ignored_reason = 'Payment amount, currency, or order state mismatch',
         processed_at = CURRENT_TIMESTAMP
         WHERE provider = ? AND provider_event_id = ?`,
        [provider, eventId]
      );
      await connection.commit();
      return {
        ignored: true,
        currentStatus: attempt.status,
        reason: 'Payment does not match payable order',
      };
    }

    if (status === 'succeeded') {
      const capture = await captureOrderReservations(connection, {
        orderId: attempt.order_id,
        actorUserId: attempt.user_id,
      });
      if (!capture.captured) {
        await releaseOrderReservations(connection, {
          orderId: attempt.order_id,
          actorUserId: attempt.user_id,
          status: capture.reason === 'Stock reservation expired' ? 'expired' : 'released',
          reason: capture.reason,
        });
        await connection.query(
          `UPDATE payment_attempts SET status = 'failed', failure_reason = ? WHERE id = ?`,
          [capture.reason, attempt.id]
        );
        await connection.query(`UPDATE orders SET payment_status = 'failed' WHERE id = ?`, [
          attempt.order_id,
        ]);
        await connection.query(
          `UPDATE payment_events SET processing_status = 'ignored', ignored_reason = ?,
           processed_at = CURRENT_TIMESTAMP WHERE provider = ? AND provider_event_id = ?`,
          [capture.reason, provider, eventId]
        );
        await recordOrderActivity(connection, {
          orderId: attempt.order_id,
          actorUserId: attempt.user_id,
          eventType: 'payment_rejected',
          fromStatus: attempt.status,
          toStatus: 'failed',
          reason: capture.reason,
        });
        await connection.commit();
        return { ignored: true, currentStatus: 'failed', reason: capture.reason };
      }
    } else {
      await releaseOrderReservations(connection, {
        orderId: attempt.order_id,
        actorUserId: attempt.user_id,
        status: 'released',
        reason: 'Payment failed',
      });
    }

    await connection.query(
      `UPDATE payment_attempts SET status = ?, provider_reference = ?
       WHERE id = ?`,
      [status, eventId, attempt.id]
    );

    await connection.query(
      `UPDATE orders SET payment_status = ?
       WHERE id = ? AND user_id = ?`,
      [status === 'succeeded' ? 'paid' : 'failed', attempt.order_id, userId]
    );

    await recordOrderActivity(connection, {
      orderId: attempt.order_id,
      actorUserId: attempt.user_id,
      eventType: status === 'succeeded' ? 'payment_succeeded' : 'payment_failed',
      fromStatus: attempt.status,
      toStatus: status,
      reason: `Mock payment event ${eventId}`,
    });

    await connection.query(
      `UPDATE payment_events SET processed_at = CURRENT_TIMESTAMP
       WHERE provider = ? AND provider_event_id = ?`,
      [provider, eventId]
    );

    await connection.commit();
    return { success: true, paymentAttemptId: attempt.id, status };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.post('/initiate', async (req, res) => {
  const orderId = Number(req.body.orderId);
  if (!Number.isInteger(orderId) || orderId < 1) {
    return res.status(400).json({ message: 'Valid orderId is required' });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [orders] = await connection.query(
      'SELECT * FROM orders WHERE id = ? AND user_id = ? FOR UPDATE',
      [orderId, req.user.id]
    );

    if (!orders.length) {
      await connection.rollback();
      return res.status(404).json({ message: 'Order not found' });
    }

    const order = orders[0];

    if (order.payment_status === 'paid') {
      await connection.rollback();
      return res.status(409).json({ message: 'Order is already paid' });
    }

    const [orderItems] = await connection.query(
      `SELECT product_id FROM order_items WHERE order_id = ? ORDER BY product_id`,
      [orderId]
    );
    for (const item of orderItems) {
      await connection.query('SELECT id FROM products WHERE id = ? FOR UPDATE', [item.product_id]);
    }
    const [reservations] = await connection.query(
      `SELECT id FROM stock_reservations
       WHERE order_id = ? AND status = 'reserved' AND expires_at > CURRENT_TIMESTAMP
       ORDER BY product_id FOR UPDATE`,
      [orderId]
    );
    if (!reservations.length) {
      await connection.rollback();
      return res.status(409).json({ message: 'Stock reservation expired; create a new order' });
    }

    const [existing] = await connection.query(
      `SELECT * FROM payment_attempts
       WHERE order_id = ? AND provider = 'mock'
       AND status IN ('initiated', 'pending')
       ORDER BY id DESC LIMIT 1`,
      [orderId]
    );

    if (existing.length) {
      await connection.commit();
      return res.json({ message: 'Existing payment attempt returned', data: existing[0] });
    }

    const idempotencyKey = crypto.randomUUID();

    const [result] = await connection.query(
      `INSERT INTO payment_attempts
       (order_id, provider, idempotency_key, status, amount_minor_units, currency)
       VALUES (?, 'mock', ?, 'initiated', ?, ?)`,
      [orderId, idempotencyKey, order.total_minor_units, order.currency]
    );

    await connection.query("UPDATE orders SET payment_status = 'initiated' WHERE id = ?", [
      orderId,
    ]);

    await connection.commit();

    res.status(201).json({
      message: 'Mock payment initiated',
      data: {
        paymentAttemptId: result.insertId,
        orderId,
        amountMinorUnits: Number(order.total_minor_units),
        currency: order.currency,
        status: 'initiated',
        provider: 'mock',
        idempotencyKey,
      },
    });
  } catch (error) {
    await connection.rollback();
    console.error(error);
    res.status(500).json({ message: 'Could not initiate payment' });
  } finally {
    connection.release();
  }
});

router.post('/mock-confirm', async (req, res) => {
  if (!mockPaymentsEnabled())
    return res.status(404).json({ message: 'Mock payments are disabled' });
  try {
    const result = await processMockEvent(req.user.id, req.body);
    if (result.error) return res.status(result.code).json({ message: result.error });
    if (result.duplicate) return res.json({ message: 'Duplicate event ignored', data: result });
    if (result.ignored)
      return res.status(409).json({ message: 'Out-of-order event ignored', data: result });
    res.json({ message: 'Mock payment event processed', data: result });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Payment event processing failed' });
  }
});

// Authenticated mock webhook simulator. A real gateway webhook needs signature verification.
router.post('/webhook', async (req, res) => {
  if (!mockPaymentsEnabled())
    return res.status(404).json({ message: 'Mock payments are disabled' });
  try {
    const result = await processMockEvent(req.user.id, req.body);
    if (result.error) return res.status(result.code).json({ message: result.error });
    if (result.duplicate) return res.json({ message: 'Duplicate webhook ignored' });
    if (result.ignored) return res.json({ message: 'Out-of-order webhook ignored', data: result });
    res.json({ message: 'Mock webhook processed', data: result });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Webhook processing failed' });
  }
});

router.get('/:orderId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.order_id, p.provider, p.provider_reference,
       p.status, p.amount_minor_units, p.currency, p.failure_reason,
       p.created_at, p.updated_at
       FROM payment_attempts p
       JOIN orders o ON o.id = p.order_id
       WHERE p.order_id = ? AND o.user_id = ?
       ORDER BY p.id DESC`,
      [Number(req.params.orderId), req.user.id]
    );

    res.json({ data: rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Could not retrieve payment status' });
  }
});

module.exports = router;
