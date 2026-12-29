# Week 3: Inventory and Order Engine

## Scope

This implementation extends the existing commerce model. `inventory_movements` and `products.reorder_threshold` already exist; migration `007_week3_inventory_order_engine.sql` adds product SKU identifiers, reservations, order activity, low-stock alert state, shipment fields, and audited refund transitions.

## Inventory Rules

- Checkout locks product rows, calculates available stock as on-hand stock minus unexpired reservations, and creates a timed reservation in the same transaction as the order.
- A verified successful payment captures the reservation, decrements on-hand stock, and records a sale movement atomically.
- Failed payment, cancellation, and timeout release reservations. Expired reservations stop reducing available stock even if the cleanup worker has not run yet.
- Admin inventory changes lock the product row, require an action and reason, refuse to reduce on-hand stock below active reservations, and always write an inventory movement.
- A product is low-stock when active and `stock_quantity <= reorder_threshold`. The alert remains active until stock rises above the threshold or the product is deactivated.

## Admin API Contract

All routes below require an active administrator session.

| Method  | Endpoint                                       | Purpose                                              |
| ------- | ---------------------------------------------- | ---------------------------------------------------- |
| `GET`   | `/api/admin/inventory`                         | List SKU stock, threshold, and low-stock state       |
| `GET`   | `/api/admin/inventory/:productId/movements`    | Read movement history                                |
| `GET`   | `/api/admin/inventory/alerts`                  | List active low-stock alerts                         |
| `PATCH` | `/api/admin/inventory/:productId/threshold`    | Set the non-negative reorder threshold               |
| `POST`  | `/api/admin/inventory/:productId/adjustments`  | Add, remove, or correct stock with a required reason |
| `GET`   | `/api/admin/orders?paymentStatus=paid`         | Filter orders by fulfillment/payment status          |
| `PATCH` | `/api/admin/orders/:orderId/status`            | Advance fulfillment and record shipment details      |
| `POST`  | `/api/admin/orders/:orderId/cancel`            | Cancel an eligible pre-shipment order                |
| `GET`   | `/api/admin/orders/:orderId/activity`          | Read the order audit timeline                        |
| `PATCH` | `/api/admin/orders/:orderId/refunds/:refundId` | Advance a refund through a legal state transition    |

Customers can request a refund for their own paid order through `POST /api/orders/:orderId/refunds`; an administrator reviews and advances the request.

## State Transitions

Fulfillment: `pending → processing → shipped → delivered`. Cancellation is allowed before shipment. Shipped orders require both carrier and tracking number.

Refund: `requested → approved → processing → refunded`; `requested → rejected`; `approved/processing → failed`; `requested/approved → cancelled`. Terminal states cannot transition again.

Every reservation, payment-driven stock change, inventory adjustment, fulfillment change, cancellation, and refund transition writes an `order_activity` record when an order is associated with the action.

## Concurrency and Verification

The product row is locked with `SELECT ... FOR UPDATE` before stock availability and active reservations are checked. This serializes checkouts competing for the last unit. All order, reservation, inventory movement, payment, refund, and activity changes that belong together use one database transaction.

Tests cover parallel last-unit reservations, reservation release, stock adjustment audit entries, admin authorization, fulfillment/refund transition rejection, and cancellation eligibility. Migration execution against MySQL is still required as an environment-level integration check.

The payment flow remains a development mock, not a real provider integration. `MOCK_PAYMENT_ENABLED` defaults to `true` in the example development configuration but mock confirmation/webhook routes are disabled in production and can be disabled in other environments by setting it to `false`. A future gateway integration must verify provider signatures before calling the stock-capture path.

## Implementation Progress

The protected inventory list, movement history, low-stock alert list, threshold update, and add/remove/correct adjustment endpoints are implemented. Adjustments require a reason, lock the product row, honor active reservations, write a movement, and synchronize the alert in one transaction. Product create/edit supports optional unique SKUs. Checkout reservations, payment capture/release, admin fulfillment, cancellation, refund transitions, order activity, expiry cleanup, and the admin dashboard are implemented and covered by unit/API/component tests. Running migration `007` and verifying the entire flow against a configured MySQL instance remain deployment-level checks.
