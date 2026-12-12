ALTER TABLE products
  ADD COLUMN price_minor_units BIGINT UNSIGNED NULL AFTER price;

UPDATE products
SET price_minor_units = CAST(ROUND(price * 100) AS UNSIGNED);

ALTER TABLE products
  MODIFY price_minor_units BIGINT UNSIGNED NOT NULL;

CREATE TABLE IF NOT EXISTS addresses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  address_type ENUM('shipping', 'billing', 'both') NOT NULL DEFAULT 'both',
  recipient_name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  address_line_1 VARCHAR(255) NOT NULL,
  address_line_2 VARCHAR(255),
  city VARCHAR(100) NOT NULL,
  state_region VARCHAR(100) NOT NULL,
  postal_code VARCHAR(20) NOT NULL,
  country_code CHAR(2) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_addresses_user (user_id),
  CONSTRAINT fk_addresses_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS product_images (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  image_url VARCHAR(500) NOT NULL,
  alt_text VARCHAR(255),
  sort_order INT UNSIGNED NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_product_images_product (product_id, sort_order),
  CONSTRAINT fk_product_images_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE CASCADE
);

INSERT INTO product_images (product_id, image_url, is_primary)
SELECT id, image_url, TRUE
FROM products
WHERE image_url IS NOT NULL AND image_url <> '';

CREATE TABLE IF NOT EXISTS carts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  status ENUM('active', 'converted', 'abandoned') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_carts_user_status (user_id, status),
  CONSTRAINT fk_carts_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cart_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cart_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cart_items_cart_product (cart_id, product_id),
  CONSTRAINT chk_cart_items_quantity CHECK (quantity > 0),
  CONSTRAINT fk_cart_items_cart FOREIGN KEY (cart_id)
    REFERENCES carts(id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_items_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_number VARCHAR(40) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  shipping_address_id INT NOT NULL,
  billing_address_id INT,
  status ENUM('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded')
    NOT NULL DEFAULT 'pending',
  currency CHAR(3) NOT NULL,
  subtotal_minor_units BIGINT UNSIGNED NOT NULL,
  discount_minor_units BIGINT UNSIGNED NOT NULL DEFAULT 0,
  tax_minor_units BIGINT UNSIGNED NOT NULL DEFAULT 0,
  shipping_minor_units BIGINT UNSIGNED NOT NULL DEFAULT 0,
  total_minor_units BIGINT UNSIGNED NOT NULL,
  placed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_orders_user_created (user_id, placed_at),
  INDEX idx_orders_status_created (status, placed_at),
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_shipping_address FOREIGN KEY (shipping_address_id)
    REFERENCES addresses(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_billing_address FOREIGN KEY (billing_address_id)
    REFERENCES addresses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS order_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  product_id INT,
  product_name_snapshot VARCHAR(180) NOT NULL,
  sku_snapshot VARCHAR(100),
  quantity INT UNSIGNED NOT NULL,
  unit_price_minor_units BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_order_items_order (order_id),
  INDEX idx_order_items_product (product_id),
  CONSTRAINT chk_order_items_quantity CHECK (quantity > 0),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  actor_user_id INT,
  order_id INT,
  movement_type ENUM('opening', 'restock', 'sale', 'return', 'adjustment') NOT NULL,
  quantity_delta INT NOT NULL,
  note VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_inventory_product_created (product_id, created_at),
  INDEX idx_inventory_order (order_id),
  CONSTRAINT chk_inventory_quantity_delta CHECK (quantity_delta <> 0),
  CONSTRAINT fk_inventory_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE RESTRICT,
  CONSTRAINT fk_inventory_actor FOREIGN KEY (actor_user_id)
    REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_inventory_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT
);

INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, note)
SELECT id, 'opening', stock_quantity, 'Opening inventory at commerce schema migration'
FROM products
WHERE stock_quantity > 0;

CREATE TABLE IF NOT EXISTS payment_attempts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  provider VARCHAR(80) NOT NULL,
  provider_reference VARCHAR(150),
  status ENUM('pending', 'authorized', 'captured', 'failed', 'cancelled', 'refunded')
    NOT NULL DEFAULT 'pending',
  amount_minor_units BIGINT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL,
  failure_reason VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_payment_provider_reference (provider, provider_reference),
  INDEX idx_payment_attempts_order (order_id, created_at),
  CONSTRAINT fk_payment_attempts_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS refunds (
  id INT AUTO_INCREMENT PRIMARY KEY,
  payment_attempt_id INT NOT NULL,
  amount_minor_units BIGINT UNSIGNED NOT NULL,
  status ENUM('pending', 'processed', 'failed', 'cancelled') NOT NULL DEFAULT 'pending',
  reason VARCHAR(500),
  provider_reference VARCHAR(150),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_refunds_payment (payment_attempt_id, created_at),
  CONSTRAINT chk_refunds_amount CHECK (amount_minor_units > 0),
  CONSTRAINT fk_refunds_payment_attempt FOREIGN KEY (payment_attempt_id)
    REFERENCES payment_attempts(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS coupons (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(80) NOT NULL UNIQUE,
  discount_type ENUM('fixed', 'percentage') NOT NULL,
  discount_value BIGINT UNSIGNED NOT NULL,
  minimum_order_minor_units BIGINT UNSIGNED NOT NULL DEFAULT 0,
  maximum_discount_minor_units BIGINT UNSIGNED,
  usage_limit INT UNSIGNED,
  per_user_limit INT UNSIGNED,
  starts_at TIMESTAMP NULL,
  expires_at TIMESTAMP NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_coupons_percentage CHECK (discount_type <> 'percentage' OR discount_value <= 10000),
  CONSTRAINT chk_coupons_validity CHECK (expires_at IS NULL OR starts_at IS NULL OR expires_at > starts_at)
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  coupon_id INT NOT NULL,
  user_id INT NOT NULL,
  order_id INT NOT NULL,
  redeemed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_coupon_redemptions_order (coupon_id, order_id),
  INDEX idx_coupon_redemptions_user (coupon_id, user_id),
  CONSTRAINT fk_coupon_redemptions_coupon FOREIGN KEY (coupon_id)
    REFERENCES coupons(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coupon_redemptions_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_coupon_redemptions_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  user_id INT NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  title VARCHAR(180),
  body TEXT,
  status ENUM('pending', 'published', 'rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reviews_product_user (product_id, user_id),
  INDEX idx_reviews_product_status (product_id, status, created_at),
  CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT fk_reviews_product FOREIGN KEY (product_id)
    REFERENCES products(id) ON DELETE RESTRICT,
  CONSTRAINT fk_reviews_user FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS shipment_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  status ENUM('pending', 'packed', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'exception', 'returned')
    NOT NULL,
  location VARCHAR(180),
  description VARCHAR(500),
  occurred_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_shipment_events_order_time (order_id, occurred_at),
  CONSTRAINT fk_shipment_events_order FOREIGN KEY (order_id)
    REFERENCES orders(id) ON DELETE RESTRICT
);