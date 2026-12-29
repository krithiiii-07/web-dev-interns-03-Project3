import { useEffect, useState } from 'react';
import { apiRequest } from './api.js';

export default function ProductReviews({ productId, user }) {
  const [open, setOpen] = useState(false);
  const [reviews, setReviews] = useState([]);
  const [summary, setSummary] = useState({});
  const [orders, setOrders] = useState([]);
  const [orderId, setOrderId] = useState('');
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadReviews() {
    const result = await apiRequest(`/store/products/${productId}/reviews`);
    setReviews(result.data || []);
    setSummary(result.summary || {});
  }

  async function loadOrders() {
    if (!user || user.role !== 'customer') return;

    const result = await apiRequest('/orders');
    const list = Array.isArray(result.data)
      ? result.data
      : result.data?.orders || [];

    const paidOrders = list.filter(
      (order) => String(order.payment_status).toLowerCase() === 'paid'
    );

    const detailedOrders = await Promise.all(
      paidOrders.map(async (order) => {
        const detail = await apiRequest(`/orders/${order.id}`);
        return detail.data;
      })
    );

    const eligible = detailedOrders.filter((order) =>
      (order.items || []).some(
        (item) => Number(item.product_id) === Number(productId)
      )
    );

    setOrders(eligible);
    if (eligible.length) setOrderId(String(eligible[0].id));
  }

  async function toggleReviews() {
    const next = !open;
    setOpen(next);
    if (!next) return;

    setLoading(true);
    setError('');

    try {
      await loadReviews();
      await loadOrders();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitReview(event) {
    event.preventDefault();
    setError('');
    setNotice('');

    try {
      await apiRequest(`/store/products/${productId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          orderId: Number(orderId),
          rating,
          reviewText,
        }),
      });

      setReviewText('');
      setNotice('Review submitted! It will appear after admin approval.');
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (!open) return;
    loadReviews().catch((err) => setError(err.message));
  }, [productId]);

  const average =
    Number(summary.average_rating ?? summary.average ?? summary.avg_rating ?? 0);

  return (
    <section className="product-reviews">
      <button
        className="review-toggle"
        onClick={toggleReviews}
        type="button"
        aria-expanded={open}
      >
        <span>★ {average.toFixed(1)} · {summary.total_reviews ?? summary.review_count ?? reviews.length} reviews</span>
        <span>{open ? 'Hide reviews −' : 'Read reviews +'}</span>
      </button>

      {open && (
        <div className="review-content">
          {loading && <p>Loading reviews...</p>}
          {error && <p className="review-error" role="alert">{error}</p>}
          {notice && <p className="review-notice" role="status">{notice}</p>}

          {!loading && reviews.length === 0 && (
            <p className="review-empty">No approved reviews yet.</p>
          )}

          {reviews.map((review) => (
            <article className="review-item" key={review.id}>
              <div className="review-stars">
                {'★'.repeat(Number(review.rating))}
                {'☆'.repeat(5 - Number(review.rating))}
              </div>
              <p>{review.review_text}</p>
              <small>
                {review.created_at
                  ? new Date(review.created_at).toLocaleDateString()
                  : ''}
              </small>
            </article>
          ))}

          {user?.role === 'customer' && (
            <div className="review-form-wrap">
              <h3>Write a review</h3>

              {orders.length > 0 ? (
                <form className="review-form" onSubmit={submitReview}>
                  <label htmlFor={`review-order-${productId}`}>
                    Select your paid order
                  </label>
                  <select
                    id={`review-order-${productId}`}
                    value={orderId}
                    onChange={(event) => setOrderId(event.target.value)}
                    required
                  >
                    {orders.map((order) => (
                      <option key={order.id} value={order.id}>
                        {order.order_number || `Order #${order.id}`}
                      </option>
                    ))}
                  </select>

                  <label htmlFor={`review-rating-${productId}`}>
                    Your rating
                  </label>
                  <select
                    id={`review-rating-${productId}`}
                    value={rating}
                    onChange={(event) => setRating(Number(event.target.value))}
                  >
                    {[5, 4, 3, 2, 1].map((value) => (
                      <option key={value} value={value}>
                        {value} star{value > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>

                  <label htmlFor={`review-text-${productId}`}>
                    Your review
                  </label>
                  <textarea
                    id={`review-text-${productId}`}
                    maxLength={2000}
                    required
                    value={reviewText}
                    onChange={(event) => setReviewText(event.target.value)}
                    placeholder="Share your experience..."
                  />

                  <button className="review-submit" type="submit">
                    Submit review
                  </button>
                </form>
              ) : (
                <p className="review-empty">
                  A paid order containing this product is required to review it.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

