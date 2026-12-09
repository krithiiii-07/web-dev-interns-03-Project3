# Project 3

## About the Project

A collaborative full-stack web development project built to provide a scalable, secure and user-friendly application.

## Technology Stack

### Frontend
- React.js
- Vite
- HTML5
- CSS3
- Axios
- React Router

### Backend
- Node.js
- Express.js
- JWT Authentication
- bcryptjs
- Multer
- Helmet

### Database
- MySQL
- mysql2

### Testing
- Jest
- Supertest
- Vitest
- React Testing Library

### Code Quality
- ESLint
- Prettier

## Project Structure

- frontend/ - React frontend
- backend/ - Express backend
- database/migrations/ - Database schema migrations
- database/seed/ - Initial and test data
- tests/ - Application tests
- docs/ - Technical documentation
- uploads/ - Uploaded files (not tracked by Git)

## Prerequisites

- Node.js
- npm
- MySQL Server
- Git

## Installation

### 1. Clone the repository

git clone https://github.com/krithiiii-07/web-dev-interns-03-Project3.git

cd web-dev-interns-03-Project3

### 2. Install root dependencies

npm install

### 3. Install frontend dependencies

cd frontend
npm install

### 4. Install backend dependencies

cd ../backend
npm install

### 5. Configure environment variables

Copy .env.example to .env and update the local configuration.

### 6. Run the application

Start the backend:

cd backend
npm run dev

Start the frontend in another terminal:

cd frontend
npm run dev

## Testing

Backend:

cd backend
npm test

Frontend:

cd frontend
npm run test:run

## Code Quality

npm run lint
npm run format:check

## Git Workflow

- main: Stable and runnable branch.
- feature branches: Individual development work.
- Pull requests: Required for merging into main.
- Code reviews: At least one team member should review changes.

## Contributors

Add team member names and responsibilities here.

## License

To be decided.
