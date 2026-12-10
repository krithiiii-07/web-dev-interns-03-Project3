jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

describe('Catalog API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('GET /api/products returns paginated products', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, name: 'Wireless Mouse' }]])
      .mockResolvedValueOnce([[{ total: 1 }]]);

    const response = await request(app).get('/api/products?page=1&limit=10');

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.pagination.total).toBe(1);
  });

  test('rejects invalid pagination', async () => {
    const response = await request(app).get('/api/products?page=0');
    expect(response.status).toBe(400);
  });

  test('rejects invalid price range', async () => {
    const response = await request(app).get('/api/products?minPrice=100&maxPrice=10');
    expect(response.status).toBe(400);
  });

  test('returns product details', async () => {
    pool.execute.mockResolvedValueOnce([[{ id: 1, name: 'Wireless Mouse' }]]);
    const response = await request(app).get('/api/products/1');
    expect(response.status).toBe(200);
    expect(response.body.data.name).toBe('Wireless Mouse');
  });

  test('returns 404 for missing product', async () => {
    pool.execute.mockResolvedValueOnce([[]]);
    const response = await request(app).get('/api/products/9999');
    expect(response.status).toBe(404);
  });
});
