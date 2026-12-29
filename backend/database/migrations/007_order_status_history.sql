CREATE TABLE IF NOT EXISTS order_status_history (
  id INT NOT NULL AUTO_INCREMENT,
  order_id INT NOT NULL,
  changed_by_user_id INT DEFAULT NULL,
  previous_status ENUM('pending','confirmed','processing','shipped','delivered','cancelled','refunded') DEFAULT NULL,
  new_status ENUM('pending','confirmed','processing','shipped','delivered','cancelled','refunded') NOT NULL,
  note VARCHAR(500) DEFAULT NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_order_status_history_order_created (order_id, created_at),
  KEY idx_order_status_history_actor (changed_by_user_id),
  CONSTRAINT fk_order_status_history_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  CONSTRAINT fk_order_status_history_actor FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
