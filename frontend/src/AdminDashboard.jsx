import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  Check,
  ChevronDown,
  Clock3,
  PackageCheck,
  RefreshCw,
  X,
} from 'lucide-react';
import { apiRequest } from './api.js';
import AdminCoupons from './AdminCoupons.jsx';

const money = (minorUnits) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
    Number(minorUnits || 0) / 100
  );

function InventoryRow({ item, onRefresh, onMessage }) {
  const [action, setAction] = useState('add');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [threshold, setThreshold] = useState(String(item.reorder_threshold));
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);

  async function adjust(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const amount = Number(quantity);
      await apiRequest(`/admin/inventory/${item.id}/adjustments`, {
        method: 'POST',
        body: JSON.stringify(
          action === 'correct'
            ? { action, stockQuantity: amount, reason }
            : { action, quantity: amount, reason }
        ),
      });
      setQuantity('');
      setReason('');
      onMessage('Inventory adjustment saved.');
      await onRefresh();
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveThreshold(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/admin/inventory/${item.id}/threshold`, {
        method: 'PATCH',
        body: JSON.stringify({ reorderThreshold: Number(threshold) }),
      });
      onMessage('Reorder threshold updated.');
      await onRefresh();
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleHistory() {
    if (history) {
      setHistory(null);
      return;
    }
    setBusy(true);
    try {
      const result = await apiRequest(`/admin/inventory/${item.id}/movements?limit=20`);
      setHistory(result.data);
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr className={item.is_low_stock ? 'admin-low-row' : ''}>
        <td>
          <strong>{item.sku || `SKU-${item.id}`}</strong>
          <span className="admin-cell-subtitle">{item.name}</span>
        </td>
        <td>
          <strong>{item.stock_quantity}</strong>
          <span className="admin-cell-subtitle">{item.available_quantity} available</span>
        </td>
        <td>
          <span>{item.reserved_quantity} reserved</span>
        </td>
        <td>
          {item.is_low_stock ? (
            <span className="admin-low-badge">
              <AlertTriangle size={13} /> Low
            </span>
          ) : (
            <span className="admin-ok-badge">Normal</span>
          )}
        </td>
        <td>
          <form className="threshold-form" onSubmit={saveThreshold}>
            <input
              aria-label={`Reorder threshold for ${item.name}`}
              min="0"
              max="2147483647"
              onChange={(event) => setThreshold(event.target.value)}
              type="number"
              value={threshold}
            />
            <button
              aria-label={`Save threshold for ${item.name}`}
              disabled={busy}
              title="Save threshold"
              type="submit"
            >
              <Check size={15} />
            </button>
          </form>
        </td>
        <td>
          <details className="admin-adjust-menu">
            <summary aria-label={`Adjust ${item.name} inventory`} title="Adjust inventory">
              <ArrowDownUp size={15} />
            </summary>
            <form onSubmit={adjust}>
              <label>
                Action
                <select onChange={(event) => setAction(event.target.value)} value={action}>
                  <option value="add">Add stock</option>
                  <option value="remove">Remove stock</option>
                  <option value="correct">Correct count</option>
                </select>
              </label>
              <label>
                {action === 'correct' ? 'New on-hand quantity' : 'Quantity'}
                <input
                  min={action === 'correct' ? '0' : '1'}
                  max="2147483647"
                  onChange={(event) => setQuantity(event.target.value)}
                  required
                  type="number"
                  value={quantity}
                />
              </label>
              <label>
                Reason
                <input
                  maxLength="500"
                  onChange={(event) => setReason(event.target.value)}
                  required
                  value={reason}
                />
              </label>
              <button className="small-submit" disabled={busy} type="submit">
                Save adjustment
              </button>
            </form>
          </details>
          <button className="admin-history-trigger" onClick={toggleHistory} type="button">
            <Activity size={13} /> History
          </button>
        </td>
      </tr>
      {history && (
        <tr className="admin-history-row">
          <td colSpan="6">
            {history.length ? (
              <div className="admin-history-list">
                {history.map((movement) => (
                  <div key={movement.id}>
                    <time>{new Date(movement.created_at).toLocaleString()}</time>
                    <strong>{movement.movement_type}</strong>
                    <span>
                      {movement.quantity_delta > 0 ? '+' : ''}
                      {movement.quantity_delta}
                    </span>
                    <span>{movement.note || 'No reason recorded'}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p>No movement history.</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function OrderRow({ order, onRefresh, onMessage }) {
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [reason, setReason] = useState('');
  const [activity, setActivity] = useState(null);
  const [busy, setBusy] = useState(false);

  async function updateStatus(status) {
    setBusy(true);
    try {
      await apiRequest(`/admin/orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, carrier, trackingNumber }),
      });
      onMessage(`Order ${order.order_number} updated.`);
      await onRefresh();
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!reason.trim()) return onMessage('Enter a cancellation reason.');
    setBusy(true);
    try {
      await apiRequest(`/admin/orders/${order.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      onMessage(`Order ${order.order_number} cancelled.`);
      await onRefresh();
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function advanceRefund(status) {
    setBusy(true);
    try {
      await apiRequest(`/admin/orders/${order.id}/refunds/${order.latest_refund_id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
      });
      onMessage(`Refund marked ${status}.`);
      await onRefresh();
    } catch (error) {
      onMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActivity() {
    if (activity) {
      setActivity(null);
      return;
    }
    try {
      const result = await apiRequest(`/admin/orders/${order.id}/activity`);
      setActivity(result.data);
    } catch (error) {
      onMessage(error.message);
    }
  }

  const nextStatus =
    order.status === 'pending' && order.payment_status === 'paid'
      ? 'processing'
      : order.status === 'processing'
        ? 'shipped'
        : order.status === 'shipped'
          ? 'delivered'
          : null;

  return (
    <article className="admin-order-card">
      <header className="admin-order-head">
        <div>
          <span className="admin-order-number">{order.order_number}</span>
          <span className="admin-cell-subtitle">
            {order.customer_name} Â· {new Date(order.placed_at).toLocaleDateString()}
          </span>
        </div>
        <strong>{money(order.total_minor_units)}</strong>
      </header>
      <div className="admin-order-state">
        <span className={`admin-state-pill state-${order.status}`}>{order.status}</span>
        <span className={`admin-state-pill payment-${order.payment_status}`}>
          {order.payment_status}
        </span>
        {order.tracking_number && (
          <span className="admin-track-info">
            {order.carrier}: {order.tracking_number}
          </span>
        )}
      </div>
      <div className="admin-order-actions">
        {nextStatus === 'processing' && (
          <button
            className="small-submit"
            disabled={busy}
            onClick={() => updateStatus('processing')}
            type="button"
          >
            Start processing
          </button>
        )}
        {nextStatus === 'shipped' && (
          <form
            className="admin-shipment-form"
            onSubmit={(event) => {
              event.preventDefault();
              updateStatus('shipped');
            }}
          >
            <input
              aria-label="Carrier"
              onChange={(event) => setCarrier(event.target.value)}
              placeholder="Carrier"
              required
              value={carrier}
            />
            <input
              aria-label="Tracking number"
              onChange={(event) => setTrackingNumber(event.target.value)}
              placeholder="Tracking number"
              required
              value={trackingNumber}
            />
            <button className="small-submit" disabled={busy} type="submit">
              Mark shipped
            </button>
          </form>
        )}
        {nextStatus === 'delivered' && (
          <button
            className="small-submit"
            disabled={busy}
            onClick={() => updateStatus('delivered')}
            type="button"
          >
            Mark delivered
          </button>
        )}
        {['pending', 'processing'].includes(order.status) && (
          <form
            className="admin-cancel-form"
            onSubmit={(event) => {
              event.preventDefault();
              cancel();
            }}
          >
            <input
              aria-label={`Cancellation reason for ${order.order_number}`}
              maxLength="500"
              onChange={(event) => setReason(event.target.value)}
              placeholder="Reason to cancel"
              required
              value={reason}
            />
            <button className="admin-danger-action" disabled={busy} type="submit">
              Cancel
            </button>
          </form>
        )}
        {order.latest_refund_id && (
          <div className="admin-refund-actions">
            <span>
              Refund Â· {order.latest_refund_status} Â·{' '}
              {money(order.latest_refund_amount_minor_units)}
            </span>
            {!['refunded', 'rejected', 'failed', 'cancelled'].includes(
              order.latest_refund_status
            ) && (
              <input
                aria-label={`Refund decision note for ${order.order_number}`}
                maxLength="500"
                onChange={(event) => setReason(event.target.value)}
                placeholder="Decision note"
                value={reason}
              />
            )}
            {order.latest_refund_status === 'requested' && (
              <>
                <button
                  className="text-action"
                  disabled={busy}
                  onClick={() => advanceRefund('approved')}
                  type="button"
                >
                  Approve
                </button>
                <button
                  className="admin-danger-action"
                  disabled={busy}
                  onClick={() => advanceRefund('rejected')}
                  type="button"
                >
                  Reject
                </button>
              </>
            )}
            {order.latest_refund_status === 'approved' && (
              <button
                className="small-submit"
                disabled={busy}
                onClick={() => advanceRefund('processing')}
                type="button"
              >
                Begin refund
              </button>
            )}
            {order.latest_refund_status === 'processing' && (
              <>
                <button
                  className="small-submit"
                  disabled={busy}
                  onClick={() => advanceRefund('refunded')}
                  type="button"
                >
                  Mark refunded
                </button>
                <button
                  className="admin-danger-action"
                  disabled={busy}
                  onClick={() => advanceRefund('failed')}
                  type="button"
                >
                  Mark failed
                </button>
              </>
            )}
          </div>
        )}
        <button className="admin-history-trigger" onClick={toggleActivity} type="button">
          <Activity size={13} /> Activity
        </button>
      </div>
      {activity && (
        <div className="admin-order-activity">
          {activity.length ? (
            activity.map((event) => (
              <div key={event.id}>
                <time>{new Date(event.created_at).toLocaleString()}</time>
                <strong>{event.event_type.replaceAll('_', ' ')}</strong>
                <span>
                  {event.from_status && `${event.from_status} â†’ `}
                  {event.to_status || ''}
                </span>
                <span>
                  {event.actor_name || 'System'}
                  {event.reason ? ` Â· ${event.reason}` : ''}
                </span>
              </div>
            ))
          ) : (
            <span>No activity recorded.</span>
          )}
        </div>
      )}
    </article>
  );
}

export default function AdminDashboard({ onClose, onNotice }) {
  const [tab, setTab] = useState('inventory');
  const [inventory, setInventory] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadInventory() {
    const [inventoryResult, alertResult] = await Promise.all([
      apiRequest('/admin/inventory'),
      apiRequest('/admin/inventory/alerts'),
    ]);
    setInventory(inventoryResult.data);
    setAlerts(alertResult.data);
  }

  async function loadOrders() {
    const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const result = await apiRequest(`/admin/orders${query}`);
    setOrders(result.data);
  }

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      if (tab === 'inventory') await loadInventory();
      else await loadOrders();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    refresh();
  }, [tab, statusFilter]);

  return (
    <div
      className="admin-dashboard-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        aria-label="Admin inventory and orders"
        aria-modal="true"
        className="admin-dashboard"
        role="dialog"
      >
        <header className="admin-dashboard-header">
          <div>
            <p className="eyebrow">OPERATIONS</p>
            <h2>Inventory &amp; orders</h2>
          </div>
          <div className="admin-dashboard-header-actions">
            <button
              aria-label="Refresh dashboard"
              className="icon-button"
              disabled={busy}
              onClick={refresh}
              title="Refresh"
              type="button"
            >
              <RefreshCw size={17} />
            </button>
            <button
              aria-label="Close admin dashboard"
              className="icon-button"
              onClick={onClose}
              type="button"
            >
              <X size={19} />
            </button>
          </div>
        </header>
        <div aria-label="Admin views" className="admin-dashboard-tabs" role="tablist">
          <button
            aria-selected={tab === 'inventory'}
            className={tab === 'inventory' ? 'is-active' : ''}
            onClick={() => setTab('inventory')}
            role="tab"
            type="button"
          >
            <PackageCheck size={16} /> Inventory
          </button>
          <button
            aria-selected={tab === 'orders'}
            className={tab === 'orders' ? 'is-active' : ''}
            onClick={() => setTab('orders')}
            role="tab"
            type="button"
          >
            <Clock3 size={16} /> Orders
          </button>
        </div>
        {error && (
          <p className="admin-dashboard-error" role="alert">
            {error}
          </p>
        )}
        {tab === 'inventory' ? (
          <div className="admin-dashboard-content">
            {alerts.length > 0 && (
              <div className="admin-alert-banner">
                <AlertTriangle size={17} />
                <strong>
                  {alerts.length} low-stock {alerts.length === 1 ? 'item' : 'items'}
                </strong>
                <span>Review replenishment needs below.</span>
              </div>
            )}
            <div className="admin-section-title">
              <div>
                <h3>Stock overview</h3>
                <span>{inventory.length} SKUs</span>
              </div>
              <ChevronDown size={17} />
            </div>
            <div className="admin-table-wrap">
              <table className="admin-inventory-table">
                <thead>
                  <tr>
                    <th>SKU / Item</th>
                    <th>On hand</th>
                    <th>Reserved</th>
                    <th>State</th>
                    <th>Reorder at</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {inventory.map((item) => (
                    <InventoryRow
                      item={item}
                      key={item.id}
                      onMessage={onNotice}
                      onRefresh={loadInventory}
                    />
                  ))}
                </tbody>
              </table>
              {!inventory.length && !busy && <div className="admin-empty">No inventory found.</div>}
            </div>
          </div>
        ) : (
          <div className="admin-dashboard-content">
            <div className="admin-section-title">
              <div>
                <h3>Order queue</h3>
                <span>{orders.length} orders</span>
              </div>
              <label className="admin-status-filter">
                Status
                <select
                  onChange={(event) => setStatusFilter(event.target.value)}
                  value={statusFilter}
                >
                  <option value="">All orders</option>
                  <option value="pending">Pending</option>
                  <option value="processing">Processing</option>
                  <option value="shipped">Shipped</option>
                  <option value="delivered">Delivered</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
            </div>
            <div className="admin-orders-list">
              {orders.map((order) => (
                <OrderRow
                  key={order.id}
                  onMessage={onNotice}
                  onRefresh={loadOrders}
                  order={order}
                />
              ))}
              {!orders.length && !busy && (
                <div className="admin-empty">No orders match this filter.</div>
              )}
            </div>
          </div>
        )}
        {tab === 'coupons' && <AdminCoupons onMessage={onNotice} />}
        <footer className="admin-dashboard-footer">
          <span>Changes are recorded in the audit history.</span>
          <button className="text-action" onClick={onClose} type="button">
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}

