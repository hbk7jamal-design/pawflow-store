(() => {
  'use strict';

  const STORAGE_KEY = 'pawflow_admin_pw';

  const els = {
    login: document.getElementById('admin-login'),
    form: document.getElementById('admin-form'),
    password: document.getElementById('admin-password'),
    submit: document.getElementById('admin-submit'),
    error: document.getElementById('admin-error'),
    orders: document.getElementById('admin-orders'),
    count: document.getElementById('admin-count'),
    revenue: document.getElementById('admin-revenue'),
    tableWrap: document.getElementById('admin-table-wrap'),
    rows: document.getElementById('admin-rows'),
    empty: document.getElementById('admin-empty'),
    refresh: document.getElementById('admin-refresh'),
    exportButton: document.getElementById('admin-export'),
    signOut: document.getElementById('admin-signout'),
  };

  let currentPassword = '';
  let currentOrders = [];

  const money = (cents) =>
    (Number(cents || 0) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  function formatDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function formatAddress(address) {
    if (!address) return [];
    const cityLine = [address.city, address.state, address.postal_code].filter(Boolean).join(', ');
    return [address.line1, address.line2, cityLine, address.country].filter(Boolean);
  }

  function showError(message) {
    els.error.textContent = message;
    els.error.hidden = !message;
  }

  async function fetchOrders(password) {
    const response = await fetch('/api/admin/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Could not load orders.');
    }
    return data;
  }

  function rowMarkup(order) {
    const items = (order.items || [])
      .map((item) => `<li>${esc(item.name)} &times; ${Number(item.qty)}</li>`)
      .join('');
    const address = formatAddress(order.shippingAddress);
    const emailSent = order.emails && order.emails.customer === 'sent';
    const badge = emailSent
      ? '<span class="badge">Sent</span>'
      : '<span class="badge badge--warn">Not sent</span>';
    return `<tr>
      <td><strong>${esc(order.orderNumber)}</strong><br><span class="muted">${esc(formatDate(order.createdAt))}</span></td>
      <td>${esc((order.customer && order.customer.name) || '—')}<br><span class="muted">${esc((order.customer && order.customer.email) || '')}</span></td>
      <td><ul class="order-items">${items}</ul></td>
      <td>${address.length ? address.map(esc).join('<br>') : 'Not given'}</td>
      <td><strong>${money(order.totalCents)}</strong><br><span class="muted">Ship: ${order.shippingCents === 0 ? 'Free' : money(order.shippingCents)}</span></td>
      <td>${badge}</td>
    </tr>`;
  }

  function renderOrders(data) {
    currentOrders = data.orders || [];
    els.count.textContent = String((data.stats && data.stats.count) || currentOrders.length);
    els.revenue.textContent = money((data.stats && data.stats.revenueCents) || 0);
    const hasOrders = currentOrders.length > 0;
    els.tableWrap.hidden = !hasOrders;
    els.empty.hidden = hasOrders;
    els.rows.innerHTML = currentOrders.map(rowMarkup).join('');
  }

  function showOrdersView() {
    els.login.hidden = true;
    els.orders.hidden = false;
    showError('');
  }

  function showLoginView() {
    els.orders.hidden = true;
    els.login.hidden = false;
    els.password.value = '';
    els.password.focus();
  }

  async function signIn(password, { remember }) {
    els.submit.disabled = true;
    els.submit.textContent = 'Loading…';
    try {
      const data = await fetchOrders(password);
      currentPassword = password;
      if (remember) {
        try {
          window.sessionStorage.setItem(STORAGE_KEY, password);
        } catch {
          // Storage can be off. The page still works until you close it.
        }
      }
      renderOrders(data);
      showOrdersView();
    } catch (error) {
      showError(error.message || 'Could not load orders.');
      if (remember) showLoginView();
    } finally {
      els.submit.disabled = false;
      els.submit.textContent = 'Show orders';
    }
  }

  function csvCell(value) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
  }

  function downloadCsv() {
    const header = [
      'Order',
      'Date',
      'Customer',
      'Email',
      'Items',
      'Ship to',
      'Subtotal',
      'Shipping',
      'Total',
      'Customer email',
    ];
    const rows = currentOrders.map((order) => [
      order.orderNumber,
      order.createdAt,
      (order.customer && order.customer.name) || '',
      (order.customer && order.customer.email) || '',
      (order.items || []).map((item) => `${item.name} x${item.qty}`).join('; '),
      formatAddress(order.shippingAddress).join(', '),
      ((Number(order.subtotalCents) || 0) / 100).toFixed(2),
      ((Number(order.shippingCents) || 0) / 100).toFixed(2),
      ((Number(order.totalCents) || 0) / 100).toFixed(2),
      (order.emails && order.emails.customer) || '',
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pawflow-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const password = els.password.value;
    if (!password) {
      showError('Enter your admin password.');
      return;
    }
    showError('');
    signIn(password, { remember: true });
  });

  els.refresh.addEventListener('click', () => {
    if (currentPassword) signIn(currentPassword, { remember: false });
  });

  els.exportButton.addEventListener('click', downloadCsv);

  els.signOut.addEventListener('click', () => {
    currentPassword = '';
    currentOrders = [];
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clear.
    }
    showLoginView();
  });

  // Try a password saved for this browser tab, so a refresh keeps you signed in.
  let saved = '';
  try {
    saved = window.sessionStorage.getItem(STORAGE_KEY) || '';
  } catch {
    saved = '';
  }
  if (saved) {
    signIn(saved, { remember: false });
  } else if (els.password) {
    els.password.focus();
  }
})();
