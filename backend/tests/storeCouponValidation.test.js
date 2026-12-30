jest.mock('../src/config/db', () => ({
  execute: jest.fn(),
}));

const request = require('supertest');
const pool = require('../src/config/db');
const app = require('../src/app');

const token = 'c'.repeat(43);

function authorizeCustomer() {
  pool.execute.mockResolvedValueOnce([
    [{ id: 7, name: 'Customer', email: 'customer@example.com', role: 'customer' }],
    [],
  ]);
}

function validCoupon(overrides = {}) {
  return {
    id: 12,
    code: 'SAVE15',
    discount_type: 'percentage',
    discount_value: 15,
    minimum_order_minor_units: 0,
    expires_at: null,
    usage_limit: null,
    usage_count: 0,
    per_user_limit: null,
    ...overrides,
  };
}

function validateCoupon(body = { code: 'SAVE15', subtotalMinorUnits: 10000 }) {
  return request(app)
    .post('/api/store/coupons/validate')
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

describe('Server-side coupon validation', () => {
  beforeEach(() => jest.clearAllMocks());

  test('calculates percentage discount correctly', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([[validCoupon()], []]);

    const response = await validateCoupon();

    expect(response.status).toBe(200);
    expect(response.body.data.discountMinorUnits).toBe(1500);
    expect(response.body.data.totalMinorUnits).toBe(8500);
  });

  test('calculates fixed discount correctly', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([
      [validCoupon({ discount_type: 'fixed', discount_value: 1200 })],
      [],
    ]);

    const response = await validateCoupon();

    expect(response.status).toBe(200);
    expect(response.body.data.discountMinorUnits).toBe(1200);
    expect(response.body.data.totalMinorUnits).toBe(8800);
  });

  test('does not allow fixed discount above subtotal', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([
      [validCoupon({ discount_type: 'fixed', discount_value: 15000 })],
      [],
    ]);

    const response = await validateCoupon();

    expect(response.status).toBe(200);
    expect(response.body.data.discountMinorUnits).toBe(10000);
    expect(response.body.data.totalMinorUnits).toBe(0);
  });

  test('rejects an invalid or inactive coupon', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([[], []]);

    const response = await validateCoupon();

    expect(response.status).toBe(404);
    expect(response.body.error).toMatch(/Coupon not found or inactive/);
  });

  test('rejects an expired coupon', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([
      [validCoupon({ expires_at: new Date('2020-01-01T00:00:00Z') })],
      [],
    ]);

    const response = await validateCoupon();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Coupon has expired');
  });

  test('rejects orders below the minimum amount', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([
      [validCoupon({ minimum_order_minor_units: 15000 })],
      [],
    ]);

    const response = await validateCoupon();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Minimum order amount not reached');
  });

  test('rejects coupons that reached the overall usage limit', async () => {
    authorizeCustomer();
    pool.execute.mockResolvedValueOnce([
      [validCoupon({ usage_limit: 10, usage_count: 10 })],
      [],
    ]);

    const response = await validateCoupon();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Coupon usage limit reached');
  });

  test('rejects coupons that reached the per-user limit', async () => {
    authorizeCustomer();
    pool.execute
      .mockResolvedValueOnce([[validCoupon({ per_user_limit: 1 })], []])
      .mockResolvedValueOnce([[{ total: 1 }], []]);

    const response = await validateCoupon();

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('You have reached this coupon usage limit');
  });

  test.each([
    [{ code: '', subtotalMinorUnits: 10000 }],
    [{ code: 'SAVE15', subtotalMinorUnits: -1 }],
    [{ code: 'SAVE15', subtotalMinorUnits: 12.5 }],
    [{ code: 'SAVE15', subtotalMinorUnits: 'invalid' }],
  ])('rejects invalid coupon input: %j', async (body) => {
    authorizeCustomer();

    const response = await validateCoupon(body);

    expect(response.status).toBe(400);
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });
});
