/**
 * Jachai RAG Evidence Checker: POST /api/rag-check { "claim": "..." }
 *
 * 1. Embeds the claim with the free Gemini embedding model (taskType RETRIEVAL_QUERY).
 * 2. Finds the closest chunks in Jachai's knowledge base (vector store built by knowledge_base/build-knowledge-base.mjs).
 *    If the embedding call fails or the free limit is reached, it falls back to keyword (BM25) search.
 * 3. If nothing relevant is found, it says so and does NOT call the generation model (saves free quota).
 * 4. Otherwise it gives the chunks to Gemini, asks for an answer that cites them, and checks every citation.
 *
 * The API key stays on the server (GEMINI_API_KEY). The response lists exactly what was retrieved.
 */
import {
  TOP_K, MIN_SCORE, KEYWORD_MIN_SCORE, GREY_MIN, vectorSearch, keywordSearch, selectContext, SYSTEM_PROMPT, RESPONSE_SCHEMA,
  buildUserPrompt, cleanClaim, checkRagAnswer, greyZoneContext,
} from '../rag/rag-core.mjs';
import { json, checkRequest, clientIp, createLimiter, createSharedLimiter, createCache, hasText, maskPersonal } from '../lib/guard.mjs';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEN_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const MIN_CHARS = 8;
const MAX_CHARS = 1000;
const EMBED_TIMEOUT_MS = 8000;
const GEN_TIMEOUT_MS = 20000;
const PER_MINUTE = Number(process.env.RAG_PER_MINUTE || 6); // per visitor IP, per running instance
const PER_DAY = Number(process.env.RAG_PER_DAY || 60);
const DAILY_CAP = Number(process.env.RAG_DAILY_CAP || 300); // checks per day for one running instance
const RETRY_PAUSE_MS = 1500;
const RETRY_BEFORE_MS = 9000; // retry only if the request is younger than this

let storePromise = null;
const loadStore = () => (storePromise ||= import('../rag/vector-store.mjs').then((m) => m.default));
function geminiError(status, message, step) {
  if (status === 429) return { status: 429, code: 'RATE_LIMIT', error: `The free Gemini limit was reached during the ${step} step. Please wait about a minute and try again.` };
  if (status === 400 && /api key/i.test(message || '')) return { status: 502, code: 'KEY_INVALID', error: 'The AI service rejected the server\'s API key. The site owner needs to check it.' };
  if (status === 401 || status === 403) return { status: 502, code: 'KEY_REJECTED', error: 'The AI service refused access. The site owner needs to check the API key.' };
  if (status === 404) return { status: 502, code: 'MODEL_NOT_FOUND', error: 'The AI model name was not found. The site owner needs to check the model setting.' };
  if (status >= 500) return { status: 503, code: 'AI_UNAVAILABLE', error: 'The AI service is busy or down right now. Please try again later.' };
  return { status: 502, code: 'AI_ERROR', error: `Unexpected AI service response (${status}).` };
}

async function callGemini(path, payload, key, timeoutMs, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${API_BASE}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(payload), signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: err.name === 'AbortError' ? 504 : 503, data: null, network: err.name === 'AbortError' ? 'timeout' : 'network error' };
  } finally {
    clearTimeout(timer);
  }
}

const show = (r, i, used) => ({
  sid: used ? `S${i + 1}` : null, chunk_id: r.chunk.id, doc_id: r.chunk.doc_id, part: r.chunk.part, title: r.chunk.title, publisher: r.chunk.publisher,
  type: r.chunk.type, group: r.chunk.group, date: r.chunk.date, url: r.chunk.url, url2: r.chunk.url2, score: Math.round(r.score * 1000) / 1000, text: r.chunk.text, used_as_context: used,
});

/** Factory so tests can pass a small store and a fake fetch. */
export function createHandler({ getStore = loadStore, fetchImpl = (...a) => fetch(...a), env = process.env } = {}) {
  const limits = { perMinute: PER_MINUTE, perDay: PER_DAY, dailyCap: DAILY_CAP };
  const limit = createLimiter(limits);
  const sharedLimit = createSharedLimiter({ name: 'rag', ...limits, env });
  const cache = createCache({ ttlMs: Number(env.RAG_CACHE_MS ?? 3600000) });
  return async function handler(req) {
    // SQA BUG-26: an Origin such as "null" is refused with 403 instead of crashing the function.
    const refused = checkRequest(req);
    if (refused) return refused;

    let body;
    try { body = await req.json(); } catch { return json(400, { ok: false, code: 'BAD_JSON', error: 'The request body is not valid JSON.' }); }
    if (body?.claim !== undefined && typeof body.claim !== 'string') return json(400, { ok: false, code: 'BAD_TYPE', error: 'claim must be text.' });
    const cleaned = cleanClaim(body?.claim);
    // Week 12 R-08: invisible or punctuation-only text never reaches Gemini.
    if (!cleaned || !hasText(cleaned)) return json(400, { ok: false, code: 'EMPTY', error: 'Please enter a claim or headline first.' });
    // Week 12 R-07: phone numbers, emails and ID numbers are hidden before the embedding and answer calls.
    const { text: claim, masked } = maskPersonal(cleaned);
    if (!claim) return json(400, { ok: false, code: 'EMPTY', error: 'Please enter a claim or headline first.' });
    if (claim.length < MIN_CHARS) return json(400, { ok: false, code: 'TOO_SHORT', error: 'The claim is too short to check. Write at least a short sentence.' });
    if (claim.length > MAX_CHARS) return json(413, { ok: false, code: 'TOO_LONG', error: `The claim is ${claim.length} characters. The limit is ${MAX_CHARS}. Paste only the main claim.` });

    const key = env.GEMINI_API_KEY;
    if (!key) return json(500, { ok: false, code: 'NO_KEY', error: 'The server has no API key configured. The site owner needs to add GEMINI_API_KEY.' });

    const cached = cache.get(claim);
    if (cached) return json(200, { ...cached, cached: true });
    // SQA BUG-27: the limit is counted only after the input checks, so refused claims are free.
    const ip = clientIp(req);
    const limited = limit(ip) || await sharedLimit(ip);
    if (limited) return json(429, { ok: false, ...limited });

    const store = await getStore();
    const t0 = Date.now();
    const timings = {};
    let apiCalls = 0;
    let mode = 'vector';
    let fallbackReason = '';

    // 1. Embed the claim
    let results;
    const emb = await callGemini(`models/${store.model}:embedContent`, {
      model: `models/${store.model}`, content: { parts: [{ text: claim }] }, taskType: 'RETRIEVAL_QUERY', outputDimensionality: store.dims,
    }, key, EMBED_TIMEOUT_MS, fetchImpl);
    apiCalls++;
    timings.embed_ms = Date.now() - t0;
    const t1 = Date.now();
    if (emb.ok && Array.isArray(emb.data?.embedding?.values)) {
      const v = emb.data.embedding.values;
      const n = Math.hypot(...v) || 1;
      results = vectorSearch(store, v.map((x) => x / n), TOP_K);
    } else {
      if ([401, 403].includes(emb.status) || (emb.status === 400 && /api key/i.test(emb.data?.error?.message || ''))) {
        const m = geminiError(emb.status, emb.data?.error?.message, 'embedding');
        return json(m.status, { ok: false, code: m.code, error: m.error, step: 'embedding' });
      }
      mode = 'keyword-fallback';
      fallbackReason = emb.network || `embedding API HTTP ${emb.status}`;
      console.error(`[rag-check] embedding failed (${fallbackReason}); using keyword search`);
      results = keywordSearch(store, claim, TOP_K);
    }
    const minScore = mode === 'vector' ? MIN_SCORE : KEYWORD_MIN_SCORE;
    let context = selectContext(results, { minScore });
    let match = context.length ? 'above threshold' : 'none';
    if (!context.length && mode === 'vector') {
      context = greyZoneContext(results, store, claim);
      if (context.length) match = 'grey zone: vector and keyword search agree';
    }
    timings.search_ms = Date.now() - t1;

    const meta = {
      mode, match, fallback_reason: fallbackReason, min_score: minScore, grey_min: mode === 'vector' ? GREY_MIN : null, embed_model: store.model, gen_model: GEN_MODEL,
      knowledge_base: { chunks: store.chunks.length, documents: new Set(store.chunks.map((c) => c.doc_id)).size, built_at: store.built_at },
    };
    const retrieved = results.map((r) => show(r, context.indexOf(r), context.includes(r)));

    // 2. Nothing relevant: answer honestly without spending a generation call
    if (!context.length) {
      timings.total_ms = Date.now() - t0;
      // SQA BUG-28: no verdict was made, so the label says so (it was "Suspicious" before).
      const notFound = {
        ok: true, grounded: false, claim,
        result: {
          label: 'Not in knowledge base', confidence: null, band: 'None',
          answer: 'Jachai\'s knowledge base has no document that is close enough to this claim, so it cannot be checked against sources here. No grounded answer was generated.',
          reasons: [`The best match scored ${results[0] ? results[0].score.toFixed(2) : '0'}, below the ${minScore} needed to count as relevant${mode === 'vector' ? ', and keyword search did not point to the same document' : ''}.`],
          sources_used: [], missing_information: 'The knowledge base does not cover this topic. Check official or fact-checking sources directly.',
        },
        validation_problems: [], masked, retrieved, ...meta, api_calls: apiCalls, timings, usage: null, analysed_at: new Date().toISOString(),
      };
      if (mode === 'vector') cache.set(claim, notFound);
      return json(200, notFound);
    }

    // 3. Generate an answer from the retrieved chunks
    const t2 = Date.now();
    const genPayload = {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: buildUserPrompt(claim, context) }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 900, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
    };
    let gen = await callGemini(`models/${encodeURIComponent(GEN_MODEL)}:generateContent`, genPayload, key, GEN_TIMEOUT_MS, fetchImpl);
    apiCalls++;
    // One retry after a short pause when Gemini is busy (5xx) or the network drops, if time is left.
    // Added after a real 503 in the Week 11 live tests (TC07). A 429 or a timeout is not retried.
    let retried = false;
    if (!gen.ok && gen.network !== 'timeout' && gen.status >= 500 && Date.now() - t0 < RETRY_BEFORE_MS) {
      console.error(`[rag-check] answer attempt 1 failed: ${gen.network || `HTTP ${gen.status}`}; retrying once`);
      await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
      gen = await callGemini(`models/${encodeURIComponent(GEN_MODEL)}:generateContent`, genPayload, key, GEN_TIMEOUT_MS, fetchImpl);
      apiCalls++;
      retried = true;
    }
    meta.generation_retried = retried;
    timings.generate_ms = Date.now() - t2;
    timings.total_ms = Date.now() - t0;
    if (!gen.ok) {
      const m = gen.network ? { status: gen.status, code: gen.network === 'timeout' ? 'TIMEOUT' : 'NETWORK', error: 'The AI did not answer in time. The retrieved sources are shown below.' } : geminiError(gen.status, gen.data?.error?.message, 'answer');
      return json(m.status, { ok: false, code: m.code, error: m.error, step: 'generation', retrieved, ...meta, api_calls: apiCalls, timings });
    }
    const cand = gen.data?.candidates?.[0];
    const text = (cand?.content?.parts || []).map((p) => p.text || '').join('').trim();
    let parsed;
    try { parsed = JSON.parse(text); } catch {
      return json(502, { ok: false, code: 'BAD_AI_JSON', error: 'The AI answer was not valid JSON, so it was not shown.', step: 'generation', retrieved, ...meta, api_calls: apiCalls, timings });
    }
    const { result, problems } = checkRagAnswer(parsed, context.length);
    retrieved.forEach((r) => { r.cited = !!r.sid && result.sources_used.includes(r.sid); });
    const u = gen.data.usageMetadata;
    const answer = {
      ok: true, grounded: true, claim, result, validation_problems: problems, masked, retrieved, ...meta,
      api_calls: apiCalls, timings, finish_reason: cand?.finishReason || '',
      usage: u ? { prompt_tokens: u.promptTokenCount, output_tokens: u.candidatesTokenCount, total_tokens: u.totalTokenCount } : null,
      analysed_at: new Date().toISOString(),
    };
    if (mode === 'vector') cache.set(claim, answer);
    return json(200, answer);
  };
}

export default createHandler();
/** Netlify routing (Vercel uses api/rag-check.js). */
export const config = { path: '/api/rag-check' };
