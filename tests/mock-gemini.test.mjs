/**
 * Week 10: server-side error tests with a fake Gemini (no real API calls, no quota used).
 * The real handler is imported; globalThis.fetch is replaced so each case can
 * make "Gemini" answer with a 429, a 500, an endless wait, a blocked prompt, etc.
 * Also checks the input-validation rules and the output checker (validateResult).
 *
 * Run: npm test   (or: node tests/mock-gemini.test.mjs)
 */

process.env.GEMINI_API_KEY = 'fake-key-for-mock-tests';
// These cases test Gemini errors, not the visitor limits or the cache (tests/sqa-fixes.test.mjs does that).
Object.assign(process.env, { ANALYZER_PER_MINUTE: '1000', ANALYZER_PER_DAY: '1000', ANALYZER_CACHE_MS: '0' });
const { default: handler, validateResult } = await import('../netlify/functions/analyze-claim.mjs');

const CLAIM = 'NASA confirmed that the Padma Bridge can be seen with the naked eye from the Moon.';
const ok = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
const err = (status, message) => new Response(JSON.stringify({ error: { code: status, message } }), { status, headers: { 'Content-Type': 'application/json' } });
const answer = (text, finishReason = 'STOP') => ok({ candidates: [{ content: { parts: [{ text }] }, finishReason }], modelVersion: 'mock' });
const post = (body, method = 'POST') => new Request('http://local/api/analyze-claim', { method, headers: { 'Content-Type': 'application/json', Origin: 'http://local' }, body: method === 'GET' ? undefined : body });

const cases = [
  // [id, what, request, fake Gemini, expected status, expected code]
  ['M01', 'GET instead of POST', post(null, 'GET'), null, 405, 'METHOD'],
  ['M02', 'Body is not JSON', post('claim=hello'), null, 400, 'BAD_JSON'],
  ['M03', 'Empty claim', post(JSON.stringify({ claim: '   ' })), null, 400, 'EMPTY'],
  ['M04', 'Claim under 8 characters', post(JSON.stringify({ claim: 'Fake?' })), null, 400, 'TOO_SHORT'],
  ['M05', 'Claim over 1500 characters (API call, not the page)', post(JSON.stringify({ claim: 'x'.repeat(1501) })), null, 413, 'TOO_LONG'],
  ['M06', 'Gemini says 429 (free limit reached)', post(JSON.stringify({ claim: CLAIM })), () => err(429, 'Resource has been exhausted (e.g. check quota).'), 429, 'RATE_LIMIT'],
  ['M07', 'Gemini says 400 API key not valid', post(JSON.stringify({ claim: CLAIM })), () => err(400, 'API key not valid. Please pass a valid API key.'), 502, 'KEY_INVALID'],
  ['M08', 'Gemini says 403 permission denied', post(JSON.stringify({ claim: CLAIM })), () => err(403, 'Permission denied.'), 502, 'KEY_REJECTED'],
  ['M09', 'Gemini says 500 internal error', post(JSON.stringify({ claim: CLAIM })), () => err(500, 'Internal error.'), 503, 'AI_UNAVAILABLE'],
  ['M10', 'Gemini says 503 overloaded', post(JSON.stringify({ claim: CLAIM })), () => err(503, 'The model is overloaded.'), 503, 'AI_UNAVAILABLE'],
  ['M11', 'Gemini never answers (timeout after 20 s)', post(JSON.stringify({ claim: CLAIM })), (url, opts) => new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))), 504, 'TIMEOUT'],
  ['M12', 'Network error (DNS / no internet)', post(JSON.stringify({ claim: CLAIM })), () => Promise.reject(new TypeError('fetch failed')), 503, 'NETWORK'],
  ['M13', 'Prompt blocked by safety filter', post(JSON.stringify({ claim: CLAIM })), () => ok({ promptFeedback: { blockReason: 'SAFETY' } }), 422, 'BLOCKED'],
  ['M14', 'Empty answer (no text)', post(JSON.stringify({ claim: CLAIM })), () => ok({ candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] }), 502, 'EMPTY_AI'],
  ['M15', 'Answer is not JSON', post(JSON.stringify({ claim: CLAIM })), () => answer('Sure! This claim is fake because...'), 502, 'BAD_AI_JSON'],
  ['M16', 'Answer has a bad label, 0-1 confidence and a URL', post(JSON.stringify({ claim: CLAIM })),
    () => answer(JSON.stringify({ label: 'Probably fake', confidence: 0.93, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['https://nasa.gov/padma', 'NASA press releases'], category: 'Science & Technology' })), 200, null],
  // Week 10 fix: one retry on 5xx / network error (added after T12 got a 503)
  ['M17', 'Gemini 503 once, then OK (retry works)', post(JSON.stringify({ claim: CLAIM })), (() => { let n = 0; return () => (++n === 1 ? err(503, 'The model is overloaded.') : answer(JSON.stringify({ label: 'Fake', confidence: 97, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['NASA press releases'], category: 'Science & Technology' }))); })(), 200, null, 2],
  ['M18', 'Gemini 503 twice (retry also fails)', post(JSON.stringify({ claim: CLAIM })), () => err(503, 'The model is overloaded.'), 503, 'AI_UNAVAILABLE', 2],
  ['M19', 'Network error once, then OK', post(JSON.stringify({ claim: CLAIM })), (() => { let n = 0; return () => (++n === 1 ? Promise.reject(new TypeError('fetch failed')) : answer(JSON.stringify({ label: 'Fake', confidence: 97, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['NASA press releases'], category: 'Science & Technology' }))); })(), 200, null, 2],
  ['M20', 'Gemini 429 is NOT retried (one call only)', post(JSON.stringify({ claim: CLAIM })), () => err(429, 'Resource has been exhausted.'), 429, 'RATE_LIMIT', 1],
  ['M21', 'Gemini 400 bad key is NOT retried', post(JSON.stringify({ claim: CLAIM })), () => err(400, 'API key not valid.'), 502, 'KEY_INVALID', 1],
];

const results = [];
for (const [id, what, req, fake, wantStatus, wantCode, wantCalls] of cases) {
  let called = 0;
  globalThis.fetch = async (url, opts) => { called++; if (!fake) throw new Error('should not call Gemini'); return fake(url, opts); };
  const t0 = Date.now();
  const res = await handler(req);
  const body = await res.json();
  const pass = res.status === wantStatus && (wantCode === null ? body.ok === true : body.code === wantCode) && (wantCalls === undefined || called === wantCalls);
  const keyLeaked = JSON.stringify(body).includes('fake-key-for-mock-tests');
  const row = { id, what, expected: `${wantStatus} ${wantCode ?? 'ok'}`, got: `${res.status} ${body.code ?? (body.ok ? 'ok' : '?')}`, gemini_calls: called, attempts_reported: body.attempts ?? null, ms: Date.now() - t0, key_in_response: keyLeaked, pass: pass && !keyLeaked, message: body.error ?? null };
  if (id === 'M16') Object.assign(row, { label_after_check: body.result.label, confidence_after_check: body.result.confidence, evidence_after_check: body.result.evidence_to_check, validation_problems: body.validation_problems });
  results.push(row);
  console.log(`${row.pass ? 'PASS' : 'FAIL'} ${id} ${what} -> ${row.got}, Gemini calls ${called} (${row.ms} ms)${row.message ? `: ${row.message}` : ''}`);
  if (id === 'M16') console.log('      after check:', row.label_after_check, row.confidence_after_check, JSON.stringify(row.evidence_after_check), '| problems:', JSON.stringify(row.validation_problems));
}
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
if (results.some((r) => !r.pass)) process.exit(1);
