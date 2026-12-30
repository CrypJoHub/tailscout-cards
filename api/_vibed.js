// Shared Vibed Cards API helpers. Server-side only: the API key lives in
// VIBED_API_KEY and is never sent to the browser.
// Docs: https://vibed.cards/llms.txt (Cards API reference), base /api/v1.
import { createHash, randomUUID } from 'node:crypto';

export const VIBED_BASE = 'https://vibed.cards/api/v1';

export function vibedMode(env = process.env) {
  const key = (env.VIBED_API_KEY || '').trim();
  if (!key) return 'not_configured';
  if (key.startsWith('vbd_test_')) return 'sandbox';
  if (key.startsWith('vbd_live_')) return 'live';
  return 'unknown'; // key present but unrecognised prefix: treat as unusable
}

export function liveEnabled(env = process.env) {
  return env.VIBED_ALLOW_LIVE === '1';
}

// Live keys can spend real prepaid balance, so every money-moving or
// secret-revealing action stays locked until VIBED_ALLOW_LIVE=1 is set
// deliberately. Sandbox (vbd_test_) keys are always allowed: fake cards,
// fake $1,000 balance, nothing real happens.
export function mutationAllowed(env = process.env) {
  const mode = vibedMode(env);
  if (mode === 'sandbox') return true;
  if (mode === 'live') return liveEnabled(env);
  return false;
}

export async function vibedFetch(path, { method = 'GET', body, idempotencyKey, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (auth) headers.Authorization = `Bearer ${(process.env.VIBED_API_KEY || '').trim()}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method === 'POST') headers['Idempotency-Key'] = idempotencyKey || randomUUID();
  const res = await fetch(`${VIBED_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

// Whitelist what may reach the browser. Full number / CVV / details_url /
// wallet_link and the partner API balance are stripped unless a caller
// explicitly opts in for a reveal or wallet action.
const CARD_FIELDS = [
  'id', 'status', 'type', 'wallet_method', 'last4', 'expiry', 'balance_usd',
  'balance_as_of', 'frozen', 'activation_pending', 'first_topup_min_usd',
  'client_ref', 'name', 'created_at', 'livemode', 'processing',
];
export function sanitizeCard(card, { reveal = false } = {}) {
  if (!card || typeof card !== 'object') return null;
  const out = {};
  for (const f of CARD_FIELDS) if (card[f] !== undefined) out[f] = card[f];
  if (reveal) {
    for (const f of ['number', 'cvv', 'billing_address', 'details_url']) {
      if (card[f] !== undefined) out[f] = card[f];
    }
  }
  return out;
}

export function vibedError(res, { status, data }) {
  const err = (data && data.error) || {};
  const code = typeof err.code === 'string' ? err.code.slice(0, 64) : 'VIBED_ERROR';
  const message = typeof err.message === 'string'
    ? err.message.slice(0, 300)
    : 'Vibed request failed. Try again shortly.';
  return res.status(status >= 400 && status < 600 ? status : 502).json({ ok: false, error: { code, message } });
}

export const isEmail = (v) => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) && v.length <= 254;
export const isPhone = (v) => typeof v === 'string' && /^\+[1-9]\d{7,14}$/.test(v.trim());
export const isReference = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(v.trim());
export const isCardId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{3,128}$/.test(v.trim());
export const isIdempotencyKey = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(v);

// Deterministic create key: one card per waitlist reference per card type,
// so a double-tap or retry can never issue (and charge for) a second card.
export function createIdempotencyKey(reference, type) {
  return 'tsc-create-' + createHash('sha256').update(`${reference}:${type}`).digest('hex').slice(0, 40);
}
