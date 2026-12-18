ALTER TABLE orders
  ADD COLUMN payment_status ENUM('unpaid', 'initiated', 'pending', 'paid', 'failed', 'refunded')
    NOT NULL DEFAULT 'unpaid' AFTER status;

ALTER TABLE order_items
  ADD COLUMN description_snapshot TEXT NULL AFTER product_name_snapshot;

ALTER TABLE payment_attempts
  MODIFY status ENUM(
    'initiated',
    'pending',
    'succeeded',
    'failed',
    'authorized',
    'captured',
    'cancelled',
    'refunded'
  ) NOT NULL DEFAULT 'pending',
  ADD COLUMN idempotency_key VARCHAR(120) NULL AFTER provider_reference,
  ADD UNIQUE KEY uq_payment_attempts_provider_idempotency (provider, idempotency_key);

CREATE TABLE payment_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payment_attempt_id INT NOT NULL,
  provider VARCHAR(80) NOT NULL,
  provider_event_id VARCHAR(191) NOT NULL,
  event_type VARCHAR(120) NOT NULL,
  payload_sha256 CHAR(64) NOT NULL,
  processing_status ENUM('applied', 'ignored') NOT NULL DEFAULT 'applied',
  ignored_reason VARCHAR(255),
  received_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMP NULL,
  UNIQUE KEY uq_payment_events_provider_event (provider, provider_event_id),
  INDEX idx_payment_events_attempt_received (payment_attempt_id, received_at),
  CONSTRAINT fk_payment_events_attempt FOREIGN KEY (payment_attempt_id)
    REFERENCES payment_attempts(id) ON DELETE RESTRICT
);