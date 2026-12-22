'use strict';

// PawFlow store server.
// - Serves the storefront and legal pages from ./public
// - Starts Stripe Checkout for the cart (see /api/checkout)
// - Saves paid orders and sends order emails
// - Shows orders at /admin.html (protected by ADMIN_PASSWORD)
//
// No npm packages are needed. It uses Node 20+ built-ins only.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const catalog = require('./catalog');
const orders = require('./orders');
const email = require('./email');

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function loadDotEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number.parseInt(process.env.PORT, 10) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 1024 * 1024;

function baseUrl() {
  return (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
}

// ---------------------------------------------------------------------------
// Small HTTP helpers
// ---------------------------------------------------------------------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

const PAGE_CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (!done) {
        done = true;
        reject(error);
      }
    });
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400 });
  }
}

// ---------------------------------------------------------------------------
// Stripe (REST API with fetch, no SDK)
// ---------------------------------------------------------------------------

async function stripeRequest(method, apiPath, params) {
  const key = process.env.STRIPE_SECRET_KEY;
  const apiBase = (process.env.STRIPE_API_BASE || 'https://api.stripe.com/v1').replace(/\/+$/, '');
  const options = {
    method,
    headers: { Authorization: `Bearer ${key}` },
  };
  if (params) {
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    options.body = params.toString();
  }
  const response = await fetch(`${apiBase}${apiPath}`, options);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!response.ok) {
    const message = (json && json.error && json.error.message) || `Stripe request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return json;
}

async function createCheckoutSession(items) {
  const totals = catalog.totalsFor(items);
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', `${baseUrl()}/success.html?session_id={CHECKOUT_SESSION_ID}`);
  params.set('cancel_url', `${baseUrl()}/?checkout=cancelled`);
  params.set('shipping_address_collection[allowed_countries][0]', 'US');

  params.set('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
  params.set(
    'shipping_options[0][shipping_rate_data][display_name]',
    totals.shippingCents === 0 ? 'Free shipping' : 'Standard shipping'
  );
  params.set('shipping_options[0][shipping_rate_data][fixed_amount][amount]', String(totals.shippingCents));
  params.set('shipping_options[0][shipping_rate_data][fixed_amount][currency]', catalog.USD);

  items.forEach((item, index) => {
    params.set(`line_items[${index}][price_data][currency]`, catalog.USD);
    params.set(`line_items[${index}][price_data][product_data][name]`, item.name);
    params.set(`line_items[${index}][price_data][unit_amount]`, String(item.unitCents));
    params.set(`line_items[${index}][quantity]`, String(item.qty));
  });

  params.set('metadata[items]', JSON.stringify(items.map((item) => ({ i: item.id, q: item.qty }))));
  params.set('metadata[subtotal_cents]', String(totals.subtotalCents));
  params.set('metadata[shipping_cents]', String(totals.shippingCents));

  return stripeRequest('POST', '/checkout/sessions', params);
}

function verifyStripeSignature(rawBody, header, secret, toleranceSeconds = 300) {
  if (!header || !secret) return false;
  let timestamp = null;
  const signatures = [];
  for (const part of String(header).split(',')) {
    const [key, value] = part.trim().split('=');
    if (key === 't') timestamp = Number(value);
    else if (key === 'v1' && value) signatures.push(value);
  }
  if (!timestamp || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return signatures.some((signature) => {
    const signatureBuffer = Buffer.from(signature, 'utf8');
    return (
      signatureBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
    );
  });
}

// Reads a paid Checkout Session, saves the order once, and sends the emails.
// Returns the saved order, or null if the payment is not complete yet.
async function finalizeOrderFromSession(sessionId) {
  const existing = orders.findBySession(sessionId);
  if (existing) return existing;
  if (!process.env.STRIPE_SECRET_KEY) return null;

  const session = await stripeRequest('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);
  if (!session) return null;

  const isPaid =
    session.status === 'complete' &&
    (session.payment_status === 'paid' || session.payment_status === 'no_payment_required');
  if (!isPaid) return null;

  let storedItems = [];
  try {
    storedItems = JSON.parse((session.metadata && session.metadata.items) || '[]');
  } catch {
    storedItems = [];
  }
  const normalized = catalog.normalizeItems(
    storedItems.map((entry) => ({ id: entry.i, qty: entry.q }))
  );
  if (normalized.error) {
    console.error('[order] Could not read the items for session', sessionId, '-', normalized.error);
    return null;
  }

  const totals = catalog.totalsFor(normalized.items);
  const shippingCents = Number.isInteger(session.total_details && session.total_details.amount_shipping)
    ? session.total_details.amount_shipping
    : totals.shippingCents;
  const totalCents = Number.isInteger(session.amount_total) ? session.amount_total : totals.totalCents;
  if (totalCents !== totals.subtotalCents + shippingCents) {
    console.warn('[order] Total mismatch for session', sessionId, { totalCents, expected: totals.subtotalCents + shippingCents });
  }

  const shippingDetails =
    session.shipping_details ||
    (session.collected_information && session.collected_information.shipping_details) ||
    null;

  const order = {
    sessionId,
    createdAt: new Date().toISOString(),
    status: 'paid',
    paymentStatus: session.payment_status,
    customer: {
      name: (session.customer_details && session.customer_details.name) || (shippingDetails && shippingDetails.name) || '',
      email: (session.customer_details && session.customer_details.email) || '',
    },
    shippingAddress: (shippingDetails && shippingDetails.address) || null,
    items: normalized.items,
    subtotalCents: totals.subtotalCents,
    shippingCents,
    totalCents,
    currency: (session.currency || 'usd').toUpperCase(),
    emails: { customer: 'not_sent', owner: 'not_sent' },
    emailsSentAt: null,
  };

  const { order: saved, created } = orders.addOrder(order);
  if (created && !saved.emailsSentAt) {
    const results = await email.sendOrderEmails(saved, { ordersUrl: `${baseUrl()}/admin.html` });
    orders.updateOrder(saved.sessionId, {
      emails: { customer: results.customer, owner: results.owner },
      emailsSentAt: new Date().toISOString(),
    });
  }
  return orders.findBySession(sessionId) || saved;
}

function publicOrder(order) {
  return {
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    status: order.status,
    customerName: order.customer && order.customer.name ? String(order.customer.name).split(/\s+/)[0] : '',
    items: order.items.map((item) => ({
      name: item.name,
      qty: item.qty,
      lineCents: item.lineCents,
    })),
    subtotalCents: order.subtotalCents,
    shippingCents: order.shippingCents,
    totalCents: order.totalCents,
    currency: order.currency,
    emailSent: Boolean(order.emails && order.emails.customer === 'sent'),
  };
}

// ---------------------------------------------------------------------------
// API handlers
// ---------------------------------------------------------------------------

async function handleCheckout(req, res) {
  if (!process.env.STRIPE_SECRET_KEY) {
    return sendJson(res, 503, { error: 'Checkout is not open yet. Please come back soon.' });
  }
  const body = await readJson(req);
  const { items, error } = catalog.normalizeItems(body.items);
  if (error) return sendJson(res, 400, { error });
  try {
    const session = await createCheckoutSession(items);
    if (!session || !session.url) throw new Error('Stripe did not return a checkout URL.');
    return sendJson(res, 200, { url: session.url });
  } catch (error) {
    console.error('[checkout] Could not create a Stripe session:', error.message);
    return sendJson(res, 502, { error: 'We could not start checkout. Please try again in a moment.' });
  }
}

async function handleOrderStatus(req, res, url) {
  const sessionId = String(url.searchParams.get('session_id') || '');
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    return sendJson(res, 400, { error: 'Missing or invalid session_id.' });
  }
  try {
    const order = await finalizeOrderFromSession(sessionId);
    if (!order) return sendJson(res, 200, { status: 'pending' });
    return sendJson(res, 200, { status: 'paid', order: publicOrder(order) });
  } catch (error) {
    console.error('[order] Lookup failed:', error.message);
    return sendJson(res, 502, { error: 'We could not look up your order right now. Please try again.' });
  }
}

async function handleWebhook(req, res) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return sendJson(res, 503, { error: 'Webhook secret is not set.' });
  const raw = await readBody(req);
  const rawText = raw.toString('utf8');
  if (!verifyStripeSignature(rawText, req.headers['stripe-signature'], secret)) {
    return sendJson(res, 400, { error: 'Invalid signature.' });
  }
  let event;
  try {
    event = JSON.parse(rawText);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON.' });
  }
  const relevant =
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded';
  if (relevant && event.data && event.data.object && event.data.object.id) {
    try {
      await finalizeOrderFromSession(event.data.object.id);
    } catch (error) {
      console.error('[webhook] Could not save the order:', error.message);
      return sendJson(res, 500, { error: 'Could not save order.' });
    }
  }
  return sendJson(res, 200, { received: true });
}

const adminAttempts = new Map(); // ip -> { count, lockedUntil }

function adminLocked(ip) {
  const entry = adminAttempts.get(ip);
  if (!entry) return false;
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) return true;
  if (entry.lockedUntil && entry.lockedUntil <= Date.now()) adminAttempts.delete(ip);
  return false;
}

function noteAdminFailure(ip) {
  const entry = adminAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= 8) {
    entry.count = 0;
    entry.lockedUntil = Date.now() + 10 * 60 * 1000;
  }
  adminAttempts.set(ip, entry);
}

function safeEqual(a, b) {
  const bufferA = Buffer.from(String(a), 'utf8');
  const bufferB = Buffer.from(String(b), 'utf8');
  if (bufferA.length !== bufferB.length) return false;
  return crypto.timingSafeEqual(bufferA, bufferB);
}

async function handleAdminOrders(req, res) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    return sendJson(res, 503, {
      error: 'The orders page is off. Set ADMIN_PASSWORD on the server to turn it on.',
    });
  }
  const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (adminLocked(ip)) {
    return sendJson(res, 429, { error: 'Too many wrong tries. Wait 10 minutes and try again.' });
  }
  const body = await readJson(req);
  if (typeof body.password !== 'string' || !safeEqual(body.password, password)) {
    noteAdminFailure(ip);
    return sendJson(res, 401, { error: 'Wrong password.' });
  }
  adminAttempts.delete(ip);
  const list = orders.listOrders();
  return sendJson(res, 200, {
    orders: list,
    stats: {
      count: list.length,
      revenueCents: list.reduce((sum, order) => sum + (Number(order.totalCents) || 0), 0),
    },
  });
}

async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/catalog':
      return sendJson(res, 200, catalog.publicCatalog());
    case 'POST /api/checkout':
      return handleCheckout(req, res);
    case 'GET /api/order':
      return handleOrderStatus(req, res, url);
    case 'POST /api/webhook':
      return handleWebhook(req, res);
    case 'POST /api/admin/orders':
      return handleAdminOrders(req, res);
    default:
      return sendJson(res, 404, { error: 'Not found.' });
  }
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 400, 'Bad request.');
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'Bad request.');
  let relative = decoded === '/' ? '/index.html' : decoded;
  if (relative.endsWith('/')) relative += 'index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendText(res, 403, 'Forbidden.');
  }
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) return sendText(res, 404, 'Page not found.');
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': ext === '.png' || ext === '.jpg' || ext === '.svg' || ext === '.webp'
        ? 'public, max-age=86400'
        : 'no-cache',
    };
    if (ext === '.html') headers['Content-Security-Policy'] = PAGE_CSP;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    return serveStatic(req, res, url.pathname);
  } catch (error) {
    console.error('[server] Unhandled error:', error);
    if (!res.headersSent) {
      sendJson(res, error.status || 500, { error: error.status ? error.message : 'Something went wrong. Please try again.' });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  const key = process.env.STRIPE_SECRET_KEY || '';
  const checkoutStatus = key
    ? key.startsWith('sk_live_') || key.startsWith('rk_live_')
      ? 'ON - LIVE payments'
      : key.startsWith('sk_test_') || key.startsWith('rk_test_')
        ? 'ON - test mode (no real charges)'
        : 'ON - key is set, but it does not look like an sk_ or rk_ key'
    : 'OFF - add STRIPE_SECRET_KEY to .env';
  console.log(`PawFlow store: ${baseUrl()}`);
  console.log(`  Checkout:       ${checkoutStatus}`);
  console.log(`  Webhook secret: ${process.env.STRIPE_WEBHOOK_SECRET ? 'set' : 'not set'}`);
  console.log(`  Order emails:   ${email.isEmailConfigured() ? 'ON' : 'off - set RESEND_API_KEY and EMAIL_FROM'}`);
  console.log(`  Orders page:    ${process.env.ADMIN_PASSWORD ? 'ON at /admin.html' : 'off - set ADMIN_PASSWORD'}`);
  console.log(`  Orders file:    ${orders.ordersFile()}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
