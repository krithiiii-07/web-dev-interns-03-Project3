const express = require('express');
const pool = require('../config/db');

const router = express.Router();

function parsePositiveInt(value, fallback, max = 1000) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return null;
  return parsed;
}

router.get('/categories', async (_req, res) => {
  try {
    const [rows] = await pool.execute('SELECT id, name, slug FROM categories ORDER BY name');
    return res.json({ data: rows });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch categories' });
  }
});

router.get('/', async (req, res) => {
  const page = parsePositiveInt(req.query.page, 1);
  const limit = parsePositiveInt(req.query.limit, 10, 100);
  const minPrice = req.query.minPrice === undefined ? null : Number(req.query.minPrice);
  const maxPrice = req.query.maxPrice === undefined ? null : Number(req.query.maxPrice);

  if (!page || !limit) {
    return res
      .status(400)
      .json({ error: 'page and limit must be positive integers; limit cannot exceed 100' });
  }
  if (
    (req.query.minPrice !== undefined && (!Number.isFinite(minPrice) || minPrice < 0)) ||
    (req.query.maxPrice !== undefined && (!Number.isFinite(maxPrice) || maxPrice < 0))
  ) {
    return res.status(400).json({ error: 'Price filters must be non-negative numbers' });
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    return res.status(400).json({ error: 'minPrice cannot be greater than maxPrice' });
  }
  if (req.query.inStock !== undefined && !['true', 'false'].includes(req.query.inStock)) {
    return res.status(400).json({ error: 'inStock must be true or false' });
  }

  const conditions = [];
  const params = [];
  if (req.query.search) {
    conditions.push('p.name LIKE ?');
    params.push(`%${String(req.query.search).trim()}%`);
  }
  if (req.query.category) {
    conditions.push('c.slug = ?');
    params.push(String(req.query.category));
  }
  if (minPrice !== null) {
    conditions.push('p.price >= ?');
    params.push(minPrice);
  }
  if (maxPrice !== null) {
    conditions.push('p.price <= ?');
    params.push(maxPrice);
  }
  if (req.query.inStock === 'true') conditions.push('p.stock_quantity > 0');
  if (req.query.inStock === 'false') conditions.push('p.stock_quantity = 0');

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  try {
    const [rows] = await pool.execute(
      `SELECT p.id, p.sku, p.name, p.description, p.price, p.image_url,
              p.stock_quantity, p.reorder_threshold, c.id AS category_id,
              c.name AS category_name, c.slug AS category_slug
       FROM products p JOIN categories c ON c.id = p.category_id
       ${where}
       ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM products p
       JOIN categories c ON c.id = p.category_id ${where}`,
      params
    );
    const total = countRows[0].total;
    return res.json({
      data: rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch products' });
  }
});

router.get('/:id', async (req, res) => {
  const id = parsePositiveInt(req.params.id, null, Number.MAX_SAFE_INTEGER);
  if (!id) return res.status(400).json({ error: 'Product id must be a positive integer' });

  try {
    const [rows] = await pool.execute(
      `SELECT p.id, p.sku, p.name, p.description, p.price, p.image_url,
              p.stock_quantity, p.reorder_threshold, c.id AS category_id,
              c.name AS category_name, c.slug AS category_slug
       FROM products p JOIN categories c ON c.id = p.category_id
       WHERE p.id = ?`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Product not found' });
    return res.json({ data: rows[0] });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch product' });
  }
});

module.exports = router;
