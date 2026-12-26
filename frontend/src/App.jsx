import { useEffect, useState } from 'react';
import {
  ArrowDownUp,
  ArrowRight,
  Check,
  ChevronDown,
  CircleUserRound,
  LockKeyhole,
  LogOut,
  PackageOpen,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiRequest } from './api.js';
import CommercePanel from './CommercePanel.jsx';
import AdminDashboard from './AdminDashboard.jsx';
import { ShoppingBag } from 'lucide-react';
import './App.css';

const categoryImages = {
  electronics:
    'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=900&q=85',
  'home-kitchen':
    'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?auto=format&fit=crop&w=900&q=85',
  fashion:
    'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=85',
  books:
    'https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=900&q=85',
  sports:
    'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?auto=format&fit=crop&w=900&q=85',
};

const initialProduct = {
  name: '',
  sku: '',
  categoryId: '',
  description: '',
  imageUrl: '',
  price: '',
  stockQuantity: '0',
};

function formatPrice(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function ProductCard({ product, isAdmin, onEdit, onStockChange, onAddToCart }) {
  const [stock, setStock] = useState(String(product.stock_quantity));
  const [reason, setReason] = useState('');
  const image = product.image_url || categoryImages[product.category_slug];

  async function submitStock(event) {
    event.preventDefault();
    await onStockChange(product.id, Number(stock), reason);
  }

  return (
    <article className="product-card">
      <div className="product-image-wrap">
        {image ? (
          <img src={image} alt={product.name} loading="lazy" />
        ) : (
          <PackageOpen aria-hidden="true" />
        )}
        <span
          className={`stock-tag ${product.stock_quantity > 0 ? 'is-available' : 'is-sold-out'}`}
        >
          {product.stock_quantity > 0 ? 'In stock' : 'Sold out'}
        </span>
      </div>
      <div className="product-info">
        <div className="product-category">{product.category_name}</div>
        <div className="product-heading-row">
          <h2>{product.name}</h2>
          <span className="product-price">{formatPrice(product.price)}</span>
        </div>
        <p>{product.description || 'A considered everyday essential.'}</p>
        <div className="product-footer">
          <span className="inventory-count">{product.stock_quantity} available</span>
          {!isAdmin && (
            <button
              className="text-action"
              disabled={product.stock_quantity < 1}
              onClick={() => onAddToCart(product.id)}
              type="button"
            >
              Add to bag
            </button>
          )}
          {isAdmin && (
            <div className="admin-card-actions">
              <button className="text-action" onClick={() => onEdit(product)} type="button">
                Edit
              </button>
              <details className="stock-menu">
                <summary aria-label={`Adjust stock for ${product.name}`} title="Adjust stock">
                  <ArrowDownUp size={15} />
                </summary>
                <form onSubmit={submitStock}>
                  <label htmlFor={`stock-${product.id}`}>Set quantity</label>
                  <input
                    id={`stock-${product.id}`}
                    min="0"
                    max="2147483647"
                    onChange={(event) => setStock(event.target.value)}
                    type="number"
                    value={stock}
                  />
                  <label htmlFor={`stock-reason-${product.id}`}>Reason</label>
                  <input
                    id={`stock-reason-${product.id}`}
                    maxLength="500"
                    onChange={(event) => setReason(event.target.value)}
                    required
                    value={reason}
                  />
                  <button className="small-submit" type="submit">
                    Save
                  </button>
                </form>
              </details>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function AuthDialog({ mode, onClose, onModeChange, onSuccess }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try {
      const result = await apiRequest(`/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      sessionStorage.setItem('qveto-session', result.data.token);
      onSuccess(result.data.user);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section aria-labelledby="auth-title" aria-modal="true" className="auth-dialog" role="dialog">
        <button
          aria-label="Close sign in"
          className="icon-button dialog-close"
          onClick={onClose}
          type="button"
        >
          <X size={19} />
        </button>
        <div className="dialog-mark">
          <LockKeyhole size={19} />
        </div>
        <p className="eyebrow">Qveto account</p>
        <h2 id="auth-title">{mode === 'login' ? 'Welcome back.' : 'Make it yours.'}</h2>
        <p className="dialog-caption">
          {mode === 'login'
            ? 'Sign in to continue to your account.'
            : 'Create a customer account to get started.'}
        </p>
        <form className="auth-form" onSubmit={submit}>
          {mode === 'register' && (
            <label>
              Your name
              <input
                autoComplete="name"
                maxLength="100"
                minLength="2"
                name="name"
                placeholder="Full name"
                required
              />
            </label>
          )}
          <label>
            Email address
            <input
              autoComplete="email"
              name="email"
              placeholder="you@example.com"
              required
              type="email"
            />
          </label>
          <label>
            Password
            <input
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength="8"
              name="password"
              required
              type="password"
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary-button full-button" disabled={pending} type="submit">
            {pending ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}
            {!pending && <ArrowRight size={17} />}
          </button>
        </form>
        <p className="mode-switch">
          {mode === 'login' ? 'New to Qveto?' : 'Already have an account?'}{' '}
          <button
            onClick={() => onModeChange(mode === 'login' ? 'register' : 'login')}
            type="button"
          >
            {mode === 'login' ? 'Create account' : 'Sign in'}
          </button>
        </p>
      </section>
    </div>
  );
}

function App() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [inStock, setInStock] = useState('');
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('');
  const [productForm, setProductForm] = useState(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [productError, setProductError] = useState('');
  const [commerceOpen, setCommerceOpen] = useState(false);
  const [adminDashboardOpen, setAdminDashboardOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);

  useEffect(() => {
    let active = true;
    if (!sessionStorage.getItem('qveto-session')) return undefined;

    apiRequest('/auth/me')
      .then((result) => active && setUser(result.data.user))
      .catch(() => sessionStorage.removeItem('qveto-session'));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    apiRequest('/products/categories')
      .then((result) => active && setCategories(result.data))
      .catch(() => active && setCategories([]));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: '12' });
    if (query.trim()) params.set('search', query.trim());
    if (category) params.set('category', category);
    if (minPrice) params.set('minPrice', minPrice);
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (inStock) params.set('inStock', inStock);

    setLoading(true);
    setError('');
    apiRequest(`/products?${params}`, { signal: controller.signal })
      .then((result) => {
        setProducts(result.data);
        setPagination(result.pagination);
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setError(requestError.message);
      })
      .finally(() => !controller.signal.aborted && setLoading(false));

    return () => controller.abort();
  }, [query, category, minPrice, maxPrice, inStock, page, refreshKey]);

  useEffect(() => {
    if (!user || user.role === 'admin') {
      setCartCount(0);
      return;
    }
    apiRequest('/cart')
      .then((r) => setCartCount(r.data.totalItems || 0))
      .catch(() => setCartCount(0));
  }, [user, commerceOpen]);

  async function addToCart(productId) {
    if (!user) {
      setAuthMode('login');
      return;
    }
    if (user.role === 'admin') return;
    try {
      await apiRequest('/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productId, quantity: 1 }),
      });
      const r = await apiRequest('/cart');
      setCartCount(r.data.totalItems || 0);
      setNotice('Added to your bag.');
    } catch (e) {
      setNotice(e.message);
    }
  }
  async function logout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } finally {
      sessionStorage.removeItem('qveto-session');
      setUser(null);
      setNotice('You are signed out.');
    }
  }

  function showProductForm(product = null) {
    setProductError('');
    setProductForm(
      product
        ? {
            id: product.id,
            name: product.name,
            sku: product.sku || '',
            categoryId: String(product.category_id),
            description: product.description || '',
            imageUrl: product.image_url || '',
            price: String(product.price),
            stockQuantity: String(product.stock_quantity),
          }
        : { ...initialProduct, categoryId: categories[0] ? String(categories[0].id) : '' }
    );
  }

  async function saveProduct(event) {
    event.preventDefault();
    setSavingProduct(true);
    setProductError('');
    const values = new FormData(event.currentTarget);
    const body = {
      name: String(values.get('name')).trim(),
      sku: String(values.get('sku')).trim() || null,
      categoryId: Number(values.get('categoryId')),
      description: String(values.get('description')).trim() || null,
      imageUrl: String(values.get('imageUrl')).trim() || null,
      priceMinorUnits: Math.round(Number(values.get('price')) * 100),
    };
    const editing = productForm.id;
    if (!editing) body.stockQuantity = Number(values.get('stockQuantity'));
    try {
      await apiRequest(editing ? `/admin/products/${editing}` : '/admin/products', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      setProductForm(null);
      setNotice(editing ? 'Product details saved.' : 'Product added to the catalog.');
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setProductError(requestError.message);
    } finally {
      setSavingProduct(false);
    }
  }

  async function adjustStock(productId, stockQuantity, note) {
    try {
      await apiRequest(`/admin/products/${productId}/stock`, {
        method: 'PATCH',
        body: JSON.stringify({ stockQuantity, note }),
      });
      setNotice('Inventory updated.');
      setRefreshKey((value) => value + 1);
    } catch (requestError) {
      setNotice(requestError.message);
    }
  }

  function changeFilter(setter, value) {
    setPage(1);
    setter(value);
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a aria-label="Qveto Commerce home" className="brand" href="#top">
          <span className="brand-mark">q</span>
          <span>
            qveto<span className="brand-dot">.</span>
          </span>
        </a>
        <nav aria-label="Main navigation" className="main-nav">
          <a className="active" href="#catalog">
            Shop
          </a>
          <a href="#catalog">New arrivals</a>
          <a href="#catalog">Our edit</a>
        </nav>
        <div className="header-actions">
          {user?.role !== 'admin' && (
            <button
              className="account-button"
              type="button"
              onClick={() => (user ? setCommerceOpen(true) : setAuthMode('login'))}
            >
              <ShoppingBag size={17} /> Bag ({cartCount})
            </button>
          )}
          {user ? (
            <>
              {user.role === 'admin' && (
                <button
                  className="account-button admin-dashboard-trigger"
                  onClick={() => setAdminDashboardOpen(true)}
                  type="button"
                >
                  <SlidersHorizontal size={16} /> <span>Operations</span>
                </button>
              )}
              <span className="user-name">
                <CircleUserRound size={17} />
                {user.name}
              </span>
              <button
                aria-label="Sign out"
                className="icon-button"
                onClick={logout}
                title="Sign out"
                type="button"
              >
                <LogOut size={18} />
              </button>
            </>
          ) : (
            <button className="account-button" onClick={() => setAuthMode('login')} type="button">
              <CircleUserRound size={17} /> <span>Sign in</span>
            </button>
          )}
        </div>
      </header>

      <main id="top">
        <section className="catalog-intro">
          <div className="intro-copy">
            <p className="eyebrow">
              <span className="eyebrow-line" /> The considered everyday
            </p>
            <h1>
              Good things,
              <br />
              <em>well chosen.</em>
            </h1>
            <p className="intro-subtitle">A little more thought in the things you bring home.</p>
          </div>
          <div aria-hidden="true" className="intro-stamp">
            <span>Q</span>
            <small>
              GOODS
              <br />
              FOR LIVING
            </small>
          </div>
          <div className="intro-index">
            <span>01</span>
            <span className="index-rule" />
            <span>THE SHOP</span>
          </div>
        </section>

        <section aria-label="Product catalog" className="catalog-layout" id="catalog">
          <aside className="filters-panel">
            <div className="filters-heading">
              <SlidersHorizontal size={17} />
              <h2>Refine</h2>
            </div>
            <label className="search-box">
              <Search size={16} />
              <input
                aria-label="Search products"
                onChange={(event) => changeFilter(setQuery, event.target.value)}
                placeholder="Find something..."
                value={query}
              />
            </label>
            <fieldset className="filter-group">
              <legend>Category</legend>
              <label className="radio-row">
                <input
                  checked={!category}
                  name="category"
                  onChange={() => changeFilter(setCategory, '')}
                  type="radio"
                />
                <span>Everything</span>
              </label>
              {categories.map((item) => (
                <label className="radio-row" key={item.id}>
                  <input
                    checked={category === item.slug}
                    name="category"
                    onChange={() => changeFilter(setCategory, item.slug)}
                    type="radio"
                  />
                  <span>{item.name}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="filter-group price-filters">
              <legend>Price range</legend>
              <div className="price-inputs">
                <label>
                  <span>Min</span>
                  <input
                    aria-label="Minimum price"
                    min="0"
                    onChange={(event) => changeFilter(setMinPrice, event.target.value)}
                    placeholder="0"
                    type="number"
                    value={minPrice}
                  />
                </label>
                <span className="price-dash">to</span>
                <label>
                  <span>Max</span>
                  <input
                    aria-label="Maximum price"
                    min="0"
                    onChange={(event) => changeFilter(setMaxPrice, event.target.value)}
                    placeholder="Any"
                    type="number"
                    value={maxPrice}
                  />
                </label>
              </div>
            </fieldset>
            <label className="select-label" htmlFor="availability">
              Availability
            </label>
            <div className="select-wrap">
              <select
                id="availability"
                onChange={(event) => changeFilter(setInStock, event.target.value)}
                value={inStock}
              >
                <option value="">All items</option>
                <option value="true">In stock</option>
                <option value="false">Sold out</option>
              </select>
              <ChevronDown aria-hidden="true" size={15} />
            </div>
            <div className="filter-note">
              <span className="note-mark">
                <Check size={13} />
              </span>{' '}
              Thoughtfully selected. Always.
            </div>
          </aside>

          <div className="catalog-results">
            <div className="results-toolbar">
              <div>
                <p className="eyebrow">THE COLLECTION</p>
                <h2>
                  {category ? categories.find((item) => item.slug === category)?.name : 'Shop all'}
                </h2>
              </div>
              <span className="result-count">{pagination.total} pieces</span>
            </div>

            {user?.role === 'admin' && (
              <button className="admin-add-button" onClick={() => showProductForm()} type="button">
                <Plus size={16} /> Add product
              </button>
            )}

            {loading ? (
              <div className="state-panel" role="status">
                Finding the good stuff...
              </div>
            ) : error ? (
              <div className="state-panel error-panel" role="alert">
                <PackageOpen size={24} />
                <strong>Catalog unavailable</strong>
                <span>{error}</span>
                <button
                  className="text-action"
                  onClick={() => setRefreshKey((value) => value + 1)}
                  type="button"
                >
                  Try again
                </button>
              </div>
            ) : products.length ? (
              <div className="product-grid">
                {products.map((product) => (
                  <ProductCard
                    isAdmin={user?.role === 'admin'}
                    key={product.id}
                    onEdit={showProductForm}
                    onStockChange={adjustStock}
                    onAddToCart={addToCart}
                    product={product}
                  />
                ))}
              </div>
            ) : (
              <div className="state-panel empty-panel">
                <PackageOpen size={25} />
                <strong>Nothing in this edit.</strong>
                <span>Try another search or clear a filter.</span>
              </div>
            )}

            {!loading && pagination.totalPages > 1 && (
              <div aria-label="Product pages" className="pagination">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                  type="button"
                >
                  Previous
                </button>
                <span>
                  Page {page} of {pagination.totalPages}
                </span>
                <button
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((value) => value + 1)}
                  type="button"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <a aria-label="Qveto Commerce home" className="brand footer-brand" href="#top">
          <span className="brand-mark">q</span>
          <span>
            qveto<span className="brand-dot">.</span>
          </span>
        </a>
        <span>Useful things. Considered well.</span>
        <span>Â© 2026 Qveto Commerce</span>
      </footer>

      {commerceOpen && (
        <CommercePanel onClose={() => setCommerceOpen(false)} onNotice={setNotice} />
      )}
      {adminDashboardOpen && user?.role === 'admin' && (
        <AdminDashboard onClose={() => setAdminDashboardOpen(false)} onNotice={setNotice} />
      )}
      {notice && (
        <div className="notice" role="status">
          <Check size={16} />
          {notice}
          <button aria-label="Dismiss message" onClick={() => setNotice('')} type="button">
            <X size={14} />
          </button>
        </div>
      )}
      {authMode && (
        <AuthDialog
          mode={authMode}
          onClose={() => setAuthMode('')}
          onModeChange={setAuthMode}
          onSuccess={(nextUser) => {
            setUser(nextUser);
            setAuthMode('');
            setNotice(`Signed in as ${nextUser.name}.`);
          }}
        />
      )}
      {productForm && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && setProductForm(null)}
        >
          <section
            aria-labelledby="product-form-title"
            aria-modal="true"
            className="product-dialog"
            role="dialog"
          >
            <div className="dialog-heading-row">
              <div>
                <p className="eyebrow">ADMIN CATALOG</p>
                <h2 id="product-form-title">{productForm.id ? 'Edit product' : 'Add a product'}</h2>
              </div>
              <button
                aria-label="Close product form"
                className="icon-button"
                onClick={() => setProductForm(null)}
                type="button"
              >
                <X size={19} />
              </button>
            </div>
            <form className="product-form" onSubmit={saveProduct}>
              <label>
                SKU
                <input defaultValue={productForm.sku} maxLength="64" name="sku" />
              </label>
              <label>
                Product name
                <input defaultValue={productForm.name} maxLength="180" name="name" required />
              </label>
              <label>
                Category
                <select defaultValue={productForm.categoryId} name="categoryId" required>
                  {categories.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Price (INR)
                <input
                  defaultValue={productForm.price}
                  min="0"
                  name="price"
                  required
                  step="0.01"
                  type="number"
                />
              </label>
              {!productForm.id && (
                <label>
                  Opening stock
                  <input
                    defaultValue={productForm.stockQuantity}
                    min="0"
                    name="stockQuantity"
                    required
                    type="number"
                  />
                </label>
              )}
              <label>
                Image URL
                <input
                  defaultValue={productForm.imageUrl}
                  maxLength="500"
                  name="imageUrl"
                  placeholder="https://..."
                />
              </label>
              <label>
                Description
                <textarea
                  defaultValue={productForm.description}
                  maxLength="20000"
                  name="description"
                  rows="3"
                />
              </label>
              {productError && (
                <p className="form-error" role="alert">
                  {productError}
                </p>
              )}
              <button className="primary-button full-button" disabled={savingProduct} type="submit">
                {savingProduct ? 'Saving...' : productForm.id ? 'Save changes' : 'Add product'}
                <ArrowRight size={17} />
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default App;
