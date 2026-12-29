import { useEffect, useState } from 'react';
import { apiRequest } from './api.js';
import { X, RefreshCw, Package, ShoppingCart, AlertTriangle } from 'lucide-react';

const money = (value, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value || 0) / 100);

export default function AdminOperations({ onClose, onNotice }) {
  const [tab, setTab] = useState('orders');
  const [orders, setOrders] = useState([]);
  const [movements, setMovements] = useState([]);
  const [summary, setSummary] = useState({});
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  async function loadDashboard() {
    setLoading(true);
    try {
      const [inventory, orderResult, movementResult] = await Promise.all([
        apiRequest('/admin/inventory/summary'),
        apiRequest('/admin/orders?limit=100'),
        apiRequest('/admin/inventory/movements?limit=50'),
      ]);

      setSummary(inventory.data || {});
      setOrders(orderResult.data || []);
      setMovements(movementResult.data || []);
    } catch (error) {
      onNotice?.(error.message || 'Unable to load admin dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  async function openOrder(id) {
    try {
      const result = await apiRequest(`/admin/orders/${id}`);
      setSelected(result.data);
    } catch (error) {
      onNotice?.(error.message || 'Unable to load order');
    }
  }

  async function updateStatus(id, status) {
    try {
      await apiRequest(`/admin/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotice?.('Order status updated successfully');
      setSelected(null);
      await loadDashboard();
    } catch (error) {
      onNotice?.(error.message || 'Unable to update order');
    }
  }

  const visibleOrders = filter
    ? orders.filter(order => order.status === filter)
    : orders;

  return (
    <div className="dialog-backdrop admin-operations-backdrop">
      <section className="admin-operations">
        <header className="admin-operations-header">
          <div>
            <p className="eyebrow">QVETO ADMINISTRATION</p>
            <h2>Orders & Inventory</h2>
          </div>
          <button className="icon-button" onClick={onClose} type="button">
            <X size={20} />
          </button>
        </header>

        <div className="admin-operation-tabs">
          <button
            className={tab === 'orders' ? 'active' : ''}
            onClick={() => setTab('orders')}
            type="button"
          >
            <ShoppingCart size={16} /> Orders
          </button>
          <button
            className={tab === 'inventory' ? 'active' : ''}
            onClick={() => setTab('inventory')}
            type="button"
          >
            <Package size={16} /> Inventory
          </button>
        </div>

        <button
          className="admin-refresh-button"
          onClick={loadDashboard}
          disabled={loading}
          type="button"
        >
          <RefreshCw size={15} /> {loading ? 'Refreshing...' : 'Refresh data'}
        </button>

        {tab === 'orders' && (
          <>
            <div className="admin-operation-summary">
              <div>
                <span>Total orders loaded</span>
                <strong>{orders.length}</strong>
              </div>
              <div>
                <span>Pending</span>
                <strong>{orders.filter(o => o.status === 'pending').length}</strong>
              </div>
              <div>
                <span>Shipped</span>
                <strong>{orders.filter(o => o.status === 'shipped').length}</strong>
              </div>
            </div>

            <label className="admin-filter-label">
              Filter orders
              <select value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="">All statuses</option>
                {['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].map(status => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>

            <div className="admin-operation-list">
              {visibleOrders.map(order => (
                <button
                  className="admin-order-row"
                  key={order.id}
                  onClick={() => openOrder(order.id)}
                  type="button"
                >
                  <span>
                    <strong>{order.order_number}</strong>
                    <small>Customer ID: {order.user_id}</small>
                  </span>
                  <span>
                    <strong>{money(order.total_minor_units, order.currency)}</strong>
                    <small className={`order-status status-${order.status}`}>
                      {order.status}
                    </small>
                  </span>
                </button>
              ))}
              {!visibleOrders.length && <p className="admin-empty">No orders found.</p>}
            </div>
          </>
        )}

        {tab === 'inventory' && (
          <>
            <div className="admin-operation-summary">
              <div>
                <span>Active products</span>
                <strong>{summary.totalProducts ?? 0}</strong>
              </div>
              <div>
                <span>Total stock units</span>
                <strong>{summary.totalUnits ?? 0}</strong>
              </div>
              <div>
                <span>Low stock</span>
                <strong>{summary.lowStock ?? 0}</strong>
              </div>
              <div>
                <span>Out of stock</span>
                <strong>{summary.outOfStock ?? 0}</strong>
              </div>
            </div>

            <h3 className="admin-section-title">
              <AlertTriangle size={17} /> Recent stock movements
            </h3>

            <div className="admin-operation-list">
              {movements.map(item => (
                <div className="admin-order-row" key={item.id}>
                  <span>
                    <strong>{item.product_name}</strong>
                    <small>{item.movement_type} · {item.note || 'No note'}</small>
                  </span>
                  <span>
                    <strong>{item.quantity_delta > 0 ? '+' : ''}{item.quantity_delta}</strong>
                    <small>{item.created_at ? new Date(item.created_at).toLocaleString() : ''}</small>
                  </span>
                </div>
              ))}
              {!movements.length && <p className="admin-empty">No stock movements found.</p>}
            </div>
          </>
        )}

        {selected && (
          <div className="admin-order-detail">
            <div className="admin-detail-heading">
              <div>
                <p className="eyebrow">ORDER DETAILS</p>
                <h3>{selected.order_number}</h3>
              </div>
              <button className="icon-button" onClick={() => setSelected(null)} type="button">
                <X size={18} />
              </button>
            </div>

            <p>Order status: <strong>{selected.status}</strong></p>
            <p>Payment status: <strong>{selected.payment_status}</strong></p>
            <p>Total: <strong>{money(selected.total_minor_units, selected.currency)}</strong></p>

            <h4>Order items</h4>
            {(selected.items || []).map(item => (
              <p key={item.id}>
                {item.product_name_snapshot} × {item.quantity}
              </p>
            ))}

            <h4>Status history</h4>
            {(selected.statusHistory || []).map(item => (
              <p className="admin-history-item" key={item.id}>
                {item.previous_status || 'New'} → {item.new_status}
                <small>{item.note || ''}</small>
              </p>
            ))}

            <label className="admin-filter-label">
              Update order status
              <select
                defaultValue=""
                onChange={event => {
                  if (event.target.value) updateStatus(selected.id, event.target.value);
                }}
              >
                <option value="">Choose next status</option>
                {({
                  pending: ['confirmed', 'cancelled'],
                  confirmed: ['processing', 'cancelled'],
                  processing: ['shipped'],
                  shipped: ['delivered'],
                }[selected.status] || []).map(status => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>
          </div>
        )}
      </section>
    </div>
  );
}
