(() => {
  'use strict';

  const CART_KEY = 'pawflow_cart_v1';
  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

  const state = {
    catalog: null,
    cart: new Map(),
    busy: false,
    lastFocus: null,
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    productGrid: $('#product-grid'),
    bundleCard: $('#bundle-card'),
    cartButton: $('#cart-button'),
    cartCount: $('#cart-count'),
    drawer: $('#cart-drawer'),
    overlay: $('#overlay'),
    drawerClose: $('#drawer-close'),
    shipWrap: $('#cart-ship'),
    shipMessage: $('#ship-message'),
    shipBar: $('#ship-bar'),
    shipProgress: $('#ship-progress'),
    items: $('#cart-items'),
    empty: $('#cart-empty'),
    foot: $('#cart-foot'),
    subtotal: $('#cart-subtotal'),
    shipping: $('#cart-shipping'),
    total: $('#cart-total'),
    checkoutButton: $('#checkout-button'),
    checkoutNote: $('#checkout-note'),
    checkoutError: $('#checkout-error'),
    testNote: $('#test-mode-note'),
    toast: $('#toast'),
  };

  const money = (cents) =>
    (Number(cents || 0) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  const productById = (id) =>
    state.catalog ? state.catalog.products.find((product) => product.id === id) || null : null;

  // ---------------------------------------------------------------------
  // Cart storage
  // ---------------------------------------------------------------------

  function readStoredCart() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function loadCart() {
    state.cart = new Map();
    for (const entry of readStoredCart()) {
      if (!entry || typeof entry.id !== 'string') continue;
      const product = productById(entry.id);
      if (!product) continue;
      const qty = Math.trunc(Number(entry.qty));
      if (!Number.isFinite(qty) || qty < 1) continue;
      state.cart.set(product.id, Math.min(state.catalog.maxQtyPerItem, qty));
    }
  }

  function saveCart() {
    try {
      const list = Array.from(state.cart.entries()).map(([id, qty]) => ({ id, qty }));
      window.localStorage.setItem(CART_KEY, JSON.stringify(list));
    } catch {
      // The browser can block storage (for example in private mode).
    }
  }

  function cartLines() {
    const lines = [];
    for (const [id, qty] of state.cart) {
      const product = productById(id);
      if (!product) continue;
      lines.push({ product, qty, lineCents: product.priceCents * qty });
    }
    return lines;
  }

  function totalsFor(lines) {
    const subtotal = lines.reduce((sum, line) => sum + line.lineCents, 0);
    const { thresholdCents, flatCents } = state.catalog.shipping;
    const shipping = subtotal === 0 ? 0 : subtotal >= thresholdCents ? 0 : flatCents;
    return { subtotal, shipping, total: subtotal + shipping };
  }

  // ---------------------------------------------------------------------
  // Shop rendering
  // ---------------------------------------------------------------------

  function productCard(product) {
    const card = document.createElement('article');
    card.className = 'product-card';
    card.innerHTML = `
      <div class="product-card__media">
        <img src="${product.image}" alt="${product.imageAlt}" width="1024" height="1024" loading="lazy" decoding="async">
        ${product.tag ? `<span class="tag">${product.tag}</span>` : ''}
      </div>
      <div class="product-card__body">
        <h3>${product.name}</h3>
        <p class="product-card__blurb">${product.blurb}</p>
        <ul class="product-card__bullets">
          ${product.bullets.map((bullet) => `<li>${bullet}</li>`).join('')}
        </ul>
        <div class="product-card__foot">
          <p class="price">${money(product.priceCents)}</p>
          <button class="button button--primary" type="button" data-add="${product.id}">
            Add to cart
          </button>
        </div>
      </div>`;
    return card;
  }

  function renderProducts() {
    const singles = state.catalog.products.filter((product) => product.group !== 'set');
    els.productGrid.replaceChildren();
    for (const product of singles) {
      els.productGrid.appendChild(productCard(product));
    }
    const bundle = state.catalog.products.find((product) => product.group === 'set');
    if (bundle && els.bundleCard) {
      const saving = bundle.compareAtCents ? bundle.compareAtCents - bundle.priceCents : 0;
      els.bundleCard.innerHTML = `
        <div class="bundle__media">
          <img src="${bundle.image}" alt="${bundle.imageAlt}" width="1024" height="1024" loading="lazy" decoding="async">
        </div>
        <div class="bundle__body">
          <p class="eyebrow">Bundle</p>
          <h2>${bundle.name}</h2>
          <p class="bundle__text">
            ${bundle.blurb} One box, one lower price, and a fresh filter from day one.
          </p>
          <ul class="check-list">
            ${bundle.bullets.map((bullet) => `<li>${bullet}</li>`).join('')}
          </ul>
          <p class="bundle__price">
            <span class="price price--lg">${money(bundle.priceCents)}</span>
            ${bundle.compareAtCents ? `<s>${money(bundle.compareAtCents)}</s>` : ''}
            ${saving > 0 ? `<span class="pill pill--save">Save ${money(saving)}</span>` : ''}
          </p>
          <button class="button button--primary button--lg" type="button" data-add="${bundle.id}">
            Add the set to cart
          </button>
        </div>`;
    }
  }

  function applyCheckoutState() {
    const { checkoutEnabled, testMode } = state.catalog;
    els.testNote.hidden = !testMode;
    if (!checkoutEnabled) {
      els.checkoutButton.textContent = 'Checkout is not open yet';
      els.checkoutNote.textContent = 'Online checkout opens when payments are connected.';
    }
  }

  // ---------------------------------------------------------------------
  // Cart rendering
  // ---------------------------------------------------------------------

  function cartItemMarkup(line) {
    const { product, qty, lineCents } = line;
    const max = state.catalog.maxQtyPerItem;
    return `
      <div class="cart-item" data-id="${product.id}">
        <img class="cart-item__img" src="${product.image}" alt="" width="72" height="72">
        <div class="cart-item__info">
          <p class="cart-item__name">${product.name}</p>
          <p class="cart-item__unit">${money(product.priceCents)} each</p>
          <div class="qty" role="group" aria-label="Quantity for ${product.name}">
            <button class="qty__btn" type="button" data-qty="-1" aria-label="Decrease quantity of ${product.name}" ${qty <= 1 ? 'disabled' : ''}>−</button>
            <span class="qty__value" aria-live="polite">${qty}</span>
            <button class="qty__btn" type="button" data-qty="1" aria-label="Increase quantity of ${product.name}" ${qty >= max ? 'disabled' : ''}>+</button>
          </div>
        </div>
        <div class="cart-item__right">
          <p class="cart-item__line">${money(lineCents)}</p>
          <button class="link-button" type="button" data-remove aria-label="Remove ${product.name} from cart">Remove</button>
        </div>
      </div>`;
  }

  function renderCart() {
    const lines = cartLines();
    const totals = totalsFor(lines);
    const count = lines.reduce((sum, line) => sum + line.qty, 0);
    const isEmpty = lines.length === 0;

    els.cartCount.textContent = String(count);
    els.cartCount.classList.toggle('is-empty', count === 0);
    els.cartButton.setAttribute('aria-label', `Open cart, ${count} ${count === 1 ? 'item' : 'items'}`);

    els.empty.hidden = !isEmpty;
    els.items.hidden = isEmpty;
    els.shipWrap.hidden = isEmpty;
    els.foot.hidden = isEmpty;

    if (isEmpty) {
      els.items.replaceChildren();
      els.checkoutError.hidden = true;
      els.subtotal.textContent = money(0);
      els.shipping.textContent = 'Free';
      els.total.textContent = money(0);
      return;
    }

    els.items.innerHTML = lines.map(cartItemMarkup).join('');

    const { thresholdCents } = state.catalog.shipping;
    const remaining = Math.max(0, thresholdCents - totals.subtotal);
    const percent = Math.min(100, Math.round((totals.subtotal / thresholdCents) * 100));
    els.shipBar.style.width = `${percent}%`;
    els.shipProgress.setAttribute('aria-valuenow', String(percent));
    els.shipMessage.textContent =
      remaining > 0
        ? `Add ${money(remaining)} more for free shipping.`
        : 'Nice! You get free shipping.';

    els.subtotal.textContent = money(totals.subtotal);
    els.shipping.textContent = totals.shipping === 0 ? 'Free' : money(totals.shipping);
    els.total.textContent = money(totals.total);

    if (!state.busy) {
      els.checkoutButton.disabled = !state.catalog.checkoutEnabled;
    }
  }

  // ---------------------------------------------------------------------
  // Cart actions
  // ---------------------------------------------------------------------

  function addToCart(id) {
    const product = productById(id);
    if (!product) return;
    const max = state.catalog.maxQtyPerItem;
    const current = state.cart.get(id) || 0;
    if (current >= max) {
      showToast(`You can add up to ${max} of this item.`);
      return;
    }
    state.cart.set(id, current + 1);
    saveCart();
    renderCart();
    showToast(`${product.name} added to cart.`);
    openDrawer();
  }

  function changeQty(id, delta) {
    const current = state.cart.get(id);
    if (current === undefined) return;
    const max = state.catalog.maxQtyPerItem;
    const next = Math.min(max, Math.max(1, current + delta));
    if (next === current) return;
    state.cart.set(id, next);
    saveCart();
    renderCart();
  }

  function removeFromCart(id) {
    const product = productById(id);
    if (!state.cart.has(id)) return;
    state.cart.delete(id);
    saveCart();
    renderCart();
    if (product) showToast(`${product.name} removed from cart.`);
  }

  // ---------------------------------------------------------------------
  // Drawer
  // ---------------------------------------------------------------------

  function openDrawer() {
    if (!els.drawer || !els.drawer.hidden) return;
    state.lastFocus = document.activeElement;
    els.overlay.hidden = false;
    els.drawer.hidden = false;
    document.body.classList.add('drawer-open');
    els.checkoutError.hidden = true;
    els.drawerClose.focus();
  }

  function closeDrawer() {
    if (!els.drawer || els.drawer.hidden) return;
    els.drawer.hidden = true;
    els.overlay.hidden = true;
    document.body.classList.remove('drawer-open');
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      state.lastFocus.focus();
    }
  }

  // ---------------------------------------------------------------------
  // Toast
  // ---------------------------------------------------------------------

  let toastTimer = null;

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.toast.hidden = true;
    }, 2600);
  }

  // ---------------------------------------------------------------------
  // Checkout
  // ---------------------------------------------------------------------

  function setCheckoutBusy(busy) {
    state.busy = busy;
    els.checkoutButton.disabled = busy || !state.catalog.checkoutEnabled;
    els.checkoutButton.textContent = busy ? 'Starting checkout…' : 'Checkout';
  }

  async function startCheckout() {
    if (state.busy) return;
    const lines = cartLines();
    if (lines.length === 0) return;
    els.checkoutError.hidden = true;
    setCheckoutBusy(true);
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: lines.map((line) => ({ id: line.product.id, qty: line.qty })),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.url) {
        throw new Error(data.error || 'Checkout could not start. Please try again.');
      }
      window.location.href = data.url;
    } catch (error) {
      els.checkoutError.textContent =
        error.message || 'Checkout could not start. Please try again.';
      els.checkoutError.hidden = false;
      setCheckoutBusy(false);
    }
  }

  // ---------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const addButton = target.closest('[data-add]');
      if (addButton) {
        addToCart(addButton.dataset.add);
        return;
      }

      const closeTrigger = target.closest('[data-close-drawer]');
      if (closeTrigger) {
        closeDrawer();
        return;
      }

      const qtyButton = target.closest('[data-qty]');
      if (qtyButton) {
        const item = qtyButton.closest('.cart-item');
        if (item) changeQty(item.dataset.id, Number(qtyButton.dataset.qty));
        return;
      }

      const removeButton = target.closest('[data-remove]');
      if (removeButton) {
        const item = removeButton.closest('.cart-item');
        if (item) removeFromCart(item.dataset.id);
      }
    });

    els.cartButton.addEventListener('click', openDrawer);
    els.drawerClose.addEventListener('click', closeDrawer);
    els.overlay.addEventListener('click', closeDrawer);
    els.checkoutButton.addEventListener('click', startCheckout);

    document.addEventListener('keydown', (event) => {
      if (els.drawer.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDrawer();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = $$(FOCUSABLE, els.drawer).filter(
        (element) => !element.hidden && element.offsetParent !== null
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  // ---------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------

  async function init() {
    if (!els.productGrid) return;
    try {
      const response = await fetch('/api/catalog', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Catalog request failed (${response.status}).`);
      state.catalog = await response.json();
    } catch (error) {
      console.error(error);
      els.productGrid.innerHTML =
        '<p class="load-error">We could not load the products. Please refresh the page.</p>';
      return;
    }

    renderProducts();
    loadCart();
    applyCheckoutState();
    renderCart();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') === 'cancelled') {
      showToast('Checkout was canceled. Your cart is still here.');
      if (window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  }

  init();
})();
