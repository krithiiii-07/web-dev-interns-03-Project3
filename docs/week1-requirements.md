# Week 1 Requirements: Commerce Foundation

## Goal

Deliver a runnable commerce foundation with a customer catalog, customer authentication, and server-enforced administrator access. The Week 1 scope is based on the Project 2 team plan; the supplied Web Dev PDF describes Project 1 (the recruitment/ATS application) and is not the scope for this repository.

## Roles and Permissions

| Capability                                  | Customer | Administrator |
| ------------------------------------------- | -------: | ------------: |
| Register a customer account and sign in/out |      Yes |   Sign in/out |
| Browse categories and products              |      Yes |           Yes |
| Create or update catalog products           |       No |           Yes |
| Adjust product stock                        |       No |           Yes |
| Access protected API routes                 |       No |           Yes |

Public registration must always create a `customer`. An administrator account is provisioned out of band; clients cannot choose an elevated role in a request body. Authorization is enforced by backend middleware, not by hiding frontend controls.

## Week 1 Journeys

1. A visitor opens the storefront, browses categories/products, searches by name, and filters by category, price, or availability.
2. A visitor registers with valid details, then signs in with the account password.
3. An authenticated customer can sign out; expired or revoked sessions cannot access protected routes.
4. An administrator signs in and can create/update catalog entries and adjust stock through protected API endpoints.
5. Invalid input receives a clear client error; unauthorized and forbidden requests do not mutate data.

## Initial API Contract

| Method and path                | Access        | Purpose                              |
| ------------------------------ | ------------- | ------------------------------------ |
| `POST /api/auth/register`      | Public        | Create a customer account            |
| `POST /api/auth/login`         | Public        | Start an expiring session            |
| `POST /api/auth/logout`        | Authenticated | Revoke the current session           |
| `GET /api/products`            | Public        | Paginated catalog with filters       |
| `GET /api/products/:id`        | Public        | Product details                      |
| `GET /api/products/categories` | Public        | Category list                        |
| `/api/admin/products`          | Administrator | Create and update products and stock |

## Data and Security Rules

- Use the existing MySQL schema and ordered migrations; keep monetary calculations in integer minor units.
- Hash passwords with bcrypt. Never return password hashes or session secrets from API responses.
- Generate expiring, unpredictable sessions on the server. Store only a one-way hash of each session token; logout revokes only the active token.
- Validate auth and catalog input on the server, use parameterized SQL, and reject role escalation.
- Keep secrets and local uploads out of Git. Use only synthetic demo data.

## Week 1 Completion Checks

- A clean local setup can install dependencies, apply migrations, seed data, start both services, and run tests using the documented commands.
- Backend tests cover successful and failed login, registration validation, logout/revocation, and customer denial of administrator routes.
- Frontend tests cover key storefront and authentication states; the storefront loads live catalog data from the API.
- README, API docs, and schema docs agree with the implemented paths and setup.
