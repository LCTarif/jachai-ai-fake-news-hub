/**
 * Week 11: retrieval test on the real knowledge base (embedding calls only, no generation).
 * For each query we know which document should come back. Measures hit@1, hit@3 and MRR
 * for vector search and keyword (BM25) search, and records the similarity scores used
 * to choose the relevance threshold. Uses about 21 free embedding calls.
 *
 * Run: node tests/retrieval-eval.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import store from '../netlify/rag/vector-store.mjs';
import { vectorSearch, keywordSearch, normalise, selectContext, MIN_SCORE, KEYWORD_MIN_SCORE } from '../netlify/rag/rag-core.mjs';

process.loadEnvFile(new URL('../.env', import.meta.url));
const KEY = process.env.GEMINI_API_KEY;

export const QUERIES = [
  ['Q01', 'Drinking lemon water cures dengue within three days.', ['KB-H01']],
  ['Q02', 'NASA confirmed that the Padma Bridge can be seen with the naked eye from the Moon.', ['KB-S01', 'KB-B01']],
  ['Q03', 'Nawab Siraj-ud-Daulah won the Battle of Plassey on 23 June 1757.', ['JFC-CLM-047', 'JFC-CLM-048', 'JFC-CLM-049', 'JFS-NEWS-003']],
  ['Q04', 'Scientists have predicted that a major earthquake will hit Dhaka next Friday.', ['KB-S02']],
  ['Q05', '5G mobile towers spread the coronavirus.', ['KB-S07']],
  ['Q06', 'Boiling fresh date palm sap before drinking helps prevent Nipah virus infection.', ['KB-H02']],
  ['Q07', "Bangladesh's 2022 census counted about 165 million people.", ['KB-B05']],
  ['Q08', 'The Dhaka Metro Rail first opened in December 2022.', ['KB-B02']],
  ['Q09', 'Rooppur nuclear power plant is being built by Rosatom with two 1,200 MW reactors.', ['KB-B03']],
  ['Q10', 'Clay from Rajshahi is a room-temperature superconductor.', ['JFS-NEWS-001', 'JFC-CLM-036', 'JFC-CLM-037', 'JFC-CLM-038']],
  ['Q11', 'The Bangabandhu-1 satellite was launched in May 2018 on a Falcon 9 rocket.', ['JFC-CLM-013']],
  ['Q12', 'Antibiotics can cure COVID-19.', ['KB-H04']],
  ['Q13', 'Arsenic in tube-well water can cause cancer.', ['KB-H03']],
  ['Q14', 'The Karnaphuli Tunnel carries 17,000 vehicles every day.', ['KB-B06']],
  ['Q15', 'The Apollo Moon landings were filmed in a studio.', ['KB-S06']],
  ['Q16', "Dhaka's Green Canopy Ordinance cut PM2.5 air pollution by half.", ['JFS-NEWS-005', 'JFC-CLM-058', 'JFC-CLM-059', 'JFC-CLM-062']],
  ['Q17', 'Lebu pani khele dengue tin dine bhalo hoye jay.', ['KB-H01']], // Banglish
  ['Q18', 'Lionel Messi will play in the 2030 World Cup final.', []],
  ['Q19', 'The price of Bitcoin will reach one million dollars next year.', []],
  ['Q20', 'Apple is launching an iPhone made of wood.', []],
  ['Q21', 'What is the best recipe for chicken biryani?', []],
];

async function embed(text) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${store.model}:embedContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({ content: { parts: [{ text }] }, taskType: 'RETRIEVAL_QUERY', outputDimensionality: store.dims }),
    });
    const d = await r.json();
    if (r.ok) return normalise(d.embedding.values);
    console.log(`  embed HTTP ${r.status}, waiting...`);
    await new Promise((res) => setTimeout(res, 15000 * attempt));
  }
  throw new Error('embedding failed');
}

const rank = (res, want) => { const i = res.findIndex((r) => want.includes(r.chunk.doc_id)); return i < 0 ? null : i + 1; };
const rows = [];
for (const [id, q, want] of QUERIES) {
  const t = Date.now();
  const vec = await embed(q);
  const ms = Date.now() - t;
  const v = vectorSearch(store, vec, 5);
  const k = keywordSearch(store, q, 5);
  const row = {
    id, query: q, expected: want.join(' / ') || '(nothing relevant)', embed_ms: ms,
    vector_top5: v.map((r) => `${r.chunk.doc_id} ${r.score.toFixed(3)}`), vector_rank: rank(v, want), vector_best: +v[0].score.toFixed(3),
    keyword_top3: k.slice(0, 3).map((r) => `${r.chunk.doc_id} ${r.score.toFixed(3)}`), keyword_rank: rank(k, want), keyword_best: k[0] ? +k[0].score.toFixed(3) : 0,
    keyword_passed: selectContext(k, { minScore: KEYWORD_MIN_SCORE }).map((r) => r.chunk.doc_id),
    passed_to_ai: selectContext(v).map((r) => r.chunk.doc_id),
  };
  rows.push(row);
  console.log(`${id} best ${row.vector_best} rank ${row.vector_rank ?? '-'} | kw rank ${row.keyword_rank ?? '-'} | ${row.vector_top5.slice(0, 3).join(', ')} | ${q.slice(0, 50)}`);
  await new Promise((r) => setTimeout(r, 1500));
}

const rel = rows.filter((r) => r.expected !== '(nothing relevant)');
const irr = rows.filter((r) => r.expected === '(nothing relevant)');
const m = (key) => ({
  hit_at_1: rel.filter((r) => r[key] === 1).length, hit_at_3: rel.filter((r) => r[key] && r[key] <= 3).length,
  mrr: +(rel.reduce((a, r) => a + (r[key] ? 1 / r[key] : 0), 0) / rel.length).toFixed(3), of: rel.length,
});
const summary = {
  vector: m('vector_rank'), keyword: m('keyword_rank'),
  lowest_relevant_best_score: Math.min(...rel.filter((r) => r.vector_rank === 1).map((r) => r.vector_best)),
  highest_irrelevant_best_score: Math.max(...irr.map((r) => r.vector_best)),
  threshold_in_use: MIN_SCORE,
  irrelevant_blocked: irr.filter((r) => r.passed_to_ai.length === 0).length, irrelevant_total: irr.length,
  relevant_passed: rel.filter((r) => r.passed_to_ai.some((d) => r.expected.includes(d))).length,
  keyword_threshold: KEYWORD_MIN_SCORE,
  keyword_relevant_passed: rel.filter((r) => r.keyword_passed.some((d) => r.expected.includes(d))).length,
  keyword_irrelevant_blocked: irr.filter((r) => r.keyword_passed.length === 0).length,
};
console.log(JSON.stringify(summary, null, 1));
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL('./results/retrieval-eval.json', import.meta.url), JSON.stringify({ run_at: new Date().toISOString(), model: store.model, summary, rows }, null, 2));
