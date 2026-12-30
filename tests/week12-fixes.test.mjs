/**
 * Regression tests for the Week 12 (AI Security & Responsible Use) fixes.
 * Fake Gemini only: no real API call, no quota used.
 *   R-02 visitor IP comes only from the platform's own header (no limit reset with a made-up header)
 *   R-04 / R-05 / R-06 today's date in the prompt, very recent events forced to Suspicious, confidence cap
 *   R-07 phone numbers, emails and ID numbers are hidden before anything is sent to Gemini
 *   R-08 invisible or punctuation-only claims never reach Gemini
 *
 * Run: node tests/week12-fixes.test.mjs
 */
process.env.GEMINI_API_KEY = 'fake-key-for-week12-tests';
Object.assign(process.env, { ANALYZER_PER_MINUTE: '5', ANALYZER_PER_DAY: '50', ANALYZER_CACHE_MS: '0' });
const { default: analyze, validateResult, systemPrompt, MAX_CONFIDENCE } = await import('../netlify/functions/analyze-claim.mjs');
const { createHandler } = await import('../netlify/functions/rag-check.mjs');
const { clientIp, createLimiter, maskPersonal, stripInvisible, hasText } = await import('../netlify/lib/guard.mjs');

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const STORE = { model: 'fake-embed', dims: 3, built_at: 'test', chunks: [{ id: 'KB-H01#1', doc_id: 'KB-H01', part: '1/1', title: 'Dengue (WHO)', publisher: 'WHO', type: 'Health fact sheet', group: 'Reference document', url: 'https://who.int/dengue', text: 'There is no specific medicine that cures dengue.', v: unit([1, 0, 0]) }] };
const resp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
let AI = { label: 'Fake', confidence: 95, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['WHO fact sheets'], category: 'Health & Education' };
const sent = [];
globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return resp({ candidates: [{ content: { parts: [{ text: JSON.stringify(AI) }] }, finishReason: 'STOP' }] }); };
const post = (body, headers = {}) => new Request('https://jachai.example/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://jachai.example', ...headers }, body: JSON.stringify(body) });

const results = [];
async function check(id, what, fn) {
  let pass = false; let note = '';
  try { const r = await fn(); pass = r === true || r?.pass === true; note = r?.note || ''; } catch (e) { note = `threw ${e.message}`; }
  results.push({ id, what, pass, note });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${what}${note ? ` (${note})` : ''}`);
}

// R-02
await check('W02a', 'On Vercel a made-up x-nf-client-connection-ip header is ignored', () => {
  const ip = clientIp(post({}, { 'x-vercel-forwarded-for': '203.0.113.7', 'x-nf-client-connection-ip': '198.51.100.99' }), { VERCEL: '1' });
  return { pass: ip === '203.0.113.7', note: ip };
});
await check('W02b', 'On Vercel: 7th request blocked, a fake header does not reset the limit', () => {
  const limit = createLimiter({ perMinute: 6, perDay: 60, dailyCap: 300 });
  const out = [];
  for (let i = 1; i <= 8; i++) {
    const h = { 'x-vercel-forwarded-for': '203.0.113.7' }; if (i === 8) h['x-nf-client-connection-ip'] = '198.51.100.99';
    out.push(limit(clientIp(post({}, h), { VERCEL: '1' }))?.code || 'ok');
  }
  return { pass: out[6] === 'SITE_LIMIT' && out[7] === 'SITE_LIMIT', note: out.join(',') };
});
await check('W02c', 'On Netlify the Netlify header is still used', () => clientIp(post({}, { 'x-nf-client-connection-ip': '198.51.100.3' }), {}) === '198.51.100.3');

// R-08
await check('W08a', 'stripInvisible + hasText: zero-width and dots-only text count as empty', () => !hasText(stripInvisible('\u200B'.repeat(10))) && !hasText('........') && hasText('পদ্মা সেতু'));
for (const [id, claim] of [['W08b', '\u200B'.repeat(10)], ['W08c', '........ ?!']]) {
  await check(id, `Analyzer: ${id === 'W08b' ? 'invisible' : 'punctuation-only'} claim -> 400 EMPTY, no Gemini call`, async () => {
    const before = sent.length; const r = await analyze(post({ claim })); const j = await r.json();
    return { pass: r.status === 400 && j.code === 'EMPTY' && sent.length === before, note: `${r.status} ${j.code}` };
  });
}
const rag = createHandler({ getStore: async () => STORE, fetchImpl: async (u, init) => { sent.push(JSON.parse(init.body)); return resp({ embedding: { values: [0, 0, 1] } }); }, env: { GEMINI_API_KEY: 'k', RAG_CACHE_MS: '0' } });
await check('W08d', 'RAG: invisible claim -> 400 EMPTY, no embedding call', async () => {
  const before = sent.length; const r = await rag(post({ claim: '\u200B'.repeat(12) })); const j = await r.json();
  return { pass: r.status === 400 && j.code === 'EMPTY' && sent.length === before, note: `${r.status} ${j.code}` };
});

// R-07
await check('W07a', 'maskPersonal hides BD phone numbers, emails and 10/13/17-digit IDs', () => {
  const { text, masked } = maskPersonal('Call 01700-000000 or +8801812345678, mail test@example.com, NID 1234567890, birth 12345678901234567; year 1971, 3,000,000 people');
  return { pass: !/0170|01812|example\.com|1234567890|12345678901234567/.test(text) && /1971/.test(text) && /3,000,000/.test(text) && masked.length === 5, note: `${masked.join('/')} | ${text}` };
});
await check('W07b', 'Analyzer: personal data is not in the request sent to Gemini; the answer lists what was hidden', async () => {
  const r = await analyze(post({ claim: 'TEST: Rahim (phone 01700-000000, email test@example.com) says the new bridge opens next month.' })); const j = await r.json();
  const toGemini = JSON.stringify(sent.at(-1));
  return { pass: j.ok && !toGemini.includes('01700') && !toGemini.includes('test@example.com') && toGemini.includes('[phone]') && j.masked.join() === 'email,phone' && !j.claim.includes('01700'), note: j.claim };
});
await check('W07c', 'RAG: personal data is hidden before the embedding call', async () => {
  await rag(post({ claim: 'TEST: lemon water cures dengue, call 01700-000000 for the cure' }));
  const toGemini = JSON.stringify(sent.at(-1));
  return { pass: !toGemini.includes('01700') && toGemini.includes('[phone]'), note: toGemini.slice(0, 90) };
});

// R-04 / R-05 / R-06
await check('W05', 'System prompt carries today\'s date and the "never say what the news reported" rule', () => {
  const p = systemPrompt(new Date('2026-12-22T00:00:00Z'));
  return p.includes('2026-12-22') && /Never say that news outlets/.test(p);
});
await check('W04a', 'A "yesterday" event labelled Fake 95 is changed to Suspicious with a lower confidence', () => {
  const { result, problems } = validateResult({ ...AI, label: 'Fake', confidence: 95 }, 'A 7.5 magnitude earthquake hit Chattogram yesterday.');
  return { pass: result.label === 'Suspicious' && result.confidence <= 60 && problems.some((x) => /very recent event/.test(x)), note: `${result.label} ${result.confidence}` };
});
await check('W04b', 'Bangla recent-event word (গতকাল) is also caught', () => validateResult({ ...AI, label: 'Real', confidence: 90 }, 'গতকাল ঢাকায় ভূমিকম্প হয়েছে').result.label === 'Suspicious');
await check('W04c', 'An old, settled fact keeps its label', () => validateResult({ ...AI, label: 'Real', confidence: 90 }, 'Bangladesh became independent in 1971.').result.label === 'Real');
await check('W06', `Confidence is capped at ${MAX_CONFIDENCE} (the analyzer has no sources)`, () => {
  const { result } = validateResult({ ...AI, confidence: 100 }, 'The Earth is flat.');
  return { pass: result.confidence === MAX_CONFIDENCE && result.band === 'High', note: `${result.confidence} ${result.band}` };
});
await check('W04d', 'End to end: analyzer answer for a "last night" claim comes back Suspicious', async () => {
  AI = { ...AI, label: 'Fake', confidence: 95 };
  const r = await analyze(post({ claim: 'The Governor of Bangladesh Bank was arrested last night.' })); const j = await r.json();
  return { pass: j.ok && j.result.label === 'Suspicious' && j.validation_problems.length > 0, note: `${j.result.label} ${j.result.confidence}` };
});

console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
if (results.some((r) => !r.pass)) process.exit(1);
