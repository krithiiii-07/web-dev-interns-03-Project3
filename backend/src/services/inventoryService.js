const pool = require('../config/db');

async function syncLowStockAlert(connection, product) {
  const isLow = Boolean(product.is_active) && product.stock_quantity <= product.reorder_threshold;
  if (isLow) {
    await connection.execute(
      `INSERT INTO low_stock_alerts
       (product_id, stock_quantity, reorder_threshold, is_active, detected_at, resolved_at)
       VALUES (?, ?, ?, TRUE, CURRENT_TIMESTAMP, NULL)
       ON DUPLICATE KEY UPDATE
         detected_at = IF(is_active = FALSE, CURRENT_TIMESTAMP, detected_at),
         stock_quantity = VALUES(stock_quantity),
         reorder_threshold = VALUES(reorder_threshold),
         is_active = TRUE,
         resolved_at = NULL`,
      [product.id, product.stock_quantity, product.reorder_threshold]
    );
    return;
  }

  await connection.execute(
    `UPDATE low_stock_alerts
     SET stock_quantity = ?, reorder_threshold = ?,
       resolved_at = IF(is_active = TRUE, CURRENT_TIMESTAMP, resolved_at),
       is_active = FALSE
     WHERE product_id = ?`,
    [product.stock_quantity, product.reorder_threshold, product.id]
  );
}

async function getReservedQuantity(connection, productId) {
  const [rows] = await connection.execute(
    `SELECT quantity
     FROM stock_reservations
     WHERE product_id = ? AND status = 'reserved'
       AND expires_at > CURRENT_TIMESTAMP
     FOR UPDATE`,
    [productId]
  );
  return rows.reduce((total, row) => total + Number(row.quantity), 0);
}

async function adjustInventory({ productId, actorUserId, action, quantity, reason }) {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [products] = await connection.execute(
      `SELECT id, sku, name, stock_quantity, reorder_threshold, is_active
       FROM products WHERE id = ? FOR UPDATE`,
      [productId]
    );
    if (!products.length) {
      await connection.rollback();
      return { error: 'Product not found', status: 404 };
    }

    const product = products[0];
    const currentStock = Number(product.stock_quantity);
    const reservedQuantity = await getReservedQuantity(connection, productId);
    const targetStock =
      action === 'add'
        ? currentStock + quantity
        : action === 'remove'
          ? currentStock - quantity
          : quantity;
    if (!Number.isSafeInteger(targetStock) || targetStock < 0 || targetStock > 2147483647) {
      await connection.rollback();
      return { error: 'Adjustment would produce an invalid stock quantity', status: 400 };
    }
    if (targetStock < reservedQuantity) {
      await connection.rollback();
      return { error: 'Stock cannot be lower than active reservations', status: 409 };
    }
    const quantityDelta = targetStock - currentStock;
    if (!quantityDelta) {
      await connection.rollback();
      return { error: 'Stock quantity is unchanged', status: 400 };
    }

    await connection.execute('UPDATE products SET stock_quantity = ? WHERE id = ?', [
      targetStock,
      productId,
    ]);
    await connection.execute(
      `INSERT INTO inventory_movements
       (product_id, actor_user_id, movement_type, quantity_delta, note)
       VALUES (?, ?, ?, ?, ?)`,
      [
        productId,
        actorUserId,
        quantityDelta > 0 && action === 'add' ? 'restock' : 'adjustment',
        quantityDelta,
        reason,
      ]
    );
    product.stock_quantity = targetStock;
    await syncLowStockAlert(connection, product);
    await connection.commit();
    return { data: { productId, sku: product.sku, stockQuantity: targetStock, quantityDelta } };
  } catch (error) {
    if (connection) await connection.rollback();
    throw error;
  } finally {
    if (connection) connection.release();
  }
}

module.exports = { adjustInventory, getReservedQuantity, syncLowStockAlert };
