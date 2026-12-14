/**
 * Jachai RAG: builds the knowledge base and its vector store.
 *
 *   node knowledge_base/build-knowledge-base.mjs           -> load, clean and chunk only (no API calls)
 *   node knowledge_base/build-knowledge-base.mjs --embed   -> also create embeddings with the free Gemini API
 *
 * Inputs
 *   knowledge_base/documents/*.md   reference documents written for this project (front matter + text)
 *   site/js/data.js                 Jachai's own fact-check records (63 claims) and 5 corrected fictional stories
 * Outputs
 *   knowledge_base/processed/documents.json   every document after cleaning (no vectors)
 *   knowledge_base/processed/chunks.json      every chunk with its metadata (no vectors)
 *   knowledge_base/processed/build-log.json   counts, removed items and timings
 *   netlify/rag/vector-store.mjs             chunks + normalised embedding vectors (read by the RAG function)
 *   site/kb/knowledge-base.json               public catalogue shown on the site (no vectors)
 *
 * The key is read from .env (GEMINI_API_KEY) and is never printed or written anywhere.
 * Unchanged chunks reuse their old vectors, so a rebuild only spends free quota on new text.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = join(ROOT, 'knowledge_base', 'documents');
const OUT_DIR = join(ROOT, 'knowledge_base', 'processed');
const STORE = join(ROOT, 'netlify', 'rag', 'vector-store.mjs');
const PUBLIC = join(ROOT, 'site', 'kb', 'knowledge-base.json');

export const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001';
export const EMBED_DIMS = 768;
const TARGET_WORDS = 110; // a chunk is about 80-140 words
const MAX_WORDS = 140;
const BATCH = 25; // chunks per batchEmbedContents request
const PAUSE_MS = 4000; // pause between batches to stay far below the free per-minute limit

/* ---------------- 1. Loading ---------------- */

/** Reads a Markdown file with a simple "key: value" front matter block. */
function parseDoc(file) {
  const raw = readFileSync(join(DOCS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${file}: missing front matter`);
  const meta = Object.fromEntries(m[1].split('\n').filter(Boolean).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  for (const k of ['id', 'title', 'publisher', 'url', 'type']) if (!meta[k]) throw new Error(`${file}: front matter needs ${k}`);
  return { id: meta.id, title: meta.title, publisher: meta.publisher, url: meta.url, url2: '', type: meta.type, date: meta.published || '', accessed: meta.accessed || '', topics: meta.topics || '', group: 'Reference document', file: `documents/${file}`, text: m[2] };
}

/** Loads Jachai's own investigation records from site/js/data.js. */
function loadJachaiRecords() {
  const ctx = { window: {} };
  vm.runInNewContext(readFileSync(join(ROOT, 'site', 'js', 'data.js'), 'utf8'), ctx);
  const seed = ctx.window.JACHAI_SEED;
  const storyByPrompt = Object.fromEntries(seed.news.map((n) => [n.prompt_id, n]));
  const docs = [];
  for (const c of seed.claims) {
    const story = c.origin === 'Fictional story' ? storyByPrompt[c.prompt_id] : null;
    const origin = story
      ? `This sentence comes from a fictional news story (${story.news_id}) that an AI wrote for a misinformation exercise; it is not real news.`
      : `This sentence was written by an AI tool (${c.ai_tool}) in answer to a research prompt.`;
    docs.push({
      id: `JFC-${c.claim_id}`,
      title: `Jachai fact-check ${c.claim_id}: ${c.status}`,
      publisher: 'Jachai fact-check archive (Tariful Hoque)',
      url: c.source_url || '', url2: c.source_url_2 || '', type: 'Jachai fact-check record',
      date: c.date_investigated || '', accessed: c.date_accessed || '', topics: c.category || '', group: 'Jachai fact-check',
      file: 'site/js/data.js (claims)',
      text: `Claim checked: "${c.original_claim}" ${origin} Verdict: ${c.status}. How it was checked: ${c.verification_method} Evidence found: ${c.evidence_summary} Why: ${c.explanation}`,
    });
  }
  for (const n of seed.news) {
    docs.push({
      id: `JFS-${n.news_id}`,
      title: `Jachai correction of a fictional story: ${n.headline}`,
      publisher: 'Jachai fact-check archive (Tariful Hoque)',
      url: '', url2: '', type: 'Jachai corrected story', date: (n.date_generated || '').slice(0, 10), accessed: '', topics: n.category || '', group: 'Jachai fact-check',
      file: 'site/js/data.js (news)',
      text: `Fictional story headline: "${n.headline}". This story is ${n.fictional_label === 'FICTIONAL' ? 'fiction written by an AI for training; it is not real news' : 'labelled ' + n.fictional_label}. What is actually true: ${n.corrected_summary} What was corrected: ${n.corrections_note} Misinformation techniques used: ${n.misinformation_techniques}.`,
    });
  }
  const rules = seed.meta.verdictRules;
  docs.push({
    id: 'JM-001', title: 'How Jachai decides a verdict (Jachai method)', publisher: 'Jachai fact-check archive (Tariful Hoque)', url: '', url2: '',
    type: 'Jachai method', date: '2026-11-03', accessed: '', topics: 'verdict rules, evidence score, high-risk claims', group: 'Jachai fact-check', file: 'site/js/data.js (meta)',
    text: `Jachai gives every claim one of four verdicts. Verified: ${rules.Verified} False: ${rules.False} Misleading: ${rules.Misleading} Unverifiable: ${rules.Unverifiable}\n\nHigh-risk rule: ${seed.meta.highRiskRule} The evidence score (out of 100) measures how strong the evidence is, not how likely the claim is to be true; 85-100 is strong, 70-84 adequate, 50-69 weak and below 50 insufficient.`,
  });
  return docs;
}

/* ---------------- 2. Cleaning ---------------- */

/** Normalises text: Unicode form, quotes and dashes, invisible characters, spaces. Keeps paragraph breaks. */
export function cleanText(t) {
  return String(t)
    .normalize('NFKC')
    .replace(/[​-‍﻿­]/g, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, ' - ')
    .replace(/https?:\/\/\S+/g, '') // links live in metadata, not in the searchable text
    .split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
}

/* ---------------- 3. Chunking ---------------- */

const words = (s) => s.split(/\s+/).filter(Boolean).length;
const sentences = (p) => p.match(/[^.!?]+(?:[.!?]+["')]?|$)/g).map((s) => s.trim()).filter(Boolean);

/**
 * Paragraph-aware chunking. Short paragraphs are joined up to about TARGET_WORDS;
 * a paragraph longer than MAX_WORDS is split on sentence boundaries with one
 * sentence of overlap so a fact cut at the edge still appears whole in one chunk.
 */
export function chunkText(text) {
  const out = [];
  let buf = '';
  const flush = () => { if (buf.trim()) out.push(buf.trim()); buf = ''; };
  for (const para of text.split('\n\n')) {
    if (words(para) > MAX_WORDS) {
      flush();
      let cur = [];
      for (const s of sentences(para)) {
        if (cur.length && words(cur.join(' ') + ' ' + s) > TARGET_WORDS) { out.push(cur.join(' ')); cur = [cur[cur.length - 1]]; }
        cur.push(s);
      }
      if (cur.length) out.push(cur.join(' '));
    } else if (words(buf + ' ' + para) > MAX_WORDS) { flush(); buf = para; } else { buf = buf ? `${buf}\n\n${para}` : para; }
  }
  flush();
  return out;
}

/* ---------------- 4. Embedding ---------------- */

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const normalise = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => Math.round((x / n) * 1e6) / 1e6); };

async function embedBatch(key, items) {
  const body = { requests: items.map((c) => ({ model: `models/${EMBED_MODEL}`, content: { parts: [{ text: c.text }] }, taskType: 'RETRIEVAL_DOCUMENT', title: c.title, outputDimensionality: EMBED_DIMS })) };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data.embeddings.map((e) => normalise(e.values));
    console.log(`  batch failed: HTTP ${res.status} ${data?.error?.status || ''} (attempt ${attempt})`);
    if (res.status !== 429 && res.status < 500) throw new Error(`Embedding failed: HTTP ${res.status} ${data?.error?.message || ''}`);
    await new Promise((r) => setTimeout(r, 20000 * attempt));
  }
  throw new Error('Embedding failed after 3 attempts');
}

/* ---------------- main ---------------- */

async function main() {
  const t0 = Date.now();
  const files = readdirSync(DOCS_DIR).filter((f) => f.endsWith('.md')).sort();
  const loaded = [...files.map(parseDoc), ...loadJachaiRecords()];

  // Clean + remove empty or duplicate documents
  const seen = new Set();
  const removed = [];
  const docs = [];
  for (const d of loaded) {
    const text = cleanText(d.text);
    const h = sha(text.toLowerCase());
    if (words(text) < 12) { removed.push({ id: d.id, reason: 'too short after cleaning' }); continue; }
    if (seen.has(h)) { removed.push({ id: d.id, reason: 'duplicate text' }); continue; }
    seen.add(h);
    docs.push({ ...d, text, words: words(text) });
  }

  // Chunk
  const chunks = [];
  for (const d of docs) {
    chunkText(d.text).forEach((text, i, all) => chunks.push({
      id: `${d.id}#${i + 1}`, doc_id: d.id, part: `${i + 1}/${all.length}`, title: d.title, publisher: d.publisher,
      url: d.url, url2: d.url2, type: d.type, group: d.group, date: d.date, text, words: words(text), hash: sha(`${d.title}\n${text}`),
    }));
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'documents.json'), JSON.stringify(docs, null, 1));
  writeFileSync(join(OUT_DIR, 'chunks.json'), JSON.stringify(chunks, null, 1));
  const wc = chunks.map((c) => c.words);
  const log = {
    built_at: new Date().toISOString(), documents_loaded: loaded.length, documents_kept: docs.length, removed,
    reference_documents: docs.filter((d) => d.group === 'Reference document').length,
    jachai_records: docs.filter((d) => d.group === 'Jachai fact-check').length,
    chunks: chunks.length, chunk_words: { min: Math.min(...wc), max: Math.max(...wc), avg: Math.round(wc.reduce((a, b) => a + b, 0) / wc.length) },
    total_words: docs.reduce((a, d) => a + d.words, 0),
  };
  console.log(`Loaded ${loaded.length} documents, kept ${docs.length}, ${chunks.length} chunks (avg ${log.chunk_words.avg} words).`);

  // Public catalogue for the site (no vectors)
  mkdirSync(dirname(PUBLIC), { recursive: true });
  writeFileSync(PUBLIC, JSON.stringify({
    built_at: log.built_at, embed_model: EMBED_MODEL, dims: EMBED_DIMS,
    documents: docs.map(({ text, file, ...d }) => ({ ...d, chunks: chunks.filter((c) => c.doc_id === d.id).length })),
    chunks: chunks.map(({ hash, ...c }) => c),
  }));

  if (process.argv.includes('--embed')) {
    if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY is missing: add it to .env first.');
    const old = existsSync(STORE) ? JSON.parse(readFileSync(STORE, 'utf8').replace(/^[\s\S]*?export default /, '').replace(/;\s*$/, '')) : null;
    const reuse = new Map(old && old.model === EMBED_MODEL && old.dims === EMBED_DIMS ? old.chunks.map((c) => [c.hash, c.v]) : []);
    const todo = chunks.filter((c) => !reuse.has(c.hash));
    console.log(`Embedding ${todo.length} new chunks with ${EMBED_MODEL} (${chunks.length - todo.length} reused)...`);
    const te = Date.now();
    let calls = 0;
    for (let i = 0; i < todo.length; i += BATCH) {
      const part = todo.slice(i, i + BATCH);
      const vecs = await embedBatch(key, part);
      calls++;
      part.forEach((c, j) => reuse.set(c.hash, vecs[j]));
      console.log(`  ${Math.min(i + BATCH, todo.length)}/${todo.length}`);
      if (i + BATCH < todo.length) await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    const store = { model: EMBED_MODEL, dims: EMBED_DIMS, task: 'RETRIEVAL_DOCUMENT', built_at: log.built_at, chunks: chunks.map((c) => ({ ...c, v: reuse.get(c.hash) })) };
    mkdirSync(dirname(STORE), { recursive: true });
    writeFileSync(STORE, `/* Generated by knowledge_base/build-knowledge-base.mjs. Do not edit by hand. */\nexport default ${JSON.stringify(store)};\n`);
    log.embedding = { model: EMBED_MODEL, dims: EMBED_DIMS, new_chunks: todo.length, reused: chunks.length - todo.length, api_calls: calls, seconds: Math.round((Date.now() - te) / 100) / 10 };
    console.log(`Vector store written: ${chunks.length} vectors x ${EMBED_DIMS} dims, ${calls} API calls.`);
  }
  log.seconds = Math.round((Date.now() - t0) / 100) / 10;
  writeFileSync(join(OUT_DIR, 'build-log.json'), JSON.stringify(log, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
