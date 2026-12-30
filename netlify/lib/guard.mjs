/**
 * Shared request guards for the two AI endpoints (SQA fixes BUG-01, BUG-26, BUG-27).
 *
 * - sameSite(): refuses requests sent by other websites and requests without an Origin
 *   (Week 12 risk R-03). Every browser sends Origin with a POST, so visitors are not affected.
 *   A script can still write a false Origin by hand, so the limits below stay necessary.
 * - clientIp(): visitor IP on Netlify, Vercel or the local dev server.
 * - createLimiter(): per-visitor limit per minute and per day, plus a cap on real Gemini
 *   calls per day for the running instance. Serverless instances do not share memory,
 *   so this slows abuse a lot but cannot make the free quota fully abuse-proof.
 * - createSharedLimiter(): the same limits in one shared counter for all instances. It is
 *   off until a Redis REST address and token are set in the server environment.
 * - createCache(): repeated identical claims are answered from memory for an hour
 *   without a new Gemini call.
 */

import { createHmac } from 'node:crypto';

/** JSON response with no caching. */
export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** True only when the request comes from a page of this site. A missing Origin is refused (Week 12 R-03). */
export function sameSite(req) {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  try {
    const own = new URL(req.url).host;
    const fwd = req.headers.get('x-forwarded-host') || req.headers.get('host') || own;
    const host = new URL(origin).host;
    return host === own || host === fwd;
  } catch {
    return false;
  }
}

/**
 * Visitor IP, taken only from the header that the current platform sets itself (Week 12 risk R-02).
 * Before, the Netlify header was read first on every platform, so on Vercel a visitor could send a
 * made-up x-nf-client-connection-ip and get a fresh limit. Vercel overwrites x-forwarded-for and its
 * own x-vercel-forwarded-for / x-real-ip; Netlify sets x-nf-client-connection-ip.
 */
export function clientIp(req, env = process.env) {
  const h = (n) => req.headers.get(n);
  const first = (v) => v?.split(',')[0].trim();
  if (env.VERCEL) return first(h('x-vercel-forwarded-for')) || h('x-real-ip') || first(h('x-forwarded-for')) || 'unknown';
  if (h('x-nf-client-connection-ip')) return h('x-nf-client-connection-ip');
  return first(h('x-forwarded-for')) || 'local';
}

/** Invisible characters that make a claim look longer than it is (Week 12 risk R-08, SQA N2). */
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
/** Removes invisible characters; the caller then checks hasText(). */
export const stripInvisible = (s) => String(s).replace(INVISIBLE, '');
/** True when the text has at least one letter or digit (in any script, Bangla included). */
export const hasText = (s) => /[\p{L}\p{N}]/u.test(s);

/**
 * Hides obvious personal data before a claim is sent to Gemini (Week 12 risk R-07).
 * The free Gemini tier may use and human-review what is sent, so phone numbers, email
 * addresses and long ID numbers are replaced. Returns the new text and what was hidden.
 */
export function maskPersonal(text) {
  const found = [];
  const swap = (re, label) => { text = text.replace(re, () => { found.push(label); return `[${label}]`; }); };
  swap(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'email');
  swap(/(?<![\d])(\+?88[\s-]?)?0?1[3-9]\d{2}[\s-]?\d{6}(?![\d])/g, 'phone');
  swap(/(?<![\d])(\d[\s-]?){9}\d((?:[\s-]?\d){3}((?:[\s-]?\d){4})?)?(?![\d])/g, 'id number');
  return { text, masked: found };
}

/** Common checks for both endpoints. Returns a Response to send, or null when the request may continue. */
export function checkRequest(req) {
  if (req.method !== 'POST') return json(405, { ok: false, code: 'METHOD', error: 'Use POST with a JSON body { "claim": "..." }.' });
  if (!/application\/json/i.test(req.headers.get('content-type') || '')) return json(415, { ok: false, code: 'CONTENT_TYPE', error: 'Send the request as JSON (Content-Type: application/json).' });
  if (!sameSite(req)) return json(403, { ok: false, code: 'ORIGIN', error: 'This service only answers the Jachai website itself.' });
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

/**
 * One counter for all running instances, kept in a Redis database with a REST address
 * (for example the free Upstash plan). Returns null when the request may continue.
 * - Without the two settings it does nothing, and only createLimiter() protects the endpoint.
 * - If the counter does not answer, the request continues: createLimiter() still applies.
 * - The visitor's IP is never sent. Only a keyed hash of it is stored, for at most two days.
 */
export function createSharedLimiter({ name, perMinute, perDay, dailyCap, env = process.env, fetchImpl = (...a) => fetch(...a), timeoutMs = 1500 }) {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '').replace(/\/$/, '');
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return async () => null;
  const count = async (keys) => {
    const res = await fetchImpl(`${url}/pipeline`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(keys.flatMap(([key, seconds]) => [['INCR', key], ['EXPIRE', key, seconds]])),
    });
    const rows = await res.json();
    const numbers = keys.map((_, i) => rows?.[i * 2]?.result);
    if (!res.ok || !numbers.every(Number.isInteger)) throw new Error(`HTTP ${res.status}`);
    return numbers;
  };
  return async function shared(ip, now = Date.now()) {
    const who = createHmac('sha256', token).update(String(ip)).digest('hex').slice(0, 24);
    const day = Math.floor(now / DAY);
    try {
      const [minute, today] = await count([[`jachai:${name}:m:${who}:${Math.floor(now / 60000)}`, 120], [`jachai:${name}:d:${who}:${day}`, 172800]]);
      if (minute > perMinute) return { code: 'SITE_LIMIT', error: `Please slow down: at most ${perMinute} checks a minute, to share the free AI quota fairly.` };
      if (today > perDay) return { code: 'DAILY_LIMIT', error: `You have used today's ${perDay} checks. Please come back tomorrow.` };
      // Counted only for requests that passed, so a blocked visitor cannot use up the allowance of the site.
      const [all] = await count([[`jachai:${name}:all:${day}`, 172800]]);
      if (all > dailyCap) return { code: 'SITE_DAILY_CAP', error: 'The site has used its free AI allowance for today. Please try again tomorrow.' };
    } catch (err) {
      console.error(`[shared-limit] not available (${err.name}); the limit of this instance still applies`);
    }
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
