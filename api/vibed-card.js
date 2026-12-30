// /api/vibed-card — server-side Vibed Cards actions for TailScout Cards.
//
// Auth guard: every action requires the caller's waitlist `reference` and
// `email`. The waitlist itself lives on the external TailScout bot backend
// (no verify endpoint), so ownership is enforced against Vibed: cards are
// issued with client_ref = reference, and get/topup/freeze/codes/wallet/
// reveal first fetch the card and refuse unless its client_ref matches the
// reference presented. List is filtered by client_ref server-side.
//
// Live-mode lock: with a vbd_live_ key, money-moving and secret-revealing
// actions refuse unless VIBED_ALLOW_LIVE=1. Sandbox keys are always allowed.
//
// Actions (JSON body for POST, query for GET):
//   POST create   {reference,email,type?,phone?,name?}   standard needs phone
//   GET  list     ?reference&email
//   GET  get      ?reference&email&cardId                 (masked)
//   POST reveal   {reference,email,cardId}                (full number/CVV)
//   POST topup    {reference,email,cardId,amount,idempotencyKey,firstTopup?}
//   POST freeze | unfreeze {reference,email,cardId}
//   GET  codes    ?reference&email&cardId                 (3-D Secure codes)
//   POST wallet-code {reference,email,cardId}             (Apple/Google Pay link)
import {
  vibedMode, mutationAllowed, vibedFetch, sanitizeCard, vibedError,
  isEmail, isPhone, isReference, isCardId, isIdempotencyKey, createIdempotencyKey,
} from './_vibed.js';

const fail = (res, status, code, message) => res.status(status).json({ ok: false, error: { code, message } });

async function ownedCard(res, reference, cardId) {
  const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}`);
  if (!r.ok) { vibedError(res, r); return null; }
  if (!r.data || r.data.client_ref !== reference) {
    fail(res, 403, 'NOT_YOUR_CARD', 'That card does not belong to this waitlist reference.');
    return null;
  }
  return r.data;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const mode = vibedMode();
  if (mode === 'not_configured' || mode === 'unknown') {
    return fail(res, 503, 'VIBED_NOT_CONFIGURED', 'Card issuing is not configured yet. Join the card list and we will contact you when it opens.');
  }
  const input = req.method === 'GET' ? (req.query || {}) : (req.body || {});
  const action = String(input.action || '');
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!isReference(reference) || !isEmail(email)) {
    return fail(res, 400, 'BAD_IDENTITY', 'A valid waitlist reference and email are required.');
  }
  const cardId = typeof input.cardId === 'string' ? input.cardId.trim() : '';
  const needsCard = ['get', 'reveal', 'topup', 'freeze', 'unfreeze', 'codes', 'wallet-code'];
  if (needsCard.includes(action) && !isCardId(cardId)) {
    return fail(res, 400, 'BAD_CARD_ID', 'A valid cardId is required.');
  }
  // Everything except masked reads is locked in live mode until enabled.
  const guarded = ['create', 'reveal', 'topup', 'freeze', 'unfreeze', 'codes', 'wallet-code'];
  if (guarded.includes(action) && !mutationAllowed()) {
    return fail(res, 403, 'LIVE_DISABLED', 'Live card issuing is locked. Sandbox only until VIBED_ALLOW_LIVE is enabled.');
  }

  try {
    if (action === 'create' && req.method === 'POST') {
      const type = input.type === undefined ? 'standard' : input.type;
      if (type !== 'standard' && type !== 'online') return fail(res, 400, 'BAD_TYPE', 'type must be "standard" or "online".');
      const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
      if (type === 'standard' && !isPhone(phone)) {
        return fail(res, 400, 'PHONE_REQUIRED', 'A standard card needs the cardholder mobile number in international format, e.g. +2348012345678.');
      }
      if (phone && !isPhone(phone)) return fail(res, 400, 'BAD_PHONE', 'Phone must be in international format, e.g. +2348012345678.');
      const name = typeof input.name === 'string' ? input.name.trim().slice(0, 50) : '';
      const body = { type, email, client_ref: reference, ...(phone ? { phone } : {}), ...(name ? { name } : {}) };
      const r = await vibedFetch('/cards', { method: 'POST', body, idempotencyKey: createIdempotencyKey(reference, type) });
      if (!r.ok) return vibedError(res, r);
      return res.status(r.status).json({ ok: true, mode, card: sanitizeCard(r.data.card || r.data), charged_usd: r.data.charged_usd ?? null });
    }

    if (action === 'list' && req.method === 'GET') {
      const r = await vibedFetch(`/cards?client_ref=${encodeURIComponent(reference)}`);
      if (!r.ok) return vibedError(res, r);
      const cards = Array.isArray(r.data.data) ? r.data.data.map((c) => sanitizeCard(c)) : [];
      return res.status(200).json({ ok: true, mode, cards });
    }

    if (action === 'get' && req.method === 'GET') {
      const card = await ownedCard(res, reference, cardId);
      if (!card) return;
      return res.status(200).json({ ok: true, mode, card: sanitizeCard(card) });
    }

    if (action === 'reveal' && req.method === 'POST') {
      // Ownership first on the masked record, only then ask Vibed to reveal.
      const owned = await ownedCard(res, reference, cardId);
      if (!owned) return;
      const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}?reveal=true`);
      if (!r.ok) return vibedError(res, r);
      if (r.data.client_ref !== reference) return fail(res, 403, 'NOT_YOUR_CARD', 'That card does not belong to this waitlist reference.');
      return res.status(200).json({ ok: true, mode, card: sanitizeCard(r.data, { reveal: true }) });
    }

    if (action === 'topup' && req.method === 'POST') {
      const amount = Number(input.amount);
      if (!isIdempotencyKey(input.idempotencyKey)) {
        return fail(res, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send a unique idempotencyKey (8-128 chars) so a retry never charges twice.');
      }
      const owned = await ownedCard(res, reference, cardId);
      if (!owned) return;
      const min = owned.type === 'online' ? 5 : (input.firstTopup ? 10 : 9);
      if (!Number.isFinite(amount) || amount < min || amount > 100000 || Math.round(amount * 100) !== amount * 100) {
        return fail(res, 400, 'BAD_AMOUNT', `Amount must be at least $${min}${input.firstTopup && owned.type !== 'online' ? ' for a first top-up' : ''}, in whole cents.`);
      }
      const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}/topup`, {
        method: 'POST', body: { amount }, idempotencyKey: input.idempotencyKey,
      });
      if (!r.ok) return vibedError(res, r);
      return res.status(r.status).json({
        ok: true, mode, card_id: r.data.card_id ?? cardId,
        amount_usd: r.data.amount_usd ?? amount, charged_usd: r.data.charged_usd ?? null,
        status: r.data.status ?? null,
      });
    }

    if ((action === 'freeze' || action === 'unfreeze') && req.method === 'POST') {
      const owned = await ownedCard(res, reference, cardId);
      if (!owned) return;
      const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}/${action}`, {
        method: 'POST', body: {},
        idempotencyKey: isIdempotencyKey(input.idempotencyKey) ? input.idempotencyKey : undefined,
      });
      if (!r.ok) return vibedError(res, r);
      return res.status(200).json({ ok: true, mode, card: { id: r.data.id ?? cardId, status: r.data.status ?? (action === 'freeze' ? 'frozen' : 'active') } });
    }

    if (action === 'codes' && req.method === 'GET') {
      const owned = await ownedCard(res, reference, cardId);
      if (!owned) return;
      const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}/codes`);
      if (!r.ok) return vibedError(res, r);
      const codes = Array.isArray(r.data.codes)
        ? r.data.codes.map((c) => ({ code: c.code, kind: c.kind, received_at: c.received_at }))
        : [];
      return res.status(200).json({ ok: true, mode, codes });
    }

    if (action === 'wallet-code' && req.method === 'POST') {
      const owned = await ownedCard(res, reference, cardId);
      if (!owned) return;
      const r = await vibedFetch(`/cards/${encodeURIComponent(cardId)}/wallet-code`, {
        method: 'POST', body: {},
        idempotencyKey: isIdempotencyKey(input.idempotencyKey) ? input.idempotencyKey : undefined,
      });
      if (!r.ok) return vibedError(res, r);
      // wallet_link is personal and short-lived: returned once, never logged.
      return res.status(200).json({ ok: true, mode, status: r.data.status ?? null, wallet_link: r.data.wallet_link ?? null });
    }

    return fail(res, 400, 'BAD_ACTION', 'Unknown action or wrong method for it.');
  } catch {
    return fail(res, 502, 'VIBED_UNREACHABLE', 'Could not reach Vibed. Try again shortly.');
  }
}
