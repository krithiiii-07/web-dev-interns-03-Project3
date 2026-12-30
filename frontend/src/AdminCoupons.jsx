import { useEffect, useState } from 'react';
import { apiRequest } from './api.js';

const money = (minorUnits) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(minorUnits || 0) / 100);

export default function AdminCoupons({ onMessage }) {
  const [coupons, setCoupons] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    code: '',
    discountType: 'percentage',
    discountValue: '10',
    minimumOrder: '0',
    expiresAt: '',
    usageLimit: '',
    perUserLimit: '',
  });

  async function loadCoupons() {
    try {
      setError('');
      const result = await apiRequest('/store/admin/coupons');
      setCoupons(result.data || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadCoupons();
  }, []);

  function updateField(event) {
    setForm((current) => ({
      ...current,
      [event.target.name]: event.target.value,
    }));
  }

  async function createCoupon(event) {
    event.preventDefault();
    setBusy(true);
    setError('');

    try {
      const payload = {
        code: form.code.trim().toUpperCase(),
        discountType: form.discountType,
        discountValue: Number(form.discountValue),
        minimumOrderMinorUnits: Math.round(Number(form.minimumOrder) * 100),
        expiresAt: form.expiresAt
          ? new Date(form.expiresAt).toISOString().slice(0, 19).replace('T', ' ')
          : null,
        usageLimit: form.usageLimit ? Number(form.usageLimit) : null,
        perUserLimit: form.perUserLimit ? Number(form.perUserLimit) : null,
      };

      await apiRequest('/store/admin/coupons', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setForm({
        code: '',
        discountType: 'percentage',
        discountValue: '10',
        minimumOrder: '0',
        expiresAt: '',
        usageLimit: '',
        perUserLimit: '',
      });

      onMessage?.('Coupon created successfully.');
      await loadCoupons();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleCoupon(coupon) {
    setBusy(true);
    try {
      await apiRequest(`/store/admin/coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !Boolean(coupon.is_active) }),
      });
      onMessage?.('Coupon status updated.');
      await loadCoupons();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-dashboard-content">
      <div className="admin-section-title">
        <div>
          <h3>Create a coupon</h3>
          <span>Set discount rules for customers.</span>
        </div>
      </div>

      <form onSubmit={createCoupon} className="admin-coupon-form">
        <label>
          Coupon code
          <input
            name="code"
            value={form.code}
            onChange={updateField}
            placeholder="WELCOME10"
            required
            maxLength={50}
          />
        </label>

        <label>
          Discount type
          <select
            name="discountType"
            value={form.discountType}
            onChange={updateField}
          >
            <option value="percentage">Percentage (%)</option>
            <option value="fixed">Fixed amount (paise)</option>
          </select>
        </label>

        <label>
          Discount value
          <input
            type="number"
            name="discountValue"
            value={form.discountValue}
            onChange={updateField}
            min="1"
            max={form.discountType === 'percentage' ? '100' : undefined}
            step="1"
            required
          />
          {form.discountType === 'fixed' && (
            <small>Enter the amount in paise. Example: 5000 = ₹50.</small>
          )}
        </label>

        <label>
          Minimum order amount (₹)
          <input
            type="number"
            name="minimumOrder"
            value={form.minimumOrder}
            onChange={updateField}
            min="0"
            step="0.01"
            required
          />
        </label>

        <label>
          Expiry date (optional)
          <input
            type="datetime-local"
            name="expiresAt"
            value={form.expiresAt}
            onChange={updateField}
          />
        </label>

        <label>
          Total usage limit (optional)
          <input
            type="number"
            name="usageLimit"
            value={form.usageLimit}
            onChange={updateField}
            min="1"
            step="1"
          />
        </label>

        <label>
          Per-customer usage limit (optional)
          <input
            type="number"
            name="perUserLimit"
            value={form.perUserLimit}
            onChange={updateField}
            min="1"
            step="1"
          />
        </label>

        <button type="submit" disabled={busy}>
          {busy ? 'Please wait...' : 'Create coupon'}
        </button>
      </form>

      {error && (
        <p className="admin-dashboard-error" role="alert">{error}</p>
      )}

      <div className="admin-section-title">
        <div>
          <h3>Existing coupons</h3>
          <span>{coupons.length} coupons</span>
        </div>
        <button type="button" onClick={loadCoupons} disabled={busy}>
          Refresh
        </button>
      </div>

      <div className="admin-table-wrap">
        <table className="admin-inventory-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Discount</th>
              <th>Minimum order</th>
              <th>Usage</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {coupons.map((coupon) => (
              <tr key={coupon.id}>
                <td><strong>{coupon.code}</strong></td>
                <td>
                  {coupon.discount_type === 'percentage'
                    ? `${coupon.discount_value}%`
                    : money(coupon.discount_value)}
                </td>
                <td>{money(coupon.minimum_order_minor_units)}</td>
                <td>
                  {coupon.usage_count ?? 0}
                  {' / '}
                  {coupon.usage_limit ?? 'Unlimited'}
                </td>
                <td>{coupon.is_active ? 'Active' : 'Inactive'}</td>
                <td>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => toggleCoupon(coupon)}
                  >
                    {coupon.is_active ? 'Disable' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!coupons.length && (
          <div className="admin-empty">No coupons created yet.</div>
        )}
      </div>
    </div>
  );
}
