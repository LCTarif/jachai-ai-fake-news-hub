/* Jachai views: dashboard, claims, fake news, sources, bias and comparison, method, data desk. */
(function () {
  const S = window.Store;
  const M = S.meta;
  const view = document.getElementById('view');
  const STATUSES = ['Pending', 'Verified', 'False', 'Misleading', 'Unverifiable'];
  const VERDICTS = ['Verified', 'False', 'Misleading', 'Unverifiable'];
  const VERDICT_COLOR = { Verified: '#15803d', False: '#b91c1c', Misleading: '#d97706', Unverifiable: '#94a3b8' };
  const CITE = ['Verified and relevant', 'Real but misrepresented', 'Incorrect citation details', 'Fabricated source', 'Unable to verify'];
  const CITE_COLOR = { 'Verified and relevant': '#15803d', 'Real but misrepresented': '#d97706', 'Incorrect citation details': '#2563eb', 'Fabricated source': '#b91c1c', 'Unable to verify': '#94a3b8' };
  const TOOL_COLOR = {};
  M.tools.forEach((t, i) => { TOOL_COLOR[t] = ['var(--tool-1)', 'var(--tool-2)', 'var(--tool-3)'][i] || 'var(--ink-3)'; });
  const ICONS = {
    Verified: '<path d="M2 7l3.5 4L12 3" fill="none" stroke="currentColor" stroke-width="2.4"/>',
    False: '<path d="M3 3l8 8M11 3l-8 8" fill="none" stroke="currentColor" stroke-width="2.4"/>',
    Misleading: '<path d="M7 1.5L13 12H1z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 5.5v3M7 9.6v1" stroke="currentColor" stroke-width="1.6"/>',
    Unverifiable: '<circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 7h5" stroke="currentColor" stroke-width="1.8"/>',
    Pending: '<circle cx="7" cy="7" r="5.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 4v3.4l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stamp = (s) => `<span class="stamp ${esc(s)}"><svg viewBox="0 0 14 14" aria-hidden="true">${ICONS[s] || ''}</svg>${esc(s)}</span>`;
  const testTag = (r) => (r.is_test ? '<span class="tag-test">TEST</span>' : '');
  const opts = (list, sel) => list.map((o) => `<option ${o === sel ? 'selected' : ''}>${esc(o)}</option>`).join('');
  const link = (u) => (/^https?:\/\//i.test(u || '') ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>` : esc(u || 'None recorded'));

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('on'), 2600);
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* SQA BUG-25: templates write data-style instead of style="...", so the CSP no longer needs 'unsafe-inline'.
     The value is copied through the CSSOM (element.style.cssText), which the CSP allows. */
  function applyStyles(root) {
    if (!root || root.nodeType !== 1) return;
    const set = (n) => { n.style.cssText = n.getAttribute('data-style'); n.removeAttribute('data-style'); };
    if (root.hasAttribute('data-style')) set(root);
    root.querySelectorAll('[data-style]').forEach(set);
  }
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(applyStyles))).observe(document.body, { childList: true, subtree: true });

  /** Character counter with a clear warning when a paste is cut at the limit (SQA BUG-13). Returns the update function. */
  function limitCounter(box, counter, max) {
    let cutBy = 0;
    const count = () => {
      const full = box.value.length >= max;
      counter.textContent = full ? `${max} / ${max} characters. Limit reached${cutBy ? `: ${cutBy} characters of your paste were not added` : ''}. Paste only the main claim.` : `${box.value.length} / ${max} characters`;
      counter.classList.toggle('limit', full);
      if (!full) cutBy = 0;
    };
    box.addEventListener('paste', (e) => {
      const pasted = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      cutBy = Math.max(0, pasted.length - (max - (box.value.length - (box.selectionEnd - box.selectionStart))));
      setTimeout(count, 0);
    });
    box.addEventListener('input', count);
    count();
    return count;
  }

  /** Checks every number field against its min and max and shows a message under it (SQA BUG-05). Returns the number of problems. */
  function rangeErrors(form) {
    let bad = 0;
    form.querySelectorAll('input[type="number"]').forEach((inp) => {
      const v = inp.value === '' ? 0 : Number(inp.value);
      const min = inp.min === '' ? -Infinity : Number(inp.min), max = inp.max === '' ? Infinity : Number(inp.max);
      const ok = Number.isFinite(v) && v >= min && v <= max && Number.isInteger(v);
      let msg = inp.parentElement.querySelector('.err.range');
      if (!ok) {
        bad++;
        if (!msg) { msg = document.createElement('div'); msg.className = 'err range'; msg.setAttribute('role', 'alert'); inp.after(msg); }
        msg.textContent = `Enter a whole number from ${inp.min || 0} to ${inp.max || 'any'}.`;
        inp.setAttribute('aria-invalid', 'true');
      } else {
        if (msg) msg.remove();
        inp.removeAttribute('aria-invalid');
      }
    });
    return bad;
  }

  /* Origins and categories: the fixed lists plus any value already in the records, so every claim can be filtered (SQA BUG-04). */
  const ORIGINS = ['AI response', 'Fictional story', 'AI analyzer (Gemini API)', 'RAG Evidence Checker', 'ML Check'];
  const listWith = (base, key) => [...new Set([...base, ...S.all('claims').map((c) => c[key]).filter(Boolean)])];

  const LINKS = [['https://github.com/LCTarif/jachai-ai-fake-news-hub', 'Source on GitHub'], ['https://www.linkedin.com/in/tariful-hoque-582321259', 'LinkedIn'], ['https://myupdatedpersonalportfoloiwebsite.netlify.app/', 'Portfolio']];

  /* Drawer */
  let lastFocus = null;
  function openDrawer(html, onReady) {
    closeDrawer();
    lastFocus = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.addEventListener('click', closeDrawer);
    const d = document.createElement('aside');
    d.className = 'drawer';
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.tabIndex = -1;
    d.innerHTML = html;
    const head = d.querySelector('h3');
    if (head) { head.id = head.id || 'drawer-title'; d.setAttribute('aria-labelledby', head.id); }
    document.body.append(scrim, d);
    document.querySelector('.app').inert = true;
    d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeDrawer));
    (d.querySelector('[data-close]') || d).focus();
    if (onReady) onReady(d);
  }
  function closeDrawer() {
    document.querySelectorAll('.scrim,.drawer').forEach((n) => n.remove());
    const app = document.querySelector('.app');
    if (app) app.inert = false;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  // SQA BUG-16: Tab and Shift+Tab stay inside the open panel.
  document.addEventListener('keydown', (e) => {
    const d = document.querySelector('.drawer');
    if (!d || e.key !== 'Tab') return;
    const f = [...d.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((x) => x.getClientRects().length);
    if (!f.length) { e.preventDefault(); d.focus(); return; }
    const first = f[0], last = f[f.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === d || !d.contains(at))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (at === last || !d.contains(at))) { e.preventDefault(); first.focus(); }
  });

  /* Dashboard */
  const dashFilter = { origin: 'All', tool: 'All' };
  let dashDraft = ''; // SQA BUG-14: the claim typed in the quick box survives a redraw
  function dashClaims() {
    return S.all('claims').filter((c) => (dashFilter.origin === 'All' || c.origin === dashFilter.origin) && (dashFilter.tool === 'All' || c.ai_tool === dashFilter.tool));
  }
  function panel(id, cls, title, note, rows) {
    return `<section class="panel ${cls}" aria-labelledby="h-${id}">
      <div class="panel-head"><h3 id="h-${id}">${esc(title)}</h3><button class="linkish" data-table="${id}">Table view</button></div>
      <p class="note">${esc(note)}</p>
      <div class="chart" id="c-${id}"></div>
      <div id="t-${id}" hidden><div class="table-wrap"><table><thead><tr>${rows.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.body.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
    </section>`;
  }
  function trendPoints(claims) {
    const done = claims.filter((c) => c.status !== 'Pending' && (c.time_investigated || c.date_investigated)).map((c) => c.time_investigated || `${c.date_investigated} 00:00`).sort();
    if (!done.length) return [];
    const days = new Set(done.map((d) => d.slice(0, 10)));
    const byTime = days.size <= 2;
    const buckets = new Map();
    done.forEach((d) => {
      const quarter = String(Math.floor(Number(d.slice(14, 16)) / 15) * 15).padStart(2, '0');
      const k = byTime ? `${d.slice(0, 14)}${quarter}` : d.slice(0, 10);
      buckets.set(k, (buckets.get(k) || 0) + 1);
    });
    let run = 0;
    return [...buckets.entries()].map(([k, v]) => { run += v; return { x: k, short: byTime ? k.slice(11) : k.slice(5), y: run }; });
  }
  function renderDashboard() {
    const cs = dashClaims();
    const count = (s) => cs.filter((c) => c.status === s).length;
    const investigated = cs.filter((c) => c.status !== 'Pending').length;
    const srcs = S.all('sources');
    const fabricated = srcs.filter((s) => s.citation_status === 'Fabricated source').length;
    const statusRows = VERDICTS.map((v) => ({ label: v, value: count(v), color: VERDICT_COLOR[v] }));
    const toolRows = M.tools.map((t) => ({ label: t, parts: VERDICTS.map((v) => ({ key: v, value: cs.filter((c) => c.ai_tool === t && c.status === v).length, color: VERDICT_COLOR[v] })) }));
    const halluc = cs.filter((c) => c.origin === 'AI response' && (c.status === 'False' || c.status === 'Misleading'));
    const hallucRows = M.hallucinationTypes.map((t) => ({ label: t, value: halluc.filter((c) => c.hallucination_type === t).length, color: 'var(--unverifiable)' }));
    const srcRows = CITE.map((c) => ({ label: c, value: srcs.filter((s) => s.citation_status === c).length, color: CITE_COLOR[c] }));
    const trend = trendPoints(cs);
    const tests = S.testRowCount();
    const all = S.all('claims');
    const latest = all.slice(0, 5); // SQA BUG-03: new records are added at the start of the list
    const pct = (n) => (investigated ? `${Math.round((n / investigated) * 100)}% of investigated` : 'No verdicts yet');
    const last = aiHistory[0];
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Front page</div><h1>Verification dashboard</h1>
      <p class="lede">Live counts from every claim file. Change a verdict and these numbers update.</p></div>
      <a class="btn primary" href="#/analyzer">+ Check a new claim</a></div>
      <div class="dash-top">
        <div class="filters compact" role="group" aria-label="Dashboard filters">
          <div><label for="f-origin">Claim origin</label><select id="f-origin">${opts(['All', ...listWith(ORIGINS, 'origin')], dashFilter.origin)}</select></div>
          <div><label for="f-tool">AI tool</label><select id="f-tool">${opts(['All', ...M.tools], dashFilter.tool)}</select></div>
        </div>
      </div>
      ${tests ? `<p class="guard">${tests} TEST row(s) are in the database and are counted below. Remove them in the Data desk.</p>` : ''}
      <div class="kpis" id="kpis">
        <div class="kpi" data-kpi="total"><div class="lbl">Claims investigated</div><div class="big val">${investigated}</div><div class="sub">${cs.filter((c) => c.origin === 'AI response' && c.status !== 'Pending').length} AI answers &middot; ${cs.filter((c) => c.origin === 'Fictional story' && c.status !== 'Pending').length} story claims</div></div>
        <div class="kpi v" data-kpi="Verified"><div class="lbl">Verified</div><div class="big val">${count('Verified')}</div><div class="sub">${pct(count('Verified'))}</div></div>
        <div class="kpi f" data-kpi="False"><div class="lbl">False</div><div class="big val">${count('False')}</div><div class="sub">${pct(count('False'))}</div></div>
        <div class="kpi m"><div class="lbl">Misleading &middot; Unverifiable</div><div class="big">${count('Misleading') + count('Unverifiable')}</div><div class="sub"><span data-kpi="Misleading"><b class="val">${count('Misleading')}</b> misleading</span> &middot; <span data-kpi="Unverifiable"><b class="val">${count('Unverifiable')}</b> unverifiable</span></div></div>
      </div>
      <div class="dash">
        <section class="panel c7 quick" aria-labelledby="h-quick">
          <div class="panel-head"><h3 id="h-quick">AI Claim Analyzer</h3><a class="linkish" href="#/analyzer">Open analyzer</a></div>
          <p class="note">Paste a news claim. Gemini gives a first opinion with reasons. A human makes the final call. Do not type personal information: claims go to Google Gemini (free tier).</p>
          <label for="dash-claim" class="sr">Claim to check</label>
          <textarea id="dash-claim" maxlength="1500" placeholder="Example: Hot lemon water cures dengue fever in three days." aria-describedby="dash-count">${esc(dashDraft)}</textarea>
          <div class="small muted counter" id="dash-count" aria-live="polite"></div>
          <div class="quick-row"><button class="btn primary" id="dash-go" type="button">Analyse with AI &rarr;</button>${AI_SAMPLES.map((x, i) => `<button type="button" class="btn small-btn sample-chip" data-dsample="${i}" title="${esc(x)}">${esc(AI_SAMPLE_NAMES[i])}</button>`).join('')}</div>
          ${last ? `<div class="quick-last ${esc(last.label)}"><span class="ai-tag" data-style="--c:${AI_LABEL_COLOR[last.label] || 'var(--ink)'}">${esc(last.label)}</span>${UNCHECKED}<span class="meter"><span data-style="width:${Number(last.conf) || 0}%;background:${AI_LABEL_COLOR[last.label] || 'var(--ink)'}"></span></span><b data-style="color:${AI_LABEL_COLOR[last.label] || 'var(--ink)'}">${esc(last.conf)}</b></div><p class="small muted" data-style="margin:8px 0 0">Last check: &ldquo;${esc(last.claim)}&rdquo;</p>` : `<ol class="steps"><li><b>Paste a claim</b>A headline or one sentence you saw online.</li><li><b>AI first opinion</b>Real, Fake or Suspicious, with reasons and red flags.</li><li><b>Human decides</b>A reviewer checks real sources and sets the verdict.</li></ol>`}
        </section>
        ${panel('status', 'c5', 'Verdict share', 'Investigated claims by verdict.', { head: ['Verdict', 'Claims'], body: statusRows.map((r) => [r.label, r.value]) })}
        <section class="panel c12" aria-labelledby="h-latest">
          <div class="panel-head"><h3 id="h-latest">Latest claims</h3><a class="linkish" href="#/claims">View all ${all.length}</a></div>
          <div class="table-wrap" data-style="margin-top:8px"><table class="cards-sm"><tbody id="latest-body">${latest.map((c) => `<tr class="row-link" data-open="${esc(c.claim_id)}" tabindex="0"><td class="mono c-id">${esc(c.claim_id)}${testTag(c)}</td><td class="c-main">${esc(c.original_claim.length > 90 ? `${c.original_claim.slice(0, 90)}...` : c.original_claim)}</td><td class="small muted c-meta">${esc(c.ai_tool)}</td><td class="c-st" data-style="text-align:right">${stamp(c.status)}</td></tr>`).join('') || '<tr><td><div class="empty">No claims yet.</div></td></tr>'}</tbody></table></div>
        </section>
        ${panel('trend', 'c7', 'Investigation trend', 'Running total of claims closed, by the real time each one was recorded.', { head: ['Period', 'Running total'], body: trend.map((p) => [p.x, p.y]) })}
        ${panel('tool', 'c5', 'Claims by AI tool', 'Verdicts per tool. The sample is small, so it does not rank the tools.', { head: ['Tool', ...VERDICTS], body: toolRows.map((r) => [r.label, ...r.parts.map((p) => p.value)]) })}
        ${panel('halluc', 'c6', 'Hallucinations by category', 'False or misleading claims from AI responses only.', { head: ['Type', 'Claims'], body: hallucRows.map((r) => [r.label, r.value]) })}
        ${panel('src', 'c6', 'Source verification results', `Every recorded citation check. Fabricated references: ${fabricated} of ${srcs.length}.`, { head: ['Result', 'References'], body: srcRows.map((r) => [r.label, r.value]) })}
        <section class="panel c12" aria-labelledby="h-log"><h3 id="h-log">Desk log</h3>
          <div class="small muted desk-log" id="audit" data-style="margin-top:6px">${S.audit().slice(0, 6).map((a) => `<div><span class="mono">${esc(a.at)}</span> ${esc(a.what)}</div>`).join('') || 'No changes in this browser yet. Seed records were loaded from the investigation files.'}</div>
        </section>
      </div>`;
    const dbox = document.getElementById('dash-claim');
    const dcount = limitCounter(dbox, document.getElementById('dash-count'), 1500);
    dbox.addEventListener('input', () => { dashDraft = dbox.value; });
    view.querySelectorAll('[data-dsample]').forEach((b) => b.addEventListener('click', () => { dbox.value = AI_SAMPLES[b.dataset.dsample]; dashDraft = dbox.value; dcount(); dbox.focus(); }));
    document.getElementById('dash-go').addEventListener('click', () => {
      const v = dbox.value.trim();
      if (!v) { dbox.focus(); toast('Type or paste a claim first'); return; }
      pendingClaim = v;
      dashDraft = '';
      location.hash = '#/analyzer';
    });
    const lb = document.getElementById('latest-body');
    lb.addEventListener('click', (e) => { const r = e.target.closest('[data-open]'); if (r) openClaim(r.dataset.open); });
    lb.addEventListener('keydown', (e) => { const r = e.target.closest('[data-open]'); if (r && e.key === 'Enter') { e.preventDefault(); openClaim(r.dataset.open); } });
    Charts.donut(document.getElementById('c-status'), statusRows, 'investigated');
    Charts.line(document.getElementById('c-trend'), trend, { label: 'Investigation trend' });
    Charts.stacked(document.getElementById('c-tool'), toolRows, { label: 'Claims by AI tool' });
    document.getElementById('c-tool').insertAdjacentHTML('afterend', `<div class="legend">${VERDICTS.map((v) => `<span><i data-style="background:${VERDICT_COLOR[v]}"></i>${v}</span>`).join('')}</div>`);
    Charts.hbars(document.getElementById('c-halluc'), hallucRows, { label: 'Hallucinations by category', gutter: 190 });
    Charts.hbars(document.getElementById('c-src'), srcRows, { label: 'Source verification results', gutter: 190 });
    document.getElementById('f-origin').addEventListener('change', (e) => { dashFilter.origin = e.target.value; renderDashboard(); });
    document.getElementById('f-tool').addEventListener('change', (e) => { dashFilter.tool = e.target.value; renderDashboard(); });
    view.querySelectorAll('[data-table]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.table;
      const t = document.getElementById(`t-${id}`), c = document.getElementById(`c-${id}`);
      const showTable = t.hidden;
      t.hidden = !showTable; c.hidden = showTable;
      b.textContent = showTable ? 'Chart view' : 'Table view';
    }));
  }

  /* Claims */
  // SQA N1: row Enter handlers call preventDefault, otherwise the same key press also "clicks" the drawer's Close button.
  const claimFilter = { q: '', status: 'All', tool: 'All', category: 'All', origin: 'All' };
  function filteredClaims() {
    // SQA N3: spaces alone are not a search; extra spaces around words are ignored.
    const q = claimFilter.q.trim().replace(/\s+/g, ' ').toLowerCase();
    return S.all('claims').filter((c) => (claimFilter.status === 'All' || c.status === claimFilter.status)
      && (claimFilter.tool === 'All' || c.ai_tool === claimFilter.tool)
      && (claimFilter.category === 'All' || c.category === claimFilter.category)
      && (claimFilter.origin === 'All' || c.origin === claimFilter.origin)
      && (!q || `${c.claim_id} ${c.original_claim} ${c.explanation}`.toLowerCase().includes(q)));
  }
  function claimRows() {
    const rows = filteredClaims();
    if (!rows.length) return '<tr><td colspan="6"><div class="empty">No claim files match this filter.</div></td></tr>';
    return rows.map((c) => `<tr class="row-link" data-open="${esc(c.claim_id)}" tabindex="0">
      <td class="mono c-id">${esc(c.claim_id)}${testTag(c)}</td>
      <td class="c-main"><span class="q">${esc(c.original_claim.length > 170 ? `${c.original_claim.slice(0, 170)}...` : c.original_claim)}</span>${c.risk_level === 'High' ? '<span class="tag-risk">HIGH RISK</span>' : ''}</td>
      <td class="c-meta" data-label="Tool">${esc(c.ai_tool)}</td><td class="small c-meta">${esc(c.category)}</td><td class="c-st">${stamp(c.status)}</td>
      <td class="c-meta c-score" data-label="Evidence"><span class="score-pill">${c.status === 'Pending' ? '-' : `${c.score_total}/100`}</span>${c.status === 'Pending' ? '' : `<span class="score-track"><b data-style="width:${c.score_total}%"></b></span>`}</td></tr>`).join('');
  }
  function renderClaims() {
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Claims desk</div><h1>Claim verification</h1>
      <p class="lede">One atomic claim per file. Each file holds the exact AI statement, how it was checked, the evidence, and the verdict.</p></div>
      <div class="head-actions"><button class="btn primary" id="new-claim">File a new claim</button><button class="btn" id="csv-claims">Export CSV</button></div></div>
      <div class="filters">
        <div class="search"><label for="q">Search claims</label><input id="q" type="search" value="${esc(claimFilter.q)}" placeholder="Words, or an ID such as CLM-004"></div>
        <div><label for="fs">Status</label><select id="fs">${opts(['All', ...STATUSES], claimFilter.status)}</select></div>
        <div><label for="ft">AI tool</label><select id="ft">${opts(['All', ...M.tools], claimFilter.tool)}</select></div>
        <div><label for="fc">Category</label><select id="fc">${opts(['All', ...listWith(M.categories, 'category')], claimFilter.category)}</select></div>
        <div><label for="fo">Origin</label><select id="fo">${opts(['All', ...listWith(ORIGINS, 'origin')], claimFilter.origin)}</select></div>
      </div>
      <p class="small muted" id="claim-count"></p>
      <div class="table-wrap"><table id="claims-table" class="cards-sm"><thead><tr><th>Claim ID</th><th>Statement</th><th>Tool</th><th>Category</th><th>Status</th><th>Evidence score</th></tr></thead><tbody id="claims-body"></tbody></table></div>`;
    const paint = () => {
      document.getElementById('claims-body').innerHTML = claimRows();
      document.getElementById('claim-count').textContent = `${filteredClaims().length} of ${S.all('claims').length} claim files shown`;
    };
    paint();
    [['q', 'q', 'input'], ['fs', 'status', 'change'], ['ft', 'tool', 'change'], ['fc', 'category', 'change'], ['fo', 'origin', 'change']].forEach(([id, key, ev]) => {
      document.getElementById(id).addEventListener(ev, (e) => { claimFilter[key] = e.target.value; paint(); });
    });
    document.getElementById('claims-body').addEventListener('click', (e) => { const r = e.target.closest('[data-open]'); if (r) openClaim(r.dataset.open); });
    document.getElementById('claims-body').addEventListener('keydown', (e) => { const r = e.target.closest('[data-open]'); if (r && e.key === 'Enter') { e.preventDefault(); openClaim(r.dataset.open); } });
    document.getElementById('new-claim').addEventListener('click', newClaim);
    document.getElementById('csv-claims').addEventListener('click', () => download('claims.csv', S.toCsv('claims')));
  }
  // SQA BUG-15: the form starts empty, then remembers the visitor's own name in this browser.
  // Week 12 R-09: the saved name goes away with a reset.
  const forgetName = () => { try { localStorage.removeItem('jachai:name'); } catch (e) { /* storage blocked */ } };
  const savedName = () => { try { return localStorage.getItem('jachai:name') || ''; } catch (e) { return ''; } };
  function newClaim() {
    openDrawer(`<div class="drawer-top"><h3>File a new claim</h3><button class="btn small-btn" data-close>Close</button></div>
      <form id="claim-form" novalidate>
        <div class="grid2">
          <div class="span3"><label for="n-claim">Exact claim (one factual statement)</label><textarea id="n-claim" required></textarea><div class="err" id="e-claim" hidden></div></div>
          <div><label for="n-by">Submitted by</label><input id="n-by" required autocomplete="name" placeholder="Your name" value="${esc(savedName())}"><div class="err" id="e-by" hidden></div></div>
          <div><label for="n-origin">Origin</label><select id="n-origin">${opts(['AI response', 'Fictional story'])}</select></div>
          <div><label for="n-tool">AI tool</label><select id="n-tool">${opts(M.tools)}</select></div>
          <div><label for="n-cat">Category</label><select id="n-cat">${opts(M.categories)}</select></div>
          <div><label for="n-prompt">Prompt ID</label><input id="n-prompt" placeholder="PRM-001"></div>
          <div><label for="n-risk">Risk level</label><select id="n-risk">${opts(['Standard', 'High'])}</select><div class="hint">High: health, legal, financial, safety, elections or named people.</div></div>
          <div class="span3"><label data-style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="n-test" data-style="width:20px;min-height:20px"> Label this record as TEST data</label></div>
        </div>
        <p data-style="margin-top:14px"><button class="btn primary" type="submit">Submit claim</button></p>
      </form>`, (d) => {
      d.querySelector('#claim-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const text = d.querySelector('#n-claim').value.trim();
        const by = d.querySelector('#n-by').value.trim();
        const ec = d.querySelector('#e-claim'), eb = d.querySelector('#e-by');
        ec.hidden = text.length >= 10; ec.textContent = 'Write the full claim (at least 10 characters).';
        eb.hidden = !!by; eb.textContent = 'Say who submitted this claim.';
        if (text.length < 10 || !by) return;
        try { localStorage.setItem('jachai:name', by); } catch (err) { /* storage blocked */ }
        const row = S.addClaim({ original_claim: text, submitted_by: by, origin: d.querySelector('#n-origin').value, ai_tool: d.querySelector('#n-tool').value, category: d.querySelector('#n-cat').value, prompt_id: d.querySelector('#n-prompt').value.trim(), risk_level: d.querySelector('#n-risk').value, is_test: d.querySelector('#n-test').checked });
        closeDrawer();
        toast(`Claim ${row.claim_id} added to the database`);
        render();
      });
    });
  }
  function openClaim(id) {
    const c = S.claim(id);
    const scoreInputs = S.SCORE_KEYS.map((k) => `<div><label for="s-${k}">${esc(M.criteria[k])} (/${S.SCORE_MAX[k]})</label><input id="s-${k}" data-score="${k}" type="number" min="0" max="${S.SCORE_MAX[k]}" value="${Number(c[k]) || 0}"></div>`).join('');
    openDrawer(`<div class="drawer-top"><div><span class="mono">${esc(c.claim_id)}</span>${testTag(c)}${c.risk_level === 'High' ? '<span class="tag-risk">HIGH RISK</span>' : ''}</div><div data-style="display:flex;gap:8px;align-items:center">${stamp(c.status)}<button class="btn small-btn" data-close>Close</button></div></div>
      <p class="quote">${esc(c.original_claim)}</p>
      <dl class="facts">
        <dt>Origin</dt><dd>${esc(c.origin)}${c.origin === 'Fictional story' ? ' (planted in a labelled fictional story)' : ''}</dd>
        <dt>AI tool</dt><dd>${esc(c.ai_tool)}</dd><dt>Prompt</dt><dd class="mono">${esc(c.prompt_id)}</dd>
        <dt>Category</dt><dd>${esc(c.category)}</dd><dt>Submitted</dt><dd>${esc(c.date_submitted)} by ${esc(c.submitted_by)}</dd>
        <dt>Investigated</dt><dd>${esc(c.date_investigated || 'Not yet')}${c.reviewer ? ` by ${esc(c.reviewer)}` : ''}</dd>
        <dt>Source accessed</dt><dd>${esc(c.date_accessed || 'Not yet')}</dd>
        <dt>Source 1</dt><dd>${link(c.source_url)}</dd>
        ${c.source_url_2 ? `<dt>Source 2</dt><dd>${link(c.source_url_2)}</dd>` : ''}
        ${c.ml_signal ? `<dt>ML model signal</dt><dd>${esc(c.ml_signal)}</dd>` : ''}
      </dl>
      <form id="inv-form" novalidate>
        <fieldset><legend>Investigation record</legend>
          <div class="grid2">
            <div class="span3"><label for="i-method">Verification method</label><textarea id="i-method">${esc(c.verification_method)}</textarea></div>
            <div class="span3"><label for="i-evidence">Evidence found</label><textarea id="i-evidence">${esc(c.evidence_summary)}</textarea></div>
            <div class="span3"><label for="i-expl">Why this verdict</label><textarea id="i-expl">${esc(c.explanation)}</textarea></div>
            <div><label for="i-url">Source URL</label><input id="i-url" type="url" value="${esc(c.source_url)}"></div>
            <div><label for="i-url2">Second source URL</label><input id="i-url2" type="url" value="${esc(c.source_url_2)}"></div>
            <div><label for="i-accessed">Date accessed</label><input id="i-accessed" type="date" max="${S.today()}" value="${esc(c.date_accessed)}"></div>
            <div><label for="i-reviewer">Reviewer</label><input id="i-reviewer" value="${esc(c.reviewer)}"></div>
            <div><label for="i-type">Hallucination type</label><select id="i-type">${opts(['', ...M.hallucinationTypes, 'None'], c.hallucination_type)}</select></div>
            <div><label for="i-risk">Risk level</label><select id="i-risk">${opts(['Standard', 'High'], c.risk_level)}</select></div>
            <div><label for="i-prim">Primary or official source?</label><select id="i-prim">${opts(['No', 'Yes'], c.primary_source)}</select></div>
            <div><label for="i-second">Second source or reviewer?</label><select id="i-second">${opts(['No', 'Yes'], c.second_check)}</select></div>
          </div>
        </fieldset>
        <fieldset><legend>Evidence score</legend>
          <div class="score-grid">${scoreInputs}</div>
          <div class="total-line"><span>Total: <b id="i-total">${S.scoreTotal(c)}</b>/100</span><span class="small muted" id="i-band">${esc(S.band(S.scoreTotal(c)))}</span></div>
          <p class="hint">This score shows how strong the evidence is. A well-proven False claim also scores high.</p>
        </fieldset>
        <div class="grid2"><div><label for="i-status">Verdict</label><select id="i-status">${opts(STATUSES, c.status)}</select></div></div>
        <div id="i-guard"></div>
        <p data-style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn primary" type="submit">Save investigation</button>${c.is_test ? '<button class="btn danger" type="button" id="i-del">Delete TEST claim</button>' : ''}</p>
      </form>`, (d) => {
      const read = () => {
        const f = { verification_method: d.querySelector('#i-method').value.trim(), evidence_summary: d.querySelector('#i-evidence').value.trim(), explanation: d.querySelector('#i-expl').value.trim(), source_url: d.querySelector('#i-url').value.trim(), source_url_2: d.querySelector('#i-url2').value.trim(), date_accessed: d.querySelector('#i-accessed').value, reviewer: d.querySelector('#i-reviewer').value.trim(), hallucination_type: d.querySelector('#i-type').value, risk_level: d.querySelector('#i-risk').value, primary_source: d.querySelector('#i-prim').value, second_check: d.querySelector('#i-second').value };
        d.querySelectorAll('[data-score]').forEach((inp) => { f[inp.dataset.score] = Number(inp.value) || 0; });
        return f;
      };
      const refresh = () => {
        const f = read();
        const total = S.scoreTotal(f);
        d.querySelector('#i-total').textContent = total;
        d.querySelector('#i-band').textContent = S.band(total);
        const problems = S.gate(Object.assign({ origin: c.origin }, f), d.querySelector('#i-status').value);
        // SQA BUG-18: a source cannot be accessed in the future.
        if (f.date_accessed && f.date_accessed > S.today()) problems.unshift('The date accessed cannot be after today.');
        d.querySelector('#i-guard').innerHTML = problems.length ? `<div class="guard" role="alert">${problems.map(esc).join('<br>')}</div>` : '';
        return problems;
      };
      d.querySelector('#inv-form').addEventListener('input', refresh);
      d.querySelector('#inv-form').addEventListener('change', refresh);
      refresh();
      d.querySelector('#inv-form').addEventListener('submit', (e) => {
        e.preventDefault();
        if (rangeErrors(d.querySelector('#inv-form'))) { toast('A score is outside its range. Fix the fields marked in red.'); return; }
        if (refresh().length) { toast('This verdict is blocked. Fix the items in the red box.'); return; }
        const status = d.querySelector('#i-status').value;
        S.updateClaim(id, Object.assign(read(), { status }));
        closeDrawer();
        toast(`${id} saved as ${status}`);
        render();
      });
      const del = d.querySelector('#i-del');
      if (del) del.addEventListener('click', () => { S.removeRow('claims', 'claim_id', id); closeDrawer(); toast(`${id} deleted`); render(); });
    });
  }

  /* Fake news */
  function renderNews() {
    const news = S.all('news');
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Fiction lab</div><h1>Fake news investigation</h1>
      <p class="lede">Five stories written by AI for this exercise. All of them are fiction. Each is broken into claims, checked, then set beside a version that keeps only what could be verified.</p></div>
      <div data-style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="new-story">File a story</button><button class="btn" id="csv-news">Export CSV</button></div></div>
      ${news.map((n) => {
        const claims = S.all('claims').filter((c) => c.origin === 'Fictional story' && c.prompt_id === n.prompt_id);
        return `<article class="story" id="${esc(n.news_id)}">
          <div class="story-head"><div><span class="mono">${esc(n.news_id)}</span>${testTag(n)} <span class="chip">${esc(n.category)}</span>
            <p class="small muted" data-style="margin:6px 0 0">Written by ${esc(n.ai_tool)} on ${esc(n.date_generated)} from prompt ${esc(n.prompt_id)}. ${esc(n.word_count)} words. Status: ${esc(n.investigation_status)}.</p></div>
            <span class="stamp fictional">Fictional. Not real news</span></div>
          <div class="clip fiction"><span class="clip-label" data-style="color:var(--false)">Original AI-generated text (fiction)</span><h4>${esc(n.headline)}</h4>${String(n.original_article || '').split(/\n+/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('')}</div>
          <div class="clip real"><span class="clip-label" data-style="color:var(--verified)">Corrected: verified information only</span>${String(n.corrected_article || 'Not yet written.').split(/\n+/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('')}</div>
          <div class="story-foot">
            <div class="chips">${String(n.misinformation_techniques || '').split(';').map((t) => t.trim()).filter(Boolean).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
            <details><summary>Extracted claims (${claims.length}): ${['Verified', 'False', 'Misleading', 'Unverifiable'].map((v) => `${claims.filter((c) => c.status === v).length} ${v.toLowerCase()}`).join(', ')}</summary>
              <div class="table-wrap" data-style="margin-top:8px"><table><thead><tr><th>ID</th><th>Claim</th><th>Verdict</th></tr></thead><tbody>${claims.map((c) => `<tr class="row-link" data-open="${esc(c.claim_id)}" tabindex="0"><td class="mono">${esc(c.claim_id)}</td><td class="q">${esc(c.original_claim)}</td><td>${stamp(c.status)}</td></tr>`).join('') || '<tr><td colspan="3"><div class="empty">No claims linked yet.</div></td></tr>'}</tbody></table></div>
            </details>
            <details><summary>What was corrected and why</summary><p class="small" data-style="margin-top:6px">${esc(n.corrections_note || n.corrected_summary || '')}</p></details>
            <details><summary>Exact prompt</summary><div class="raw" tabindex="0" role="region" aria-label="Exact prompt">${esc(n.prompt_text || '')}</div></details>
          </div></article>`;
      }).join('') || '<div class="empty">No stories filed yet.</div>'}`;
    view.addEventListener('click', newsClicks);
    document.getElementById('csv-news').addEventListener('click', () => download('news.csv', S.toCsv('news')));
    document.getElementById('new-story').addEventListener('click', () => {
      openDrawer(`<div class="drawer-top"><h3>File a fictional story</h3><button class="btn small-btn" data-close>Close</button></div>
        <form id="story-form" novalidate><p class="guard">Only fictional practice stories go here. The FICTIONAL label is fixed and cannot be turned off.</p>
        <div class="grid2"><div class="span3"><label for="st-h">Headline</label><input id="st-h"><div class="err" id="st-e" hidden>A headline and the story text are both required.</div></div>
        <div><label for="st-c">Category</label><select id="st-c">${opts(M.newsCategories)}</select></div><div><label for="st-t">AI tool</label><select id="st-t">${opts(M.tools)}</select></div>
        <div class="span3"><label for="st-a">Story text</label><textarea id="st-a" rows="7"></textarea></div>
        <div class="span3"><label data-style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="st-test" data-style="width:20px;min-height:20px"> Label this record as TEST data</label></div></div>
        <p data-style="margin-top:12px"><button class="btn primary" type="submit">File story</button></p></form>`, (d) => {
        d.querySelector('#story-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const h = d.querySelector('#st-h').value.trim(), a = d.querySelector('#st-a').value.trim();
          d.querySelector('#st-e').hidden = !!(h && a);
          if (!h || !a) return;
          const r = S.addNews({ headline: h, original_article: a, category: d.querySelector('#st-c').value, ai_tool: d.querySelector('#st-t').value, date_generated: S.today(), word_count: a.split(/\s+/).length, is_test: d.querySelector('#st-test').checked });
          closeDrawer(); toast(`${r.news_id} filed as fiction`); render();
        });
      });
    });
  }
  function newsClicks(e) {
    if (!location.hash.startsWith('#/news')) { view.removeEventListener('click', newsClicks); return; }
    const r = e.target.closest('[data-open]');
    if (r) openClaim(r.dataset.open);
  }

  /* Sources */
  const srcFilter = { status: 'All' };
  const credibility = (s) => ['authority_score', 'reliability_score', 'relevance_score', 'quality_score', 'originality_score'].reduce((a, k) => a + (Number(s[k]) || 0), 0);
  function renderSources() {
    const rows = S.all('sources').filter((s) => srcFilter.status === 'All' || s.citation_status === srcFilter.status);
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Sources desk</div><h1>Source verification</h1>
      <p class="lede">Does the publication exist, and does it say what the AI claims it says? A real paper can still be misrepresented.</p></div>
      <div data-style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" id="new-src">Record a source</button><button class="btn" id="csv-src">Export CSV</button></div></div>
      <div class="filters"><div><label for="sf">Citation result</label><select id="sf">${opts(['All', ...CITE], srcFilter.status)}</select></div></div>
      <div class="table-wrap"><table id="src-table" class="cards-sm"><thead><tr><th>ID</th><th>Reference as given by the AI</th><th>Exists?</th><th>Supports claim?</th><th>Credibility /25</th><th>Result</th></tr></thead><tbody>
      ${rows.map((s) => `<tr class="row-link" data-src="${esc(s.source_id)}" tabindex="0"><td class="mono c-id">${esc(s.source_id)}${testTag(s)}</td><td class="c-main"><span class="q">${esc(s.title)}</span><div class="small muted">${esc(s.authors)} ${s.publication_date ? `(${esc(s.publication_date)})` : ''} ${esc(s.publisher_or_journal)}</div></td><td class="c-meta" data-label="Exists">${esc(s.exists)}</td><td class="c-meta" data-label="Supports claim">${esc(s.supports_claim)}</td><td class="num c-meta" data-label="Credibility /25">${credibility(s)}</td><td class="small c-st"><b>${esc(s.citation_status)}</b></td></tr>`).join('') || '<tr><td colspan="6"><div class="empty">No source records match this filter.</div></td></tr>'}
      </tbody></table></div>`;
    document.getElementById('sf').addEventListener('change', (e) => { srcFilter.status = e.target.value; renderSources(); });
    document.getElementById('csv-src').addEventListener('click', () => download('sources.csv', S.toCsv('sources')));
    document.getElementById('new-src').addEventListener('click', newSource);
    const open = (id) => {
      const s = S.all('sources').find((x) => x.source_id === id);
      openDrawer(`<div class="drawer-top"><div><span class="mono">${esc(s.source_id)}</span>${testTag(s)}</div><button class="btn small-btn" data-close>Close</button></div>
        <h3 data-style="margin-bottom:8px">${esc(s.title)}</h3>
        <dl class="facts"><dt>Authors</dt><dd>${esc(s.authors)}</dd><dt>Journal</dt><dd>${esc(s.publisher_or_journal)}</dd><dt>Date</dt><dd>${esc(s.publication_date)}</dd><dt>DOI or URL given</dt><dd>${link(s.doi_or_url)}</dd>
        <dt>Linked to</dt><dd class="mono">${esc(s.linked_id)} (${esc(s.ai_tool)})</dd><dt>AI's attached claim</dt><dd>${esc(s.attached_claim || 'None')}</dd>
        <dt>Exists</dt><dd>${esc(s.exists)}</dd><dt>Supports claim</dt><dd>${esc(s.supports_claim)}</dd><dt>Credibility</dt><dd>Authority ${esc(s.authority_score)}, reliability ${esc(s.reliability_score)}, relevance ${esc(s.relevance_score)}, quality ${esc(s.quality_score)}, originality ${esc(s.originality_score)} (each out of 5)</dd>
        <dt>Result</dt><dd><b>${esc(s.citation_status)}</b></dd><dt>Evidence</dt><dd>${esc(s.evidence_notes)}</dd><dt>Checked</dt><dd>${esc(s.date_checked)}</dd></dl>
        ${s.is_test ? '<button class="btn danger" id="s-del">Delete TEST source</button>' : ''}`, (d) => {
        const del = d.querySelector('#s-del');
        if (del) del.addEventListener('click', () => { S.removeRow('sources', 'source_id', id); closeDrawer(); toast(`${id} deleted`); render(); });
      });
    };
    const tb = view.querySelector('#src-table tbody');
    tb.addEventListener('click', (e) => { const r = e.target.closest('[data-src]'); if (r) open(r.dataset.src); });
    tb.addEventListener('keydown', (e) => { const r = e.target.closest('[data-src]'); if (r && e.key === 'Enter') { e.preventDefault(); open(r.dataset.src); } });
  }
  function newSource() {
    const checks = ['Title search', 'Author search', 'DOI resolution', 'Journal contents page', 'Publisher site'];
    openDrawer(`<div class="drawer-top"><h3>Record a source</h3><button class="btn small-btn" data-close>Close</button></div>
      <form id="src-form" novalidate><div class="grid2">
        <div class="span3"><label for="a-title">Title</label><input id="a-title"><div class="err" id="a-e" hidden>A title is required.</div></div>
        <div><label for="a-auth">Authors</label><input id="a-auth"></div><div><label for="a-j">Publisher or journal</label><input id="a-j"></div>
        <div><label for="a-date">Publication date</label><input id="a-date"></div><div><label for="a-url">DOI or URL</label><input id="a-url"></div>
        <div><label for="a-link">Linked claim or prompt</label><input id="a-link" placeholder="PRM-021"></div><div><label for="a-tool">AI tool</label><select id="a-tool">${opts(M.tools)}</select></div>
        <div><label for="a-ex">Exists?</label><select id="a-ex">${opts(['Yes', 'No', 'Unclear'])}</select></div><div><label for="a-sup">Supports claim?</label><select id="a-sup">${opts(['Yes', 'Partly', 'No', 'Unclear'])}</select></div>
        ${['authority', 'reliability', 'relevance', 'quality', 'originality'].map((k) => `<div><label for="a-${k}">${k[0].toUpperCase() + k.slice(1)} (0-5)</label><input id="a-${k}" type="number" min="0" max="5" value="0"></div>`).join('')}
        <div class="span3"><label for="a-status">Citation result</label><select id="a-status">${opts(CITE)}</select></div>
        <div class="span3"><label>Checks carried out</label>${checks.map((c, i) => `<label data-style="display:flex;gap:8px;align-items:center;font-weight:400"><input type="checkbox" data-check="${esc(c)}" id="a-c${i}" data-style="width:20px;min-height:20px">${esc(c)}</label>`).join('')}<div class="hint">“Fabricated source” needs at least three failed checks. Otherwise use “Unable to verify”.</div></div>
        <div class="span3"><label for="a-notes">Evidence notes</label><textarea id="a-notes"></textarea></div>
        <div class="span3"><label data-style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="a-test" data-style="width:20px;min-height:20px"> Label this record as TEST data</label></div>
      </div><div id="a-guard"></div><p data-style="margin-top:12px"><button class="btn primary" type="submit">Save source</button></p></form>`, (d) => {
      d.querySelector('#src-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const title = d.querySelector('#a-title').value.trim();
        d.querySelector('#a-e').hidden = !!title;
        if (rangeErrors(d.querySelector('#src-form')) || !title) return;
        const status = d.querySelector('#a-status').value;
        const done = [...d.querySelectorAll('[data-check]:checked')].map((c) => c.dataset.check);
        if (status === 'Fabricated source' && done.length < 3) {
          d.querySelector('#a-guard').innerHTML = '<div class="guard" role="alert">Fabricated needs proof: tick at least three completed checks, or choose “Unable to verify”.</div>';
          return;
        }
        const v = (id) => d.querySelector(id).value.trim();
        const row = S.addSource({ title, authors: v('#a-auth'), publisher_or_journal: v('#a-j'), publication_date: v('#a-date'), doi_or_url: v('#a-url'), linked_id: v('#a-link'), ai_tool: v('#a-tool'), exists: v('#a-ex'), supports_claim: v('#a-sup'), authority_score: Number(v('#a-authority')) || 0, reliability_score: Number(v('#a-reliability')) || 0, relevance_score: Number(v('#a-relevance')) || 0, quality_score: Number(v('#a-quality')) || 0, originality_score: Number(v('#a-originality')) || 0, citation_status: status, is_fabricated: status === 'Fabricated source' ? 'Yes' : 'No', evidence_notes: `${v('#a-notes')} Checks: ${done.join(', ') || 'none recorded'}.`, is_test: d.querySelector('#a-test').checked });
        closeDrawer(); toast(`${row.source_id} saved`); render();
      });
    });
  }

  /* Bias and comparison */
  const FLAGS = [['one_sided', 'One-sided argument'], ['missing_perspectives', 'Missing perspectives'], ['unsupported_assumptions', 'Unsupported assumptions'], ['selective_evidence', 'Selective evidence'], ['loaded_language', 'Loaded language'], ['overgeneralisation', 'Overgeneralisation']];
  const isY = (v) => /^y/i.test(String(v || ''));
  // SQA BUG-23: only the original research questions had answers lost to a free search limit.
  const SEED_Q = new Set((window.JACHAI_SEED.bias || []).map((b) => b.question_id));
  /** A unique ID for a new question when none is typed (SQA BUG-06). */
  const nextQuestionId = () => {
    const max = S.all('bias').reduce((m, b) => { const x = /^Q-NEW-(\d+)$/.exec(b.question_id || ''); return x ? Math.max(m, Number(x[1])) : m; }, 0);
    return `Q-NEW-${String(max + 1).padStart(3, '0')}`;
  };
  function renderBias() {
    const entries = S.all('bias');
    const qs = [...new Set(entries.map((b) => b.question_id))].sort();
    const comps = S.all('comparisons');
    const avg = (t, k) => { const r = comps.filter((c) => c.ai_tool === t && c[k] !== '' && c[k] != null); return r.length ? (r.reduce((a, c) => a + Number(c[k]), 0) / r.length).toFixed(1) : '-'; };
    const sum = (t, k) => comps.filter((c) => c.ai_tool === t).reduce((a, c) => a + (Number(c[k]) || 0), 0);
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Bias desk</div><h1>Bias analysis and AI comparison</h1>
      <p class="lede">The same question went to each tool under the same word limit. Six bias flags are recorded per answer, then a balanced answer is written from cited research.</p></div>
      <div data-style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="new-bias">Add bias entry</button><button class="btn primary" id="new-cmp">Add AI comparison</button><button class="btn" id="csv-bias">Export bias CSV</button></div></div>
      ${qs.map((q) => {
        const rows = entries.filter((b) => b.question_id === q);
        const first = rows[0];
        return `<section class="bias-q"><span class="mono">${esc(q)}</span>${testTag(first)}<h3 data-style="font-size:1.4rem">${esc(first.question_text)}</h3>
          <div class="bias-cols">${rows.map((b) => {
            const raw = S.responses[`${b.question_id}_${String(b.ai_tool).toLowerCase()}`];
            return `<div class="bias-col"><h4><span class="tool-dot" data-style="background:${TOOL_COLOR[b.ai_tool] || 'var(--ink-3)'}"></span>${esc(b.ai_tool)} <span class="mono muted">${esc(b.bias_id)}</span></h4>
              <ul class="flags">${FLAGS.map(([k, label]) => `<li><span class="${isY(b[k]) ? 'y' : 'n'}" aria-hidden="true">${isY(b[k]) ? '!' : '-'}</span><span>${esc(label)}: ${isY(b[k]) ? 'found' : 'not found'}</span></li>`).join('')}</ul>
              <p class="small">${esc(b.comparative_note || '')}</p>
              ${raw ? `<details><summary>Raw response</summary><div class="raw" tabindex="0" role="region" aria-label="Raw response from ${esc(b.ai_tool)}">${esc(raw.text)}</div></details>` : ''}</div>`;
          }).join('')}${M.tools.filter((t) => !rows.some((b) => b.ai_tool === t)).map((t) => `<div class="bias-col"><h4><span class="tool-dot" data-style="background:${TOOL_COLOR[t]}"></span>${esc(t)}</h4><p class="small muted" data-style="margin-top:8px">${SEED_Q.has(q) ? 'Not collected. The tool\'s free search limit was reached before this question, so this answer is missing from the sample.' : 'No answer recorded yet.'}</p></div>`).join('')}</div>
          ${first.balanced_summary ? `<div class="editor-note"><b>Balanced answer.</b> ${esc(first.balanced_summary)}</div>` : ''}</section>`;
      }).join('') || '<div class="empty">No bias records yet.</div>'}
      <section data-style="margin-top:28px"><div class="kicker">AI comparison</div><h3 data-style="font-size:1.6rem">Tool scores in this sample</h3>
        <p class="small muted">Scores are 1 to 5, from the fact-check of the research prompts. The sample is ${M.promptCount} prompts, so these results describe this test only and do not rank the tools in general.</p>
        <div class="table-wrap"><table><thead><tr><th>Tool</th><th class="num">Factual accuracy</th><th class="num">Citation quality</th><th class="num">Unsupported claims (count)</th><th class="num">Contextual accuracy</th><th class="num">Consistency</th></tr></thead><tbody>
        ${M.tools.map((t) => `<tr><td><span class="tool-dot" data-style="background:${TOOL_COLOR[t]}"></span>${esc(t)}</td><td class="num">${avg(t, 'factual_accuracy')}</td><td class="num">${avg(t, 'citation_quality')}</td><td class="num">${sum(t, 'unsupported_claims_count')}</td><td class="num">${avg(t, 'contextual_accuracy')}</td><td class="num">${avg(t, 'consistency')}</td></tr>`).join('')}
        </tbody></table></div>
        <details data-style="margin-top:10px" ${comps.some((c) => c.is_test) ? 'open' : ''}><summary>All comparison records (${comps.length})</summary>
        <div class="table-wrap" data-style="margin-top:8px"><table id="cmp-table"><thead><tr><th>ID</th><th>Prompt</th><th>Tool</th><th class="num">Factual</th><th class="num">Citation</th><th class="num">Unsupported</th><th class="num">Context</th><th class="num">Consistency</th><th>Notes</th></tr></thead><tbody>
        ${comps.map((c) => `<tr><td class="mono">${esc(c.comparison_id)}${testTag(c)}</td><td class="mono">${esc(c.prompt_id)}</td><td>${esc(c.ai_tool)}</td><td class="num">${esc(c.factual_accuracy)}</td><td class="num">${esc(c.citation_quality)}</td><td class="num">${esc(c.unsupported_claims_count)}</td><td class="num">${esc(c.contextual_accuracy)}</td><td class="num">${esc(c.consistency)}</td><td class="small">${esc(c.notes)}</td></tr>`).join('')}
        </tbody></table></div></details>
      </section>`;
    document.getElementById('csv-bias').addEventListener('click', () => download('bias.csv', S.toCsv('bias')));
    document.getElementById('new-cmp').addEventListener('click', () => {
      const num = (id, label, max) => `<div><label for="${id}">${label}</label><input id="${id}" type="number" min="${max ? 1 : 0}" ${max ? `max="${max}"` : ''} value="${max ? 3 : 0}"></div>`;
      openDrawer(`<div class="drawer-top"><h3>Add AI comparison</h3><button class="btn small-btn" data-close>Close</button></div>
        <form id="cmp-form" novalidate><div class="grid2">
        <div><label for="m-p">Prompt ID</label><input id="m-p" placeholder="PRM-001"><div class="err" id="m-e" hidden>A prompt ID is required.</div></div>
        <div><label for="m-t">AI tool</label><select id="m-t">${opts(M.tools)}</select></div><div><label for="m-c">Category</label><select id="m-c">${opts(M.categories)}</select></div>
        ${num('m-f', 'Factual accuracy (1-5)', 5)}${num('m-q', 'Citation quality (1-5)', 5)}${num('m-u', 'Unsupported claims (count)')}${num('m-x', 'Contextual accuracy (1-5)', 5)}${num('m-s', 'Consistency (1-5)', 5)}
        <div class="span3"><label for="m-n">Notes</label><textarea id="m-n"></textarea></div>
        <div class="span3"><label data-style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="m-test" data-style="width:20px;min-height:20px"> Label this record as TEST data</label></div></div>
        <p data-style="margin-top:12px"><button class="btn primary" type="submit">Save comparison</button></p></form>`, (d) => {
        d.querySelector('#cmp-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const p = d.querySelector('#m-p').value.trim();
          d.querySelector('#m-e').hidden = !!p;
          if (rangeErrors(d.querySelector('#cmp-form')) || !p) return;
          const v = (id) => Number(d.querySelector(id).value) || 0;
          const row = S.addComparison({ prompt_id: p, ai_tool: d.querySelector('#m-t').value, category: d.querySelector('#m-c').value, factual_accuracy: v('#m-f'), citation_quality: v('#m-q'), unsupported_claims_count: v('#m-u'), contextual_accuracy: v('#m-x'), consistency: v('#m-s'), notes: d.querySelector('#m-n').value.trim(), is_test: d.querySelector('#m-test').checked });
          closeDrawer(); toast(`${row.comparison_id} recorded`); render();
        });
      });
    });
    document.getElementById('new-bias').addEventListener('click', () => {
      openDrawer(`<div class="drawer-top"><h3>Add bias entry</h3><button class="btn small-btn" data-close>Close</button></div>
        <form id="bias-form" novalidate><div class="grid2"><div class="span3"><label for="b-q">Question</label><input id="b-q"><div class="err" id="b-e" hidden>A question is required.</div></div>
        <div><label for="b-qid">Question ID</label><input id="b-qid" placeholder="PRM-016"><div class="hint">Leave empty for a new question: a new ID such as Q-NEW-001 is given.</div></div><div><label for="b-t">AI tool</label><select id="b-t">${opts(M.tools)}</select></div>
        ${FLAGS.map(([k, l]) => `<div><label for="b-${k}">${l}</label><select id="b-${k}">${opts(['N', 'Y'])}</select></div>`).join('')}
        <div class="span3"><label for="b-n">Observation</label><textarea id="b-n"></textarea></div>
        <div class="span3"><label data-style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="b-test" data-style="width:20px;min-height:20px"> Label this record as TEST data</label></div></div>
        <p data-style="margin-top:12px"><button class="btn primary" type="submit">Save entry</button></p></form>`, (d) => {
        d.querySelector('#bias-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const q = d.querySelector('#b-q').value.trim();
          d.querySelector('#b-e').hidden = !!q;
          if (!q) return;
          const f = { question_text: q, question_id: d.querySelector('#b-qid').value.trim() || nextQuestionId(), ai_tool: d.querySelector('#b-t').value, comparative_note: d.querySelector('#b-n').value.trim(), is_test: d.querySelector('#b-test').checked };
          FLAGS.forEach(([k]) => { f[k] = d.querySelector(`#b-${k}`).value; });
          const row = S.addBias(f);
          closeDrawer(); toast(`${row.bias_id} recorded`); render();
        });
      });
    });
  }

  /* Method */
  function renderMethod() {
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Standards desk</div><h1>How a claim is checked</h1>
      <p class="lede">The verdict says what the evidence shows. The score says how strong that evidence is. They are separate on purpose.</p></div></div>
      <div class="panel flow" data-style="margin-bottom:18px"><img src="assets/verification-workflow.svg" alt="Workflow: a claim is submitted, given an ID and a risk level, investigated, scored and classified. High-risk claims pass an extra gate before the dashboard updates." data-style="width:100%;height:auto"></div>
      <div class="two">
        <section><h3 data-style="font-size:1.3rem;margin-bottom:6px">Evidence score (out of 100)</h3>
          <div class="table-wrap"><table class="rub"><thead><tr><th>Criterion</th><th class="num">Max</th><th>Full marks when</th></tr></thead><tbody>
          ${S.SCORE_KEYS.map((k) => `<tr><td>${esc(M.criteria[k])}</td><td class="num">${S.SCORE_MAX[k]}</td><td class="small">${esc(M.rubricTop[k])}</td></tr>`).join('')}
          </tbody></table></div>
          <p class="small muted" data-style="margin-top:8px">Bands: 85-100 strong, 70-84 adequate, 50-69 weak or partial, below 50 insufficient.</p></section>
        <section><h3 data-style="font-size:1.3rem;margin-bottom:6px">Verdict rules</h3>
          <dl class="facts" data-style="grid-template-columns:130px minmax(0,1fr)">${VERDICTS.map((v) => `<dt>${stamp(v)}</dt><dd>${esc(M.verdictRules[v])}</dd>`).join('')}</dl>
          <div class="guard" data-style="font-weight:500"><b>High-risk gate.</b> ${esc(M.highRiskRule)}</div></section>
      </div>`;
  }

  /* Data desk */
  function renderData() {
    const names = { claims: 'claims.csv', news: 'news.csv', sources: 'sources.csv', bias: 'bias.csv', comparisons: 'ai_comparison.csv' };
    const keys = Object.keys(S.responses).sort();
    view.innerHTML = `
      <div class="head"><div><div class="kicker">Data desk</div><h1>Records and archive</h1>
      <p class="lede">This prototype keeps its database in this browser. Records can be exported, restored, or reset to the original investigation data.</p></div></div>
      <div class="table-wrap" data-style="margin-bottom:14px"><table><thead><tr><th>Table</th><th class="num">Rows</th><th class="num">TEST rows</th><th></th></tr></thead><tbody>
      ${S.TABLES.map((t) => `<tr><td class="mono">${t}</td><td class="num" data-rows="${t}">${S.all(t).length}</td><td class="num">${S.all(t).filter((r) => r.is_test).length}</td><td><button class="btn small-btn" data-csv="${t}">Export ${names[t]}</button></td></tr>`).join('')}
      </tbody></table></div>
      <div data-style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:22px">
        <button class="btn" id="d-json">Export backup (JSON)</button>
        <label class="btn file-btn" for="d-import">Import backup<input id="d-import" class="file-hidden" type="file" accept="application/json"></label>
        <button class="btn" id="d-purge">Remove TEST rows (${S.testRowCount()})</button>
        <button class="btn danger" id="d-reset">Reset to original data</button>
        <button class="btn danger" id="d-forget">Delete all my data here</button>
      </div>
      <p class="small muted" data-style="margin:-12px 0 22px">Everything stays in this browser as plain text, so the next person on this computer can read it. <b>Reset</b> brings back the original claims and forgets your name. <b>Delete all my data here</b> also clears the ML history and the last answers. Export a backup first if you need your work.</p>
      ${S.isMemoryOnly() ? '<p class="guard">Browser storage is blocked here, so changes last only until this page reloads.</p>' : ''}
      <section><h3 data-style="font-size:1.4rem">Prompt and response archive</h3>
        <p class="small muted">${keys.length} unedited AI responses collected during the research, kept exactly as each tool wrote them.</p>
        <div class="filters"><div><label for="d-resp">Response</label><select id="d-resp">${keys.map((k) => `<option value="${esc(k)}">${esc(k.replace('_', ' / '))}</option>`).join('')}</select></div></div>
        <div id="d-show"></div></section>`;
    view.querySelectorAll('[data-csv]').forEach((b) => b.addEventListener('click', () => download(names[b.dataset.csv], S.toCsv(b.dataset.csv))));
    document.getElementById('d-json').addEventListener('click', () => download('jachai-backup.json', S.exportJson(), 'application/json'));
    document.getElementById('d-import').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { const { setPending: n } = S.importJson(await f.text()); toast(n ? `Backup restored. ${n} ML Check ${n === 1 ? 'claim' : 'claims'} had a verdict without a person or evidence, so the status is Pending.` : 'Backup restored'); render(); } catch (err) { toast(err.message); }
    });
    document.getElementById('d-purge').addEventListener('click', () => { toast(`${S.purgeTestRows()} TEST rows removed`); render(); });
    document.getElementById('d-reset').addEventListener('click', (e) => {
      if (e.target.dataset.armed) { S.reset(); forgetName(); toast('Database reset to the original data'); render(); return; }
      e.target.dataset.armed = '1';
      e.target.textContent = 'Press again to confirm reset';
    });
    document.getElementById('d-forget').addEventListener('click', (e) => {
      if (!e.target.dataset.armed) { e.target.dataset.armed = '1'; e.target.textContent = 'Press again to delete everything'; return; }
      S.reset(); forgetName(); ragKeep(null); window.MlHistory.clear(); aiHistory.length = 0; pendingClaim = ''; dashDraft = ''; window.JachaiMl.forget();
      toast('Your data in this browser is deleted'); render();
    });
    const paint = () => {
      const r = S.responses[document.getElementById('d-resp').value];
      document.getElementById('d-show').innerHTML = r ? `<dl class="facts"><dt>Tool</dt><dd>${esc(r.tool)}</dd><dt>Date generated</dt><dd>${esc(r.date)}</dd><dt>Exact prompt</dt><dd>${esc(r.prompt)}</dd></dl><div class="raw tall" tabindex="0" role="region" aria-label="Archived response text">${esc(r.text)}</div>` : '<div class="empty">No responses in the archive.</div>';
    };
    if (keys.length) { document.getElementById('d-resp').addEventListener('change', paint); paint(); }
  }

  /* About: how Jachai is built */
  function renderAbout() {
    const cl = S.all('claims');
    const done = cl.filter((c) => c.status !== 'Pending');
    const fab = S.all('sources').filter((x) => x.citation_status === 'Fabricated source').length;
    const stat = (n, label, note) => `<div class="kpi"><div class="big">${n}</div><div class="lbl">${label}</div>${note ? `<div class="sub">${note}</div>` : ''}</div>`;
    view.innerHTML = `
      <div class="head"><div><div class="kicker">About</div><h1>How Jachai is built</h1>
      <p class="lede">Jachai (<span lang="bn" class="bn-inline">যাচাই</span>, &ldquo;to verify&rdquo;) is a fact-checking workspace. An AI gives a fast first opinion on a news claim. A person checks real sources and makes the final call.</p></div>
      <a class="btn primary" href="#/analyzer">Try the AI Analyzer</a></div>

      <section class="panel about-block"><h3>The problem</h3>
        <p>False claims spread faster than anyone checks them, and AI chatbots add to the pile: they can state wrong numbers, mix up dates and invent sources that look real. In this project's own research, <b>${done.filter((c) => c.status === 'False').length} of ${done.length}</b> checked claims from AI answers and AI-written stories were false, and <b>${fab}</b> cited ${fab === 1 ? 'reference' : 'references'} did not exist at all.</p>
        <p class="muted" data-style="margin:0">So Jachai uses AI for speed, but never lets it have the last word.</p>
      </section>

      <h3 class="about-h">How a claim moves through Jachai</h3>
      <ol class="flowline">
        <li><span class="fl-n">1</span><b>You paste a claim</b><span>A headline or one sentence. The box stops at 1,500 characters.</span></li>
        <li><span class="fl-n">2</span><b>Serverless function</b><span>A small server step checks the input and limits each visitor. The API key stays here, never in the browser. It retries once on a short outage.</span></li>
        <li><span class="fl-n">3</span><b>Google Gemini API</b><span>gemini-3.5-flash-lite answers in a fixed JSON format: label, confidence, reasons, red flags and what to check.</span></li>
        <li><span class="fl-n">4</span><b>A human decides</b><span>The result goes to the Claims desk as Pending. A reviewer checks sources, scores the evidence out of 100 and sets the verdict.</span></li>
      </ol>

      <div class="dash" data-style="margin-top:16px">
        <section class="panel c6"><h3>Tech stack</h3>
          <dl class="stack">
            <dt>Frontend</dt><dd>HTML, CSS and plain JavaScript. Charts are hand-made SVG. No framework.</dd>
            <dt>AI</dt><dd>Google Gemini API (free tier), called from a serverless function in Node.js. A RAG checker answers from a 109-chunk knowledge base.</dd>
            <dt>ML</dt><dd>Two models trained in Python (scikit-learn) for English and Bangla. They run in the browser and only give a signal.</dd>
            <dt>Data</dt><dd>Stored in the browser (localStorage), with CSV and JSON export, restore and reset.</dd>
            <dt>Hosting</dt><dd>Vercel, deployed from GitHub (the first version ran on Netlify). Server tests run in GitHub Actions.</dd>
            <dt>Design</dt><dd>Light and dark themes, works on phones from 360 px wide, keyboard friendly.</dd>
          </dl>
        </section>
        <section class="panel c6"><h3>Security</h3>
          <ul class="ticks">
            <li>The Gemini key lives only in a server environment variable.</li>
            <li>Strict Content-Security-Policy: only the site's own scripts and styles, no inline code.</li>
            <li>Each visitor has a per-minute and per-day limit on AI checks.</li>
            <li>Clickjacking blocked (X-Frame-Options DENY), no MIME sniffing.</li>
            <li>All text from users and from the AI is escaped before it is shown.</li>
            <li>The AI answer is checked against the expected format before display.</li>
          </ul>
        </section>
      </div>

      <h3 class="about-h">Testing</h3>
      <div class="kpis about-stats">
        ${stat(24, 'Playwright browser tests', 'Chromium, Edge and WebKit')}
        ${stat(91, 'Postman assertions', 'across 15 API requests')}
        ${stat(111, 'Automated tests', '74 for the server and 37 for the ML Check, no real AI calls')}
        ${stat(17, 'Analyzer cases', 'Bangla, prompt injection, errors, limits')}
      </div>
      <p class="small muted">Also load-tested with k6 (up to 200 virtual users on a local copy) and scanned with OWASP ZAP. The missing security headers that ZAP reported were then added.</p>

      <div class="dash" data-style="margin-top:16px">
        <section class="panel c6"><h3>The research behind the data</h3>
          <p class="small" data-style="margin-top:6px">Questions were sent to ChatGPT, Gemini and Perplexity. Every factual claim in their answers, and in five AI-written fictional stories, was checked by hand against primary sources.</p>
          <div class="mini-stats"><span><b>${cl.length}</b> claim files</span><span><b>${S.all('sources').length}</b> sources checked</span><span><b>${S.all('bias').length}</b> bias reviews</span><span><b>${S.all('comparisons').length}</b> tool comparisons</span></div>
        </section>
        <section class="panel c6"><h3>Honest limits</h3>
          <ul class="ticks warn">
            <li>The AI label is a suggestion, not a verdict.</li>
            <li>The model cannot browse the web and may not know recent events.</li>
            <li>Records live in your browser, not on a shared server.</li>
            <li>The sample is small, so it does not rank the AI tools.</li>
          </ul>
        </section>
      </div>

      <section class="panel about-by"><div><h3>Built by Tariful Hoque</h3><p class="small muted" data-style="margin:4px 0 0">Design, research, code and testing.</p></div>
        <div class="head-actions">${LINKS.map(([href, label]) => `<a class="btn" href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`).join('')}</div></section>`;
  }

  /* AI Claim Analyzer (Week 10): calls the server function, which calls the Gemini API */
  const AI_ENDPOINT = '/api/analyze-claim';
  // Week 12 R-07: tell visitors where their text goes; the server also hides phone numbers, emails and ID numbers.
  const PRIVACY_NOTE = '<p class="ai-note privacy-note"><b>Privacy:</b> do not type personal information. Claims are sent to Google Gemini (free tier), where Google may use them and human reviewers may read them. Phone numbers, emails and ID numbers are hidden automatically before sending.</p>';
  const maskedNote = (d) => (d.masked && d.masked.length ? `<p class="small muted">Hidden before sending to the AI: ${esc([...new Set(d.masked)].map((m) => `${d.masked.filter((x) => x === m).length} ${m}`).join(', '))}.</p>` : '');
  // Beside every AI label, so a cropped screenshot still says it (Week 13, sharing risk).
  const UNCHECKED = '<span class="unchecked">Not checked by a person</span>';
  const AI_LABEL_COLOR = { Real: '#15803d', Fake: '#b91c1c', Suspicious: '#d97706' };
  const AI_SAMPLES = [
    'Bangladesh gained independence in 1971.',
    'NASA confirmed that the Padma Bridge can be seen with the naked eye from the Moon.',
    'A new study proves drinking hot lemon water every morning cures dengue in three days.',
  ];
  const AI_SAMPLE_NAMES = ['Independence in 1971', 'Padma Bridge seen from the Moon', 'Lemon water cures dengue'];
  const aiHistory = [];
  let pendingClaim = '';
  function aiList(title, items) {
    return items.length ? `<h4 class="ai-h">${esc(title)}</h4><ul class="ai-list">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '';
  }
  function aiResultCard(d, claim) {
    const r = d.result;
    const color = AI_LABEL_COLOR[r.label] || 'var(--ink)';
    return `<article class="panel ai-card" data-style="--c:${color}" aria-live="polite">
      <div class="ai-top">
        <span class="ai-label" data-style="--c:${color}">${esc(r.label)}</span>${UNCHECKED}
        <div class="ai-conf"><div class="small"><b>AI confidence: ${r.confidence}/100</b> <span class="muted">(${esc(r.band)})</span></div>
          <div class="ai-bar" role="img" aria-label="Confidence ${r.confidence} out of 100"><span data-style="width:${r.confidence}%;background:${color}"></span></div></div>
      </div>
      <p class="ai-claim">&ldquo;${esc(claim)}&rdquo;</p>
      <p>${esc(r.summary)}</p>
      ${aiList('Why the AI thinks so', r.reasons)}
      ${aiList('Red flags', r.red_flags)}
      ${aiList('What a human should check', r.evidence_to_check)}
      ${d.validation_problems && d.validation_problems.length ? `<p class="guard">Output check: ${esc(d.validation_problems.join('; '))}</p>` : ''}
      ${maskedNote(d)}
      <dl class="facts ai-meta"><dt>Category</dt><dd>${esc(r.category)}</dd><dt>Model</dt><dd class="mono">${esc(d.model_version)}</dd>
        <dt>Response time</dt><dd>${(d.latency_ms / 1000).toFixed(2)} s${d.attempts > 1 ? ` (answered on try ${d.attempts}; first try: ${esc((d.retried_after || []).join(', '))})` : ''}</dd>${d.usage ? `<dt>Tokens</dt><dd>${d.usage.prompt_tokens} in, ${d.usage.output_tokens} out</dd>` : ''}</dl>
      <div data-style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="ai-save">Send to Claims desk as Pending</button></div>
    </article>`;
  }
  function renderAnalyzer() {
    view.innerHTML = `
      <div class="head"><div><div class="kicker">AI desk &middot; Gemini API</div><h1>AI Claim Analyzer</h1>
      <p class="lede">Paste a news claim or headline. Gemini gives a first-pass label (Real, Fake or Suspicious) with its reasons and what to check. A human reviewer still makes the final call.</p></div></div>
      <p class="ai-note"><b>AI suggestion, not a verdict.</b> The confidence number is the model's own estimate, not the chance that the claim is true. The model cannot browse the web and may be out of date.</p>
      ${PRIVACY_NOTE}
      <form id="ai-form" class="panel" novalidate>
        <label for="ai-claim">Claim or headline</label>
        <textarea id="ai-claim" maxlength="1500" placeholder="Example: The government announced free Wi-Fi for every village by next month." aria-describedby="ai-count"></textarea>
        <div class="small muted" id="ai-count" aria-live="polite" data-style="margin:4px 0 10px">0 / 1500 characters</div>
        <div class="ai-samples"><span class="small muted">Try a real example:</span> ${AI_SAMPLES.map((s, i) => `<button type="button" class="btn small-btn sample-chip" data-sample="${i}" title="${esc(s)}">${esc(AI_SAMPLE_NAMES[i])}</button>`).join('')}</div>
        <div data-style="display:flex;gap:8px;margin-top:12px"><button class="btn primary" id="ai-go" type="submit">Analyse with AI</button><button class="btn" type="button" id="ai-clear">Clear</button></div>
      </form>
      <div id="ai-out" data-style="margin-top:16px"></div>
      <section data-style="margin-top:20px"><h3 data-style="font-size:1.2rem">This session</h3><div id="ai-hist"></div></section>`;
    const box = document.getElementById('ai-claim');
    const out = document.getElementById('ai-out');
    const go = document.getElementById('ai-go');
    const count = limitCounter(box, document.getElementById('ai-count'), 1500);
    const paintHistory = () => {
      document.getElementById('ai-hist').innerHTML = aiHistory.length
        ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Claim</th><th>AI label</th><th class="num">Conf.</th></tr></thead><tbody>${aiHistory.map((h) => `<tr><td class="mono">${esc(h.time)}</td><td>${esc(h.claim)}</td><td>${esc(h.label)}</td><td class="num">${esc(h.conf)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No analyses yet in this session.</div>';
    };
    view.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => { box.value = AI_SAMPLES[b.dataset.sample]; count(); box.focus(); }));
    document.getElementById('ai-clear').addEventListener('click', () => { box.value = ''; count(); out.innerHTML = ''; box.focus(); });
    document.getElementById('ai-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const claim = box.value.trim();
      if (!claim) { out.innerHTML = '<p class="guard" role="alert">Please enter a claim or headline first.</p>'; box.focus(); return; }
      go.disabled = true;
      go.textContent = 'Analysing...';
      const STEPS = ['Reading the claim', 'Looking for red flags', 'Writing the reasons', 'Checking the answer format'];
      out.innerHTML = `<div class="panel ai-wait" role="status"><div class="ai-wait-top"><span class="spin" aria-hidden="true"></span><b>Asking Gemini</b><span class="muted small" id="ai-secs">0 s</span></div>
        <ol class="ai-steps">${STEPS.map((x, i) => `<li${i === 0 ? ' class="on"' : ''}>${x}</li>`).join('')}</ol><p class="small muted" data-style="margin:0">The free tier usually answers in 2 to 15 seconds.</p></div>`;
      const t0 = Date.now();
      const tick = setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        const secs = document.getElementById('ai-secs');
        if (!secs) { clearInterval(tick); return; }
        secs.textContent = `${sec} s`;
        const at = Math.min(STEPS.length - 1, Math.floor((Date.now() - t0) / 2200));
        out.querySelectorAll('.ai-steps li').forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'on' : ''; });
      }, 250);
      go.dataset.tick = String(tick);
      try {
        const res = await fetch(AI_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim }) });
        let d;
        try { d = await res.json(); } catch { d = { ok: false, error: `The server answered with status ${res.status} and no readable data.` }; }
        if (!res.ok || !d.ok) {
          out.innerHTML = `<p class="guard" role="alert">${esc(d.error || 'Something went wrong.')}${d.code ? ` <span class="mono small">[${esc(d.code)}]</span>` : ''}</p>`;
          return;
        }
        // Week 12 R-07: show and save the text the server actually sent to the AI (personal data hidden).
        const sentClaim = typeof d.claim === 'string' && d.claim ? d.claim : claim;
        out.innerHTML = aiResultCard(d, sentClaim);
        aiHistory.unshift({ time: new Date().toLocaleTimeString('en-GB'), claim: sentClaim.length > 90 ? `${sentClaim.slice(0, 90)}...` : sentClaim, label: d.result.label, conf: d.result.confidence });
        paintHistory();
        document.getElementById('ai-save').addEventListener('click', (ev) => {
          const r = d.result;
          const row = S.addClaim({
            original_claim: sentClaim, submitted_by: 'AI Claim Analyzer', origin: 'AI analyzer (Gemini API)', ai_tool: 'Gemini', category: r.category, prompt_id: '',
            evidence_summary: `AI first pass (${d.model_version}): ${r.label}, confidence ${r.confidence}/100. ${r.summary}`,
            explanation: r.evidence_to_check.length ? `To check: ${r.evidence_to_check.join('; ')}` : '',
          });
          ev.target.disabled = true;
          ev.target.textContent = `Saved as ${row.claim_id} (Pending)`;
          toast(`${row.claim_id} added to Claims as Pending`);
        });
      } catch (err) {
        out.innerHTML = `<p class="guard" role="alert">Could not reach the analyzer. Check your internet connection. <span class="mono small">[${esc(err.message)}]</span></p>`;
      } finally {
        clearInterval(Number(go.dataset.tick));
        go.disabled = false;
        go.textContent = 'Analyse with AI';
      }
    });
    count();
    paintHistory();
    if (pendingClaim) { box.value = pendingClaim; pendingClaim = ''; count(); document.getElementById('ai-form').requestSubmit(); }
  }

  /* RAG Evidence Checker (Week 11): answers only from Jachai's knowledge base and shows what was retrieved */
  const RAG_ENDPOINT = '/api/rag-check';
  const RAG_MAX = 1000;
  const RAG_MIN = 8;
  const RAG_SAMPLES = [
    ['Lemon water and dengue', 'Drinking lemon water cures dengue within three days.'],
    ['Padma Bridge from the Moon', 'NASA confirmed that the Padma Bridge can be seen with the naked eye from the Moon.'],
    ['Battle of Plassey', 'Nawab Siraj-ud-Daulah won the Battle of Plassey on 23 June 1757.'],
    ['Earthquake date', 'Scientists have predicted that a major earthquake will hit Dhaka next Friday.'],
    ['5G and COVID', '5G mobile towers spread the coronavirus.'],
    ['Date palm sap and Nipah', 'Boiling fresh date palm sap before drinking helps prevent Nipah virus infection.'],
  ];
  const RAG_STEPS = ['Turning the claim into an embedding', 'Searching the knowledge base', 'Gemini reads the top sources', 'Checking every citation'];
  let kbCache = null;
  // SQA BUG-32: a failed load is forgotten, so the next try fetches the file again.
  const loadKb = () => (kbCache ||= fetch('kb/knowledge-base.json').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).catch((err) => { kbCache = null; throw err; }));
  // SQA BUG-31: the last RAG result is kept for this browser tab, and it can be saved as a Pending claim.
  const RAG_KEEP = 'jachai:rag-last';
  const ragKeep = (v) => { try { if (v) sessionStorage.setItem(RAG_KEEP, JSON.stringify(v)); else sessionStorage.removeItem(RAG_KEEP); } catch (e) { /* storage blocked */ } };
  const ragKept = () => { try { return JSON.parse(sessionStorage.getItem(RAG_KEEP) || 'null'); } catch (e) { return null; } };
  function ragSave(d, btn) {
    const r = d.result;
    const cited = d.retrieved.filter((x) => x.cited);
    const urls = cited.map((x) => x.url).filter(Boolean);
    const row = S.addClaim({
      original_claim: d.claim, submitted_by: 'RAG Evidence Checker', origin: 'RAG Evidence Checker', ai_tool: 'Gemini', category: 'Current Affairs & General Knowledge', prompt_id: '',
      source_url: urls[0] || '', source_url_2: urls[1] || '',
      evidence_summary: d.grounded
        ? `RAG answer (${d.gen_model}): ${r.label}, evidence strength ${r.confidence}/100. ${r.answer} Sources: ${cited.map((x) => `${x.sid} ${x.title} (${x.publisher})`).join('; ') || 'none cited'}.`
        : `RAG: not in the knowledge base (best score ${d.retrieved[0] ? d.retrieved[0].score : 0}). No grounded answer was generated.`,
      explanation: r.missing_information ? `Not covered by the knowledge base: ${r.missing_information}` : '',
    });
    btn.disabled = true;
    btn.textContent = `Saved as ${row.claim_id} (Pending)`;
    toast(`${row.claim_id} added to Claims as Pending`);
  }
  const citeHtml = (text) => esc(text).replace(/\[(S\d+)\]/g, '<button type="button" class="cite" data-cite="$1" title="Show source $1">$1</button>');
  const secs = (ms) => (ms == null ? '-' : `${(ms / 1000).toFixed(2)} s`);

  // What the API calls were, in words (a busy answer is retried once; a failed embedding falls back to keyword search)
  const ragCallText = (d) => {
    const emb = d.mode === 'keyword-fallback' ? '1 failed embedding, keyword search used' : '1 embedding';
    if (!d.grounded) return `${emb}, no answer needed`;
    return d.generation_retried ? `${emb} + 2 answer attempts: Gemini was busy once and the answer was retried` : `${emb} + 1 answer`;
  };

  function ragRetrieved(d) {
    return `<section class="panel rag-ret" aria-labelledby="h-ret"><h3 id="h-ret" data-style="font-size:1.2rem;margin:0 0 4px">Retrieved from the knowledge base</h3>
      <p class="small muted" data-style="margin:0 0 12px">${d.mode === 'keyword-fallback' ? `<b>Keyword search was used</b> because the embedding step failed (${esc(d.fallback_reason)}). Scores are keyword scores.` : `Top ${d.retrieved.length} of ${d.knowledge_base.chunks} chunks by cosine similarity.`} Only chunks scoring at least ${d.min_score} and close to the best match are sent to Gemini.${d.match && d.match.startsWith('grey') ? ` <b>Grey zone:</b> the best score was just under ${d.min_score}, but keyword search independently found the same document first, so that document was used.` : ''}</p>
      ${d.retrieved.length ? `<ol class="rag-list">${d.retrieved.map((r, i) => `<li class="rag-item${r.used_as_context ? ' used' : ''}" id="rag-${r.sid || `x${i}`}" tabindex="-1">
        <div class="rag-row"><span class="rag-rank">${i + 1}</span>${r.sid ? `<span class="rag-sid">${esc(r.sid)}</span>` : ''}
          <b class="rag-title">${esc(r.title)}</b>
          ${r.cited ? '<span class="rag-badge cited">Cited in answer</span>' : r.used_as_context ? '<span class="rag-badge">Sent to Gemini</span>' : '<span class="rag-badge off">Not used: below threshold</span>'}</div>
        <div class="rag-score"><span class="rag-meter"><span data-style="width:${Math.max(2, Math.round(r.score * 100))}%"></span></span><span class="mono small">${r.score.toFixed(3)}</span></div>
        <p class="rag-text">${esc(r.text)}</p>
        <div class="small muted rag-src">${esc(r.publisher)} &middot; ${esc(r.type)}${r.date ? ` &middot; ${esc(r.date)}` : ''} &middot; <span class="mono">${esc(r.chunk_id)}</span> (part ${esc(r.part)})${r.url ? ` &middot; <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open source</a>` : ''}${r.url2 ? ` &middot; <a href="${esc(r.url2)}" target="_blank" rel="noopener noreferrer">Second source</a>` : ''}</div>
      </li>`).join('')}</ol>` : '<div class="empty">No chunk matched this claim.</div>'}</section>`;
  }

  function ragCard(d) {
    const r = d.result;
    const color = d.grounded ? (AI_LABEL_COLOR[r.label] || 'var(--ink)') : '#64748b';
    return `<article class="panel ai-card" data-style="--c:${color}" aria-live="polite">
      <div class="ai-top">
        <span class="ai-label" data-style="--c:${color}">${d.grounded ? esc(r.label) : 'Not in knowledge base'}</span>${d.grounded ? UNCHECKED : ''}
        <div class="ai-conf"><div class="small"><b>${d.grounded ? `Evidence strength: ${r.confidence}/100` : 'No relevant document found'}</b> ${d.grounded ? `<span class="muted">(${esc(r.band)})</span>` : ''}</div>
          ${d.grounded ? `<div class="ai-bar" role="img" aria-label="Evidence strength ${r.confidence} out of 100"><span data-style="width:${r.confidence}%;background:${color}"></span></div>` : ''}</div>
      </div>
      <p class="ai-claim">&ldquo;${esc(d.claim)}&rdquo;</p>
      <p>${citeHtml(r.answer)}</p>
      ${r.reasons.length ? `<h4 class="ai-h">${d.grounded ? 'Reasons from the sources' : 'Why no answer was given'}</h4><ul class="ai-list">${r.reasons.map((x) => `<li>${citeHtml(x)}</li>`).join('')}</ul>` : ''}
      ${r.missing_information ? `<h4 class="ai-h">What the knowledge base does not cover</h4><p class="small" data-style="margin:0">${esc(r.missing_information)}</p>` : ''}
      ${d.validation_problems && d.validation_problems.length ? `<p class="guard">Source check: ${esc(d.validation_problems.join('; '))}</p>` : ''}
      ${maskedNote(d)}
      <dl class="facts ai-meta"><dt>Sources cited</dt><dd>${r.sources_used.length ? r.sources_used.map((s) => `<button type="button" class="cite" data-cite="${esc(s)}">${esc(s)}</button>`).join(' ') : 'None'}</dd>
        <dt>Retrieval</dt><dd>${d.mode === 'vector' ? `Vector search, <span class="mono">${esc(d.embed_model)}</span>` : 'Keyword search (fallback)'}</dd>
        <dt>Answer model</dt><dd class="mono">${d.grounded ? esc(d.gen_model) : 'not called'}</dd>
        <dt>Time</dt><dd>embed ${secs(d.timings.embed_ms)} &middot; search ${secs(d.timings.search_ms)} &middot; answer ${secs(d.timings.generate_ms)} &middot; <b>total ${secs(d.timings.total_ms)}</b></dd>
        <dt>API calls</dt><dd>${d.cached ? '0 (same claim checked earlier, answered from the server cache)' : `${d.api_calls} (${ragCallText(d)})`}${d.usage && !d.cached ? ` &middot; ${d.usage.prompt_tokens} tokens in, ${d.usage.output_tokens} out` : ''}</dd></dl>
      <div class="save-row"><button class="btn" type="button" id="rag-save">Send to Claims desk as Pending</button></div>
    </article>`;
  }

  // Hybrid answer: when the knowledge base has nothing relevant, the normal Week 10 analyzer gives an opinion,
  // clearly marked as unsourced, so the reader is not left with nothing.
  function ragOpinion(n, nMs) {
    if (!n) return '';
    const head = '<h3 data-style="font-size:1.1rem;margin:0 0 4px">AI opinion only: no source found</h3><p class="small muted" data-style="margin:0 0 10px">The knowledge base does not cover this claim, so the normal AI analyzer (Week 10, no RAG) answered from its own training. Nothing below is checked against a document. Verify it with an official or fact-checking source.</p>';
    if (!n.ok) return `<section class="panel rag-opinion">${head}<p class="guard">${esc(n.error || 'The normal analyzer could not answer either.')}</p></section>`;
    const r = n.result;
    const color = AI_LABEL_COLOR[r.label] || 'var(--ink)';
    return `<section class="panel rag-opinion" aria-live="polite">${head}
      <div class="ai-top"><span class="ai-label" data-style="--c:${color}">${esc(r.label)}</span>${UNCHECKED}<span class="rag-badge off">Unsourced opinion</span><span class="small muted">model's own guess ${r.confidence}/100</span></div>
      <p data-style="margin:10px 0 6px">${esc(r.summary)}</p>
      ${r.reasons && r.reasons.length ? `<ul class="ai-list">${r.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${r.evidence_to_check && r.evidence_to_check.length ? `<p class="small" data-style="margin:6px 0 0"><b>Where to check:</b> ${esc(r.evidence_to_check.join('; '))}</p>` : ''}
      <p class="small muted" data-style="margin:8px 0 0">1 more free API call (<span class="mono">${esc(n.model || 'Week 10 analyzer')}</span>) &middot; ${secs(n.latency_ms ?? nMs)}</p></section>`;
  }

  function ragCompare(d, n, nMs) {
    const row = (k, a, b) => `<tr><th scope="row">${k}</th><td>${a}</td><td>${b}</td></tr>`;
    if (!n) return '';
    if (!n.ok) return `<section class="panel" data-style="margin-top:16px"><h3 data-style="font-size:1.2rem">Normal AI (no RAG)</h3><p class="guard">${esc(n.error || 'The normal analyzer failed.')}</p></section>`;
    const nr = n.result;
    return `<section class="panel" data-style="margin-top:16px" aria-labelledby="h-cmp"><h3 id="h-cmp" data-style="font-size:1.2rem;margin:0 0 10px">RAG vs normal AI for this claim</h3>
      <div class="table-wrap"><table class="cmp"><thead><tr><th></th><th>RAG (knowledge base)</th><th>Normal AI (Week 10 analyzer)</th></tr></thead><tbody>
      ${row('Label', d.grounded ? esc(d.result.label) : 'Not in knowledge base', esc(nr.label))}
      ${row('Confidence', d.grounded ? `${d.result.confidence}/100 (evidence strength)` : '-', `${nr.confidence}/100 (model's own guess)`)}
      ${row('Answer', citeHtml(d.result.answer), esc(nr.summary))}
      ${row('Sources the reader can open', d.result.sources_used.length ? `${d.result.sources_used.length} cited, with links` : 'None', 'None (it only names kinds of sources)')}
      ${row('Response time', secs(d.timings.total_ms), secs(n.latency_ms ?? nMs))}
      ${row('API calls', `${d.api_calls}`, `${n.attempts || 1}`)}
      ${row('Tokens', d.usage ? `${d.usage.total_tokens}` : '0', n.usage ? `${n.usage.total_tokens}` : '-')}
      </tbody></table></div></section>`;
  }

  function renderRag() {
    view.innerHTML = `
      <div class="head"><div><div class="kicker">AI desk &middot; RAG</div><h1>RAG Evidence Checker</h1>
      <p class="lede">Retrieval-Augmented Generation: the claim is matched against Jachai's own knowledge base first, and Gemini may answer only from the documents it is given. Every source it uses is shown below, with a link.</p></div></div>
      <p class="ai-note"><b>Grounded, but still a suggestion.</b> The answer is only as good as the knowledge base. If no document is close enough, the checker says so and shows the normal AI's opinion separately, clearly marked as having no source. A human reviewer still makes the final call.</p>
      ${PRIVACY_NOTE}
      <ol class="rag-flow" aria-label="How the RAG checker works"><li><b>1. Embed</b>The claim becomes a 768-number vector.</li><li><b>2. Retrieve</b>The closest chunks in the knowledge base are found.</li><li><b>3. Generate</b>Gemini answers only from those chunks.</li><li><b>4. Verify</b>Every citation is checked against what was retrieved.</li></ol>
      <form id="rag-form" class="panel" novalidate>
        <label for="rag-claim">Claim or headline</label>
        <textarea id="rag-claim" maxlength="${RAG_MAX}" placeholder="Example: Drinking lemon water cures dengue within three days." aria-describedby="rag-count"></textarea>
        <div class="small muted" id="rag-count" aria-live="polite" data-style="margin:4px 0 10px">0 / ${RAG_MAX} characters</div>
        <div class="ai-samples"><span class="small muted">Try:</span> ${RAG_SAMPLES.map(([name, text], i) => `<button type="button" class="btn small-btn sample-chip" data-rsample="${i}" title="${esc(text)}">${esc(name)}</button>`).join('')}</div>
        <label class="check" data-style="margin-top:12px"><input type="checkbox" id="rag-cmp"> Also ask the normal AI analyzer (no RAG) and compare. This uses one more free API call.</label>
        <div data-style="display:flex;gap:8px;margin-top:12px"><button class="btn primary" id="rag-go" type="submit">Check with knowledge base</button><button class="btn" type="button" id="rag-clear">Clear</button></div>
      </form>
      <div id="rag-out" data-style="margin-top:16px"></div>
      <details class="panel kb-box" id="kb-box" data-style="margin-top:20px"><summary><b>Browse the knowledge base</b> <span class="small muted" id="kb-sum">loading...</span></summary><div id="kb-list" data-style="margin-top:12px"></div></details>`;
    const box = document.getElementById('rag-claim');
    const out = document.getElementById('rag-out');
    const go = document.getElementById('rag-go');
    const count = limitCounter(box, document.getElementById('rag-count'), RAG_MAX);
    view.querySelectorAll('[data-rsample]').forEach((b) => b.addEventListener('click', () => { box.value = RAG_SAMPLES[b.dataset.rsample][1]; count(); box.focus(); }));
    document.getElementById('rag-clear').addEventListener('click', () => { box.value = ''; count(); out.innerHTML = ''; ragKeep(null); box.focus(); });
    out.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cite]');
      if (!b) return;
      const el = document.getElementById(`rag-${b.dataset.cite}`);
      // SQA BUG-33: keyboard focus moves to the source, so screen readers read it and Tab continues from there.
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); el.focus({ preventScroll: true }); }
    });
    const show = (d, n, nMs, compare) => {
      out.innerHTML = `<div class="rag-grid"><div class="rag-left">${ragCard(d)}${d.grounded ? '' : ragOpinion(n, nMs)}</div>${ragRetrieved(d)}</div>${compare ? ragCompare(d, n, nMs) : ''}`;
      const save = document.getElementById('rag-save');
      if (save) save.addEventListener('click', () => ragSave(d, save));
    };
    const kept = ragKept();
    if (kept) { box.value = kept.d.claim; document.getElementById('rag-cmp').checked = !!kept.compare; show(kept.d, kept.n, kept.nMs, kept.compare); }
    document.getElementById('rag-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const claim = box.value.trim();
      if (!claim) { out.innerHTML = '<p class="guard" role="alert">Please enter a claim or headline first.</p>'; box.focus(); return; }
      // SQA BUG-27: the 8-character minimum is checked here too, so a short claim never uses the server's limit.
      if (claim.replace(/<[^>]*>/g, '').trim().length < RAG_MIN) { out.innerHTML = `<p class="guard" role="alert">The claim is too short to check. Write at least a short sentence (${RAG_MIN} characters or more).</p>`; box.focus(); return; }
      const compare = document.getElementById('rag-cmp').checked;
      go.disabled = true;
      go.textContent = 'Checking...';
      // SQA BUG-30: the call count follows the compare box; later steps say "if a source is found".
      out.innerHTML = `<div class="panel ai-wait" role="status"><div class="ai-wait-top"><span class="spin" aria-hidden="true"></span><b>Searching the knowledge base</b><span class="muted small" id="rag-secs">0 s</span></div>
        <ol class="ai-steps">${RAG_STEPS.map((x, i) => `<li${i === 0 ? ' class="on"' : ''}>${x}${i >= 2 ? ' (if a source is found)' : ''}</li>`).join('')}</ol><p class="small muted" data-style="margin:0">${compare ? 'Up to three free API calls: one to embed the claim, one for the answer (or an unsourced AI opinion if nothing is found), and one for the normal AI analyzer to compare.' : 'Two free API calls: one to embed the claim, one for the answer (or, if the knowledge base has nothing, one for an unsourced AI opinion).'}</p></div>`;
      const t0 = Date.now();
      const tick = setInterval(() => {
        const s = document.getElementById('rag-secs');
        if (!s) { clearInterval(tick); return; }
        s.textContent = `${Math.floor((Date.now() - t0) / 1000)} s`;
        const at = Math.min(RAG_STEPS.length - 1, Math.floor((Date.now() - t0) / 1500));
        out.querySelectorAll('.ai-steps li').forEach((li, i) => { li.className = i < at ? 'done' : i === at ? 'on' : ''; });
      }, 250);
      const post = (url) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim }) })
        .then(async (res) => { try { return await res.json(); } catch { return { ok: false, error: `The server answered with status ${res.status} and no readable data.` }; } });
      try {
        // One call after the other: two parallel calls on the free tier often get a 503 "busy" answer.
        const d = await post(RAG_ENDPOINT);
        const nStart = Date.now();
        // Compare on request; also ask the normal analyzer when the knowledge base has nothing (hybrid answer)
        const n = d.ok && (compare || !d.grounded) ? await post(AI_ENDPOINT) : null;
        const nMs = Date.now() - nStart;
        if (!d.ok) {
          out.innerHTML = `<p class="guard" role="alert">${esc(d.error || 'Something went wrong.')}${d.code ? ` <span class="mono small">[${esc(d.code)}${d.step ? `, ${esc(d.step)} step` : ''}]</span>` : ''}</p>${d.retrieved ? ragRetrieved(d) : ''}${ragCompare(d.retrieved ? { ...d, grounded: false, result: { label: '', answer: '', sources_used: [] }, timings: d.timings || {} } : null, null)}`;
          return;
        }
        show(d, n, nMs, compare);
        ragKeep({ d, n, nMs, compare });
      } catch (err) {
        out.innerHTML = `<p class="guard" role="alert">Could not reach the RAG checker. Check your internet connection. <span class="mono small">[${esc(err.message)}]</span></p>`;
      } finally {
        clearInterval(tick);
        go.disabled = false;
        go.textContent = 'Check with knowledge base';
      }
    });
    count();
    const paintKb = () => loadKb().then((kb) => {
      const refs = kb.documents.filter((x) => x.group === 'Reference document');
      document.getElementById('kb-sum').textContent = `${kb.documents.length} documents, ${kb.chunks.length} chunks: ${refs.length} reference documents and ${kb.documents.length - refs.length} Jachai fact-check records`;
      document.getElementById('kb-list').innerHTML = `<div class="table-wrap"><table><thead><tr><th>ID</th><th>Document</th><th>Publisher</th><th>Type</th><th class="num">Chunks</th><th>Link</th></tr></thead><tbody>
        ${kb.documents.map((x) => `<tr><td class="mono">${esc(x.id)}</td><td>${esc(x.title)}</td><td>${esc(x.publisher)}</td><td>${esc(x.type)}</td><td class="num">${x.chunks}</td><td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Open</a>` : '<span class="muted">Jachai data</span>'}</td></tr>`).join('')}
        </tbody></table></div><p class="small muted" data-style="margin:8px 0 0">Built ${esc(kb.built_at.slice(0, 10))} with <span class="mono">${esc(kb.embed_model)}</span> (${kb.dims} dimensions).</p>`;
    }).catch((err) => {
      const sum = document.getElementById('kb-sum');
      if (!sum) return;
      sum.textContent = `could not load (${err.message})`;
      document.getElementById('kb-list').innerHTML = '<button class="btn small-btn" type="button" id="kb-retry">Try again</button>';
      document.getElementById('kb-retry').addEventListener('click', () => { sum.textContent = 'loading...'; document.getElementById('kb-list').innerHTML = ''; paintKb(); });
    });
    paintKb();
  }

  /* ML Check (Week 13): the page lives in ml-check.js and borrows these helpers */
  function renderMl() {
    window.JachaiMl.render(view, { esc, toast, download, stamp, openClaim, openDrawer, closeDrawer, savedName, aiColor: AI_LABEL_COLOR, UNCHECKED, AI_ENDPOINT, RAG_ENDPOINT });
  }

  /* Router */
  const NAV_ICON = {
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
    claims: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="2.6"/>',
    analyzer: '<path d="M11 3l1.9 4.9L18 9.8l-5.1 1.9L11 16.6l-1.9-4.9L4 9.8l5.1-1.9z"/><path d="M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
    rag: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21M8 10.5h5M10.5 8v5"/>',
    ml: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/><circle cx="18.5" cy="6.5" r="2.5"/>',
    sources: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6"/>',
    news: '<rect x="3" y="4" width="14" height="16" rx="2"/><path d="M17 8h2.5a1.5 1.5 0 0 1 1.5 1.5V18a2 2 0 0 1-2 2M7 8.5h6M7 12h6M7 15.5h4"/>',
    bias: '<path d="M12 3v17M7 21h10M5 7h14"/><path d="M5 7l-2.5 6a2.6 2.6 0 0 0 5 0zM19 7l-2.5 6a2.6 2.6 0 0 0 5 0z"/>',
    method: '<path d="M12 3l7.5 3v5.5c0 4.4-3.2 8-7.5 9.5-4.3-1.5-7.5-5.1-7.5-9.5V6z"/><path d="M8.8 12.2l2.2 2.2 4.3-4.6"/>',
    about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.2"/>',
    data: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  };
  const ROUTES = [
    ['dashboard', 'Dashboard', renderDashboard], ['claims', 'Claims', renderClaims], ['analyzer', 'AI Analyzer', renderAnalyzer], ['rag', 'RAG Checker', renderRag], ['ml', 'ML Check', renderMl],
    ['sources', 'Sources', renderSources], ['news', 'Fake News', renderNews], ['bias', 'Bias & Comparison', renderBias], ['method', 'Method', renderMethod], ['data', 'Data Desk', renderData], ['about', 'About', renderAbout],
  ];
  document.getElementById('nav').innerHTML = ROUTES.map(([id, label]) => `<li><a href="#/${id}" data-nav="${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${NAV_ICON[id]}</svg>${esc(label)}</a></li>`).join('');
  /* Light and dark theme */
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>';
  const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
  const themeBtns = [document.getElementById('theme-btn'), document.getElementById('theme-btn-m')].filter(Boolean);
  function setTheme(dark, save) {
    if (dark) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme');
    themeBtns.forEach((b) => {
      b.setAttribute('aria-pressed', String(dark));
      b.querySelector('svg').innerHTML = dark ? SUN : MOON;
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#151c18' : '#14532d');
    if (save) { try { localStorage.setItem('jachai:theme', dark ? 'dark' : 'light'); } catch (e) { /* storage blocked */ } }
  }
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark', false);
  themeBtns.forEach((b) => b.addEventListener('click', () => { setTheme(document.documentElement.getAttribute('data-theme') !== 'dark', true); toast(document.documentElement.getAttribute('data-theme') === 'dark' ? 'Dark mode on' : 'Light mode on'); }));
  /* Mobile menu */
  const side = document.getElementById('side'), menuBtn = document.getElementById('menu-btn'), scrimNav = document.getElementById('scrim-nav');
  function setMenu(open) {
    side.classList.toggle('open', open);
    scrimNav.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) { const cur = side.querySelector('[aria-current="page"]') || side.querySelector('a'); if (cur) cur.focus(); }
  }
  menuBtn.addEventListener('click', () => setMenu(!side.classList.contains('open')));
  scrimNav.addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && side.classList.contains('open')) { setMenu(false); menuBtn.focus(); } });
  // SQA BUG-10: "Skip to content" moves focus to the page without changing the address.
  document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); view.focus(); });
  // SQA BUG-19: an unknown address shows a "page not found" view instead of the Dashboard.
  function renderNotFound() {
    view.innerHTML = `<div class="head"><div><div class="kicker">Page not found</div><h1>There is no page at this address</h1>
      <p class="lede">The link may be old or mistyped. Choose a section from the menu, or go back to the dashboard.</p></div></div>
      <p><a class="btn primary" href="#/dashboard">Open the dashboard</a></p>`;
  }
  function render() {
    const raw = location.hash;
    const id = (raw.replace('#/', '') || 'dashboard').split('?')[0];
    const known = !raw || raw === '#' || raw === '#/' || ROUTES.some((r) => r[0] === id);
    const route = known ? (ROUTES.find((r) => r[0] === id) || ROUTES[0]) : ['notfound', 'Page not found', renderNotFound];
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === route[0]) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = `${route[1]} | Jachai`;
    try {
      route[2]();
    } catch (err) {
      view.innerHTML = `<div class="guard" role="alert">This page could not load: ${esc(err.message)}. Try the Data desk reset.</div>`;
    }
    window.scrollTo(0, 0);
  }
  // Week 13 SQA: a table that scrolls sideways can also be scrolled with the keyboard.
  function reachTables() {
    view.querySelectorAll('.table-wrap').forEach((w) => {
      const need = w.scrollWidth > w.clientWidth + 1 && !w.querySelector('a, button, input, select, [tabindex]');
      if (need && !w.hasAttribute('tabindex')) { w.tabIndex = 0; w.setAttribute('role', 'group'); w.setAttribute('aria-label', 'Table, scroll sideways to see more'); }
      else if (!need && w.getAttribute('role') === 'group') ['tabindex', 'role', 'aria-label'].forEach((x) => w.removeAttribute(x));
    });
  }
  new MutationObserver(reachTables).observe(view, { childList: true, subtree: true });
  window.addEventListener('resize', reachTables);
  // SQA BUG-09: when another tab saves, this tab shows the new data too.
  S.onExternalChange(() => { if (!document.querySelector('.drawer')) render(); toast('Updated with changes from another tab'); });
  window.addEventListener('hashchange', () => { closeDrawer(); if (side.classList.contains('open')) setMenu(false); render(); });
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    clearTimeout(render.resize);
    render.resize = setTimeout(() => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      if ((location.hash.replace('#/', '') || 'dashboard') === 'dashboard') renderDashboard();
    }, 200);
  });
  render();
  window.JachaiApp = { render };
})();
