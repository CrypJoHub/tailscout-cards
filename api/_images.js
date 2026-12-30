// Real token images: upstream TailScout feed/ticker imageUrl can be null
// when its parallel GeckoTerminal enrichment chunks get rate-limited
// (429) and fail soft. Fill missing images here, server-side, with
// sequential tokens/multi chunks, 429 backoff, and a per-instance cache
// so repeat calls cost nothing.
const cache = new Map(); // tokenAddress -> imageUrl | null
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function multiChunk(addresses) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/${addresses.join(",")}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (r.ok) return (await r.json()).data ?? [];
    if (r.status !== 429 || attempt === 3) return null;
    await sleep(800 * (attempt + 1) ** 2);
  }
  return null;
}

export async function fillImages(tokens) {
  if (!Array.isArray(tokens)) return tokens;
  const missing = [...new Set(tokens.filter((t) => t && !t.imageUrl && t.tokenAddress && !cache.has(t.tokenAddress)).map((t) => t.tokenAddress))];
  // Sequential chunks: parallel chunks are what triggered the 429s.
  for (let i = 0; i < missing.length; i += 30) {
    const chunk = missing.slice(i, i + 30);
    const data = await multiChunk(chunk).catch(() => null);
    if (!data) continue; // leave uncached, retry next request
    const seen = new Set();
    for (const d of data) {
      const a = d.attributes ?? {};
      if (a.address) { cache.set(a.address, a.image_url ?? null); seen.add(a.address); }
    }
    for (const addr of chunk) if (!seen.has(addr)) cache.set(addr, null);
  }
  for (const t of tokens) {
    if (t && !t.imageUrl && t.tokenAddress && cache.get(t.tokenAddress)) t.imageUrl = cache.get(t.tokenAddress);
  }
  return tokens;
}
