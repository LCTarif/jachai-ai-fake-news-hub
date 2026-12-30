/**
 * Tests for the ML Check (Week 13): warnings, history, human review, and the rule that the model never sets a verdict.
 * No network, no API key.  Run: node tests/ml-check.test.mjs
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import '../site/js/ml-engine.js';
import '../site/js/ml-store.js';
const E = globalThis.JachaiMlEngine;
const text = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const model = {}, bytes = {};
for (const l of ['english', 'bangla']) { bytes[l] = await readFile(new URL(`../site/ml/${l}.json`, import.meta.url)); model[l] = E.prepare(JSON.parse(bytes[l])); }
const metrics = JSON.parse(await text('site/ml/metrics.json'));

const results = [];
async function check(id, what, fn) {
  let pass = false, note = '';
  try { const r = await fn(); pass = r === true || r?.pass === true; note = r?.note || ''; } catch (e) { note = `threw ${e.message}`; }
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${what}${note ? ` (${note})` : ''}`);
}
const memory = (start = {}) => { const m = new Map(Object.entries(start)); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
let clock = 0;
const newHistory = (s = memory()) => globalThis.JachaiMlStore.create(s, () => `2026-12-30 10:${String(clock++ % 60).padStart(2, '0')}`);
function run(headline, article, extra = {}) {
  const lang = E.language(`${headline} ${article}`), m = model[lang];
  const result = E.check(E.compose(headline, article, m), m);
  return { result, codes: E.warnings({ headline, article, result, limit: m.known_word_limit, maxWords: 300, year: 2026, facts: { short: metrics.short_new_source[lang] }, ...extra }).map((w) => w.code) };
}
const row = (label = 'Fake', score = 0.93) => ({ label, score, lang: 'bangla', why: '', words: 30, known: 0.9, pushes: [], warnings: [] });

/* The real store.js with the real seed data, in its own small world */
async function database(storage = memory()) {
  const window = { addEventListener() {} };
  const ctx = createContext({ window, localStorage: storage, console });
  runInContext(await text('site/js/data.js'), ctx); runInContext(await text('site/js/store.js'), ctx);
  return { S: window.Store, storage };
}
const checked = (h, label = 'Fake', score = 0.97) => { const { row: r } = h.add('A headline to test', 'Some text about a claim that needs a check', row(label, score)); return r; };

/* 1. The model never sets a verdict */
await check('ML01', 'A claim made from a check has no status, verdict, score or reviewer field', () => {
  const f = E.claimFields(checked(newHistory())); const bad = Object.keys(f).filter((k) => /status|verdict|^score|reviewer|verification/.test(k));
  return { pass: bad.length === 0 && f.origin === 'ML Check' && /not evidence/.test(f.ml_signal), note: bad.join() || 'none' };
});
await check('ML02', 'Even a model score of 1.00 gives a Pending claim with evidence score 0', async () => {
  const { S } = await database(); const c = S.addClaim(E.claimFields(checked(newHistory(), 'Fake', 1)));
  return c.status === 'Pending' && c.score_total === 0 && c.evidence_summary === '' && !/ML Check|100/.test(c.evidence_summary);
});
await check('ML03', 'store.js ignores a verdict that code tries to send with an ML claim', async () => {
  const { S } = await database(); const c = S.addClaim({ ...E.claimFields(checked(newHistory())), status: 'False', reviewer: 'model', score_factual: 25, score_total: 100 });
  return c.status === 'Pending' && c.reviewer === '' && c.score_factual === 0 && c.score_total === 0;
});
await check('ML04', 'An ML claim cannot get any verdict without a method, evidence, a source and a person', async () => {
  const { S } = await database(); const id = S.addClaim(E.claimFields(checked(newHistory()))).claim_id; let blocked = 0;
  for (const status of ['Verified', 'False', 'Misleading', 'Unverifiable']) { try { S.updateClaim(id, { status }); } catch { blocked++; } }
  try { S.updateClaim(id, { status: 'False', origin: 'AI response' }); } catch { blocked++; }
  return { pass: blocked === 5 && S.claim(id).status === 'Pending' && S.claim(id).origin === 'ML Check', note: `${blocked} of 5 blocked` };
});
await check('ML05', 'A named person with evidence can set the verdict through gate()', async () => {
  const { S } = await database(); const id = S.addClaim(E.claimFields(checked(newHistory()))).claim_id;
  const f = { verification_method: 'Read the official page', evidence_summary: 'The page says no', source_url: 'https://example.org/a' };
  const noName = S.gate({ origin: 'ML Check', ...f }, 'False'); S.updateClaim(id, { ...f, reviewer: 'Test Person', status: 'False' });
  return noName.length === 1 && S.claim(id).status === 'False';
});
await check('ML06', 'The page code has no call that changes a claim', async () => !/updateClaim|status:\s*'(Verified|False|Misleading|Unverifiable)'/.test(await text('site/js/ml-check.js')));

/* 2. Old data stays safe */
const seeded = await database();
await check('ML07', 'seedVersion and the database key did not change', () => seeded.S.meta.seedVersion === 202612130010 || String(seeded.S.meta.seedVersion) === '202612130010');
await check('ML08', 'An old backup with five tables still imports, and other verdicts work as before', async () => {
  const { S } = await database(); const old = JSON.parse(S.exportJson()); delete old.audit; delete old.seedVersion; S.importJson(JSON.stringify(old));
  const id = S.addClaim({ original_claim: 'An ordinary claim', origin: 'AI response' }).claim_id; S.updateClaim(id, { status: 'False', verification_method: 'x', evidence_summary: 'y', source_url: 'https://example.org' });
  return S.all('claims').length === 64 && S.claim(id).status === 'False';
});
await check('ML09', 'The ML history uses its own key and never touches the Jachai database', () => {
  const s = memory({ 'jachai:v1:db': 'KEEP ME', 'jachai:name': 'Someone' }); const h = newHistory(s); checked(h); h.clear();
  return s.m.get('jachai:v1:db') === 'KEEP ME' && s.m.get('jachai:name') === 'Someone' && [...s.m.keys()].length === 3;
});
await check('ML10', 'Damaged or blocked storage does not stop the page', () => {
  const a = newHistory(memory({ 'jachai:v1:ml-history': '{broken' })), b = newHistory(memory({ 'jachai:v1:ml-history': '[null,5,{"id":"ML-001"}]' })), c = newHistory({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
  checked(a); checked(b); checked(c); return a.all().length === 1 && b.all().length === 1 && c.all().length === 1 && c.isMemoryOnly();
});

/* 3. History, repeats, review, links, export */
await check('ML11', 'The same text again, with other spaces and capitals, is flagged and not doubled', () => {
  const h = newHistory(); h.add('Big News', 'The bridge opens today.', row()); const s = h.seen('big  news', 'the bridge opens   TODAY'); const { row: r } = h.add('big  news', 'the bridge opens   TODAY', row());
  return s.times === 2 && h.all().length === 1 && r.times === 2 && r.id === 'ML-001';
});
await check('ML12', 'Repeating a check keeps the human review, the links and the claim', () => {
  const h = newHistory(), r = checked(h); h.review(r.id, { label: 'Fake', reviewer: 'A' }); h.addLink(r.id, 'https://example.org/x', 'shows it'); h.update(r.id, { claim_id: 'CLM-064' }); const again = checked(h);
  return again.review?.reviewer === 'A' && again.links.length === 1 && again.claim_id === 'CLM-064';
});
await check('ML13', 'A slightly changed text is marked as close to the older one; another text is not', () => {
  const h = newHistory(); h.add('', 'The new metro line in Dhaka will open for all passengers in January next year', row());
  return h.seen('', 'The new metro line in Dhaka will open for all passengers in February next year').similar === 'ML-001' && h.seen('', 'Farmers in Rajshahi expect a good mango harvest this summer season').similar === '';
});
await check('ML14', 'A review needs a label and a name; a correction also needs a note', () => {
  const h = newHistory(), r = checked(h); const a = h.review(r.id, {}).problems.length, b = h.review(r.id, { label: 'Real', reviewer: 'A' }).problems.length, c = h.review(r.id, { label: 'Real', reviewer: 'A', note: 'Official page', reason: 'Old news' });
  return a === 2 && b === 1 && c.problems.length === 0 && c.row.review.agrees === false && c.row.review.reason === 'Old news' && c.row.label === 'Fake';
});
await check('ML15', 'Evidence links must be http(s) and need a note; they never change the ML score', () => {
  const h = newHistory(), r = checked(h); const bad = ['javascript:alert(1)', 'data:text/html,x', 'ftp://a.org', 'hello', 'http://nodot'].filter((u) => h.addLink(r.id, u, 'n').problems.length).length;
  h.addLink(r.id, 'https://who.int/a', 'WHO page'); return bad === 5 && h.addLink(r.id, 'https://b.org', '').problems.length === 1 && h.get(r.id).links.length === 1 && h.get(r.id).score === r.score;
});
await check('ML16', 'Agreement with people is counted from the saved reviews', () => {
  const h = newHistory(); [['Fake', 'Fake'], ['Fake', 'Real'], ['Real', 'Real'], ['Uncertain', 'Fake']].forEach(([m, p], i) => { const { row: r } = h.add('', `text number ${i} ${'abcd'[i]}`, row(m)); h.review(r.id, { label: p, reviewer: 'A', note: 'n', reason: 'Old news' }); }); h.add('', 'not reviewed', row());
  const a = h.agreement(); return a.checks === 5 && a.reviewed === 4 && a.agree === 2 && JSON.stringify(a.matrix) === '[[1,0,0],[1,1,0],[0,1,0]]' && a.reasons[0][1] === 2;
});
await check('ML17', 'CSV export blocks spreadsheet formulas and keeps Bangla; JSON export reads back', () => {
  const h = newHistory(); h.add('=HYPERLINK("http://x")', 'লেবু পানি "খেলে" রোগ সারে', row()); const csv = h.exportCsv(), j = JSON.parse(h.exportJson());
  return csv.startsWith('\ufeffid,') && csv.includes('"\'=HYPERLINK(""http://x"")"') && csv.includes('লেবু পানি ""খেলে""') && j.rows.length === 1;
});
await check('ML18', 'A full history drops the oldest check without a review', () => {
  const h = newHistory(); for (let i = 0; i < 300; i++) h.add('', `unique text ${i}`, row()); h.review('ML-001', { label: 'Fake', reviewer: 'A' }); const { dropped } = h.add('', 'one more text', row());
  return { pass: dropped === 'ML-002' && h.all().length === 300 && !!h.get('ML-001'), note: dropped };
});

/* 4. Model answers and warnings */
await check('ML19', 'Banglish is always Uncertain, with a Banglish warning', () => { const r = run('', 'Ajke theke desher shob school bondho, shorkar notun ghoshona diyeche'); return r.result.label === 'Uncertain' && r.codes.includes('BANGLISH'); });
await check('ML20', 'Fewer than 4 words is Uncertain', () => run('', 'Breaking news today').result.why === 'too short');
await check('ML21', 'Short text gets an answer and the short-text warning', () => { const r = run('', 'সরকার আগামী মাস থেকে সব স্কুলে বিনামূল্যে দুপুরের খাবার দেবে'); return r.result.why !== 'too short' && r.codes.includes('SHORT'); });
await check('ML33', 'Short text never gets Real, whatever the score, and the page says why', () => {
  const m = model.bangla, w = m.words.filter((x, i) => m.weight[i] < 0 && !x.includes(' ')).sort((a, b) => m.weight[m.words.indexOf(a)] - m.weight[m.words.indexOf(b)]);
  const short = E.check(w.slice(0, 12).join(' '), m), long = E.check(w.slice(0, 60).join(' '), m);
  return { pass: short.score < 0.1 && short.label === 'Uncertain' && short.why === 'short, no warning sign' && short.cut.real_up_to === 0 && long.label === 'Real', note: `short ${short.score.toFixed(3)} ${short.label}, long ${long.score.toFixed(3)} ${long.label}` };
});
await check('ML34', 'Changing a party, leader or religious name does not change the score', () => {
  const s = (t) => run('', t).result.score, bn = (n) => s(`${n} নেতারা আজ ঢাকায় সমাবেশ করেছেন এবং সরকারের কাছে নতুন দাবি জানিয়েছেন`), en = (n) => s(`${n} leaders held a rally in the capital and asked the government for a new plan`);
  return ['বিএনপির', 'জামায়াতের', 'এনসিপি', 'হেফাজতের'].every((n) => bn(n) === bn('আওয়ামী লীগের')) && ['Republican', 'Muslim', 'BNP', 'Hindu'].every((n) => en(n) === en('Democrat'));
});
await check('ML35', 'English answers are marked as experimental, Bangla answers are not', async () => run('', 'The minister said the new plan will help people in every district').codes.includes('ENGLISH') && !run('', 'সরকার আগামী মাস থেকে সব স্কুলে বিনামূল্যে দুপুরের খাবার দেবে').codes.includes('ENGLISH') && /r\.lang === 'english' \? ' <span class="rag-badge off">Experimental/.test(await text('site/js/ml-check.js')));
await check('ML36', 'An edited backup cannot give an ML claim a verdict without a person; a complete one stays, and other claims are not touched', async () => {
  const { S } = await database(); const a = S.addClaim(E.claimFields(checked(newHistory()))).claim_id, b = S.addClaim(E.claimFields(checked(newHistory()))).claim_id, j = JSON.parse(S.exportJson()), of = (id) => j.claims.find((c) => c.claim_id === id), old = j.claims.filter((c) => c.origin !== 'ML Check').map((c) => c.status).join();
  of(a).status = 'False'; Object.assign(of(b), { status: 'False', reviewer: 'Test Person', verification_method: 'x', evidence_summary: 'y', source_url: 'https://example.org' });
  const r = S.importJson(JSON.stringify(j)); return r.setPending === 1 && S.claim(a).status === 'Pending' && S.claim(b).status === 'False' && old === S.all('claims').filter((c) => c.origin !== 'ML Check').map((c) => c.status).join();
});
await check('ML22', 'Old years are found in Bangla and English digits, not this year or long numbers', () => run('', 'মন্ত্রী ২০১৮ সালে এ কথা বলেন বলে জানা গেছে').codes.includes('OLD_YEAR') && run('', 'The minister said this in 2019 at a public event').codes.includes('OLD_YEAR') && !run('', 'The minister said in 2026 that 120195 people came to the event').codes.includes('OLD_YEAR'));
await check('ML23', '"আজ" is found as a word, but not inside "সমাজ"', () => run('', 'আজ ঢাকায় একটি বড় সভা হবে বলে জানা গেছে').codes.includes('TIME_WORD') && !run('', 'সমাজ বদলাতে হলে সবাইকে কাজ করতে হবে বলে মনে করি').codes.includes('TIME_WORD'));
await check('ML24', 'Clickbait, satire and political-name signs are found', () => { const c = run("YOU WON'T BELIEVE THIS SHOCKING VIDEO!!", 'A satire page says Donald Trump will move to Dhaka').codes; return ['CLICKBAIT', 'SATIRE', 'POLITICAL_NAME', 'ENGLISH'].every((x) => c.includes(x)); });
await check('ML25', 'Cut text and long text are reported', () => run('', `${'the government said the new plan will help people '.repeat(4)}...`).codes.includes('INCOMPLETE') && run('', `${'the government said the new plan will help people '.repeat(40)}.`).codes.includes('LONG'));
await check('ML26', 'ML against AI: opposite is serious, Suspicious equals Uncertain', () => E.compareAi('Real', 'Fake') === 'opposite' && E.compareAi('Uncertain', 'Suspicious') === 'same' && E.compareAi('Fake', 'Suspicious') === 'partly' && E.compareAi('Fake', undefined) === '' && run('', 'The minister said the new plan will help people in every district', { ai: { label: 'Suspicious' } }).codes.includes('AI_DISAGREES') === (run('', 'The minister said the new plan will help people in every district').result.label !== 'Uncertain'));
await check('ML27', 'Warnings never change the score', () => { const t = 'The minister said the new plan will help people in every district'; return run('', t).result.score === run('', t, { ai: { label: 'Fake' }, history: { times: 5, first: 'x', similar: 'ML-009' } }).result.score; });
await check('ML28', 'A damaged model file is refused', () => { try { E.prepare({ language: 'english', words: ['a'] }); return false; } catch { return true; } });

/* 5. Files on the site */
await check('ML29', 'The website uses exactly the frozen models that were tested', () => ['english', 'bangla'].every((l) => createHash('sha256').update(bytes[l]).digest('hex') === metrics.models[l].sha256 && JSON.stringify(model[l].cuts) === JSON.stringify(metrics.models[l].cuts)));
await check('ML30', 'Both models together are smaller than 5 MB', () => { const mb = (bytes.english.length + bytes.bangla.length) / 1e6; return { pass: mb < 5, note: `${mb.toFixed(2)} MB` }; });
await check('ML31', 'No inline style or event code, so the strict Content-Security-Policy still works', async () => { const t = (await text('site/js/ml-check.js')) + (await text('site/index.html')); return !/[^-]style="|\son(click|load|error|input)=|<script>/.test(t); });
await check('ML32', 'Every number set on the Performance page adds up', () => metrics.sets.every((s) => Object.values(s.lengths).every((x) => { const [[a, b], [d, e]] = x.matrix; return a + b + d + e === x.rows && Math.abs((a + e) / x.rows - x.accuracy) < 1e-4; })));

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} ML Check tests passed`);
process.exit(failed ? 1 : 0);
