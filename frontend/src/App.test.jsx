import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App.jsx';

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

describe('Commerce storefront', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        if (String(url).includes('/products/categories')) {
          return Promise.resolve(jsonResponse({ data: [] }));
        }
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                id: 1,
                name: 'Wireless Mouse',
                description: 'Ergonomic wireless mouse',
                price: '599.00',
                image_url: null,
                stock_quantity: 4,
                category_name: 'Electronics',
                category_slug: 'electronics',
              },
            ],
            pagination: { page: 1, total: 1, totalPages: 1 },
          })
        );
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads live catalog results and exposes product search', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Wireless Mouse' })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Search products' }), 'mouse');

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/products?page=1&limit=12&search=mouse'),
        expect.objectContaining({ headers: expect.any(Headers) })
      )
    );
  });

  it('opens the sign-in flow and reports API failures', async () => {
    const user = userEvent.setup();
    fetch.mockImplementation((url) => {
      if (String(url).includes('/products/categories')) {
        return Promise.resolve(jsonResponse({ data: [] }));
      }
      if (String(url).includes('/auth/login')) {
        return Promise.resolve({
          ok: false,
          status: 401,
          json: async () => ({ error: 'Invalid email or password' }),
        });
      }
      return Promise.resolve(
        jsonResponse({ data: [], pagination: { page: 1, total: 0, totalPages: 1 } })
      );
    });
    render(<App />);

    await user.click(screen.getByRole('button', { name: /sign in/i }));
    await user.type(screen.getByLabelText('Email address'), 'customer@example.com');
    await user.type(screen.getByLabelText('Password'), 'incorrect-pass');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });

  it('restores a signed-in user from an active browser session', async () => {
    sessionStorage.setItem('qveto-session', 'saved-session-token');
    fetch.mockImplementation((url) => {
      if (String(url).includes('/auth/me')) {
        return Promise.resolve(
          jsonResponse({ data: { user: { id: 2, name: 'Customer', role: 'customer' } } })
        );
      }
      if (String(url).includes('/products/categories')) {
        return Promise.resolve(jsonResponse({ data: [] }));
      }
      return Promise.resolve(
        jsonResponse({ data: [], pagination: { page: 1, total: 0, totalPages: 1 } })
      );
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/auth/me'),
      expect.objectContaining({ headers: expect.any(Headers) })
    );
  });
});
