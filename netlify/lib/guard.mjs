/**
 * Shared request guards for the two AI endpoints (SQA fixes BUG-01, BUG-26, BUG-27).
 *
 * - sameSite(): refuses requests sent by other websites. A missing Origin is allowed
 *   (curl, server-to-server); an Origin that is not a URL (for example "null") is refused
 *   instead of crashing the function.
 * - clientIp(): visitor IP on Netlify, Vercel or the local dev server.
 * - createLimiter(): per-visitor limit per minute and per day, plus a cap on real Gemini
 *   calls per day for the running instance. Serverless instances do not share memory,
 *   so this slows abuse a lot but cannot make the free quota fully abuse-proof.
 * - createCache(): repeated identical claims are answered from memory for an hour
 *   without a new Gemini call.
 */

/** JSON response with no caching. */
export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** True when the request comes from this site or has no Origin header at all. */
export function sameSite(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const own = new URL(req.url).host;
    const fwd = req.headers.get('x-forwarded-host') || req.headers.get('host') || own;
    const host = new URL(origin).host;
    return host === own || host === fwd;
  } catch {
    return false;
  }
}

/** Visitor IP: Netlify, then Vercel / proxies, then the dev server. */
export function clientIp(req) {
  const h = (n) => req.headers.get(n);
  return h('x-nf-client-connection-ip') || h('x-real-ip') || h('x-vercel-forwarded-for')?.split(',')[0].trim()
    || h('x-forwarded-for')?.split(',')[0].trim() || 'local';
}

/** Common checks for both endpoints. Returns a Response to send, or null when the request may continue. */
export function checkRequest(req) {
  if (req.method !== 'POST') return json(405, { ok: false, code: 'METHOD', error: 'Use POST with a JSON body { "claim": "..." }.' });
  if (!/application\/json/i.test(req.headers.get('content-type') || '')) return json(415, { ok: false, code: 'CONTENT_TYPE', error: 'Send the request as JSON (Content-Type: application/json).' });
  if (!sameSite(req)) return json(403, { ok: false, code: 'ORIGIN', error: 'Requests from other websites are not accepted.' });
  return null;
}

const DAY = 86400000;

/**
 * Limits for one endpoint. Only requests that pass the input checks are counted,
 * so a refused (empty or too short) claim never uses up a visitor's allowance.
 */
export function createLimiter({ perMinute = 6, perDay = 60, dailyCap = 200 } = {}) {
  const visitors = new Map();
  let day = { start: 0, calls: 0 };
  return function limit(ip, now = Date.now()) {
    if (now - day.start >= DAY) day = { start: now, calls: 0 };
    const v = visitors.get(ip) || { minute: [], dayStart: now, dayCount: 0 };
    v.minute = v.minute.filter((t) => now - t < 60000);
    if (now - v.dayStart >= DAY) { v.dayStart = now; v.dayCount = 0; }
    if (v.minute.length >= perMinute) return { code: 'SITE_LIMIT', error: `Please slow down: at most ${perMinute} checks a minute, to share the free AI quota fairly.` };
    if (v.dayCount >= perDay) return { code: 'DAILY_LIMIT', error: `You have used today's ${perDay} checks. Please come back tomorrow.` };
    if (day.calls >= dailyCap) return { code: 'SITE_DAILY_CAP', error: 'The site has used its free AI allowance for today. Please try again tomorrow.' };
    v.minute.push(now);
    v.dayCount++;
    day.calls++;
    visitors.set(ip, v);
    if (visitors.size > 5000) visitors.clear();
    return null;
  };
}

/** Small in-memory answer cache keyed by the normalised claim. */
export function createCache({ ttlMs = 3600000, max = 200 } = {}) {
  const map = new Map();
  const key = (claim) => claim.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
  return {
    get(claim, now = Date.now()) {
      const hit = map.get(key(claim));
      if (!hit) return null;
      if (now - hit.at >= ttlMs) { map.delete(key(claim)); return null; }
      return hit.body;
    },
    set(claim, body, now = Date.now()) {
      if (map.size >= max) map.delete(map.keys().next().value);
      map.set(key(claim), { at: now, body });
    },
  };
}
