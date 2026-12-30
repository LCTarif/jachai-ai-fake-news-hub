/* Data layer. The seed in data.js is copied into the browser database on first load.
   Every module reads and writes through this file, so another backend could replace it later. */
(function () {
  const KEY = 'jachai:v1:db';
  const TABLES = ['claims', 'news', 'sources', 'bias', 'comparisons'];
  const seed = window.JACHAI_SEED;
  let db = null;
  let memoryOnly = false;

  function fresh() {
    const d = { seedVersion: seed.meta.seedVersion };
    TABLES.forEach((t) => { d[t] = JSON.parse(JSON.stringify(seed[t] || [])); });
    d.audit = [];
    return d;
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.seedVersion === seed.meta.seedVersion) return parsed;
      }
    } catch (e) { memoryOnly = true; }
    return fresh();
  }
  function save() {
    if (memoryOnly) return;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { memoryOnly = true; }
  }
  /** SQA BUG-09: another tab may have saved since this page loaded, so every change starts from the stored copy. */
  function sync() {
    if (memoryOnly) return;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { const parsed = JSON.parse(raw); if (parsed.seedVersion === seed.meta.seedVersion) db = parsed; }
    } catch (e) { /* keep the copy in memory */ }
  }
  const listeners = [];
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    sync();
    listeners.forEach((fn) => fn());
  });
  const pad = (n) => String(n).padStart(3, '0');
  function nextId(table, prefix, field) {
    const max = db[table].reduce((m, r) => {
      const n = parseInt(String(r[field]).replace(prefix + '-', ''), 10);
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);
    return `${prefix}-${pad(max + 1)}`;
  }
  const today = () => new Date().toLocaleDateString('en-CA');
  const nowStamp = () => { const d = new Date(); return `${today()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  const SCORE_KEYS = ['score_factual', 'score_source', 'score_statistical', 'score_contextual', 'score_bias', 'score_recency', 'score_evidence'];
  const SCORE_MAX = { score_factual: 25, score_source: 20, score_statistical: 15, score_contextual: 15, score_bias: 10, score_recency: 5, score_evidence: 10 };

  /** Sum of the seven criteria, each clamped to its maximum. */
  function scoreTotal(c) {
    return SCORE_KEYS.reduce((sum, k) => sum + Math.min(Math.max(Number(c[k]) || 0, 0), SCORE_MAX[k]), 0);
  }
  /** Interpretation band for a total score. It describes evidence strength only. */
  function band(total) {
    if (total >= 85) return 'Strong verification';
    if (total >= 70) return 'Adequate verification';
    if (total >= 50) return 'Weak or partial verification';
    return 'Insufficient verification';
  }
  /** Week 13: claims that came from the ML Check page. The model only gives a signal, so a person must decide. */
  const ML_ORIGIN = 'ML Check';
  /** Approval gate. Returns a list of reasons a status cannot be used yet. */
  function gate(c, status) {
    const problems = [];
    if (status === 'Pending') return problems;
    if (!String(c.verification_method || '').trim()) problems.push('Record the verification method.');
    if (!String(c.evidence_summary || '').trim()) problems.push('Record the evidence found.');
    if (status !== 'Unverifiable' && !/^https?:\/\//i.test(String(c.source_url || ''))) problems.push('A source URL is required for this verdict.');
    if (c.origin === ML_ORIGIN && !String(c.reviewer || '').trim()) problems.push('This claim came from the ML Check. Write the reviewer name: a person must make this decision.');
    if (status === 'Verified' && c.risk_level === 'High') {
      if (scoreTotal(c) < 85) problems.push('High-risk claim: Verified needs a score of at least 85.');
      if (c.primary_source !== 'Yes') problems.push('High-risk claim: Verified needs a primary or official source.');
      if (c.second_check !== 'Yes') problems.push('High-risk claim: Verified needs a second independent source or reviewer.');
    }
    return problems;
  }

  /** Text fields each table must have for the pages to show it. */
  const REQUIRED = {
    claims: ['claim_id', 'original_claim', 'status'], news: ['news_id', 'headline'], sources: ['source_id', 'title'],
    bias: ['bias_id', 'question_id', 'ai_tool'], comparisons: ['comparison_id', 'ai_tool'],
  };

  const api = {
    TABLES, SCORE_KEYS, SCORE_MAX, scoreTotal, band, gate, today, nowStamp,
    meta: seed.meta, prompts: seed.prompts || [], responses: seed.responses || {},
    all: (t) => db[t],
    claim: (id) => db.claims.find((c) => c.claim_id === id),
    audit: () => db.audit,
    isMemoryOnly: () => memoryOnly,
    /** Runs fn when another tab changes the database. */
    onExternalChange: (fn) => listeners.push(fn),
    addClaim(fields) {
      sync();
      const row = Object.assign({
        claim_id: nextId('claims', 'CLM', 'claim_id'), date_submitted: today(), status: 'Pending', risk_level: 'Standard',
        hallucination_type: '', verification_method: '', evidence_summary: '', source_url: '', source_url_2: '', date_accessed: '', explanation: '',
        primary_source: 'No', second_check: 'No', reviewer: '', date_investigated: '', time_investigated: '',
        score_factual: 0, score_source: 0, score_statistical: 0, score_contextual: 0, score_bias: 0, score_recency: 0, score_evidence: 0, score_total: 0,
      }, fields);
      // The ML model never sets a verdict: whatever the caller sends, the file starts as Pending with no score and no reviewer.
      if (row.origin === ML_ORIGIN) { Object.assign(row, { status: 'Pending', reviewer: '', score_total: 0 }); SCORE_KEYS.forEach((k) => { row[k] = 0; }); }
      db.claims.unshift(row);
      db.audit.unshift({ at: nowStamp(), what: `Claim ${row.claim_id} submitted` });
      save();
      return row;
    },
    updateClaim(id, fields) {
      sync();
      const c = api.claim(id);
      const before = c.status;
      if (c.origin === ML_ORIGIN) {
        const next = Object.assign({}, c, fields, { origin: ML_ORIGIN });
        const problems = gate(next, next.status);
        if (problems.length) throw new Error(problems.join(' '));
        fields = Object.assign({}, fields, { origin: ML_ORIGIN });
      }
      Object.assign(c, fields);
      c.score_total = scoreTotal(c);
      if (fields.status && fields.status !== 'Pending' && (before === 'Pending' || !c.date_investigated)) {
        c.date_investigated = today();
        c.time_investigated = nowStamp();
      }
      db.audit.unshift({ at: nowStamp(), what: before === c.status ? `Claim ${id} updated` : `Claim ${id} moved from ${before} to ${c.status}` });
      save();
      return c;
    },
    removeRow(table, field, id) {
      sync();
      db[table] = db[table].filter((r) => r[field] !== id);
      db.audit.unshift({ at: nowStamp(), what: `${id} deleted` });
      save();
    },
    addSource(fields) {
      sync();
      const row = Object.assign({ source_id: nextId('sources', 'SRC', 'source_id'), date_checked: today() }, fields);
      db.sources.unshift(row);
      db.audit.unshift({ at: nowStamp(), what: `Source ${row.source_id} recorded as ${row.citation_status}` });
      save();
      return row;
    },
    addComparison(fields) {
      sync();
      const row = Object.assign({ comparison_id: nextId('comparisons', 'CMP', 'comparison_id'), date_recorded: today() }, fields);
      db.comparisons.unshift(row);
      db.audit.unshift({ at: nowStamp(), what: `Comparison ${row.comparison_id} recorded` });
      save();
      return row;
    },
    addBias(fields) {
      sync();
      const row = Object.assign({ bias_id: nextId('bias', 'BIAS', 'bias_id') }, fields);
      db.bias.unshift(row);
      db.audit.unshift({ at: nowStamp(), what: `Bias entry ${row.bias_id} recorded` });
      save();
      return row;
    },
    addNews(fields) {
      sync();
      const row = Object.assign({ news_id: nextId('news', 'NEWS', 'news_id'), fictional_label: 'FICTIONAL', investigation_status: 'Pending' }, fields);
      db.news.unshift(row);
      db.audit.unshift({ at: nowStamp(), what: `Story ${row.news_id} filed` });
      save();
      return row;
    },
    testRowCount: () => TABLES.reduce((n, t) => n + db[t].filter((r) => r.is_test).length, 0),
    purgeTestRows() {
      sync();
      let n = 0;
      TABLES.forEach((t) => { const before = db[t].length; db[t] = db[t].filter((r) => !r.is_test); n += before - db[t].length; });
      db.audit.unshift({ at: nowStamp(), what: `${n} TEST rows removed` });
      save();
      return n;
    },
    reset() { db = fresh(); save(); },
    exportJson() { return JSON.stringify(db, null, 2); },
    importJson(text) {
      let parsed;
      try { parsed = JSON.parse(text); } catch (e) { throw new Error('This file is not valid JSON.'); }
      if (!parsed || !TABLES.every((t) => Array.isArray(parsed[t]))) throw new Error('This file does not contain the five Jachai tables.');
      // SQA BUG-08: every record must have the fields the pages read, with the right type.
      for (const t of TABLES) {
        for (let i = 0; i < parsed[t].length; i++) {
          const row = parsed[t][i];
          if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`Import refused: row ${i + 1} of ${t} is not a record.`);
          const missing = REQUIRED[t].filter((k) => typeof row[k] !== 'string' || !row[k].trim());
          if (missing.length) throw new Error(`Import refused: row ${i + 1} of ${t} has no ${missing.join(', ')}. Nothing was changed.`);
        }
      }
      parsed.seedVersion = seed.meta.seedVersion;
      parsed.audit = parsed.audit || [];
      // Week 13 SQA: a claim from the ML Check with a verdict but no person or evidence goes back to Pending. The rest of the file is kept.
      let setPending = 0;
      parsed.claims.forEach((c) => { if (c.origin === ML_ORIGIN && gate(c, c.status).length) { c.status = 'Pending'; setPending++; } });
      db = parsed;
      save();
      return { setPending };
    },
    toCsv(table) {
      const rows = db[table];
      if (!rows.length) return '';
      const cols = [...rows.reduce((s, r) => { Object.keys(r).forEach((k) => s.add(k)); return s; }, new Set())];
      // SQA BUG-07: a cell that starts with = + - @ or a tab / carriage return gets a leading apostrophe, so a spreadsheet shows it as text.
      const esc = (v) => { let x = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`; return `"${x.replace(/"/g, '""')}"`; };
      return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
    },
  };
  db = load();
  window.Store = api;
})();
