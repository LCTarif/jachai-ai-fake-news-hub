/**
 * The website's model must give the same answer as the trained Python model.
 * Labels, reasons and word counts must be equal. Scores may differ by at most 0.000001.
 *
 * Run: node tests/ml-parity.test.mjs                     (275 texts in tests/fixtures/ml-parity.json, no news articles)
 *      node tests/ml-parity.test.mjs path/to/file.json    (any other file from parity_data.py)
 */
import { readFile } from 'node:fs/promises';
import '../site/js/ml-engine.js';
const E = globalThis.JachaiMlEngine;
const file = process.argv[2] || new URL('./fixtures/ml-parity.json', import.meta.url);
const rows = JSON.parse(await readFile(file, 'utf8'));
const model = {};
for (const l of ['english', 'bangla']) model[l] = E.prepare(JSON.parse(await readFile(new URL(`../site/ml/${l}.json`, import.meta.url), 'utf8')));

let worst = 0, bad = 0;
const n = { english: 0, bangla: 0 }, labels = {};
const t0 = performance.now();
for (const r of rows) {
  const lang = E.language(`${r.headline} ${r.article}`);
  const x = E.check(E.compose(r.headline, r.article, model[lang]), model[lang]);
  const gap = Math.abs(x.score - r.score);
  worst = Math.max(worst, gap);
  n[lang]++;
  labels[x.label] = (labels[x.label] || 0) + 1;
  if (lang !== r.lang || x.label !== r.label || x.why !== r.why || x.words !== r.words || Math.abs(x.known - r.known) > 1e-9 || !(gap <= 1e-6)) {
    bad++;
    if (bad <= 10) console.log(`FAIL ${r.id}: Python ${r.lang} ${r.label} ${r.score.toFixed(8)} ${r.words} words | JavaScript ${lang} ${x.label} ${x.score.toFixed(8)} ${x.words} words`);
  }
}
const enough = rows.length >= 200 && n.bangla >= 50 && n.english >= 50;
console.log(`${bad || !enough ? 'FAIL' : 'PASS'} ML parity: ${rows.length - bad} of ${rows.length} texts agree (${n.english} English, ${n.bangla} Bangla). Largest score difference ${worst.toExponential(1)}. Labels: ${JSON.stringify(labels)}. ${((performance.now() - t0) / rows.length).toFixed(2)} ms per text.`);
process.exit(bad || !enough ? 1 : 0);
