const express = require('express');
const pool = require('../config/db');
const { authorize, requireAuth } = require('../middleware/auth');
const { adjustInventory, syncLowStockAlert } = require('../services/inventoryService');

const router = express.Router();
router.use(requireAuth, authorize('admin'));

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT p.id, p.sku, p.name, p.stock_quantity, p.reorder_threshold,
              p.is_active,
              COALESCE(r.reserved_quantity, 0) AS reserved_quantity,
              p.stock_quantity - COALESCE(r.reserved_quantity, 0) AS available_quantity,
              (p.is_active AND p.stock_quantity <= p.reorder_threshold) AS is_low_stock
       FROM products p
       LEFT JOIN (
         SELECT product_id, SUM(quantity) AS reserved_quantity
         FROM stock_reservations
         WHERE status = 'reserved' AND expires_at > CURRENT_TIMESTAMP
         GROUP BY product_id
       ) r ON r.product_id = p.id
       ORDER BY p.name`
    );
    return res.json({ data: rows });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to load inventory' });
  }
});

router.get('/alerts', async (_req, res) => {
  try {
    await pool.execute(
      `INSERT INTO low_stock_alerts
       (product_id, stock_quantity, reorder_threshold, is_active, detected_at)
       SELECT id, stock_quantity, reorder_threshold, TRUE, CURRENT_TIMESTAMP
       FROM products WHERE is_active = TRUE AND stock_quantity <= reorder_threshold
       ON DUPLICATE KEY UPDATE
         detected_at = IF(is_active = FALSE, CURRENT_TIMESTAMP, detected_at),
         stock_quantity = VALUES(stock_quantity),
         reorder_threshold = VALUES(reorder_threshold),
         is_active = TRUE, resolved_at = NULL`
    );
    await pool.execute(
      `UPDATE low_stock_alerts a JOIN products p ON p.id = a.product_id
       SET a.stock_quantity = p.stock_quantity,
           a.reorder_threshold = p.reorder_threshold,
           a.resolved_at = IF(a.is_active = TRUE, CURRENT_TIMESTAMP, a.resolved_at),
           a.is_active = FALSE
       WHERE a.is_active = TRUE
         AND (p.is_active = FALSE OR p.stock_quantity > p.reorder_threshold)`
    );
    const [rows] = await pool.execute(
      `SELECT a.product_id, p.sku, p.name, a.stock_quantity,
              a.reorder_threshold, a.detected_at
       FROM low_stock_alerts a
       JOIN products p ON p.id = a.product_id
       WHERE a.is_active = TRUE AND p.is_active = TRUE
       ORDER BY a.detected_at, p.name`
    );
    return res.json({ data: rows });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to load low-stock alerts' });
  }
});

router.get('/:productId/movements', async (req, res) => {
  const productId = parseId(req.params.productId);
  if (!productId) return res.status(400).json({ error: 'Invalid product ID' });
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ error: 'limit must be an integer from 1 to 100' });
  }

  try {
    const [rows] = await pool.execute(
      `SELECT id, actor_user_id, order_id, movement_type,
              quantity_delta, note, created_at
       FROM inventory_movements WHERE product_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [productId, limit]
    );
    return res.json({ data: rows });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to load inventory history' });
  }
});

router.patch('/:productId/threshold', async (req, res) => {
  const productId = parseId(req.params.productId);
  const threshold = req.body?.reorderThreshold;
  if (!productId) return res.status(400).json({ error: 'Invalid product ID' });
  if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 2147483647) {
    return res.status(400).json({ error: 'reorderThreshold must be a non-negative integer' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT id, stock_quantity, reorder_threshold, is_active
       FROM products WHERE id = ? FOR UPDATE`,
      [productId]
    );
    if (!rows.length) {
      await connection.rollback();
      return res.status(404).json({ error: 'Product not found' });
    }
    await connection.execute('UPDATE products SET reorder_threshold = ? WHERE id = ?', [
      threshold,
      productId,
    ]);
    rows[0].reorder_threshold = threshold;
    await syncLowStockAlert(connection, rows[0]);
    await connection.commit();
    return res.json({ data: { productId, reorderThreshold: threshold } });
  } catch (_error) {
    if (connection) await connection.rollback();
    return res.status(500).json({ error: 'Unable to update reorder threshold' });
  } finally {
    if (connection) connection.release();
  }
});

router.post('/:productId/adjustments', async (req, res) => {
  const productId = parseId(req.params.productId);
  const { action, reason } = req.body || {};
  const quantity = action === 'correct' ? req.body?.stockQuantity : req.body?.quantity;
  if (!productId) return res.status(400).json({ error: 'Invalid product ID' });
  if (!['add', 'remove', 'correct'].includes(action)) {
    return res.status(400).json({ error: 'action must be add, remove, or correct' });
  }
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < (action === 'correct' ? 0 : 1) ||
    quantity > 2147483647
  ) {
    return res.status(400).json({ error: 'Quantity must be a valid whole number' });
  }
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
    return res.status(400).json({ error: 'A reason of 1-500 characters is required' });
  }

  try {
    const result = await adjustInventory({
      productId,
      actorUserId: req.user.id,
      action,
      quantity,
      reason: reason.trim(),
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ data: result.data });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to adjust inventory' });
  }
});

router.get('/summary', async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT
         COUNT(*) AS totalProducts,
         COALESCE(SUM(stock_quantity), 0) AS totalUnits,
         COALESCE(SUM(CASE WHEN stock_quantity = 0 THEN 1 ELSE 0 END), 0) AS outOfStock,
         COALESCE(SUM(CASE
           WHEN stock_quantity > 0 AND stock_quantity <= reorder_threshold
           THEN 1 ELSE 0 END), 0) AS lowStock
       FROM products
       WHERE is_active = 1`
    );

    return res.json({ data: rows[0] });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to retrieve inventory summary' });
  }
});

router.get('/movements', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const offset = (page - 1) * limit;

  try {
    const [rows] = await pool.execute(
      `SELECT im.id, im.product_id, p.name AS product_name,
              im.actor_user_id, im.order_id, im.movement_type,
              im.quantity_delta, im.note, im.created_at
       FROM inventory_movements im
       JOIN products p ON p.id = im.product_id
       ORDER BY im.created_at DESC, im.id DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    const [countRows] = await pool.execute(
      'SELECT COUNT(*) AS total FROM inventory_movements'
    );

    return res.json({
      data: rows,
      pagination: {
        page,
        limit,
        total: Number(countRows[0].total),
      },
    });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to retrieve inventory movements' });
  }
});


module.exports = router;

