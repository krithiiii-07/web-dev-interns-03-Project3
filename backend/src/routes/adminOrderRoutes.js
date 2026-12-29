const express = require('express');
const pool = require('../config/db');
const { requireAuth, authorize } = require('../middleware/auth');
const { changeOrderStatus } = require('../services/orderLifecycle');

const router = express.Router();

router.use(requireAuth, authorize('admin'));

router.get('/', async (req, res) => {
  try {
    const status = req.query.status;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const offset = (page - 1) * limit;

    const allowedStatuses = [
      'pending', 'confirmed', 'processing', 'shipped',
      'delivered', 'cancelled', 'refunded',
    ];

    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid order status' });
    }

    const where = status ? 'WHERE status = ?' : '';
    const params = status ? [status] : [];

    const [orders] = await pool.execute(
      `SELECT id, order_number, user_id, status, payment_status,
              currency, subtotal_minor_units, discount_minor_units,
              tax_minor_units, shipping_minor_units, total_minor_units,
              placed_at, updated_at
       FROM orders ${where}
       ORDER BY placed_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM orders ${where}`,
      params
    );

    return res.json({
      data: orders,
      pagination: {
        page,
        limit,
        total: Number(countRows[0].total),
      },
    });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to retrieve orders' });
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

router.patch('/:id/status', async (req, res) => {
  const id = Number(req.params.id);
  const { status, note } = req.body || {};

  const allowedStatuses = [
    'confirmed', 'processing', 'shipped', 'delivered', 'cancelled',
  ];

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }

  if (!allowedStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid target status' });
  }

  try {
    const data = await changeOrderStatus({
      orderId: id,
      newStatus: status,
      actorUserId: req.user.id,
      note: note || `Status updated by administrator`,
    });

    return res.json({ message: 'Order status updated', data });
  } catch (error) {
    return res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to update order status',
    });
  }
});

module.exports = router;
