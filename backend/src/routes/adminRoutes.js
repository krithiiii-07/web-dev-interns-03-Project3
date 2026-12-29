const express = require('express');
const pool = require('../config/db');
const { authorize, requireAuth } = require('../middleware/auth');
const { adjustInventory, syncLowStockAlert } = require('../services/inventoryService');

const router = express.Router();
router.use(requireAuth, authorize('admin'));

function parseId(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function validateProduct(body, partial = false) {
  const values = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

  if (!partial || has('name')) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 180) {
      return { error: 'name must be a non-empty string of at most 180 characters' };
    }
    values.name = body.name.trim();
  }
  if (has('sku')) {
    if (
      body.sku !== null &&
      (typeof body.sku !== 'string' || !body.sku.trim() || body.sku.trim().length > 64)
    ) {
      return { error: 'sku must be a non-empty string of at most 64 characters or null' };
    }
    values.sku = body.sku === null ? null : body.sku.trim().toUpperCase();
  } else if (!partial) {
    values.sku = null;
  }
  if (!partial || has('categoryId')) {
    if (!Number.isSafeInteger(body.categoryId) || body.categoryId < 1) {
      return { error: 'categoryId must be a positive integer' };
    }
    values.categoryId = body.categoryId;
  }
  if (!partial || has('priceMinorUnits')) {
    if (
      !Number.isSafeInteger(body.priceMinorUnits) ||
      body.priceMinorUnits < 0 ||
      body.priceMinorUnits > 9999999999
    ) {
      return { error: 'priceMinorUnits must be a non-negative integer within the supported range' };
    }
    values.priceMinorUnits = body.priceMinorUnits;
  }
  if (has('description')) {
    if (
      body.description !== null &&
      (typeof body.description !== 'string' || body.description.length > 20000)
    ) {
      return { error: 'description must be a string of at most 20000 characters or null' };
    }
    values.description = body.description;
  } else if (!partial) {
    values.description = null;
  }
  if (has('imageUrl')) {
    if (
      body.imageUrl !== null &&
      (typeof body.imageUrl !== 'string' || body.imageUrl.length > 500)
    ) {
      return { error: 'imageUrl must be a string of at most 500 characters or null' };
    }
    values.imageUrl = body.imageUrl;
  } else if (!partial) {
    values.imageUrl = null;
  }
  if (has('reorderThreshold')) {
    if (
      !Number.isSafeInteger(body.reorderThreshold) ||
      body.reorderThreshold < 0 ||
      body.reorderThreshold > 2147483647
    ) {
      return { error: 'reorderThreshold must be a non-negative integer' };
    }
    values.reorderThreshold = body.reorderThreshold;
  } else if (!partial) {
    values.reorderThreshold = 5;
  }
  if (!partial) {
    if (
      body.stockQuantity !== undefined &&
      (!Number.isSafeInteger(body.stockQuantity) ||
        body.stockQuantity < 0 ||
        body.stockQuantity > 2147483647)
    ) {
      return { error: 'stockQuantity must be a non-negative integer' };
    }
    values.stockQuantity = body.stockQuantity ?? 0;
  }

  return { values };
}

router.post('/products', async (req, res) => {
  const validation = validateProduct(req.body || {});
  if (validation.error) return res.status(400).json({ error: validation.error });
  const { values } = validation;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO products
       (sku, category_id, name, description, price, price_minor_units, image_url, stock_quantity, reorder_threshold)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        values.sku,
        values.categoryId,
        values.name,
        values.description,
        (values.priceMinorUnits / 100).toFixed(2),
        values.priceMinorUnits,
        values.imageUrl,
        values.stockQuantity,
        values.reorderThreshold,
      ]
    );
    if (values.stockQuantity > 0) {
      await connection.execute(
        `INSERT INTO inventory_movements
         (product_id, actor_user_id, movement_type, quantity_delta, note)
         VALUES (?, ?, 'opening', ?, 'Initial stock on product creation')`,
        [result.insertId, req.user.id, values.stockQuantity]
      );
    }
    await syncLowStockAlert(connection, {
      id: result.insertId,
      is_active: true,
      stock_quantity: values.stockQuantity,
      reorder_threshold: values.reorderThreshold,
    });
    await connection.commit();
    return res.status(201).json({ data: { id: result.insertId, ...values } });
  } catch (error) {
    if (connection) await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'SKU is already assigned to another product' });
    }
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'categoryId does not identify an existing category' });
    }
    return res.status(500).json({ error: 'Unable to create product' });
  } finally {
    if (connection) connection.release();
  }
});

router.patch('/products/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Product id must be a positive integer' });
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'reorderThreshold')) {
    return res
      .status(400)
      .json({ error: 'Use the inventory threshold endpoint to update reorderThreshold' });
  }
  const validation = validateProduct(req.body || {}, true);
  if (validation.error) return res.status(400).json({ error: validation.error });
  const { values } = validation;
  if (!Object.keys(values).length)
    return res.status(400).json({ error: 'Provide at least one product field to update' });

  const updates = [];
  const parameters = [];
  const mappings = {
    sku: 'sku',
    name: 'name',
    categoryId: 'category_id',
    description: 'description',
    imageUrl: 'image_url',
  };
  for (const [key, column] of Object.entries(mappings)) {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      updates.push(`${column} = ?`);
      parameters.push(values[key]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(values, 'priceMinorUnits')) {
    updates.push('price = ?', 'price_minor_units = ?');
    parameters.push((values.priceMinorUnits / 100).toFixed(2), values.priceMinorUnits);
  }

  try {
    const [existing] = await pool.execute('SELECT id FROM products WHERE id = ?', [id]);
    if (!existing.length) return res.status(404).json({ error: 'Product not found' });
    await pool.execute(`UPDATE products SET ${updates.join(', ')} WHERE id = ?`, [
      ...parameters,
      id,
    ]);
    return res.json({ data: { id, ...values } });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'SKU is already assigned to another product' });
    }
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'categoryId does not identify an existing category' });
    }
    return res.status(500).json({ error: 'Unable to update product' });
  }
});

router.patch('/products/:id/stock', async (req, res) => {
  const id = parseId(req.params.id);
  const { stockQuantity, note } = req.body || {};
  if (!id) return res.status(400).json({ error: 'Product id must be a positive integer' });
  if (!Number.isSafeInteger(stockQuantity) || stockQuantity < 0 || stockQuantity > 2147483647) {
    return res.status(400).json({ error: 'stockQuantity must be a non-negative integer' });
  }
  if (typeof note !== 'string' || !note.trim() || note.trim().length > 500) {
    return res.status(400).json({ error: 'A reason of 1-500 characters is required' });
  }

  try {
    const result = await adjustInventory({
      productId: id,
      actorUserId: req.user.id,
      action: 'correct',
      quantity: stockQuantity,
      reason: note.trim(),
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ data: result.data });
  } catch (_error) {
    return res.status(500).json({ error: 'Unable to update stock' });
  }
});

module.exports = router;
