/**
 * Week 11: RAG tests with a small fake knowledge base and a fake Gemini (no real API calls, no quota used).
 * Covers input rules, retrieval, the "nothing relevant" path, the keyword fallback,
 * source verification of citations, and API error handling.
 *
 * Run: node tests/rag.test.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { createHandler } from '../netlify/functions/rag-check.mjs';
import { cleanText, chunkText } from '../knowledge_base/build-knowledge-base.mjs';
import { keywordSearch, selectContext, checkRagAnswer, cleanClaim, greyZoneContext } from '../netlify/rag/rag-core.mjs';

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
// Three-dimensional "embeddings": axis 0 = dengue, axis 1 = Padma Bridge, axis 2 = earthquakes
const STORE = {
  model: 'fake-embed', dims: 3, built_at: 'test',
  chunks: [
    { id: 'KB-H01#1', doc_id: 'KB-H01', part: '1/1', title: 'Dengue (WHO)', publisher: 'WHO', type: 'Health fact sheet', group: 'Reference document', url: 'https://who.int/dengue', text: 'There is no specific medicine that cures dengue. Lemon water does not cure dengue.', v: unit([1, 0.05, 0]) },
    { id: 'KB-B01#1', doc_id: 'KB-B01', part: '1/1', title: 'Padma Bridge', publisher: 'Wikipedia', type: 'Reference article', group: 'Reference document', url: 'https://w/padma', text: 'The Padma Bridge opened on 25 June 2022 and is 6.15 kilometres long.', v: unit([0.05, 1, 0]) },
    { id: 'KB-S02#1', doc_id: 'KB-S02', part: '1/1', title: 'Earthquake prediction (USGS)', publisher: 'USGS', type: 'Science FAQ', group: 'Reference document', url: 'https://usgs/eq', text: 'No scientist has ever predicted a major earthquake.', v: unit([0, 0.05, 1]) },
  ],
};
const QUERY_VEC = { dengue: [1, 0.02, 0.01], padma: [0.03, 1, 0.02], unrelated: [0.4, 0.4, 0.4] };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const embedWith = (vec) => json({ embedding: { values: vec } });
const genWith = (obj) => json({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 90, totalTokenCount: 490 } });
const GOOD = { label: 'Fake', confidence: 92, answer: 'No medicine cures dengue, so lemon water cannot [S1].', reasons: ['WHO says there is no specific cure [S1]'], sources_used: ['S1'], missing_information: '' };

let ipCounter = 0;
const req = (body, { ct = 'application/json', origin = 'http://jachai.local', method = 'POST' } = {}) => new Request('http://jachai.local/api/rag-check', {
  method, headers: { ...(ct ? { 'Content-Type': ct } : {}), ...(origin ? { Origin: origin } : {}), 'x-forwarded-for': `10.0.0.${++ipCounter}` },
  body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
});

/** Answers in turn: first call gets the first function, and so on (the last one repeats). */
const sequence = (fns) => { let i = 0; return (...a) => fns[Math.min(i++, fns.length - 1)](...a); };
/** A fake fetch: the first call is the embedding, the second is generation. */
const fake = (embed, gen) => { const calls = []; const f = async (url, opts) => { calls.push(url.includes('embedContent') ? 'embed' : 'generate'); return url.includes('embedContent') ? embed(url, opts) : gen(url, opts); }; f.calls = calls; return f; };

const cases = [
  ['R01', 'GET instead of POST', req(null, { method: 'GET' }), null, 405, 'METHOD'],
  ['R02', 'Form or text body instead of JSON (cross-site style request)', req('{"claim":"Lemon water cures dengue"}', { ct: 'text/plain' }), null, 415, 'CONTENT_TYPE'],
  ['R03', 'Request from another website (Origin header)', req({ claim: 'Lemon water cures dengue in three days.' }, { origin: 'https://evil.example' }), null, 403, 'ORIGIN'],
  ['R04', 'Claim made only of tags is empty after cleaning', req({ claim: '<claim></claim><claim></claim>' }), null, 400, 'EMPTY'],
  ['R05', 'Claim is a number, not text', req({ claim: 12345678 }), null, 400, 'BAD_TYPE'],
  ['R06', 'Claim over 1000 characters', req({ claim: 'x'.repeat(1001) }), null, 413, 'TOO_LONG'],
  ['R07', 'Relevant claim: retrieves the dengue chunk and answers with a valid citation', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), () => genWith(GOOD)), 200, 'grounded', ['embed', 'generate']],
  ['R08', 'Unrelated claim: nothing relevant, no generation call', req({ claim: 'The price of gold in Mars colonies doubled.' }), fake(() => embedWith(QUERY_VEC.unrelated), () => genWith(GOOD)), 200, 'not-grounded', ['embed']],
  ['R09', 'Embedding API out of quota (429): keyword fallback still finds the Padma chunk', req({ claim: 'Padma Bridge opened in June 2022 and is 6.15 kilometres long.' }), fake(() => json({ error: { message: 'quota' } }, 429), () => genWith({ ...GOOD, label: 'Real', answer: 'It opened on 25 June 2022 [S1].', reasons: ['Opened 25 June 2022 [S1]'] })), 200, 'fallback', ['embed', 'generate']],
  ['R10', 'Model cites a source that was not retrieved ([S9]): citation removed, verdict downgraded', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), () => genWith({ label: 'Fake', confidence: 95, answer: 'False [S9].', reasons: ['Made up [S9]'], sources_used: ['S9'], missing_information: '' })), 200, 'downgraded', ['embed', 'generate']],
  ['R11', 'Generation step hits the free limit (429): error says which step', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), () => json({ error: { message: 'quota' } }, 429)), 429, 'RATE_LIMIT', ['embed', 'generate']],
  ['R12', 'Invalid API key on embedding: clear error, no generation', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400), () => genWith(GOOD)), 502, 'KEY_INVALID', ['embed']],
  ['R13', 'Model answer is not JSON', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), () => genWith('Sure, here is my answer')), 502, 'BAD_AI_JSON', ['embed', 'generate']],
  // Added after the real 503 in live test TC07: one retry on a busy (5xx) answer step
  ['R14', 'Answer step busy once (503), then OK: one retry, grounded answer', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), sequence([() => json({ error: { message: 'The model is overloaded.' } }, 503), () => genWith(GOOD)])), 200, 'grounded', ['embed', 'generate', 'generate']],
  ['R15', 'Answer step busy twice (503): stops after one retry with a clear error', req({ claim: 'Lemon water cures dengue in three days.' }), fake(() => embedWith(QUERY_VEC.dengue), () => json({ error: { message: 'The model is overloaded.' } }, 503)), 503, 'AI_UNAVAILABLE', ['embed', 'generate', 'generate']],
];

const results = [];
for (const [id, what, request, f, wantStatus, want, wantCalls] of cases) {
  const handler = createHandler({ getStore: async () => STORE, fetchImpl: f || (async () => { throw new Error('should not call Gemini'); }), env: { GEMINI_API_KEY: 'fake-key-for-rag-tests' } });
  const res = await handler(request);
  const body = await res.json();
  let pass = res.status === wantStatus;
  if (want === 'grounded') pass &&= body.grounded && body.result.label === 'Fake' && body.result.sources_used.join() === 'S1' && body.retrieved[0].doc_id === 'KB-H01' && body.retrieved[0].cited === true;
  else if (want === 'not-grounded') pass &&= body.grounded === false && body.retrieved.every((r) => !r.used_as_context);
  else if (want === 'fallback') pass &&= body.mode === 'keyword-fallback' && body.retrieved[0].doc_id === 'KB-B01' && body.result.sources_used.join() === 'S1';
  else if (want === 'downgraded') pass &&= body.result.label === 'Suspicious' && body.result.sources_used.length === 0 && body.validation_problems.length >= 2 && !body.result.answer.includes('[S9]');
  else pass &&= body.code === want;
  if (wantCalls) pass &&= f.calls.join() === wantCalls.join();
  const leaked = JSON.stringify(body).includes('fake-key-for-rag-tests');
  pass &&= !leaked;
  const row = { id, what, expected: `${wantStatus} ${want}`, got: `${res.status} ${body.code || (body.grounded ? 'grounded' : body.grounded === false ? 'not-grounded' : '')}${body.mode === 'keyword-fallback' ? ' (keyword fallback)' : ''}`, api_calls: f ? f.calls.join('+') || 'none' : 'none', top_match: body.retrieved?.[0] ? `${body.retrieved[0].doc_id} ${body.retrieved[0].score}` : '-', label: body.result?.label || '-', problems: body.validation_problems || [], key_in_response: leaked, pass };
  results.push(row);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${what} -> ${row.got}; calls: ${row.api_calls}; top: ${row.top_match}${row.problems.length ? `; problems: ${row.problems.join(' | ')}` : ''}`);
}

// Pure-function checks (no handler)
const units = [
  ['U01', 'cleanText removes invisible characters, links and extra spaces', cleanText('Dengue​  is a  virus. See https://who.int/x \n\n\n Second  para') === 'Dengue is a virus. See\n\nSecond para'],
  ['U02', 'chunkText keeps short paragraphs together and splits long ones', (() => { const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`).join(' '); const c = chunkText(`Short one.\n\nShort two.\n\n${long}`); return c.length >= 3 && c[0].includes('Short two'); })()],
  ['U03', 'keywordSearch ranks the matching chunk first', keywordSearch(STORE, 'Can scientists predict an earthquake in Dhaka?')[0]?.chunk.doc_id === 'KB-S02'],
  ['U04', 'selectContext drops matches far below the best one', selectContext([{ score: 0.8 }, { score: 0.75 }, { score: 0.6 }], { minScore: 0.5, maxGap: 0.1 }).length === 2],
  ['U05', 'checkRagAnswer keeps valid citations and removes unknown ones', (() => { const { result, problems } = checkRagAnswer({ label: 'Real', confidence: 0.9, answer: 'Yes [S1][S7].', reasons: ['a [S2]'], sources_used: ['S1', 'S2'], missing_information: '' }, 2); return result.sources_used.join() === 'S1,S2' && result.confidence === 90 && problems.length === 1; })()],
  ['U06', 'cleanClaim strips claim/source tags before validation', cleanClaim(' <source id="S1">x</source> ') === 'x'],
  // Added after the unseen-claims live test (Apollo 11 scored 0.613): the grey zone
  ['U07', 'Grey zone: vector score 0.62 is used when keyword search finds the same document first', greyZoneContext([{ score: 0.62, chunk: STORE.chunks[2] }, { score: 0.4, chunk: STORE.chunks[0] }], STORE, 'Scientists predicted a major earthquake').length === 1],
  ['U08', 'Grey zone: 0.62 is NOT used when keyword search points to another document', greyZoneContext([{ score: 0.62, chunk: STORE.chunks[1] }], STORE, 'Scientists predicted a major earthquake').length === 0],
  ['U09', 'Grey zone: a score below 0.58 is never used, even if keywords agree', greyZoneContext([{ score: 0.55, chunk: STORE.chunks[2] }], STORE, 'Scientists predicted a major earthquake').length === 0],
];
for (const [id, what, ok] of units) { results.push({ id, what, pass: ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${what}`); }

mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL('./results/rag-mock-results.json', import.meta.url), JSON.stringify(results, null, 2));
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
if (results.some((r) => !r.pass)) process.exit(1);
