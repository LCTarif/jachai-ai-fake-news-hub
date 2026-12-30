/**
 * Week 13 hardening: no request without an Origin (R-03), one shared limit, own fonts (R-14),
 * the name is forgotten on reset (R-09), "Not checked by a person" beside every AI label, and the safety check itself.
 * No API key and no network. Run: node tests/week13-hardening.test.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { sameSite, createLimiter, createSharedLimiter } from '../netlify/lib/guard.mjs';
import { createHandler } from '../netlify/functions/rag-check.mjs';
import { secretsIn, checkOutsideCode, checkPackages } from '../tools/safety-check.mjs';

process.env.GEMINI_API_KEY = 'test-only';
let calls = 0;
globalThis.fetch = async () => { calls++; throw new Error('no network in this test'); };
const { default: analyze } = await import('../netlify/functions/analyze-claim.mjs');
const rag = createHandler({ getStore: async () => { throw new Error('must not be reached'); } });

const SITE = 'https://jachai.example';
const post = (headers = {}, body = { claim: 'Lemon water cures dengue in three days.' }) => new Request(`${SITE}/api/x`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const results = [];
async function check(id, what, fn) {
  let pass = false, note = '';
  try { const r = await fn(); pass = r === true || r?.pass === true; note = r?.note || ''; } catch (e) { note = `threw ${e.message}`; }
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${what}${note ? ` (${note})` : ''}`);
}
const code = async (res) => `${res.status} ${(await res.json()).code ?? 'ok'}`;

// R-03
await check('H01', 'Analyzer: no Origin -> 403, Gemini not called', async () => { const c = await code(await analyze(post())); return { pass: c === '403 ORIGIN' && calls === 0, note: c }; });
await check('H02', 'RAG: no Origin -> 403, Gemini not called', async () => { const c = await code(await rag(post())); return { pass: c === '403 ORIGIN' && calls === 0, note: c }; });
await check('H03', 'The page of the site itself is accepted', () => sameSite(post({ Origin: SITE })) && sameSite(post({ Origin: SITE, 'Sec-Fetch-Site': 'same-origin' })));
await check('H04', 'Other port, subdomain, longer name, cross-site mark -> refused', () => ![{ Origin: `${SITE}:8443` }, { Origin: 'https://jachai.example.evil.example' }, { Origin: 'https://x.jachai.example' }, { Origin: SITE, 'Sec-Fetch-Site': 'cross-site' }].some((h) => sameSite(post(h))));

// One shared limit
const ENV = { UPSTASH_REDIS_REST_URL: 'https://counter.example', UPSTASH_REDIS_REST_TOKEN: 'not-a-real-token' };
function counter() {
  const data = new Map(), seen = [];
  const fetchImpl = async (url, init) => { seen.push(`${url} ${init.body}`); return new Response(JSON.stringify(JSON.parse(init.body).map(([cmd, key]) => { if (cmd !== 'INCR') return { result: 1 }; data.set(key, (data.get(key) || 0) + 1); return { result: data.get(key) }; }))); };
  return { fetchImpl, seen, data };
}
const T0 = Date.UTC(2026, 11, 31, 6, 0, 0);
await check('H05', 'Without the setting the shared limit is off and calls nothing', async () => { let n = 0; const s = createSharedLimiter({ name: 't', perMinute: 1, perDay: 1, dailyCap: 1, env: {}, fetchImpl: () => { n++; } }); return (await s('1.1.1.1')) === null && (await s('1.1.1.1')) === null && n === 0; });
await check('H06', 'Three server copies, one visitor: 6 checks a minute in all, not 18', async () => {
  const c = counter(), L = { perMinute: 6, perDay: 60, dailyCap: 300 };
  const copies = [1, 2, 3].map(() => ({ own: createLimiter(L), shared: createSharedLimiter({ name: 'rag', ...L, env: ENV, fetchImpl: c.fetchImpl }) }));
  let withShared = 0, before = 0;
  for (let i = 0; i < 18; i++) { const k = copies[i % 3], own = k.own('203.0.113.7', T0 + i); if (!own) { before++; if (!(await k.shared('203.0.113.7', T0 + i))) withShared++; } }
  return { pass: before === 18 && withShared === 6, note: `before ${before}, now ${withShared} passed` };
});
await check('H07', 'Daily limits of the visitor and of the site', async () => {
  const c = counter(), s = createSharedLimiter({ name: 't', perMinute: 99, perDay: 3, dailyCap: 5, env: ENV, fetchImpl: c.fetchImpl }), out = [];
  for (const ip of ['a', 'a', 'a', 'a', 'b', 'b', 'b']) out.push((await s(ip, T0))?.code || 'ok');
  return { pass: out.join() === 'ok,ok,ok,DAILY_LIMIT,ok,ok,SITE_DAILY_CAP', note: out.join() };
});
await check('H08', 'The visitor IP and the token never go into the stored keys', async () => { const c = counter(), s = createSharedLimiter({ name: 't', perMinute: 9, perDay: 9, dailyCap: 9, env: ENV, fetchImpl: c.fetchImpl }); await s('203.0.113.7', T0); return c.seen.length === 2 && !c.seen.join().includes('203.0.113.7') && !c.seen.join().includes(ENV.UPSTASH_REDIS_REST_TOKEN); });
await check('H09', 'Counter down, slow or wrong: the visitor continues, the limit of the instance still applies', async () => {
  const log = console.error; console.error = () => {};
  try {
    const bad = [async () => { throw new TypeError('fetch failed'); }, async () => new Response('{"error":"x"}', { status: 401 }), (u, o) => new Promise((_, no) => { o.signal.addEventListener('abort', () => no(o.signal.reason)); })];
    const keep = setTimeout(() => {}, 5000); // AbortSignal.timeout alone does not keep node running
    const out = await Promise.all(bad.map((fetchImpl) => createSharedLimiter({ name: 't', perMinute: 1, perDay: 1, dailyCap: 1, env: ENV, fetchImpl, timeoutMs: 40 })('a', T0)));
    clearTimeout(keep);
    const own = createLimiter({ perMinute: 1, perDay: 9, dailyCap: 9 }); own('a', T0);
    return out.every((x) => x === null) && own('a', T0 + 1)?.code === 'SITE_LIMIT';
  } finally { console.error = log; }
});

// R-14, R-09, label
await check('H10', 'No file from another website, same security header for both hosts', () => { const p = checkOutsideCode(); return { pass: !p.length, note: p.join('; ') }; });
await check('H11', 'Every font in the style sheet is in the repository, with its licence', () => {
  const files = [...readFileSync('site/css/jachai.css', 'utf8').matchAll(/url\(\.\.\/(assets\/fonts\/[\w-]+\.woff2)\)/g)].map((m) => m[1]);
  return { pass: files.length === 6 && files.every((f) => readFileSync(`site/${f}`).subarray(0, 4).toString() === 'wOF2') && ['hindsiliguri', 'ibmplexmono', 'ibmplexsans', 'plusjakartasans'].every((f) => existsSync(`site/assets/fonts/OFL-${f}.txt`)), note: `${files.length} fonts` };
});
const app = readFileSync('site/js/app.js', 'utf8'), ml = readFileSync('site/js/ml-check.js', 'utf8');
await check('H12', 'Reset forgets the saved name', () => /S\.reset\(\); forgetName\(\);/.test(app) && /removeItem\('jachai:name'\)/.test(app));
await check('H13', 'Every big AI label has "Not checked by a person" beside it', () => {
  const labels = app.split('\n').filter((l) => /class="ai-(?:label|tag)"/.test(l));
  return { pass: labels.length === 4 && labels.every((l) => l.includes('UNCHECKED')) && /tag\(r\.label, true\)\}\$\{checked\(r\)\}/.test(ml), note: `${labels.length} in app.js, 1 in ml-check.js` };
});

// The safety check itself. The sample keys are put together here, so this file does not contain one.
await check('H14', 'The secret check finds seven kinds of key and leaves normal text alone', () => {
  const x = 'aB3'.repeat(20), found = [`AI${'za'}${x.slice(0, 35)}`, `A${'Q.'}${x}`, `gh${'p_'}${x.slice(0, 36)}`, `sk${'-ant-'}${x}`, `vc${'p_'}${x.slice(0, 24)}`, `-----BEGIN ${'PRIVATE KEY'}-----`, `GEMINI_API_${'KEY='}${x}`];
  const fine = [`AI${'za'}wrong${x.slice(0, 30)}`, 'GEMINI_API_KEY=your_key_here_from_google_ai_studio', 'process.env.GEMINI_API_KEY', 'invalid-key-for-testing', 'sk-learn is a Python library'];
  return found.every((l) => secretsIn(l).length) && !fine.some((l) => secretsIn(l).length);
});
await check('H15', 'No npm package, or a clean audit', () => { const p = checkPackages(); return { pass: !p.length, note: p.join('; ') }; });

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
