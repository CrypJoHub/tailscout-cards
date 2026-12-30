// POST /api/vibed-webhook — Vibed event receiver.
// Verifies X-Vibed-Signature: hex HMAC-SHA256 of the RAW body with
// VIBED_WEBHOOK_SECRET, before parsing or trusting anything.
// Events: card.issued, card.failed, card.transaction, card.otp,
// topup.completed, topup.failed, balance.low, payment.*, test.ping.
// There is no event store yet (the waitlist backend is external with no
// event endpoint), so after verification we log the event type and id
// only — never codes, card data or secrets — and answer 200 so Vibed
// does not retry. Unknown types also get 200 for the same reason.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } });
  const secret = (process.env.VIBED_WEBHOOK_SECRET || '').trim();
  if (!secret) return res.status(503).json({ ok: false, error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'Webhook secret is not configured.' } });

  const raw = await rawBody(req);
  const given = String(req.headers['x-vibed-signature'] || '').trim().toLowerCase();
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, error: { code: 'BAD_SIGNATURE', message: 'Signature verification failed.' } });
  }

  let event = {};
  try { event = JSON.parse(raw.toString('utf8')); } catch { /* verified but unparseable: still ack */ }
  const type = typeof event.type === 'string' ? event.type.slice(0, 64) : 'unknown';
  const id = typeof event.id === 'string' || typeof event.id === 'number' ? String(event.id).slice(0, 64) : 'none';
  console.log(`vibed-webhook type=${type} id=${id}`);
  return res.status(200).json({ ok: true, type });
}
