# Product Catalog API Documentation

## Base URL

http://localhost:5000/api

## Authentication

### Register a Customer

POST /auth/register

Request body:

```json
{
  "name": "Demo Customer",
  "email": "customer@example.com",
  "password": "a-strong-password"
}
```

Public registration always creates a `customer`; a submitted `role` is ignored. Successful registration returns the user, an expiring bearer token, and its expiry timestamp.

### Sign In and Sign Out

- `POST /auth/login` accepts `email` and `password`, then returns an expiring bearer token.
- `GET /auth/me` returns the current user for a valid bearer session.
- `POST /auth/logout` requires `Authorization: Bearer <token>` and revokes that session.
- Protected endpoints return `401` when the token is absent, invalid, expired, or revoked.
- Administrator endpoints return `403` to authenticated non-administrators.

## 1. List Products

GET /products

Returns products with pagination and filtering.

### Query Parameters

| Parameter | Description                     |
| --------- | ------------------------------- |
| page      | Page number                     |
| limit     | Products per page (maximum 100) |
| search    | Search products by name         |
| category  | Filter by category slug         |
| minPrice  | Minimum product price           |
| maxPrice  | Maximum product price           |
| inStock   | true or false                   |

### Example

GET /products?page=1&limit=10

GET /products?search=mouse

GET /products?inStock=true

### Response

{
"data": [],
"pagination": {
"page": 1,
"limit": 10,
"total": 30,
"totalPages": 3
}
}

## 2. Get Product Details

GET /products/:id

Returns details of an individual product.

- 400: Invalid product ID.
- 404: Product not found.
- 500: Server error.

## 3. List Categories

GET /products/categories

Returns available product categories.

Example response:

{
"data": [
{

## 4. Validation

- Page and limit must be positive integers.
- Limit cannot exceed 100.
- Price values must be non-negative numbers.
- Minimum price cannot exceed maximum price.
- inStock accepts only true or false.
- Product IDs must be positive integers.

## 5. Error Handling

The API returns appropriate HTTP status codes.

| Status | Meaning                    |
| ------ | -------------------------- |
| 200    | Successful request         |
| 400    | Invalid query or parameter |
| 404    | Product not found          |
| 500    | Internal server error      |

## 6. Frontend Integration

The frontend can use these endpoints to:

- Display product listings.
- Implement product search.
- Filter by category and price.
- Show only available products.
- Display individual product details.
- Navigate between product pages.
