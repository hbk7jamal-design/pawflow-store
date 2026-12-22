'use strict';

// Simple order storage in a JSON file. Good for a new store with a low
// order volume. For a busy store, move this to a database.

const fs = require('node:fs');
const path = require('node:path');

function ordersFile() {
  return process.env.ORDERS_FILE || path.join(__dirname, 'data', 'orders.json');
}

function ensureStore() {
  const file = ordersFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]\n', 'utf8');
}

function readOrders() {
  try {
    ensureStore();
    const parsed = JSON.parse(fs.readFileSync(ordersFile(), 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('[orders] Could not read the orders file:', error.message);
    return [];
  }
}

function writeOrders(list) {
  ensureStore();
  const file = ordersFile();
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

function nextOrderNumber(list) {
  let highest = 1000;
  for (const order of list) {
    const digits = Number.parseInt(String(order.orderNumber || '').replace(/\D/g, ''), 10);
    if (Number.isFinite(digits) && digits > highest) highest = digits;
  }
  return `PF-${highest + 1}`;
}

function findBySession(sessionId) {
  return readOrders().find((order) => order.sessionId === sessionId) || null;
}

// Adds an order once per Stripe Checkout session. Safe to call twice
// (for example from both the webhook and the success page).
function addOrder(order) {
  const list = readOrders();
  const existing = list.find((item) => item.sessionId === order.sessionId);
  if (existing) return { order: existing, created: false };
  const saved = { ...order, orderNumber: order.orderNumber || nextOrderNumber(list) };
  list.push(saved);
  writeOrders(list);
  return { order: saved, created: true };
}

function updateOrder(sessionId, patch) {
  const list = readOrders();
  const index = list.findIndex((item) => item.sessionId === sessionId);
  if (index === -1) return null;
  list[index] = { ...list[index], ...patch };
  writeOrders(list);
  return list[index];
}

function listOrders() {
  return readOrders().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

module.exports = { addOrder, updateOrder, findBySession, listOrders, ordersFile };
