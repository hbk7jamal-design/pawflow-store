(() => {
  'use strict';

  const MAX_ATTEMPTS = 8;
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('session_id') || '';

  const title = document.getElementById('success-title');
  const text = document.getElementById('success-text');
  const details = document.getElementById('success-details');
  const summary = document.getElementById('success-summary');
  const emailNote = document.getElementById('success-email-note');

  let attempts = 0;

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

  function showOrder(order) {
    title.textContent = `Thank you! Order ${order.orderNumber} is paid.`;
    text.textContent = 'Your payment went through. Your order is saved and will ship to the address you gave.';
    const rows = order.items
      .map(
        (item) =>
          `<tr><td>${esc(item.name)} &times; ${item.qty}</td><td>${money(item.lineCents)}</td></tr>`
      )
      .join('');
    const shipping = order.shippingCents === 0 ? 'Free' : money(order.shippingCents);
    summary.innerHTML = `${rows}
      <tr><td>Shipping</td><td>${shipping}</td></tr>
      <tr><td>Total paid</td><td>${money(order.totalCents)}</td></tr>`;
    emailNote.textContent = order.emailSent
      ? 'We sent a receipt to your email address. We will email you again when your order ships.'
      : 'Your order is saved. Email confirmation is not switched on yet, so keep this order number.';
    details.hidden = false;
  }

  function showProblem(heading, message) {
    title.textContent = heading;
    text.textContent = message;
  }

  async function check() {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
      showProblem(
        'Order not found',
        'This page link has no order number. If you paid, check your email for your receipt.'
      );
      return;
    }
    attempts += 1;
    try {
      const response = await fetch(`/api/order?session_id=${encodeURIComponent(sessionId)}`);
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.status === 'paid' && data.order) {
        showOrder(data.order);
        return;
      }
      if (response.ok && data.status === 'pending') {
        if (attempts < MAX_ATTEMPTS) {
          window.setTimeout(check, 2000);
          return;
        }
        showProblem(
          'We could not confirm your order yet',
          `If you paid, your order is safe. Keep this number for support: ${sessionId}. Check your email, then come back to this page in a minute.`
        );
        return;
      }
      showProblem(
        'We could not confirm your order yet',
        (data.error || 'Please try again in a minute.') + ' If you paid, your order is safe.'
      );
    } catch {
      if (attempts < MAX_ATTEMPTS) {
        window.setTimeout(check, 2500);
        return;
      }
      showProblem(
        'Connection problem',
        'We could not reach the store to confirm your order. Check your internet connection and refresh this page. If you paid, your order is safe.'
      );
    }
  }

  check();
})();
