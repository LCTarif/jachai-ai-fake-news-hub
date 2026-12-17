/* Small hand-written SVG charts: thin marks, 2px gaps, rounded data ends, hover tooltips. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const tip = () => document.getElementById('tip');
  function showTip(evt, text) {
    const t = tip();
    t.textContent = text;
    t.classList.add('on');
    const x = (evt.clientX === undefined ? evt.target.getBoundingClientRect().left : evt.clientX) + 12;
    const y = (evt.clientY === undefined ? evt.target.getBoundingClientRect().top : evt.clientY) - 10;
    t.style.left = Math.min(x, window.innerWidth - t.offsetWidth - 8) + 'px';
    t.style.top = Math.max(y - t.offsetHeight, 6) + 'px';
  }
  function hideTip() { tip().classList.remove('on'); }
  function el(name, attrs, parent, text) {
    const n = document.createElementNS(NS, name);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
    if (text !== undefined) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  function hover(node, text) {
    node.classList.add('mark');
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'img'); // SQA BUG-22: a label on a shape needs a role
    node.setAttribute('aria-label', text);
    node.addEventListener('mousemove', (e) => showTip(e, text));
    node.addEventListener('mouseleave', hideTip);
    node.addEventListener('focus', (e) => showTip(e, text));
    node.addEventListener('blur', hideTip);
  }
  function svg(w, h, label) {
    return el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label });
  }
  function emptyNote(host) { host.innerHTML = '<div class="empty">No records match this filter yet.</div>'; }
  /** Draw at the real panel width so chart text stays 12px on a phone. */
  function widthOf(host, fallback) {
    const w = host.clientWidth;
    return w ? Math.min(Math.max(w, 280), fallback) : fallback;
  }

  /** Donut chart with the total in the centre. data: [{label, value, color}] */
  function donut(host, data, centreLabel) {
    const total = data.reduce((s, d) => s + d.value, 0);
    host.innerHTML = '';
    if (!total) return emptyNote(host);
    const narrow = host.clientWidth > 0 && host.clientWidth < 330;
    const W = narrow ? Math.max(host.clientWidth, 280) : 420, H = narrow ? 372 : 270;
    const cx = narrow ? W / 2 : 135, cy = narrow ? 112 : 135, r = narrow ? 100 : 112, r0 = narrow ? 64 : 72;
    const s = svg(W, H, 'Verification status pie chart');
    let a = -Math.PI / 2;
    const present = data.filter((d) => d.value > 0);
    present.forEach((d) => {
      const sweep = (d.value / total) * Math.PI * 2;
      const pct = Math.round((d.value / total) * 100);
      let shape;
      if (present.length === 1) {
        shape = el('path', { d: `M${cx - r},${cy}a${r},${r} 0 1,0 ${r * 2},0a${r},${r} 0 1,0 ${-r * 2},0M${cx - r0},${cy}a${r0},${r0} 0 1,1 ${r0 * 2},0a${r0},${r0} 0 1,1 ${-r0 * 2},0`, fill: d.color, 'fill-rule': 'evenodd' }, s);
      } else {
        const end = a + sweep;
        const large = sweep > Math.PI ? 1 : 0;
        const p = (rad, ang) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
        shape = el('path', { d: `M${p(r, a)}A${r},${r} 0 ${large} 1 ${p(r, end)}L${p(r0, end)}A${r0},${r0} 0 ${large} 0 ${p(r0, a)}Z`, fill: d.color, stroke: 'var(--card)', 'stroke-width': 2 }, s);
      }
      hover(shape, `${d.label}: ${d.value} (${pct}%)`);
      a += sweep;
    });
    el('text', { x: cx, y: cy + 4, 'text-anchor': 'middle', class: 'val donut-total' }, s, total);
    el('text', { x: cx, y: cy + 24, 'text-anchor': 'middle' }, s, centreLabel || 'claims');
    data.forEach((d, i) => {
      const x = narrow ? 8 + (i % 2) * (W / 2) : 276;
      const y = narrow ? 256 + Math.floor(i / 2) * 52 : 62 + i * 40;
      el('rect', { x, y: y - 11, width: 12, height: 12, rx: 2, fill: d.color }, s);
      el('text', { x: x + 18, y: y - 1 }, s, d.label);
      el('text', { x: x + 18, y: y + 16, class: 'val' }, s, `${d.value}  (${total ? Math.round((d.value / total) * 100) : 0}%)`);
    });
    host.appendChild(s);
  }

  /** Horizontal bars. data: [{label, value, color}] */
  function hbars(host, data, opts) {
    opts = opts || {};
    host.innerHTML = '';
    if (!data.some((d) => d.value > 0)) return emptyNote(host);
    const W = widthOf(host, 560);
    const rowH = 34, gutter = Math.min(opts.gutter || 170, Math.round(W * 0.56)), H = data.length * rowH + 6;
    const max = Math.max(...data.map((d) => d.value), 1);
    const plot = W - gutter - 36;
    const s = svg(W, H, opts.label || 'Bar chart');
    el('line', { x1: gutter, x2: gutter, y1: 0, y2: H, stroke: 'var(--rule-2)' }, s);
    data.forEach((d, i) => {
      const y = i * rowH + 7, w = (d.value / max) * plot;
      el('text', { x: gutter - 8, y: y + 13, 'text-anchor': 'end' }, s, d.label);
      if (d.value > 0) {
        const b = el('path', { d: `M${gutter},${y}h${Math.max(w - 4, 1)}q4,0 4,4v10q0,4 -4,4h${-Math.max(w - 4, 1)}z`, fill: d.color || 'var(--ink)' }, s);
        hover(b, `${d.label}: ${d.value}`);
      }
      el('text', { x: gutter + w + 6, y: y + 13, class: 'val' }, s, d.value);
    });
    host.appendChild(s);
  }

  /** Horizontal stacked bars. rows: [{label, parts:[{key,value,color}]}] */
  function stacked(host, rows, opts) {
    opts = opts || {};
    host.innerHTML = '';
    if (!rows.some((r) => r.parts.some((p) => p.value > 0))) return emptyNote(host);
    const W = widthOf(host, 560);
    const rowH = 40, gutter = 76, H = rows.length * rowH + 6;
    const max = Math.max(...rows.map((r) => r.parts.reduce((s, p) => s + p.value, 0)), 1);
    const plot = W - gutter - 34;
    const s = svg(W, H, opts.label || 'Stacked bar chart');
    el('line', { x1: gutter, x2: gutter, y1: 0, y2: H, stroke: 'var(--rule-2)' }, s);
    rows.forEach((r, i) => {
      const y = i * rowH + 9;
      el('text', { x: gutter - 8, y: y + 15, 'text-anchor': 'end', class: 'bar-label' }, s, r.label);
      let x = gutter;
      const total = r.parts.reduce((a, p) => a + p.value, 0);
      r.parts.filter((p) => p.value > 0).forEach((p) => {
        const w = (p.value / max) * plot;
        const b = el('rect', { x, y, width: Math.max(w - 2, 1), height: 22, fill: p.color, rx: 4 }, s);
        hover(b, `${r.label}, ${p.key}: ${p.value}`);
        x += w;
      });
      el('text', { x: x + 5, y: y + 15, class: 'val' }, s, total);
    });
    host.appendChild(s);
  }

  /** Cumulative line over time. points: [{x: label, y: number}] */
  function line(host, points, opts) {
    opts = opts || {};
    host.innerHTML = '';
    if (!points.length) return emptyNote(host);
    const W = widthOf(host, 640), H = 240, L = 36, R = 16, T = 14, B = 44;
    const max = Math.max(...points.map((p) => p.y), 1);
    const nice = Math.ceil(max / 5) * 5 || 5;
    const X = (i) => (points.length === 1 ? (L + W - R) / 2 : L + (i / (points.length - 1)) * (W - L - R));
    const Y = (v) => H - B - (v / nice) * (H - T - B);
    const s = svg(W, H, opts.label || 'Line chart');
    for (let g = 0; g <= 5; g++) {
      const v = (nice / 5) * g;
      el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: g === 0 ? 'var(--rule-2)' : 'var(--grid)' }, s);
      el('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, s, v);
    }
    if (points.length > 1) {
      el('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${X(i)},${Y(p.y)}`).join(''), fill: 'none', stroke: 'var(--pen)', 'stroke-width': 2, 'stroke-linejoin': 'round' }, s);
    }
    const every = Math.max(1, Math.ceil(points.length / 6));
    points.forEach((p, i) => {
      if (i % every === 0 || i === points.length - 1) el('text', { x: X(i), y: H - B + 18, 'text-anchor': 'middle' }, s, p.short || p.x);
      el('circle', { cx: X(i), cy: Y(p.y), r: 4.5, fill: 'var(--pen)', stroke: 'var(--card)', 'stroke-width': 2 }, s);
      const hit = el('circle', { cx: X(i), cy: Y(p.y), r: 15, fill: 'transparent' }, s);
      hover(hit, `${p.x}: ${p.y} investigated in total`);
    });
    const last = points[points.length - 1];
    el('text', { x: X(points.length - 1), y: Y(last.y) - 11, 'text-anchor': 'end', class: 'val' }, s, last.y);
    host.appendChild(s);
  }

  window.Charts = { donut, hbars, stacked, line };
})();
