jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
  getConnection: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

const customerToken = 'c'.repeat(43);
const adminToken = 'a'.repeat(43);

function authenticate(role = 'customer') {
  pool.execute.mockResolvedValueOnce([
    [{
      id: role === 'admin' ? 1 : 7,
      name: role === 'admin' ? 'Admin' : 'Customer',
      email: role === 'admin' ? 'admin@example.com' : 'customer@example.com',
      role,
    }],
  ]);
}

describe('Product Reviews API', () => {
  beforeEach(() => jest.clearAllMocks());

  test('lists only approved reviews for a product', async () => {
    pool.execute
      .mockResolvedValueOnce([[
        { id: 1, product_id: 10, rating: 5, review_text: 'Excellent product' },
      ]])
      .mockResolvedValueOnce([[
        { reviewCount: 1, averageRating: 5 },
      ]]);

    const response = await request(app)
      .get('/api/store/products/10/reviews');

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].rating).toBe(5);
    expect(response.body.summary.averageRating).toBe(5);
  });

  test('submits a review after a paid purchase', async () => {
    authenticate();

    pool.execute
      .mockResolvedValueOnce([[{ id: 50 }]])
      .mockResolvedValueOnce([{ insertId: 12 }]);

    const response = await request(app)
      .post('/api/store/products/10/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: 50,
        rating: 5,
        reviewText: 'Very good product',
      });

    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe('pending');
    expect(pool.execute).toHaveBeenCalledTimes(3);
  });

  test('rejects a review without a qualifying paid purchase', async () => {
    authenticate();
    pool.execute.mockResolvedValueOnce([[]]);

    const response = await request(app)
      .post('/api/store/products/10/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: 50,
        rating: 4,
        reviewText: 'Good product',
      });

    expect(response.status).toBe(403);
    expect(pool.execute).toHaveBeenCalledTimes(2);
  });

  test('rejects an invalid review rating', async () => {
    authenticate();

    const response = await request(app)
      .post('/api/store/products/10/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: 50,
        rating: 6,
        reviewText: 'Invalid rating',
      });

    expect(response.status).toBe(400);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });

  test('allows a customer to edit their own review', async () => {
    authenticate();
    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

    const response = await request(app)
      .patch('/api/store/reviews/12')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        rating: 4,
        reviewText: 'Updated review',
      });

    expect(response.status).toBe(200);
    expect(pool.execute).toHaveBeenCalledTimes(2);
  });

  test('allows a customer to delete their own review', async () => {
    authenticate();
    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

    const response = await request(app)
      .delete('/api/store/reviews/12')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Review deleted');
  });

  test('allows an admin to approve a review', async () => {
    authenticate('admin');
    pool.execute.mockResolvedValueOnce([{ affectedRows: 1 }]);

    const response = await request(app)
      .patch('/api/store/admin/reviews/12')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved' });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Review moderation updated');
  });

  test('rejects review moderation by a customer', async () => {
    authenticate('customer');

    const response = await request(app)
      .patch('/api/store/admin/reviews/12')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ status: 'approved' });

    expect(response.status).toBe(403);
  });
});


describe('Review ownership security', () => {
  beforeEach(() => jest.clearAllMocks());

  test('prevents a customer from editing another customer review', async () => {
    authenticate('customer');
    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

    const response = await request(app)
      .patch('/api/store/reviews/99')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        rating: 1,
        reviewText: 'Unauthorized edit',
      });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Review not found');

    const [query, params] = pool.execute.mock.calls[1];
    expect(query).toContain('WHERE id = ? AND user_id = ?');
    expect(params).toEqual([1, 'Unauthorized edit', 99, 7]);
  });

  test('prevents a customer from deleting another customer review', async () => {
    authenticate('customer');
    pool.execute.mockResolvedValueOnce([{ affectedRows: 0 }]);

    const response = await request(app)
      .delete('/api/store/reviews/99')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Review not found');

    const [query, params] = pool.execute.mock.calls[1];
    expect(query).toContain('WHERE id = ? AND user_id = ?');
    expect(params).toEqual([99, 7]);
  });
});
