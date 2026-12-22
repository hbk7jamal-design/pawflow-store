# PawFlow store

An online store for cat water fountains. It has a storefront, a real cart that is saved in the
browser, a checkout through Stripe, an orders page for you, order emails, and legal pages.

The store is built from the earlier demo summary and has **not** taken any real order or payment yet.

---

## 1. Start the store on your computer

1. Install Node.js 20 or newer from [nodejs.org](https://nodejs.org).
2. Open a terminal in this folder: `cd files/pawflow-store`
3. Run: `npm start`
4. Open [http://localhost:3000](http://localhost:3000).

There is nothing to install first: the store uses no npm packages.

**What works right now, before any account:**

- Browse the shop and the Fresh Start Set. Add to cart, change quantity, remove items.
- The cart is saved in your browser, so it is still there after a page refresh.
- The free-shipping progress bar (free at $20 or more).
- The legal pages: `/privacy.html`, `/returns.html`, `/terms.html`.
- **Checkout stays off** until you add Stripe test keys (see step 3). The cart button then says
  "Checkout is not open yet" and no money can move.

## 2. What is confirmed and what is still a sample

Set by you (confirmed December 2026):

| Item | Value | Where it lives |
| --- | --- | --- |
| Product prices | $39.99 Classic / $49.99 Steel / $14.99 Filter Refill Pack / $49.99 Fresh Start Set | `catalog.js` (in cents: 3999 = $39.99) |
| Shipping rule | Free at $20.00 or more; $6.99 flat fee below $20.00 | `FREE_SHIPPING_THRESHOLD_CENTS` and `SHIPPING_FLAT_CENTS` in `.env` |
| Delivery time | 5 to 10 business days | `public/index.html` (FAQ) |
| Return window | 28 days | `public/returns.html` |
| Business name and state | PawFlow, North Carolina (state only, no street address) | Legal pages |
| Support email | Jamal7pretty@gmail.com (for now). Order emails now send from `support@pawflow.pro`, and replies go to this Gmail until a `support@pawflow.pro` mailbox exists | Legal pages and `SUPPORT_EMAIL` in `.env` |
| Domain | `pawflow.pro`, bought at EuroDNS on December 22, 2026 (expires December 22, 2027) | EuroDNS account; DNS zone at EuroDNS |

Still samples (confirm before launch):

| Item | Current value | Where to change it |
| --- | --- | --- |
| Supplier and product cost | No supplier yet; product cost not known | `public/privacy.html` and your records |
| Return rules other than the 28-day window | Samples (7-day damage report, 14-day send-back, refund times) | `public/returns.html` |
| Return address | Not chosen yet; we send it by email when a return is accepted | `public/returns.html` |
| Legal pages | Templates, not reviewed by a professional | `public/privacy.html`, `returns.html`, `terms.html` |
| Product claims (quiet pump, filter use, etc.) | Sample copy | `catalog.js` and `public/index.html` |
| Product photos | AI-generated preview images | Replace files in `public/assets/` |
| Brand name "PawFlow" | Chosen; check that it is free to use | `public/*.html`, `catalog.js`, `email.js` |

The yellow bar at the top of the store says which items are still samples. Remove that
`data-sample-banner` paragraph from `public/index.html` when you have confirmed everything.

## 3. Accounts you must open yourself

I did not open any account and did not set any real price. Here is what you need, in order.
Put the values in a file named `.env` in this folder (copy `.env.example` to `.env`), or in your
host's environment settings. Never share keys in chat or put them in the code.

### A. Stripe — payments

1. Go to [stripe.com](https://stripe.com) and create an account. You need your email, business
   details and a bank account for payouts.
2. Cost: Stripe takes a fee from each sale. Check the current rate at
   [stripe.com/pricing](https://stripe.com/pricing). There is no monthly fee.
3. Open **Developers → API keys**. Copy your test key. It starts with `sk_test_` (Secret key) or
   `rk_test_` (restricted secret key). If you make a restricted key, give it **Checkout Sessions:
   Write** and leave the other permissions as **None**.
4. Put it in `.env`: `STRIPE_SECRET_KEY=sk_test_...` (or `rk_test_...`) and restart the store
   (`npm start`).
5. Add a product, open the cart, click **Checkout**. Pay on Stripe's page with the test card
   `4242 4242 4242 4242`, any future date, any 3-digit security code and any ZIP code.
6. You are back on the store's "Thank you" page. No real money moved.

**Do not use live keys (`sk_live_...` or `rk_live_...`) until you are ready to take real orders.**

### B. Webhook — so orders are saved even if the buyer closes the page

You need this for live payments.

1. In Stripe: **Developers → Webhooks → Add endpoint**.
2. Endpoint URL: `https://YOUR-DOMAIN/api/webhook`
3. Event: `checkout.session.completed`
4. Copy the **Signing secret** (`whsec_...`) into `.env` as `STRIPE_WEBHOOK_SECRET`.

### C. Resend — order emails (optional but recommended)

1. Go to [resend.com](https://resend.com) and create an account.
2. Check the free plan limits at [resend.com/pricing](https://resend.com/pricing).
3. Add and verify your domain (DNS records). Then create an API key.
4. In `.env`: `RESEND_API_KEY=...`, `EMAIL_FROM=PawFlow <orders@your-domain.com>`, and
   `ORDER_NOTIFICATION_EMAIL=your-inbox@example.com`.
5. If these are empty, orders still save and show on the orders page. Emails are just skipped.

**Done on December 22, 2026:** `pawflow.pro` is verified in Resend (records: DKIM TXT at
`resend._domainkey`, CNAME at `send`, CNAME at `rsend`, all added at EuroDNS). `.env` has
`EMAIL_FROM=PawFlow <support@pawflow.pro>`, `ORDER_NOTIFICATION_EMAIL=Jamal7pretty@gmail.com` and a
full-access `RESEND_API_KEY`. Test receipt and owner alert both sent. Resend does not receive mail,
so `support@pawflow.pro` is send-only until a mailbox or email forwarding is set up.

### D. Orders page — for you

1. Choose a strong password and put it in `.env` as `ADMIN_PASSWORD=...`.
2. Open `http://localhost:3000/admin.html` (or `https://YOUR-DOMAIN/admin.html`).
3. Enter the password. You see paid orders, totals, the ship-to address, email status, and a
   **Download CSV** button. Send each order to your supplier, then mark it as shipped there.
4. Keep this page private. Do not share the password.

### E. Hosting and domain

1. **Host:** [Render](https://render.com) can run this store. Create a **Web Service** from your
   code repository. Build command: none. Start command: `npm start`.
2. **Orders file:** add a **persistent disk** (for example named `pawflow-data`, mounted at
   `/var/data`), then set `ORDERS_FILE=/var/data/orders.json`. Without a disk, saved orders can be
   lost when the server restarts. Costs are on [render.com/pricing](https://render.com/pricing).
3. **Domain:** buy a domain from a registrar (for example Cloudflare, Namecheap or GoDaddy);
   prices change, so check before you buy. Add it to Render under **Settings → Custom Domains**
   and follow the DNS steps Render shows.
4. Set `BASE_URL=https://YOUR-DOMAIN` on the host.
5. Add all the `.env` values to **Environment** in Render.

## 4. Turn real payments on, in this order

1. Test keys in, test purchase made, order visible at `/admin.html`, email received.
2. Supplier and product costs confirmed; legal pages reviewed by a professional.
3. Live keys in, `BASE_URL` set to the real domain, webhook secret in.
4. Make one small real purchase yourself. Refund it in Stripe. Then announce the store.

## 5. What I still need from you

- Supplier name and product cost. (No supplier yet.)
- Your real shipping cost, so you can check your profit on each sale.
- Return rules to confirm: the 7-day damage report, the 14-day send-back, the refund time, and the
  return address.
- A support mailbox (or email forwarding) for `support@pawflow.pro`. Sending from it works; receiving does not yet. Jamal7pretty@gmail.com is the reply-to and the support email on the legal pages for now.
- Real product photos from your supplier (put them in `public/assets/` with the same file names,
  or update the `image` paths in `catalog.js`).
- A qualified professional to review the legal pages.

I will not invent supplier costs or shipping fees.

## 6. Launch checklist

- [x] Prices, shipping rule, delivery time and return window set by you (December 2026).
- [ ] Supplier chosen; product cost and your real shipping cost confirmed.
- [ ] Sample note removed from the page (it still shows: photos, product details and legal pages).
- [ ] Real product photos replace the AI preview images.
- [ ] Legal pages reviewed by a professional.
- [ ] Stripe account open, business and bank details complete.
- [ ] Test purchase works (test card, order on `/admin.html`, email received).
- [x] `ADMIN_PASSWORD` set (stored in `.env`).
- [x] Domain bought: `pawflow.pro` at EuroDNS (December 22, 2026).
- [ ] HTTPS works on the live site (`pawflow.pro` still shows the EuroDNS parking page).
- [ ] `BASE_URL` set to the live domain.
- [ ] Stripe webhook added; `STRIPE_WEBHOOK_SECRET` set.
- [x] Resend domain verified; `EMAIL_FROM` and `ORDER_NOTIFICATION_EMAIL` set.
- [ ] Persistent disk on the host; `ORDERS_FILE` points to it.
- [ ] One small real purchase made and refunded with live keys.
- [ ] Checkout live mode approved by you.

## 7. Folder map

```
files/pawflow-store/
  server.js          Store server: pages, checkout, orders, webhook, orders API
  catalog.js         Products, prices, shipping rule (owner-confirmed)
  orders.js          Saves orders to data/orders.json
  email.js           Order emails through Resend
  .env.example       Copy to .env and fill in
  package.json       Start scripts (no dependencies)
  test/              Order-flow test with a fake Stripe server
  public/
    index.html       Storefront
    styles.css       All styles
    script.js        Cart, drawer, checkout button
    success.html     Thank-you page after payment (+ success.js)
    admin.html       Orders page (+ admin.js)
    privacy.html     Privacy policy (template)
    returns.html     Return policy (template)
    terms.html       Terms of service (template)
    assets/          Product and hero photos
  data/orders.json   Created on the first paid order (not in git)
```

## 8. Test command

Run `npm test` in this folder. It starts the server with a fake Stripe server and checks the
prices, shipping rule, checkout, saved order, orders page and webhook check. It does not contact
Stripe and takes no payment.

## 9. Notes on how it works

- Prices used for charging come only from `catalog.js` on the server. The browser cannot change them.
- The free-shipping rule is: subtotal of $20.00 or more ships free; below that, the flat $6.99 fee applies.
- Orders are saved once per Stripe payment, from the webhook or from the thank-you page.
- The cart is saved in the browser (`localStorage`, key `pawflow_cart_v1`). Nothing about the cart is sent to the server until checkout.
- The orders page is protected by `ADMIN_PASSWORD` and locks for 10 minutes after 8 wrong tries.
