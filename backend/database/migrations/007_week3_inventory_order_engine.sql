ALTER TABLE products
  ADD COLUMN sku VARCHAR(64) NULL AFTER id,
  ADD UNIQUE KEY uq_products_sku (sku);

ALTER TABLE orders
  ADD COLUMN tracking_number VARCHAR(120) NULL AFTER payment_status,
  ADD COLUMN carrier VARCHAR(100) NULL AFTER tracking_number,
  ADD COLUMN shipped_at TIMESTAMP NULL,
  ADD COLUMN delivered_at TIMESTAMP NULL,
  ADD COLUMN cancelled_at TIMESTAMP NULL,
  ADD COLUMN cancellation_reason VARCHAR(500) NULL;

CREATE TABLE stock_reservations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  status ENUM('reserved', 'captured', 'released', 'expired', 'cancelled') NOT NULL DEFAULT 'reserved',
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_stock_reservations_order_product (order_id, product_id),
  INDEX idx_stock_reservations_product_active (product_id, status, expires_at),
  INDEX idx_stock_reservations_expiry (status, expires_at),
  CONSTRAINT chk_stock_reservations_quantity CHECK (quantity > 0),
  CONSTRAINT fk_stock_reservations_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_stock_reservations_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE RESTRICT
);

CREATE TABLE order_activity (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  actor_user_id INT NULL,
  event_type VARCHAR(80) NOT NULL,
  from_status VARCHAR(40) NULL,
  to_status VARCHAR(40) NULL,
  reason VARCHAR(500) NULL,
  details JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_order_activity_order_time (order_id, created_at),
  CONSTRAINT fk_order_activity_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_order_activity_actor FOREIGN KEY (actor_user_id)
    REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE low_stock_alerts (
  product_id INT PRIMARY KEY,
  stock_quantity INT UNSIGNED NOT NULL,
  reorder_threshold INT UNSIGNED NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  detected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMP NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_low_stock_alerts_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE CASCADE
);

ALTER TABLE refunds
  MODIFY status ENUM(
    'pending', 'processed', 'failed', 'cancelled',
    'requested', 'approved', 'processing', 'refunded', 'rejected'
  ) NOT NULL DEFAULT 'requested',
  ADD COLUMN requested_by INT NULL AFTER reason,
  ADD COLUMN reviewed_by INT NULL AFTER requested_by,
  ADD COLUMN processed_by INT NULL AFTER reviewed_by,
  ADD COLUMN reviewed_at TIMESTAMP NULL AFTER processed_by,
  ADD COLUMN failure_reason VARCHAR(500) NULL AFTER provider_reference;

UPDATE refunds SET status = 'requested' WHERE status = 'pending';
UPDATE refunds SET status = 'refunded' WHERE status = 'processed';

ALTER TABLE refunds
  MODIFY status ENUM('requested', 'approved', 'processing', 'refunded', 'rejected', 'failed', 'cancelled')
    NOT NULL DEFAULT 'requested',
  ADD CONSTRAINT fk_refunds_requested_by FOREIGN KEY (requested_by)
    REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_refunds_reviewed_by FOREIGN KEY (reviewed_by)
    REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_refunds_processed_by FOREIGN KEY (processed_by)
    REFERENCES users(id) ON DELETE SET NULL;
