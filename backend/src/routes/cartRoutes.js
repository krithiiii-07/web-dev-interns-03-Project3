const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const MAX_QUANTITY = 99;

function validQuantity(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY;
}

async function getOrCreateCart(db, userId) {
  const [rows] = await db.execute(
    "SELECT id FROM carts WHERE user_id = ? AND status = 'active' LIMIT 1",
    [userId]
  );

  if (rows.length) return rows[0].id;

  const [result] = await db.execute(
    "INSERT INTO carts (user_id, status) VALUES (?, 'active')",
    [userId]
  );
  return result.insertId;
}

async function withTransaction(callback) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get('/', async (req, res) => {
  try {
    const cartId = await getOrCreateCart(pool, req.user.id);
    const [items] = await pool.execute(
      `SELECT ci.product_id, ci.quantity, p.name, p.description,
              p.price, p.price_minor_units, p.image_url,
              p.stock_quantity, p.is_active
       FROM cart_items ci
       JOIN carts c ON c.id = ci.cart_id
       JOIN products p ON p.id = ci.product_id
       WHERE ci.cart_id = ? AND c.user_id = ?
       ORDER BY ci.id`,
      [cartId, req.user.id]
    );

    return res.json({
      data: {
        items,
        totalItems: items.reduce((sum, item) => sum + item.quantity, 0)
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch cart' });
  }
});

router.post('/items', async (req, res) => {
  const productId = Number(req.body?.productId);
  const quantity = req.body?.quantity;

  if (!Number.isSafeInteger(productId) || productId < 1 || !validQuantity(quantity)) {
    return res.status(400).json({
      error: 'Provide a valid productId and quantity between 1 and 99'
    });
  }

  try {
    const result = await withTransaction(async connection => {
      const [products] = await connection.execute(
        'SELECT id, stock_quantity, is_active FROM products WHERE id = ? FOR UPDATE',
        [productId]
      );

      if (!products.length) return { status: 404, error: 'Product not found' };
      const product = products[0];

      if (!product.is_active) return { status: 400, error: 'Product is inactive' };
      if (product.stock_quantity < 1) return { status: 409, error: 'Product is out of stock' };

      const cartId = await getOrCreateCart(connection, req.user.id);
      const [existing] = await connection.execute(
        'SELECT quantity FROM cart_items WHERE cart_id = ? AND product_id = ? FOR UPDATE',
        [cartId, productId]
      );

      const newQuantity = quantity + (existing[0]?.quantity || 0);
      if (newQuantity > product.stock_quantity) {
        return { status: 409, error: 'Requested quantity exceeds available stock' };
      }

      if (existing.length) {
        await connection.execute(
          'UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND product_id = ?',
          [newQuantity, cartId, productId]
        );
      } else {
        await connection.execute(
          'INSERT INTO cart_items (cart_id, product_id, quantity) VALUES (?, ?, ?)',
          [cartId, productId, quantity]
        );
      }

      return { status: 200, data: { productId, quantity: newQuantity } };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(result.status).json({ data: result.data });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to update cart' });
  }
});

router.patch('/items/:productId', async (req, res) => {
  const productId = Number(req.params.productId);
  const quantity = req.body?.quantity;

  if (!Number.isSafeInteger(productId) || productId < 1 || !validQuantity(quantity)) {
    return res.status(400).json({ error: 'Invalid product id or quantity' });
  }

  try {
    const result = await withTransaction(async connection => {
      const [products] = await connection.execute(
        'SELECT id, stock_quantity, is_active FROM products WHERE id = ? FOR UPDATE',
        [productId]
      );

      if (!products.length) return { status: 404, error: 'Product not found' };
      if (!products[0].is_active) return { status: 400, error: 'Product is inactive' };
      if (quantity > products[0].stock_quantity) {
        return { status: 409, error: 'Requested quantity exceeds available stock' };
      }

      const [carts] = await connection.execute(
        "SELECT id FROM carts WHERE user_id = ? AND status = 'active' LIMIT 1",
        [req.user.id]
      );
      if (!carts.length) return { status: 404, error: 'Cart item not found' };

      const [result] = await connection.execute(
        'UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND product_id = ?',
        [quantity, carts[0].id, productId]
      );

      if (!result.affectedRows) return { status: 404, error: 'Cart item not found' };
      return { status: 200, data: { productId, quantity } };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ data: result.data });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to update cart item' });
  }
});

router.delete('/items/:productId', async (req, res) => {
  const productId = Number(req.params.productId);
  if (!Number.isSafeInteger(productId) || productId < 1) {
    return res.status(400).json({ error: 'Invalid product id' });
  }

  try {
    const [result] = await pool.execute(
      `DELETE ci FROM cart_items ci
       JOIN carts c ON c.id = ci.cart_id
       WHERE c.user_id = ? AND c.status = 'active' AND ci.product_id = ?`,
      [req.user.id, productId]
    );

    if (!result.affectedRows) return res.status(404).json({ error: 'Cart item not found' });
    return res.status(204).end();
  } catch (error) {
    return res.status(500).json({ error: 'Unable to remove cart item' });
  }
});

router.delete('/', async (req, res) => {
  try {
    await pool.execute(
      `DELETE ci FROM cart_items ci
       JOIN carts c ON c.id = ci.cart_id
       WHERE c.user_id = ? AND c.status = 'active'`,
      [req.user.id]
    );
    return res.status(204).end();
  } catch (error) {
    return res.status(500).json({ error: 'Unable to clear cart' });
  }
});

module.exports = router;
