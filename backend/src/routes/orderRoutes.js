const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const {
  ReservationError,
  recordOrderActivity,
  reserveStockForOrder,
} = require('../services/stockReservationService');
const { cancelOrder, requestRefund } = require('../services/orderLifecycleService');

const router = express.Router();
router.use(requireAuth);

router.post('/checkout', async (req, res) => {
  const shippingAddressId = Number(req.body?.shippingAddressId);
  const billingAddressId =
    req.body?.billingAddressId == null ? null : Number(req.body.billingAddressId);
  const couponCode = String(req.body?.couponCode || '')
    .trim()
    .toUpperCase();

  if (
    !Number.isSafeInteger(shippingAddressId) ||
    shippingAddressId < 1 ||
    (billingAddressId !== null && (!Number.isSafeInteger(billingAddressId) || billingAddressId < 1))
  ) {
    return res.status(400).json({ error: 'Valid address IDs are required' });
  }

  if (couponCode.length > 64) {
    return res.status(400).json({ error: 'Invalid coupon code' });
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

    if (
      !addresses.some((a) => a.id === shippingAddressId) ||
      (billingAddressId && !addresses.some((a) => a.id === billingAddressId))
    ) {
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
        ORDER BY p.id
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
      if (!item.is_active) {
        await connection.rollback();
        return res.status(409).json({
          error: `Inactive product: ${item.name}`,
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

    // Revalidate the coupon using the database subtotal inside this transaction.
    let coupon = null;
    let discount = 0;

    if (couponCode) {
      const [coupons] = await connection.execute(
        'SELECT * FROM coupons WHERE code = ? AND is_active = TRUE FOR UPDATE',
        [couponCode]
      );

      if (!coupons.length) {
        await connection.rollback();
        return res.status(400).json({ error: 'Coupon not found or inactive' });
      }

      coupon = coupons[0];

      if (coupon.expires_at && new Date(coupon.expires_at) <= new Date()) {
        await connection.rollback();
        return res.status(400).json({ error: 'Coupon has expired' });
      }

      if (subtotal < Number(coupon.minimum_order_minor_units)) {
        await connection.rollback();
        return res.status(400).json({ error: 'Minimum order amount not reached' });
      }

      if (coupon.usage_limit !== null && Number(coupon.usage_count) >= Number(coupon.usage_limit)) {
        await connection.rollback();
        return res.status(400).json({ error: 'Coupon usage limit reached' });
      }

      if (coupon.per_user_limit !== null) {
        const [used] = await connection.execute(
          'SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
          [coupon.id, req.user.id]
        );

        if (Number(used[0].total) >= Number(coupon.per_user_limit)) {
          await connection.rollback();
          return res.status(400).json({ error: 'You have reached this coupon usage limit' });
        }
      }

      discount =
        coupon.discount_type === 'percentage'
          ? Math.floor((subtotal * Number(coupon.discount_value)) / 100)
          : Math.min(subtotal, Number(coupon.discount_value));
    }

    const total = subtotal - discount;
    const orderNumber = 'ORD-' + require('crypto').randomUUID().replaceAll('-', '').toUpperCase();

    const [order] = await connection.execute(
      `INSERT INTO orders
       (order_number, user_id, shipping_address_id, billing_address_id,
        status, payment_status, currency, subtotal_minor_units,
        discount_minor_units, tax_minor_units, shipping_minor_units,
        total_minor_units)
       VALUES (?, ?, ?, ?, 'pending', 'unpaid', 'INR', ?, ?, 0, 0, ?)`,
      [orderNumber, req.user.id, shippingAddressId, billingAddressId, subtotal, discount, total]
    );

    await recordOrderActivity(connection, {
      orderId: order.insertId,
      actorUserId: req.user.id,
      eventType: 'order_created',
      fromStatus: null,
      toStatus: 'pending',
      reason: 'Customer checkout',
    });

    for (const item of items) {
      await connection.execute(
        `INSERT INTO order_items
         (order_id, product_id, product_name_snapshot, description_snapshot,
          quantity, unit_price_minor_units)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          order.insertId,
          item.product_id,
          item.name,
          item.description || null,
          item.quantity,
          item.price_minor_units,
        ]
      );
    }

    const reservation = await reserveStockForOrder(connection, {
      orderId: order.insertId,
      actorUserId: req.user.id,
      items,
    });

    if (coupon) {
      await connection.execute(
        `INSERT INTO coupon_redemptions
         (coupon_id, user_id, order_id, discount_minor_units)
         VALUES (?, ?, ?, ?)`,
        [coupon.id, req.user.id, order.insertId, discount]
      );

      await connection.execute('UPDATE coupons SET usage_count = usage_count + 1 WHERE id = ?', [
        coupon.id,
      ]);
    }

    await connection.execute("UPDATE carts SET status = 'converted' WHERE id = ?", [cartId]);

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
        discountMinorUnits: discount,
        totalMinorUnits: total,
        reservationExpiresAt: reservation.expiresAt.toISOString(),
        couponCode: coupon?.code || null,
      },
    });
  } catch (error) {
    if (connection) await connection.rollback();
    if (error instanceof ReservationError) {
      return res.status(error.status).json({ error: error.message });
    }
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
    const [orders] = await pool.execute(`SELECT * FROM orders WHERE id = ? AND user_id = ?`, [
      id,
      req.user.id,
    ]);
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

router.post('/:id/refunds', async (req, res) => {
  const orderId = Number(req.params.id);
  const amount = req.body?.amountMinorUnits;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }
  if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 1)) {
    return res.status(400).json({ error: 'amountMinorUnits must be a positive integer' });
  }
  if (!reason || reason.length > 500) {
    return res.status(400).json({ error: 'A refund reason of 1-500 characters is required' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const result = await requestRefund(connection, {
      orderId,
      userId: req.user.id,
      amountMinorUnits: amount,
      reason,
    });
    if (result.error) {
      await connection.rollback();
      return res.status(result.status).json({ error: result.error });
    }
    await connection.commit();
    return res.status(201).json({ data: result.data });
  } catch (_error) {
    if (connection) await connection.rollback();
    return res.status(500).json({ error: 'Unable to request refund' });
  } finally {
    if (connection) connection.release();
  }
});

router.post('/:id/cancel', async (req, res) => {
  const id = Number(req.params.id);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid order ID' });
  }
  if (!reason || reason.length > 500) {
    return res.status(400).json({ error: 'A cancellation reason of 1-500 characters is required' });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const result = await cancelOrder(connection, {
      orderId: id,
      actorUserId: req.user.id,
      ownerUserId: req.user.id,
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

module.exports = router;
