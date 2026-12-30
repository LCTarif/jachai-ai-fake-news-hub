/**
 * Many users at the same time, on this computer only, with a simulated Gemini (see local-server.mjs).
 * Run: npm run load   (about one minute). Results: tests/results/load-test-results.json
 *
 * Every test starts a new server, so the counters begin at zero. Each user has an own IP address and an own claim.
 * What it can show: whether the code stays correct and answers in time when many requests overlap.
 * What it cannot show: the speed of Vercel, the speed and the real free quota of Gemini, or slow phones.
 */
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';

const LOCAL = '127.0.0.1';
const ASSETS = ['/', '/css/jachai.css', '/js/theme.js', '/js/data.js', '/js/store.js', '/js/charts.js', '/js/ml-engine.js', '/js/ml-store.js', '/js/ml-check.js', '/js/app.js', '/assets/fonts/ibm-plex-sans-latin.woff2'];
let port = 8950;
const at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];

async function withServer(env, run) {
  const PORT = String(++port), base = `http://${LOCAL}:${PORT}`;
  const child = fork(new URL('./local-server.mjs', import.meta.url), { env: { ...process.env, ...env, PORT } });
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(base)).ok) break; } catch (e) { if (i > 80) throw e; } await new Promise((r) => { setTimeout(r, 50); }); }
    const out = await run(base);
    const stats = await new Promise((r) => { child.once('message', r); child.send('stats'); });
    return { ...out, gemini_calls: stats.calls, gemini_refused: stats.refused, server_memory_mb: stats.memory_mb };
  } finally { child.kill(); }
}
const ip = (n) => `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
async function ask(base, path, user, claim) {
  const t = performance.now();
  try {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'x-forwarded-for': ip(user) }, body: JSON.stringify({ claim }), signal: AbortSignal.timeout(40000) });
    const d = await r.json();
    return { what: r.ok ? 'answered' : d.code, grounded: d.grounded === true, ms: performance.now() - t };
  } catch (e) { return { what: `no answer (${e.name})`, ms: performance.now() - t }; }
}
function sum(rows, users) {
  const result = {}; rows.forEach((r) => { result[r.what] = (result[r.what] || 0) + 1; });
  const ms = rows.filter((r) => r.what === 'answered').map((r) => r.ms).sort((a, b) => a - b);
  const grounded = rows.filter((r) => r.grounded).length;
  return { users, requests: rows.length, result, ...(grounded ? { answered_from_a_document: grounded } : {}), answered_s: ms.length ? { half_within: +(at(ms, 0.5) / 1000).toFixed(2), p95_within: +(at(ms, 0.95) / 1000).toFixed(2), slowest: +(at(ms, 1) / 1000).toFixed(2) } : null };
}
const crowd = (path, users) => async (base) => sum(await Promise.all(Array.from({ length: users }, (_, i) => ask(base, path, i + 1, `Load test claim number ${i + 1}: a new bridge will open next week.`))), users);

const AI = '/api/analyze-claim', RAG = '/api/rag-check';
const TESTS = [
  ['L1', '10 users press Analyse at the same moment', {}, crowd(AI, 10)],
  ['L2', '50 users press Analyse at the same moment', {}, crowd(AI, 50)],
  ['L3', '100 users press Analyse at the same moment', {}, crowd(AI, 100)],
  ['L4', '200 users press Analyse at the same moment', {}, crowd(AI, 200)],
  ['L5', '100 users use the RAG checker at the same moment', {}, crowd(RAG, 100)],
  ['L6', '400 users: more than the daily limit of 300 for one server copy', {}, crowd(AI, 400)],
  ['L7', 'One visitor sends 30 requests at the same moment', {}, async (b) => sum(await Promise.all(Array.from({ length: 30 }, (_, i) => ask(b, AI, 1, `One visitor, claim number ${i}: school is closed.`))), 1)],
  ['L8', '50 users, but the simulated Gemini accepts only 15 calls a minute', { FAKE_QUOTA_PER_MINUTE: '15' }, crowd(AI, 50)],
  ['L9', '50 users send the same claim at the same moment, then 50 more', {}, async (b) => { const c = 'NASA confirmed that the Padma Bridge can be seen from the Moon.', go = (from) => Promise.all(Array.from({ length: 50 }, (_, i) => ask(b, AI, from + i, c))); return sum([...(await go(1)), ...(await go(101))], 100); }],
  ['L10', '100 users open the site at the same moment (11 files each)', {}, async (b) => {
    const rows = await Promise.all(Array.from({ length: 100 }, async () => { const t = performance.now(), r = await Promise.all(ASSETS.map(async (a) => { try { const x = await fetch(b + a); await x.arrayBuffer(); return x.ok; } catch { return false; } })); return { what: r.every(Boolean) ? 'answered' : 'a file is missing', ms: performance.now() - t }; }));
    return sum(rows, 100);
  }],
];

const out = [];
for (const [id, what, env, run] of TESTS) {
  const r = { id, what, ...(await withServer(env, run)) }; out.push(r);
  console.log(`${id} ${what}\n   ${JSON.stringify(r.result)}  ${r.answered_s ? `half within ${r.answered_s.half_within} s, 95% within ${r.answered_s.p95_within} s, slowest ${r.answered_s.slowest} s` : ''}  Gemini calls ${r.gemini_calls}${r.gemini_refused ? ` (${r.gemini_refused} refused)` : ''}, ${r.server_memory_mb} MB`);
}
// What must be true, not only measured
const R = Object.fromEntries(out.map((r) => [r.id, r.result]));
const must = [
  ['10, 50, 100 and 200 users all get an answer', R.L1.answered === 10 && R.L2.answered === 50 && R.L3.answered === 100 && R.L4.answered === 200],
  ['100 RAG users all get an answer from a document (search and answer step)', R.L5.answered === 100 && out[4].answered_from_a_document === 100],
  ['The daily limit holds: 300 answers, 100 clear refusals', R.L6.answered === 300 && R.L6.SITE_DAILY_CAP === 100],
  ['One visitor gets 5 answers, 25 are refused', R.L7.answered === 5 && R.L7.SITE_LIMIT === 25],
  ['A full Gemini quota gives a clear message, never a hanging page', R.L8.answered === 15 && R.L8.RATE_LIMIT === 35],
  ['Every page file arrives for 100 users', R.L10.answered === 100],
];
must.forEach(([w, ok]) => console.log(`${ok ? 'PASS' : 'FAIL'} ${w}`));
writeFileSync(new URL('../results/load-test-results.json', import.meta.url), `${JSON.stringify({ note: 'Local computer, simulated Gemini. Not a measurement of Vercel or of the real Gemini quota.', computer: { node: process.version, processor: cpus()[0].model.trim(), threads: cpus().length, memory_gb: Math.round(totalmem() / 1073741824) }, tests: out, checks: must.map(([check, pass]) => ({ check, pass })) }, null, 2)}\n`);
process.exit(must.every((m) => m[1]) ? 0 : 1);
