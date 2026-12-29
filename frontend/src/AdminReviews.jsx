import { useEffect, useState } from 'react';
import { X, Star, Check, EyeOff, RefreshCw } from 'lucide-react';
import { apiRequest } from './api.js';

const filters = ['all', 'pending', 'approved', 'hidden'];

export default function AdminReviews({ onClose, onNotice }) {
  const [reviews, setReviews] = useState([]);
  const [filter, setFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updating, setUpdating] = useState(null);

  async function loadReviews() {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest('/store/admin/reviews');
      setReviews(result.data || []);
    } catch (err) {
      setError(err.message || 'Could not load reviews.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReviews();
  }, []);

  async function moderate(review, status) {
    setUpdating(review.id);
    try {
      await apiRequest(`/store/admin/reviews/${review.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setReviews(current =>
        current.map(item =>
          item.id === review.id ? { ...item, status } : item
        )
      );
      onNotice?.(`Review ${status}.`);
    } catch (err) {
      setError(err.message || 'Could not update review.');
    } finally {
      setUpdating(null);
    }
  }

  const visibleReviews = reviews.filter(
    review => filter === 'all' || review.status === filter
  );

  return (
    <div className="dialog-backdrop admin-reviews-backdrop" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <section className="admin-reviews-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-reviews-title">
        <header className="admin-reviews-header">
          <div>
            <p className="eyebrow">ADMINISTRATION</p>
            <h2 id="admin-reviews-title">Review moderation</h2>
            <p>Review customer feedback before it appears publicly.</p>
          </div>
          <button className="icon-button" onClick={onClose} type="button" aria-label="Close">
            <X size={20} />
          </button>
        </header>

        <div className="review-filter-tabs">
          {filters.map(status => (
            <button
              className={filter === status ? 'active' : ''}
              key={status}
              onClick={() => setFilter(status)}
              type="button"
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
              {status === 'all' ? ` (${reviews.length})` : ` (${reviews.filter(r => r.status === status).length})`}
            </button>
          ))}
          <button className="review-refresh" onClick={loadReviews} type="button" disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>

        {loading ? (
          <p className="review-admin-message">Loading reviews...</p>
        ) : error ? (
          <p className="review-admin-error" role="alert">{error}</p>
        ) : visibleReviews.length === 0 ? (
          <p className="review-admin-message">No {filter === 'all' ? '' : filter} reviews found.</p>
        ) : (
          <div className="admin-review-list">
            {visibleReviews.map(review => (
              <article className="admin-review-card" key={review.id}>
                <div className="admin-review-top">
                  <div>
                    <h3>{review.product_name}</h3>
                    <p>By {review.customer_name} · Order #{review.order_id}</p>
                  </div>
                  <span className={`review-status status-${review.status}`}>{review.status}</span>
                </div>

                <div className="admin-review-rating" aria-label={`${review.rating} out of 5 stars`}>
                  {Array.from({ length: 5 }, (_, index) => (
                    <Star key={index} size={15} fill={index < review.rating ? 'currentColor' : 'none'} />
                  ))}
                </div>

                <p className="admin-review-text">{review.review_text || 'No written comment.'}</p>
                <p className="admin-review-date">
                  {new Date(review.created_at).toLocaleString('en-IN')}
                </p>

                <div className="admin-review-actions">
                  {review.status !== 'approved' && (
                    <button
                      className="review-approve-button"
                      disabled={updating === review.id}
                      onClick={() => moderate(review, 'approved')}
                      type="button"
                    >
                      <Check size={15} /> Approve
                    </button>
                  )}
                  {review.status !== 'hidden' && (
                    <button
                      className="review-hide-button"
                      disabled={updating === review.id}
                      onClick={() => moderate(review, 'hidden')}
                      type="button"
                    >
                      <EyeOff size={15} /> Hide
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
