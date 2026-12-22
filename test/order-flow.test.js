'use strict';

// Tests the order flow against a fake Stripe server. No real network calls,
// no real payments. Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const WEBHOOK_SECRET = 'whsec_test_secret';
const ADMIN_PASSWORD = 'test-password';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function signStripePayload(payload, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

// ---------------------------------------------------------------------------
// Fake Stripe
// ---------------------------------------------------------------------------

const stripeSessions = new Map();
let sessionCounter = 0;

const fakeStripe = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.headers.authorization !== 'Bearer sk_test_fake') {
    return sendJson(res, 401, { error: { message: 'Bad API key' } });
  }

  if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
    const params = new URLSearchParams(await readRequestBody(req));
    sessionCounter += 1;
    const id = `cs_test_${sessionCounter}`;
    const lineItems = [];
    for (let i = 0; params.has(`line_items[${i}][price_data][product_data][name]`); i += 1) {
      lineItems.push({
        name: params.get(`line_items[${i}][price_data][product_data][name]`),
        unit: Number(params.get(`line_items[${i}][price_data][unit_amount]`)),
        qty: Number(params.get(`line_items[${i}][quantity]`)),
      });
    }
    const created = {
      mode: params.get('mode'),
      countries: params.get('shipping_address_collection[allowed_countries][0]'),
      successUrl: params.get('success_url'),
      cancelUrl: params.get('cancel_url'),
      items: JSON.parse(params.get('metadata[items]')),
      subtotalCents: Number(params.get('metadata[subtotal_cents]')),
      shippingCents: Number(params.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]')),
      shippingName: params.get('shipping_options[0][shipping_rate_data][display_name]'),
      lineItems,
      lineTotal: lineItems.reduce((sum, item) => sum + item.unit * item.qty, 0),
    };
    stripeSessions.set(id, { id, created });
    return sendJson(res, 200, { id, url: `https://checkout.example.test/pay/${id}` });
  }

  const sessionMatch = url.pathname.match(/^\/v1\/checkout\/sessions\/(.+)$/);
  if (req.method === 'GET' && sessionMatch) {
    const record = stripeSessions.get(decodeURIComponent(sessionMatch[1]));
    if (!record) return sendJson(res, 404, { error: { message: 'No such session' } });
    const created = record.created;
    return sendJson(res, 200, {
      id: record.id,
      status: 'complete',
      payment_status: 'paid',
      currency: 'usd',
      amount_subtotal: created.lineTotal,
      amount_total: created.lineTotal + created.shippingCents,
      total_details: { amount_shipping: created.shippingCents },
      metadata: {
        items: JSON.stringify(created.items),
        subtotal_cents: String(created.subtotalCents),
        shipping_cents: String(created.shippingCents),
      },
      customer_details: { name: 'Riley Chen', email: 'riley@example.test' },
      shipping_details: {
        name: 'Riley Chen',
        address: {
          line1: '12 Maple St',
          line2: null,
          city: 'Austin',
          state: 'TX',
          postal_code: '78701',
          country: 'US',
        },
      },
    });
  }

  return sendJson(res, 404, { error: { message: 'Unknown fake Stripe endpoint' } });
});

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

test('PawFlow order flow (fake Stripe)', async (t) => {
  const stripePort = await listen(fakeStripe);
  const probe = http.createServer();
  const storePort = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pawflow-test-'));
  const ordersFile = path.join(tmpDir, 'orders.json');
  const base = `http://127.0.0.1:${storePort}`;

  const env = {
    ...process.env,
    PORT: String(storePort),
    BASE_URL: base,
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_API_BASE: `http://127.0.0.1:${stripePort}/v1`,
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ORDERS_FILE: ordersFile,
    ADMIN_PASSWORD,
    FREE_SHIPPING_THRESHOLD_CENTS: '2000',
    SHIPPING_FLAT_CENTS: '699',
    RESEND_API_KEY: '',
    EMAIL_FROM: '',
    ORDER_NOTIFICATION_EMAIL: '',
  };

  const store = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let storeLog = '';
  store.stdout.on('data', (chunk) => { storeLog += chunk; });
  store.stderr.on('data', (chunk) => { storeLog += chunk; });

  t.after(async () => {
    store.kill();
    fakeStripe.closeAllConnections();
    await new Promise((resolve) => fakeStripe.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Wait until the store answers.
  let catalog = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (store.exitCode !== null) throw new Error(`Store exited early:\n${storeLog}`);
    try {
      const response = await fetch(`${base}/api/catalog`);
      if (response.ok) {
        catalog = await response.json();
        break;
      }
    } catch {
      // Not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(catalog, `Store did not start:\n${storeLog}`);

  const postJson = (route, body, headers = {}) =>
    fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const adminOrders = async (password) => {
    const response = await postJson('/api/admin/orders', { password });
    return { status: response.status, data: await response.json() };
  };

  await t.test('catalog has the 4 sample products and shipping rule', () => {
    const ids = catalog.products.map((product) => product.id).sort();
    assert.deepEqual(ids, ['classic', 'filters', 'fresh-start-set', 'steel']);
    const byId = Object.fromEntries(catalog.products.map((product) => [product.id, product]));
    assert.equal(byId.classic.priceCents, 3999);
    assert.equal(byId.steel.priceCents, 4999);
    assert.equal(byId.filters.priceCents, 1499);
    assert.equal(byId['fresh-start-set'].priceCents, 4999);
    assert.equal(byId['fresh-start-set'].compareAtCents, 5498);
    assert.deepEqual(catalog.shipping, { thresholdCents: 2000, flatCents: 699 });
    assert.equal(catalog.checkoutEnabled, true);
    assert.equal(catalog.testMode, true);

    // A restricted test key (rk_test_) is treated as test mode too.
    const catalogModule = require('../catalog.js');
    const savedKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'rk_test_fake';
    assert.equal(catalogModule.publicCatalog().testMode, true);
    assert.equal(catalogModule.publicCatalog().checkoutEnabled, true);
    process.env.STRIPE_SECRET_KEY = savedKey;
  });

  await t.test('pages, photos and security headers are served', async () => {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.match(home.headers.get('content-security-policy') || '', /default-src 'self'/);
    const html = await home.text();
    assert.match(html, /PawFlow/);
    assert.doesNotMatch(html, /noindex/);

    for (const page of ['/privacy.html', '/returns.html', '/terms.html', '/admin.html', '/success.html']) {
      const response = await fetch(`${base}${page}`);
      assert.equal(response.status, 200, page);
    }

    const image = await fetch(`${base}/assets/classic.png`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');

    const traversal = await fetch(`${base}/%2e%2e/server.js`);
    assert.ok([403, 404].includes(traversal.status), `traversal status ${traversal.status}`);

    const script = await fetch(`${base}/script.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
  });

  await t.test('checkout rejects bad carts', async () => {
    for (const items of [[], [{ id: 'classic', qty: 0 }], [{ id: 'classic', qty: 11 }], [{ id: 'nope', qty: 1 }], [{ id: 'classic', qty: 1.5 }], [{ id: 'classic', qty: 6 }, { id: 'classic', qty: 6 }]]) {
      const response = await postJson('/api/checkout', { items });
      assert.equal(response.status, 400, JSON.stringify(items));
    }
    const missing = await postJson('/api/checkout', {});
    assert.equal(missing.status, 400);
  });

  await t.test('checkout charges server prices and the shipping rule', async () => {
    // Below $20 (one Filter Refill Pack, $14.99): flat $6.99 shipping fee.
    let response = await postJson('/api/checkout', { items: [{ id: 'filters', qty: 1 }] });
    assert.equal(response.status, 200);
    let data = await response.json();
    assert.match(data.url, /^https:\/\/checkout\.example\.test\/pay\/cs_test_/);
    let session = stripeSessions.get(data.url.split('/').pop());
    assert.equal(session.created.mode, 'payment');
    assert.equal(session.created.countries, 'US');
    assert.equal(session.created.lineTotal, 1499);
    assert.equal(session.created.shippingCents, 699);
    assert.equal(session.created.shippingName, 'Standard shipping');
    assert.equal(session.created.successUrl, `${base}/success.html?session_id={CHECKOUT_SESSION_ID}`);
    assert.deepEqual(session.created.items, [{ i: 'filters', q: 1 }]);

    // At or above $20: free shipping.
    response = await postJson('/api/checkout', { items: [{ id: 'classic', qty: 2 }, { id: 'filters', qty: 1 }] });
    assert.equal(response.status, 200);
    data = await response.json();
    session = stripeSessions.get(data.url.split('/').pop());
    assert.equal(session.created.lineTotal, 9497);
    assert.equal(session.created.shippingCents, 0);
    assert.equal(session.created.shippingName, 'Free shipping');

    // A single Classic ($39.99) is at or above $20, so it ships free too.
    response = await postJson('/api/checkout', { items: [{ id: 'classic', qty: 1 }] });
    assert.equal(response.status, 200);
    data = await response.json();
    session = stripeSessions.get(data.url.split('/').pop());
    assert.equal(session.created.lineTotal, 3999);
    assert.equal(session.created.shippingCents, 0);

    // Bundle alone is $49.99: free shipping. Client-sent prices are ignored.
    response = await postJson('/api/checkout', {
      items: [{ id: 'fresh-start-set', qty: 1, priceCents: 1, unitCents: 1 }],
    });
    assert.equal(response.status, 200);
    data = await response.json();
    session = stripeSessions.get(data.url.split('/').pop());
    assert.equal(session.created.lineTotal, 4999);
    assert.equal(session.created.shippingCents, 0);
  });

  await t.test('paid order is saved once and shows on the orders page', async () => {
    const checkout = await postJson('/api/checkout', { items: [{ id: 'steel', qty: 1 }] });
    const { url } = await checkout.json();
    const sessionId = url.split('/').pop();

    const first = await fetch(`${base}/api/order?session_id=${sessionId}`);
    assert.equal(first.status, 200);
    const firstData = await first.json();
    assert.equal(firstData.status, 'paid');
    assert.equal(firstData.order.orderNumber, 'PF-1001');
    assert.equal(firstData.order.totalCents, 4999);
    assert.equal(firstData.order.shippingCents, 0);
    assert.equal(firstData.order.customerName, 'Riley');
    assert.equal(firstData.order.items[0].name, 'PawFlow Steel');
    assert.equal(firstData.order.emailSent, false);

    // Reading it again returns the same order and does not add a duplicate.
    const again = await fetch(`${base}/api/order?session_id=${sessionId}`);
    assert.equal(again.status, 200);
    assert.equal((await again.json()).order.orderNumber, 'PF-1001');

    const bad = await fetch(`${base}/api/order?session_id=not-a-session`);
    assert.equal(bad.status, 400);

    const saved = JSON.parse(fs.readFileSync(ordersFile, 'utf8'));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].orderNumber, 'PF-1001');
    assert.equal(saved[0].shippingAddress.postal_code, '78701');
    assert.equal(saved[0].customer.email, 'riley@example.test');
  });

  await t.test('orders page needs the right password', async () => {
    const wrong = await adminOrders('wrong-password');
    assert.equal(wrong.status, 401);

    const right = await adminOrders(ADMIN_PASSWORD);
    assert.equal(right.status, 200);
    assert.equal(right.data.stats.count, 1);
    assert.equal(right.data.stats.revenueCents, 4999);
    assert.equal(right.data.orders[0].orderNumber, 'PF-1001');
  });

  await t.test('webhook checks the signature and saves the order', async () => {
    // Below $20 so shipping is charged too.
    const checkout = await postJson('/api/checkout', { items: [{ id: 'filters', qty: 1 }] });
    const { url } = await checkout.json();
    const sessionId = url.split('/').pop();

    const event = JSON.stringify({
      id: 'evt_test_1',
      type: 'checkout.session.completed',
      data: { object: { id: sessionId } },
    });

    const forged = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripePayload(event, 'whsec_wrong') },
      body: event,
    });
    assert.equal(forged.status, 400);

    const stale = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripePayload(event, WEBHOOK_SECRET, Math.floor(Date.now() / 1000) - 3600),
      },
      body: event,
    });
    assert.equal(stale.status, 400);

    const valid = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripePayload(event) },
      body: event,
    });
    assert.equal(valid.status, 200);

    const order = await (await fetch(`${base}/api/order?session_id=${sessionId}`)).json();
    assert.equal(order.status, 'paid');
    assert.equal(order.order.orderNumber, 'PF-1002');
    assert.equal(order.order.totalCents, 1499 + 699);

    const list = await adminOrders(ADMIN_PASSWORD);
    assert.equal(list.data.stats.count, 2);
    assert.equal(list.data.stats.revenueCents, 4999 + 1499 + 699);
    // Newest first.
    assert.equal(list.data.orders[0].orderNumber, 'PF-1002');
  });

  await t.test('checkout is off without Stripe keys', async () => {
    const offProbe = http.createServer();
    const offPort = await listen(offProbe);
    await new Promise((resolve) => offProbe.close(resolve));
    const offline = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: {
        ...env,
        PORT: String(offPort),
        BASE_URL: `http://127.0.0.1:${offPort}`,
        STRIPE_SECRET_KEY: '',
        STRIPE_WEBHOOK_SECRET: '',
        ADMIN_PASSWORD: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    t.after(() => {
      offline.kill();
    });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${offPort}/api/catalog`, {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) {
          const data = await response.json();
          assert.equal(data.checkoutEnabled, false);
          assert.equal(data.testMode, false);
          ready = true;
          break;
        }
      } catch {
        // Not ready yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'Second store instance did not start');

    const checkout = await fetch(`http://127.0.0.1:${offPort}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'classic', qty: 1 }] }),
    });
    assert.equal(checkout.status, 503);

    const admin = await fetch(`http://127.0.0.1:${offPort}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'anything' }),
    });
    assert.equal(admin.status, 503);
  });
});
