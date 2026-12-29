import { useEffect, useState } from 'react';
import { X, Package, Clock, CreditCard } from 'lucide-react';
import { apiRequest } from './api.js';

function formatDate(value) {
  if (!value) return 'Date unavailable';
  return new Date(value).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function formatPrice(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(value || 0) / 100);
}

export default function OrderHistory({ onClose }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function loadOrders() {
      try {
        const result = await apiRequest('/store/orders/tracking');
        const list = result.data || [];

        const detailed = await Promise.all(
          list.map(async (order) => {
            try {
              const detail = await apiRequest(`/orders/${order.id}`);
              return { ...order, ...detail.data, trackingEvents: order.trackingEvents || [] };
            } catch {
              return order;
            }
          })
        );

        if (active) setOrders(detailed);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadOrders();
    return () => { active = false; };
  }, []);

  return (
    <div className="dialog-backdrop order-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="order-history-dialog" role="dialog" aria-modal="true" aria-labelledby="orders-title">
        <header className="order-history-header">
          <div>
            <p className="eyebrow">Your Qveto account</p>
            <h2 id="orders-title">My Orders</h2>
            <p>Keep track of your purchases and deliveries.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close orders" type="button">
            <X size={20} />
          </button>
        </header>

        {loading && <p className="order-state">Loading your orders...</p>}
        {error && <p className="order-error" role="alert">{error}</p>}

        {!loading && !error && orders.length === 0 && (
          <div className="order-empty">
            <Package size={32} />
            <h3>No orders yet</h3>
            <p>Your purchases will appear here.</p>
          </div>
        )}

        <div className="order-list">
          {orders.map((order) => (
            <article className="order-card" key={order.id}>
              <div className="order-card-heading">
                <div>
                  <strong>{order.order_number || `Order #${order.id}`}</strong>
                  <small>{formatDate(order.placed_at || order.created_at)}</small>
                </div>
                <span className={`order-status status-${String(order.status || 'pending').toLowerCase()}`}>
                  {order.status || 'Pending'}
                </span>
              </div>

              <div className="order-payment">
                <CreditCard size={15} />
                Payment: {order.payment_status || 'Unknown'}
                <strong>{formatPrice(order.total_minor_units)}</strong>
              </div>

              {order.items?.length > 0 && (
                <div className="order-products">
                  <strong>Purchased products</strong>
                  {order.items.map((item, index) => (
                    <div className="order-product" key={`${item.product_id}-${index}`}>
                      <span>{item.product_name_snapshot || item.name || `Product #${item.product_id}`}</span>
                      <span>Qty: {item.quantity}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="tracking-section">
                <strong><Clock size={15} /> Shipment timeline</strong>

                {order.trackingEvents?.length > 0 ? (
                  <div className="tracking-timeline">
                    {order.trackingEvents.map((event, index) => (
                      <div className="tracking-event" key={`${event.created_at}-${index}`}>
                        <span className="tracking-dot" />
                        <div>
                          <b>{event.status}</b>
                          {event.description && <p>{event.description}</p>}
                          {event.location && <small>{event.location}</small>}
                          <small>{formatDate(event.created_at)}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="tracking-empty">No shipment updates available yet.</p>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
