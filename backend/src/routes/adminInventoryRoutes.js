const express = require('express');
const pool = require('../config/db');
const { requireAuth, authorize } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth, authorize('admin'));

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
