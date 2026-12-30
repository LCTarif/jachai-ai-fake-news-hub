/**
 * Regression tests for the server-side SQA bugs fixed in December 2026
 * (BUG-01, 02, 24, 26, 27, 28). Fake Gemini only: no real API calls, no quota used.
 *
 * Run: node tests/sqa-fixes.test.mjs
 */
process.env.GEMINI_API_KEY = 'fake-key-for-sqa-tests';
Object.assign(process.env, { ANALYZER_PER_MINUTE: '5', ANALYZER_PER_DAY: '50', ANALYZER_CACHE_MS: '3600000' });
const { default: analyze } = await import('../netlify/functions/analyze-claim.mjs');
const { createHandler } = await import('../netlify/functions/rag-check.mjs');
const { createLimiter, sameSite, clientIp } = await import('../netlify/lib/guard.mjs');

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const STORE = {
  model: 'fake-embed', dims: 3, built_at: 'test',
  chunks: [{ id: 'KB-H01#1', doc_id: 'KB-H01', part: '1/1', title: 'Dengue (WHO)', publisher: 'WHO', type: 'Health fact sheet', group: 'Reference document', url: 'https://who.int/dengue', text: 'There is no specific medicine that cures dengue.', v: unit([1, 0, 0]) }],
};
const resp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const AI = { label: 'Fake', confidence: 90, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['WHO fact sheets'], category: 'Health & Education' };
let geminiCalls = 0;
globalThis.fetch = async () => { geminiCalls++; return resp({ candidates: [{ content: { parts: [{ text: JSON.stringify(AI) }] }, finishReason: 'STOP' }] }); };

const post = (path, body, headers = {}) => new Request(`https://jachai.example${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers.origin ? {} : { Origin: 'https://jachai.example' }), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const results = [];
async function check(id, what, fn) {
  let pass = false; let note = '';
  try { const r = await fn(); pass = r === true || r?.pass === true; note = r?.note || ''; } catch (e) { note = `threw ${e.message}`; }
  results.push({ id, what, pass, note });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${what}${note ? ` (${note})` : ''}`);
}
const code = async (res) => `${res.status} ${(await res.json()).code ?? 'ok'}`;

// BUG-26: Origin "null" / not a URL must not crash the RAG function
const rag = createHandler({ getStore: async () => STORE, fetchImpl: async () => resp({ embedding: { values: [0, 0, 1] } }), env: { GEMINI_API_KEY: 'k', RAG_CACHE_MS: '0' } });
await check('F26a', 'RAG: Origin null -> 403 ORIGIN', async () => { const c = await code(await rag(post('/api/rag-check', { claim: 'Lemon water cures dengue.' }, { origin: 'null' }))); return { pass: c === '403 ORIGIN', note: c }; });
await check('F26b', 'RAG: Origin "not a url" -> 403 ORIGIN', async () => { const c = await code(await rag(post('/api/rag-check', { claim: 'Lemon water cures dengue.' }, { origin: 'not a url' }))); return { pass: c === '403 ORIGIN', note: c }; });
await check('F26c', 'sameSite: own origin allowed, other site refused', () => sameSite(post('/x', {}, { origin: 'https://jachai.example' })) && !sameSite(post('/x', {}, { origin: 'https://evil.example' })));

// BUG-27: refused claims do not use up the limit
await check('F27', 'RAG: 10 refused claims, then a real one is still allowed', async () => {
  const h = createHandler({ getStore: async () => STORE, fetchImpl: async () => resp({ embedding: { values: [0, 0, 1] } }), env: { GEMINI_API_KEY: 'k', RAG_CACHE_MS: '0' } });
  const codes = [];
  for (let i = 0; i < 10; i++) codes.push((await h(post('/api/rag-check', { claim: '' }))).status);
  const last = await code(await h(post('/api/rag-check', { claim: 'The price of gold in Mars colonies doubled.' })));
  return { pass: codes.every((s) => s === 400) && last === '200 ok', note: `${codes.join(' ')} then ${last}` };
});

// BUG-28: the not-grounded label is not a verdict
await check('F28', 'RAG: nothing relevant -> label "Not in knowledge base", confidence null', async () => {
  const b = await (await rag(post('/api/rag-check', { claim: 'The price of gold in Mars colonies doubled.' }))).json();
  return { pass: b.grounded === false && b.result.label === 'Not in knowledge base' && b.result.confidence === null, note: `${b.result.label} ${b.result.confidence}` };
});

// BUG-02 / BUG-24 / BUG-01 on the analyzer
await check('F02', 'Analyzer: tag-only claim -> 400 EMPTY, no Gemini call', async () => { const n = geminiCalls; const c = await code(await analyze(post('/api/analyze-claim', { claim: '<claim></claim><claim>  </claim>' }))); return { pass: c === '400 EMPTY' && geminiCalls === n, note: c }; });
await check('F24', 'Analyzer: number claim -> 400 BAD_TYPE', async () => { const c = await code(await analyze(post('/api/analyze-claim', { claim: 123456789 }))); return { pass: c === '400 BAD_TYPE', note: c }; });
await check('F01a', 'Analyzer: text/plain -> 415', async () => { const r = await analyze(new Request('https://jachai.example/api/analyze-claim', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"claim":"Lemon water cures dengue."}' })); return { pass: r.status === 415, note: String(r.status) }; });
await check('F01b', 'Analyzer: other website -> 403', async () => { const c = await code(await analyze(post('/api/analyze-claim', { claim: 'Lemon water cures dengue.' }, { origin: 'https://evil.example' }))); return { pass: c === '403 ORIGIN', note: c }; });
await check('F01c', 'Analyzer: 6th different claim in a minute from one visitor -> 429', async () => {
  const codes = [];
  for (let i = 1; i <= 6; i++) codes.push((await analyze(post('/api/analyze-claim', { claim: `Test claim number ${i} about dengue.` }, { 'x-real-ip': '203.0.113.7' }))).status);
  return { pass: codes.slice(0, 5).every((s) => s === 200) && codes[5] === 429, note: codes.join(' ') };
});
await check('F01d', 'Analyzer: the same claim again is answered from the cache (no Gemini call, not limited)', async () => {
  const n = geminiCalls;
  const b = await (await analyze(post('/api/analyze-claim', { claim: 'Test claim number 1 about dengue.' }, { 'x-real-ip': '203.0.113.7' }))).json();
  return { pass: b.ok && b.cached === true && geminiCalls === n, note: `cached ${b.cached}` };
});
await check('F01e', 'Limiter: per-day and site-wide daily cap', () => {
  const l = createLimiter({ perMinute: 100, perDay: 3, dailyCap: 4 });
  const a = [l('a', 0), l('a', 1), l('a', 2), l('a', 3)].map((x) => x?.code || 'ok');
  const b = [l('b', 4), l('c', 5)].map((x) => x?.code || 'ok');
  return { pass: a.join() === 'ok,ok,ok,DAILY_LIMIT' && b.join() === 'ok,SITE_DAILY_CAP', note: `${a} | ${b}` };
});
// Week 12: the Vercel header is read only when running on Vercel (VERCEL is set), see tests/week12-fixes.test.mjs
await check('F01f', 'clientIp reads Vercel and Netlify headers', () => clientIp(post('/x', {}, { 'x-vercel-forwarded-for': '198.51.100.2' }), { VERCEL: '1' }) === '198.51.100.2' && clientIp(post('/x', {}, { 'x-nf-client-connection-ip': '198.51.100.3' }), {}) === '198.51.100.3');

console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
if (results.some((r) => !r.pass)) process.exit(1);
