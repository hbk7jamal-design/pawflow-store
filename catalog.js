'use strict';

// ---------------------------------------------------------------------------
// Store catalog and settings.
// Prices are in US cents (3999 = $39.99).
//
// Prices and the shipping rule are set by the store owner (confirmed December 2026):
// Classic $39.99, Steel $49.99, Filter Refill Pack $14.99, Fresh Start Set $49.99.
// Free shipping at $20 or more; $6.99 flat fee below $20.
// Product text and product claims are still samples until the supplier confirms them.
// The server is the only place prices are used to charge a card. The page
// reads these values from /api/catalog.
// ---------------------------------------------------------------------------

const USD = 'usd';

const PRODUCTS = [
  {
    id: 'classic',
    name: 'PawFlow Classic',
    priceCents: 3999,
    compareAtCents: null,
    tag: 'Best seller',
    group: 'fountain',
    image: '/assets/classic.png',
    imageAlt: 'White PawFlow Classic fountain with water flowing from the spout',
    blurb: 'A quiet fountain that keeps water moving and fresh.',
    bullets: [
      'Quiet pump for day and night use',
      'Wide bowl that is easy to clean',
      'Filter fits inside the pump (sold as a 6-pack)',
    ],
  },
  {
    id: 'steel',
    name: 'PawFlow Steel',
    priceCents: 4999,
    compareAtCents: null,
    tag: 'Stainless top',
    group: 'fountain',
    image: '/assets/steel.png',
    imageAlt: 'PawFlow Steel fountain with a brushed stainless steel top and a water stream',
    blurb: 'A brushed stainless steel top that stays cool and clean.',
    bullets: [
      'Stainless steel drinking top',
      'Same quiet pump as the Classic',
      'Uses the same 6-pack filters',
    ],
  },
  {
    id: 'filters',
    name: 'Filter Refill Pack',
    priceCents: 1499,
    compareAtCents: null,
    tag: '6 filters',
    group: 'filter',
    image: '/assets/filters.png',
    imageAlt: 'Stack of six round carbon filter refills for the PawFlow fountain',
    blurb: 'Six filters. Swap one every 2 to 4 weeks for fresh water.',
    bullets: [
      'Fits PawFlow Classic and PawFlow Steel',
      'Carbon layer traps hair and fine dust',
      '6 filters in each pack',
    ],
  },
  {
    id: 'fresh-start-set',
    name: 'Fresh Start Set',
    priceCents: 4999,
    compareAtCents: 5498,
    tag: 'Save $4.99',
    group: 'set',
    image: '/assets/bundle.png',
    imageAlt: 'Fresh Start Set with a PawFlow Classic fountain and a stack of filters',
    blurb: 'One PawFlow Classic fountain plus a 6-pack of filters.',
    bullets: [
      'PawFlow Classic fountain',
      'Filter Refill Pack (6 filters)',
      'You save $4.99',
    ],
  },
];

const PRODUCT_BY_ID = new Map(PRODUCTS.map((product) => [product.id, product]));

const MAX_QTY_PER_ITEM = 10;

function intFromEnv(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function getShipping() {
  return {
    // Confirmed: free shipping at $20.00 or more (2000 cents).
    thresholdCents: intFromEnv(process.env.FREE_SHIPPING_THRESHOLD_CENTS, 2000),
    // Confirmed: flat $6.99 fee for orders below $20.00 (699 cents).
    flatCents: intFromEnv(process.env.SHIPPING_FLAT_CENTS, 699),
  };
}

function shippingForSubtotal(subtotalCents) {
  if (subtotalCents <= 0) return 0;
  const { thresholdCents, flatCents } = getShipping();
  return subtotalCents >= thresholdCents ? 0 : flatCents;
}

// Check the cart sent by the browser. Returns clean lines with server prices.
function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems)) {
    return { items: [], error: 'No items were sent.' };
  }
  const merged = new Map();
  for (const raw of rawItems) {
    const id = raw && typeof raw.id === 'string' ? raw.id : '';
    const qty = raw ? Number(raw.qty) : NaN;
    if (!PRODUCT_BY_ID.has(id)) {
      return { items: [], error: 'One item in the cart is not in our catalog.' };
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ITEM) {
      return { items: [], error: `Item quantity must be a whole number from 1 to ${MAX_QTY_PER_ITEM}.` };
    }
    const nextQty = (merged.get(id) || 0) + qty;
    if (nextQty > MAX_QTY_PER_ITEM) {
      return { items: [], error: `Item quantity must be a whole number from 1 to ${MAX_QTY_PER_ITEM}.` };
    }
    merged.set(id, nextQty);
  }
  if (merged.size === 0) {
    return { items: [], error: 'Your cart is empty.' };
  }
  const items = [...merged.entries()].map(([id, qty]) => {
    const product = PRODUCT_BY_ID.get(id);
    return {
      id: product.id,
      name: product.name,
      qty,
      unitCents: product.priceCents,
      lineCents: product.priceCents * qty,
    };
  });
  return { items, error: null };
}

function totalsFor(items) {
  const subtotalCents = items.reduce((sum, item) => sum + item.lineCents, 0);
  const shippingCents = shippingForSubtotal(subtotalCents);
  return { subtotalCents, shippingCents, totalCents: subtotalCents + shippingCents };
}

function publicCatalog() {
  const key = process.env.STRIPE_SECRET_KEY || '';
  return {
    storeName: process.env.STORE_NAME || 'PawFlow',
    currency: 'USD',
    maxQtyPerItem: MAX_QTY_PER_ITEM,
    products: PRODUCTS,
    shipping: getShipping(),
    checkoutEnabled: Boolean(key),
    testMode: key.startsWith('sk_test_') || key.startsWith('rk_test_'),
  };
}

module.exports = {
  PRODUCTS,
  PRODUCT_BY_ID,
  USD,
  MAX_QTY_PER_ITEM,
  normalizeItems,
  totalsFor,
  shippingForSubtotal,
  publicCatalog,
};
