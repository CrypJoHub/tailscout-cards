# TailScout Cards

Gains made for spending. Scout Solana tokens with a real score, sweep the tail of every win, spend it by card.

**Live:** https://tailscout-cards.vercel.app
**Telegram bot:** https://t.me/tailscout_scout_bot
**Scout website:** https://tailscout-tau.vercel.app/

Built solo for the Vibed hackathon (December 2026).

## What it does

TailScout Cards turns Solana trading gains into card spending instead of letting them round-trip into the next trade:

- **Scout** — live Solana tokens scored 0 to 100 by TailScout, with real coin images, prices, liquidity, score and volume, plus a trending orbit. The feed and ticker refresh every 60 seconds.
- **Control-room dashboard** — token detail drawer, watchlist pinning, and links from every token to its full scout page.
- **Sweep** — a calculator for sweeping a chosen share of every win into a spending balance.
- **Card theatre** — virtual card preview with flip and freeze interactions.
- **Waitlist** — a real card waitlist collecting email and Telegram handle, with validation, duplicate handling, and a real position and reference on confirmation.

## Honest status

- **The card is not issued yet.** Card issuing runs through Vibed white-labels (Cards API / Telegram card bot). The server-side Vibed Cards API integration is built (`api/vibed-status.js`, `api/vibed-card.js`, `api/vibed-webhook.js`, tests in `tests/`): sandbox test keys work immediately, live issuance stays locked unless `VIBED_ALLOW_LIVE=1`. Until a key is configured the site honestly shows "Awaiting Vibed key", and no card number, balance, spending or rewards figure is shown.
- Nothing on the site is mocked: scouting data is live TailScout data, and the waitlist stores real entries.
- Scouting scores are a screening aid, not financial advice. Card terms, fees and rewards terms publish with issuance and partner approval.

## Architecture

Static single-page site plus small serverless proxies, deployed on Vercel. No build step and no dependencies.

```
index.html      The whole front end: landing, dashboard, sweep, card, waitlist, FAQ
vercel.json     SPA rewrite (everything except /api/ and /assets/ serves index.html)
api/feed.js     Same-origin proxy for the TailScout scored-token feed, fills coin images
api/ticker.js   Same-origin proxy for the TailScout trending ticker, fills coin images
api/image.js    Coin image proxy
api/_images.js  Shared image lookup (GeckoTerminal token metadata)
assets/         Logo, hero/scout/sweep/spend imagery, favicon, Open Graph image
```

Data flow:

- `api/feed.js` and `api/ticker.js` proxy `https://tailscout-tau.vercel.app/api/feed` and `/api/ticker` (the TailScout backend) so the browser calls same-origin endpoints. Responses are `no-store`; the page re-fetches every 60 seconds.
- Coin images are resolved server-side via the public GeckoTerminal API.
- **Waitlist backend note:** the waitlist form posts to `https://tailscout-bot.vercel.app/api/waitlist`, which lives in the separate TailScout bot backend (private storage, rate limiting, duplicate handling, confirmation email). That backend is not part of this repo; this repo only contains the form that calls it. Entries are used only for card access updates.

## Environment variables

This repo currently needs **no environment variables** to run: the proxies call public endpoints and hold no credentials.

Vibed integration (names only, values never committed):

| Variable | Purpose |
| --- | --- |
| `VIBED_API_KEY` | Vibed Cards API authentication (server-side only) |
| `VIBED_API_BASE_URL` | Vibed Cards API base URL (sandbox vs production) |
| `VIBED_WEBHOOK_SECRET` | Verifying Vibed webhook callbacks, if used |

Set these in the Vercel project settings, never in source. `.env*` files are git-ignored.

## Run locally

Any static server works for the front end; the `/api` proxies need Vercel's dev runtime:

```bash
npx vercel dev
```

Then open the printed local URL. Without `vercel dev`, the page loads but live feed/ticker calls fail.

## Licence

MIT — see [LICENSE](LICENSE).
