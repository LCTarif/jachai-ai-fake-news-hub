/**
 * Load test server. It runs the real site, the real guards and the real functions on this computer.
 * Only Gemini is simulated: it answers after 0.9 to 2.1 s (about the speed seen on the live site) and can be told to
 * refuse calls above the free quota. No key and no internet. Never point a load test at the live site or at Gemini.
 */
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
process.env.GEMINI_API_KEY = 'fake-key-for-the-load-test';
const QUOTA = Number(process.env.FAKE_QUOTA_PER_MINUTE || 0); // 0 = no limit
let calls = 0, refused = 0, from = 0, used = 0;
// The simulated embedding is the vector of a real document, so the RAG checker goes through both steps: search and answer.
const KNOWN = (await import('../../netlify/rag/vector-store.mjs')).default.chunks.find((c) => c.doc_id === 'KB-H01').v;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url) => {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) throw new Error('no network in the load test');
  calls++;
  if (Date.now() - from > 60000) { from = Date.now(); used = 0; }
  if (QUOTA && ++used > QUOTA) { refused++; await wait(120); return json({ error: { code: 429, message: 'quota' } }, 429); }
  if (String(url).includes('embedContent')) { await wait(200 + Math.random() * 250); return json({ embedding: { values: [...KNOWN] } }); }
  await wait(900 + Math.random() * 1200);
  const a = { label: 'Suspicious', confidence: 60, summary: 's', reasons: ['r'], red_flags: [], evidence_to_check: ['WHO'], category: 'Other', answer: 'a [S1]', sources_used: ['S1'], missing_information: '' };
  return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(a) }] }, finishReason: 'STOP' }] });
};
console.log = () => {}; console.error = () => {};
process.on('message', (m) => { if (m === 'stats') process.send({ calls, refused, memory_mb: Math.round(process.memoryUsage().rss / 1048576), cpu_s: process.cpuUsage().user / 1e6 }); });
await import('../../dev-server.mjs');
