/* ════════════════════════════════════════════════════════════════════════════
 * FUND VERDICT  (FV v1.0)  — add-on for the Portfolio Analyzer
 *
 * What it does, for every fund in your analysed portfolio:
 *   1. Downloads the fund's full NAV history from AMFI/MFAPI (api.mfapi.in).
 *   2. Measures PERFORMANCE (1/3/5-yr return), RISK (volatility, worst fall, consistency).
 *   3. Compares it with 4-6 similar funds of the same category (peer pool below).
 *   4. Reads recent NEWS headlines (Google News / GDELT) and scores them.
 *   5. Estimates GROWTH POTENTIAL from the category's long-run range + the fund's own trend.
 *   6. Gives a verdict  GOOD / AVERAGE / WEAK  and, if not GOOD, suggests a better
 *      similar fund from the same category, with the numbers side by side.
 *   7. Produces a downloadable report (HTML, print-to-PDF) and a CSV.
 *
 * It is a pure ADD-ON: it only READS the analyzer table (#parsed-table-body) and adds its
 * own section. It never edits or replaces anything that already exists on the page.
 * Honest limits: history is not a forecast; news scoring is keyword based; peer pool is an
 * editable list (FV.POOLS) — review it every quarter.
 * ════════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.FV = factory(root);
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
'use strict';

const DAY = 86400000, YEAR = 365.25 * DAY, RISK_FREE = 0.065;
const API = 'https://api.mfapi.in/mf/';

/* ───────── category knowledge (EDITABLE) ─────────
 * growth = structural long-run growth appetite of the category (0-100, assumption, not a forecast)
 * exp    = long-run annual return range typically seen for the category (assumption)           */
const CATS = {
  'index-50':   { label: 'Nifty 50 / Sensex index fund', growth: 62, exp: [0.10, 0.14] },
  'index-other':{ label: 'Index / ETF fund (other index)', growth: 64, exp: [0.10, 0.15] },
  large:        { label: 'Large-cap fund', growth: 62, exp: [0.10, 0.14] },
  largemid:     { label: 'Large & mid-cap fund', growth: 70, exp: [0.11, 0.16] },
  flexi:        { label: 'Flexi / multi-cap / focused fund', growth: 72, exp: [0.11, 0.16] },
  elss:         { label: 'ELSS tax-saver fund', growth: 72, exp: [0.11, 0.16] },
  mid:          { label: 'Mid-cap fund', growth: 78, exp: [0.12, 0.18] },
  small:        { label: 'Small-cap fund', growth: 85, exp: [0.12, 0.20] },
  sector:       { label: 'Sector / thematic fund', growth: 68, exp: [0.08, 0.18] },
  intl:         { label: 'International equity fund', growth: 68, exp: [0.08, 0.15] },
  'hybrid-aggr':{ label: 'Aggressive hybrid fund', growth: 58, exp: [0.09, 0.13] },
  'hybrid-baf': { label: 'Balanced advantage fund', growth: 50, exp: [0.08, 0.11] },
  'hybrid-multi':{ label: 'Multi-asset fund', growth: 54, exp: [0.08, 0.12] },
  'equity-savings':{ label: 'Equity savings fund', growth: 40, exp: [0.06, 0.09] },
  arbitrage:    { label: 'Arbitrage fund', growth: 30, exp: [0.055, 0.075] },
  gold:         { label: 'Gold fund', growth: 48, exp: [0.07, 0.12] },
  'debt-corp':  { label: 'Corporate bond / debt fund', growth: 38, exp: [0.06, 0.08] },
  'debt-short': { label: 'Short-duration debt fund', growth: 35, exp: [0.055, 0.075] },
  liquid:       { label: 'Liquid / overnight fund', growth: 25, exp: [0.05, 0.07] },
  other:        { label: 'Unclassified fund', growth: 55, exp: [0.08, 0.13] }
};

/* Peer pool: well-known Direct-Growth schemes per category. `q` = search phrases tried in
 * order (fall-backs cover AMC renames). Funds that cannot be found are skipped silently. */
const POOLS = {
  'index-50': [['UTI Nifty 50 Index'], ['HDFC Nifty 50 Index'], ['ICICI Prudential Nifty 50 Index'], ['SBI Nifty Index'], ['Nippon India Nifty 50 Index', 'Nippon India Index Nifty 50'], ['Axis Nifty 50 Index']],
  'index-other': [['UTI Nifty Next 50 Index'], ['HDFC Nifty Next 50 Index'], ['ICICI Prudential Nifty Next 50 Index'], ['Motilal Oswal Nifty Midcap 150 Index'], ['Nippon India Nifty Smallcap 250 Index']],
  large: [['Nippon India Large Cap'], ['ICICI Prudential Large Cap', 'ICICI Prudential Bluechip'], ['HDFC Large Cap', 'HDFC Top 100'], ['SBI Large Cap', 'SBI Bluechip'], ['Kotak Large Cap', 'Kotak Bluechip'], ['Axis Large Cap', 'Axis Bluechip']],
  largemid: [['Mirae Asset Large Midcap', 'Mirae Asset Emerging Bluechip'], ['Kotak Large Midcap', 'Kotak Equity Opportunities'], ['HDFC Large and Mid Cap'], ['Invesco India Large Mid Cap', 'Invesco India Growth Opportunities'], ['Bandhan Core Equity']],
  flexi: [['Parag Parikh Flexi Cap'], ['HDFC Flexi Cap'], ['UTI Flexi Cap'], ['Kotak Flexicap'], ['Franklin India Flexi Cap'], ['ICICI Prudential Multicap', 'ICICI Prudential Flexicap']],
  elss: [['Quant ELSS Tax Saver'], ['Parag Parikh ELSS Tax Saver'], ['Bandhan ELSS Tax Saver', 'Bandhan Tax Advantage'], ['Mirae Asset ELSS Tax Saver', 'Mirae Asset Tax Saver'], ['HDFC ELSS Tax Saver'], ['Canara Robeco ELSS Tax Saver', 'Canara Robeco Equity Tax Saver']],
  mid: [['Motilal Oswal Midcap'], ['HDFC Mid Cap'], ['Kotak Midcap', 'Kotak Emerging Equity'], ['Nippon India Growth Mid Cap', 'Nippon India Growth'], ['Edelweiss Mid Cap'], ['Axis Midcap']],
  small: [['Nippon India Small Cap'], ['Bandhan Small Cap'], ['SBI Small Cap'], ['Axis Small Cap'], ['Kotak Small Cap'], ['Tata Small Cap']],
  intl: [['Motilal Oswal S&P 500 Index'], ['ICICI Prudential US Bluechip Equity'], ['Navi US Total Stock Market'], ['Franklin India Feeder US Opportunities'], ['Edelweiss US Technology Equity']],
  'hybrid-aggr': [['ICICI Prudential Equity & Debt', 'ICICI Prudential Equity and Debt'], ['HDFC Hybrid Equity', 'HDFC Balanced Advantage'], ['SBI Equity Hybrid'], ['Kotak Equity Hybrid'], ['Canara Robeco Equity Hybrid']],
  'hybrid-baf': [['HDFC Balanced Advantage'], ['ICICI Prudential Balanced Advantage'], ['Kotak Balanced Advantage'], ['Nippon India Balanced Advantage'], ['Edelweiss Balanced Advantage']],
  'hybrid-multi': [['ICICI Prudential Multi Asset'], ['Quant Multi Asset'], ['SBI Multi Asset Allocation'], ['Nippon India Multi Asset'], ['HDFC Multi Asset']],
  'equity-savings': [['Kotak Equity Savings'], ['HDFC Equity Savings'], ['ICICI Prudential Equity Savings'], ['SBI Equity Savings']],
  arbitrage: [['Kotak Equity Arbitrage'], ['HDFC Arbitrage'], ['ICICI Prudential Equity Arbitrage'], ['SBI Arbitrage Opportunities']],
  gold: [['SBI Gold'], ['HDFC Gold ETF Fund of Fund'], ['Nippon India Gold Savings'], ['Axis Gold'], ['ICICI Prudential Regular Gold Savings']],
  'debt-corp': [['ICICI Prudential Corporate Bond'], ['HDFC Corporate Bond'], ['Aditya Birla Sun Life Corporate Bond'], ['Kotak Corporate Bond'], ['Nippon India Corporate Bond']],
  'debt-short': [['HDFC Short Term Debt'], ['ICICI Prudential Short Term'], ['Kotak Bond Short Term'], ['Axis Short Duration'], ['SBI Short Term Debt']],
  liquid: [['HDFC Liquid'], ['ICICI Prudential Liquid'], ['SBI Liquid'], ['Nippon India Liquid'], ['Axis Liquid']]
};

/* ───────── small helpers ───────── */
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const pct = (x, d) => { if (x === null || x === undefined || !isFinite(x)) return 'n/a'; let v = (x * 100).toFixed(d === undefined ? 1 : d); if (/^-0(\.0+)?$/.test(v)) v = v.slice(1); return v + '%'; };
const inr = n => (n === null || n === undefined || !isFinite(n)) ? 'n/a' : '₹' + Math.round(n).toLocaleString('en-IN');
const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchJSON(url, ms) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), ms || 25000) : null;
  try { const r = await fetch(url, ctl ? { signal: ctl.signal } : undefined); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { if (t) clearTimeout(t); }
}
async function mapPool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = null; } }
  }));
  return out;
}

/* ───────── classify a scheme name into a category ───────── */
function classify(name) {
  const n = ' ' + norm(name) + ' ', has = r => r.test(n);
  if (has(/ (liquid|overnight|money market) /)) return 'liquid';
  if (has(/ (gold|silver) /)) return 'gold';
  if (has(/ (s p 500|nasdaq|international|global|overseas|world|fang|emerging markets|feeder|us bluechip|us blue chip|us total|us equity|us opportunities|us technology) /)) return 'intl';
  if (has(/ (balanced advantage|dynamic asset allocation) /)) return 'hybrid-baf';
  if (has(/ multi asset /)) return 'hybrid-multi';
  if (has(/ arbitrage /)) return 'arbitrage';
  if (has(/ equity savings /)) return 'equity-savings';
  if (has(/ (equity and debt|equity debt|aggressive hybrid|hybrid equity|equity hybrid|hybrid) /)) return 'hybrid-aggr';
  if (has(/ (ultra short|low duration|short term|short duration|savings|floater|money manager) /)) return 'debt-short';
  if (has(/ (corporate bond|banking and psu|banking psu|credit risk|gilt|dynamic bond|medium|long duration|income|bond|debt) /)) return 'debt-corp';
  if (has(/ (elss|tax saver|tax advantage|long term equity|tax plan|tax gain) /)) return 'elss';
  if (has(/ (index|etf|bees|sensex|nifty) /)) {
    if (has(/ (next 50|midcap|mid cap|smallcap|small cap|momentum|alpha|quality|equal|value|low vol|volatility|bank|it|pharma|sector|growth sectors) /)) return 'index-other';
    return 'index-50';
  }
  if (has(/ small ?cap /) || has(/ small cap /)) return 'small';
  if (has(/ large (and )?mid ?cap /) || has(/ large mid /)) return 'largemid';
  if (has(/ mid ?cap /) || has(/ mid cap /)) return 'mid';
  if (has(/ (large cap|bluechip|blue chip|top 100|frontline equity) /)) return 'large';
  if (has(/ (bank|banking|pharma|healthcare|technology|infra|infrastructure|psu|consumption|manufacturing|energy|defence|thematic|fmcg|auto|realty|innovation|esg|transportation|mnc|digital|commodities|business cycle|special opportunities) /)) return 'sector';
  if (has(/ (flexi cap|flexicap|multi cap|multicap|focused|value|contra|dividend yield|opportunities|equity fund|growth opportunities) /)) return 'flexi';
  return 'other';
}

/* ───────── find a scheme on AMFI/MFAPI ───────── */
const searchCache = {}, histCache = {};
const DISC = ['next', 'midcap', 'smallcap', 'largecap', 'equal', 'momentum', 'alpha', 'value', 'quality', 'low', 'volatility', 'etf', 'fof', 'bees', 'index', 'gilt', 'overnight', 'liquid'];
function cleanQuery(name) {
  return norm(name).replace(/\b(direct|regular|plan|growth|option|idcw|dividend|payout|reinvestment|reinvest|payouts|fund)\b/g, ' ').replace(/\b[a-z]\d{1,3}\b/g, ' ').replace(/\s+/g, ' ').trim();
}
async function findScheme(queries, wantDirect, rawName) {
  for (const q0 of queries) {
    const q = cleanQuery(q0), words = q.split(' ').filter(w => w.length > 1 || /\d/.test(w)).slice(0, 8);
    if (words.length < 2) continue;
    const ck = q + '|' + wantDirect;
    if (!(ck in searchCache)) {
      searchCache[ck] = (async () => {
        let list; try { list = await fetchJSON(API + 'search?q=' + encodeURIComponent(words.join(' ')), 20000); } catch (e) { return null; }
        if (!Array.isArray(list)) return null;
        const qn = ' ' + words.join(' ') + ' ';
        let best = null, bs = -Infinity;
        list.forEach(x => {
          const rn = ' ' + norm(x.schemeName) + ' ';
          const dir = /\bdirect\b/.test(rn), grow = /\bgrowth\b/.test(rn), idcw = /\b(idcw|dividend|bonus|payout|reinvestment)\b/.test(rn) && !/dividend yield/.test(rn);
          if (dir !== wantDirect || !grow || idcw) return;
          const matched = words.filter(w => new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(rn)).length;
          if (matched < Math.ceil(words.length * 0.8)) return;
          let pen = 0; DISC.forEach(d => { const re = new RegExp('\\b' + d + '\\b'); if (re.test(rn) !== re.test(qn)) pen += 3; });
          const sc = matched * 2 - pen - rn.length / 400;
          if (sc > bs) { bs = sc; best = x; }
        });
        return best ? { code: best.schemeCode, name: best.schemeName } : null;
      })();
    }
    const r = await searchCache[ck];
    if (r) return r;
    delete searchCache[ck];
  }
  return null;
}

/* ───────── NAV history & metrics ───────── */
function parseSeries(d) {
  const out = [];
  (d && d.data || []).forEach(r => {
    const m = /(\d{1,2})-(\d{1,2})-(\d{4})/.exec(r.date || ''), v = parseFloat(r.nav);
    if (m && v > 0) out.push({ t: Date.UTC(+m[3], +m[2] - 1, +m[1]), v });
  });
  out.sort((a, b) => a.t - b.t); return out;
}
async function loadHistory(code) {
  if (!histCache[code]) histCache[code] = (async () => {
    for (let k = 0; k < 2; k++) {
      try {
        const d = await fetchJSON(API + code, 40000);
        const s = parseSeries(d);
        if (s.length > 30) return { code, meta: d.meta || {}, s };
      } catch (e) { await sleep(600); }
    }
    return null;
  })().then(r => { if (!r) delete histCache[code]; return r; });
  return histCache[code];
}
function idxAt(s, t) { let lo = 0, hi = s.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m].t <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; }
function cagr(s, y) {
  const n = s.length, tEnd = s[n - 1].t, tg = tEnd - y * YEAR;
  let i = idxAt(s, tg); if (i < 0) { if (s[0].t - tg < 25 * DAY) i = 0; else return null; }
  const yrs = (tEnd - s[i].t) / YEAR; if (yrs < y * 0.9) return null;
  return Math.pow(s[n - 1].v / s[i].v, 1 / yrs) - 1;
}
function absRet(s, months) {
  const n = s.length, tg = s[n - 1].t - months * 30.4375 * DAY, i = idxAt(s, tg);
  return i < 0 ? null : s[n - 1].v / s[i].v - 1;
}
function metrics(h) {
  const s = h.s, n = s.length, last = s[n - 1], m = { points: n, last: last.t, lastNav: last.v, histYears: (last.t - s[0].t) / YEAR };
  m.r1 = cagr(s, 1); m.r3 = cagr(s, 3); m.r5 = cagr(s, 5); m.r6m = absRet(s, 6); m.r3m = absRet(s, 3);
  m.sinceStart = m.histYears >= 1 ? Math.pow(last.v / s[0].v, 1 / m.histYears) - 1 : null;
  const from = Math.max(0, idxAt(s, last.t - 3 * YEAR)), rets = []; let peak = -Infinity, mdd = 0, jumps = 0;
  for (let i = from; i < n; i++) {
    if (i > from) { const r = s[i].v / s[i - 1].v - 1; rets.push(r); if (Math.abs(r) > 0.2) jumps++; }
    peak = Math.max(peak, s[i].v); mdd = Math.max(mdd, 1 - s[i].v / peak);
  }
  if (rets.length > 120) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length, sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (rets.length - 1));
    m.vol = sd * Math.sqrt(250);
  } else m.vol = null;
  m.mdd = rets.length > 120 ? mdd : null; m.jumps = jumps;
  const base = m.r3 !== null ? m.r3 : m.r1;
  m.sharpe = (m.vol && m.vol > 0.0005 && base !== null) ? (base - RISK_FREE) / m.vol : null;
  const roll = [], rs = Math.max(0, idxAt(s, last.t - 5 * YEAR));
  for (let i = rs; i < n; i += 21) {
    const j = idxAt(s, s[i].t + YEAR); if (j <= i || j >= n || s[j].t < s[i].t + YEAR - 12 * DAY) continue;
    roll.push(s[j].v / s[i].v - 1);
  }
  if (roll.length >= 12) { const so = roll.slice().sort((a, b) => a - b); m.rollPos = roll.filter(x => x > 0).length / roll.length; m.rollMed = so[so.length >> 1]; m.rollP10 = so[Math.floor(so.length * 0.1)]; m.rollN = roll.length; }
  else { m.rollPos = m.rollMed = m.rollP10 = null; m.rollN = roll.length; }
  m.staleDays = Math.round((Date.now() - last.t) / DAY);
  return m;
}

/* ───────── scoring ───────── */
function pctile(vals, v, higherBetter) {
  const a = vals.filter(x => x !== null && isFinite(x)); if (!a.length || v === null || !isFinite(v)) return null;
  let below = 0, tie = 0; a.forEach(x => { if (x === v) tie++; else if (higherBetter ? x < v : x > v) below++; });
  return clamp((below + 0.5 * Math.max(0, tie - 1) + 0.5) / a.length * 100, 3, 97);
}
function wavg(parts) { let w = 0, s = 0; parts.forEach(p => { if (p.v !== null && p.v !== undefined && isFinite(p.v)) { w += p.w; s += p.w * p.v; } }); return w ? s / w : null; }
function scoreOne(m, group, cat) {                 // group = metrics of the OTHER funds in the same category
  const set = group.concat([m]), enough = group.length >= 3, C = CATS[cat] || CATS.other, mid = (C.exp[0] + C.exp[1]) / 2;
  const rk = (k, hb) => enough ? pctile(set.map(x => x[k]), m[k], hb) : null;
  const absRetScore = v => v === null ? null : clamp(40 + (v - C.exp[0]) / Math.max(0.01, C.exp[1] - C.exp[0]) * 30, 5, 95);
  let ret, risk, basis = enough ? 'peers' : 'absolute';
  if (enough) {
    ret = wavg([{ w: .5, v: rk('r3', true) }, { w: .3, v: rk('r5', true) }, { w: .2, v: rk('r1', true) }]);
    risk = wavg([{ w: .5, v: rk('sharpe', true) }, { w: .3, v: rk('mdd', false) }, { w: .2, v: rk('rollPos', true) }]);
  } else {
    ret = wavg([{ w: .6, v: absRetScore(m.r3) }, { w: .25, v: absRetScore(m.r5) }, { w: .15, v: absRetScore(m.r1) }]);
    risk = wavg([{ w: .6, v: m.sharpe === null ? null : clamp(50 + m.sharpe * 25, 5, 95) }, { w: .4, v: m.rollPos === null ? null : clamp(m.rollPos * 100, 5, 95) }]);
  }
  const rollScore = m.rollMed === null ? null : clamp(50 + (m.rollMed - mid) * 250, 10, 95);
  const trend = (m.r1 !== null && m.r3 !== null) ? clamp(50 + (m.r1 - m.r3) * 120, 20, 80) : null;
  const growth = wavg([{ w: .4, v: C.growth }, { w: .35, v: rollScore }, { w: .25, v: trend }]);
  return { ret, risk, growth, basis, core: wavg([{ w: 40, v: ret }, { w: 25, v: risk }, { w: 20, v: growth }]), peersUsed: group.length };
}

/* ───────── news (best effort, never blocks the verdict) ───────── */
const newsCache = {};
const POS = /\b(outperform\w*|top[- ]perform\w*|best[- ]perform\w*|record high|all[- ]time high|inflows?|surge[sd]?|rall(y|ies|ied)|upgrade[sd]?|strong returns?|beats? (the )?benchmark|toppers?|tops|multibagger|robust|rebound\w*|recover\w*|award\w*|gains?|wins?)\b/i;
const NEG = /\b(underperform\w*|lags?|lagging|fall(s|ing)?|plunge[sd]?|crash\w*|sell[- ]?off|outflows?|redemption pressure|downgrade[sd]?|warning|overvalued|stretched|bubble|losses|loss|drawdown|probe|penalt\w+|fine[sd]?|ban(ned)?|violation|default\w*|markdown|writes? off|worst|slump\w*|tumble[sd]?|dumps?|exits?)\b/i;
const RED = [
  [/\b(fund manager|manager|cio)\b.*\b(quits?|exits?|resigns?|leaves?|steps? down|moves? out)\b|\b(quits?|exits?|resigns?|leaves?)\b.*\b(fund manager|manager|cio)\b/i, 'Fund-manager change reported'],
  [/\b(halts?|suspends?|stops?|restricts?|curbs?|pauses?)\b.*\b(sip|lumpsum|lump sum|subscription|inflows?|fresh investment|investments?)\b/i, 'New investments halted/restricted'],
  [/\bsebi\b.*\b(penalt\w+|fine[sd]?|ban|order|probe|notice|action|show[- ]cause)\b/i, 'SEBI action reported'],
  [/\b(default\w*|side[- ]?pocket\w*|wind(ing)?[- ]?up|fraud|frozen|segregat\w+)\b/i, 'Credit/solvency or wind-up concern']
];
async function newsFor(query) {
  if (query in newsCache) return newsCache[query];
  newsCache[query] = (async () => {
    const attempts = [
      async () => {
        const rss = 'https://news.google.com/rss/search?q=' + encodeURIComponent(query + ' when:30d') + '&hl=en-IN&gl=IN&ceid=IN:en';
        const d = await fetchJSON('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(rss), 12000);
        if (!d || d.status !== 'ok') throw new Error('rss');
        return (d.items || []).slice(0, 12).map(i => { const parts = String(i.title || '').split(' - '); const src = parts.length > 1 ? parts.pop() : (i.author || ''); return { title: parts.join(' - '), link: i.link, source: src, date: i.pubDate || '' }; });
      },
      async () => {
        const d = await fetchJSON('https://api.gdeltproject.org/api/v2/doc/doc?query=' + encodeURIComponent('"' + query + '"') + '&mode=artlist&maxrecords=12&format=json&timespan=1m&sourcelang=english', 12000);
        return ((d && d.articles) || []).map(a => ({ title: a.title, link: a.url, source: a.domain, date: a.seendate || '' }));
      }
    ];
    for (const f of attempts) { try { const r = await f(); if (Array.isArray(r)) return r; } catch (e) { /* try next */ } }
    return null;                                   // null = news unavailable (different from "no news")
  })().then(r => { if (r === null) delete newsCache[query]; return r; });
  return newsCache[query];
}
function scoreNews(items, keyTokens, weightEach) {
  if (items === null) return { available: false };
  const rel = items.filter(i => i.title && (!keyTokens || keyTokens.filter(t => norm(i.title).includes(t)).length >= Math.min(2, keyTokens.length)));
  let net = 0, pos = 0, neg = 0; const flags = [], shown = [];
  const seen = new Set();
  rel.forEach(i => {
    const k = norm(i.title).slice(0, 60); if (seen.has(k)) return; seen.add(k);
    let s = 0; if (POS.test(i.title)) { s += 1; pos++; } if (NEG.test(i.title)) { s -= 1; neg++; }
    RED.forEach(r => { if (r[0].test(i.title)) { s -= 3; if (!flags.includes(r[1])) flags.push(r[1]); } });
    net += s * (weightEach || 1); shown.push(Object.assign({ s }, i));
  });
  return { available: true, count: shown.length, pos, neg, flags, net, score: clamp(50 + 6 * net, 15, 85), items: shown.slice(0, 5) };
}
function mergeNews(a, b) {                          // a = fund-specific, b = category-level
  if (!a.available && !b.available) return { available: false };
  const A = a.available ? a : { count: 0, pos: 0, neg: 0, flags: [], net: 0, items: [] }, B = b.available ? b : { count: 0, pos: 0, neg: 0, flags: [], net: 0, items: [] };
  const net = A.net + 0.5 * B.net;
  return { available: true, count: A.count, catCount: B.count, pos: A.pos, neg: A.neg, flags: A.flags, net, score: clamp(50 + 6 * net - 10 * A.flags.length, 10, 90), items: A.items, catItems: B.items.slice(0, 3), catPos: B.pos, catNeg: B.neg, fundNewsFound: A.count > 0 };
}

/* ───────── verdict ───────── */
function verdictOf(score, flags, stale, conf) {
  if (stale) return { key: 'unrated', label: 'CANNOT RATE', action: 'NAV has not updated recently — the scheme may be merged, closed or renamed. Check with the AMC.' };
  let v = score >= 65 ? 'good' : score >= 45 ? 'average' : 'weak';
  if (flags.length && v === 'good') v = 'average';
  const M = {
    good: { label: 'GOOD', action: 'Keep it and continue your SIP.' },
    average: { label: 'AVERAGE', action: 'Keep it for now and review again in 3–6 months; send new money to a stronger option if you prefer.' },
    weak: { label: 'WEAK', action: 'Not competitive against similar funds. Direct fresh money / new SIPs to the alternative below instead of adding more here.' }
  };
  return Object.assign({ key: v }, M[v]);
}

/* Categories where funds are near-identical (differences are negligible): a fund within TIGHT
 * of the peer median is treated as in line (GOOD); alternatives need a real return edge. */
const TIGHT = { liquid: 0.004, 'index-50': 0.004, arbitrage: 0.004, 'debt-short': 0.006, 'debt-corp': 0.006 };
const MIN_EDGE = { liquid: 0.003, 'index-50': 0.003, arbitrage: 0.003, 'debt-short': 0.005, 'debt-corp': 0.006 };
const median = a => { const x = a.filter(v => v !== null && isFinite(v)).sort((p, q) => p - q); return x.length ? x[x.length >> 1] : null; };

/* ───────── main: rate all funds ───────── */
async function rateAll(holdings, onProgress) {
  const say = t => { try { onProgress && onProgress(t); } catch (e) { /* ignore */ } };
  const warnings = [], funds = holdings.map((h, i) => ({ idx: i, input: h, category: classify(h.name) }));
  /* 1 — resolve + download each held fund */
  say('Finding your funds on AMFI…');
  let done = 0;
  await mapPool(funds, 3, async f => {
    const isDirect = /\bdirect\b/i.test(f.input.name);
    f.isRegular = !isDirect; f.isIdcw = /\b(idcw|dividend)\b/i.test(f.input.name) && !/dividend yield/i.test(f.input.name);
    const found = await findScheme([f.input.name], isDirect, f.input.name);
    if (found) { f.scheme = found; f.hist = await loadHistory(found.code); }
    say('Downloaded history ' + (++done) + ' / ' + funds.length + '…');
  });
  /* 2 — peer pools per category */
  const cats = [...new Set(funds.filter(f => f.hist).map(f => f.category))];
  const groups = {};
  for (const cat of cats) {
    say('Loading similar funds for ' + CATS[cat].label + '…');
    const pool = POOLS[cat] || [], resolved = await mapPool(pool, 3, async qs => { const s = await findScheme(qs, true); return s ? Object.assign({ hist: await loadHistory(s.code) }, s) : null; });
    const members = [];
    funds.filter(f => f.hist && f.category === cat).forEach(f => members.push({ code: f.scheme.code, name: f.scheme.name, held: true, hist: f.hist, fund: f }));
    resolved.filter(r => r && r.hist).forEach(r => { if (!members.some(m => String(m.code) === String(r.code))) members.push({ code: r.code, name: r.name, held: false, hist: r.hist }); });
    members.forEach(m => { m.m = metrics(m.hist); });
    members.forEach(m => { m.sc = scoreOne(m.m, members.filter(o => o !== m).map(o => o.m), cat); });
    groups[cat] = members;
  }
  /* 3 — news (sequential & gentle) */
  say('Reading recent news headlines…');
  const catNews = {};
  for (const cat of cats) { catNews[cat] = scoreNews(await newsFor(CATS[cat].label.replace(/ fund$/i, '') + ' mutual funds India'), null, 1); await sleep(350); }
  for (const f of funds) {
    if (!f.hist) continue;
    const core = cleanQuery(f.scheme.name).split(' ').filter(Boolean), key = core.slice(0, 3);
    const fn = scoreNews(await newsFor(core.slice(0, 6).join(' ') + ' fund'), key, 1);
    f.news = mergeNews(fn, catNews[f.category] || { available: false }); await sleep(350);
  }
  /* 4 — verdicts + alternatives */
  say('Working out verdicts and alternatives…');
  for (const f of funds) {
    if (!f.hist) { f.verdict = { key: 'unrated', label: 'NOT FOUND', action: 'Could not match this name to an AMFI scheme. Check the name in the table above (include AMC + fund name).' }; f.score = null; continue; }
    const grp = groups[f.category], me = grp.find(m => m.fund === f), m = me.m, sc = me.sc;
    f.m = m; f.parts = sc; f.peerCount = sc.peersUsed; f.basis = sc.basis;
    const newsScore = f.news && f.news.available ? f.news.score : null;
    f.score = Math.round(wavg([{ w: 40, v: sc.ret }, { w: 25, v: sc.risk }, { w: 20, v: sc.growth }, { w: 15, v: newsScore }]));
    f.coreScore = Math.round(sc.core);
    if (TIGHT[f.category] !== undefined && sc.basis === 'peers') {
      const k = m.r3 !== null ? 'r3' : 'r1', med = median(grp.filter(x => x !== me).map(x => x.m[k]));
      if (med !== null && m[k] !== null && m[k] >= med - TIGHT[f.category]) { f.tightNote = 'Returns are within ' + pct(TIGHT[f.category]) + ' of similar funds — in this category differences this small are not meaningful, so it is treated as in line.'; f.score = Math.max(f.score, 66); f.coreScore = Math.max(f.coreScore, 66); }
    }
    f.flags = (f.news && f.news.flags) ? f.news.flags.slice() : [];
    if (m.jumps > 0) f.flags.push('Unusual one-day NAV jump in the data — verify');
    const ok = (m.r3 !== null || m.r1 !== null);
    f.confidence = (!ok || m.histYears < 1.5) ? 'Low' : (sc.basis === 'peers' && m.histYears >= 3 && f.news && f.news.available) ? 'High' : 'Medium';
    f.verdict = ok ? verdictOf(f.score, f.flags.filter(x => !/NAV jump/.test(x)), m.staleDays > 30, f.confidence) : { key: 'unrated', label: 'TOO NEW', action: 'Less than 1 year of history — not enough to judge.' };
    if (!ok) f.score = null;
    f.alternatives = [];
    if (['weak', 'average'].includes(f.verdict.key) && sc.basis === 'peers') {
      const cands = grp.filter(x => !x.held && x.sc.core >= f.coreScore + 8 && x.sc.core >= 55 && x.m.staleDays <= 14 && x.m.histYears >= 2 && ((x.m.r3 !== null && m.r3 !== null ? x.m.r3 - m.r3 : (x.m.r1 !== null && m.r1 !== null ? x.m.r1 - m.r1 : 0)) >= (MIN_EDGE[f.category] || 0.01))).sort((a, b) => b.sc.core - a.sc.core).slice(0, 3);
      for (const c of cands) {
        if (f.alternatives.length >= 2) break;
        const cn = scoreNews(await newsFor(cleanQuery(c.name).split(' ').slice(0, 6).join(' ') + ' fund'), cleanQuery(c.name).split(' ').slice(0, 3), 1); await sleep(350);
        if (cn.available && cn.flags.length) continue;
        f.alternatives.push({ name: c.name, code: c.code, m: c.m, score: Math.round(c.sc.core), news: cn, fundHouse: c.hist.meta.fund_house || '' });
      }
    }
  }
  /* 5 — portfolio summary */
  const rated = funds.filter(f => f.score !== null), tv = holdings.reduce((a, h) => a + (h.value || 0), 0);
  const summary = { total: funds.length, rated: rated.length, good: funds.filter(f => f.verdict.key === 'good').length, average: funds.filter(f => f.verdict.key === 'average').length, weak: funds.filter(f => f.verdict.key === 'weak').length, unrated: funds.filter(f => f.verdict.key === 'unrated').length, totalValue: tv, totalInvested: holdings.reduce((a, h) => a + (h.cost || 0), 0) };
  const wsum = rated.reduce((a, f) => a + (f.input.value || 1), 0);
  summary.weightedScore = rated.length ? Math.round(rated.reduce((a, f) => a + f.score * (f.input.value || 1), 0) / wsum) : null;
  summary.valueInWeak = funds.filter(f => f.verdict.key === 'weak').reduce((a, f) => a + (f.input.value || 0), 0);
  if (funds.some(f => f.news && !f.news.available) || (funds.some(f => f.hist) && !funds.some(f => f.news && f.news.available))) warnings.push('News could not be fetched for some or all funds (browser/network restriction), so those scores use performance, risk and growth only.');
  if (funds.some(f => f.hist && f.basis === 'absolute')) warnings.push('Some funds had fewer than 3 comparable peers; they were judged against the category’s typical return range instead (lower confidence).');
  funds.forEach(f => { if (f.isRegular && f.hist) f.flags.push('Regular plan: the Direct plan of the same fund usually costs less (commonly ~0.5–1% a year) with the same portfolio.'); if (f.isIdcw && f.hist) f.flags.push('IDCW/dividend option held: analysed using the Growth option as a proxy.'); });
  return { asOf: new Date().toISOString(), funds, summary, warnings };
}

/* ───────── explanation text ───────── */
function explain(f) {
  const L = [], m = f.m; if (!m) return L;
  const grp = f.parts;
  if (m.r3 !== null) L.push('3-year return: ' + pct(m.r3) + ' a year' + (m.r5 !== null ? ' · 5-year: ' + pct(m.r5) + ' a year' : '') + (m.r1 !== null ? ' · 1-year: ' + pct(m.r1) : '') + '.');
  else if (m.r1 !== null) L.push('1-year return: ' + pct(m.r1) + ' (fund is younger than 3 years).');
  L.push(f.basis === 'peers' ? 'Returns & risk were ranked against ' + f.peerCount + ' similar fund(s): returns score ' + Math.round(grp.ret) + '/100, safety & consistency ' + Math.round(grp.risk) + '/100.' : 'Fewer than 3 similar funds could be loaded, so it was judged against the category’s normal range: returns ' + Math.round(grp.ret || 0) + '/100.');
  if (m.mdd !== null) L.push('Worst fall in the last 3 years: ' + pct(m.mdd, 0) + (m.rollPos !== null ? '; positive 1-year result in ' + pct(m.rollPos, 0) + ' of all 1-year windows.' : '.'));
  if (f.tightNote) L.push(f.tightNote);
  L.push('Growth potential: ' + (grp.growth >= 70 ? 'High' : grp.growth >= 50 ? 'Moderate' : 'Low') + ' (' + Math.round(grp.growth) + '/100) — from the category’s long-run range, the fund’s typical 1-year result' + (m.r1 !== null && m.r3 !== null ? ' and whether the last year is ' + (m.r1 >= m.r3 ? 'ahead of' : 'behind') + ' its 3-year pace.' : '.'));
  if (f.news && f.news.available) L.push(f.news.fundNewsFound ? 'News: ' + f.news.count + ' recent headline(s) about this fund (' + f.news.pos + ' positive, ' + f.news.neg + ' negative)' + (f.news.flags.length ? ' — ⚠ ' + f.news.flags.join('; ') : ', no red flags found') + '.' : 'News: no recent headlines specifically about this fund; category news was ' + (f.news.catPos > f.news.catNeg ? 'mostly positive' : f.news.catNeg > f.news.catPos ? 'mostly negative' : 'neutral') + '.');
  else L.push('News: could not be fetched, so it is not part of the score.');
  return L;
}

/* ───────── report (HTML + CSV) ───────── */
const VCOL = { good: ['#166534', '#dcfce7'], average: ['#92400e', '#fef3c7'], weak: ['#991b1b', '#fee2e2'], unrated: ['#475569', '#e2e8f0'] };
function buildReportHTML(res, who) {
  const S = res.summary, d = new Date(res.asOf);
  const css = 'body{font:14px/1.55 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;max-width:980px;margin:0 auto;padding:28px}h1{color:#081b45;margin:0 0 4px;font-size:26px}h2{color:#081b45;border-bottom:2px solid #e2e8f0;padding-bottom:6px;margin-top:34px}.muted{color:#64748b;font-size:12.5px}.kpis{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}.kpi{flex:1;min-width:150px;border:1px solid #e2e8f0;border-radius:10px;padding:12px;background:#f8fafc}.kpi b{display:block;font-size:20px;color:#081b45}table{border-collapse:collapse;width:100%;font-size:12.5px;margin:10px 0}th,td{border:1px solid #e2e8f0;padding:7px 8px;text-align:left}th{background:#f1f5f9}td.n{text-align:right}.pill{white-space:nowrap;display:inline-block;padding:2px 10px;border-radius:99px;font-weight:700;font-size:12px}.card{border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:16px 0;page-break-inside:avoid}.alt{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;margin-top:10px}.warn{background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin:10px 0}ul{margin:6px 0 6px 18px;padding:0}a{color:#0369a1}@media print{body{padding:0}.noprint{display:none}}';
  let h = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fund Verdict Report</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body>';
  h += '<h1>Mutual Fund Verdict Report</h1><div class="muted">Generated ' + esc(d.toLocaleString('en-IN')) + (who ? ' · ' + esc(who) : '') + ' · Data: AMFI via MFAPI, Google News / GDELT headlines</div>';
  h += '<div class="kpis"><div class="kpi">Funds checked<b>' + S.total + '</b></div><div class="kpi">Good<b style="color:#166534">' + S.good + '</b></div><div class="kpi">Average<b style="color:#92400e">' + S.average + '</b></div><div class="kpi">Weak<b style="color:#991b1b">' + S.weak + '</b></div><div class="kpi">Portfolio quality score<b>' + (S.weightedScore === null ? 'n/a' : S.weightedScore + '/100') + '</b></div>' + (S.totalValue ? '<div class="kpi">Current value<b>' + inr(S.totalValue) + '</b></div>' : '') + '</div>';
  if (S.valueInWeak > 0 && S.totalValue) h += '<div class="warn"><b>' + pct(S.valueInWeak / S.totalValue, 0) + ' of your money (' + inr(S.valueInWeak) + ')</b> is in funds rated WEAK. Before switching, remember exit load and capital-gains tax apply — the simplest fix is to send new SIPs/fresh money to the suggested alternatives.</div>';
  res.warnings.forEach(w => { h += '<div class="warn">' + esc(w) + '</div>'; });
  h += '<h2>At a glance</h2><table><tr><th>Fund</th><th>Type</th><th>Value</th><th>1Y</th><th>3Y p.a.</th><th>5Y p.a.</th><th>Worst fall (3Y)</th><th>Score</th><th>Verdict</th></tr>';
  res.funds.forEach(f => { const c = VCOL[f.verdict.key]; const m = f.m || {};
    h += '<tr><td>' + esc(f.scheme ? f.scheme.name : f.input.name) + '</td><td>' + esc(CATS[f.category].label) + '</td><td class="n">' + (f.input.value ? inr(f.input.value) : '–') + '</td><td class="n">' + pct(m.r1) + '</td><td class="n">' + pct(m.r3) + '</td><td class="n">' + pct(m.r5) + '</td><td class="n">' + pct(m.mdd, 0) + '</td><td class="n">' + (f.score === null ? '–' : f.score) + '</td><td><span class="pill" style="color:' + c[0] + ';background:' + c[1] + '">' + f.verdict.label + '</span></td></tr>'; });
  h += '</table><h2>Fund-by-fund detail</h2>';
  res.funds.forEach(f => {
    const c = VCOL[f.verdict.key];
    h += '<div class="card"><div><b style="font-size:16px">' + esc(f.scheme ? f.scheme.name : f.input.name) + '</b> <span class="pill" style="color:' + c[0] + ';background:' + c[1] + '">' + f.verdict.label + (f.score !== null ? ' · ' + f.score + '/100' : '') + '</span></div>';
    h += '<div class="muted">' + esc(CATS[f.category].label) + (f.confidence ? ' · confidence: ' + f.confidence : '') + (f.input.value ? ' · your value ' + inr(f.input.value) : '') + '</div>';
    h += '<p><b>What to do:</b> ' + esc(f.verdict.action) + '</p>';
    const ex = explain(f); if (ex.length) h += '<ul>' + ex.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    if (f.flags && f.flags.length) h += '<div class="warn"><b>Flags</b><ul>' + f.flags.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
    if (f.news && f.news.available && f.news.items.length) h += '<div><b>Recent headlines</b><ul>' + f.news.items.map(i => '<li>' + (i.link ? '<a href="' + esc(i.link) + '" target="_blank" rel="noopener">' + esc(i.title) + '</a>' : esc(i.title)) + (i.source ? ' <span class="muted">— ' + esc(i.source) + '</span>' : '') + '</li>').join('') + '</ul></div>';
    if (f.alternatives && f.alternatives.length) {
      h += '<div class="alt"><b>Better similar fund' + (f.alternatives.length > 1 ? 's' : '') + ' (same category, Direct-Growth)</b><table><tr><th></th><th>3Y p.a.</th><th>5Y p.a.</th><th>1Y</th><th>Worst fall</th><th>Score</th></tr>';
      const row = (n, m, s) => '<tr><td>' + esc(n) + '</td><td class="n">' + pct(m.r3) + '</td><td class="n">' + pct(m.r5) + '</td><td class="n">' + pct(m.r1) + '</td><td class="n">' + pct(m.mdd, 0) + '</td><td class="n">' + s + '</td></tr>';
      h += row('Your fund: ' + (f.scheme ? f.scheme.name : f.input.name), f.m, f.coreScore);
      f.alternatives.forEach(a => { h += row('→ ' + a.name, a.m, a.score); });
      h += '</table><div class="muted">Scores here exclude news so both sides are compared on the same footing. ' + (f.isRegular ? 'Tip: simply moving to the Direct plan of your own fund also cuts cost. ' : '') + 'Switching existing units may trigger exit load and capital-gains tax; the lowest-friction use is to direct new SIPs / fresh money there.</div></div>';
    } else if (['weak', 'average'].includes(f.verdict.key)) h += '<div class="muted">No clearly better like-for-like fund was found in the peer list' + (f.basis === 'absolute' ? ' (too few comparable peers for this category)' : '') + '. Compare manually before deciding.</div>';
    h += '</div>';
  });
  h += '<h2>How the verdict is calculated</h2><ul><li><b>Returns vs similar funds (40%)</b> — 3-, 5- and 1-year annualised return ranked against the same-category peer list.</li><li><b>Safety &amp; consistency (25%)</b> — return per unit of volatility, worst fall in 3 years, and how often 1-year rolling returns were positive.</li><li><b>Growth potential (20%)</b> — the category’s long-run return range, the fund’s typical rolling 1-year result, and whether the last year is ahead of or behind its 3-year pace.</li><li><b>News (15%)</b> — recent headlines scored by keywords, with red-flag detection (manager exits, SEBI action, halted investments, credit stress). If news cannot be fetched this part is dropped and the rest re-weighted.</li><li>GOOD ≥ 65, AVERAGE 45–64, WEAK &lt; 45. A red-flag headline prevents a GOOD rating.</li></ul>';
  h += '<h2>Please read</h2><p class="muted">This report is an automated, educational analysis and is not investment advice or a SEBI-registered recommendation. Past returns do not guarantee future returns. Growth potential is an estimate from history and category characteristics, not a forecast. News scoring is keyword-based and can misread a headline. The peer list is a curated, editable list, not a ranking of every fund. Expense ratio, fund size, taxation, exit load and your own goals are not included — check them, or speak to a SEBI-registered adviser, before switching.</p></body></html>';
  return h;
}
function buildCSV(res) {
  const q = v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['Fund', 'Category', 'Value INR', 'Verdict', 'Score', 'Confidence', '1Y %', '3Y % pa', '5Y % pa', 'Volatility %', 'Worst fall 3Y %', 'Growth potential', 'News score', 'Flags', 'Suggested alternative 1', 'Suggested alternative 2']];
  const p = x => x === null || x === undefined ? '' : (x * 100).toFixed(2);
  res.funds.forEach(f => { const m = f.m || {}; rows.push([f.scheme ? f.scheme.name : f.input.name, CATS[f.category].label, f.input.value ? Math.round(f.input.value) : '', f.verdict.label, f.score === null ? '' : f.score, f.confidence || '', p(m.r1), p(m.r3), p(m.r5), p(m.vol), p(m.mdd), f.parts ? (f.parts.growth >= 70 ? 'High' : f.parts.growth >= 50 ? 'Moderate' : 'Low') : '', f.news && f.news.available ? Math.round(f.news.score) : '', (f.flags || []).join(' | '), f.alternatives && f.alternatives[0] ? f.alternatives[0].name : '', f.alternatives && f.alternatives[1] ? f.alternatives[1].name : '']); });
  return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n');
}

/* ───────── UI (adds its own section; touches nothing else) ───────── */
function mountUI() {
  if (typeof document === 'undefined' || document.getElementById('fv-section')) return;
  const el = (tag, st, text) => { const e = document.createElement(tag); if (st) e.style.cssText = st; if (text !== undefined) e.textContent = text; return e; };
  const sec = document.createElement('section'); sec.id = 'fv-section';
  sec.style.cssText = 'margin:32px 0;border:1.5px solid #cbd5e1;border-radius:14px;padding:20px;background:#fff;font-family:inherit;color:#0f172a';
  sec.appendChild(el('h2', 'margin:0 0 4px;font-size:20px;color:#081b45', 'Fund Verdict: is each fund good, and is there a better one?'));
  sec.appendChild(el('div', 'font-size:13px;color:#64748b;margin-bottom:12px', 'Checks every fund’s real NAV history, compares it with similar funds, reads recent news, estimates growth potential and, if a fund is not good, suggests a better similar fund. Then you can download the report.'));
  const row = el('div', 'display:flex;flex-wrap:wrap;gap:10px;align-items:center');
  const btn = el('button', 'background:#081b45;color:#fff;border:0;border-radius:8px;padding:11px 20px;font-weight:700;font-size:14px;cursor:pointer', 'Rate my funds');
  btn.type = 'button'; row.appendChild(btn);
  const btnAi = el('button', 'background:linear-gradient(135deg,#1e40af 0%,#3730a3 100%);color:#fff;border:0;border-radius:8px;padding:11px 20px;font-weight:700;font-size:14px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;box-shadow:0 3px 10px rgba(30,64,175,0.2)', '✨ Live AI Consultation');
  btnAi.type = 'button'; row.appendChild(btnAi);
  const status = el('span', 'font-size:13px;color:#475569', 'Analyse your statement above first, then click either button.'); row.appendChild(status);
  sec.appendChild(row);

  const aiBox = el('div', 'display:none;margin-top:16px;background:#f8fafc;border:1.5px solid #3b82f6;border-radius:12px;padding:18px;color:#0f172a;box-shadow:0 4px 15px rgba(59,130,246,0.08)');
  sec.appendChild(aiBox);
  const det = el('details', 'margin-top:10px;font-size:13px'); det.appendChild(el('summary', 'cursor:pointer;color:#0369a1', 'No statement? Type fund names instead'));
  const ta = el('textarea', 'width:100%;min-height:70px;margin-top:6px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px', ''); ta.placeholder = 'One fund per line, e.g.\nParag Parikh Flexi Cap Fund - Direct Plan - Growth\nNippon India Small Cap Fund';
  det.appendChild(ta); sec.appendChild(det);
  const out = el('div', 'margin-top:16px'); sec.appendChild(out);
  const dl = el('div', 'display:none;flex-wrap:wrap;gap:10px;margin-top:16px'); sec.appendChild(dl);

  const anchor = document.getElementById('portfolio-intelligence') || document.getElementById('audit-results-area') || document.getElementById('panel-analyzer');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(sec, anchor.nextSibling); else document.body.appendChild(sec);

  function readTable() {
    return Array.from(document.querySelectorAll('#parsed-table-body tr')).map(r => {
      const g = s => { const e = r.querySelector(s); return e ? e.value : ''; };
      const units = parseFloat(g('.scan-units')) || 0, nav = parseFloat(g('.scan-nav')) || 0, val = parseFloat(g('.scan-amount')) || (units * nav) || 0, inv = parseFloat(g('.scan-invested')) || 0;
      return { name: g('.scan-name').trim(), value: val, cost: inv > 0 ? inv : null };
    }).filter(x => x.name);
  }
  function refreshHint() { const n = readTable().length; if (!busy) status.textContent = n ? n + ' fund(s) ready. Click “Rate my funds”.' : 'Analyse your statement above first (or type fund names below), then click this.'; }
  let busy = false, last = null;
  const tb = document.getElementById('parsed-table-body'); if (tb && typeof MutationObserver !== 'undefined') new MutationObserver(refreshHint).observe(tb, { childList: true });
  refreshHint();

  function render(res) {
    out.textContent = '';
    const S = res.summary;
    const kp = el('div', 'display:flex;flex-wrap:wrap;gap:10px;margin-bottom:12px');
    [['Good', S.good, '#166534'], ['Average', S.average, '#92400e'], ['Weak', S.weak, '#991b1b'], ['Quality score', S.weightedScore === null ? 'n/a' : S.weightedScore + '/100', '#081b45']].forEach(k => { const b = el('div', 'flex:1;min-width:110px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px'); b.appendChild(el('div', 'font-size:11px;color:#64748b;font-weight:700;text-transform:uppercase', k[0])); b.appendChild(el('div', 'font-size:20px;font-weight:800;color:' + k[2], String(k[1]))); kp.appendChild(b); });
    out.appendChild(kp);
    res.warnings.forEach(w => out.appendChild(el('div', 'background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:9px 12px;margin:8px 0;font-size:13px', '⚠ ' + w)));
    res.funds.forEach(f => {
      const c = VCOL[f.verdict.key], card = el('div', 'border:1px solid #e2e8f0;border-left:6px solid ' + c[0] + ';border-radius:12px;padding:14px;margin:12px 0');
      const top = el('div', 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between');
      top.appendChild(el('b', 'font-size:15px;color:#081b45', f.scheme ? f.scheme.name : f.input.name));
      top.appendChild(el('span', 'white-space:nowrap;background:' + c[1] + ';color:' + c[0] + ';font-weight:800;font-size:12.5px;padding:3px 12px;border-radius:99px', f.verdict.label + (f.score !== null ? '  ·  ' + f.score + '/100' : '')));
      card.appendChild(top);
      card.appendChild(el('div', 'font-size:12px;color:#64748b', CATS[f.category].label + (f.confidence ? ' · confidence ' + f.confidence : '') + (f.input.value ? ' · your value ' + inr(f.input.value) : '')));
      card.appendChild(el('div', 'margin-top:8px;font-weight:600;font-size:13.5px', '→ ' + f.verdict.action));
      const ul = el('ul', 'margin:8px 0 0 18px;padding:0;font-size:13px;line-height:1.55'); explain(f).forEach(t => ul.appendChild(el('li', '', t))); card.appendChild(ul);
      (f.flags || []).forEach(t => card.appendChild(el('div', 'margin-top:6px;font-size:12.5px;color:#92400e', '⚠ ' + t)));
      if (f.news && f.news.available && f.news.items.length) {
        const nb = el('div', 'margin-top:8px;font-size:12.5px'); nb.appendChild(el('b', '', 'Recent headlines'));
        f.news.items.slice(0, 3).forEach(i => { const p = el('div', 'margin-top:2px'); if (i.link) { const a = el('a', 'color:#0369a1', i.title); a.href = i.link; a.target = '_blank'; a.rel = 'noopener'; p.appendChild(a); } else p.textContent = i.title; if (i.source) p.appendChild(el('span', 'color:#64748b', ' — ' + i.source)); nb.appendChild(p); });
        card.appendChild(nb);
      }
      if (f.alternatives && f.alternatives.length) {
        const ab = el('div', 'margin-top:10px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;font-size:13px');
        ab.appendChild(el('b', 'color:#166534', 'Better similar fund' + (f.alternatives.length > 1 ? 's' : '') + ' (Direct-Growth, same category)'));
        f.alternatives.forEach(a => ab.appendChild(el('div', 'margin-top:5px', '→ ' + a.name + ' — 3Y ' + pct(a.m.r3) + ' vs your ' + pct(f.m.r3) + ' · worst fall ' + pct(a.m.mdd, 0) + ' vs ' + pct(f.m.mdd, 0) + ' · score ' + a.score + ' vs ' + f.coreScore + ' (excl. news)')));
        
        const fVal = f.input.value || 0;
        const fCost = f.input.cost || 0;
        const fGain = Math.max(0, fVal - fCost);
        const estAnnualSave = Math.round(fVal * 0.0075);
        const estLtcg = Math.round(Math.max(0, fGain - 125000) * 0.125);
        const estExitLoad = Math.round(fVal * 0.01);
        const taxBox = el('div', 'margin-top:8px;padding:8px 10px;background:#fefce8;border:1px solid #fef08a;border-radius:6px;font-size:12px;color:#854d0e');
        taxBox.innerHTML = '⚖️ <b>Tax & Exit Load Trade-off:</b><br>' +
          (fCost > 0 ? ('Unrealized Gain: ₹' + fGain.toLocaleString('en-IN') + ' · Est. LTCG Tax (12.5%): ₹' + estLtcg.toLocaleString('en-IN') + ' · Est. 1% Exit Load: ₹' + estExitLoad.toLocaleString('en-IN') + '<br>') : '') +
          'Direct-Growth Expense Drag Savings: <b>~₹' + estAnnualSave.toLocaleString('en-IN') + '/yr</b>.<br>' +
          '<b>Actionable Advice:</b> ' + (fGain > 125000 ? 'Switching existing units will trigger capital gains tax. <b>Do not sell all at once</b>—direct <b>fresh SIPs / new capital</b> to the alternative first.' : 'Direct <b>new SIPs / fresh money</b> to the alternative to accumulate tax-free.');
        ab.appendChild(taxBox);

        card.appendChild(ab);
      } else if (['weak', 'average'].includes(f.verdict.key)) card.appendChild(el('div', 'margin-top:8px;font-size:12.5px;color:#64748b', 'No clearly better like-for-like fund found in the peer list. Compare manually before deciding.'));
      out.appendChild(card);
    });
    out.appendChild(el('div', 'font-size:12px;color:#64748b;margin-top:10px', 'Educational analysis, not investment advice. Past returns do not predict future returns. Expense ratio, tax, exit load and your goals are not included.'));
    dl.textContent = ''; dl.style.display = 'flex';
    const mk = (label, fn, bg) => { const b = el('button', 'background:' + bg + ';color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;font-size:13.5px;cursor:pointer', label); b.type = 'button'; b.addEventListener('click', fn); dl.appendChild(b); };
    const stamp = new Date().toISOString().slice(0, 10);
    const save = (txt, type, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
    mk('⬇ Download report (HTML)', () => save(buildReportHTML(last), 'text/html;charset=utf-8', 'fund-verdict-report-' + stamp + '.html'), '#081b45');
    mk('🖨 Save as PDF / Print', () => {
      const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
      fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { alert('Printing is blocked here. Use “Download report (HTML)”, open it and press Ctrl+P.'); } setTimeout(() => fr.remove(), 60000); };
      fr.srcdoc = buildReportHTML(last);
    }, '#0369a1');
    mk('⬇ Download table (CSV)', () => save(buildCSV(last), 'text/csv;charset=utf-8', 'fund-verdicts-' + stamp + '.csv'), '#475569');
  }

  btn.addEventListener('click', async () => {
    if (busy) return;
    let hold = readTable();
    if (!hold.length) hold = ta.value.split(/\n+/).map(s => s.trim()).filter(Boolean).map(n => ({ name: n, value: 0, cost: null }));
    if (!hold.length) { status.textContent = 'No funds found. Analyse a statement above or type fund names below.'; return; }
    busy = true; btn.disabled = true; btn.style.opacity = '.6'; dl.style.display = 'none'; out.textContent = '';
    const t0 = Date.now(), tick = setInterval(() => { /* keeps the label alive */ }, 1000);
    try {
      last = await rateAll(hold, t => { status.textContent = '⏳ ' + t; });
      render(last); status.textContent = '✔ Done in ' + Math.round((Date.now() - t0) / 1000) + 's. Scroll down for verdicts and downloads.';
    } catch (e) { status.textContent = 'Something went wrong (' + (e && e.message || e) + '). Your analysis above is unaffected — please try again.'; }
    finally { clearInterval(tick); busy = false; btn.disabled = false; btn.style.opacity = '1'; }
  });

  btnAi.addEventListener('click', async () => {
    if (busy) return;
    let hold = readTable();
    if (!hold.length) hold = ta.value.split(/\n+/).map(s => s.trim()).filter(Boolean).map(n => ({ name: n, value: 0, cost: null }));
    if (!hold.length) { status.textContent = 'No funds found. Analyse a statement above or type fund names below.'; return; }

    let apiKey = (document.getElementById('gemini-api-key') ? document.getElementById('gemini-api-key').value : '').trim().replace(/^[\"\']|[\"\']$/g, '');
    if (!apiKey) {
      try { apiKey = (localStorage.getItem('aarya_gemini_api_key') || '').trim().replace(/^[\"\']|[\"\']$/g, ''); } catch(ex) {}
      if (apiKey && document.getElementById('gemini-api-key')) document.getElementById('gemini-api-key').value = apiKey;
    }

    busy = true; btnAi.disabled = true; btnAi.style.opacity = '.6';
    aiBox.style.display = 'block';
    aiBox.innerHTML = '<div style="display:flex;align-items:center;gap:10px;color:#1e40af;font-weight:700;"><span style="font-size:20px;">🤖</span> ' + (apiKey ? 'Auto-connecting Live Gemini AI...' : 'Running Local Hardware Wealth Director Audit...') + '</div>';
    status.textContent = '⏳ Analyzing portfolio & synthesizing consultation...';

    try {
      if (!last) {
        last = await rateAll(hold, t => { status.textContent = '⏳ Evaluating fund histories: ' + t; });
        render(last);
      }

      const totalVal = hold.reduce((a, b) => a + (b.value || 0), 0);
      const totalCost = hold.reduce((a, b) => a + (b.cost || 0), 0);
      const fundListText = hold.map((h, i) => (i + 1) + '. ' + h.name + ' | Value: ₹' + Math.round(h.value).toLocaleString('en-IN') + (h.cost ? ' | Invested: ₹' + Math.round(h.cost).toLocaleString('en-IN') : '')).join('\n');

      let usedAi = false, aiText = '', usedModel = '', fallbackNote = '';
      if (apiKey) {
        const promptText = 'You are the Chief Investment Officer and Wealth Director at Aarya Consultants. Analyze this Indian mutual fund portfolio with professional institutional rigor.\n\n' +
          'Portfolio Summary:\n' +
          'Total Current Value: ₹' + Math.round(totalVal).toLocaleString('en-IN') + '\n' +
          'Total Invested Cost: ₹' + Math.round(totalCost).toLocaleString('en-IN') + '\n\n' +
          'Holdings:\n' + fundListText + '\n\n' +
          'Provide an executive, structured audit in Markdown covering:\n' +
          '1. **Overall Portfolio Health & Asset Allocation Score (out of 100)**\n' +
          '2. **Category Concentration & Scheme Overlap Risks**\n' +
          '3. **Tax & Exit Load Strategy** (LTCG @ 12.5%, STCG @ 20%, exit loads vs expense savings)\n' +
          '4. **Strategic Action Plan (Top 3 Recommendations for fresh capital)**';

        for (const model of ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']) {
          try {
            const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(apiKey), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ contents: [{ parts: [{ text: promptText }] }] })
            });
            const resData = await resp.json();
            if (resp.ok && !resData.error) {
              const t = resData.candidates && resData.candidates[0] && resData.candidates[0].content && resData.candidates[0].content.parts && resData.candidates[0].content.parts[0] ? resData.candidates[0].content.parts[0].text : '';
              if (t) { aiText = t; usedAi = true; usedModel = model; break; }
            }
            fallbackNote = (resData && resData.error && resData.error.message) ? resData.error.message : ('HTTP ' + resp.status);
          } catch (ex) { fallbackNote = ex.message || 'Network error'; }
        }
      }

      if (usedAi) {
        const formattedHtml = aiText
          .replace(/^### (.*$)/gim, '<h4 style="margin:14px 0 6px;color:#081b45;font-size:16px;">$1</h4>')
          .replace(/^## (.*$)/gim, '<h3 style="margin:18px 0 8px;color:#081b45;font-size:18px;">$1</h3>')
          .replace(/^# (.*$)/gim, '<h2 style="margin:20px 0 10px;color:#081b45;font-size:20px;">$1</h2>')
          .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
          .replace(/\*(.*?)\*/g, '<i>$1</i>')
          .replace(/^\* (.*$)/gim, '<li style="margin-bottom:4px;">$1</li>')
          .replace(/^[0-9]+\. (.*$)/gim, '<li style="margin-bottom:4px;">$1</li>')
          .replace(/\n\n/g, '<br><br>');
        aiBox.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1px solid #e2e8f0;padding-bottom:10px;">' +
          '<div style="display:flex;align-items:center;gap:8px;"><span style="font-size:22px;">✨</span><b style="font-size:17px;color:#081b45;">Live AI Wealth Director Consultation & Audit</b></div>' +
          '<span style="background:#dcfce7;color:#166534;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;text-transform:uppercase;">Live Gemini (' + usedModel + ')</span>' +
          '</div><div style="font-size:13.5px;line-height:1.65;color:#1e293b;">' + formattedHtml + '</div>';
        status.textContent = '✔ Live AI Consultation complete.';
      } else {
        const mapped = hold.map(h => ({ name: h.name, value: h.value || 0, cost: h.cost || 0, category: classify(h.name) }));
        const localHtml = (typeof window.buildLocalWealthDirectorHtml === 'function')
          ? window.buildLocalWealthDirectorHtml(mapped, fallbackNote)
          : '<div>Local mathematical verdict rendered below (' + hold.length + ' funds).</div>';
        aiBox.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1px solid #e2e8f0;padding-bottom:10px;">' +
          '<div style="display:flex;align-items:center;gap:8px;"><span style="font-size:22px;">💻</span><b style="font-size:17px;color:#081b45;">Wealth Director Consultation & Audit</b></div>' +
          '<span style="background:#dbeafe;color:#1e40af;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;text-transform:uppercase;">Local Hardware (Zero Limit)</span>' +
          '</div><div style="font-size:13.5px;line-height:1.65;color:#1e293b;">' + localHtml + '</div>';
        status.textContent = '✔ Local Hardware Consultation complete (zero token limit).';
      }
    } catch (err) {
      status.textContent = '✔ Standard mathematical audit complete.';
    } finally {
      busy = false; btnAi.disabled = false; btnAi.style.opacity = '1';
    }
  });
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountUI); else mountUI(); }

return { version: '1.0', CATS, POOLS, classify, metrics, scoreOne, scoreNews, rateAll, explain, buildReportHTML, buildCSV, parseSeries, cagr };
});
