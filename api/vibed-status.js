// GET /api/vibed-status — honest Vibed configuration state for the UI.
// Never returns the API key or the partner balance. Pricing is the public
// GET /api/v1/pricing (no key needed per Vibed docs), cached briefly.
import { vibedMode, liveEnabled, vibedFetch } from './_vibed.js';

let pricingCache = { at: 0, value: null };

async function getPricing() {
  if (pricingCache.value && Date.now() - pricingCache.at < 60_000) return pricingCache.value;
  const { ok, data } = await vibedFetch('/pricing', { auth: false });
  if (!ok || !data || typeof data !== 'object') throw new Error('pricing unavailable');
  // Whitelist numeric pricing fields; pass the online_card block through
  // with the same treatment.
  const pick = (o) => {
    const out = {};
    if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'number' || v === null) out[k] = v;
      }
    }
    return out;
  };
  const value = { ...pick(data), ...(data.online_card ? { online_card: pick(data.online_card) } : {}) };
  pricingCache = { at: Date.now(), value };
  return value;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET.' } });
  const mode = vibedMode();
  let pricing = null;
  try { pricing = await getPricing(); } catch { pricing = null; }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    ok: true,
    configured: mode === 'sandbox' || mode === 'live',
    mode, // sandbox | live | not_configured | unknown
    liveEnabled: mode === 'live' && liveEnabled(),
    // Plain-language line the card section can show verbatim.
    label: mode === 'sandbox'
      ? 'Sandbox ready, test cards only'
      : mode === 'live'
        ? (liveEnabled() ? 'Card issuing live' : 'Live key set, issuing locked')
        : 'Awaiting Vibed key',
    pricing,
  });
}
