const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

function requireAdmin(req, res, next) {
  if (!['admin', 'ADMIN'].includes(req.user?.role)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// ADMIN: Create coupon
router.post('/admin/coupons', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      code, discountType, discountValue,
      minimumOrderMinorUnits = 0,
      expiresAt = null, usageLimit = null, perUserLimit = null
    } = req.body;

    if (!code || !['percentage', 'fixed'].includes(discountType) ||
        !Number.isSafeInteger(discountValue) || discountValue <= 0 ||
        (discountType === 'percentage' && discountValue > 100)) {
      return res.status(400).json({ error: 'Invalid coupon details' });
    }

    if (!Number.isSafeInteger(minimumOrderMinorUnits) || minimumOrderMinorUnits < 0) {
      return res.status(400).json({ error: 'Invalid minimum order amount' });
    }

    const [result] = await pool.execute(
      `INSERT INTO coupons
       (code, discount_type, discount_value, minimum_order_minor_units,
        expires_at, usage_limit, per_user_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [code.trim().toUpperCase(), discountType, discountValue,
       minimumOrderMinorUnits, expiresAt, usageLimit, perUserLimit]
    );

    res.status(201).json({ message: 'Coupon created', data: { id: result.insertId } });
  } catch (error) {
    res.status(error.code === 'ER_DUP_ENTRY' ? 409 : 500)
      .json({ error: error.code === 'ER_DUP_ENTRY' ? 'Coupon code already exists' : 'Could not create coupon' });
  }
});

// ADMIN: List coupons
router.get('/admin/coupons', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute('SELECT * FROM coupons ORDER BY created_at DESC');
    res.json({ data: rows });
  } catch (error) {
    res.status(500).json({ error: 'Could not load coupons' });
  }
});

// ADMIN: Enable or disable coupon
router.patch('/admin/coupons/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 ||
        typeof req.body.isActive !== 'boolean') {
      return res.status(400).json({ error: 'Valid coupon ID and isActive value are required' });
    }

    const [result] = await pool.execute(
      'UPDATE coupons SET is_active = ? WHERE id = ?',
      [req.body.isActive, id]
    );

    if (!result.affectedRows) return res.status(404).json({ error: 'Coupon not found' });
    res.json({ message: 'Coupon updated' });
  } catch (error) {
    res.status(500).json({ error: 'Could not update coupon' });
  }
});

// CUSTOMER: Validate coupon and calculate server-side discount
router.post('/coupons/validate', requireAuth, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotalMinorUnits);

    if (!code || !Number.isSafeInteger(subtotal) || subtotal < 0) {
      return res.status(400).json({ error: 'Valid coupon code and subtotal are required' });
    }

    const [rows] = await pool.execute(
      'SELECT * FROM coupons WHERE code = ? AND is_active = TRUE LIMIT 1',
      [code]
    );

    if (!rows.length) return res.status(404).json({ error: 'Coupon not found or inactive' });

    const coupon = rows[0];

    if (coupon.expires_at && new Date(coupon.expires_at) <= new Date()) {
      return res.status(400).json({ error: 'Coupon has expired' });
    }

    if (subtotal < Number(coupon.minimum_order_minor_units)) {
      return res.status(400).json({ error: 'Minimum order amount not reached' });
    }

    if (coupon.usage_limit !== null && coupon.usage_count >= coupon.usage_limit) {
      return res.status(400).json({ error: 'Coupon usage limit reached' });
    }

    if (coupon.per_user_limit !== null) {
      const [used] = await pool.execute(
        'SELECT COUNT(*) AS total FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
        [coupon.id, req.user.id]
      );

      if (Number(used[0].total) >= coupon.per_user_limit) {
        return res.status(400).json({ error: 'You have reached this coupon usage limit' });
      }
    }

    const discount = coupon.discount_type === 'percentage'
      ? Math.floor(subtotal * Number(coupon.discount_value) / 100)
      : Math.min(subtotal, Number(coupon.discount_value));

    res.json({
      message: 'Coupon is valid',
      data: {
        couponId: coupon.id,
        code: coupon.code,
        subtotalMinorUnits: subtotal,
        discountMinorUnits: discount,
        totalMinorUnits: subtotal - discount
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Could not validate coupon' });
  }
});

// CUSTOMER: List approved product reviews
router.get('/products/:productId/reviews', async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return res.status(400).json({ error: 'Invalid product ID' });
    }

    const [rows] = await pool.execute(
      `SELECT id, product_id, user_id, rating, review_text, created_at
       FROM reviews
       WHERE product_id = ? AND status = 'approved'
       ORDER BY created_at DESC`,
      [productId]
    );

    const [average] = await pool.execute(
      `SELECT COUNT(*) AS reviewCount, COALESCE(AVG(rating), 0) AS averageRating
       FROM reviews WHERE product_id = ? AND status = 'approved'`,
      [productId]
    );

    res.json({ data: rows, summary: average[0] });
  } catch (error) {
    res.status(500).json({ error: 'Could not load reviews' });
  }
});

// CUSTOMER: Submit review after a paid purchase
router.post('/products/:productId/reviews', requireAuth, async (req, res) => {
  try {
    const productId = Number(req.params.productId);
    const rating = Number(req.body.rating);
    const reviewText = String(req.body.reviewText || '').trim();
    const orderId = Number(req.body.orderId);

    if (!Number.isSafeInteger(productId) || productId < 1 ||
        !Number.isSafeInteger(orderId) || orderId < 1 ||
        !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        reviewText.length > 2000) {
      return res.status(400).json({ error: 'Invalid review details' });
    }

    const [purchases] = await pool.execute(
      `SELECT oi.id
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE oi.product_id = ? AND o.id = ? AND o.user_id = ?
         AND o.payment_status = 'paid'
       LIMIT 1`,
      [productId, orderId, req.user.id]
    );

    if (!purchases.length) {
      return res.status(403).json({ error: 'A paid purchase is required to review this product' });
    }

    const [result] = await pool.execute(
      `INSERT INTO reviews (product_id, user_id, order_id, rating, review_text)
       VALUES (?, ?, ?, ?, ?)`,
      [productId, req.user.id, orderId, rating, reviewText || null]
    );

    res.status(201).json({
      message: 'Review submitted for moderation',
      data: { id: result.insertId, status: 'pending' }
    });
  } catch (error) {
    res.status(error.code === 'ER_DUP_ENTRY' ? 409 : 500)
      .json({ error: error.code === 'ER_DUP_ENTRY'
        ? 'You have already reviewed this product'
        : 'Could not submit review' });
  }
});

// CUSTOMER: Edit own review
router.patch('/reviews/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const rating = Number(req.body.rating);
    const reviewText = String(req.body.reviewText || '').trim();

    if (!Number.isSafeInteger(id) || id < 1 ||
        !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        reviewText.length > 2000) {
      return res.status(400).json({ error: 'Invalid review details' });
    }

    const [result] = await pool.execute(
      `UPDATE reviews SET rating = ?, review_text = ?, status = 'pending'
       WHERE id = ? AND user_id = ?`,
      [rating, reviewText || null, id, req.user.id]
    );

    if (!result.affectedRows) return res.status(404).json({ error: 'Review not found' });
    res.json({ message: 'Review updated and sent for moderation' });
  } catch (error) {
    res.status(500).json({ error: 'Could not update review' });
  }
});

// CUSTOMER: Delete own review
router.delete('/reviews/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM reviews WHERE id = ? AND user_id = ?',
      [id, req.user.id]
    );

    if (!result.affectedRows) return res.status(404).json({ error: 'Review not found' });
    res.json({ message: 'Review deleted' });
  } catch (error) {
    res.status(500).json({ error: 'Could not delete review' });
  }
});


// ADMIN: List product reviews for moderation
router.get('/admin/reviews', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT r.id, r.product_id, r.user_id, r.order_id,
              r.rating, r.review_text, r.status, r.created_at,
              p.name AS product_name,
              u.name AS customer_name
       FROM reviews r
       JOIN products p ON p.id = r.product_id
       JOIN users u ON u.id = r.user_id
       ORDER BY
         CASE r.status
           WHEN 'pending' THEN 0
           WHEN 'approved' THEN 1
           ELSE 2
         END,
         r.created_at DESC`
    );

    res.json({ data: rows });
  } catch (error) {
    res.status(500).json({ error: 'Could not load reviews for moderation' });
  }
});
// ADMIN: Approve or hide review
router.patch('/admin/reviews/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = req.body.status;

    if (!Number.isSafeInteger(id) || id < 1 ||
        !['approved', 'hidden'].includes(status)) {
      return res.status(400).json({ error: 'Valid review ID and moderation status are required' });
    }

    const [result] = await pool.execute(
      'UPDATE reviews SET status = ? WHERE id = ?',
      [status, id]
    );

    if (!result.affectedRows) return res.status(404).json({ error: 'Review not found' });
    res.json({ message: 'Review moderation updated' });
  } catch (error) {
    res.status(500).json({ error: 'Could not moderate review' });
  }
});

// CUSTOMER: List own orders and tracking events
router.get('/orders/tracking', requireAuth, async (req, res) => {
  try {
    const [orders] = await pool.execute(
      `SELECT id, order_number, status, payment_status, created_at
       FROM orders WHERE user_id = ? ORDER BY created_at DESC`,
      [req.user.id]
    );

    for (const order of orders) {
      const [events] = await pool.execute(
        `SELECT status, description, location, created_at
         FROM shipment_events WHERE order_id = ?
         ORDER BY created_at ASC, id ASC`,
        [order.id]
      );
      order.trackingEvents = events;
    }

    res.json({ data: orders });
  } catch (error) {
    res.status(500).json({ error: 'Could not load order tracking' });
  }
});

// CUSTOMER: View one own order's tracking timeline
router.get('/orders/:id/tracking', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }

    const [orders] = await pool.execute(
      `SELECT id, order_number, status, payment_status, created_at
       FROM orders WHERE id = ? AND user_id = ?`,
      [id, req.user.id]
    );

    if (!orders.length) return res.status(404).json({ error: 'Order not found' });

    const [events] = await pool.execute(
      `SELECT status, description, location, created_at
       FROM shipment_events WHERE order_id = ?
       ORDER BY created_at ASC, id ASC`,
      [id]
    );

    res.json({ data: { ...orders[0], trackingEvents: events } });
  } catch (error) {
    res.status(500).json({ error: 'Could not load order tracking' });
  }
});

module.exports = router;

