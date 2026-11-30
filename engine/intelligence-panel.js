(function () {
'use strict';
if (typeof PIE === 'undefined') { console.error('PIE engine missing'); return; }
const $ = id => document.getElementById(id);
const root = $('portfolio-intelligence');
if (!root) return;
let last = null;
const chat = [];

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
function readJSON(key) { try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }

function readAnalyzer() {
  // Rows of the main analyzer table: units x live NAV, with the invested cost you see there.
  const badge = (($('nav-date-badge') || {}).textContent || '').match(/(\d{1,2}[-\/]\d{1,2}[-\/]\d{4}|\d{4}-\d{2}-\d{2})/);
  const unconfirmed = [];
  const rows = Array.from(document.querySelectorAll('#parsed-table-body tr')).map(r => {
    const g = sel => { const e = r.querySelector(sel); return e ? e.value : ''; };
    const units = parseFloat(g('.scan-units')) || 0, inv = parseFloat(g('.scan-invested')) || 0, val = parseFloat(g('.scan-amount')) || 0;
    let nav = parseFloat(g('.scan-nav')) || 0;
    if (!(nav > 0) && units > 0 && val > 0) nav = val / units;
    const nm = g('.scan-name').trim();
    if (nm && units > 0 && !r.dataset.navDate) unconfirmed.push(nm);
    return { name: nm, noIsin: true, units, cost: inv > 0 ? inv : null, nav: nav > 0 ? nav : null, navDate: r.dataset.navDate || (badge ? badge[1] : null) };
  }).filter(x => x.name && x.units > 0);
  rows.unconfirmed = unconfirmed;
  return rows;
}

function collect() {
  const trackerRaw = readJSON('simple-mf-portfolio-v1');
  const exactRaw = readJSON('xid_holdings_v1');
  const tracker = trackerRaw.map(h => ({ name: h.name, isin: h.isin, units: h.units, cost: h.cost, nav: h.nav, navDate: h.navDate, refreshError: h.refreshError }));
  const exact = exactRaw.map(r => ({ name: r.scheme_name, isin: r.isin, units: r.units, cost: r.cost_value, folio: r.folio, investor: r.investor, nav: r.latest_nav, navDate: r.latest_nav_date, status: r.status, statement_nav: r.statement_nav, statement_market_value: r.statement_market_value }));
  const pref = $('pie-source').value;
  const analyzer = readAnalyzer();
  let rows, src, note = '';
  if (pref === 'analyzer' || (pref === 'auto' && analyzer.length)) { rows = analyzer; src = 'analyzer table'; if (analyzer.unconfirmed.length) note = analyzer.unconfirmed.length + ' fund(s) still valued at the statement NAV because live NAV was not confirmed.'; }
  else if (pref === 'tracker') { rows = tracker; src = 'portfolio tracker'; }
  else if (pref === 'exact') { rows = exact; src = 'exact-ID folio rows'; }
  else if (tracker.length) { rows = tracker; src = 'portfolio tracker'; }
  else { rows = exact; src = 'exact-ID folio rows'; }
  let flows = [];
  try { if (typeof window.__pieGetFlows === 'function') flows = window.__pieGetFlows() || []; } catch (e) {}
  return { rows, flows, src, note };
}

function kpi(label, value, sub, cls) {
  const d = el('div', 'pie-kpi'); d.appendChild(el('span', '', label));
  d.appendChild(el('b', cls || '', value)); if (sub) d.appendChild(el('small', '', sub)); return d;
}
function bars(list, max) {
  const wrap = el('div', 'pie-bars');
  list.slice(0, max || 8).forEach(e => {
    const row = el('div', 'pie-bar'); const lab = el('span', '', e.key + (e.count > 1 ? ' (' + e.count + ')' : '')); lab.title = e.names.join('\n');
    const tr = el('div', 'pie-track'), f = el('div', 'pie-fill'); f.style.width = Math.max(1, Math.min(100, e.weight * 100)).toFixed(1) + '%'; tr.appendChild(f);
    row.append(lab, tr, el('span', '', PIE.pct(e.weight, 1))); wrap.appendChild(row);
  });
  return wrap;
}
function tag(text, conf) { return el('span', 'pie-tag' + (conf && conf !== 'high' ? ' ' + conf : ''), text); }

/* ── recommendations ─────────────────────────────────────────────── */
const navCache = {};
function liveNav(q) {
  if (!navCache[q]) navCache[q] = (async () => {
    try {
      const list = await (await fetch('https://api.mfapi.in/mf/search?q=' + encodeURIComponent(q))).json();
      const qL = q.toLowerCase().replace(/[-–—\/]/g, ' ');
      const words = qL.split(/\s+/).filter(Boolean);
      const DISCRIMINATORS = ['next', 'midcap', 'smallcap', 'largecap', 'equal', 'momentum', 'alpha', 'value', 'quality', 'low', 'volatility', 'etf', 'fof', 'bees'];
      let best = null, bs = -Infinity;
      (Array.isArray(list) ? list : []).forEach(x => {
        const n = String(x.schemeName || '').toLowerCase().replace(/[-–—\/]/g, ' ');
        if (!/\bdirect\b/.test(n) || !/\bgrowth\b/.test(n) || /\b(idcw|dividend|bonus|payout)\b/.test(n)) return;
        const matched = words.filter(w => new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(n)).length;
        if (matched < words.length) return;
        let penalty = 0;
        DISCRIMINATORS.forEach(d => { const re = new RegExp('\\b' + d + '\\b'); if (re.test(n) !== re.test(qL)) penalty += 3; });
        const sc = matched * 2 - penalty;
        if (sc > bs) { bs = sc; best = x; }
      });
      if (!best || bs < words.length) return null;          // every word must match without discriminator mismatch
      const d = await (await fetch('https://api.mfapi.in/mf/' + best.schemeCode + '/latest')).json();
      const row = d && d.status === 'SUCCESS' && d.data && d.data[0];
      if (row && parseFloat(row.nav) > 0) return { nav: parseFloat(row.nav), date: row.date, name: (d.meta && d.meta.scheme_name) || best.schemeName };
    } catch (e) {}
    return null;
  })();
  return navCache[q];
}
function recoOpts() { return { profile: $('pie-profile').value, newMoney: String($('pie-newmoney').value || '').replace(/[^0-9.]/g, '') }; }

function renderReco(a, out) {
  const r = PIE.recommend(a, recoOpts());
  out.appendChild(el('h3', '', 'Recommendations: where fresh money should go'));
  if (r.status !== 'ok') { out.appendChild(el('div', 'pie-muted', r.reason)); return; }
  const box = el('div', 'pie-answer'); box.appendChild(el('div', 'pie-line', r.headline)); out.appendChild(box);
  r.sleeves.filter(s => s.state === 'under').forEach(s => {
    const d = el('div', 'pie-find info'), h = el('div');
    h.appendChild(el('span', 'pie-sev info', 'ADD')); h.appendChild(el('b', '', s.label + ': ' + PIE.pct(s.actual, 0) + ' now → ' + PIE.pct(s.target, 0) + ' target'));
    d.appendChild(h);
    d.appendChild(el('p', '', s.allocation ? 'Put about ' + PIE.inr(s.allocation) + ' of your fresh money here (' + PIE.pct(s.share, 0) + ').' : 'Route about ' + PIE.pct(s.share, 0) + ' of every new rupee or SIP here. Enter a fresh-money amount above to see rupee figures.'));
    if (!s.funds.length && s.heldHere.length) d.appendChild(el('p', 'pie-next', 'You already hold the shortlisted funds for this sleeve: add to ' + s.heldHere.slice(0, 2).join(' or ') + '.'));
    s.funds.forEach(f => {
      const p = el('p', 'pie-next'); p.appendChild(el('b', '', f.name)); p.appendChild(document.createTextNode(' — ' + f.why + ' '));
      const nv = el('span', 'pie-tag', 'checking live NAV…'); p.appendChild(nv); d.appendChild(p);
      liveNav(f.q).then(x => { if (x) { nv.textContent = 'Live NAV ₹' + x.nav.toFixed(4) + ' (' + x.date + ')'; nv.title = x.name; } else { nv.textContent = 'live NAV not confirmed: verify scheme on AMFI'; nv.className = 'pie-tag medium'; } });
    });
    out.appendChild(d);
  });
  const over = r.sleeves.filter(s => s.state === 'over');
  if (over.length) {
    const d = el('div', 'pie-find warn'), h = el('div'); h.appendChild(el('span', 'pie-sev warn', 'PAUSE')); h.appendChild(el('b', '', 'Do not add more to: ' + over.map(s => s.label + ' (' + PIE.pct(s.actual, 0) + (s.key === 'sector' ? ', cap 10%' : ' vs ' + PIE.pct(s.target, 0)) + ')').join('; '))); d.appendChild(h); out.appendChild(d);
  }
  if (!r.sleeves.some(s => s.state === 'under' || s.state === 'over')) { const d = el('div', 'pie-find good'); d.appendChild(el('b', '', 'Allocation is inside tolerance for the ' + r.profileLabel.toLowerCase() + ' profile: keep current SIPs running.')); out.appendChild(d); }
  r.caveats.forEach(c => out.appendChild(el('div', 'pie-muted', c)));
}

function render(a, src, note) {
  const out = $('pie-results'); out.textContent = '';
  const T = a.totals;
  if (!a.holdings.length) { $('pie-status').textContent = 'No holdings found in ' + src + '. Add holdings or import a CSV above.'; return; }
  $('pie-status').textContent = 'Analysed ' + a.meta.count + ' holding(s) from the ' + src + (a.meta.ledgerRows ? ' + ' + a.meta.ledgerRows + ' ledger rows' : '') + ' · ' + new Date().toLocaleTimeString() + '. Findings are rule-based flags, not advice.' + (note ? ' ' + note : '');

  const k = el('div', 'pie-kpis');
  const withCost = a.holdings.filter(h => h.cost !== null), noCost = a.holdings.length - withCost.length;
  const partCost = withCost.reduce((s, h) => s + h.cost, 0);
  k.appendChild(kpi('Invested', T.cost !== null ? PIE.inr(T.cost) : (withCost.length ? PIE.inr(partCost) + ' *' : '—'), noCost ? '* cost missing for ' + noCost + ' of ' + a.meta.count + ' funds' : a.meta.count + ' holdings'));
  k.appendChild(kpi('Current value', T.value !== null ? PIE.inr(T.value) : 'Withheld', T.value !== null ? 'NAV date ' + a.meta.valuationDate : 'not every holding priced'));
  const kn = a.holdings.filter(h => h.cost !== null && h.value !== null), knPnl = kn.reduce((s, h) => s + h.value - h.cost, 0), knCost = kn.reduce((s, h) => s + h.cost, 0);
  if (T.pnl !== null) k.appendChild(kpi('Gain / loss', PIE.inr(T.pnl), T.ret !== null ? PIE.pct(T.ret, 2) + ' on cost' : '', T.pnl >= 0 ? 'pie-pos' : 'pie-neg'));
  else if (kn.length && knCost > 0) k.appendChild(kpi('Gain / loss *', PIE.inr(knPnl), PIE.pct(knPnl / knCost, 2) + ' on the ' + kn.length + ' fund(s) with cost', knPnl >= 0 ? 'pie-pos' : 'pie-neg'));
  else k.appendChild(kpi('Gain / loss', '—', ''));
  const xp = a.xirr.portfolio;
  k.appendChild(kpi('XIRR (annualised)', xp.status === 'ok' ? PIE.pct(xp.rate, 2) : 'Withheld', xp.status === 'ok' ? 'from ' + a.meta.ledgerRows + ' dated flows' : (a.meta.ledgerRows ? xp.reason : 'import a dated ledger'), xp.status === 'ok' ? (xp.rate >= 0 ? 'pie-pos' : 'pie-neg') : ''));
  if (a.concentration) k.appendChild(kpi('Effective no. of funds', a.concentration.effectiveN.toFixed(1), 'of ' + a.concentration.count + ' held · top fund ' + PIE.pct(a.concentration.top1.weight, 0)));
  out.appendChild(k);

  try { renderReco(a, out); } catch (e) { console.error('Recommendations failed', e); }

  out.appendChild(el('h3', '', 'How reliable are these numbers?'));
  const cg = el('div', 'pie-checks');
  a.checklist.forEach(c => { const d = el('div', 'pie-check ' + (c.pass === true ? 'ok' : c.pass === false ? 'bad' : 'na')); d.appendChild(el('b', '', (c.pass === true ? '✔ ' : c.pass === false ? '✘ ' : '– ') + c.label)); d.appendChild(document.createTextNode(c.detail)); cg.appendChild(d); });
  out.appendChild(cg);

  out.appendChild(el('h3', '', 'Findings (' + a.findings.length + ')'));
  a.findings.forEach(f => {
    const d = el('div', 'pie-find ' + f.severity);
    const h = el('div'); h.appendChild(el('span', 'pie-sev ' + f.severity, f.severity.toUpperCase())); h.appendChild(el('b', '', f.title)); d.appendChild(h);
    d.appendChild(el('p', '', f.detail));
    if (f.action) { const p = el('p', 'pie-next'); p.appendChild(el('b', '', 'Next step: ')); p.appendChild(document.createTextNode(f.action)); d.appendChild(p); }
    out.appendChild(d);
  });

  if (a.exposure) {
    const two = el('div', 'pie-two');
    const c1 = el('div'); c1.appendChild(el('h3', '', 'Exposure by category (inferred)')); c1.appendChild(bars(a.exposure.category)); two.appendChild(c1);
    const c2 = el('div'); c2.appendChild(el('h3', '', 'Exposure by fund house')); c2.appendChild(bars(a.exposure.amc)); two.appendChild(c2);
    out.appendChild(two);
    out.appendChild(el('div', 'pie-muted', 'Weights use ' + (a.meta.basis === 'value' ? 'current value' : 'invested cost (some holdings are unpriced)') + ' for every holding.'));
  }

  // stress test
  out.appendChild(el('h3', '', 'Stress test'));
  const sb = el('div'); const slider = el('input'); slider.type = 'range'; slider.min = 5; slider.max = 60; slider.value = 20; slider.setAttribute('aria-label', 'Market fall percentage'); slider.style.cssText = 'width:min(360px,100%);vertical-align:middle';
  const sl = el('b', '', ' Market falls 20%'); const sr = el('div', 'pie-answer'); sr.style.marginTop = '8px';
  function runStress() {
    const s = PIE.stressTest(a, Number(slider.value)); sl.textContent = ' Market falls ' + slider.value + '%'; sr.textContent = '';
    sr.appendChild(el('div', 'pie-line', s.partial && !s.before ? 'No priced holdings to stress.' : 'Portfolio ' + PIE.inr(s.before) + ' → about ' + PIE.inr(s.after) + ' (' + PIE.inr(s.change) + ', ' + PIE.pct(s.changePct, 1) + ')'));
    s.rows.filter(r => r.status === 'stressed' && r.change !== 0).sort((x, y) => x.change - y.change).slice(0, 5).forEach(r => sr.appendChild(el('div', 'pie-line', '• ' + r.name + ': ' + PIE.inr(r.change) + ' (assumed sensitivity ' + r.beta + '×)')));
    if (s.unstressedValue > 0) sr.appendChild(el('div', 'pie-line', 'Unclassified funds worth ' + PIE.inr(s.unstressedValue) + ' were not stressed.'));
    sr.appendChild(el('div', 'pie-muted', s.note));
  }
  slider.addEventListener('input', runStress); sb.append(slider, sl); out.append(sb, sr); runStress();

  // holdings table
  out.appendChild(el('h3', '', 'Holdings as understood by the engine'));
  const wrap = el('div', 'pie-tablewrap'), table = el('table'), thead = el('thead'), hr = el('tr');
  ['Scheme', 'ISIN', 'Units', 'Invested', 'NAV (date)', 'Value', 'Gain / loss', 'Weight', 'Inferred attributes'].forEach(x => hr.appendChild(el('th', '', x)));
  thead.appendChild(hr); table.appendChild(thead);
  const tb = el('tbody');
  a.holdings.slice().sort((x, y) => (y.weight || 0) - (x.weight || 0)).forEach(h => {
    const r = el('tr');
    r.appendChild(el('td', '', h.name)); r.appendChild(el('td', '', h.isin || '—'));
    r.appendChild(el('td', '', h.units.toLocaleString('en-IN', { maximumFractionDigits: 3 })));
    r.appendChild(el('td', '', PIE.inr(h.cost, 2)));
    r.appendChild(el('td', '', h.nav !== null ? h.nav + ' (' + h.navDate + ')' : 'unpriced'));
    r.appendChild(el('td', '', PIE.inr(h.value, 2)));
    r.appendChild(el('td', h.pnl === null ? '' : h.pnl >= 0 ? 'pie-pos' : 'pie-neg', h.pnl === null ? '—' : PIE.inr(h.pnl) + (h.ret !== null ? ' (' + PIE.pct(h.ret) + ')' : '')));
    r.appendChild(el('td', '', PIE.pct(h.weight, 1)));
    const td = el('td'); td.title = h.inferred.evidence.join('; ');
    td.append(tag(h.inferred.category, h.inferred.confidence), tag(h.inferred.plan), tag(h.inferred.option));
    if (h.inferred.amc) td.appendChild(tag(h.inferred.amc));
    const hx = a.xirr.perHolding[h.isin || h.key]; if (hx && hx.status === 'ok') td.appendChild(tag('XIRR ' + PIE.pct(hx.rate, 1)));
    r.appendChild(td); tb.appendChild(r);
  });
  table.appendChild(tb); wrap.appendChild(table); out.appendChild(wrap);

  const det = el('details'); det.style.marginTop = '12px'; det.appendChild(el('summary', '', 'Assumptions behind this analysis')); det.style.fontSize = '13px';
  const ul = el('ul'); a.assumptions.forEach(x => ul.appendChild(el('li', 'pie-muted', x))); det.appendChild(ul); out.appendChild(det);
}

function run() {
  const c = collect();
  last = PIE.analyze({ rows: c.rows, flows: c.flows, asOf: Date.now() });
  render(last, c.src, c.note);
  return last;
}

/* ── ask ─────────────────────────────────────────────────────────── */
function addAnswer(node) { const box = $('pie-answers'); box.insertBefore(node, box.firstChild); }
function engineAnswerNode(q, r) {
  const d = el('div', 'pie-answer'); d.appendChild(el('div', 'pie-muted', 'You asked: ' + q));
  if (!r) {
    d.appendChild(el('h4', '', 'I could not map that to something the engine computes'));
    d.appendChild(el('div', 'pie-line', 'Try one of the suggested questions, name a fund from your list, or turn on the local AI option below to have a model explain concepts using your computed facts.'));
    return d;
  }
  d.appendChild(el('h4', '', r.title + '  ·  engine-computed'));
  r.lines.forEach(l => d.appendChild(el('div', 'pie-line', l)));
  return d;
}
async function askLocalAI(q, a, engineRes) {
  const endpoint = $('pie-endpoint').value.trim().replace(/\/$/, ''), model = $('pie-model').value.trim();
  if (!/^https?:\/\//i.test(endpoint) || !model) throw Error('Enter a valid endpoint and model name.');
  const sys = PIE.LLM_RULES + '\n\n' + PIE.buildFactSheet(a) + (engineRes ? '\n\nENGINE DRAFT ANSWER TO THIS QUESTION (verified):\n' + engineRes.lines.join('\n') : '');
  const messages = [{ role: 'system', content: sys }].concat(chat.slice(-6), [{ role: 'user', content: q }]);
  const res = await fetch(endpoint + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: false, options: { temperature: 0.1 }, messages }) });
  if (!res.ok) throw Error('Ollama returned HTTP ' + res.status + ' (model installed? CORS origin allowed?)');
  const data = await res.json();
  const text = PIE.stripThinking(data && data.message && data.message.content);
  if (!text) throw Error('The model returned an empty answer.');
  return text;
}
async function ask(q) {
  q = (q || $('pie-question').value).trim(); if (!q) return;
  $('pie-question').value = '';
  const a = last || run();
  const r = PIE.answer(q, a);
  const eng = engineAnswerNode(q, r);
  addAnswer(eng);
  if (!$('pie-ai-on').checked) return;
  const btn = $('pie-ask'); btn.disabled = true; btn.textContent = 'Thinking…';
  try {
    const text = await askLocalAI(q, a, r);
    chat.push({ role: 'user', content: q }, { role: 'assistant', content: text });
    const v = PIE.verifyNarration(text, a);
    const d = el('div', 'pie-answer ai' + (v.unverified.length ? ' warnbox' : ''));
    d.appendChild(el('h4', '', 'Local AI narration (' + $('pie-model').value.trim() + ')'));
    text.split(/\n+/).forEach(l => d.appendChild(el('div', 'pie-line', l)));
    d.appendChild(el('div', 'pie-muted', v.unverified.length ? '⚠ These figures in the AI text could not be traced to the engine’s facts — do not rely on them: ' + v.unverified.join(', ') : '✔ All ' + v.checked + ' figure(s) in this text match the engine’s computed facts.'));
    eng.parentNode.insertBefore(d, eng);
  } catch (e) {
    addAnswer(el('div', 'pie-answer warnbox', 'Local AI unavailable: ' + e.message + ' The engine answer above is unaffected.'));
  } finally { btn.disabled = false; btn.textContent = 'Ask'; }
}

/* ── wiring ──────────────────────────────────────────────────────── */
PIE.SUGGESTED_QUESTIONS.forEach(s => { const b = el('button', '', s); b.type = 'button'; b.addEventListener('click', () => ask(s)); $('pie-chips').appendChild(b); });
$('pie-run').addEventListener('click', run);
$('pie-source').addEventListener('change', run);
$('pie-ask').addEventListener('click', () => ask());
$('pie-question').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
$('pie-test').addEventListener('click', async () => {
  const s = $('pie-ai-status'); s.textContent = 'Checking Ollama…';
  try {
    const ep = $('pie-endpoint').value.trim().replace(/\/$/, ''); const r = await fetch(ep + '/api/tags'); if (!r.ok) throw Error('HTTP ' + r.status);
    const names = ((await r.json()).models || []).map(m => m.name); const m = $('pie-model').value.trim();
    s.textContent = names.includes(m) ? 'Connected. Model ' + m + ' is installed.' : 'Ollama reachable. Installed: ' + (names.join(', ') || 'none') + '. Run: ollama pull ' + m;
  } catch (e) { s.textContent = 'Cannot reach Ollama (' + e.message + '). Check it is running and OLLAMA_ORIGINS allows this page’s origin.'; }
});
$('pie-export').addEventListener('click', () => {
  const a = last || run(); if (!a.findings.length) return;
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = ['severity,title,detail,next_step'].concat(a.findings.map(f => [f.severity, f.title, f.detail, f.action].map(q).join(','))).join('\n');
  const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); l.download = 'portfolio_findings.csv'; l.click(); URL.revokeObjectURL(l.href);
});
// Re-analyse automatically when the tracker / exact-ID tables or XIRR result change.
let timer = null; const debounced = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
['smf-rows', 'xid-rows', 'xirr-result', 'parsed-table-body'].forEach(id => { const n = $(id); if (n) new MutationObserver(debounced).observe(n, { childList: true, subtree: true, characterData: true }); });
$('pie-profile').addEventListener('change', run);
let nmT = null; $('pie-newmoney').addEventListener('input', () => { clearTimeout(nmT); nmT = setTimeout(run, 500); });
window.addEventListener('pie:refresh', debounced);
window.__pieRun = run;
run();
})();
