# Commerce Database Schema

The commerce schema is implemented in `backend/database/migrations/`. Apply the migrations to the `project3_db` MySQL database in numeric order:

1. `001_create_catalog_tables.sql`
2. `002_create_commerce_tables.sql`
3. `003_create_auth_sessions.sql`
4. `004_add_payment_idempotency_and_snapshots.sql`
5. `005_add_product_active_status.sql`
6. `006_week3_store_features.sql`
7. `007_week3_inventory_order_engine.sql`

Migration `002` extends the catalog schema. It backfills `products.price_minor_units` from the existing `price` column, copies existing product images into `product_images`, and records positive current stock as opening inventory movements. Apply it once to a database that has already run migration `001`.

Migration `003` adds server-side auth sessions. Only a SHA-256 hash of each random bearer token is stored; sessions expire and can be individually revoked at logout.

Migration `004` adds a payment state separate from fulfillment state, description snapshots on order items, payment-attempt idempotency keys, and a payment-event ledger with a unique provider/event ID. The event ledger stores a payload hash, not the raw provider payload.

Migration `005` adds product activation. Migration `006` adds store coupon, review, and shipment tracking tables. Migration `007` adds product SKUs, expiring stock reservations, order activity, low-stock alert state, shipment fields, and an audited refund lifecycle. Existing `inventory_movements` and `reorder_threshold` fields are reused.

## Entity Relationship Diagram

```mermaid
erDiagram
    users {
        int id PK
        string name
        string email UK
        string role
    }
    auth_sessions {
        bigint id PK
        int user_id FK
        string token_hash UK
        datetime expires_at
        datetime revoked_at
    }
    addresses {
        int id PK
        int user_id FK
        string address_type
        string country_code
        boolean is_default
    }
    categories {
        int id PK
        string name UK
        string slug UK
    }
    products {
        int id PK
        string sku UK
        int category_id FK
        string name
        decimal price
        bigint price_minor_units
        int stock_quantity
    }
    product_images {
        int id PK
        int product_id FK
        string image_url
        int sort_order
    }
    carts {
        int id PK
        int user_id FK
        string status
    }
    cart_items {
        int id PK
        int cart_id FK
        int product_id FK
        int quantity
    }
    orders {
        int id PK
        int user_id FK
        int shipping_address_id FK
        int billing_address_id FK
        string status
        string payment_status
        string tracking_number
        string carrier
        bigint total_minor_units
        string currency
    }
    order_items {
        int id PK
        int order_id FK
        int product_id FK
        string product_name_snapshot
        string description_snapshot
        bigint unit_price_minor_units
        int quantity
    }
    inventory_movements {
        int id PK
        int product_id FK
        int actor_user_id FK
        int order_id FK
        string movement_type
        int quantity_delta
    }
    stock_reservations {
        bigint id PK
        int order_id FK
        int product_id FK
        int quantity
        string status
        datetime expires_at
    }
    order_activity {
        bigint id PK
        int order_id FK
        int actor_user_id FK
        string event_type
        string from_status
        string to_status
        datetime created_at
    }
    low_stock_alerts {
        int product_id PK, FK
        int stock_quantity
        int reorder_threshold
        boolean is_active
    }
    payment_attempts {
        int id PK
        int order_id FK
        string provider
        string provider_reference
        string idempotency_key UK
        string status
        bigint amount_minor_units
    }
    payment_events {
        bigint id PK
        int payment_attempt_id FK
        string provider
        string provider_event_id UK
        string event_type
        string payload_sha256
        string processing_status
    }
    refunds {
        int id PK
        int payment_attempt_id FK
        bigint amount_minor_units
        string status
    }
    coupons {
        int id PK
        string code UK
        string discount_type
        bigint discount_value
        boolean is_active
    }
    coupon_redemptions {
        int id PK
        int coupon_id FK
        int user_id FK
        int order_id FK
    }
    reviews {
        int id PK
        int product_id FK
        int user_id FK
        int rating
        string status
    }
    shipment_events {
        int id PK
        int order_id FK
        string status
        datetime occurred_at
    }

    users ||--o{ addresses : has
    users ||--o{ auth_sessions : signs_in_with
    users ||--o{ carts : owns
    carts ||--o{ cart_items : contains
    products ||--o{ cart_items : added_to
    categories ||--o{ products : groups
    products ||--o{ product_images : has
    users ||--o{ orders : places
    addresses ||--o{ orders : ships_to
    addresses o|--o{ orders : bills_to
    orders ||--|{ order_items : contains
    products o|--o{ order_items : describes
    products ||--o{ inventory_movements : tracks
    users o|--o{ inventory_movements : records
    orders o|--o{ inventory_movements : causes
    orders ||--o{ stock_reservations : reserves
    products ||--o{ stock_reservations : reserved_for
    orders ||--o{ order_activity : records
    users o|--o{ order_activity : performs
    products ||--o| low_stock_alerts : alerts
    orders ||--o{ payment_attempts : has
    payment_attempts ||--o{ refunds : may_receive
    payment_attempts ||--o{ payment_events : receives
    coupons ||--o{ coupon_redemptions : has
    users ||--o{ coupon_redemptions : makes
    orders ||--o{ coupon_redemptions : uses
    products ||--o{ reviews : receives
    users ||--o{ reviews : writes
    orders ||--o{ shipment_events : tracks
```

## Data Conventions

- `products.price_minor_units` is the canonical integer amount for commerce calculations. Migration `002` converts the existing two-decimal `price` to minor units by multiplying by 100. The legacy `price` remains for catalog API compatibility.
- Order totals and item price snapshots are stored in minor units, alongside a three-character currency code. Never use floating-point values for monetary calculations.
- `orders.status` tracks fulfillment; `orders.payment_status` tracks whether the order is unpaid, pending, paid, failed, or refunded. A successful browser redirect never sets this field.
- `order_items.description_snapshot` preserves the description displayed when checkout created the order, in addition to its product-name and unit-price snapshots.
- Fixed coupon `discount_value` is in minor units. Percentage discounts are stored in basis points, where `10000` represents 100%; `maximum_discount_minor_units` caps the resulting discount.
- `order_items` keeps the product name and unit-price snapshots so order history remains meaningful if a product changes. Its `product_id` can be null if the product is removed.
- `inventory_movements.quantity_delta` is positive for stock added and negative for stock removed. `products.stock_quantity` remains the current stock count.
- `stock_reservations` hold quantities until payment, cancellation, or expiry. Only unexpired `reserved` rows reduce available stock; verified payment captures them and decrements on-hand inventory.
- Product rows are the stock-keeping units for this project. `sku` is an optional unique merchant identifier; `reorder_threshold` is the per-SKU alert threshold.
- `order_activity` records lifecycle events with actor, transition, reason, and timestamp. Low-stock alerts remain active until inventory recovers above threshold.
- Refund status follows `requested → approved → processing → refunded`; `rejected`, `failed`, and `cancelled` are terminal outcomes.
- A user's addresses are referenced separately for shipping and billing. `billing_address_id` is optional; the shipping address is required.
- Public registration always creates a customer account. Administrator access is provisioned out of band and checked by backend authorization middleware.
- Session tokens are random, expiring bearer credentials. The database stores token hashes and logout revokes the active token.
- `payment_attempts` records each attempt with a payment provider. `refunds` refer to the attempt being refunded; a separate transactions table is not currently defined.
- `payment_attempts.idempotency_key` makes payment-session creation safe to retry. `payment_events` uniquely identifies a provider event and stores only a hash of the received payload.
- Reviews are unique per user and product. Coupon redemption is unique per coupon and order.
