'use strict';

// Order emails through Resend (https://resend.com). Optional: if
// RESEND_API_KEY and EMAIL_FROM are empty, emails are skipped.

function storeName() {
  return process.env.STORE_NAME || 'PawFlow';
}

function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/New_York',
  }) + ' ET';
}

function addressLines(address) {
  if (!address) return [];
  const cityLine = [address.city, address.state, address.postal_code].filter(Boolean).join(', ');
  return [address.line1, address.line2, cityLine, address.country].filter(Boolean);
}

function itemsTable(order) {
  const rows = order.items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee6d8;">${escapeHtml(item.name)} &times; ${Number(item.qty)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee6d8;text-align:right;">${formatMoney(item.lineCents)}</td>
      </tr>`
    )
    .join('');
  const totals = `
    <tr><td style="padding:8px 0;">Subtotal</td><td style="padding:8px 0;text-align:right;">${formatMoney(order.subtotalCents)}</td></tr>
    <tr><td style="padding:8px 0;">Shipping</td><td style="padding:8px 0;text-align:right;">${order.shippingCents === 0 ? 'Free' : formatMoney(order.shippingCents)}</td></tr>
    <tr><td style="padding:8px 0;font-weight:700;">Total paid</td><td style="padding:8px 0;text-align:right;font-weight:700;">${formatMoney(order.totalCents)}</td></tr>`;
  return `<table style="width:100%;border-collapse:collapse;font-size:14px;color:#16302d;">${rows}${totals}</table>`;
}

function emailShell(title, body) {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#fbf6ee;font-family:Arial,Helvetica,sans-serif;color:#16302d;">
    <div style="max-width:560px;margin:0 auto;background:#fffdf9;border:1px solid #eee6d8;border-radius:16px;padding:28px;">
      <p style="margin:0 0 4px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#0f766e;font-weight:700;">${escapeHtml(storeName())}</p>
      <h1 style="margin:0 0 16px;font-size:22px;">${escapeHtml(title)}</h1>
      ${body}
      <p style="margin:24px 0 0;font-size:12px;color:#6c817d;">${escapeHtml(storeName())} &middot; Cat water fountains and filter refills</p>
    </div>
  </body>
</html>`;
}

function customerEmail(order) {
  const firstName = String(order.customer?.name || '').trim().split(/\s+/)[0];
  const address = addressLines(order.shippingAddress);
  const body = `
    <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${firstName ? `Hi ${escapeHtml(firstName)},` : 'Hello,'}</p>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">Thank you for your order. We received your payment and will email you again when your order ships.</p>
    <p style="margin:0 0 6px;font-size:13px;color:#6c817d;">Order ${escapeHtml(order.orderNumber)} &middot; ${escapeHtml(formatDate(order.createdAt))}</p>
    ${itemsTable(order)}
    ${
      address.length
        ? `<p style="margin:18px 0 4px;font-size:13px;color:#6c817d;font-weight:700;text-transform:uppercase;letter-spacing:.06em;">Shipping to</p>
           <p style="margin:0;font-size:14px;line-height:1.6;">${address.map(escapeHtml).join('<br>')}</p>`
        : ''
    }
    <p style="margin:18px 0 0;font-size:14px;line-height:1.6;">Questions about your order? Reply to this email and we will help.</p>`;
  return emailShell(`Thank you for your order, ${order.orderNumber}`, body);
}

function ownerEmail(order, ordersUrl) {
  const address = addressLines(order.shippingAddress);
  const body = `
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">A new order was paid in the ${escapeHtml(storeName())} store.</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      <tr><td style="padding:4px 0;color:#6c817d;">Order</td><td style="padding:4px 0;text-align:right;font-weight:700;">${escapeHtml(order.orderNumber)}</td></tr>
      <tr><td style="padding:4px 0;color:#6c817d;">Date</td><td style="padding:4px 0;text-align:right;">${escapeHtml(formatDate(order.createdAt))}</td></tr>
      <tr><td style="padding:4px 0;color:#6c817d;">Customer</td><td style="padding:4px 0;text-align:right;">${escapeHtml(order.customer?.name || 'Not given')}</td></tr>
      <tr><td style="padding:4px 0;color:#6c817d;">Email</td><td style="padding:4px 0;text-align:right;">${escapeHtml(order.customer?.email || 'Not given')}</td></tr>
    </table>
    ${itemsTable(order)}
    ${
      address.length
        ? `<p style="margin:18px 0 4px;font-size:13px;color:#6c817d;font-weight:700;text-transform:uppercase;letter-spacing:.06em;">Ship to</p>
           <p style="margin:0;font-size:14px;line-height:1.6;">${address.map(escapeHtml).join('<br>')}</p>`
        : ''
    }
    <p style="margin:18px 0 0;font-size:14px;line-height:1.6;">Send this order to your supplier, then mark it as shipped.</p>
    ${ordersUrl ? `<p style="margin:12px 0 0;font-size:14px;"><a href="${escapeHtml(ordersUrl)}" style="color:#0f766e;font-weight:700;">Open the orders page</a></p>` : ''}`;
  return emailShell(`New order ${order.orderNumber}`, body);
}

async function sendEmail({ to, subject, html, replyTo }) {
  const payload = {
    from: process.env.EMAIL_FROM,
    to: [to],
    subject,
    html,
  };
  if (replyTo) payload.reply_to = replyTo;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Resend returned ${response.status}: ${text.slice(0, 200)}`);
  }
  return response.json();
}

// Returns { customer, owner, skipped }. Values: sent | failed | skipped.
async function sendOrderEmails(order, { ordersUrl } = {}) {
  const results = { customer: 'skipped', owner: 'skipped' };
  if (!isEmailConfigured()) {
    console.warn('[email] Skipped: set RESEND_API_KEY and EMAIL_FROM to send order emails.');
    results.skipped = 'not_configured';
    return results;
  }

  if (order.customer?.email) {
    try {
      await sendEmail({
        to: order.customer.email,
        subject: `Your ${storeName()} order ${order.orderNumber}`,
        html: customerEmail(order),
        replyTo: process.env.SUPPORT_EMAIL || process.env.ORDER_NOTIFICATION_EMAIL || undefined,
      });
      results.customer = 'sent';
    } catch (error) {
      results.customer = 'failed';
      console.error('[email] Customer email failed:', error.message);
    }
  }

  const owner = process.env.ORDER_NOTIFICATION_EMAIL;
  if (owner) {
    try {
      await sendEmail({
        to: owner,
        subject: `New paid order ${order.orderNumber} (${formatMoney(order.totalCents)})`,
        html: ownerEmail(order, ordersUrl),
        replyTo: order.customer?.email || undefined,
      });
      results.owner = 'sent';
    } catch (error) {
      results.owner = 'failed';
      console.error('[email] Owner email failed:', error.message);
    }
  }
  return results;
}

module.exports = { sendOrderEmails, isEmailConfigured };
