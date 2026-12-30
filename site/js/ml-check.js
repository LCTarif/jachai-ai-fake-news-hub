/* ML Check page (Week 13): check a text, review the answer, see the history and the test results.
   app.js calls JachaiMl.render(view, helpers). The model runs in the browser. Text leaves the browser only when the visitor presses an AI or evidence button. */
(function () {
  'use strict';
  const E = window.JachaiMlEngine, H = window.MlHistory, S = window.Store;
  const COLOR = { Real: '#15803d', Fake: '#b91c1c', Uncertain: '#64748b', Suspicious: '#d97706' };
  const LEVEL = { high: 'Important', medium: 'Check', info: 'Note' };
  const MAX_CHARS = 20000, AI_MAX = 1500, RAG_MAX = 1000;
  const SAMPLES = [
    ['Bangla claim', '', 'লেবু পানি খেলে তিন দিনে ডেঙ্গু ভালো হয়ে যায়, চিকিৎসকরা এই তথ্য লুকিয়ে রাখছেন। সবাই শেয়ার করুন!!'],
    ['English claim', '', 'NASA confirmed that the Padma Bridge can be seen with the naked eye from the Moon.'],
    ['Banglish', '', 'Ajke theke desher shob school bondho, shorkar notun ghoshona diyeche'],
  ];
  const draft = { headline: '', article: '' };
  const pick = { set: 'external_test_bangla_2025', length: 'full text', filter: 'All' };
  let view = null, U = null, current = '';

  /* ---------- Loading ---------- */
  const files = {};
  // A failed load is forgotten, so the next try starts again.
  const load = (name) => (files[name] ||= fetch(`ml/${name}.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((j) => (name === 'metrics' ? j : E.prepare(j))).catch((err) => { delete files[name]; throw err; }));

  const esc = (v) => U.esc(v);
  // Works on whole numbers, so an exact half always goes up, as in the written report.
  const pct = (x, d = 1) => (x == null ? '-' : `${(d ? Math.round(Math.round(x * 1e4) / 10) / 10 : Math.round(x * 100)).toFixed(d)}%`);
  const tag = (label, big) => `<span class="${big ? 'ai-label' : 'ml-tag'}" data-style="--c:${COLOR[label] || 'var(--ink)'}">${esc(label)}</span>`;
  /** Beside the label, so a cropped screenshot still shows if a person has checked the answer. A review of an older answer does not count. */
  const checked = (r) => (r.review && r.review.model_label === r.label ? `<span class="unchecked ok">Reviewed by a person: ${esc(r.review.label)}</span>` : U.UNCHECKED);
  const langAttr = (t) => (/[\u0980-\u09ff]/.test(t) ? ' lang="bn"' : '');
  const claimText = (row, max) => { const t = row.headline ? `${row.headline}. ${row.text}`.trim() : row.text; return t.slice(0, max); };
  const onPage = (id) => view && document.getElementById('ml-out') && current === id;
  const params = () => new URLSearchParams(location.hash.split('?')[1] || '');

  /* ---------- Shell with three tabs ---------- */
  function render(el, helpers) {
    view = el; U = helpers;
    const p = params(), tab = ['history', 'performance'].includes(p.get('tab')) ? p.get('tab') : 'check';
    view.innerHTML = `
      <div class="head"><div><div class="kicker">ML desk &middot; Week 13</div><h1>ML Check</h1>
      <p class="lede">A trained model reads the writing style of a news text in English or Bangla and says Real, Fake or Uncertain. A person then checks the facts and makes the final call.</p></div></div>
      <nav class="ml-tabs" aria-label="ML Check sections">${[['check', 'Check a text', '#/ml'], ['history', `History (${H.all().length})`, '#/ml?tab=history'], ['performance', 'Model performance', '#/ml?tab=performance']].map(([id, name, href]) => `<a href="${href}"${id === tab ? ' aria-current="page"' : ''}>${name}</a>`).join('')}</nav>
      <div id="ml-tab"></div>`;
    const box = document.getElementById('ml-tab');
    if (tab === 'history') renderHistory(box); else if (tab === 'performance') renderPerformance(box); else renderCheck(box, p.get('id'));
  }

  /* ---------- Check ---------- */
  function renderCheck(box, id) {
    box.innerHTML = `
      <p class="ai-note"><b>This is not proof.</b> The model looks only at words and style. It cannot check facts, dates, images or sources. A high score can still be wrong.</p>
      <form id="ml-form" class="panel" novalidate>
        <label for="ml-head">Headline <span class="muted">(optional)</span></label>
        <input id="ml-head" maxlength="500" autocomplete="off" value="${esc(draft.headline)}">
        <label for="ml-text" data-style="margin-top:12px">Article or claim</label>
        <textarea id="ml-text" class="ml-text" maxlength="${MAX_CHARS}" placeholder="Paste the full article if you have it. Longer text gives a better answer." aria-describedby="ml-count">${esc(draft.article)}</textarea>
        <div class="small muted counter" id="ml-count"></div>
        <div class="ai-samples"><span class="small muted">Try:</span> ${SAMPLES.map(([name], i) => `<button type="button" class="btn small-btn sample-chip" data-ml-sample="${i}">${esc(name)}</button>`).join('')}</div>
        <div class="save-row" data-style="margin-top:12px"><button class="btn primary" id="ml-go" type="submit">Check with the model</button><button class="btn" type="button" id="ml-clear">Clear</button></div>
        <p class="hint" data-style="margin-bottom:0">The check runs in your browser. Your text is not sent anywhere, and it is saved only in this browser's history.</p>
      </form>
      <div id="ml-status" aria-live="polite"></div>
      <div id="ml-out"></div>`;
    const head = document.getElementById('ml-head'), text = document.getElementById('ml-text'), go = document.getElementById('ml-go'), status = document.getElementById('ml-status');
    const count = () => {
      draft.headline = head.value; draft.article = text.value;
      const n = (text.value.match(/\S+/g) || []).length, full = text.value.length >= MAX_CHARS;
      const c = document.getElementById('ml-count');
      c.textContent = full ? `The box is full (${MAX_CHARS} characters). The model reads only the first 300 words, so this is enough.` : `${n} words. The model reads the first 300 words.`;
    };
    head.addEventListener('input', count); text.addEventListener('input', count); count();
    box.querySelectorAll('[data-ml-sample]').forEach((b) => b.addEventListener('click', () => { const s = SAMPLES[b.dataset.mlSample]; head.value = s[1]; text.value = s[2]; count(); text.focus(); }));
    document.getElementById('ml-clear').addEventListener('click', () => { head.value = ''; text.value = ''; count(); current = ''; document.getElementById('ml-out').innerHTML = ''; status.innerHTML = ''; history.replaceState(null, '', '#/ml'); head.focus(); });
    document.getElementById('ml-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const h = head.value.trim(), a = text.value.trim();
      if (!/[\p{L}\p{N}]/u.test(h + a)) { status.innerHTML = '<p class="guard" role="alert">Paste a headline or some text first.</p>'; text.focus(); return; }
      go.disabled = true;
      status.innerHTML = '<div class="panel ai-wait ml-gap"><div class="ai-wait-top" data-style="margin:0"><span class="spin" aria-hidden="true"></span><b>Loading the model</b><span class="muted small">about 2 MB, only the first time</span></div></div>';
      try {
        const lang = E.language(`${h} ${a}`);
        const [model, metrics] = await Promise.all([load(lang), load('metrics')]);
        const result = E.check(E.compose(h, a, model), model);
        const seen = H.seen(h, a), old = H.all().find((r) => r.mark === seen.mark);
        const base = { headline: h, article: a, result, limit: model.known_word_limit, maxWords: model.max_article_words, year: new Date().getFullYear(), facts: { short: metrics.short_new_source[lang] }, history: seen };
        const { row, dropped } = H.add(h, a, {
          lang, model: metrics.models[lang].sha256.slice(0, 8), score: Number(result.score.toFixed(6)), label: result.label, why: result.why, words: result.words, known: Number(result.known.toFixed(4)),
          pushes: result.pushes.map((x) => ({ word: x.word, push: Number(x.push.toFixed(4)) })), cut_offs: result.cut, unknown: result.unknown, short: result.short, limit: model.known_word_limit, facts_short: metrics.short_new_source[lang],
          warnings: E.warnings(Object.assign(base, { ai: old ? old.ai : null })),
        });
        status.innerHTML = '';
        if (dropped) U.toast(`History is full. ${dropped} was removed.`);
        history.replaceState(null, '', `#/ml?id=${row.id}`);
        tabCount();
        if (document.getElementById('ml-out')) { show(row.id); document.getElementById('ml-out').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); document.getElementById('ml-answer').focus({ preventScroll: true }); }
      } catch (err) {
        status.innerHTML = `<p class="guard" role="alert">The model could not start. Check your internet connection and press the button again. <span class="mono small">[${esc(err.message)}]</span></p>`;
      } finally { go.disabled = false; }
    });
    const row = id && H.get(id);
    // A redraw of the same check keeps what the visitor has typed since.
    if (row) { if (current !== row.id || !(draft.headline + draft.article).trim()) { head.value = row.headline; text.value = row.text; count(); } show(row.id); }
    else if (id) status.innerHTML = '<p class="guard" role="alert">This check is no longer in the history of this browser.</p>';
  }
  function tabCount() { const a = document.querySelector('.ml-tabs a[href="#/ml?tab=history"]'); if (a) a.textContent = `History (${H.all().length})`; }

  /** Draws one saved check: the model on the left, the evidence and the person on the right. */
  function show(id) {
    const row = H.get(id), out = document.getElementById('ml-out');
    if (!row || !out) return;
    current = id;
    out.innerHTML = `<div class="ml-grid"><div class="ml-col">${modelCard(row)}${warningCard(row)}${aiCard(row)}</div><div class="ml-col">${evidenceCard(row)}${reviewCard(row)}${deskCard(row)}</div></div>`;
    wire(row);
  }

  function modelCard(r) {
    const color = COLOR[r.label], score = Math.round(r.score * 100);
    const why = { 'too short': 'The text is too short, so the model does not guess.', 'unfamiliar words or language': 'The model does not know enough of these words, so it does not guess.', 'weak score': 'The score is in the middle, so the model does not guess.', 'short, no warning sign': 'No warning sign was found in this short text. This does not mean it is true. Check the source.' }[r.why];
    const max = Math.max(...r.pushes.map((p) => Math.abs(p.push)), 0.0001);
    const cut = r.cut_offs || { fake_from: 0.8, real_up_to: 0.2 };
    const list = (dir) => r.pushes.filter((p) => (dir > 0 ? p.push > 0 : p.push < 0)).map((p) => `<li><span${langAttr(p.word)}>${esc(p.word)}</span><span class="ml-push"><b data-style="width:${Math.round((Math.abs(p.push) / max) * 100)}%;background:${dir > 0 ? COLOR.Fake : COLOR.Real}"></b></span></li>`).join('') || '<li class="muted">None</li>';
    return `<article class="panel ai-card" id="ml-answer" tabindex="-1" aria-labelledby="h-ml" data-style="--c:${color}">
      <h3 id="h-ml" class="ml-h">Model answer <span class="mono muted">${esc(r.id)}</span>${r.lang === 'english' ? ' <span class="rag-badge off">Experimental</span>' : ''}</h3>
      <div class="ai-top">${tag(r.label, true)}${checked(r)}<div class="ai-conf"><div class="small"><b>${r.label === 'Uncertain' ? `Fake score: ${score}/100` : `Model confidence: ${E.sureness(r.label, r.score)}/100`}</b>${r.label === 'Uncertain' ? '' : ` <span class="muted">Fake score ${score}/100</span>`}</div></div></div>
      <p class="ai-claim"${langAttr(r.headline || r.text)}>&ldquo;${esc((r.headline || r.text).slice(0, 220))}${(r.headline || r.text).length > 220 ? '...' : ''}&rdquo;</p>
      <div class="ml-scale" role="img" aria-label="Fake score ${score} out of 100. ${cut.real_up_to ? `Real up to ${Math.round(cut.real_up_to * 100)}` : 'Real is not used for short text'}, Fake from ${Math.round(cut.fake_from * 100)}, Uncertain between."><i class="r" data-style="width:${cut.real_up_to * 100}%"></i><i class="u" data-style="width:${(cut.fake_from - cut.real_up_to) * 100}%"></i><i class="f" data-style="width:${(1 - cut.fake_from) * 100}%"></i><b data-style="left:${score}%"></b></div>
      <div class="ml-scale-text small muted" aria-hidden="true"><span>Real style</span><span>Uncertain</span><span>Fake style</span></div>
      <p class="small">${why || `The words and style look like the ${r.label === 'Fake' ? 'fake' : 'real'} news the model learned from.`} <b>The score is not the chance that the claim is ${r.label === 'Real' ? 'true' : 'false'}.</b></p>
      <h4 class="ai-h">Words that moved the score most</h4>
      <div class="ml-words"><div><span class="small muted">Towards Fake</span><ul>${list(1)}</ul></div><div><span class="small muted">Towards Real</span><ul>${list(-1)}</ul></div></div>
      <p class="hint">These words show what the model reacted to. They are not reasons why a claim is true or false.</p>
      <dl class="facts ai-meta"><dt>Language</dt><dd>${E.LANG_NAME[r.lang]} model <span class="mono muted">${esc(r.model)}</span></dd><dt>Words read</dt><dd>${r.words}, of which ${pct(r.known, 0)} known</dd><dt>Checked</dt><dd>${esc(r.last_at)}${r.times > 1 ? ` (${r.times} times)` : ''}</dd></dl>
    </article>`;
  }

  function warningCard(r) {
    return `<section class="panel" aria-labelledby="h-warn"><h3 id="h-warn" class="ml-h">Risk warnings <span class="ml-count">${r.warnings.length}</span></h3>
      ${r.warnings.length ? `<ul class="ml-warn">${r.warnings.map((w) => `<li class="${esc(w.level)}" data-warn="${esc(w.code)}"><b>${LEVEL[w.level] || 'Note'}</b><span>${esc(w.text)}</span></li>`).join('')}</ul>` : '<p class="small muted" data-style="margin:6px 0 0">No warning rule matched. This does not mean the text is safe.</p>'}
      <p class="hint">Fixed rules find these signs. They do not change the score.</p></section>`;
  }

  function aiCard(r) {
    const a = r.ai, cmp = a ? { same: 'Both say the same. They can still both be wrong.', opposite: 'They disagree. A person must check this one.', partly: 'They do not fully agree.' }[E.compareAi(r.label, a.label)] : '';
    return `<section class="panel" id="ml-ai" aria-labelledby="h-ai"><h3 id="h-ai" class="ml-h">Second opinion from the AI</h3>
      ${a ? `<table class="ml-two"><tbody><tr><th scope="row">ML model</th><td>${tag(r.label)}</td></tr><tr><th scope="row">AI (Gemini)</th><td>${tag(a.label)} <span class="small muted">its own guess ${esc(a.confidence)}/100</span></td></tr></tbody></table><p class="small"><b>${esc(cmp)}</b> ${esc(a.summary)}</p>` : '<p class="small muted">The AI reads the meaning. The model reads the style. Compare both.</p>'}
      <div class="save-row"><button class="btn" type="button" id="ml-ask-ai">${a ? 'Ask the AI again' : 'Ask the AI'}</button></div>
      <p class="hint">This sends the first ${AI_MAX} characters to Google Gemini (free tier). Do not include personal information.</p><div id="ml-ai-msg" aria-live="polite"></div></section>`;
  }

  function evidenceCard(r) {
    const v = r.evidence;
    return `<section class="panel ml-evidence" id="ml-evidence" aria-labelledby="h-ev"><h3 id="h-ev" class="ml-h">Evidence</h3>
      <p class="small muted">Kept apart from the model. Evidence never changes the ML score, and the ML score is never evidence.</p>
      ${v ? `<div class="ml-ev"><div><b class="small">Jachai knowledge base:</b> ${v.grounded ? tag(v.label) : '<span class="rag-badge off">Not covered</span>'}</div><p class="small">${esc(v.answer)}</p>
        ${v.sources.length ? `<ul class="ai-list small">${v.sources.map((s) => `<li>${/^https?:/i.test(s.url || '') ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : esc(s.title)} <span class="muted">(${esc(s.publisher)})</span></li>`).join('')}</ul>` : ''}</div>` : ''}
      <div class="save-row"><button class="btn" type="button" id="ml-ask-rag">${v ? 'Search the knowledge base again' : 'Search the knowledge base'}</button></div>
      <p class="hint">This sends ${r.headline ? 'the headline' : `the first ${RAG_MAX} characters`} to Google Gemini (free tier).</p><div id="ml-rag-msg" aria-live="polite"></div>
      <h4 class="ai-h">Links found by a person</h4>
      ${r.links.length ? `<ul class="ml-links">${r.links.map((l, i) => `<li><div><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.url)}</a><span>${esc(l.note)}</span></div><button type="button" class="btn small-btn" data-unlink="${i}" aria-label="Remove this link">Remove</button></li>`).join('')}</ul>` : '<p class="small muted" data-style="margin:0">No link yet. Look for an official or fact-checking source.</p>'}
      <form id="ml-link-form" class="ml-form" novalidate><div><label for="ml-url">Link</label><input id="ml-url" type="url" placeholder="https://"></div><div><label for="ml-url-note">What this page shows</label><input id="ml-url-note" maxlength="500"></div><div id="ml-link-msg"></div><div><button class="btn small-btn" type="submit">Add link</button></div></form></section>`;
  }

  function reviewCard(r) {
    const v = r.review;
    return `<section class="panel" id="ml-review" aria-labelledby="h-rev"><h3 id="h-rev" class="ml-h">Human review</h3>
      ${v ? `<p class="ok-note">${esc(v.reviewer)} ${v.agrees ? 'agreed with the model' : `corrected the model from ${esc(v.model_label)} to ${esc(v.label)}`} on ${esc(v.at)}.${v.reason ? ` Reason: ${esc(v.reason)}.` : ''}${v.note ? ` &ldquo;${esc(v.note)}&rdquo;` : ''}</p>` : '<p class="small muted">Was the model right? Read the evidence first, then choose your own label.</p>'}
      ${v && v.model_label !== r.label ? `<p class="guard">The model now says ${esc(r.label)}. This review was about ${esc(v.model_label)}. Please review it again.</p>` : ''}
      <form id="ml-review-form" class="ml-form" novalidate>
        <fieldset class="ml-choice"><legend>Your label</legend>${H.LABELS.map((l) => `<label><input type="radio" name="ml-label" value="${l}"${v && v.label === l ? ' checked' : ''}><span>${l}${l === r.label ? ' <small>(same as the model)</small>' : ''}</span></label>`).join('')}</fieldset>
        <div id="ml-reason-box"${v && !v.agrees ? '' : ' hidden'}><label for="ml-reason">Why was the model wrong?</label><select id="ml-reason">${H.REASONS.map((x) => `<option${v && v.reason === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
        <div><label for="ml-by">Your name</label><input id="ml-by" autocomplete="name" maxlength="80" value="${esc(v ? v.reviewer : U.savedName())}"></div>
        <div><label for="ml-note">Note <span class="muted">(needed if you change the label)</span></label><textarea id="ml-note" maxlength="1000">${esc(v ? v.note : '')}</textarea></div>
        <div id="ml-review-msg"></div>
        <div><button class="btn primary" type="submit">${v ? 'Update review' : 'Save review'}</button></div>
      </form>
      <p class="hint">This review measures the model. The final verdict is set on the Claims desk.</p></section>`;
  }

  /** The claim file made from this check, if it still exists. */
  const claimOf = (r) => { const c = r.claim_id && S.claim(r.claim_id); return c && c.origin === E.ORIGIN && String(c.ml_signal || '').includes(`(${r.id},`) ? c : null; };
  function deskCard(r) {
    const c = claimOf(r);
    return `<section class="panel" id="ml-desk" aria-labelledby="h-desk"><h3 id="h-desk" class="ml-h">Final verdict</h3>
      ${c ? `<p class="small"><span class="mono">${esc(c.claim_id)}</span> ${U.stamp(c.status)}</p><p class="small muted">${c.status === 'Pending' ? 'A person must record the method, the evidence, a source and a name before a verdict is allowed.' : `Set by ${esc(c.reviewer)}.`}</p><div class="save-row"><button class="btn" type="button" id="ml-open-claim">Open the claim file</button></div>`
        : '<p class="small muted">The model cannot set a verdict. Send the claim to the Claims desk, where a person decides with evidence. It starts as Pending.</p><div class="save-row"><button class="btn" type="button" id="ml-send">Send to Claims desk as Pending</button></div>'}</section>`;
  }

  function wire(row) {
    const id = row.id, $ = (x) => document.getElementById(x);
    const problems = (el, list) => { $(el).innerHTML = `<p class="guard" role="alert">${list.map(esc).join('<br>')}</p>`; };
    const again = (focus) => { show(id); if (focus && $(focus)) { $(focus).tabIndex = -1; $(focus).focus({ preventScroll: true }); } };
    // Second opinion
    $('ml-ask-ai').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const d = await call(btn, 'ml-ai-msg', U.AI_ENDPOINT, claimText(row, AI_MAX));
      if (!d) return;
      const ai = { label: d.result.label, confidence: d.result.confidence, summary: d.result.summary, model: d.model_version || '', at: S.nowStamp() };
      const now = H.get(id);
      if (!now) return;
      const cmp = E.compareAi(now.label, ai.label);
      const warn = E.warnings({ headline: now.headline, article: now.text, result: Object.assign({}, now, { unknown: now.unknown || [] }), limit: now.limit, maxWords: 300, year: new Date().getFullYear(), ai }).filter((w) => w.code === 'AI_DISAGREES');
      const rank = { high: 0, medium: 1, info: 2 };
      H.update(id, { ai, warnings: [...(cmp === 'same' ? [] : warn), ...now.warnings.filter((w) => w.code !== 'AI_DISAGREES')].sort((a, b) => rank[a.level] - rank[b.level]) });
      if (onPage(id)) again('ml-ai');
    });
    // Evidence
    $('ml-ask-rag').addEventListener('click', async (e) => {
      const text = row.headline || row.text;
      if (text.trim().length < 8) { problems('ml-rag-msg', ['The text is too short to search.']); return; }
      const d = await call(e.currentTarget, 'ml-rag-msg', U.RAG_ENDPOINT, text.slice(0, RAG_MAX));
      if (!d) return;
      const cited = (d.retrieved || []).filter((x) => x.cited);
      H.update(id, { evidence: { grounded: !!d.grounded, label: d.grounded ? d.result.label : 'Not covered', answer: d.grounded ? d.result.answer.replace(/\s*\[S\d+\]/g, '') : 'The knowledge base has no document about this. Look for a source yourself and add the link below.', sources: cited.map((x) => ({ title: x.title, publisher: x.publisher, url: x.url || '' })), at: S.nowStamp() } });
      if (onPage(id)) again('ml-evidence');
    });
    $('ml-link-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const x = H.addLink(id, $('ml-url').value, $('ml-url-note').value);
      if (x.problems.length) { problems('ml-link-msg', x.problems); return; }
      U.toast('Link added'); again('ml-evidence');
    });
    document.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', () => { const now = H.get(id); H.update(id, { links: now.links.filter((_, i) => i !== Number(b.dataset.unlink)) }); again('ml-evidence'); }));
    // Review
    const form = $('ml-review-form');
    form.addEventListener('change', () => { const l = form.querySelector('[name="ml-label"]:checked'); $('ml-reason-box').hidden = !l || l.value === row.label; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const l = form.querySelector('[name="ml-label"]:checked');
      const x = H.review(id, { label: l ? l.value : '', reviewer: $('ml-by').value, note: $('ml-note').value, reason: $('ml-reason').value });
      if (x.problems.length) { problems('ml-review-msg', x.problems); return; }
      try { localStorage.setItem('jachai:name', x.row.review.reviewer); } catch (err) { /* storage blocked */ }
      U.toast('Review saved'); again('ml-review');
    });
    // Claims desk
    if ($('ml-send')) $('ml-send').addEventListener('click', () => {
      const c = S.addClaim(E.claimFields(H.get(id)));
      H.update(id, { claim_id: c.claim_id });
      U.toast(`${c.claim_id} added to Claims as Pending`); again('ml-desk');
    });
    if ($('ml-open-claim')) $('ml-open-claim').addEventListener('click', () => U.openClaim(row.claim_id));
  }

  /** One call to a Jachai endpoint. Shows its own waiting and error messages. */
  async function call(btn, msg, url, claim) {
    const label = btn.textContent;
    const say = (html) => { const el = document.getElementById(msg); if (el && el.isConnected) el.innerHTML = html; };
    btn.disabled = true; btn.textContent = 'Asking...';
    say('');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim }) });
      let d;
      try { d = await res.json(); } catch (e) { d = { ok: false, error: `The server answered with status ${res.status} and no readable data.` }; }
      if (!res.ok || !d.ok || !d.result) { say(`<p class="guard" role="alert">${esc(d.error || 'Something went wrong.')}</p>`); return null; }
      return d;
    } catch (err) {
      say('<p class="guard" role="alert">Could not reach the server. The ML check above still works without it.</p>');
      return null;
    } finally { btn.disabled = false; btn.textContent = label; }
  }

  /* ---------- History ---------- */
  const FILTERS = { All: () => true, 'Not reviewed': (r) => !r.review, 'Model was wrong': (r) => r.review && !r.review.agrees, 'Checked more than once': (r) => r.times > 1, 'AI disagrees': (r) => r.warnings.some((w) => w.code === 'AI_DISAGREES') };
  function renderHistory(box) {
    const all = H.all(), rows = all.filter(FILTERS[pick.filter]);
    box.innerHTML = `
      <p class="small muted">Saved in this browser only, up to ${H.MAX_ROWS} checks.${H.isMemoryOnly() ? ' <b>Browser storage is blocked here, so this list is lost when the page closes.</b>' : ''}</p>
      <div class="filters compact" data-style="justify-content:space-between"><div><label for="ml-filter">Show</label><select id="ml-filter">${Object.keys(FILTERS).map((f) => `<option${f === pick.filter ? ' selected' : ''}>${f}</option>`).join('')}</select><span class="small muted">${rows.length} of ${all.length}</span></div>
        <div class="save-row"><button class="btn small-btn" id="ml-csv"${all.length ? '' : ' disabled'}>Export CSV</button><button class="btn small-btn" id="ml-json"${all.length ? '' : ' disabled'}>Export JSON</button><button class="btn small-btn danger" id="ml-wipe"${all.length ? '' : ' disabled'}>Clear history</button></div></div>
      ${rows.length ? `<div class="table-wrap" data-style="margin-top:12px"><table class="cards-sm" id="ml-table"><thead><tr><th>ID</th><th>Text</th><th>Model</th><th>Reviewed as</th><th>Claims desk</th><th class="num">Checks</th></tr></thead><tbody>${rows.map((r) => {
        const c = claimOf(r);
        return `<tr><td class="mono c-id">${esc(r.id)}</td><td class="c-main"><a href="#/ml?id=${esc(r.id)}"${langAttr(r.headline || r.text)}>${esc((r.headline || r.text).slice(0, 130))}${(r.headline || r.text).length > 130 ? '...' : ''}</a><div class="small muted">${esc(r.last_at)}${r.similar ? ` &middot; close to ${esc(r.similar)}` : ''}</div></td>
          <td class="c-st">${tag(r.label)}</td><td class="c-meta" data-label="Reviewed as">${r.review ? `${esc(r.review.label)}${r.review.agrees ? '' : ' (corrected)'}` : 'Not yet'}</td><td class="c-meta" data-label="Claims desk">${c ? `${esc(c.claim_id)} ${esc(c.status)}` : 'Not sent'}</td><td class="num c-meta" data-label="Checks">${r.times}${r.times > 1 ? ' <span class="rag-badge">Repeated</span>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div>` : `<div class="panel empty">${all.length ? 'No check matches this filter.' : 'No checks yet. <a href="#/ml">Check a text</a> to start.'}</div>`}`;
    document.getElementById('ml-filter').addEventListener('change', (e) => { pick.filter = e.target.value; renderHistory(box); document.getElementById('ml-filter').focus(); });
    document.getElementById('ml-csv').addEventListener('click', () => U.download('ml-history.csv', H.exportCsv(), 'text/csv;charset=utf-8'));
    document.getElementById('ml-json').addEventListener('click', () => U.download('ml-history.json', H.exportJson(), 'application/json'));
    document.getElementById('ml-wipe').addEventListener('click', (e) => {
      if (!e.target.dataset.armed) { e.target.dataset.armed = '1'; e.target.textContent = `Press again to delete ${all.length} checks`; return; }
      H.clear(); tabCount(); U.toast('ML history cleared'); renderHistory(box);
    });
  }

  /* ---------- Performance ---------- */
  function renderPerformance(box) {
    box.innerHTML = '<div class="panel ai-wait"><div class="ai-wait-top" data-style="margin:0"><span class="spin" aria-hidden="true"></span><b>Loading the test results</b></div></div>';
    load('metrics').then((M) => { if (box.isConnected) paintPerformance(box, M); }).catch((err) => {
      box.innerHTML = `<p class="guard" role="alert">The test results could not load. <span class="mono small">[${esc(err.message)}]</span></p><button class="btn" type="button" id="ml-retry">Try again</button>`;
      document.getElementById('ml-retry').addEventListener('click', () => renderPerformance(box));
    });
  }
  function matrixTable(rows, cols, m, first) {
    const max = Math.max(1, ...m.flat());
    return `<div class="table-wrap ml-fit"><table class="ml-matrix"><thead><tr><th scope="col">${first}</th>${cols.map((c) => `<th scope="col" class="num">${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr><th scope="row">${r}</th>${m[i].map((v, j) => `<td class="num${i === j ? ' ok' : ' no'}" data-style="--a:${(v / max).toFixed(3)}">${v.toLocaleString('en')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function paintPerformance(box, M) {
    const set = M.sets.find((s) => s.id === pick.set) || M.sets[0];
    if (!set.lengths[pick.length]) pick.length = Object.keys(set.lengths)[0];
    const x = set.lengths[pick.length], A = H.agreement();
    const acc = (id, len) => pct(M.sets.find((s) => s.id === id).lengths[len].accuracy);
    const kpi = (n, l, s) => `<div class="kpi"><div class="lbl">${l}</div><div class="big">${n}</div><div class="sub">${s}</div></div>`;
    const cell = (l) => `<td class="num">${pct(x[l].precision)}</td><td class="num">${pct(x[l].recall)}</td><td class="num">${pct(x[l].f1)}</td>`;
    box.innerHTML = `
      <p class="small muted">${esc(M.algorithm)}. Tested on ${esc(M.tested_on)}. The numbers come from the training scripts.</p>
      <p class="small"><b>On 200 new short claims from late 2026</b> the model was right on ${pct(M.new_claims.bangla.forced_accuracy, 0)} in Bangla and ${pct(M.new_claims.english.forced_accuracy, 0)} in English, when it had to choose. A coin toss gives 50%. On this site it says Uncertain to most short texts.</p>
      <div class="kpis">${kpi(acc('external_test_bangla_2025', 'full text'), 'Bangla, full articles', 'right on new news of 2025')}${kpi(acc('external_test_bangla_2025', 'headline only'), 'Bangla, headline only', 'right on the same news')}${kpi(acc('external_test_english_liar', 'headline only'), 'English, short claims', 'right on a new source, like a coin toss')}${kpi(pct(M.new_source.find((r) => r.id === 'ISOT fake sites').never_seen), 'English, new fake sites', 'of their articles found')}</div>
      <section class="panel" aria-labelledby="h-perf"><h3 id="h-perf">Test results</h3>
        <div class="ml-pick"><div><label for="ml-set">Test</label><select id="ml-set">${M.sets.map((s) => `<option value="${esc(s.id)}"${s === set ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div><div><label for="ml-len">Text given to the model</label><select id="ml-len">${Object.keys(set.lengths).map((l) => `<option${l === pick.length ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div></div>
        <p class="small muted">${esc(set.about)} ${x.rows.toLocaleString('en')} texts.</p>
        <div class="ml-perf"><div><h4 class="ai-h">Confusion matrix</h4>${matrixTable(['Really real', 'Really fake'], ['Called real', 'Called fake'], x.matrix, '')}<p class="hint">Here the model must always choose Real or Fake.</p></div>
        <div><h4 class="ai-h">Scores: accuracy ${pct(x.accuracy)}</h4><div class="table-wrap ml-fit"><table><thead><tr><th></th><th class="num">Precision</th><th class="num">Recall</th><th class="num">F1</th></tr></thead><tbody><tr><th scope="row">Real</th>${cell('real')}</tr><tr><th scope="row">Fake</th>${cell('fake')}</tr></tbody></table></div>
          <h4 class="ai-h">With the Uncertain answer, as on this site</h4><ul class="ai-list small"><li>${pct(x.uncertain)} of texts get Uncertain.</li><li>When it answers, it is right ${pct(x.right_when_answered)} of the time.</li><li>When it says Fake: ${pct(x.said_fake_right)}. When it says Real: ${pct(x.said_real_right)}.</li></ul></div></div></section>
      <div class="dash" data-style="margin-top:16px">
        <section class="panel c6" aria-labelledby="h-err"><h3 id="h-err">Common errors</h3>
          <div class="table-wrap ml-fit" data-style="margin:10px 0"><table><thead><tr><th>Full articles</th><th class="num">Real called Fake</th><th class="num">Fake called Real</th><th class="num">Texts</th></tr></thead><tbody>${['bangla', 'english'].map((l) => `<tr><th scope="row">${E.LANG_NAME[l]}</th><td class="num">${M.errors[l].real_called_fake}</td><td class="num">${M.errors[l].fake_called_real}</td><td class="num">${M.errors[l].rows.toLocaleString('en')}</td></tr>`).join('')}</tbody></table></div>
          <p class="small muted">${esc(M.causes_note)} They come from the first version.</p><ul class="ticks warn">${M.causes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></section>
        <section class="panel c6" aria-labelledby="h-new"><h3 id="h-new">What happens with a source it never saw</h3>
          <p class="small muted">Accuracy on full articles, with the source in training and without it. Measured on the first version.</p>
          <div class="table-wrap ml-fit"><table><thead><tr><th>Source</th><th class="num">Seen</th><th class="num">Never seen</th></tr></thead><tbody>${M.new_source.map((r) => `<tr><td>${esc(r.source)}</td><td class="num">${pct(r.seen)}</td><td class="num">${pct(r.never_seen)}</td></tr>`).join('')}</tbody></table></div>
          <p class="small" data-style="margin:12px 0 0"><b>Party and leader names are hidden from the model.</b> Changing <span lang="bn">আওয়ামী লীগ</span> to <span lang="bn">জামায়াত</span> now moves the fake score by ${Math.abs(M.name_swap.average_change * 100).toFixed(0)} points on average, in ${M.name_swap.texts} test texts. In the first version it was ${(M.name_swap.first_version * 100).toFixed(0)} points. Country names are not hidden: changing ${esc(M.largest_swap_left.change)} still moves it by ${Math.abs(M.largest_swap_left.average_change * 100).toFixed(0)} points.</p></section>
        <section class="panel c12" id="ml-agree" aria-labelledby="h-agree"><h3 id="h-agree">Agreement with human reviews</h3>
          ${A.reviewed ? `<p class="small">People agreed with the model on <b>${A.agree} of ${A.reviewed}</b> reviewed checks (${pct(A.agree / A.reviewed, 0)}). ${A.checks - A.reviewed} ${A.checks - A.reviewed === 1 ? 'check is' : 'checks are'} not reviewed yet.${A.reviewed < 30 ? ' This is too few to judge the model.' : ''}</p>
            <div class="ml-perf"><div>${matrixTable(H.LABELS.map((l) => `Model: ${l}`), H.LABELS.map((l) => `Person: ${l}`), A.matrix, '')}</div><div>${A.reasons.length ? `<h4 class="ai-h">Why the model was wrong</h4><ul class="ai-list small">${A.reasons.map(([r, n]) => `<li>${esc(r)}: ${n}</li>`).join('')}</ul>` : '<p class="small muted">No corrections yet.</p>'}</div></div>` : `<div class="empty">No human reviews in this browser yet. <a href="#/ml">Check a text</a> and review the answer.</div>`}</section>
      </div>`;
    [['ml-set', 'set'], ['ml-len', 'length']].forEach(([el, key]) => document.getElementById(el).addEventListener('change', (e) => { pick[key] = e.target.value; const y = window.scrollY; paintPerformance(box, M); window.scrollTo(0, y); document.getElementById(el).focus({ preventScroll: true }); }));
  }

  // Another tab changed the history: refresh the list, but never a form that someone is typing in.
  window.addEventListener('storage', (e) => { if (e.key !== H.KEY || !view || !document.querySelector('.ml-tabs')) return; tabCount(); if (params().get('tab')) render(view, U); });
  /** Used by "Delete all my data here" on the Data desk. */
  function forget() { draft.headline = ''; draft.article = ''; current = ''; }
  window.JachaiMl = { render, forget };
})();
