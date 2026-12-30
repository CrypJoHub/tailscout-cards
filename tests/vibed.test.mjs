// Mock-fetch unit checks for the Vibed integration. No real key, no network.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import statusHandler from '../api/vibed-status.js';
import cardHandler from '../api/vibed-card.js';
import webhookHandler from '../api/vibed-webhook.js';

let calls;
function mockFetch(routes) {
  calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const key = `${opts.method || 'GET'} ${String(url).replace('https://vibed.cards/api/v1', '')}`;
    const route = routes[key] || routes['*'];
    if (!route) throw new Error(`unmocked fetch: ${key}`);
    const [status, data] = typeof route === 'function' ? route(opts) : route;
    return { status, ok: status >= 200 && status < 300, json: async () => data };
  };
}
function mockRes() {
  return {
    statusCode: null, body: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
const req = (method, body, query) => ({ method, body, query, headers: {} });
const ID = { reference: 'TS-ABC123', email: 'user@example.com' };
const CARD = { id: 'pp_test1', status: 'active', type: 'standard', last4: '4242', balance_usd: 50, client_ref: 'TS-ABC123', number: '4242424242424242', cvv: '123', livemode: false };

beforeEach(() => {
  delete process.env.VIBED_API_KEY;
  delete process.env.VIBED_ALLOW_LIVE;
  delete process.env.VIBED_WEBHOOK_SECRET;
});

test('status: not_configured without key, pricing still fetched publicly', async () => {
  mockFetch({ 'GET /pricing': [200, { card_issue_usd: 20.1, topup_fee_percent: 3, online_card: { card_issue_usd: 10.05 } }] });
  const res = mockRes();
  await statusHandler(req('GET'), res);
  assert.equal(res.body.mode, 'not_configured');
  assert.equal(res.body.configured, false);
  assert.equal(res.body.label, 'Awaiting Vibed key');
  assert.equal(res.body.pricing.card_issue_usd, 20.1);
  assert.equal(calls[0].opts.headers.Authorization, undefined);
});

test('status: sandbox key reported honestly, key never returned', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({ 'GET /pricing': [200, { card_issue_usd: 20.1 }] });
  const res = mockRes();
  await statusHandler(req('GET'), res);
  assert.equal(res.body.mode, 'sandbox');
  assert.match(res.body.label, /Sandbox ready/);
  assert.ok(!JSON.stringify(res.body).includes('vbd_test'));
});

test('card: refuses when not configured, no Vibed call made', async () => {
  mockFetch({ '*': [200, {}] });
  const res = mockRes();
  await cardHandler(req('POST', { action: 'create', ...ID, phone: '+2348012345678' }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test('card: live key locked without VIBED_ALLOW_LIVE=1', async () => {
  process.env.VIBED_API_KEY = 'vbd_live_fakefakefake';
  mockFetch({ '*': [200, {}] });
  const res = mockRes();
  await cardHandler(req('POST', { action: 'create', ...ID, phone: '+2348012345678' }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error.code, 'LIVE_DISABLED');
  assert.equal(calls.length, 0);
});

test('card: sandbox create validates phone, sends idempotency + client_ref, strips number/balance', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({ 'POST /cards': [201, { card: CARD, charged_usd: 20.1, balance_usd: 979.9 }] });
  let res = mockRes();
  await cardHandler(req('POST', { action: 'create', ...ID }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'PHONE_REQUIRED');
  assert.equal(calls.length, 0);

  res = mockRes();
  await cardHandler(req('POST', { action: 'create', ...ID, phone: '+2348012345678' }), res);
  assert.equal(res.statusCode, 201);
  const sent = JSON.parse(calls[0].opts.body);
  assert.equal(sent.client_ref, 'TS-ABC123');
  assert.equal(sent.phone, '+2348012345678');
  assert.ok(calls[0].opts.headers['Idempotency-Key'].startsWith('tsc-create-'));
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer vbd_test_fakefakefake');
  assert.equal(res.body.card.number, undefined);
  assert.equal(res.body.card.cvv, undefined);
  assert.equal(res.body.balance_usd, undefined); // partner balance never exposed
});

test('card: online type needs no phone', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({ 'POST /cards': [201, { card: { ...CARD, type: 'online' }, charged_usd: 10.05 }] });
  const res = mockRes();
  await cardHandler(req('POST', { action: 'create', ...ID, type: 'online' }), res);
  assert.equal(res.statusCode, 201);
  assert.equal(JSON.parse(calls[0].opts.body).phone, undefined);
});

test('card: ownership enforced, reveal only after match', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({
    'GET /cards/pp_test1': [200, CARD],
    'GET /cards/pp_test1?reveal=true': [200, CARD],
  });
  let res = mockRes();
  await cardHandler(req('POST', { action: 'reveal', reference: 'TS-OTHER9', email: 'x@example.com', cardId: 'pp_test1' }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 1); // reveal endpoint never called for a stranger

  res = mockRes();
  await cardHandler(req('POST', { action: 'reveal', ...ID, cardId: 'pp_test1' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.card.number, '4242424242424242');

  res = mockRes();
  await cardHandler(req('GET', null, { action: 'get', ...ID, cardId: 'pp_test1' }), res);
  assert.equal(res.body.card.number, undefined); // masked read stays masked
  assert.equal(res.body.card.last4, '4242');
});

test('card: topup enforces idempotency key and minimums', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({
    'GET /cards/pp_test1': [200, CARD],
    'POST /cards/pp_test1/topup': [202, { card_id: 'pp_test1', amount_usd: 10, charged_usd: 10.3, status: 'processing', balance_usd: 900 }],
  });
  let res = mockRes();
  await cardHandler(req('POST', { action: 'topup', ...ID, cardId: 'pp_test1', amount: 10 }), res);
  assert.equal(res.body.error.code, 'IDEMPOTENCY_KEY_REQUIRED');

  res = mockRes();
  await cardHandler(req('POST', { action: 'topup', ...ID, cardId: 'pp_test1', amount: 9, firstTopup: true, idempotencyKey: 'topup-key-0001' }), res);
  assert.equal(res.body.error.code, 'BAD_AMOUNT'); // first top-up min $10

  res = mockRes();
  await cardHandler(req('POST', { action: 'topup', ...ID, cardId: 'pp_test1', amount: 10, firstTopup: true, idempotencyKey: 'topup-key-0001' }), res);
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.status, 'processing');
  assert.equal(res.body.balance_usd, undefined);
  const topupCall = calls.find((c) => c.url.endsWith('/topup'));
  assert.equal(topupCall.opts.headers['Idempotency-Key'], 'topup-key-0001');
});

test('card: freeze and wallet-code go through ownership check', async () => {
  process.env.VIBED_API_KEY = 'vbd_test_fakefakefake';
  mockFetch({
    'GET /cards/pp_test1': [200, CARD],
    'POST /cards/pp_test1/freeze': [200, { id: 'pp_test1', status: 'frozen' }],
    'POST /cards/pp_test1/wallet-code': [200, { id: 'pp_test1', status: 'link', wallet_link: 'https://example.invalid/w' }],
  });
  let res = mockRes();
  await cardHandler(req('POST', { action: 'freeze', ...ID, cardId: 'pp_test1' }), res);
  assert.equal(res.body.card.status, 'frozen');
  res = mockRes();
  await cardHandler(req('POST', { action: 'wallet-code', ...ID, cardId: 'pp_test1' }), res);
  assert.equal(res.body.status, 'link');
  assert.ok(res.body.wallet_link);
  assert.ok(calls.every((c) => c.opts.method !== 'POST' || c.opts.headers['Idempotency-Key']));
});

test('webhook: rejects bad signature, accepts signed, acks unknown type', async () => {
  process.env.VIBED_WEBHOOK_SECRET = 'test-secret';
  const body = JSON.stringify({ id: 'evt_1', type: 'card.issued', data: { card_id: 'pp_test1' } });
  const sig = createHmac('sha256', 'test-secret').update(body).digest('hex');

  let res = mockRes();
  await webhookHandler({ method: 'POST', body, headers: { 'x-vibed-signature': 'deadbeef' } }, res);
  assert.equal(res.statusCode, 401);

  res = mockRes();
  await webhookHandler({ method: 'POST', body, headers: { 'x-vibed-signature': sig } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.type, 'card.issued');

  const body2 = JSON.stringify({ id: 'evt_2', type: 'something.new', data: {} });
  const sig2 = createHmac('sha256', 'test-secret').update(body2).digest('hex');
  res = mockRes();
  await webhookHandler({ method: 'POST', body: body2, headers: { 'x-vibed-signature': sig2 } }, res);
  assert.equal(res.statusCode, 200);

  delete process.env.VIBED_WEBHOOK_SECRET;
  res = mockRes();
  await webhookHandler({ method: 'POST', body, headers: { 'x-vibed-signature': sig } }, res);
  assert.equal(res.statusCode, 503); // never accept unverified events
});
