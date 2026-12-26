# Qveto Commerce

Project 2 is a full-stack commerce application for customers to browse a product catalog and for administrators to manage catalog data. Week 1 establishes the runnable project, database foundation, catalog API, authentication boundary, and connected frontend shell.

## Stack

- Frontend: React and Vite
- Backend: Node.js and Express
- Database: MySQL with `mysql2`
- Authentication: password hashing and expiring bearer sessions
- Tests: Jest/Supertest for the backend and Vitest/Testing Library for the frontend

## Repository Layout

- `frontend/`: React application
- `backend/`: Express API, migrations, seed data, and backend tests
- `backend/database/migrations/`: ordered MySQL migrations
- `docs/`: API, schema, and requirements documentation
- `uploads/`: local upload directory; contents are ignored by Git

## Local Setup

Requirements: Node.js 20 or newer, npm, MySQL 8 or newer, and Git.

1. Install repository tooling, frontend dependencies, and backend dependencies:

   ```sh
   npm ci
   npm --prefix frontend ci
   npm --prefix backend ci
   ```

2. Create local environment files and set database credentials:

   ```sh
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env
   ```

3. Create the database and apply migrations in order:

   ```sh
   mysql -u root -p < backend/database/migrations/001_create_catalog_tables.sql
   mysql -u root -p project3_db < backend/database/migrations/002_create_commerce_tables.sql
   mysql -u root -p project3_db < backend/database/migrations/003_create_auth_sessions.sql
   mysql -u root -p project3_db < backend/database/migrations/004_add_payment_idempotency_and_snapshots.sql
   mysql -u root -p project3_db < backend/database/migrations/005_add_product_active_status.sql
   mysql -u root -p project3_db < backend/database/migrations/006_week3_store_features.sql
   mysql -u root -p project3_db < backend/database/migrations/007_week3_inventory_order_engine.sql
   ```

4. Seed demo catalog data:

   ```sh
   cd backend && npm run seed
   ```

5. Start the API and frontend in separate terminals:

   ```sh
   cd backend && npm run dev
   ```

   ```sh
   cd frontend && npm run dev
   ```

The API listens on `http://localhost:5000`; Vite serves the frontend on `http://localhost:5173`.

## Checks

```sh
npm test
npm run build
npm run lint
npm run format:check
```

See [Week 1 requirements](docs/week1-requirements.md), [Week 3 inventory and order engine](docs/week3-inventory-order-engine.md), [catalog API](docs/catalog-api.md), and [database schema](docs/database-schema.md).

## Git Workflow

Keep `main` runnable. Use an individual feature branch, make focused commits, and merge through a reviewed pull request.
