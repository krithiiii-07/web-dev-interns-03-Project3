const crypto = require('crypto');
const pool = require('../config/db');

const MAX_INTEGER = Number.MAX_SAFE_INTEGER;

function requireId(value, field) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) {
    throw new TypeError(`${field} must be a positive integer`);
  }
  return value;
}

function requireAmount(value, field) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_INTEGER) {
    throw new TypeError(`${field} must be a non-negative safe integer in minor units`);
  }
  return value;
}

function prepareOrder(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Order input is required');
  const userId = requireId(input.userId, 'userId');
  const shippingAddressId = requireId(input.shippingAddressId, 'shippingAddressId');
  const billingAddressId =
    input.billingAddressId == null ? null : requireId(input.billingAddressId, 'billingAddressId');
  const currency = typeof input.currency === 'string' ? input.currency : '';
  if (!/^[A-Z]{3}$/.test(currency))
    throw new TypeError('currency must be a three-letter uppercase code');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new TypeError('At least one order item is required');
  }

  let subtotalMinorUnits = 0;
  const items = input.items.map((item, index) => {
    if (!item || typeof item !== 'object') throw new TypeError(`items[${index}] must be an object`);
    const productId = requireId(item.productId, `items[${index}].productId`);
    const quantity = item.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2147483647) {
      throw new TypeError(`items[${index}].quantity must be a positive integer`);
    }
    const nameSnapshot = typeof item.nameSnapshot === 'string' ? item.nameSnapshot.trim() : '';
    if (!nameSnapshot || nameSnapshot.length > 180) {
      throw new TypeError(`items[${index}].nameSnapshot must be 1-180 characters`);
    }
    const descriptionSnapshot = item.descriptionSnapshot == null ? null : item.descriptionSnapshot;
    if (descriptionSnapshot !== null && typeof descriptionSnapshot !== 'string') {
      throw new TypeError(`items[${index}].descriptionSnapshot must be a string or null`);
    }
    if (descriptionSnapshot !== null && Buffer.byteLength(descriptionSnapshot, 'utf8') > 65535) {
      throw new TypeError(`items[${index}].descriptionSnapshot exceeds the MySQL TEXT limit`);
    }
    const skuSnapshot = item.skuSnapshot == null ? null : item.skuSnapshot;
    if (skuSnapshot !== null && (typeof skuSnapshot !== 'string' || skuSnapshot.length > 100)) {
      throw new TypeError(`items[${index}].skuSnapshot must be at most 100 characters`);
    }
    const unitPriceMinorUnits = requireAmount(
      item.unitPriceMinorUnits,
      `items[${index}].unitPriceMinorUnits`
    );
    const lineTotalMinorUnits = unitPriceMinorUnits * quantity;
    if (!Number.isSafeInteger(lineTotalMinorUnits)) {
      throw new TypeError(`items[${index}] line total exceeds the supported range`);
    }
    subtotalMinorUnits += lineTotalMinorUnits;
    if (!Number.isSafeInteger(subtotalMinorUnits)) {
      throw new TypeError('Order subtotal exceeds the supported range');
    }

    return {
      productId,
      nameSnapshot,
      descriptionSnapshot,
      skuSnapshot,
      quantity,
      unitPriceMinorUnits,
      lineTotalMinorUnits,
    };
  });

  const discountMinorUnits = requireAmount(input.discountMinorUnits ?? 0, 'discountMinorUnits');
  const taxMinorUnits = requireAmount(input.taxMinorUnits ?? 0, 'taxMinorUnits');
  const shippingMinorUnits = requireAmount(input.shippingMinorUnits ?? 0, 'shippingMinorUnits');
  if (discountMinorUnits > subtotalMinorUnits) {
    throw new TypeError('discountMinorUnits cannot exceed the order subtotal');
  }
  const totalMinorUnits =
    subtotalMinorUnits - discountMinorUnits + taxMinorUnits + shippingMinorUnits;
  if (!Number.isSafeInteger(totalMinorUnits)) {
    throw new TypeError('Order total exceeds the supported range');
  }

  return {
    userId,
    shippingAddressId,
    billingAddressId,
    currency,
    subtotalMinorUnits,
    discountMinorUnits,
    taxMinorUnits,
    shippingMinorUnits,
    totalMinorUnits,
    items,
  };
}

async function createOrder(input) {
  const order = prepareOrder(input);
  const orderNumber = `ORD-${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      `INSERT INTO orders
       (order_number, user_id, shipping_address_id, billing_address_id, status, payment_status,
        currency, subtotal_minor_units, discount_minor_units, tax_minor_units,
        shipping_minor_units, total_minor_units)
       VALUES (?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber,
        order.userId,
        order.shippingAddressId,
        order.billingAddressId,
        order.currency,
        order.subtotalMinorUnits,
        order.discountMinorUnits,
        order.taxMinorUnits,
        order.shippingMinorUnits,
        order.totalMinorUnits,
      ]
    );

    for (const item of order.items) {
      await connection.execute(
        `INSERT INTO order_items
         (order_id, product_id, product_name_snapshot, description_snapshot, sku_snapshot,
          quantity, unit_price_minor_units)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          result.insertId,
          item.productId,
          item.nameSnapshot,
          item.descriptionSnapshot,
          item.skuSnapshot,
          item.quantity,
          item.unitPriceMinorUnits,
        ]
      );
    }

    await connection.commit();
    return {
      id: result.insertId,
      orderNumber,
      status: 'pending',
      paymentStatus: 'unpaid',
      currency: order.currency,
      subtotalMinorUnits: order.subtotalMinorUnits,
      discountMinorUnits: order.discountMinorUnits,
      taxMinorUnits: order.taxMinorUnits,
      shippingMinorUnits: order.shippingMinorUnits,
      totalMinorUnits: order.totalMinorUnits,
      items: order.items,
    };
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (_rollbackError) {
        // Preserve the original database error.
      }
    }
    throw error;
  } finally {
    if (connection) connection.release();
  }
}

module.exports = { createOrder };
