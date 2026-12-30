/* Jachai ML engine (Week 13). Runs the two trained models in the browser: no server, no API key, nothing is sent anywhere.
   Every step copies the Python reference (class Jachai in mlkit.py). tests/ml-parity.test.mjs checks that both give the same answer.
   This file has no page code, so Node can test it. It gives a score and a label. It never sets a verdict. */
(function (root) {
  'use strict';
  const ORIGIN = 'ML Check';
  const WS = '[\\s\\x1c-\\x1f\\x85]+'; // the same white space that Python uses
  const spaces = new RegExp(WS, 'g');
  const WORD = '\\p{L}\\p{N}_';

  /** Same letters and quotes: NFC, no zero-width marks. */
  const norm = (t) => String(t == null ? '' : t).normalize('NFC').replace(/[\u200c\u200d\ufeff]/g, '').replace(/[“”]/g, '"').replace(/[‘’`´]/g, "'");

  /** JavaScript's \b and \w know only English letters. Python's know every script. This rewrites a Python pattern for JavaScript. */
  function pyRegex(pattern, flags) {
    let out = '', inClass = false;
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === '\\') {
        const next = pattern[++i];
        if (next === 'b' && !inClass) out += `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;
        else if (next === 'w') out += inClass ? WORD : `[${WORD}]`;
        else out += `\\${next}`;
        continue;
      }
      if (ch === '[') inClass = true; else if (ch === ']') inClass = false;
      out += ch;
    }
    return new RegExp(out, flags);
  }

  const split = (t) => String(t).split(new RegExp(WS)).filter(Boolean);
  const firstWords = (t, n) => split(t).slice(0, n).join(' ');

  /** Turns the JSON file into a ready model. */
  function prepare(json) {
    const need = ['language', 'words', 'idf', 'weight', 'cuts', 'token_pattern', 'ignore_words', 'giveaways'];
    if (!json || need.some((k) => !json[k]) || json.words.length !== json.weight.length || json.words.length !== json.idf.length) throw new Error('The model file is damaged.');
    const at = new Map(json.words.map((w, i) => [w, i]));
    return Object.assign({}, json, {
      at, ignore: new Set(json.ignore_words.map(norm)),
      rules: json.giveaways.map(([p, r]) => [pyRegex(p, json.language === 'english' ? 'giu' : 'gu'), r]),
    });
  }

  /** Removes source names, dates and links, as in training. */
  function clean(text, m) {
    let t = norm(text).replace(spaces, ' ');
    m.rules.forEach(([re, r]) => { t = t.replace(re, r); });
    return t.replace(spaces, ' ').replace(/^[ |\-–—:*\t\n]+|[ |\-–—:*\t\n]+$/g, '');
  }
  const words = (text, m) => (norm(text).toLowerCase().match(new RegExp(m.token_pattern, 'g')) || []).filter((w) => !m.ignore.has(w));

  function language(text) {
    const t = norm(text).toLowerCase();
    const bn = (t.match(/[\u0980-\u09ff]/g) || []).length, en = (t.match(/[a-z]/g) || []).length;
    return bn && bn >= en ? 'bangla' : 'english';
  }

  /** Score and label for one text. */
  function check(text, m) {
    const w = words(clean(text, m), m);
    const isKnown = (x) => m.at.has(x);
    const known = w.filter(isKnown).length / Math.max(1, w.length);
    const count = new Map();
    const add = (g) => { const i = m.at.get(g); if (i !== undefined) count.set(i, (count.get(i) || 0) + 1); };
    w.forEach(add);
    for (let i = 0; i + 1 < w.length; i++) add(`${w[i]} ${w[i + 1]}`);
    let len = 0;
    const parts = [...count].map(([i, n]) => { const v = (1 + Math.log(n)) * m.idf[i]; len += v * v; return [i, v]; });
    len = Math.sqrt(len) || 1;
    let sum = m.intercept;
    const pushes = parts.map(([i, v]) => { const push = (v / len) * m.weight[i]; sum += push; return { word: m.words[i], push }; });
    const score = 1 / (1 + Math.exp(-(m.slope * sum + m.shift)));
    const short = w.length < m.short_under;
    // Since version 2, a short text never gets Real: in our tests most of the mistakes were short texts called Real.
    const noReal = short && m.real_on_short === false;
    const cut = short ? (noReal ? { fake_from: m.cuts.short.fake_from, real_up_to: 0 } : m.cuts.short) : m.cuts.long;
    let label = 'Uncertain', why = '';
    if (w.length < m.min_words) why = 'too short';
    else if (known < m.known_word_limit) why = 'unfamiliar words or language';
    else if (score >= cut.fake_from) label = 'Fake';
    else if (noReal && score <= m.cuts.short.real_up_to) why = 'short, no warning sign';
    else if (score <= cut.real_up_to) label = 'Real';
    else why = 'weak score';
    pushes.sort((a, b) => Math.abs(b.push) - Math.abs(a.push));
    return { lang: m.language, score, label, why, words: w.length, known, cut, short, pushes: pushes.slice(0, 8).filter((x) => x.push), unknown: [...new Set(w.filter((x) => !isKnown(x)))].slice(0, 8) };
  }

  /** Headline and article are cleaned apart and joined, the way the training rows were made. */
  function compose(headline, article, m) {
    const max = m.max_article_words;
    return [clean(headline, m), firstWords(clean(firstWords(article, max + 40), m), max)].filter(Boolean).join(' ');
  }

  /* ---------- Risk warnings: simple, fixed rules. They never change the score. ---------- */
  const EDGE = '\\p{L}\\p{M}\\p{N}';
  const listRe = (list) => new RegExp(`(?<![${EDGE}])(?:${list.map((w) => norm(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![${EDGE}])`, 'giu');
  const LISTS = {
    time: listRe(['breaking', 'just in', 'just now', 'today', 'tonight', 'yesterday', 'tomorrow', 'last night', 'this morning', 'আজ', 'আজকে', 'আজকের', 'এইমাত্র', 'এই মাত্র', 'এখনই', 'ব্রেকিং', 'গতকাল', 'গতরাতে', 'আগামীকাল', 'ajke', 'aj', 'gotokal', 'eimatro', 'agamikal']),
    clickbait: listRe(["you won't believe", "won't believe", 'shocking', 'shocked', 'must watch', 'must see', 'share before', 'share this before', 'before it is deleted', "before it's deleted", 'what happened next', 'doctors hate', "they don't want you to know", 'secret revealed', 'miracle', 'exposed', 'চমকে যাবেন', 'অবাক হবেন', 'জানলে অবাক', 'বিশ্বাস হবে না', 'অবিশ্বাস্য', 'শেয়ার করুন', 'শেয়ার করে', 'না দেখলে মিস', 'দেখুন ভিডিওসহ', 'ভিডিওসহ', 'গোপন তথ্য ফাঁস', 'অলৌকিক', 'তোলপাড়']),
    satire: listRe(['satire', 'parody', 'the onion', 'babylon bee', 'april fool', 'fictional', 'ব্যঙ্গ', 'ব্যঙ্গাত্মক', 'রম্য', 'মতিকণ্ঠ', 'মতিবেদক', 'ইয়ার্কি', 'কাল্পনিক']),
    names: listRe(['trump', 'clinton', 'obama', 'bush', 'biden', 'republican', 'republicans', 'democrat', 'democrats', 'awami league', 'bnp', 'jamaat', 'hasina', 'khaleda', 'yunus', 'আওয়ামী লীগ', 'আওয়ামী লীগের', 'বিএনপি', 'বিএনপির', 'জামায়াত', 'জামায়াতে', 'জামায়াতের', 'শিবির', 'হাসিনা', 'শেখ হাসিনা', 'খালেদা', 'খালেদা জিয়া', 'ইউনূস', 'তারেক', 'এনসিপি']),
    banglish: listRe(['ache', 'achhe', 'hobe', 'hoyeche', 'hoise', 'kore', 'korche', 'korchen', 'korse', 'korlo', 'theke', 'ajke', 'jonno', 'ebong', 'bolse', 'bolche', 'bolen', 'diyeche', 'dise', 'shob', 'sob', 'notun', 'desher', 'manush', 'taka', 'shorkar', 'sorkar', 'bondho', 'ghoshona', 'kintu', 'khobor', 'amader', 'tara', 'holo', 'jabe', 'nai', 'keno', 'korben']),
  };
  const hits = (re, text) => [...new Set((text.match(re) || []).map((x) => x.toLowerCase()))];
  const quote = (list, n = 4) => list.slice(0, n).map((x) => `"${x}"`).join(', ');
  const BN_DIGIT = '০১২৩৪৫৬৭৮৯';
  const LANG_NAME = { english: 'English', bangla: 'Bangla' };
  const pct = (x) => `${Math.round(x * 100)}%`;

  /**
   * @param {object} a  headline, article, result, limit (known-word limit), maxWords, year, facts (test accuracy for this language), ai, history
   * @returns {{code:string, level:'high'|'medium'|'info', text:string}[]} most serious first
   */
  function warnings(a) {
    const out = [];
    const add = (code, level, text) => out.push({ code, level, text });
    const raw = norm(`${a.headline || ''} ${a.article || ''}`).trim();
    const r = a.result;
    const lang = LANG_NAME[r.lang];
    // Language and unknown words
    const bl = r.lang === 'english' ? hits(LISTS.banglish, raw) : [];
    if (bl.length >= 2 && r.known < 0.85) add('BANGLISH', 'high', `This looks like Banglish (${quote(bl)}). The models know only English and Bangla letters. Write it in Bangla letters.`);
    else if (r.why === 'unfamiliar words or language') add('UNFAMILIAR', 'high', `The model knows only ${pct(r.known)} of these words, so it did not guess. Unknown: ${quote(r.unknown) || 'none listed'}.`);
    else if (r.words && r.known < a.limit + 0.1) add('UNFAMILIAR', 'medium', `Many words are new to the model. It knows ${pct(r.known)} of them. Unknown: ${quote(r.unknown)}.`);
    // Length
    if (r.why === 'too short') add('TOO_SHORT', 'high', 'There are fewer than 4 usable words. Paste the full headline or article.');
    else if (r.short) add('SHORT', 'high', `The text is short (${r.words} words).${a.facts && a.facts.short != null ? ` In our test on new short ${lang} texts, the model was right only ${pct(a.facts.short)} of the time.` : ''} Paste the full article if you can.`);
    const body = String(a.article || '').trim();
    if (/(\.\.\.|…|\[\.\.\.\]|read more|বিস্তারিত)\s*$/i.test(raw)) add('INCOMPLETE', 'medium', 'The text ends with "..." or "read more", so a part is missing.');
    else if (split(body).length >= 20 && !/[.!?।"')\]]$/.test(norm(body))) add('INCOMPLETE', 'medium', 'The text stops without a full stop. It may be cut off.');
    if (split(body).length > a.maxWords) add('LONG', 'info', `The model read only the first ${a.maxWords} words of the article.`);
    // Time
    const digits = raw.replace(/[০-৯]/g, (x) => BN_DIGIT.indexOf(x));
    const years = [...new Set((digits.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) || []).map(Number))].filter((y) => y < a.year).sort();
    if (years.length) add('OLD_YEAR', 'medium', `It mentions ${years.slice(-3).join(', ')}. Check that this is not old news shared again.`);
    const time = hits(LISTS.time, raw);
    if (time.length) add('TIME_WORD', 'medium', `It uses ${quote(time)}. Find the date of the first report. The model cannot check dates.`);
    // Style
    const satire = hits(LISTS.satire, raw);
    if (satire.length) add('SATIRE', 'high', `It contains ${quote(satire)}. It may be a joke or fiction.`);
    const bait = hits(LISTS.clickbait, raw);
    const caps = (raw.match(/\b[A-Z]{4,}\b/g) || []).length;
    if (/!{2,}|\?{2,}|\?!|!\?/.test(raw)) bait.push('!! or ??');
    if (caps >= 3) bait.push(`${caps} words in capital letters`);
    if (bait.length) add('CLICKBAIT', 'medium', `Clickbait signs: ${bait.slice(0, 4).join(', ')}.`);
    // Known weak points of the models (Chapter 3)
    const names = hits(LISTS.names, raw);
    if (names.length) add('POLITICAL_NAME', 'medium', `It names ${quote(names)}. The model does not see party and leader names, but the words around them can still be one-sided.`);
    if (r.lang === 'english') add('ENGLISH', 'medium', 'The English model is experimental. It learned mostly from US news of 2015 to 2017 and is weak on other sources.');
    // Other opinions and history
    const cmp = compareAi(r.label, a.ai && a.ai.label);
    if (cmp === 'opposite') add('AI_DISAGREES', 'high', `The model says ${r.label}, but the AI says ${a.ai.label}. A person must check this one.`);
    else if (cmp === 'partly') add('AI_DISAGREES', 'medium', `The model says ${r.label} and the AI says ${a.ai.label}. They do not fully agree.`);
    if (a.history && a.history.times > 1) add('REPEATED', 'info', `This text was checked ${a.history.times} times in this browser. The first time was ${a.history.first}.`);
    if (a.history && a.history.similar) add('SIMILAR', 'info', `It is very close to ${a.history.similar}, checked earlier. It may be the same story in other words.`);
    const rank = { high: 0, medium: 1, info: 2 };
    return out.map((x, i) => [x, i]).sort((p, q) => rank[p[0].level] - rank[q[0].level] || p[1] - q[1]).map(([x]) => x);
  }

  /** The AI says Suspicious where the model says Uncertain. */
  function compareAi(ml, ai) {
    if (!ai) return '';
    const b = ai === 'Suspicious' ? 'Uncertain' : ai;
    if (ml === b) return 'same';
    return ml !== 'Uncertain' && b !== 'Uncertain' ? 'opposite' : 'partly';
  }

  /** How sure the model is about the label it shows. */
  const sureness = (label, score) => Math.round((label === 'Real' ? 1 - score : score) * 100);

  /** The fields of a new claim file. There is no status, verdict, evidence score or reviewer here, on purpose. */
  function claimFields(e) {
    const text = e.headline || e.text;
    return {
      origin: ORIGIN, original_claim: text.length > 600 ? `${text.slice(0, 600)}...` : text, submitted_by: (e.review && e.review.reviewer) || ORIGIN,
      ai_tool: 'Jachai ML model', category: 'Current Affairs & General Knowledge', prompt_id: '',
      source_url: e.links[0] ? e.links[0].url : '', source_url_2: e.links[1] ? e.links[1].url : '',
      evidence_summary: e.links.map((l) => `${l.note} (${l.url})`).join(' '),
      ml_signal: `${e.label}, fake score ${Math.round(e.score * 100)}/100 (${e.id}, ${e.last_at}). Writing style only. This is not evidence.`,
    };
  }

  root.JachaiMlEngine = { ORIGIN, LANG_NAME, norm, pyRegex, prepare, clean, words, language, check, compose, warnings, compareAi, sureness, claimFields, firstWords };
})(globalThis);
