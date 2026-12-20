const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.post('/checkout', async (req, res) => {
  const shippingAddressId = Number(req.body?.shippingAddressId);
  const billingAddressId = req.body?.billingAddressId == null
    ? null : Number(req.body.billingAddressId);

  if (!Number.isSafeInteger(shippingAddressId) || shippingAddressId < 1 ||
      (billingAddressId !== null &&
       (!Number.isSafeInteger(billingAddressId) || billingAddressId < 1))) {
    return res.status(400).json({ error: 'Valid address IDs are required' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [addresses] = await connection.execute(
      `SELECT id FROM addresses
       WHERE user_id = ? AND id IN (?, ?)
       AND address_type IN ('shipping', 'both')`,
      [req.user.id, shippingAddressId, billingAddressId || shippingAddressId]
    );

    if (!addresses.some(a => a.id === shippingAddressId) ||
        (billingAddressId && !addresses.some(a => a.id === billingAddressId))) {
      await connection.rollback();
      return res.status(400).json({ error: 'Invalid or inaccessible address' });
    }

    const [carts] = await connection.execute(
      "SELECT id FROM carts WHERE user_id = ? AND status = 'active' FOR UPDATE",
      [req.user.id]
    );

    if (!carts.length) {
      await connection.rollback();
      return res.status(400).json({ error: 'Cart is empty' });
    }

    const cartId = carts[0].id;
    const [items] = await connection.execute(
      `SELECT ci.product_id, ci.quantity, p.name, p.description,
              p.price_minor_units, p.stock_quantity, p.is_active
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
       WHERE ci.cart_id = ?
       FOR UPDATE`,
      [cartId]
    );

    if (!items.length) {
      await connection.rollback();
      return res.status(400).json({ error: 'Cart is empty' });
    }

    let subtotal = 0;
    for (const item of items) {
      const price = Number(item.price_minor_units);
      if (!item.is_active || item.stock_quantity < item.quantity) {
        await connection.rollback();
        return res.status(409).json({
          error: `Insufficient stock or inactive product: ${item.name}`
        });
      }
      if (!Number.isSafeInteger(price) || price < 0) {
        throw new Error('Invalid product price in database');
      }
      subtotal += price * item.quantity;
      if (!Number.isSafeInteger(subtotal)) {
        throw new Error('Order total exceeds supported range');
      }
    }

    const orderNumber = 'ORD-' + require('crypto').randomUUID()
      .replaceAll('-', '').toUpperCase();

    const [order] = await connection.execute(
      `INSERT INTO orders
       (order_number, user_id, shipping_address_id, billing_address_id,
        status, payment_status, currency, subtotal_minor_units,
        discount_minor_units, tax_minor_units, shipping_minor_units,
        total_minor_units)
       VALUES (?, ?, ?, ?, 'pending', 'unpaid', 'INR', ?, 0, 0, 0, ?)`,
      [orderNumber, req.user.id, shippingAddressId,
       billingAddressId, subtotal, subtotal]
    );

    for (const item of items) {
      await connection.execute(
        `INSERT INTO order_items
         (order_id, product_id, product_name_snapshot, description_snapshot,
          quantity, unit_price_minor_units)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [order.insertId, item.product_id, item.name,
         item.description || null, item.quantity,
         item.price_minor_units]
      );

      await connection.execute(
        `UPDATE products
         SET stock_quantity = stock_quantity - ?
         WHERE id = ? AND stock_quantity >= ?`,
        [item.quantity, item.product_id, item.quantity]
      );

      await connection.execute(
        `INSERT INTO inventory_movements
         (product_id, actor_user_id, order_id, movement_type,
          quantity_delta, note)
         VALUES (?, ?, ?, 'sale', ?, 'Customer checkout')`,
        [item.product_id, req.user.id, order.insertId, -item.quantity]
      );
    }

    await connection.execute(
      "UPDATE carts SET status = 'converted' WHERE id = ?",
      [cartId]
    );

    await connection.commit();

    return res.status(201).json({
      message: 'Order created successfully',
      data: {
        orderId: order.insertId,
        orderNumber,
        status: 'pending',
        paymentStatus: 'unpaid',
        currency: 'INR',
        subtotalMinorUnits: subtotal,
        totalMinorUnits: subtotal
      }
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error('Checkout error:', error);
    return res.status(500).json({ error: 'Checkout failed' });
  } finally {
    if (connection) connection.release();
  }
});

router.get('/', async (req, res) => {
  try {
    const [orders] = await pool.execute(
      `SELECT id, order_number, status, payment_status, currency,
              subtotal_minor_units, total_minor_units, placed_at
       FROM orders WHERE user_id = ? ORDER BY id DESC`,
      [req.user.id]
    );
    return res.json({ data: orders });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch orders' });
  }
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }

  try {
    const [orders] = await pool.execute(
      `SELECT * FROM orders WHERE id = ? AND user_id = ?`,
      [id, req.user.id]
    );
    if (!orders.length) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const [items] = await pool.execute(
      `SELECT product_id, product_name_snapshot, description_snapshot,
              quantity, unit_price_minor_units
       FROM order_items WHERE order_id = ?`,
      [id]
    );

    return res.json({ data: { ...orders[0], items } });
  } catch (error) {
    return res.status(500).json({ error: 'Unable to fetch order' });
  }
});

module.exports = router;
