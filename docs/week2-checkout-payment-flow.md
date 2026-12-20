# Week 2 — Checkout and Payment Workflow

**Project:** E-commerce & Inventory Platform  
**Purpose:** Document the expected server-side checkout and payment workflow before implementation.

> **Security rule:** The backend is the source of truth for product prices, totals, stock, and payment status. Never trust prices, totals, or a payment-success flag sent by the browser.

## 1. Checkout flow

1. The customer signs in and requests their cart.
2. The customer selects or submits a delivery address.
3. The frontend sends the address ID and checkout request. It does not submit trusted prices or a trusted total.
4. The backend loads the customer's cart, product records, current prices, active status, and available stock.
5. The backend rejects an empty cart, invalid address, inactive product, or insufficient stock.
6. The backend calculates item totals and the final total using integer minor units.
7. Within a database transaction, the backend creates the order and order-item snapshots.
8. The backend returns an order ID, server-calculated totals, and initial order/payment status.
9. The payment workflow creates a sandbox payment session or a clearly labelled mock payment attempt linked to the order.
10. The backend updates payment/order state only after a verified provider result or controlled mock result.

## 2. Suggested API contract

| Method   | Endpoint                               | Purpose                    | Important checks                                        |
| -------- | -------------------------------------- | -------------------------- | ------------------------------------------------------- |
| `GET`    | `/api/cart`                            | Get customer's cart        | Identify customer from authentication                   |
| `POST`   | `/api/cart/items`                      | Add a product              | Product exists, active, quantity valid, stock available |
| `PATCH`  | `/api/cart/items/:itemId`              | Change quantity            | Item belongs to customer; quantity valid and in stock   |
| `DELETE` | `/api/cart/items/:itemId`              | Remove an item             | Item belongs to customer                                |
| `DELETE` | `/api/cart`                            | Clear cart                 | Clear only signed-in customer's cart                    |
| `GET`    | `/api/addresses`                       | List saved addresses       | Return only customer's addresses                        |
| `POST`   | `/api/addresses`                       | Add an address             | Validate required fields                                |
| `PATCH`  | `/api/addresses/:addressId`            | Edit an address            | Address belongs to customer                             |
| `DELETE` | `/api/addresses/:addressId`            | Delete an address          | Address belongs to customer                             |
| `POST`   | `/api/checkout`                        | Create order from cart     | Recheck cart, address, stock and prices                 |
| `POST`   | `/api/orders/:orderId/payment-session` | Start sandbox/mock payment | Order belongs to customer and is payable                |
| `GET`    | `/api/orders/:orderId`                 | Fetch order/payment status | Customer ownership or admin authorization               |

These are proposed paths. Align them with the routes actually chosen by the team before implementation.

## 3. Server-side calculation rules

- Read product prices from the database at checkout time.
- Ignore any `price`, `subtotal`, `total`, or `paid` value supplied by the client.
- Store money as integer minor units (for example, paise), not floating-point values.
- Calculate each line total as `unit price × validated quantity`.
- Save price and product-description snapshots in `order_items`.
- Recheck stock during checkout; availability may have changed since the item was added.
- Use a database transaction for order and order-item creation. Roll back if validation or an insert fails.

## 4. Payment state model

```text
Initiated
   |
   v
Pending -----> Succeeded
   |
   +---------> Failed
```

- A browser redirect to a success page is not proof of payment.
- Verify provider webhook signatures (or use a controlled mock event in mock mode).
- Store provider event IDs with a unique constraint so an event cannot be applied twice.
- Make processing idempotent: a repeated event must not create another payment or change a final result.
- Reject or safely ignore invalid and out-of-order events according to documented transition rules.
- Never store or log raw card details.
- Keep provider keys and webhook secrets in environment variables; commit only placeholder names in `.env.example`.

## 5. Minimum test plan

| Scenario                                                   | Expected result                                     |
| ---------------------------------------------------------- | --------------------------------------------------- |
| Empty cart checkout                                        | Rejected; no order created                          |
| Invalid or another user's address                          | Rejected                                            |
| Quantity is zero, negative, fractional, or above the limit | Rejected                                            |
| Product is inactive or unknown                             | Rejected                                            |
| Stock is insufficient or changed during checkout           | Rejected safely; no partial order                   |
| Client submits a tampered product price                    | Client price ignored; database price used           |
| Client submits `paid: true`                                | Flag ignored; order remains unpaid until verified   |
| Valid checkout                                             | Order and item snapshots created with server totals |
| Invalid payment event/signature                            | No paid status; event rejected                      |
| Duplicate provider event ID                                | No duplicate processing                             |
| Out-of-order payment event                                 | No invalid state transition                         |
| Valid verified payment event                               | Payment and order state updated once                |

## 6. Evidence to attach when implementation is complete

- Migration/PR references for orders, order items and payment attempts.
- Cart and checkout API test results.
- Example request/response with synthetic data (no secrets or real customer details).
- Sandbox/mock test output for success, failure and duplicate events.
- Webhook verification and idempotency test names.
- End-to-end test result for cart → checkout → payment → confirmation.

**Implementation status:** Migration `004_add_payment_idempotency_and_snapshots.sql` extends the existing order and payment schema with description snapshots, separate payment state, payment-attempt idempotency keys, and unique provider event storage. A transaction-backed order data layer now persists server-prepared order snapshots and recomputes integer totals. Cart, checkout, address, payment-session, webhook, and order-status APIs remain to be implemented by the assigned owners.
