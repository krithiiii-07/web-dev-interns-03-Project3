# Run this script from the Qveto-2 project root in PowerShell.
# It creates Krithiha's Week 1 backend seed + catalog API files.
$ErrorActionPreference = "Stop"

$files = @{
"backend/src/config/db.js" = @'
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'project3_db',
  waitForConnections: true,
  connectionLimit: 10,
});

module.exports = pool;
'@

"backend/src/routes/productRoutes.js" = @'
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
    const [rows] = await pool.execute(
      'SELECT id, name, slug FROM categories ORDER BY name'
    );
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
    return res.status(400).json({ error: 'page and limit must be positive integers; limit cannot exceed 100' });
  }
  if ((req.query.minPrice !== undefined && (!Number.isFinite(minPrice) || minPrice < 0)) ||
      (req.query.maxPrice !== undefined && (!Number.isFinite(maxPrice) || maxPrice < 0))) {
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
      `SELECT p.id, p.name, p.description, p.price, p.image_url,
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
  const id = parsePositiveInt(req.params.id, null);
  if (!id) return res.status(400).json({ error: 'Product id must be a positive integer' });

  try {
    const [rows] = await pool.execute(
      `SELECT p.id, p.name, p.description, p.price, p.image_url,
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
'@

"backend/src/app.js" = @'
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const productRoutes = require('./routes/productRoutes');

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:5173' }));
app.use(express.json());
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api/products', productRoutes);

module.exports = app;
'@

"backend/src/server.js" = @'
require('dotenv').config();
const app = require('./app');

const port = Number(process.env.PORT || 5000);
app.listen(port, () => {
  console.log(`Backend running on http://localhost:${port}`);
});
'@

"backend/database/migrations/001_create_catalog_tables.sql" = @'
CREATE DATABASE IF NOT EXISTS project3_db;
USE project3_db;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('customer', 'admin') NOT NULL DEFAULT 'customer',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(120) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_id INT NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT,
  price DECIMAL(10,2) NOT NULL,
  image_url VARCHAR(500),
  stock_quantity INT NOT NULL DEFAULT 0,
  reorder_threshold INT NOT NULL DEFAULT 5,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id),
  CHECK (price >= 0),
  CHECK (stock_quantity >= 0),
  CHECK (reorder_threshold >= 0)
);
'@

"backend/database/seed/seed.js" = @'
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../../src/config/db');

const categories = [
  ['Electronics', 'electronics'],
  ['Home & Kitchen', 'home-kitchen'],
  ['Fashion', 'fashion'],
  ['Books', 'books'],
  ['Sports', 'sports'],
];

const products = [
  ['Wireless Mouse', 'Ergonomic wireless mouse', 599, 35, 8, 1],
  ['Bluetooth Headphones', 'Over-ear wireless headphones', 1999, 12, 5, 1],
  ['USB-C Cable', 'Fast charging cable', 299, 50, 10, 1],
  ['Laptop Stand', 'Adjustable aluminium stand', 1299, 7, 5, 1],
  ['Power Bank', '10000mAh portable charger', 1499, 0, 6, 1],
  ['LED Desk Lamp', 'Dimmable study lamp', 899, 18, 5, 2],
  ['Water Bottle', 'Insulated stainless steel bottle', 499, 40, 8, 2],
  ['Storage Organizer', 'Multi-purpose storage box', 349, 22, 5, 2],
  ['Cookware Set', 'Non-stick cookware set', 2499, 6, 4, 2],
  ['Coffee Mug', 'Ceramic coffee mug', 199, 0, 5, 2],
  ['Cotton T-Shirt', 'Regular fit cotton t-shirt', 499, 30, 8, 3],
  ['Denim Jeans', 'Classic fit denim jeans', 1299, 14, 5, 3],
  ['Backpack', 'Everyday laptop backpack', 999, 9, 5, 3],
  ['Running Shoes', 'Lightweight running shoes', 2199, 4, 6, 3],
  ['Wrist Watch', 'Minimal everyday wrist watch', 1599, 11, 4, 3],
  ['JavaScript Basics', 'Beginner programming guide', 450, 25, 5, 4],
  ['Clean Code', 'Software craftsmanship book', 650, 8, 5, 4],
  ['Data Structures', 'Data structures and algorithms guide', 550, 16, 5, 4],
  ['Web Development', 'Full-stack web development guide', 720, 3, 5, 4],
  ['Database Systems', 'Introduction to database systems', 680, 13, 4, 4],
  ['Yoga Mat', 'Non-slip exercise yoga mat', 799, 20, 5, 5],
  ['Skipping Rope', 'Adjustable skipping rope', 249, 45, 10, 5],
  ['Dumbbell Set', 'Pair of 2kg dumbbells', 899, 5, 5, 5],
  ['Football', 'Training football', 699, 17, 5, 5],
  ['Cricket Bat', 'Practice cricket bat', 1199, 2, 4, 5],
  ['Webcam', '1080p USB webcam', 1799, 10, 4, 1],
  ['Keyboard', 'Compact USB keyboard', 799, 28, 7, 1],
  ['Air Fryer', 'Compact digital air fryer', 3999, 3, 4, 2],
  ['Hoodie', 'Fleece casual hoodie', 1099, 15, 5, 3],
  ['Notebook Set', 'Pack of three notebooks', 199, 60, 12, 4],
];

async function seed() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    for (const [name, slug] of categories) {
      await connection.execute(
        'INSERT INTO categories (name, slug) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
        [name, slug]
      );
    }

    const [categoryRows] = await connection.execute('SELECT id, slug FROM categories');
    const categoryIds = Object.fromEntries(categoryRows.map((row) => [row.slug, row.id]));
    for (const [name, description, price, stock, threshold, categoryNumber] of products) {
      const slug = categories[categoryNumber - 1][1];
      await connection.execute(
        `INSERT INTO products
         (category_id, name, description, price, stock_quantity, reorder_threshold)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [categoryIds[slug], name, description, price, stock, threshold]
      );
    }

    const adminHash = await bcrypt.hash('Admin@12345', 10);
    const customerHash = await bcrypt.hash('Customer@12345', 10);
    await connection.execute(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES (?, ?, ?, 'admin')
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      ['Demo Admin', 'admin@example.com', adminHash]
    );
    await connection.execute(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES (?, ?, ?, 'customer')
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      ['Demo Customer', 'customer@example.com', customerHash]
    );

    await connection.commit();
    console.log('Seed completed: 5 categories, 30 products, 2 demo users.');
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await pool.end();
  }
}

seed().catch((error) => {
  console.error('Seed failed:', error.message);
  process.exit(1);
});
'@

"backend/tests/catalog.test.js" = @'
jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

describe('Catalog API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('GET /api/products returns paginated products', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, name: 'Wireless Mouse' }]])
      .mockResolvedValueOnce([[{ total: 1 }]]);

    const response = await request(app).get('/api/products?page=1&limit=10');

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.pagination.total).toBe(1);
  });

  test('rejects invalid pagination', async () => {
    const response = await request(app).get('/api/products?page=0');
    expect(response.status).toBe(400);
  });

  test('rejects invalid price range', async () => {
    const response = await request(app).get('/api/products?minPrice=100&maxPrice=10');
    expect(response.status).toBe(400);
  });

  test('returns product details', async () => {
    pool.execute.mockResolvedValueOnce([[{ id: 1, name: 'Wireless Mouse' }]]);
    const response = await request(app).get('/api/products/1');
    expect(response.status).toBe(200);
    expect(response.body.data.name).toBe('Wireless Mouse');
  });

  test('returns 404 for missing product', async () => {
    pool.execute.mockResolvedValueOnce([[]]);
    const response = await request(app).get('/api/products/9999');
    expect(response.status).toBe(404);
  });
});
'@
}

foreach ($entry in $files.GetEnumerator()) {
    $parent = Split-Path $entry.Key -Parent
    if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    Set-Content -Path $entry.Key -Value $entry.Value -Encoding UTF8
}

# Ensure backend scripts exist.
Push-Location backend
npm pkg set scripts.start="node src/server.js"
npm pkg set scripts.dev="nodemon src/server.js"
npm pkg set scripts.test="jest --runInBand"
npm pkg set scripts.seed="node database/seed/seed.js"
Pop-Location

Write-Host "Week 1 backend files created. Review them before committing." -ForegroundColor Green
