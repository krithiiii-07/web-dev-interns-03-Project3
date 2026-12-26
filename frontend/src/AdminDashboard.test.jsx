import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminDashboard from './AdminDashboard.jsx';

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

const inventoryItem = {
  id: 8,
  sku: 'MUG-08',
  name: 'Stoneware Mug',
  stock_quantity: 3,
  reserved_quantity: 1,
  available_quantity: 2,
  reorder_threshold: 5,
  is_low_stock: 1,
};

const order = {
  id: 42,
  order_number: 'ORD-42',
  customer_name: 'Riya Customer',
  status: 'pending',
  payment_status: 'paid',
  total_minor_units: 1299,
  currency: 'INR',
  placed_at: '2026-12-20T10:00:00.000Z',
};

function installFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/admin/inventory/alerts')) {
        return response({ data: [{ product_id: 8, sku: 'MUG-08', name: 'Stoneware Mug' }] });
      }
      if (path.endsWith('/admin/inventory')) return response({ data: [inventoryItem] });
      if (path.endsWith('/admin/orders')) return response({ data: [order] });
      return response({ data: { ok: true } });
    })
  );
}

describe('Admin inventory and order dashboard', () => {
  beforeEach(() => {
    sessionStorage.setItem('qveto-session', 'admin-session');
    installFetch();
  });

  afterEach(() => {
    cleanup();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it('shows low-stock state and submits a reasoned inventory adjustment', async () => {
    const user = userEvent.setup();
    render(<AdminDashboard onClose={vi.fn()} onNotice={vi.fn()} />);

    expect(await screen.findByText('MUG-08')).toBeInTheDocument();
    expect(screen.getByText('2 available')).toBeInTheDocument();
    expect(screen.getByText('1 low-stock item')).toBeInTheDocument();

    await user.click(screen.getByTitle('Adjust inventory'));
    await user.type(screen.getByLabelText('Quantity'), '3');
    await user.type(screen.getByLabelText('Reason'), 'Cycle count correction');
    await user.click(screen.getByRole('button', { name: 'Save adjustment' }));

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/inventory/8/adjustments'),
        expect.objectContaining({ method: 'POST' })
      )
    );
    const adjustmentCall = fetch.mock.calls.find(([url]) => String(url).includes('/adjustments'));
    expect(JSON.parse(adjustmentCall[1].body)).toEqual({
      action: 'add',
      quantity: 3,
      reason: 'Cycle count correction',
    });
  });

  it('advances a paid order through the admin fulfillment action', async () => {
    const user = userEvent.setup();
    render(<AdminDashboard onClose={vi.fn()} onNotice={vi.fn()} />);
    await user.click(await screen.findByRole('tab', { name: /orders/i }));

    expect(await screen.findByText('ORD-42')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start processing' }));

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/admin/orders/42/status'),
        expect.objectContaining({ method: 'PATCH' })
      )
    );
    const statusCall = fetch.mock.calls.find(([url]) =>
      String(url).includes('/admin/orders/42/status')
    );
    expect(JSON.parse(statusCall[1].body)).toEqual({
      status: 'processing',
      carrier: '',
      trackingNumber: '',
    });
  });
});
