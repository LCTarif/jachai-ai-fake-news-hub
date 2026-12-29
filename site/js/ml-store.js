/* History of ML checks (Week 13). It has its own storage key, so the Jachai database and old backup files stay as they are. */
(function (root) {
  'use strict';
  const KEY = 'jachai:v1:ml-history';
  // 4,000 characters hold more than the 300 words the model reads, so a saved text always gives the same answer again.
  const MAX_ROWS = 300, MAX_TEXT = 4000, SIMILAR = 0.8;
  const LABELS = ['Real', 'Fake', 'Uncertain'];
  const REASONS = ['Satire or joke', 'Old news', 'Misleading headline', 'Opinion or casual style', 'False claim in formal style', 'Unfamiliar topic or source', 'Text too short', 'Other'];
  const keyOf = (t) => String(t).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  /** A short number that stands for the whole text (cyrb53). */
  function fingerprint(text) {
    const s = keyOf(text);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return `${s.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
  }
  const wordSet = (t) => new Set(String(t).normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1));
  function likeness(a, b) {
    if (a.size < 5 || b.size < 5) return 0;
    let same = 0;
    a.forEach((w) => { if (b.has(w)) same++; });
    return same / (a.size + b.size - same);
  }
  const good = (r) => r && typeof r === 'object' && typeof r.id === 'string' && LABELS.includes(r.label) && Number.isFinite(r.score) && typeof r.text === 'string';

  function create(storage, now) {
    let memory = [], memoryOnly = false;
    function read() {
      if (memoryOnly) return memory;
      try {
        const rows = JSON.parse(storage.getItem(KEY) || '[]');
        // Anything damaged is left out, so the page always opens.
        return (Array.isArray(rows) ? rows : []).filter(good).map((r) => Object.assign({ headline: '', links: [], times: 1, warnings: [], pushes: [], ai: null, evidence: null, review: null, claim_id: '' }, r, { links: Array.isArray(r.links) ? r.links : [] }));
      } catch (e) { return memory; }
    }
    function write(rows) {
      memory = rows;
      if (memoryOnly) return;
      try { storage.setItem(KEY, JSON.stringify(rows)); } catch (e) { memoryOnly = true; }
    }
    const api = {
      KEY, LABELS, REASONS, MAX_ROWS, all: read, isMemoryOnly: () => memoryOnly,
      get: (id) => read().find((r) => r.id === id) || null,
      /** What we already know about this text, before it is saved. */
      seen(headline, text) {
        const rows = read(), mark = fingerprint(`${headline} ${String(text).slice(0, MAX_TEXT)}`), old = rows.find((r) => r.mark === mark);
        const set = wordSet(`${headline} ${String(text).slice(0, MAX_TEXT)}`);
        const near = old ? null : rows.map((r) => [r, likeness(set, wordSet(`${r.headline} ${r.text}`))]).filter((x) => x[1] >= SIMILAR).sort((a, b) => b[1] - a[1])[0];
        return { mark, times: old ? old.times + 1 : 1, first: old ? old.at : now(), similar: near ? near[0].id : '' };
      },
      /** Adds a check. The same text updates its old row and keeps the human review. Returns { row, dropped }. */
      add(headline, text, result) {
        const rows = read(), seen = api.seen(headline, text);
        const old = rows.find((r) => r.mark === seen.mark);
        let row, dropped = '';
        if (old) {
          row = Object.assign(old, result, { times: old.times + 1, last_at: now() });
          rows.splice(rows.indexOf(old), 1);
        } else {
          const max = rows.reduce((m, r) => Math.max(m, Number(r.id.replace('ML-', '')) || 0), 0);
          row = Object.assign({ id: `ML-${String(max + 1).padStart(3, '0')}`, at: now(), last_at: now(), times: 1, mark: seen.mark, similar: seen.similar, headline: String(headline).slice(0, 500), text: String(text).slice(0, MAX_TEXT), cut: String(text).length > MAX_TEXT, links: [], ai: null, evidence: null, review: null, claim_id: '' }, result);
        }
        rows.unshift(row);
        if (rows.length > MAX_ROWS) {
          // The oldest row without a human review goes first.
          let i = rows.length - 1;
          while (i > 0 && rows[i].review) i--;
          dropped = rows.splice(i || rows.length - 1, 1)[0].id;
        }
        write(rows);
        return { row, dropped };
      },
      update(id, fields) {
        const rows = read(), row = rows.find((r) => r.id === id);
        if (!row) return null;
        Object.assign(row, fields);
        write(rows);
        return row;
      },
      /** The human review of the model's answer. It is not a verdict on the claim. */
      review(id, v) {
        const row = api.get(id), problems = [];
        if (!row) return { problems: ['This check is no longer in the history.'] };
        const reviewer = String(v.reviewer || '').trim(), note = String(v.note || '').trim();
        if (!LABELS.includes(v.label)) problems.push('Choose your own label.');
        if (!reviewer) problems.push('Write your name.');
        if (LABELS.includes(v.label) && v.label !== row.label && !note) problems.push('You changed the label. Write a short note that says why.');
        if (problems.length) return { problems };
        const agrees = v.label === row.label;
        return { problems, row: api.update(id, { review: { label: v.label, model_label: row.label, agrees, reviewer: reviewer.slice(0, 80), note: note.slice(0, 1000), reason: agrees ? '' : (REASONS.includes(v.reason) ? v.reason : 'Other'), at: now() } }) };
      },
      addLink(id, url, note) {
        const row = api.get(id), u = String(url || '').trim(), n = String(note || '').trim();
        if (!row) return { problems: ['This check is no longer in the history.'] };
        const problems = [];
        let ok = false;
        try { ok = /^https?:$/.test(new URL(u).protocol) && /\./.test(new URL(u).hostname); } catch (e) { ok = false; }
        if (!ok) problems.push('Paste a full link that starts with http:// or https://.');
        if (!n) problems.push('Write what this page shows.');
        if (row.links.some((l) => l.url === u)) problems.push('This link is already in the list.');
        if (row.links.length >= 10) problems.push('A check can hold up to 10 links.');
        if (problems.length) return { problems };
        return { problems, row: api.update(id, { links: [...row.links, { url: u, note: n.slice(0, 500), at: now() }] }) };
      },
      clear() { write([]); },
      /** How often people agreed with the model, from the saved reviews. */
      agreement() {
        const done = read().filter((r) => r.review && LABELS.includes(r.review.label));
        const label = (r) => r.review.model_label || r.label;
        const matrix = LABELS.map((m) => LABELS.map((h) => done.filter((r) => label(r) === m && r.review.label === h).length));
        const reasons = REASONS.map((x) => [x, done.filter((r) => !r.review.agrees && r.review.reason === x).length]).filter((x) => x[1]);
        const agree = done.filter((r) => r.review.agrees).length;
        return { checks: read().length, reviewed: done.length, agree, matrix, reasons };
      },
      exportJson: () => JSON.stringify({ type: 'jachai-ml-history', exported_at: now(), note: 'Model labels are not verdicts.', rows: read() }, null, 2),
      exportCsv() {
        const cols = ['id', 'first_checked', 'last_checked', 'times', 'language', 'headline', 'text', 'text_was_cut', 'words', 'known_words', 'model_label', 'fake_score', 'why_uncertain', 'warnings', 'ai_label', 'ai_confidence', 'evidence_answer', 'evidence_links', 'human_label', 'agrees_with_model', 'reason', 'reviewer', 'review_note', 'reviewed_at', 'claim_id'];
        // The same rule as store.js: a cell that starts like a formula gets an apostrophe.
        const esc = (v) => { let x = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`; return `"${x.replace(/"/g, '""')}"`; };
        const rows = read().map((r) => [r.id, r.at, r.last_at, r.times, r.lang, r.headline, r.text, r.cut ? 'yes' : 'no', r.words, r.known, r.label, r.score, r.why, r.warnings.map((w) => w.code).join('; '), r.ai ? r.ai.label : '', r.ai ? r.ai.confidence : '', r.evidence ? r.evidence.label : '', r.links.map((l) => l.url).join(' ; '), r.review ? r.review.label : '', r.review ? (r.review.agrees ? 'yes' : 'no') : '', r.review ? r.review.reason : '', r.review ? r.review.reviewer : '', r.review ? r.review.note : '', r.review ? r.review.at : '', r.claim_id]);
        // The first character marks the file as UTF-8, so Excel shows Bangla correctly.
        return `\ufeff${[cols.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n')}`;
      },
    };
    return api;
  }
  const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  root.JachaiMlStore = { create, fingerprint, KEY };
  if (root.document) {
    let store = null;
    try { store = root.localStorage; } catch (e) { store = { getItem() { throw e; }, setItem() { throw e; } }; }
    root.MlHistory = create(store, stamp);
  }
})(globalThis);
