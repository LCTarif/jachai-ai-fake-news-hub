/**
 * Week 11: re-test of the two live cases that failed in the first run, after the fixes.
 *   TC07  real Gemini 503 on the answer step  -> fix: one retry on a 5xx answer
 *   TC21  keyword fallback found nothing       -> fix: keyword threshold calibrated (0.35 -> 0.13)
 * Also repeats TC12/TC13 through the fallback to show that queries with nothing relevant are still stopped.
 * Run with the local server restarted on the new code: node tests/live-rag-retest.mjs
 */
import { writeFileSync } from 'node:fs';
import { createHandler } from '../netlify/functions/rag-check.mjs';

process.loadEnvFile(new URL('../.env', import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:8888';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
const cited = (d) => (d.retrieved || []).filter((r) => r.cited).map((r) => r.doc_id);

// TC07 again through the server (real Gemini)
{
  const t = Date.now();
  const res = await fetch(`${BASE}/api/rag-check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim: "Bangladesh's 2022 census counted about 165 million people." }) });
  const d = await res.json();
  const pass = res.status === 200 && d.grounded && d.result.label === 'Real' && cited(d).includes('KB-B05');
  rows.push({ id: 'TC07 (retest)', claim: d.claim, expected: 'Real, citing KB-B05', got: res.status === 200 ? `${d.result.label} ${d.result.confidence}/100, cited ${cited(d).join(', ')}` : `HTTP ${res.status} ${d.code}`, pass, generation_retried: d.generation_retried, api_calls: d.api_calls, ms: Date.now() - t, response: d });
}
await sleep(13000);

// Embedding API "down": embedding calls fail, the answer uses the real API
const outage = createHandler({ fetchImpl: (url, opts) => (url.includes('embedContent') ? Promise.reject(new TypeError('fetch failed')) : fetch(url, opts)) });
let ip = 20;
const viaFallback = async (id, claim, expectGrounded, expectDoc) => {
  const res = await outage(new Request('http://127.0.0.1/api/rag-check', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1', 'x-forwarded-for': `10.9.9.${ip++}` }, body: JSON.stringify({ claim }) }));
  const d = await res.json();
  const pass = res.status === 200 && d.mode === 'keyword-fallback' && (expectGrounded ? d.grounded && cited(d).includes(expectDoc) : d.grounded === false && d.api_calls === 1);
  rows.push({
    id, claim, expected: expectGrounded ? `Keyword fallback retrieves ${expectDoc} and answers` : 'Keyword fallback finds nothing relevant; no answer call (only the failed embedding attempt is counted)',
    got: `${res.status} ${d.mode} ${d.grounded ? `${d.result.label} ${d.result.confidence}/100, cited ${cited(d).join(', ')}` : `not grounded (best keyword score ${d.retrieved?.[0]?.score ?? 0})`}`,
    pass, api_calls: d.api_calls, top: d.retrieved?.slice(0, 3).map((r) => `${r.doc_id} ${r.score}`), response: d,
  });
};
await viaFallback('TC21 (retest)', 'Scientists have predicted that a major earthquake will hit Dhaka next Friday.', true, 'KB-S02');
await sleep(13000);
await viaFallback('TC21b', 'Lionel Messi will play in the 2030 World Cup final.', false);
await viaFallback('TC21c', 'What is the best recipe for chicken biryani?', false);

for (const r of rows) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.id}: ${r.got}${r.generation_retried ? ' (answer step retried once)' : ''}`);
writeFileSync(new URL('./results/live-rag-retest.json', import.meta.url), JSON.stringify({ run_at: new Date().toISOString(), rows }, null, 2));
