/**
 * AARYA CONSULTANTS - PORTFOLIO SUITE v3.7.0 (single file, 100% complete)
 * Contains, in dependency order:
 *   1. PortfolioAnalysis  v3.7.0  local analysis engine (CAS validation, FIFO ledger, XIRR, risk, overlap)
 *   2. PortfolioLive      v1.1.0  OPTIONAL live NAV/history fetch (AMFI 6/8-col + mfapi.in), runs on device
 *   3. PortfolioSignals   v1.1.0  technical & momentum engine (SMA/EMA, RSI, MACD, Bollinger, date-aware ROC)
 *   4. PortfolioDayTrade  v1.1.0  day/swing OHLCV & risk engine (ATR, VWAP, Pivots, 2026 India charges, sizing)
 *   5. PortfolioAdvisor   v1.3.0  rule-based verdicts, allocation plan, RIA/MFD mode & technical integration
 *   6. PortfolioGuardian  v1.1.0  3-agent QA, version-diff preservation & non-destructive auto-fixer
 *   7. PortfolioPresenter v1.1.0  plain-English website view, FIFO tax-lot/exit-load card & SEBI/AMFI footer
 *
 * Browser : <script src="portfolio-suite.js"></script>
 *           window.PortfolioAnalysis / PortfolioLive / PortfolioSignals /
 *           PortfolioDayTrade / PortfolioAdvisor / PortfolioGuardian / PortfolioPresenter
 * Node 18+: const { PortfolioAnalysis, PortfolioLive, PortfolioSignals,
 *                   PortfolioDayTrade, PortfolioAdvisor, PortfolioGuardian,
 *                   PortfolioPresenter } = require("./portfolio-suite.js");
 *
 * Quick start:
 *   const report  = PortfolioAnalysis.analyze(holdings, { valuationDate: "2026-10-12" });
 *   const signals = PortfolioSignals.analyzePortfolio(holdings);
 *   const advice  = PortfolioAdvisor.advise(report, { riskProfile: "moderate", horizonYears: 7, newMoney: 50000, signals, firmMode: "RIA" });
 *   const webView = PortfolioPresenter.toWebView(report, advice, signals, { firmMode: "RIA" });
 *
 * Not personalised financial advice. Deterministic rule-based output on the data you supply.
 */

"use strict";

// ############ PART 1: PortfolioAnalysis ############
const PortfolioAnalysis = (() => {
  const VERSION = "3.7.0";
  const DAY_MS = 86400000;
  const YEAR_DAYS = 365; // Excel / Google Sheets XIRR convention

  const CATEGORY_LABELS = Object.freeze({
    large: "Large Cap & Index",
    largemid: "Large & Mid Cap",
    flexi: "Flexi, Multi Cap & Focused",
    value: "Value, Contra & Dividend Yield",
    mid: "Mid Cap",
    small: "Small Cap",
    sectoral: "Sectoral & Thematic",
    elss: "ELSS",
    hybrid: "Hybrid & Balanced",
    debt: "Debt & Liquid",
    international: "International",
    gold: "Gold",
    other: "Other",
    unknown: "Unclassified - verify"
  });

  const ASSET_CLASS = Object.freeze({
    large: "Equity", largemid: "Equity", flexi: "Equity", value: "Equity",
    mid: "Equity", small: "Equity", sectoral: "Equity", elss: "Equity",
    international: "International Equity",
    hybrid: "Hybrid", debt: "Debt", gold: "Gold",
    other: "Other", unknown: "Unclassified"
  });

  const DEFAULT_THRESHOLDS = Object.freeze({
    valueTolerancePct: 3,          // units x NAV vs reported value
    costMismatchPct: 1,            // supplied cost vs FIFO cost
    staleNavDays: 7,
    maxSingleSchemePct: 25,
    tinyPositionPct: 2,
    maxSchemeCount: 12,
    folioFragmentationCount: 3,
    overlapWarnPct: 50,
    drawdownWarnPct: -35,
    benchmarkLagPct: -2,           // annualised, trailing 3Y or longer
    maxSingleCategoryPct: 50,
    smallPlusSectoralPct: 35,
    expenseRatioMaxPct: { Equity: 2.0, "International Equity": 2.25, Hybrid: 1.75, Debt: 1.0, Gold: 1.0, Other: 1.75, Unclassified: 2.0 }
  });

  // ===================================================
  // BASIC UTILITIES
  // ===================================================

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isNil = v => v === null || v === undefined || v === "";

  /** number | null (blank) | NaN (present but unparsable) */
  function parseNumber(v) {
    if (isNil(v)) return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
    let s = String(v).trim();
    if (!s || s === "-" || /^(na|n\/a|nil|null|none)$/i.test(s)) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/₹|rs\.?|inr/gi, "").replace(/[%,\s]/g, "");
    if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? (neg ? -n : n) : NaN;
  }

  const num = v => { const n = parseNumber(v); return Number.isFinite(n) ? n : 0; };

  const round = (v, d = 2) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return null;
    const f = 10 ** d;
    const r = Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f;
    return r === 0 ? 0 : r;
  };

  const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);

  /** Kahan compensated sum (avoids floating drift across many holdings). */
  function ksum(arr, f = x => x) {
    let s = 0, c = 0;
    for (const item of arr) {
      const y = f(item) - c;
      const t = s + y;
      c = (t - s) - y;
      s = t;
    }
    return s;
  }

  const mean = a => (a.length ? ksum(a) / a.length : null);

  function sampleStd(a) {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(ksum(a, x => (x - m) ** 2) / (a.length - 1));
  }

  function covariance(a, b) {
    const n = Math.min(a.length, b.length);
    if (n < 2) return null;
    const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
    let s = 0;
    for (let i = 0; i < n; i++) s += (a[i] - ma) * (b[i] - mb);
    return s / (n - 1);
  }

  function median(a) {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ===================================================
  // DATE HANDLING (Indian dd/mm/yyyy safe, timezone safe)
  // ===================================================

  const MONTH3 = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  function utcStrict(y, m, d) {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return NaN;
    const t = Date.UTC(y, m, d);
    const dt = new Date(t);
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d ? t : NaN;
  }

  /** Returns UTC-midnight milliseconds, or NaN. dd/mm/yyyy is read the Indian way. */
  function dateMs(d) {
    if (d instanceof Date) {
      return Number.isFinite(d.getTime())
        ? Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
        : NaN;
    }
    if (typeof d === "number") {
      if (!Number.isFinite(d)) return NaN;
      if (d > 1e11) return Math.floor(d / DAY_MS) * DAY_MS;
      if (d > 1e9) return Math.floor((d * 1000) / DAY_MS) * DAY_MS;
      return NaN;
    }
    if (typeof d !== "string") return NaN;
    const s = d.trim();
    if (!s) return NaN;
    let m;

    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/))) {
      return utcStrict(+m[1], +m[2] - 1, +m[3]);
    }
    if ((m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/))) {
      let y = +m[3];
      if (m[3].length === 2) y += 2000;
      return utcStrict(y, +m[2] - 1, +m[1]);
    }
    if ((m = s.match(/^(\d{1,2})[\s\-/]([A-Za-z]{3,9})[\s\-/,]*(\d{2}|\d{4})$/))) {
      const mo = MONTH3[m[2].slice(0, 3).toLowerCase()];
      let y = +m[3];
      if (m[3].length === 2) y += 2000;
      return mo === undefined ? NaN : utcStrict(y, mo, +m[1]);
    }
    if ((m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/))) {
      const mo = MONTH3[m[1].slice(0, 3).toLowerCase()];
      return mo === undefined ? NaN : utcStrict(+m[3], mo, +m[2]);
    }
    const t = Date.parse(s);
    return Number.isFinite(t) ? Math.floor(t / DAY_MS) * DAY_MS : NaN;
  }

  const toISO = ms => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null);
  const daysBetween = (a, b) => Math.round((b - a) / DAY_MS);

  // ===================================================
  // CATEGORY, AMC, ISIN, PLAN HELPERS
  // ===================================================

  const CATEGORY_RULES = [
    ["elss", /\belss\b|tax\s*saver|tax\s*saving|long\s*term\s*equity/],
    ["gold", /\bgold\b/],
    ["international", /nasdaq|s&p\s*500|\bus\b|u\.s\.|global|international|overseas|\bworld\b|emerging\s*markets|\bchina\b|\bjapan\b|\beurope\b|\bfang/],
    ["debt", /liquid|overnight|money\s*market|ultra\s*short|low\s*duration|short\s*(term|duration)|medium\s*(term|duration)|long\s*(term|duration)|gilt|\bbond\b|\bdebt\b|credit\s*risk|floater|floating\s*rate|banking\s*(&|and)\s*psu|corporate\s*bond|treasury|income\s*fund|g-?sec|target\s*maturity|\bsdl\b|constant\s*maturity|fixed\s*maturity|\bfmp\b/],
    ["hybrid", /hybrid|balanced|arbitrage|equity\s*savings|dynamic\s*asset|asset\s*allocation|multi[\s-]*asset|life\s*cycle|retirement|children/],
    ["small", /small\s*-?\s*cap|smallcap/],
    ["largemid", /large\s*(&|and)\s*mid|large\s*-?\s*mid/],
    ["mid", /mid\s*-?\s*cap|midcap/],
    ["large", /large\s*-?\s*cap|largecap|blue\s*-?\s*chip|nifty\s*50\b|sensex|next\s*50|nifty\s*100/],
    ["flexi", /flexi\s*-?\s*cap|flexicap|multi\s*-?\s*cap|multicap|focused/],
    ["value", /\bvalue\b|\bcontra\b|dividend\s*yield/],
    ["sectoral", /bank|pharma|health|technology|\btech\b|digital|infra|consumption|fmcg|\bpsu\b|energy|power|\bauto\b|manufacturing|financial\s*services|realty|real\s*estate|\bmnc\b|\besg\b|thematic|sector|defence|commodit|transport|logistic|innovation|business\s*cycle/],
    ["large", /\bindex\b|\betf\b/]
  ];

  function stripFormerName(text) {
    return String(text || "").replace(/\(\s*(?:formerly(?:\s+known\s+as)?|erstwhile)\b[^)]*\)/gi, " ");
  }

  function inferCategory(text) {
    const t = stripFormerName(text).toLowerCase();
    if (!t) return "unknown";
    for (const [key, re] of CATEGORY_RULES) if (re.test(t)) return key;
    return "unknown";
  }

  const ISIN_AMC_MAP = Object.freeze({
    INF209: "Aditya Birla Sun Life Mutual Fund",
    INF846: "Axis Mutual Fund",
    INF194: "Bandhan Mutual Fund",
    INF955: "Baroda BNP Paribas Mutual Fund",
    INF760: "Canara Robeco Mutual Fund",
    INF740: "DSP Mutual Fund",
    INF754: "Edelweiss Mutual Fund",
    INF843: "Edelweiss Mutual Fund",
    INF090: "Franklin Templeton Mutual Fund",
    INF179: "HDFC Mutual Fund",
    INF917: "HSBC Mutual Fund",
    INF109: "ICICI Prudential Mutual Fund",
    INF205: "Invesco Mutual Fund",
    INF174: "Kotak Mahindra Mutual Fund",
    INF767: "LIC Mutual Fund",
    INF582: "Mahindra Manulife Mutual Fund",
    INF769: "Mirae Asset Mutual Fund",
    INF247: "Motilal Oswal Mutual Fund",
    INF204: "Nippon India Mutual Fund",
    INF879: "PPFAS Mutual Fund",
    INF663: "PGIM India Mutual Fund",
    INF966: "quant Mutual Fund",
    INF200: "SBI Mutual Fund",
    INF677: "Sundaram Mutual Fund",
    INF903: "Sundaram Mutual Fund",
    INF277: "Tata Mutual Fund",
    INF789: "UTI Mutual Fund",
    INF0J8: "WhiteOak Capital Mutual Fund",
    INF0R8: "Zerodha Mutual Fund",
    INF0QA: "Bajaj Finserv Mutual Fund",
    INF0K1: "Navi Mutual Fund"
  });

  function inferAmc(isin, name) {
    const prefix = String(isin || "").trim().toUpperCase().slice(0, 6);
    if (prefix && hasOwn(ISIN_AMC_MAP, prefix)) return { amc: ISIN_AMC_MAP[prefix], source: "INFERRED_FROM_ISIN" };
    const clean = stripFormerName(name).replace(/^[A-Z0-9]+\s*-\s*/i, "").trim();
    const m = clean.match(/^(Aditya Birla Sun Life|Axis|Bandhan|Baroda BNP Paribas|Canara Robeco|DSP|Edelweiss|Franklin(?:\s+Templeton)?|HDFC|HSBC|ICICI Prudential|Invesco|Kotak|LIC|Mahindra Manulife|Mirae Asset|Motilal Oswal|Nippon India|Parag Parikh|PPFAS|PGIM India|Quant|SBI|Sundaram|Tata|UTI|WhiteOak|Zerodha|Bajaj Finserv|Navi)\b/i);
    if (m) return { amc: `${m[1]} Mutual Fund`, source: "INFERRED_FROM_NAME" };
    return { amc: "", source: "NONE" };
  }

  function resolveCategory(h, inferEnabled) {
    const raw = String(h.category || "").trim().toLowerCase();
    if (raw && hasOwn(CATEGORY_LABELS, raw)) return { category: raw, source: "SUPPLIED" };
    if (raw && inferEnabled) {
      const c = inferCategory(raw);
      if (c !== "unknown") return { category: c, source: "MAPPED_FROM_CATEGORY_TEXT" };
    }
    if (inferEnabled) {
      const c = inferCategory(h.name);
      if (c !== "unknown") return { category: c, source: "INFERRED_FROM_NAME" };
    }
    return { category: "unknown", source: "NONE" };
  }

  /** ISO 6166 check digit (Luhn on letter-expanded digits). */
  function isinChecksumValid(isin) {
    if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false;
    let digits = "";
    for (const ch of isin) digits += /[0-9]/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    let sum = 0, dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let d = Number(digits[i]);
      if (dbl) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  function detectPlan(h) {
    const p = String((h.metadata && h.metadata.plan) || "").toLowerCase();
    const text = `${p} ${stripFormerName(h.name)}`.toLowerCase();
    if (/\bdirect\b|[-(\s]dir[-)\s]/i.test(text)) return "DIRECT";
    if (/\bregular\b|[-(\s]reg[-)\s]/i.test(text)) return "REGULAR";
    if (/^INF[A-Z0-9]{9}$/.test(h.isin || "") && !/\betf\b/i.test(text) && /\b(growth|idcw|dividend|payout|reinvest)\b/i.test(text)) {
      return "REGULAR_IMPLIED";
    }
    return "UNKNOWN";
  }

  const pick = (o, keys) => {
    for (const k of keys) if (!isNil(o[k])) return o[k];
    return null;
  };

  // ===================================================
  // SERIES UTILITIES
  // ===================================================

  function normalizeSeries(series) {
    if (!Array.isArray(series)) return [];
    const out = [];
    for (const x of series) {
      if (!x) continue;
      const t = dateMs(x.date);
      const v = num(!isNil(x.value) ? x.value : (!isNil(x.nav) ? x.nav : x.price));
      if (Number.isFinite(t) && v > 0) out.push({ date: toISO(t), t, value: v });
    }
    out.sort((a, b) => a.t - b.t);
    const uniq = [];
    for (const p of out) {
      if (uniq.length && uniq[uniq.length - 1].t === p.t) uniq[uniq.length - 1] = p;
      else uniq.push(p);
    }
    return uniq;
  }

  function returnsFromSeries(series) {
    const s = Array.isArray(series) && series.length && series[0].t !== undefined ? series : normalizeSeries(series);
    const out = [];
    for (let i = 1; i < s.length; i++) {
      out.push({ date: s[i].date, startDate: s[i - 1].date, value: s[i].value / s[i - 1].value - 1 });
    }
    return out;
  }

  function inferPeriodsPerYear(s) {
    if (s.length < 3) return 12;
    const gaps = [];
    for (let i = 1; i < s.length; i++) gaps.push((s[i].t - s[i - 1].t) / DAY_MS);
    const g = median(gaps);
    if (g <= 4) return 252;
    if (g <= 9) return 52;
    if (g <= 40) return 12;
    if (g <= 100) return 4;
    return 1;
  }

  function maxDrawdown(series) {
    const s = normalizeSeries(series);
    if (s.length < 2) return null;
    let peak = s[0].value, peakDate = s[0].date, worst = 0, worstPeakDate = s[0].date, troughDate = s[0].date;
    for (const p of s) {
      if (p.value > peak) { peak = p.value; peakDate = p.date; }
      const dd = p.value / peak - 1;
      if (dd < worst) { worst = dd; troughDate = p.date; worstPeakDate = peakDate; }
    }
    return { maxDrawdownPct: round(worst * 100), peakDate: worstPeakDate, troughDate, observations: s.length };
  }

  function cagrFromSeries(series) {
    const s = normalizeSeries(series);
    if (s.length < 2) return null;
    const years = (s[s.length - 1].t - s[0].t) / DAY_MS / YEAR_DAYS;
    if (years < 1) return null;
    return Math.pow(s[s.length - 1].value / s[0].value, 1 / years) - 1;
  }

  function riskStatistics(series, options = {}) {
    const s = normalizeSeries(series);
    const rets = returnsFromSeries(s).map(x => x.value);
    const empty = {
      observations: rets.length, periodsPerYear: null, volatilityPct: null, sharpe: null,
      sortino: null, calmar: null, cagrPct: null, averagePeriodReturnPct: null,
      maxDrawdown: maxDrawdown(s), lowSample: true,
      note: "At least three dated valuation points are required."
    };
    if (rets.length < 2) return empty;

    const ppy = num(options.periodsPerYear) || inferPeriodsPerYear(s);
    const rf = num(options.riskFreeRate);
    const rfP = Math.pow(1 + rf, 1 / ppy) - 1;
    const excess = rets.map(r => r - rfP);
    const sd = sampleStd(rets);
    const annVol = sd * Math.sqrt(ppy);
    const annExcess = mean(excess) * ppy;
    const downDev = Math.sqrt(ksum(excess, x => Math.min(0, x) ** 2) / excess.length);
    const cagr = cagrFromSeries(s);
    const mdd = maxDrawdown(s);

    return {
      observations: rets.length,
      periodsPerYear: ppy,
      volatilityPct: round(annVol * 100),
      sharpe: annVol > 0 ? round(annExcess / annVol) : null,
      sortino: downDev > 0 ? round(annExcess / (downDev * Math.sqrt(ppy))) : null,
      calmar: cagr != null && mdd && mdd.maxDrawdownPct < 0 ? round((cagr * 100) / Math.abs(mdd.maxDrawdownPct)) : null,
      cagrPct: cagr == null ? null : round(cagr * 100),
      averagePeriodReturnPct: round(mean(rets) * 100),
      maxDrawdown: mdd,
      lowSample: rets.length < 12,
      note: "Annualised using " + ppy + " periods/year (" + (options.periodsPerYear ? "supplied" : "inferred from data spacing") + "). Use NAV or time-weighted series; a value series that includes contributions overstates returns and volatility."
    };
  }

  function rollingReturns(series, windowDays = 365, opts = {}) {
    const s = normalizeSeries(series);
    const tol = opts.toleranceDays ?? 10;
    const out = [];
    let j = 0;
    for (let i = 0; i < s.length; i++) {
      const target = s[i].t - windowDays * DAY_MS;
      while (j + 1 < s.length && s[j + 1].t <= target) j++;
      if (s[j].t <= target && target - s[j].t <= tol * DAY_MS && j < i) {
        let r = s[i].value / s[j].value - 1;
        if (windowDays > YEAR_DAYS) r = Math.pow(1 + r, YEAR_DAYS / windowDays) - 1;
        out.push({ startDate: s[j].date, endDate: s[i].date, returnPct: round(r * 100) });
      }
    }
    const vals = out.map(x => x.returnPct);
    return {
      windowDays,
      annualised: windowDays > YEAR_DAYS,
      count: out.length,
      summary: out.length ? {
        minPct: round(Math.min(...vals)),
        maxPct: round(Math.max(...vals)),
        medianPct: round(median(vals)),
        averagePct: round(mean(vals)),
        pctOfWindowsNegative: round((vals.filter(v => v < 0).length / vals.length) * 100)
      } : null,
      series: opts.includeSeries ? out : undefined,
      note: out.length ? undefined : "Not enough history (or gaps too wide) for this window."
    };
  }

  function trailingReturns(series) {
    const s = normalizeSeries(series);
    const res = {};
    const periods = [["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["3Y", 1095], ["5Y", 1826]];
    if (s.length < 2) return Object.fromEntries(periods.map(([k]) => [k, null]));
    const end = s[s.length - 1];
    for (const [label, days] of periods) {
      const target = end.t - days * DAY_MS;
      let start = null;
      for (let i = s.length - 1; i >= 0; i--) {
        if (s[i].t <= target) { start = s[i]; break; }
      }
      if (!start || target - start.t > 10 * DAY_MS) { res[label] = null; continue; }
      const r = end.value / start.value - 1;
      res[label] = days > YEAR_DAYS ? round((Math.pow(1 + r, YEAR_DAYS / days) - 1) * 100) : round(r * 100);
    }
    res.note = "1Y and shorter are absolute returns; 3Y and 5Y are annualised (CAGR). null = insufficient history.";
    return res;
  }

  function benchmarkComparison(fundSeries, benchmarkSeries, options = {}) {
    const f = normalizeSeries(fundSeries);
    const b = normalizeSeries(benchmarkSeries);
    if (f.length < 2 || b.length < 2) {
      return { available: false, reason: "Matching dated fund and benchmark series are required." };
    }
    const bMap = new Map(b.map(x => [x.date, x.value]));
    const matched = f.filter(x => bMap.has(x.date));
    if (matched.length < 3) return { available: false, reason: "Fewer than 3 matching dates." };

    const fv = matched.map(x => x.value);
    const bv = matched.map(x => bMap.get(x.date));
    const fr = [], br = [];
    for (let i = 1; i < fv.length; i++) { fr.push(fv[i] / fv[i - 1] - 1); br.push(bv[i] / bv[i - 1] - 1); }

    const fReturn = fv[fv.length - 1] / fv[0] - 1;
    const bReturn = bv[bv.length - 1] / bv[0] - 1;
    const years = (matched[matched.length - 1].t - matched[0].t) / DAY_MS / YEAR_DAYS;
    const fCagr = years >= 1 ? Math.pow(1 + fReturn, 1 / years) - 1 : null;
    const bCagr = years >= 1 ? Math.pow(1 + bReturn, 1 / years) - 1 : null;

    const ppy = num(options.periodsPerYear) || inferPeriodsPerYear(matched);
    const rfP = Math.pow(1 + num(options.riskFreeRate), 1 / ppy) - 1;
    const varB = covariance(br, br);
    const covFB = covariance(fr, br);
    const sdF = sampleStd(fr), sdB = sampleStd(br);
    const beta = varB > 0 ? covFB / varB : null;
    const corr = sdF > 0 && sdB > 0 ? covFB / (sdF * sdB) : null;
    const alphaAnn = beta == null ? null : ((mean(fr) - rfP) - beta * (mean(br) - rfP)) * ppy;
    const active = fr.map((x, i) => x - br[i]);
    const te = sampleStd(active);

    return {
      available: true,
      matchedObservations: matched.length,
      fromDate: matched[0].date,
      toDate: matched[matched.length - 1].date,
      fundPeriodReturnPct: round(fReturn * 100),
      benchmarkPeriodReturnPct: round(bReturn * 100),
      excessReturnPct: round((fReturn - bReturn) * 100),
      fundCagrPct: fCagr == null ? null : round(fCagr * 100),
      benchmarkCagrPct: bCagr == null ? null : round(bCagr * 100),
      excessCagrPct: fCagr == null ? null : round((fCagr - bCagr) * 100),
      beta: beta == null ? null : round(beta, 3),
      correlation: corr == null ? null : round(corr, 3),
      alphaAnnualisedPct: alphaAnn == null ? null : round(alphaAnn * 100),
      trackingErrorPct: te == null ? null : round(te * Math.sqrt(ppy) * 100),
      informationRatio: te > 0 ? round((mean(active) * ppy) / (te * Math.sqrt(ppy))) : null,
      lowSample: fr.length < 12,
      note: "Matched-date comparison. Use a total-return benchmark (TRI) and a NAV series for a fair result."
    };
  }

  // ===================================================
  // XIRR (Excel-compatible, 365-day basis)
  // ===================================================

  function xirrDetailed(cashflows) {
    if (!Array.isArray(cashflows)) return { rate: null, reason: "No cashflows." };
    const flows = cashflows
      .map(x => ({ amount: num(x.amount), time: dateMs(x.date) }))
      .filter(x => Number.isFinite(x.time) && x.amount !== 0)
      .sort((a, b) => a.time - b.time);

    if (flows.length < 2) return { rate: null, reason: "At least two dated cashflows are required." };
    if (!flows.some(x => x.amount < 0) || !flows.some(x => x.amount > 0)) {
      return { rate: null, reason: "Need at least one outflow (investment) and one inflow (redemption/current value)." };
    }
    const t0 = flows[0].time;
    const spanDays = (flows[flows.length - 1].time - t0) / DAY_MS;
    if (spanDays <= 0) return { rate: null, reason: "All cashflows fall on the same date." };

    const yrs = flows.map(x => (x.time - t0) / DAY_MS / YEAR_DAYS);
    const f = r => { let s = 0; for (let i = 0; i < flows.length; i++) s += flows[i].amount * Math.pow(1 + r, -yrs[i]); return s; };
    const d = r => { let s = 0; for (let i = 0; i < flows.length; i++) s += -yrs[i] * flows[i].amount * Math.pow(1 + r, -yrs[i] - 1); return s; };

    let lo = -0.999999, hi = 1;
    let flo = f(lo), fhi = f(hi);
    let guard = 0;
    while (flo * fhi > 0 && hi < 1e7 && guard++ < 40) { hi *= 2; fhi = f(hi); }
    if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) {
      return { rate: null, reason: "No solution found for the supplied cashflows." };
    }
    for (let i = 0; i < 400; i++) {
      const mid = (lo + hi) / 2;
      const fm = f(mid);
      if (!Number.isFinite(fm)) break;
      if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
      if (hi - lo < 1e-14) break;
    }
    let r = (lo + hi) / 2;
    for (let i = 0; i < 5; i++) { // Newton polish
      const dv = d(r);
      if (!Number.isFinite(dv) || dv === 0) break;
      const nr = r - f(r) / dv;
      if (!Number.isFinite(nr) || nr <= -0.999999 || nr < lo - 1e-9 || nr > hi + 1e-9) break;
      r = nr;
    }
    return { rate: r, periodDays: Math.round(spanDays), flowCount: flows.length, annualisedFromUnderOneYear: spanDays < YEAR_DAYS };
  }

  const calculateXirr = cashflows => xirrDetailed(cashflows).rate;

  // ===================================================
  // TRANSACTION LEDGER (FIFO cost basis, realised gain, cashflows)
  // ===================================================

  const TX = {
    REINVEST: /reinvest/i,
    BONUS: /bonus|split/i,
    OUT: /redeem|redemption|withdraw|\bsale\b|\bsell\b|switch[\s_-]*out|stp[\s_-]*out|\bswp\b|transfer[\s_-]*out|maturity/i,
    DIV: /dividend|idcw|payout/i,
    CHARGE: /stamp|\bstt\b|\btax\b|\btds\b|charge|\bfee\b|\bload\b/i,
    IN: /purchase|\bsip\b|\bbuy\b|invest|switch[\s_-]*in|stp[\s_-]*in|systematic|\bnfo\b|allot|lump|transfer[\s_-]*in|subscription|additional/i
  };

  function classifyTx(type, units) {
    const t = String(type || "").trim();
    if (!t) return units < 0 ? "OUT" : units > 0 ? "IN" : "UNKNOWN";
    if (TX.REINVEST.test(t)) return "REINVEST";
    if (TX.BONUS.test(t)) return "BONUS";
    if (TX.OUT.test(t)) return "OUT";
    if (TX.DIV.test(t)) return "DIVIDEND";
    if (TX.CHARGE.test(t)) return "CHARGE";
    if (TX.IN.test(t)) return "IN";
    return "UNKNOWN";
  }

  function buildLedger(transactions, holding) {
    const result = {
      status: "NONE", transactionCount: 0, remainingUnits: null, remainingCost: null,
      realisedProceeds: 0, realisedCost: 0, realisedGain: 0, cashflows: [], lots: [],
      ignoredChargeLines: 0, errors: []
    };
    if (!Array.isArray(transactions) || !transactions.length) return result;

    result.transactionCount = transactions.length;
    const parsed = [];

    transactions.forEach((raw, i) => {
      const r = raw || {};
      const t = dateMs(r.date);
      let units = parseNumber(r.units);
      let amount = parseNumber(r.amount);
      const nav = parseNumber(r.nav);
      const kind = classifyTx(r.type, Number.isFinite(units) ? units : 0);

      if (kind === "CHARGE") { result.ignoredChargeLines++; return; }
      if (kind === "UNKNOWN") { result.errors.push(`Transaction ${i + 1}: unrecognised type "${r.type}".`); return; }
      if (!Number.isFinite(t)) { result.errors.push(`Transaction ${i + 1}: invalid date "${r.date}".`); return; }
      if (Number.isNaN(units) || Number.isNaN(amount) || Number.isNaN(nav)) {
        result.errors.push(`Transaction ${i + 1}: unreadable number.`); return;
      }
      units = units == null ? null : Math.abs(units);
      amount = amount == null ? null : Math.abs(amount);

      if (units == null && amount != null && nav > 0) units = amount / nav;
      if (amount == null && units != null && nav > 0) amount = units * nav;

      if (kind === "DIVIDEND") {
        if (amount == null) { result.errors.push(`Transaction ${i + 1}: dividend amount missing.`); return; }
        parsed.push({ i, t, kind, units: 0, amount, order: 1 });
        return;
      }
      if (kind === "BONUS") {
        if (!(units > 0)) { result.errors.push(`Transaction ${i + 1}: bonus units missing.`); return; }
        parsed.push({ i, t, kind, units, amount: 0, order: 0 });
        return;
      }
      if (!(units > 0)) { result.errors.push(`Transaction ${i + 1}: units missing.`); return; }
      if (amount == null) { result.errors.push(`Transaction ${i + 1}: amount missing.`); return; }
      parsed.push({ i, t, kind, units, amount, order: kind === "OUT" ? 2 : 0 });
    });

    parsed.sort((a, b) => a.t - b.t || a.order - b.order || a.i - b.i);

    const EPS = 1e-6;
    const lots = [];

    for (const p of parsed) {
      if (p.kind === "IN" || p.kind === "REINVEST") {
        lots.push({ t: p.t, units: p.units, cost: p.amount });
        if (p.kind === "IN") result.cashflows.push({ date: toISO(p.t), amount: -p.amount });
      } else if (p.kind === "BONUS") {
        lots.push({ t: p.t, units: p.units, cost: 0 });
      } else if (p.kind === "DIVIDEND") {
        result.cashflows.push({ date: toISO(p.t), amount: p.amount });
      } else if (p.kind === "OUT") {
        let remaining = p.units, consumedCost = 0;
        while (remaining > EPS && lots.length) {
          const lot = lots[0];
          const take = Math.min(lot.units, remaining);
          const costPart = lot.cost * (take / lot.units);
          lot.cost -= costPart; lot.units -= take; remaining -= take; consumedCost += costPart;
          if (lot.units <= EPS) lots.shift();
        }
        if (remaining > EPS) {
          result.errors.push(`Redemption on ${toISO(p.t)} exceeds available units by ${round(remaining, 3)} (earlier history missing).`);
        }
        const fraction = (p.units - Math.max(0, remaining)) / p.units;
        result.realisedProceeds += p.amount * fraction;
        result.realisedCost += consumedCost;
        result.cashflows.push({ date: toISO(p.t), amount: p.amount });
      }
    }

    result.remainingUnits = ksum(lots, l => l.units);
    result.remainingCost = ksum(lots, l => l.cost);
    result.realisedGain = result.realisedProceeds - result.realisedCost;
    result.lots = lots.map(l => ({ date: toISO(l.t), t: l.t, units: l.units, cost: l.cost }));

    if (result.errors.length) { result.status = "INCOMPLETE"; return result; }

    let ref = holding && holding.units > 0 ? holding.units : null;
    let tol = ref == null ? null : Math.max(0.01, ref * 0.0001);
    if (ref == null && holding && holding.nav > 0 && holding.value > 0) {
      ref = holding.value / holding.nav;
      tol = Math.max(0.01, ref * 0.005);
    }
    if (holding && holding.closedCheck) {
      result.status = Math.abs(result.remainingUnits) <= 0.01 ? "RECONCILED" : "UNITS_MISMATCH";
    } else if (ref == null) {
      result.status = "UNVERIFIED";
    } else {
      result.status = Math.abs(result.remainingUnits - ref) <= tol ? "RECONCILED" : "UNITS_MISMATCH";
    }
    return result;
  }

  // ===================================================
  // OPTION RESOLUTION & NORMALIZATION
  // ===================================================

  function resolveOptions(options) {
    const o = options && typeof options === "object" ? options : {};
    const firmMode = String(o.firmMode || "RIA").toUpperCase() === "MFD" ? "MFD" : "RIA";
    return {
      ...o,
      firmMode,
      costPreference: o.costPreference === "supplied" ? "supplied" : "transactions",
      duplicatePolicy: o.duplicatePolicy === "flag" ? "flag" : "removeExact",
      inferCategory: o.inferCategory !== false,
      includeClosedInXirr: o.includeClosedInXirr === true,
      thresholds: {
        ...DEFAULT_THRESHOLDS,
        ...(o.thresholds || {}),
        expenseRatioMaxPct: { ...DEFAULT_THRESHOLDS.expenseRatioMaxPct, ...((o.thresholds && o.thresholds.expenseRatioMaxPct) || {}) }
      }
    };
  }

  function normalizeHolding(raw, i, opts) {
    const h = raw && typeof raw === "object" ? raw : {};
    const parseErrors = [];
    const readNum = (label, keys) => {
      const v = parseNumber(pick(h, keys));
      if (Number.isNaN(v)) { parseErrors.push(`${label} is not a readable number.`); return null; }
      return v;
    };

    const name = String(pick(h, ["name", "schemeName", "scheme"]) || "").trim();

    // Auto-split collided KFintech folio+ISIN strings
    let folio = String(h.folio || "").trim().toUpperCase().replace(/\s+/g, "");
    let isin = String(h.isin || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!isin && folio) {
      const m = folio.match(/(IN[A-Z0-9]{10})$/);
      if (m) { isin = m[1]; folio = folio.slice(0, -12).replace(/[-/]+$/, ""); }
    } else if (isin && !/^IN[A-Z0-9]{10}$/.test(isin)) {
      const m = isin.match(/(IN[A-Z0-9]{10})$/);
      if (m) { if (!folio) folio = isin.slice(0, -12).replace(/[-/]+$/, ""); isin = m[1]; }
    }

    const rawAmc = String(h.amc || "").trim();
    const amcInfo = rawAmc ? { amc: rawAmc, source: "SUPPLIED" } : inferAmc(isin, name);
    const cat = resolveCategory({ category: h.category, name }, opts.inferCategory);

    return {
      id: String(h.id || `holding-${i + 1}`),
      index: i,
      name,
      folio,
      isin,
      amc: amcInfo.amc,
      amcSource: amcInfo.source,
      category: cat.category,
      categorySource: cat.source,
      invested: readNum("Invested amount", ["invested", "investedAmount", "costValue", "cost"]),
      value: readNum("Current value", ["value", "currentValue", "marketValue"]),
      valueSource: h.valueSource || "REPORTED",
      units: readNum("Units", ["units", "closingUnitBalance", "balanceUnits"]),
      nav: readNum("NAV", ["nav", "currentNav"]),
      navDate: h.navDate || null,
      transactions: Array.isArray(h.transactions) ? h.transactions : [],
      navHistory: Array.isArray(h.navHistory) ? h.navHistory : [],
      benchmarkSeries: Array.isArray(h.benchmarkSeries) ? h.benchmarkSeries : [],
      underlying: Array.isArray(h.underlying) ? h.underlying : [],
      metadata: h.metadata && typeof h.metadata === "object" ? h.metadata : {},
      parseErrors
    };
  }

  // ===================================================
  // AGENT 1: DATA INTEGRITY
  // ===================================================

  function dataIntegrityAgent(rawHoldings, options = {}) {
    const opts = resolveOptions(options);
    const T = opts.thresholds;
    const issues = [], warnings = [], accepted = [], rejected = [], closedPositions = [], removedDuplicates = [], skippedSummaryRows = [];

    if (!Array.isArray(rawHoldings)) {
      return {
        accepted, rejected: [{ index: -1, errors: ["Holdings input must be an array."] }],
        closedPositions, removedDuplicates, skippedSummaryRows, issues: ["Invalid input type."], warnings, duplicateGroups: [],
        totals: { currentValue: 0, knownInvested: 0 }
      };
    }

    let local = [];
    const warn = (h, code, message, extra) => local.push({ id: h.id, name: h.name, code, message, ...(extra || {}) });
    const seen = new Map();
    const groups = new Map();

    rawHoldings.forEach((raw, index) => {
      local = [];
      const h = normalizeHolding(raw, index, opts);

      // Guard against scraped CAS Total / Grand Total / Summary footer rows
      if (/^(?:grand\s+|sub\s*-?\s*)?(?:total|summary)\b/i.test(h.name) && !h.isin && !(h.units > 0)) {
        skippedSummaryRows.push({ index, name: h.name, costValue: h.invested, marketValue: h.value });
        return;
      }

      const errors = [...h.parseErrors];
      if (!h.name) errors.push("Missing scheme name.");

      h.valueSource = h.valueSource || "REPORTED";
      if ((h.value === null) && h.units > 0 && h.nav > 0) {
        h.value = h.units * h.nav;
        h.valueSource = "DERIVED_UNITS_X_NAV";
        warn(h, "VALUE_DERIVED", "Current value not supplied; derived as units x NAV.");
      }

      if ((h.value === null || h.value === 0) && (h.units === null || h.units === 0) && h.transactions.length) {
        const led = buildLedger(h.transactions, { ...h, closedCheck: true });
        if (led.status === "RECONCILED") {
          closedPositions.push({
            id: h.id, name: h.name, folio: h.folio, isin: h.isin,
            realisedProceeds: round(led.realisedProceeds), realisedCost: round(led.realisedCost),
            realisedGain: round(led.realisedGain), ledger: led
          });
          return;
        }
        errors.push("Zero value and ledger does not close to zero units; cannot treat as redeemed position.");
      }

      if (!(h.value > 0)) errors.push("Current market value must be greater than zero.");
      if (h.invested !== null && h.invested < 0) errors.push("Invested amount cannot be negative.");
      if (h.units !== null && h.units < 0) errors.push("Units cannot be negative.");
      if (h.nav !== null && h.nav < 0) errors.push("NAV cannot be negative.");

      if (h.isin) {
        if (!/^IN[A-Z0-9]{10}$/.test(h.isin)) {
          warn(h, "ISIN_FORMAT", "ISIN is not a 12-character Indian ISIN (IN + 10 characters); verify against the CAS.");
        } else if (!isinChecksumValid(h.isin)) {
          warn(h, "ISIN_CHECKSUM", "ISIN fails its check digit - probable typo or OCR error.");
        }
      } else warn(h, "ISIN_MISSING", "ISIN missing; scheme identity matching is limited.");
      if (!h.folio) warn(h, "FOLIO_MISSING", "Folio missing; duplicate-folio checks are limited.");
      if (!h.amc) warn(h, "AMC_MISSING", "AMC not supplied.");
      if (h.categorySource === "INFERRED_FROM_NAME" || h.categorySource === "MAPPED_FROM_CATEGORY_TEXT") {
        warn(h, "CATEGORY_INFERRED", `Category inferred from text as "${CATEGORY_LABELS[h.category]}"; confirm it.`);
      }
      if (h.category === "unknown") warn(h, "CATEGORY_UNKNOWN", "Category is unclassified; allocation is incomplete.");

      if (h.units > 0 && h.nav > 0 && h.value > 0 && h.valueSource === "REPORTED") {
        const implied = h.units * h.nav;
        const diff = (Math.abs(implied - h.value) / h.value) * 100;
        if (diff > T.valueTolerancePct) {
          warn(h, "VALUE_MISMATCH", "Units x NAV differs from current value. Check NAV date, units or OCR.", {
            impliedValue: round(implied), reportedValue: round(h.value), differencePct: round(diff)
          });
        }
      }

      h.ledger = buildLedger(h.transactions, h);
      if (h.ledger.status === "INCOMPLETE") {
        warn(h, "LEDGER_INCOMPLETE", "Transaction history has problems; it is NOT used for cost or XIRR.", { errors: h.ledger.errors });
      } else if (h.ledger.status === "UNITS_MISMATCH") {
        warn(h, "LEDGER_UNITS_MISMATCH", "Units from transactions do not match holding units; history looks incomplete, so it is NOT used for cost or XIRR.", {
          ledgerUnits: round(h.ledger.remainingUnits, 3), holdingUnits: h.units
        });
      } else if (h.ledger.status === "UNVERIFIED") {
        warn(h, "LEDGER_UNVERIFIED", "Cannot verify transactions against units; supply units to use the ledger.");
      }

      const suppliedCost = h.invested > 0 ? h.invested : null;
      const ledgerCost = h.ledger.status === "RECONCILED" ? h.ledger.remainingCost : null;
      h.cost = null; h.costSource = "UNAVAILABLE";

      if (ledgerCost != null && ledgerCost > 0 && (opts.costPreference === "transactions" || suppliedCost == null)) {
        h.cost = ledgerCost; h.costSource = "TRANSACTIONS_FIFO";
        if (suppliedCost != null) {
          const d = (Math.abs(suppliedCost - ledgerCost) / ledgerCost) * 100;
          if (d > T.costMismatchPct) {
            warn(h, "COST_MISMATCH", "Supplied invested amount differs from FIFO cost rebuilt from transactions; FIFO cost used.", {
              supplied: round(suppliedCost), fifo: round(ledgerCost), differencePct: round(d)
            });
          }
        }
      } else if (suppliedCost != null) {
        h.cost = suppliedCost; h.costSource = "SUPPLIED";
      } else if (ledgerCost != null && ledgerCost > 0) {
        h.cost = ledgerCost; h.costSource = "TRANSACTIONS_FIFO";
      } else {
        warn(h, "COST_MISSING", "Invested cost unavailable; gain/loss and returns are not calculated for this holding (never estimated).");
      }

      if (errors.length) { rejected.push({ index, id: h.id, name: h.name, errors }); return; }

      if (h.folio && h.isin) {
        const gk = `${h.folio}|${h.isin}`;
        if (!groups.has(gk)) groups.set(gk, []);
        groups.get(gk).push(index);
        const exact = `${gk}|${round(h.units ?? -1, 3)}|${round(h.value, 2)}`;
        if (seen.has(exact) && opts.duplicatePolicy === "removeExact") {
          removedDuplicates.push({ index, duplicateOfIndex: seen.get(exact), key: gk, reason: "Identical folio, ISIN, units and value." });
          return;
        }
        if (!seen.has(exact)) seen.set(exact, index);
      }

      warnings.push(...local);
      accepted.push(h);
    });

    const duplicateGroups = [];
    for (const [key, indices] of groups.entries()) {
      if (indices.length > 1) {
        duplicateGroups.push({ key, indices });
        issues.push(`Folio + ISIN ${key} appears ${indices.length} times. Exact copies were ${opts.duplicatePolicy === "removeExact" ? "removed and listed under removedDuplicates" : "kept (flag mode)"}; entries with different units/value were kept for your review.`);
      }
    }
    if (removedDuplicates.length) issues.push(`${removedDuplicates.length} exact duplicate row(s) removed to avoid double counting.`);
    if (skippedSummaryRows.length) issues.push(`${skippedSummaryRows.length} CAS Total/Summary footer row(s) skipped to prevent double counting.`);

    const withCost = accepted.filter(h => h.cost != null);
    return {
      accepted, rejected, closedPositions, removedDuplicates, skippedSummaryRows, issues, warnings, duplicateGroups,
      totals: {
        currentValue: round(ksum(accepted, h => h.value)),
        knownInvested: round(ksum(withCost, h => h.cost))
      }
    };
  }

  // ===================================================
  // AGENT 2: QUANTITATIVE
  // ===================================================

  function holdingAgeInfo(h, valuationMs) {
    const lots = (h.ledger && h.ledger.status === "RECONCILED") ? h.ledger.lots : [];
    if (!lots.length) return null;
    const totalUnits = ksum(lots, l => l.units);
    if (!(totalUnits > 0)) return null;
    const weighted = ksum(lots, l => l.units * daysBetween(l.t, valuationMs)) / totalUnits;
    const earliest = Math.min(...lots.map(l => l.t));
    return { earliestPurchase: toISO(earliest), weightedAverageDaysHeld: Math.round(weighted), oldestLotDays: daysBetween(earliest, valuationMs) };
  }

  function holdingMetrics(h, valuationMs, opts, totalValue) {
    const termMs = Number.isFinite(dateMs(h.navDate)) ? dateMs(h.navDate) : valuationMs;
    const out = {
      id: h.id, name: h.name, folio: h.folio, isin: h.isin, amc: h.amc, amcSource: h.amcSource,
      category: h.category, categoryLabel: CATEGORY_LABELS[h.category], categorySource: h.categorySource,
      assetClass: ASSET_CLASS[h.category], plan: detectPlan(h),
      units: h.units, nav: h.nav, navDate: toISO(dateMs(h.navDate)),
      currentValue: round(h.value), valueSource: h.valueSource,
      weightPct: round(pct(h.value, totalValue)),
      investedValue: h.cost == null ? null : round(h.cost),
      costSource: h.costSource,
      unrealisedGain: h.cost == null ? null : round(h.value - h.cost),
      absoluteReturnPct: h.cost == null ? null : round((h.value / h.cost - 1) * 100),
      xirrPct: null, xirrNote: null,
      realisedGain: h.ledger.status === "RECONCILED" ? round(h.ledger.realisedGain) : null,
      ledgerStatus: h.ledger.status,
      holdingPeriod: holdingAgeInfo(h, termMs),
      lots: undefined,
      history: null
    };

    if (h.ledger.status === "RECONCILED") {
      const x = xirrDetailed([...h.ledger.cashflows, { date: toISO(termMs), amount: h.value }]);
      if (x.rate != null) {
        out.xirrPct = round(x.rate * 100);
        out.xirrNote = x.annualisedFromUnderOneYear
          ? "Annualised from under 1 year of history; treat as indicative only."
          : "Calculated from dated cashflows plus current value.";
      } else out.xirrNote = x.reason;

      out.lots = h.ledger.lots.map(l => {
        const unitValue = h.units > 0 ? h.value / h.units : (h.nav > 0 ? h.nav : null);
        const cur = unitValue == null ? null : l.units * unitValue;
        const days = daysBetween(l.t, termMs);
        return {
          date: l.date, units: round(l.units, 3), cost: round(l.cost),
          currentValue: cur == null ? null : round(cur),
          gain: cur == null ? null : round(cur - l.cost),
          daysHeld: days,
          exitLoadWindowOpen: h.metadata.exitLoadDays != null ? days < num(h.metadata.exitLoadDays) : null
        };
      });
    } else if (h.transactions.length) {
      out.xirrNote = "Transactions not used (see warnings); XIRR not calculated.";
    } else {
      out.xirrNote = "No transactions supplied; XIRR not calculated.";
    }

    const hist = normalizeSeries(h.navHistory);
    if (hist.length >= 2) {
      out.history = {
        from: hist[0].date, to: hist[hist.length - 1].date, points: hist.length,
        trailingReturnsPct: trailingReturns(hist),
        risk: riskStatistics(hist, { periodsPerYear: opts.periodsPerYear, riskFreeRate: opts.riskFreeRate }),
        rolling1Y: rollingReturns(hist, 365),
        benchmark: h.benchmarkSeries.length
          ? benchmarkComparison(hist, h.benchmarkSeries, { periodsPerYear: opts.periodsPerYear, riskFreeRate: opts.riskFreeRate })
          : { available: false, reason: "No benchmark series supplied for this holding." }
      };
    }
    return out;
  }

  function quantAgent(holdings, options = {}, context = {}) {
    const opts = options.thresholds && options.costPreference ? options : resolveOptions(options);
    const warnings = [];
    const closed = context.closedPositions || [];

    let valuationMs = dateMs(opts.valuationDate);
    let valuationSource = "SUPPLIED";
    if (!Number.isFinite(valuationMs)) {
      const navDates = holdings.map(h => dateMs(h.navDate)).filter(Number.isFinite);
      if (navDates.length) { valuationMs = Math.max(...navDates); valuationSource = "LATEST_NAV_DATE"; }
      else {
        const n = new Date();
        valuationMs = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
        valuationSource = "TODAY_FALLBACK";
        warnings.push({ code: "VALUATION_DATE_ASSUMED", message: "No valuationDate or NAV dates supplied; today's date was assumed. Supply valuationDate for exact XIRR." });
      }
    }

    const totalValue = ksum(holdings, h => h.value);

    holdings.forEach(h => {
      const nd = dateMs(h.navDate);
      if (Number.isFinite(nd) && valuationMs - nd > opts.thresholds.staleNavDays * DAY_MS) {
        warnings.push({ id: h.id, name: h.name, code: "NAV_STALE", message: `NAV dated ${toISO(nd)} is ${daysBetween(nd, valuationMs)} days older than the valuation date.` });
      }
    });

    const perHolding = holdings
      .map(h => holdingMetrics(h, valuationMs, opts, totalValue))
      .sort((a, b) => b.currentValue - a.currentValue);

    const known = holdings.filter(h => h.cost != null);
    const valueKnown = ksum(known, h => h.value);
    const costKnown = ksum(known, h => h.cost);
    const coveragePct = pct(valueKnown, totalValue);
    const gain = costKnown > 0 ? valueKnown - costKnown : null;

    let flows = [], scope, scopeValue;
    const manual = Array.isArray(opts.cashflows) && opts.cashflows.length;
    if (manual) {
      flows = opts.cashflows.map(c => ({ date: c.date, amount: num(c.amount) }));
      flows.push({ date: toISO(valuationMs), amount: totalValue });
      scope = "MANUAL_CASHFLOWS_ALL_HOLDINGS";
      scopeValue = totalValue;
      const dup = opts.cashflows.find(c => dateMs(c.date) === valuationMs && num(c.amount) > 0 && Math.abs(num(c.amount) - totalValue) / totalValue < 0.005);
      if (dup) warnings.push({ code: "XIRR_TERMINAL_DOUBLE_COUNT", message: "A manual cashflow on the valuation date equals the current value. Do not include terminal value in options.cashflows; it is added automatically." });
    } else {
      const eligible = holdings.filter(h => h.ledger.status === "RECONCILED");
      eligible.forEach(h => {
        flows.push(...h.ledger.cashflows);
        const termMs = Number.isFinite(dateMs(h.navDate)) ? dateMs(h.navDate) : valuationMs;
        flows.push({ date: toISO(termMs), amount: h.value });
      });
      if (opts.includeClosedInXirr) closed.forEach(c => flows.push(...c.ledger.cashflows));
      scope = eligible.length === holdings.length ? "ALL_HOLDINGS_FROM_TRANSACTIONS" : (eligible.length ? "PARTIAL_HOLDINGS_FROM_TRANSACTIONS" : "NONE");
      scopeValue = ksum(eligible, h => h.value);
    }
    const x = flows.length ? xirrDetailed(flows) : { rate: null, reason: "No reconciled transaction history or manual cashflows supplied." };
    const xirr = {
      ratePct: x.rate == null ? null : round(x.rate * 100),
      status: x.rate == null ? `Not available: ${x.reason}` : (x.annualisedFromUnderOneYear ? "Calculated, but history is under 1 year so the annualised figure is indicative." : "Calculated from dated cashflows."),
      scope,
      coveragePctOfCurrentValue: round(pct(scopeValue, totalValue)),
      periodDays: x.periodDays ?? null,
      cashflowCount: x.flowCount ?? 0,
      closedPositionsIncluded: !!opts.includeClosedInXirr
    };

    const portfolioSeries = normalizeSeries(opts.portfolioSeries || []);
    const risk = riskStatistics(portfolioSeries, { periodsPerYear: opts.periodsPerYear, riskFreeRate: opts.riskFreeRate });
    const benchmark = benchmarkComparison(portfolioSeries, opts.benchmarkSeries || [], { periodsPerYear: opts.periodsPerYear, riskFreeRate: opts.riskFreeRate });
    const rolling = rollingReturns(portfolioSeries, opts.rollingWindowDays || 365, { includeSeries: !!opts.includeRollingSeries });
    const cagr = cagrFromSeries(portfolioSeries);

    return {
      valuationDate: toISO(valuationMs),
      valuationDateSource: valuationSource,

      currentValue: round(totalValue),
      investedValue: known.length ? round(costKnown) : null,
      investedValueCoveredCurrentValue: round(valueKnown),
      costCoveragePct: round(coveragePct),
      unrealisedGain: gain == null ? null : round(gain),
      absoluteReturnPct: gain == null ? null : round((gain / costKnown) * 100),
      returnBasisNote: coveragePct != null && coveragePct < 99.99
        ? `Invested value, gain and return cover only holdings with a known cost (${round(coveragePct)}% of current value). The rest is excluded, never estimated.`
        : "Invested value, gain and return cover 100% of current value.",

      realisedGainClosedAndPartial: round(ksum(holdings, h => (h.ledger.status === "RECONCILED" ? h.ledger.realisedGain : 0)) + ksum(closed, c => c.realisedGain || 0)),

      xirr,
      xirrPct: xirr.ratePct,
      xirrStatus: xirr.status,

      cagrPct: cagr == null ? null : round(cagr * 100),
      risk, benchmark, rollingReturns: rolling,
      perHolding,
      warnings,

      dataRequirements: {
        xirr: "Dated purchases/SIPs/switches/redemptions per holding (verified against units) or manual portfolio cashflows.",
        risk: "A dated NAV or time-weighted series (not a contribution-inflated value series).",
        benchmark: "Total-return benchmark series on matching dates.",
        rolling: "Sufficient dated periodic values."
      }
    };
  }

  // ===================================================
  // AGENT 3: PORTFOLIO INTELLIGENCE
  // ===================================================

  function allocation(items, total, keyFn, labelFn) {
    const map = new Map();
    items.forEach(h => map.set(keyFn(h), (map.get(keyFn(h)) || 0) + h.value));
    return [...map.entries()]
      .map(([k, v]) => ({ key: k, label: labelFn ? labelFn(k) : k, value: round(v), weightPct: round(pct(v, total)) }))
      .sort((a, b) => b.value - a.value);
  }

  function concentration(list) {
    const w = list.map(x => (x.weightPct || 0) / 100);
    const hhi = ksum(w, x => x * x);
    return {
      largestExposurePct: list.length ? list[0].weightPct : 0,
      topThreeExposurePct: round(ksum(list.slice(0, 3), x => x.weightPct || 0)),
      hhi: round(hhi, 4),
      effectiveBuckets: hhi > 0 ? round(1 / hhi) : null,
      note: "Concentration statistic only; not a regulatory or suitability risk score."
    };
  }

  const normName = s => String(s || "").toUpperCase().replace(/\b(LIMITED|LTD|INC|CORP|CORPORATION|CO)\b\.?/g, "").replace(/[^A-Z0-9]/g, "");

  function consolidateSchemes(holdings, total) {
    const map = new Map();
    holdings.forEach(h => {
      const key = h.isin || normName(stripFormerName(h.name)) || h.id;
      if (!map.has(key)) {
        map.set(key, {
          key, isin: h.isin || "", name: h.name, amc: h.amc,
          category: h.category, categoryLabel: CATEGORY_LABELS[h.category],
          assetClass: ASSET_CLASS[h.category], plan: detectPlan(h),
          value: 0, cost: 0, hasCost: false, folioCount: 0, ids: [], largestId: h.id, largestVal: -1
        });
      }
      const g = map.get(key);
      g.value += h.value;
      if (h.cost != null) { g.cost += h.cost; g.hasCost = true; }
      g.folioCount++;
      g.ids.push(h.id);
      if (h.value > g.largestVal) { g.largestVal = h.value; g.largestId = h.id; }
    });
    return [...map.values()]
      .map(g => ({
        ...g,
        currentValue: round(g.value),
        investedValue: g.hasCost ? round(g.cost) : null,
        weightPct: round(pct(g.value, total))
      }))
      .sort((a, b) => b.value - a.value);
  }

  function underlyingMap(f) {
    const m = new Map();
    f.underlying.forEach(x => {
      const id = String(x.isin || "").trim().toUpperCase() || normName(x.symbol || x.name);
      const w = num(x.weightPct);
      if (id && w > 0) m.set(id, (m.get(id) || 0) + w);
    });
    return m;
  }

  function stockOverlap(holdings, totalValue) {
    const funds = holdings.filter(h => Array.isArray(h.underlying) && h.underlying.length);
    if (funds.length < 2) {
      return { available: false, reason: "Underlying stock/asset holdings for at least two funds are required." };
    }
    const maps = funds.map(f => ({ id: f.id, isin: f.isin, name: f.name, value: f.value, map: underlyingMap(f) }));
    const pairs = [];
    const seenPairs = new Set();
    for (let i = 0; i < maps.length; i++) {
      for (let j = i + 1; j < maps.length; j++) {
        const keyA = maps[i].isin || normName(stripFormerName(maps[i].name));
        const keyB = maps[j].isin || normName(stripFormerName(maps[j].name));
        if (keyA && keyA === keyB) continue; // skip multi-folio self-overlap of the same scheme
        const pairKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const a = maps[i].map, b = maps[j].map;
        const common = [...a.keys()].filter(k => b.has(k));
        pairs.push({
          fundA: maps[i].name, fundB: maps[j].name, idA: maps[i].id, idB: maps[j].id,
          commonSecurities: common.length,
          sharedMinimumWeightPct: round(ksum(common, k => Math.min(a.get(k), b.get(k)))),
          commonIdentifiers: common
        });
      }
    }
    pairs.sort((x, y) => y.sharedMinimumWeightPct - x.sharedMinimumWeightPct);

    const exposure = new Map();
    maps.forEach(f => f.map.forEach((w, id) => exposure.set(id, (exposure.get(id) || 0) + (f.value / totalValue) * w)));
    const lookThrough = [...exposure.entries()]
      .map(([id, w]) => ({ identifier: id, effectivePortfolioWeightPct: round(w) }))
      .sort((a, b) => b.effectivePortfolioWeightPct - a.effectivePortfolioWeightPct)
      .slice(0, 15);

    return {
      available: true,
      fundsWithData: funds.length,
      coveragePctOfPortfolio: round(pct(ksum(funds, f => f.value), totalValue)),
      pairs,
      topLookThroughExposures: lookThrough,
      note: "Based only on supplied holdings and weights. Use the same identifier type (ISIN preferred) across funds so securities match."
    };
  }

  const SEV_RANK = { high: 3, medium: 2, low: 1, info: 0 };

  function reviewFlags(perHolding, holdingsById, alloc, overlap, opts, consolidated) {
    const T = opts.thresholds;
    const holdingFlags = new Map();
    const push = (id, f) => { if (!holdingFlags.has(id)) holdingFlags.set(id, []); holdingFlags.get(id).push(f); };

    // Scheme-level concentration, tiny-position & folio-fragmentation checks on consolidated unique schemes
    const schemePrimaryIds = new Set(consolidated.map(sc => sc.largestId));
    consolidated.forEach(sc => {
      if (sc.weightPct != null && sc.weightPct > T.maxSingleSchemePct) {
        push(sc.largestId, { code: "SINGLE_SCHEME_CONCENTRATION", severity: "medium", message: `${sc.weightPct}% of the portfolio is in this scheme${sc.folioCount > 1 ? ` (across ${sc.folioCount} folios)` : ""}.` });
      }
      if (sc.weightPct != null && sc.weightPct < T.tinyPositionPct) {
        push(sc.largestId, { code: "TINY_POSITION", severity: "low", message: `Only ${sc.weightPct}% of the portfolio; too small to matter, consider whether it earns its place.` });
      }
      if (sc.folioCount >= (T.folioFragmentationCount || 3)) {
        push(sc.largestId, { code: "FOLIO_FRAGMENTATION", severity: "low", message: `Split across ${sc.folioCount} separate folios; consider consolidating folios with the AMC/RTA for simpler tracking.` });
      }
    });

    perHolding.forEach(p => {
      const h = holdingsById.get(p.id);
      const oldest = p.holdingPeriod ? p.holdingPeriod.oldestLotDays : null;
      const eqLike = ["Equity", "International Equity"].includes(p.assetClass);

      if (p.absoluteReturnPct != null && p.absoluteReturnPct < 0 && oldest != null && oldest >= 365) {
        push(p.id, { code: "NEGATIVE_AFTER_1Y", severity: oldest >= 730 ? "high" : "medium", message: `Negative return (${p.absoluteReturnPct}%) after holding for over a year.` });
      } else if (p.xirrPct != null && p.xirrPct < 0 && oldest != null && oldest >= 365) {
        push(p.id, { code: "NEGATIVE_XIRR", severity: "medium", message: `Negative annualised return (XIRR ${p.xirrPct}%).` });
      }

      const bm = p.history && p.history.benchmark;
      if (bm && bm.available && bm.excessCagrPct != null && bm.excessCagrPct <= T.benchmarkLagPct) {
        push(p.id, { code: "LAGS_BENCHMARK", severity: "high", message: `Trails its benchmark by ${Math.abs(bm.excessCagrPct)}% a year (${bm.fromDate} to ${bm.toDate}).` });
      }

      const mdd = p.history && p.history.risk && p.history.risk.maxDrawdown;
      if (mdd && eqLike && mdd.maxDrawdownPct <= T.drawdownWarnPct) {
        push(p.id, { code: "DEEP_DRAWDOWN", severity: "medium", message: `Maximum drawdown of ${mdd.maxDrawdownPct}% in the supplied NAV history.` });
      }

      // Emit REGULAR_PLAN once per unique scheme in RIA mode (suppressed in MFD mode)
      if (opts.firmMode !== "MFD" && schemePrimaryIds.has(p.id) && (p.plan === "REGULAR" || p.plan === "REGULAR_IMPLIED")) {
        push(p.id, {
          code: "REGULAR_PLAN",
          severity: "low",
          message: p.plan === "REGULAR_IMPLIED"
            ? "Scheme name omits 'Direct' (likely a Regular plan with distributor commission); verify against your CAS/factsheet."
            : "Regular plan carries distributor commission; the Direct plan of the same scheme has a lower expense ratio (confirm in the factsheet)."
        });
      }

      const er = parseNumber(h && h.metadata ? h.metadata.expenseRatioPct : null);
      if (Number.isFinite(er)) {
        const cap = T.expenseRatioMaxPct[p.assetClass] ?? 2;
        if (er > cap) push(p.id, { code: "HIGH_EXPENSE_RATIO", severity: "medium", message: `Expense ratio ${er}% is above the ${cap}% review level for ${p.assetClass}.` });
      }

      if (p.lots) {
        const open = p.lots.filter(l => l.exitLoadWindowOpen);
        if (open.length) push(p.id, { code: "EXIT_LOAD_WINDOW", severity: "info", message: `${open.length} lot(s) are still inside the exit-load period.` });
      }
    });

    const overlapFlags = [];
    if (overlap.available) {
      overlap.pairs.filter(x => x.sharedMinimumWeightPct >= T.overlapWarnPct).forEach(x =>
        overlapFlags.push({ code: "HIGH_OVERLAP", severity: "medium", scope: "PORTFOLIO", message: `${x.fundA} and ${x.fundB} share ${x.sharedMinimumWeightPct}% overlapping holdings (${x.commonSecurities} securities); little diversification between them.` }));
    }

    const portfolioFlags = [...overlapFlags];
    const topCat = alloc.byCategory[0];
    if (topCat && topCat.weightPct > T.maxSingleCategoryPct && !["unknown"].includes(topCat.key)) {
      portfolioFlags.push({ code: "CATEGORY_CONCENTRATION", severity: "medium", scope: "PORTFOLIO", message: `${topCat.weightPct}% sits in "${topCat.label}".` });
    }
    const aggressive = ksum(alloc.byCategory.filter(c => c.key === "small" || c.key === "sectoral"), c => c.weightPct || 0);
    if (aggressive > T.smallPlusSectoralPct) {
      portfolioFlags.push({ code: "HIGH_RISK_BUCKETS", severity: "medium", scope: "PORTFOLIO", message: `Small cap + sectoral/thematic funds make up ${round(aggressive)}% of the portfolio, which behaves with high volatility.` });
    }
    if (consolidated.length > T.maxSchemeCount) {
      portfolioFlags.push({ code: "TOO_MANY_SCHEMES", severity: "low", scope: "PORTFOLIO", message: `${consolidated.length} unique schemes; many funds often means overlap, not diversification.` });
    }

    const statusFor = id => {
      const fl = holdingFlags.get(id) || [];
      const top = Math.max(-1, ...fl.map(f => SEV_RANK[f.severity]));
      return top >= 3 ? "REVIEW" : top === 2 ? "WATCH" : "OK";
    };

    const recommendations = [];
    perHolding.forEach(p => (holdingFlags.get(p.id) || []).forEach(f =>
      recommendations.push({ severity: f.severity, scope: p.name, code: f.code, message: f.message })));
    portfolioFlags.forEach(f => recommendations.push({ severity: f.severity, scope: "Portfolio", code: f.code, message: f.message }));
    recommendations.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);

    return { holdingFlags, statusFor, portfolioFlags, recommendations };
  }

  function portfolioIntelligenceAgent(holdings, perHolding = null, options = {}) {
    const opts = options.thresholds && options.costPreference ? options : resolveOptions(options);
    const total = ksum(holdings, h => h.value);

    const byCategory = allocation(holdings, total, h => h.category, k => CATEGORY_LABELS[k]);
    const byAssetClass = allocation(holdings, total, h => ASSET_CLASS[h.category]);
    const byAMC = allocation(holdings, total, h => h.amc || "AMC not supplied");
    const consolidated = consolidateSchemes(holdings, total);

    const schemes = perHolding || holdings.map(h => ({
      id: h.id, name: h.name, weightPct: round(pct(h.value, total)), currentValue: round(h.value),
      category: h.category, assetClass: ASSET_CLASS[h.category], plan: detectPlan(h)
    }));

    const overlap = stockOverlap(holdings, total);
    const holdingsById = new Map(holdings.map(h => [h.id, h]));
    const rev = reviewFlags(schemes, holdingsById, { byCategory }, overlap, opts, consolidated);

    const unclassified = ksum(holdings.filter(h => h.category === "unknown"), h => h.value);
    const diagnostics = [
      `${round(pct(unclassified, total) || 0)}% of portfolio value is unclassified.`,
      `${byAMC.filter(x => x.key === "AMC not supplied").length} exposure bucket(s) have missing AMC metadata.`,
      `${consolidated.length} unique scheme(s) across ${holdings.length} folio row(s).`,
      "AMC diversification does not prove underlying security diversification.",
      "Review flags are rule-based observations on your supplied data; they are not personalised advice. Confirm with a SEBI-registered adviser before buying or selling."
    ];

    return {
      allocation: { byCategory, byAssetClass, byAMC },
      concentration: {
        byCategory: concentration(byCategory),
        byAMC: concentration(byAMC),
        byScheme: concentration(consolidated.map(x => ({ weightPct: x.weightPct || 0 })).sort((a, b) => b.weightPct - a.weightPct))
      },
      consolidatedSchemes: consolidated,
      topHoldings: schemes.slice(0, 10),
      stockOverlap: overlap,
      reviewStatusById: Object.fromEntries(schemes.map(s => [s.id, rev.statusFor(s.id)])),
      holdingFlags: Object.fromEntries([...rev.holdingFlags.entries()]),
      portfolioFlags: rev.portfolioFlags,
      recommendations: rev.recommendations,
      diagnostics
    };
  }

  // ===================================================
  // ORCHESTRATOR
  // ===================================================

  function analyze(rawHoldings, options = {}) {
    const opts = resolveOptions(options);
    const data = dataIntegrityAgent(rawHoldings, opts);
    const holdings = data.accepted;

    const quant = quantAgent(holdings, opts, { closedPositions: data.closedPositions });
    const intelligence = portfolioIntelligenceAgent(holdings, quant.perHolding, opts);

    const holdingsOut = quant.perHolding.map(p => ({
      ...p,
      reviewStatus: intelligence.reviewStatusById[p.id],
      flags: intelligence.holdingFlags[p.id] || []
    }));

    const summary = {
      holdingsCount: holdings.length,
      uniqueSchemesCount: intelligence.consolidatedSchemes.length,
      rejectedCount: data.rejected.length,
      duplicatesRemovedCount: data.removedDuplicates.length,
      skippedSummaryRowsCount: data.skippedSummaryRows.length,
      closedPositionsCount: data.closedPositions.length,
      valuationDate: quant.valuationDate,

      currentValue: quant.currentValue,
      investedValue: quant.investedValue,
      investedCoveragePct: quant.costCoveragePct,
      unrealisedGain: quant.unrealisedGain,
      absoluteReturnPct: quant.absoluteReturnPct,
      xirrPct: quant.xirrPct,
      xirrScope: quant.xirr.scope,
      xirrCoveragePct: quant.xirr.coveragePctOfCurrentValue,
      realisedGain: quant.realisedGainClosedAndPartial,

      // legacy aliases
      totalInvested: quant.investedValue,
      gainLoss: quant.unrealisedGain,

      basisNote: quant.returnBasisNote
    };

    const warnings = [...data.warnings, ...quant.warnings];
    if (quant.risk.observations < 2) {
      warnings.push({ code: "NO_RISK_HISTORY", message: "Insufficient dated valuation history for portfolio risk statistics." });
    }

    return {
      engine: "Aarya Local Mutual Fund Portfolio Analysis",
      version: VERSION,
      generatedAt: new Date().toISOString(),
      processing: "LOCAL_ONLY",
      firmMode: opts.firmMode,

      summary,

      agents: {
        dataIntegrity: {
          status: data.rejected.length ? "REVIEW_REQUIRED" : (data.warnings.length ? "COMPLETED_WITH_WARNINGS" : "COMPLETED"),
          acceptedCount: holdings.length,
          rejected: data.rejected,
          removedDuplicates: data.removedDuplicates,
          skippedSummaryRows: data.skippedSummaryRows,
          duplicateGroups: data.duplicateGroups,
          closedPositions: data.closedPositions.map(c => ({ ...c, ledger: undefined })),
          issues: data.issues,
          warnings: data.warnings
        },
        quantitative: quant,
        portfolioIntelligence: intelligence
      },

      holdings: holdingsOut,
      recommendations: intelligence.recommendations,
      warnings,

      limitations: [
        "Deterministic calculations only; this is not an AI research service and does not fetch live NAVs or factsheets.",
        "Invested value comes from FIFO cost rebuilt from a transaction ledger that reconciles to your units, otherwise from the invested amount you supply. It is never estimated.",
        "Returns and gains cover only holdings with a known cost; coverage is reported.",
        "XIRR needs complete dated cashflows; a partial ledger is excluded and the coverage is reported.",
        "Risk metrics need a dated NAV or time-weighted series; a series that includes your contributions is distorted.",
        "Stock overlap needs underlying portfolio disclosures for each fund.",
        "Tax and exit-load amounts are not calculated; holding periods are shown so you can apply current rules.",
        "Fund alternatives need a current comparable universe and are intentionally not fabricated.",
        "Review flags are rule-based and not a personalised buy/sell recommendation."
      ]
    };
  }

  // ===================================================
  // HOLDING PERIOD REPORT (no tax calculation)
  // ===================================================

  function holdingPeriodReport(lots, asOfDate) {
    const asOf = dateMs(asOfDate);
    if (!Array.isArray(lots) || !Number.isFinite(asOf)) {
      return { available: false, reason: "Provide transaction lots and a valid as-of date." };
    }
    return {
      available: true,
      lots: lots.map(lot => {
        const acquired = dateMs(lot.date);
        const days = Number.isFinite(acquired) ? daysBetween(acquired, asOf) : null;
        return {
          date: Number.isFinite(acquired) ? toISO(acquired) : lot.date,
          units: num(lot.units),
          cost: num(lot.cost),
          daysHeld: days,
          status: days == null || days < 0 ? "CHECK DATE" : "Holding period only; apply current tax rules separately."
        };
      })
    };
  }

  return Object.freeze({
    version: VERSION,
    analyze,
    dataIntegrityAgent,
    quantAgent,
    portfolioIntelligenceAgent,
    calculateXirr,
    xirrDetailed,
    buildLedger,
    riskStatistics,
    maxDrawdown,
    rollingReturns,
    trailingReturns,
    benchmarkComparison,
    stockOverlap,
    holdingPeriodReport,
    parseDate: dateMs,
    parseNumber,
    isinChecksumValid,
    inferCategory,
    inferAmc,
    categoryLabels: CATEGORY_LABELS
  });
})();


// ############ PART 2: PortfolioLive ############
const PortfolioLive = (() => {
  const VERSION = "1.1.0";
  const Core = PortfolioAnalysis;

  const DEFAULTS = {
    amfiUrl: "https://www.amfiindia.com/spages/NAVAll.txt",
    mfapiBase: "https://api.mfapi.in/mf",
    concurrency: 6,
    timeoutMs: 20000,
    retries: 3,
    cacheTtlMs: 60 * 60 * 1000,
    history: true,
    useAmfi: true,
    proxy: ""
  };

  const cache = new Map();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const toISO = ms => new Date(ms).toISOString().slice(0, 10);

  async function request(url, o, kind) {
    const key = `${kind}|${url}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < o.cacheTtlMs) return hit.data;

    const f = o.fetch || (typeof fetch !== "undefined" ? fetch : null);
    if (!f) throw new Error("No fetch available (use a modern browser or Node 18+).");

    let lastErr;
    for (let attempt = 0; attempt <= o.retries; attempt++) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), o.timeoutMs) : null;
      try {
        const res = await f((o.proxy || "") + url, ctrl ? { signal: ctrl.signal } : undefined);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = kind === "json" ? await res.json() : await res.text();
        cache.set(key, { at: Date.now(), data });
        return data;
      } catch (e) {
        lastErr = e;
        if (attempt < o.retries) await sleep(500 * 2 ** attempt);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw new Error(`${url} failed after ${o.retries + 1} attempts: ${lastErr && lastErr.message}`);
  }

  async function pool(items, limit, worker) {
    const out = new Array(items.length);
    let next = 0;
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await worker(items[i], i);
      }
    });
    await Promise.all(runners);
    return out;
  }

  // Supports BOTH legacy 6-col AMFI and Aug-2026 8-col AMFI (Plan + Option before NAV & Date)
  function parseAmfi(text) {
    const byIsin = new Map();
    let rows = 0;
    for (const line of String(text).split(/\r?\n/)) {
      const f = line.split(";").map(s => s.trim());
      if (f.length < 6 || !/^\d+$/.test(f[0])) continue;
      const nav = Number(f[f.length - 2]);
      const ms = Core.parseDate(f[f.length - 1]);
      if (!(nav > 0) || !Number.isFinite(ms)) continue;
      const plan = f.length >= 8 ? f[4] : null;
      const option = f.length >= 8 ? f[5] : null;
      const rec = { code: Number(f[0]), name: f[3], plan, option, nav, date: toISO(ms) };
      for (const isin of [f[1], f[2]]) {
        if (/^IN[A-Z0-9]{10}$/.test(isin)) byIsin.set(isin, rec);
      }
      rows++;
    }
    return { byIsin, rows };
  }

  function parseMfapi(json) {
    if (!json || !Array.isArray(json.data)) return null;
    const nav = [];
    for (const p of json.data) {
      const ms = Core.parseDate(p.date);
      const v = Number(p.nav);
      if (Number.isFinite(ms) && v > 0) nav.push({ date: toISO(ms), nav: v });
    }
    nav.sort((a, b) => (a.date < b.date ? -1 : 1));
    return { meta: json.meta || {}, nav };
  }

  async function schemeHistory(code, o, log) {
    try {
      const json = await request(`${o.mfapiBase}/${code}`, o, "json");
      const parsed = parseMfapi(json);
      if (!parsed || parsed.nav.length < 2) { log.push({ level: "warn", message: `Scheme ${code}: no usable NAV history returned.` }); return null; }
      return parsed;
    } catch (e) {
      log.push({ level: "warn", message: `Scheme ${code}: history fetch failed (${e.message}).` });
      return null;
    }
  }

  async function enrich(rawHoldings, options = {}) {
    const o = { ...DEFAULTS, ...options };
    const log = [];
    const say = m => { if (typeof o.onProgress === "function") o.onProgress(m); };
    if (!Core) throw new Error("PortfolioAnalysis must be loaded first.");
    if (!Array.isArray(rawHoldings)) throw new Error("Holdings must be an array.");

    const holdings = rawHoldings.map(h => ({ ...h, metadata: { ...(h && h.metadata) } }));
    const stats = { amfiRows: 0, navUpdated: 0, historyLoaded: 0, benchmarkLoaded: 0 };

    let amfi = null;
    if (o.useAmfi) {
      say("Downloading AMFI NAV file...");
      try {
        amfi = parseAmfi(await request(o.amfiUrl, o, "text"));
        stats.amfiRows = amfi.rows;
        if (!amfi.rows) { log.push({ level: "warn", message: "AMFI file downloaded but no NAV rows could be read." }); amfi = null; }
        else log.push({ level: "info", message: `AMFI NAV file: ${amfi.rows} schemes read.` });
      } catch (e) {
        log.push({ level: "warn", message: `AMFI NAV file unavailable (${e.message}). Browser CORS may block it: use a proxy, Node, or metadata.schemeCode.` });
      }
    }

    say("Matching schemes and loading NAV history...");
    await pool(holdings, o.concurrency, async h => {
      const label = h.name || h.isin || h.id || "holding";
      const isin = String(h.isin || "").trim().toUpperCase();
      const rec = amfi && isin ? amfi.byIsin.get(isin) : null;
      const code = h.metadata.schemeCode || (o.schemeCodes && o.schemeCodes[isin]) || (rec && rec.code) || null;

      if (rec) {
        h.metadata.schemeCode = rec.code;
        h.metadata.amfiName = rec.name;
        if (rec.plan && !h.metadata.plan) h.metadata.plan = rec.plan;
        h.nav = rec.nav;
        h.navDate = rec.date;
        stats.navUpdated++;
        const units = Core.parseNumber(h.units);
        if (units > 0) {
          const live = units * rec.nav;
          const reported = Core.parseNumber(h.value);
          h.metadata.reportedValue = Number.isFinite(reported) ? reported : null;
          h.value = live;
          h.valueSource = "LIVE_NAV_UNITS";
          if (reported > 0 && Math.abs(live - reported) / reported > 0.3) {
            log.push({ level: "warn", message: `${label}: live value differs from reported by more than 30% (reported ${reported.toFixed(2)}, live ${live.toFixed(2)}). Check units / statement date.` });
          }
        } else {
          log.push({ level: "warn", message: `${label}: units unknown, so NAV was updated but value was NOT recalculated.` });
        }
      } else if (isin && amfi) {
        log.push({ level: "warn", message: `${label}: ISIN ${isin} not found in the AMFI file (merged, closed or typo); supplied values kept.` });
      } else if (!isin && !code) {
        log.push({ level: "warn", message: `${label}: no ISIN or schemeCode, so no live data could be matched.` });
      }

      if (o.history && code) {
        const hist = await schemeHistory(code, o, log);
        if (hist) {
          h.navHistory = hist.nav;
          stats.historyLoaded++;
          const last = hist.nav[hist.nav.length - 1];
          if (!rec) {
            h.nav = last.nav; h.navDate = last.date;
            const u = Core.parseNumber(h.units);
            if (u > 0) { h.value = u * last.nav; h.valueSource = "LIVE_NAV_UNITS"; }
            stats.navUpdated++;
          }
          if (!h.category && hist.meta.scheme_category) h.category = hist.meta.scheme_category;
          if (!h.amc && hist.meta.fund_house) h.amc = hist.meta.fund_house;
        }
      }
    });

    const bmCache = new Map();
    const needed = new Set();
    const bmCodeFor = h => {
      if (h.metadata.benchmarkSchemeCode) return h.metadata.benchmarkSchemeCode;
      if (!o.benchmarkSchemeCodes) return null;
      const cat = h.category && Core.categoryLabels[String(h.category).toLowerCase()]
        ? String(h.category).toLowerCase()
        : Core.inferCategory(h.category || h.name);
      return o.benchmarkSchemeCodes[cat] || null;
    };
    holdings.forEach(h => { const c = bmCodeFor(h); if (c) needed.add(c); });
    if (needed.size) {
      say("Loading benchmark proxies...");
      await pool([...needed], o.concurrency, async c => { bmCache.set(c, await schemeHistory(c, o, log)); });
      holdings.forEach(h => {
        const c = bmCodeFor(h), b = c ? bmCache.get(c) : null;
        if (b) { h.benchmarkSeries = b.nav.map(p => ({ date: p.date, value: p.nav })); h.metadata.benchmarkNote = `Proxy: scheme ${c} NAV (index fund NAV, not a TRI)`; stats.benchmarkLoaded++; }
      });
    }

    const dates = holdings.map(h => Core.parseDate(h.navDate)).filter(Number.isFinite);
    return { holdings, log, stats, latestNavDate: dates.length ? toISO(Math.max(...dates)) : null, fetchedAt: new Date().toISOString() };
  }

  function buildCurrentHoldingsSeries(holdings) {
    const funds = holdings
      .map(h => ({ units: Core.parseNumber(h.units), value: Core.parseNumber(h.value), s: (h.navHistory || []).map(p => ({ t: Core.parseDate(p.date), v: Number(p.nav ?? p.value) })).filter(p => Number.isFinite(p.t) && p.v > 0).sort((a, b) => a.t - b.t) }))
      .filter(f => f.units > 0 && f.s.length >= 2);
    const total = holdings.reduce((s, h) => s + (Core.parseNumber(h.value) || 0), 0);
    if (funds.length < 1) return { series: null, reason: "No holdings with both units and NAV history." };

    const start = Math.max(...funds.map(f => f.s[0].t));
    const end = Math.min(...funds.map(f => f.s[f.s.length - 1].t));
    if (!(end > start)) return { series: null, reason: "Fund histories do not overlap." };

    const dateSet = new Set();
    funds.forEach(f => f.s.forEach(p => { if (p.t >= start && p.t <= end) dateSet.add(p.t); }));
    const dates = [...dateSet].sort((a, b) => a - b);
    const idx = funds.map(() => 0);
    const series = [];
    for (const t of dates) {
      let sum = 0;
      funds.forEach((f, k) => {
        while (idx[k] + 1 < f.s.length && f.s[idx[k] + 1].t <= t) idx[k]++;
        sum += f.units * f.s[idx[k]].v;
      });
      series.push({ date: toISO(t), value: sum });
    }
    const cov = total > 0 ? funds.reduce((s, f) => s + f.value, 0) / total * 100 : null;
    return {
      series,
      fundsUsed: funds.length,
      coveragePctOfCurrentValue: cov == null ? null : Math.round(cov * 100) / 100,
      from: toISO(start), to: toISO(end),
      note: "Buy-and-hold series of today's units over the overlapping history. History length is limited by the youngest fund."
    };
  }

  async function analyzeLive(rawHoldings, options = {}) {
    const enr = await enrich(rawHoldings, options);
    const opts = { ...options };
    let seriesInfo = null;

    if (!opts.portfolioSeries && options.buildSeries !== false) {
      seriesInfo = buildCurrentHoldingsSeries(enr.holdings);
      if (seriesInfo.series) opts.portfolioSeries = seriesInfo.series;
      else enr.log.push({ level: "info", message: `Portfolio series not built: ${seriesInfo.reason}` });
    }

    const report = Core.analyze(enr.holdings, opts);
    report.live = {
      mode: "LIVE_DATA_ADDON",
      fetchedAt: enr.fetchedAt,
      latestNavDate: enr.latestNavDate,
      stats: enr.stats,
      portfolioSeries: seriesInfo ? { ...seriesInfo, series: undefined, points: seriesInfo.series ? seriesInfo.series.length : 0 } : null,
      sources: ["AMFI India daily NAV file", "mfapi.in scheme NAV history"],
      privacy: "Only public scheme codes were requested. Units, amounts and folios stayed on this device.",
      log: enr.log
    };
    return report;
  }

  return Object.freeze({ version: VERSION, enrich, analyzeLive, buildCurrentHoldingsSeries, parseAmfi, parseMfapi });
})();


// ############ PART 3: PortfolioSignals ############
const PortfolioSignals = (() => {
  const VERSION = "1.1.0";
  const Core = PortfolioAnalysis;
  const DAY_MS = 86400000;

  const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  function normalizePriceSeries(series) {
    if (!Array.isArray(series)) return [];
    const out = [];
    for (const p of series) {
      if (!p) continue;
      const t = Core.parseDate(p.date || p.time || p.timestamp);
      const close = Number(p.close ?? p.nav ?? p.value ?? p.price);
      if (!Number.isFinite(t) || !(close > 0)) continue;
      const open = Number(p.open);
      const high = Number(p.high);
      const low = Number(p.low);
      const volume = Number(p.volume);
      out.push({
        date: new Date(t).toISOString().slice(0, 10),
        t,
        open: Number.isFinite(open) && open > 0 ? open : close,
        high: Number.isFinite(high) && high > 0 ? high : close,
        low: Number.isFinite(low) && low > 0 ? low : close,
        close,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : null
      });
    }
    out.sort((a, b) => a.t - b.t);
    const uniq = [];
    for (const bar of out) {
      if (uniq.length && uniq[uniq.length - 1].t === bar.t) uniq[uniq.length - 1] = bar;
      else uniq.push(bar);
    }
    return uniq;
  }

  function smaSeries(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function emaSeries(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    const k = 2 / (period + 1);
    let seed = 0;
    for (let i = 0; i < period; i++) seed += values[i];
    let prev = seed / period;
    out[period - 1] = prev;
    for (let i = period; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function rsiSeries(values, period = 14) {
    const out = new Array(values.length).fill(null);
    if (values.length <= period) return out;
    let avgGain = 0, avgLoss = 0;
    for (let i = 1; i <= period; i++) {
      const diff = values[i] - values[i - 1];
      if (diff > 0) avgGain += diff;
      else avgLoss += Math.abs(diff);
    }
    avgGain /= period;
    avgLoss /= period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    for (let i = period + 1; i < values.length; i++) {
      const diff = values[i] - values[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function macdLatest(values, fast = 12, slow = 26, signal = 9) {
    if (values.length < slow + signal) return null;
    const emaFast = emaSeries(values, fast);
    const emaSlow = emaSeries(values, slow);
    const line = [];
    for (let i = 0; i < values.length; i++) {
      if (emaFast[i] != null && emaSlow[i] != null) line.push(emaFast[i] - emaSlow[i]);
    }
    if (line.length < signal) return null;
    const sig = emaSeries(line, signal);
    const last = line.length - 1;
    const prev = last - 1;
    const macdVal = line[last];
    const sigVal = sig[last];
    const hist = macdVal - sigVal;
    const prevHist = prev >= 0 && sig[prev] != null ? line[prev] - sig[prev] : null;
    return {
      macd: round(macdVal, 4),
      signal: round(sigVal, 4),
      histogram: round(hist, 4),
      bullishCross: prevHist != null && prevHist <= 0 && hist > 0,
      bearishCross: prevHist != null && prevHist >= 0 && hist < 0
    };
  }

  function bollingerLatest(values, period = 20, mult = 2) {
    if (values.length < period) return null;
    const slice = values.slice(-period);
    const mid = slice.reduce((s, x) => s + x, 0) / period;
    const variance = slice.reduce((s, x) => s + (x - mid) ** 2, 0) / period;
    const sd = Math.sqrt(variance);
    const upper = mid + mult * sd;
    const lower = mid - mult * sd;
    const last = values[values.length - 1];
    return {
      upper: round(upper, 4),
      middle: round(mid, 4),
      lower: round(lower, 4),
      bandwidthPct: mid > 0 ? round(((upper - lower) / mid) * 100) : null,
      percentB: upper > lower ? round((last - lower) / (upper - lower), 3) : null
    };
  }

  /** Date-aware ROC across daily, weekly, or monthly series. */
  function rocByDays(bars, days) {
    if (!Array.isArray(bars) || bars.length < 2) return null;
    const last = bars[bars.length - 1];
    const target = last.t - days * DAY_MS;
    let start = null;
    for (let i = bars.length - 2; i >= 0; i--) {
      if (bars[i].t <= target) { start = bars[i]; break; }
    }
    if (!start || (target - start.t) > 15 * DAY_MS || !(start.close > 0)) return null;
    return round((last.close / start.close - 1) * 100);
  }

  function analyzeSeries(rawSeries, options = {}) {
    const bars = normalizePriceSeries(rawSeries);
    if (bars.length < 20) {
      return { available: false, observations: bars.length, reason: "At least 20 dated price/NAV points are required." };
    }
    const closes = bars.map(b => b.close);
    const lastIdx = closes.length - 1;
    const close = closes[lastIdx];

    const s20 = smaSeries(closes, 20);
    const s50 = smaSeries(closes, 50);
    const s200 = smaSeries(closes, 200);
    const e20 = emaSeries(closes, 20);
    const e50 = emaSeries(closes, 50);
    const rsiArr = rsiSeries(closes, options.rsiPeriod || 14);

    const sma20 = s20[lastIdx], sma50 = s50[lastIdx], sma200 = s200[lastIdx];
    const ema20 = e20[lastIdx], ema50 = e50[lastIdx];
    const rsi14 = rsiArr[lastIdx];
    const macd = macdLatest(closes);
    const bb = bollingerLatest(closes, 20, 2);

    const priceAbove20DMA = sma20 != null ? close > sma20 : null;
    const priceAbove50DMA = sma50 != null ? close > sma50 : null;
    const priceAbove200DMA = sma200 != null ? close > sma200 : null;
    const goldenCrossActive = sma50 != null && sma200 != null ? sma50 > sma200 : null;
    const deathCrossActive = sma50 != null && sma200 != null ? sma50 < sma200 : null;

    let trend = "SIDEWAYS";
    if (sma200 != null && sma50 != null) {
      if (close > sma50 && sma50 > sma200) trend = "UPTREND";
      else if (close < sma50 && sma50 < sma200) trend = "DOWNTREND";
    } else if (sma50 != null && sma20 != null) {
      if (close > sma20 && sma20 > sma50) trend = "UPTREND";
      else if (close < sma20 && sma20 < sma50) trend = "DOWNTREND";
    }

    let condition = "NEUTRAL";
    if ((rsi14 != null && rsi14 >= 70) || (bb && bb.percentB != null && bb.percentB >= 1.0)) condition = "OVERBOUGHT";
    else if ((rsi14 != null && rsi14 <= 30) || (bb && bb.percentB != null && bb.percentB <= 0.0)) condition = "OVERSOLD";

    let score = 50;
    if (priceAbove200DMA === true) score += 15;
    else if (priceAbove200DMA === false) score -= 15;
    if (priceAbove50DMA === true) score += 10;
    else if (priceAbove50DMA === false) score -= 10;
    if (goldenCrossActive === true) score += 10;
    else if (deathCrossActive === true) score -= 10;
    if (macd) score += macd.histogram > 0 ? 10 : -10;
    if (rsi14 != null) {
      if (rsi14 >= 50 && rsi14 <= 68) score += 5;
      else if (rsi14 > 75) score -= 10;
      else if (rsi14 < 40 && rsi14 > 30) score -= 5;
    }
    score = Math.max(0, Math.min(100, score));

    const signal =
      score >= 75 && condition !== "OVERBOUGHT" ? "STRONG_BUY_ZONE"
      : score >= 60 ? "BULLISH"
      : score >= 40 ? "NEUTRAL"
      : score >= 25 ? "BEARISH"
      : "AVOID_OR_TRIM";

    return {
      available: true,
      asOf: bars[lastIdx].date,
      observations: bars.length,
      lastPrice: round(close, 4),
      movingAverages: {
        sma20: round(sma20, 4), sma50: round(sma50, 4), sma200: round(sma200, 4),
        ema20: round(ema20, 4), ema50: round(ema50, 4),
        priceAbove20DMA, priceAbove50DMA, priceAbove200DMA,
        distFrom200DmaPct: sma200 ? round((close / sma200 - 1) * 100) : null,
        goldenCrossActive, deathCrossActive
      },
      momentum: {
        rsi14: round(rsi14),
        macd,
        bollinger: bb,
        roc1MPct: rocByDays(bars, 30),
        roc3MPct: rocByDays(bars, 91),
        roc6MPct: rocByDays(bars, 182),
        roc12MPct: rocByDays(bars, 365)
      },
      regime: { trend, condition, score, signal }
    };
  }

  function rankRelativeStrength(holdings) {
    const scored = [];
    for (const h of holdings || []) {
      const bars = normalizePriceSeries(h.candles || h.navHistory || []);
      if (bars.length < 10) continue;
      const r3 = rocByDays(bars, 91);
      const r6 = rocByDays(bars, 182);
      const r12 = rocByDays(bars, 365);
      const parts = [
        { v: r3, w: 0.40 },
        { v: r6, w: 0.35 },
        { v: r12, w: 0.25 }
      ].filter(p => p.v != null);
      if (!parts.length) continue;
      const wSum = parts.reduce((s, p) => s + p.w, 0);
      const momentumScore = parts.reduce((s, p) => s + p.v * (p.w / wSum), 0);
      scored.push({
        id: h.id || h.name,
        name: h.name,
        roc3MPct: r3, roc6MPct: r6, roc12MPct: r12,
        momentumScore: round(momentumScore)
      });
    }
    scored.sort((a, b) => b.momentumScore - a.momentumScore);
    const n = scored.length;
    return scored.map((item, idx) => ({
      ...item,
      rank: idx + 1,
      tier: n < 3 ? "UNRANKED" : (idx < Math.ceil(n / 3) ? "LEADER" : idx >= n - Math.floor(n / 3) ? "LAGGARD" : "MIDDLE")
    }));
  }

  function analyzePortfolio(holdings, options = {}) {
    if (!Array.isArray(holdings) || !holdings.length) {
      return { available: false, reason: "Provide holdings with navHistory or candles." };
    }
    const byId = {};
    const rankings = rankRelativeStrength(holdings);
    const rankMap = new Map(rankings.map(r => [r.id, r]));

    const counts = { uptrend: 0, downtrend: 0, sideways: 0, overbought: 0, oversold: 0, analyzed: 0 };
    holdings.forEach((h, i) => {
      const id = String(h.id || `holding-${i + 1}`);
      const sig = analyzeSeries(h.candles || h.navHistory || [], options);
      const rs = rankMap.get(id) || rankMap.get(h.name) || null;
      if (sig.available) {
        counts.analyzed++;
        if (sig.regime.trend === "UPTREND") counts.uptrend++;
        else if (sig.regime.trend === "DOWNTREND") counts.downtrend++;
        else counts.sideways++;
        if (sig.regime.condition === "OVERBOUGHT") counts.overbought++;
        if (sig.regime.condition === "OVERSOLD") counts.oversold++;
      }
      byId[id] = { id, name: h.name, ...sig, relativeStrength: rs };
    });

    return {
      available: counts.analyzed > 0,
      version: VERSION,
      summary: counts,
      byId,
      rankings
    };
  }

  return Object.freeze({
    version: VERSION,
    analyzeSeries,
    analyzePortfolio,
    rankRelativeStrength,
    smaSeries,
    emaSeries,
    rsiSeries,
    macdLatest,
    bollingerLatest,
    rocByDays
  });
})();


// ############ PART 4: PortfolioDayTrade ############
const PortfolioDayTrade = (() => {
  const VERSION = "1.1.0";
  const Core = PortfolioAnalysis;
  const Signals = PortfolioSignals;

  const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  /** Preserves intraday candle timestamps (1m/5m/15m) as well as daily dates. */
  function parseCandleTime(d) {
    if (typeof d === "number" && Number.isFinite(d)) return d > 1e11 ? d : d * 1000;
    if (d instanceof Date) return d.getTime();
    if (typeof d === "string" && (d.includes("T") || /\d{1,2}:\d{2}/.test(d))) {
      const t = Date.parse(d);
      if (Number.isFinite(t)) return t;
    }
    return Core.parseDate(d);
  }

  function normalizeCandles(raw) {
    if (!Array.isArray(raw)) return [];
    const list = raw
      .map(c => {
        if (!c) return null;
        const t = parseCandleTime(c.date || c.time || c.timestamp);
        const open = Number(c.open), high = Number(c.high), low = Number(c.low), close = Number(c.close);
        const volume = Number(c.volume);
        const hasOpen = c.open !== null && c.open !== undefined && c.open !== "";
        const normalizedOpen = Number.isFinite(open) && open > 0 ? open : (hasOpen ? NaN : close);
        if (!Number.isFinite(t) || !Number.isFinite(new Date(t).getTime()) ||
            !(normalizedOpen > 0) || !(high > 0) || !(low > 0) || !(close > 0) ||
            high < low || close < low || close > high ||
            normalizedOpen < low || normalizedOpen > high ||
            (c.volume !== null && c.volume !== undefined && c.volume !== "" &&
              (!Number.isFinite(volume) || volume < 0))) return null;
        return {
          date: new Date(t).toISOString().slice(0, 10),
          timestamp: new Date(t).toISOString(),
          t,
          open: normalizedOpen,
          high, low, close,
          volume: Number.isFinite(volume) ? volume : 0
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.t - b.t);

    const uniq = [];
    for (const c of list) {
      if (uniq.length && uniq[uniq.length - 1].t === c.t) uniq[uniq.length - 1] = c;
      else uniq.push(c);
    }
    return uniq;
  }

  function atrSeries(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    const tr = [candles[0].high - candles[0].low];
    for (let i = 1; i < candles.length; i++) {
      const prevC = candles[i - 1].close;
      tr.push(Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - prevC),
        Math.abs(candles[i].low - prevC)
      ));
    }
    let atr = tr.slice(1, period + 1).reduce((s, x) => s + x, 0) / period;
    out[period] = atr;
    for (let i = period + 1; i < candles.length; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
    return out;
  }

  function vwap(candles) {
    let pv = 0, vol = 0;
    for (const c of candles) {
      if (!(c.volume > 0)) continue;
      const typical = (c.high + c.low + c.close) / 3;
      pv += typical * c.volume;
      vol += c.volume;
    }
    return vol > 0 ? round(pv / vol, 4) : null;
  }

  function donchian(candles, period = 20) {
    if (candles.length <= period) return null;
    const prior = candles.slice(-(period + 1), -1);
    const upper = Math.max(...prior.map(c => c.high));
    const lower = Math.min(...prior.map(c => c.low));
    const last = candles[candles.length - 1];
    return {
      period,
      upper: round(upper, 4),
      lower: round(lower, 4),
      middle: round((upper + lower) / 2, 4),
      breakoutUp: last.close > upper,
      breakdownDown: last.close < lower
    };
  }

  function pivotPoints(prevBar) {
    if (!prevBar) return null;
    const p = (prevBar.high + prevBar.low + prevBar.close) / 3;
    return {
      pivot: round(p, 4),
      r1: round(2 * p - prevBar.low, 4),
      r2: round(p + (prevBar.high - prevBar.low), 4),
      r3: round(prevBar.high + 2 * (p - prevBar.low), 4),
      s1: round(2 * p - prevBar.high, 4),
      s2: round(p - (prevBar.high - prevBar.low), 4),
      s3: round(prevBar.low - 2 * (prevBar.high - p), 4)
    };
  }

  function trailingStop(rawCandles, options = {}) {
    const candles = normalizeCandles(rawCandles);
    const period = options.atrPeriod ?? 14;
    const mult = options.atrMult ?? 2.5;
    const side = String(options.side || "LONG").toUpperCase();
    if (!Number.isInteger(period) || period < 2 || !Number.isFinite(mult) || mult <= 0 ||
        !["LONG", "SHORT"].includes(side)) {
      return { available: false, reason: "Use a valid ATR period (integer >= 2), positive ATR multiplier, and LONG or SHORT side." };
    }
    if (candles.length <= period) return { available: false, reason: `Need more than ${period} valid candles.` };

    const atrArr = atrSeries(candles, period);
    const atr = atrArr[atrArr.length - 1];
    const window = candles.slice(-period);
    const highestHigh = Math.max(...window.map(c => c.high));
    const lowestLow = Math.min(...window.map(c => c.low));
    const stop = side === "SHORT" ? lowestLow + mult * atr : highestHigh - mult * atr;
    const lastClose = candles[candles.length - 1].close;

    return {
      available: true,
      side,
      atr: round(atr, 4),
      trailingStop: round(stop, 4),
      distancePct: round(Math.abs(lastClose - stop) / lastClose * 100),
      triggered: side === "SHORT" ? lastClose >= stop : lastClose <= stop
    };
  }

  function analyzeCandles(rawCandles, options = {}) {
    const candles = normalizeCandles(rawCandles);
    if (candles.length < 21) return { available: false, reason: "At least 21 OHLCV candles are required." };

    const atrPeriod = options.atrPeriod ?? 14;
    const atrMult = options.atrMult ?? 2;
    const donchianPeriod = options.donchianPeriod ?? 20;
    if (!Number.isInteger(atrPeriod) || atrPeriod < 2 || atrPeriod >= candles.length ||
        !Number.isFinite(atrMult) || atrMult <= 0 ||
        !Number.isInteger(donchianPeriod) || donchianPeriod < 2) {
      return { available: false, reason: "Invalid indicator settings: ATR period must be >= 2 and shorter than the candle series; ATR multiplier and Donchian period must be positive." };
    }
    const atrArr = atrSeries(candles, atrPeriod);
    const atrVal = atrArr[atrArr.length - 1];
    const last = candles[candles.length - 1];
    const prev = candles[candles.length - 2];
    const vwapSlice = options.vwapLookback ? candles.slice(-options.vwapLookback) : candles;
    const vwapVal = vwap(vwapSlice);
    const sameDay = vwapSlice[0].date === vwapSlice[vwapSlice.length - 1].date;
    const don = donchian(candles, donchianPeriod);
    const pivots = pivotPoints(prev);
    const tech = Signals.analyzeSeries(candles, options);

    return {
      available: true,
      asOf: last.timestamp,
      lastCandle: { open: last.open, high: last.high, low: last.low, close: last.close, volume: last.volume },
      atr: { period: atrPeriod, value: round(atrVal, 4), atrPctOfPrice: round((atrVal / last.close) * 100) },
      vwap: { value: vwapVal, mode: sameDay ? "SESSION_VWAP" : "ANCHORED_MULTI_DAY_VWAP", priceAboveVwap: vwapVal != null ? last.close > vwapVal : null },
      donchian: don,
      pivots,
      suggestedStops: {
        longStop: round(last.close - atrMult * atrVal, 4),
        shortStop: round(last.close + atrMult * atrVal, 4),
        atrMultiplier: atrMult
      },
      chandelierLong: trailingStop(candles, { side: "LONG", atrPeriod, atrMult: 2.5 }),
      technical: tech
    };
  }

  /** India 2026 statutory charge estimator (Equity Delivery, Intraday MIS, Futures, Options). */
  function estimateIndiaCharges(entry, exit, qty, segment = "INTRADAY", brokeragePerOrder = 20) {
    entry = Number(entry); exit = Number(exit); qty = Number(qty);
    brokeragePerOrder = Number(brokeragePerOrder);
    const seg = String(segment || "INTRADAY").toUpperCase();
    if (!(entry > 0) || !(exit > 0) || !(qty > 0) ||
        ![entry, exit, qty, brokeragePerOrder].every(Number.isFinite) ||
        brokeragePerOrder < 0 ||
        !["DELIVERY", "INTRADAY", "FUTURES", "OPTIONS"].includes(seg)) {
      return null;
    }
    const buyVal = entry * qty, sellVal = exit * qty, turnover = buyVal + sellVal;
    if (!Number.isFinite(turnover) || !(turnover > 0)) return null;
    const brok = seg === "DELIVERY"
      ? 0
      : (seg === "OPTIONS" ? brokeragePerOrder * 2 : Math.min(brokeragePerOrder, buyVal * 0.0003) + Math.min(brokeragePerOrder, sellVal * 0.0003));
    const stt = seg === "DELIVERY" ? turnover * 0.001
      : seg === "FUTURES" ? sellVal * 0.0005
      : seg === "OPTIONS" ? sellVal * 0.0015
      : sellVal * 0.00025; // Equity Intraday
    const exch = seg === "OPTIONS" ? turnover * 0.0003503 : turnover * 0.0000307;
    const sebi = turnover * 0.000001;
    const stamp = buyVal * (seg === "DELIVERY" ? 0.00015 : seg === "FUTURES" ? 0.00002 : 0.00003);
    const gst = 0.18 * (brok + exch + sebi);
    return round(brok + stt + exch + sebi + stamp + gst, 2);
  }

  function positionSize(params = {}) {
    const capital = Number(params.capital);
    const riskPct = Number(params.riskPct ?? 1);
    const entry = Number(params.entryPrice);
    const side = String(params.side || "LONG").toUpperCase();
    const atr = Number(params.atr);
    const atrMult = Number(params.atrMult ?? 2);
    const lotSize = Number(params.lotSize ?? 1);
    const maxPosPct = Number(params.maxPositionPct ?? 25);
    const tick = Number(params.tickSize ?? 0.05);
    const snapTick = v => Math.round(v / tick) * tick;

    if (!["LONG", "SHORT"].includes(side) ||
        ![capital, riskPct, entry, atrMult, lotSize, maxPosPct, tick].every(Number.isFinite) ||
        !(capital > 0) || !(riskPct > 0 && riskPct <= 100) || !(entry > 0) ||
        !Number.isInteger(lotSize) || lotSize < 1 ||
        !(maxPosPct > 0 && maxPosPct <= 100) || !(tick > 0) ||
        !(atrMult > 0)) {
      return { available: false, reason: "Invalid inputs: provide LONG/SHORT, positive capital and entry, riskPct between 0 and 100, positive ATR multiplier/tick size, integer lot size, and maxPositionPct between 0 and 100." };
    }

    let stop = Number(params.stopLoss);
    if (!Number.isFinite(stop) && Number.isFinite(atr) && atr > 0 && Number.isFinite(entry)) {
      stop = side === "SHORT" ? entry + atr * atrMult : entry - atr * atrMult;
    }
    if (!(capital > 0) || !(riskPct > 0) || !(entry > 0) || !Number.isFinite(stop) || stop === entry) {
      return { available: false, reason: "Provide positive capital, riskPct, entryPrice, and valid stopLoss (or atr)." };
    }
    stop = snapTick(stop);
    if (!Number.isFinite(stop) || (side === "LONG" && stop >= entry) || (side === "SHORT" && stop <= entry)) {
      return { available: false, reason: `Stop loss (${stop}) is on the wrong side of entry (${entry}) for a ${side} trade after tick-size rounding.` };
    }

    const riskAmount = capital * (riskPct / 100);
    const riskPerUnit = Math.abs(entry - stop);
    const maxAffordableQty = Math.floor(capital / entry);
    const maxByCap = Math.floor((capital * (maxPosPct / 100)) / entry);
    const rawQty = Math.floor(riskAmount / riskPerUnit);
    const cappedQty = params.allowLeverage ? rawQty : Math.min(rawQty, maxAffordableQty, maxByCap);
    const qty = Math.floor(cappedQty / lotSize) * lotSize;
    if (!(qty >= lotSize)) {
      return { available: false, reason: "Risk budget and capital limits cannot fund one complete lot at the supplied stop distance." };
    }
    const posValue = qty * entry;
    const actualRisk = qty * riskPerUnit;

    const dir = side === "SHORT" ? -1 : 1;
    const target = Number(params.targetPrice);
    const rr = Number.isFinite(target) ? round(((target - entry) * dir) / riskPerUnit, 2) : null;

    return {
      available: true,
      side,
      entryPrice: round(entry, 4),
      stopLoss: round(stop, 4),
      riskPerUnit: round(riskPerUnit, 4),
      riskBudget: round(riskAmount),
      lotSize,
      lots: qty / lotSize,
      quantity: qty,
      cappedByCapital: !params.allowLeverage && rawQty > maxAffordableQty,
      cappedByMaxPosition: !params.allowLeverage && rawQty > maxByCap,
      positionValue: round(posValue),
      capitalUsedPct: round((posValue / capital) * 100),
      actualRiskAmount: round(actualRisk),
      actualRiskPct: round((actualRisk / capital) * 100),
      riskRewardRatio: rr,
      targets: {
        "1R": round(snapTick(entry + dir * riskPerUnit), 4),
        "2R": round(snapTick(entry + dir * 2 * riskPerUnit), 4),
        "3R": round(snapTick(entry + dir * 3 * riskPerUnit), 4)
      }
    };
  }

  function analyzeTrades(trades, options = {}) {
    if (!Array.isArray(trades) || !trades.length) {
      return { available: false, reason: "Provide an array of closed trades." };
    }
    const startingCapital = Number(options.startingCapital);
    const parsed = [];

    trades.forEach((tr, idx) => {
      if (!tr) return;
      const sortT = parseCandleTime(tr.exitDate || tr.date || tr.entryDate || 0);
      const hasPnl = tr.pnl !== undefined && tr.pnl !== null && tr.pnl !== "";
      let gross, fees, net;
      const feeSupplied = tr.fees !== undefined && tr.fees !== null && tr.fees !== "";
      fees = feeSupplied ? Number(tr.fees) : 0;
      if (feeSupplied && (!Number.isFinite(fees) || fees < 0)) return;
      if (hasPnl) {
        net = Number(tr.pnl);
        if (!Number.isFinite(net)) return;
        gross = net + fees;
      } else {
        const entry = Number(tr.entryPrice), exit = Number(tr.exitPrice);
        const qtyRaw = tr.qty ?? tr.quantity ?? 1;
        const qty = Number(qtyRaw);
        const side = String(tr.side || "LONG").toUpperCase();
        if (!Number.isFinite(entry) || !Number.isFinite(exit) || !(entry > 0) || !(exit > 0) ||
            !Number.isFinite(qty) || !(qty > 0) || !["LONG", "SHORT"].includes(side)) return;
        gross = (exit - entry) * (side === "SHORT" ? -1 : 1) * qty;
        if (!feeSupplied && options.estimateCharges !== false) {
          fees = estimateIndiaCharges(entry, exit, qty, tr.segment || tr.type || "INTRADAY", options.brokeragePerOrder ?? 20);
          if (fees == null) return;
        }
        net = gross - fees;
      }
      if (![gross, fees, net].every(Number.isFinite) || fees < 0) return;
      parsed.push({ idx, t: Number.isFinite(sortT) ? sortT : idx, gross, fees, net });
    });

    if (!parsed.length) return { available: false, reason: "No valid closed trades could be parsed." };
    parsed.sort((a, b) => a.t - b.t || a.idx - b.idx);

    const wins = parsed.filter(x => x.net > 0);
    const losses = parsed.filter(x => x.net < 0);
    const grossPnl = parsed.reduce((s, x) => s + x.gross, 0);
    const totalCharges = parsed.reduce((s, x) => s + x.fees, 0);
    const netWinSum = wins.reduce((s, x) => s + x.net, 0);
    const netLossSum = Math.abs(losses.reduce((s, x) => s + x.net, 0));
    const grossWins = parsed.filter(x => x.gross > 0).reduce((s, x) => s + x.gross, 0);
    const grossLosses = Math.abs(parsed.filter(x => x.gross < 0).reduce((s, x) => s + x.gross, 0));
    const netPnl = parsed.reduce((s, x) => s + x.net, 0);
    const winRate = wins.length / parsed.length;
    const avgWin = wins.length ? netWinSum / wins.length : 0;
    const avgLoss = losses.length ? netLossSum / losses.length : 0;

    let maxWinStreak = 0, maxLossStreak = 0, curW = 0, curL = 0;
    let equity = 0, peak = 0, maxDd = 0;
    for (const p of parsed) {
      if (p.net > 0) { curW++; curL = 0; if (curW > maxWinStreak) maxWinStreak = curW; }
      else if (p.net < 0) { curL++; curW = 0; if (curL > maxLossStreak) maxLossStreak = curL; }
      else { curW = 0; curL = 0; }
      equity += p.net;
      if (equity > peak) peak = equity;
      if (equity - peak < maxDd) maxDd = equity - peak;
    }

    return {
      available: true,
      totalTrades: parsed.length,
      wins: wins.length,
      losses: losses.length,
      breakeven: parsed.length - wins.length - losses.length,
      winRatePct: round(winRate * 100),
      grossPnl: round(grossPnl),
      totalCharges: round(totalCharges),
      grossProfit: round(grossWins),
      grossLoss: round(grossLosses),
      netProfit: round(netWinSum),
      netLoss: round(netLossSum),
      netPnl: round(netPnl),
      returnOnCapitalPct: startingCapital > 0 ? round((netPnl / startingCapital) * 100) : null,
      profitFactor: netLossSum > 0 ? round(netWinSum / netLossSum, 2) : null,
      avgWin: round(avgWin),
      avgLoss: round(avgLoss),
      payoffRatio: avgLoss > 0 ? round(avgWin / avgLoss, 2) : null,
      expectancyPerTrade: round(netPnl / parsed.length),
      maxConsecutiveWins: maxWinStreak,
      maxConsecutiveLosses: maxLossStreak,
      maxEquityDrawdown: round(maxDd),
      maxDrawdownPct: startingCapital > 0 ? round((maxDd / startingCapital) * 100) : null
    };
  }

  return Object.freeze({
    version: VERSION,
    analyzeCandles,
    positionSize,
    trailingStop,
    analyzeTrades,
    estimateIndiaCharges,
    atrSeries,
    vwap,
    donchian,
    pivotPoints
  });
})();


// ############ PART 5: PortfolioAdvisor ############
const PortfolioAdvisor = (() => {
  const VERSION = "1.3.0";

  const TARGETS = Object.freeze({
    conservative: { equity: 25, debt: 65, gold: 10, satelliteMaxPctOfEquity: 10 },
    moderate:     { equity: 60, debt: 32, gold: 8,  satelliteMaxPctOfEquity: 25 },
    aggressive:   { equity: 80, debt: 14, gold: 6,  satelliteMaxPctOfEquity: 35 }
  });
  const BAND = 10;

  const PENALTY = {
    NEGATIVE_AFTER_1Y:   { high: 25, medium: 15, low: 5 },
    NEGATIVE_XIRR:       { medium: 15, high: 15, low: 5 },
    LAGS_BENCHMARK:      { high: 25 },
    DEEP_DRAWDOWN:       { medium: 10 },
    REGULAR_PLAN:        { low: 10 },
    HIGH_EXPENSE_RATIO:  { medium: 10 },
    SINGLE_SCHEME_CONCENTRATION: { medium: 10 },
    TINY_POSITION:       { low: 5 }
  };

  const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
  const CORE = new Set(["large", "largemid", "flexi", "elss", "value"]);
  const SATELLITE = new Set(["small", "sectoral"]);

  function resolveTarget(profile) {
    const key = TARGETS[profile.riskProfile] ? profile.riskProfile : "moderate";
    let { equity, debt, gold } = TARGETS[key];
    const h = Number(profile.horizonYears);
    let cap = null;
    if (Number.isFinite(h)) {
      if (h < 3) cap = 20; else if (h < 5) cap = 45;
    }
    if (cap != null && equity > cap) {
      const moved = equity - cap;
      equity = cap;
      debt += moved;
    }
    return { profile: key, equity, debt, gold, satelliteMaxPctOfEquity: TARGETS[key].satelliteMaxPctOfEquity, horizonCapApplied: cap };
  }

  function actualMix(holdings) {
    const total = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
    const v = { equity: 0, debt: 0, gold: 0, other: 0 };
    holdings.forEach(h => {
      const x = h.currentValue || 0;
      switch (h.assetClass) {
        case "Equity": case "International Equity": v.equity += x; break;
        case "Debt": v.debt += x; break;
        case "Gold": v.gold += x; break;
        case "Hybrid":
          if (/multi[\s-]*asset/i.test(h.name || "")) {
            v.equity += x * 0.55; v.debt += x * 0.25; v.gold += x * 0.20;
          } else {
            v.equity += x * 0.50; v.debt += x * 0.50;
          }
          break;
        default: v.other += x;
      }
    });
    const p = k => (total > 0 ? (v[k] / total) * 100 : 0);
    return { total, values: v, pct: { equity: p("equity"), debt: p("debt"), gold: p("gold"), other: p("other") } };
  }

  function consolidateForAdvisor(rawHoldings) {
    const map = new Map();
    const total = rawHoldings.reduce((s, h) => s + (h.currentValue || 0), 0);
    rawHoldings.forEach(h => {
      const key = h.isin || String(h.name || h.id).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!map.has(key)) {
        map.set(key, {
          ...h,
          folioCount: 1,
          _hasCost: h.investedValue != null,
          investedValue: h.investedValue != null ? h.investedValue : 0,
          flags: [...(h.flags || [])],
          _flagSeen: new Set((h.flags || []).map(f => f.code))
        });
      } else {
        const g = map.get(key);
        g.folioCount++;
        g.currentValue = (g.currentValue || 0) + (h.currentValue || 0);
        if (h.investedValue != null) { g.investedValue += h.investedValue; g._hasCost = true; }
        (h.flags || []).forEach(f => {
          if (!g._flagSeen.has(f.code)) { g._flagSeen.add(f.code); g.flags.push(f); }
        });
      }
    });
    return [...map.values()].map(g => {
      const cur = round(g.currentValue);
      const inv = g._hasCost ? round(g.investedValue) : null;
      const gain = inv != null ? round(cur - inv) : null;
      const absRet = inv > 0 ? round((gain / inv) * 100) : null;
      delete g._flagSeen;
      delete g._hasCost;
      return {
        ...g,
        currentValue: cur,
        investedValue: inv,
        unrealisedGain: gain,
        absoluteReturnPct: absRet,
        weightPct: total > 0 ? round((cur / total) * 100) : 0
      };
    });
  }

  function holdingVerdict(h, sig, firmMode) {
    let score = 85;
    const evidence = [];
    (h.flags || []).forEach(f => {
      if (firmMode === "MFD" && f.code === "REGULAR_PLAN") return;
      const pen = PENALTY[f.code] && PENALTY[f.code][f.severity];
      if (pen) { score -= pen; evidence.push({ points: -pen, code: f.code, detail: f.message }); }
    });
    const bm = h.history && h.history.benchmark;
    if (bm && bm.available && bm.excessCagrPct != null && bm.excessCagrPct >= 2) {
      score += 10; evidence.push({ points: 10, code: "BEATS_BENCHMARK", detail: `Beats its benchmark by ${bm.excessCagrPct}% a year.` });
    }
    if (h.xirrPct != null && h.xirrPct >= 12 && h.holdingPeriod && h.holdingPeriod.oldestLotDays >= 1095) {
      score += 5; evidence.push({ points: 5, code: "STRONG_LONG_TERM_XIRR", detail: `XIRR of ${h.xirrPct}% over 3+ years.` });
    }

    if (sig && sig.available) {
      const reg = sig.regime;
      const ma = sig.movingAverages;
      if (reg.trend === "DOWNTREND" && ma.priceAbove200DMA === false) {
        score -= 10;
        evidence.push({ points: -10, code: "TECHNICAL_DOWNTREND", detail: `Below 200-DMA (${ma.distFrom200DmaPct}%) in a confirmed downtrend.` });
      } else if (reg.trend === "UPTREND" && sig.relativeStrength && sig.relativeStrength.tier === "LEADER") {
        score += 5;
        evidence.push({ points: 5, code: "TECHNICAL_LEADER", detail: `Confirmed uptrend and top-tercile momentum leader (rank #${sig.relativeStrength.rank}).` });
      }
      if (reg.condition === "OVERBOUGHT") {
        evidence.push({ points: 0, code: "TECHNICAL_OVERBOUGHT", detail: `Short-term overbought (RSI ${sig.momentum.rsi14}); avoid lump-sum buying.` });
      }
    }

    score = Math.max(0, Math.min(100, score));

    let data = 0;
    if (h.investedValue != null) data++;
    if (h.xirrPct != null) data++;
    if (bm && bm.available) data++;
    if (h.history && h.history.risk && h.history.risk.observations >= 12) data++;
    if (sig && sig.available) data++;
    const confidence = data >= 3 ? "HIGH" : data === 2 ? "MEDIUM" : "LOW";

    const verdict = score >= 70 ? "KEEP" : score >= 50 ? "WATCH" : "REDUCE_OR_EXIT_CANDIDATE";
    return {
      score, verdict, confidence, evidence,
      technicalSignal: sig && sig.available ? { ...sig.regime, rsi14: sig.momentum.rsi14, distFrom200DmaPct: sig.movingAverages.distFrom200DmaPct, rsTier: sig.relativeStrength ? sig.relativeStrength.tier : null } : null
    };
  }

  function advise(report, profileIn = {}) {
    if (!report || !Array.isArray(report.holdings)) {
      return { available: false, reason: "Pass the report returned by PortfolioAnalysis.analyze()." };
    }
    const profile = { riskProfile: "moderate", horizonYears: 7, newMoney: 0, firmMode: report.firmMode || "RIA", ...profileIn };
    const firmMode = String(profile.firmMode || "RIA").toUpperCase() === "MFD" ? "MFD" : "RIA";
    const target = resolveTarget(profile);
    const holdings = consolidateForAdvisor(report.holdings);
    const mix = actualMix(holdings);
    const actions = [];

    let signalReport = profile.signals || report.signals || null;
    if (!signalReport && Array.isArray(profile.rawHoldings) && typeof PortfolioSignals !== "undefined") {
      signalReport = PortfolioSignals.analyzePortfolio(profile.rawHoldings);
    }
    const sigById = signalReport && signalReport.byId ? signalReport.byId : {};

    // 1. Allocation check
    const buckets = ["equity", "debt", "gold"].map(k => {
      const actual = mix.pct[k];
      const gap = actual - target[k];
      const band = k === "gold" ? 7 : BAND;
      const status = Math.abs(gap) <= band ? "ON_TARGET" : gap > 0 ? "OVERWEIGHT" : "UNDERWEIGHT";
      return { bucket: k, targetPct: target[k], actualPct: round(actual), gapPct: round(gap), status };
    });
    buckets.forEach(b => {
      if (b.status === "OVERWEIGHT") {
        const amt = (b.gapPct / 100) * mix.total;
        actions.push({ priority: "HIGH", action: `${b.bucket.toUpperCase()} is ${b.gapPct} points above your ${target.profile} target. Route new money to underweight buckets first; review trimming about ${Math.round(amt).toLocaleString("en-IN")} only after checking tax and exit load.` });
      } else if (b.status === "UNDERWEIGHT") {
        actions.push({ priority: "HIGH", action: `${b.bucket.toUpperCase()} is ${Math.abs(b.gapPct)} points below target. Direct new money here.` });
      }
    });
    if (mix.pct.other > 10) actions.push({ priority: "MEDIUM", action: `${round(mix.pct.other)}% of the portfolio is unclassified/other, so the allocation check is incomplete. Fix categories.` });

    const eq = holdings.filter(h => ["Equity", "International Equity"].includes(h.assetClass));
    const eqTotal = eq.reduce((s, h) => s + h.currentValue, 0);
    const sat = eq.filter(h => SATELLITE.has(h.category)).reduce((s, h) => s + h.currentValue, 0);
    const core = eq.filter(h => CORE.has(h.category)).reduce((s, h) => s + h.currentValue, 0);
    const satPct = eqTotal > 0 ? (sat / eqTotal) * 100 : 0;
    const corePct = eqTotal > 0 ? (core / eqTotal) * 100 : 0;
    const equityQuality = {
      corePctOfEquity: round(corePct), satellitePctOfEquity: round(satPct),
      satelliteLimitPct: target.satelliteMaxPctOfEquity,
      status: eqTotal === 0 ? "NO_EQUITY" : (satPct > target.satelliteMaxPctOfEquity ? "TOO_MUCH_SMALLCAP_THEMATIC" : (corePct < 50 ? "CORE_TOO_SMALL" : "OK"))
    };
    if (equityQuality.status === "TOO_MUCH_SMALLCAP_THEMATIC") actions.push({ priority: "HIGH", action: `Small-cap and sectoral funds are ${equityQuality.satellitePctOfEquity}% of your equity (limit ${target.satelliteMaxPctOfEquity}% for ${target.profile}). Add to large/flexi/index funds instead of these.` });
    if (equityQuality.status === "CORE_TOO_SMALL") actions.push({ priority: "MEDIUM", action: `Core funds (large/flexi/index/value/ELSS) are only ${equityQuality.corePctOfEquity}% of equity. Build the core first.` });

    // 2. Holding verdicts (unique consolidated schemes)
    const verdicts = holdings.map(h => {
      const sig = sigById[h.id] || null;
      const v = holdingVerdict(h, sig, firmMode);
      if (equityQuality.status === "TOO_MUCH_SMALLCAP_THEMATIC" && SATELLITE.has(h.category)) {
        v.score = Math.max(0, v.score - 10);
        v.evidence.push({ points: -10, code: "SATELLITE_OVER_LIMIT", detail: `Small-cap/thematic funds exceed your ${target.satelliteMaxPctOfEquity}% limit of equity.` });
        v.verdict = v.score >= 70 ? "KEEP" : v.score >= 50 ? "WATCH" : "REDUCE_OR_EXIT_CANDIDATE";
      }
      return { id: h.id, isin: h.isin, name: h.name, category: h.categoryLabel, folioCount: h.folioCount, weightPct: h.weightPct, ...v };
    });
    const byId = new Map(verdicts.map(v => [v.id, v]));

    // 3. Overlap consolidation
    const overlapPairs = (report.agents.portfolioIntelligence.stockOverlap.pairs || []).filter(p => p.sharedMinimumWeightPct >= 50);
    const consolidation = overlapPairs.map(p => {
      const a = verdicts.find(v => v.id === p.idA || v.name === p.fundA);
      const b = verdicts.find(v => v.id === p.idB || v.name === p.fundB);
      const weaker = a && b ? (a.score <= b.score ? a : b) : null;
      const stronger = weaker === a ? b : a;
      if (weaker && stronger) {
        weaker.score = Math.max(0, weaker.score - 10);
        weaker.evidence.push({ points: -10, code: "OVERLAP_WITH_STRONGER_FUND", detail: `${p.sharedMinimumWeightPct}% overlap with ${stronger.name}, which scores higher.` });
      }
      return { keep: stronger && stronger.name, mergeAway: weaker && weaker.name, overlapPct: p.sharedMinimumWeightPct, note: "Review pausing fresh inflows in the overlapping weaker scheme and routing new allocations to the stronger scheme after checking tax and exit load." };
    });
    verdicts.forEach(v => { v.verdict = v.score >= 70 ? "KEEP" : v.score >= 50 ? "WATCH" : "REDUCE_OR_EXIT_CANDIDATE"; });
    consolidation.forEach(c => {
      if (c.mergeAway && c.keep) actions.push({ priority: "MEDIUM", action: `${c.mergeAway} overlaps ${c.overlapPct}% with ${c.keep}. Review pausing fresh allocation to ${c.mergeAway}.` });
    });

    // 4. New-money eligibility per unique scheme
    const bucketOf = h => ({ Equity: "equity", "International Equity": "equity", Debt: "debt", Gold: "gold", Hybrid: "equity" }[h.assetClass] || "other");
    const bucketStatus = Object.fromEntries(buckets.map(b => [b.bucket, b.status]));
    holdings.forEach(h => {
      const v = byId.get(h.id);
      const bs = bucketStatus[bucketOf(h)];
      const ts = v.technicalSignal;
      let answer, why;
      if (v.verdict === "REDUCE_OR_EXIT_CANDIDATE") { answer = "NO"; why = "Flagged for adviser review; pause fresh allocation."; }
      else if (v.verdict === "WATCH") { answer = "NO"; why = "Hold for review; pause fresh allocation until flagged issues clear."; }
      else if (bs === "OVERWEIGHT") { answer = "NO"; why = "Healthy fund, but its asset class is already above target."; }
      else if (SATELLITE.has(h.category) && equityQuality.status === "TOO_MUCH_SMALLCAP_THEMATIC") { answer = "NO"; why = "Small-cap/thematic share already above your limit."; }
      else if (ts && ts.condition === "OVERBOUGHT") { answer = "STAGGER_SIP"; why = `Healthy fund, but technically overbought (RSI ${ts.rsi14}). Stagger via SIP or wait for a pullback.`; }
      else if (bs === "UNDERWEIGHT") { answer = "YES"; why = ts && ts.trend === "UPTREND" ? "Healthy fund in an underweight asset class and confirmed uptrend." : "Healthy fund in an underweight asset class."; }
      else { answer = "NEUTRAL"; why = "Healthy and allocation on target; add only to maintain weights."; }
      v.addNewMoney = answer; v.addNewMoneyReason = why;
    });

    // 5. New-money split by asset class
    let newMoneyPlan = null;
    const nm = Number(profile.newMoney);
    if (nm > 0 && mix.total > 0) {
      const after = mix.total + nm;
      const need = {};
      ["equity", "debt", "gold"].forEach(k => { need[k] = Math.max(0, (target[k] / 100) * after - mix.values[k]); });
      const needSum = need.equity + need.debt + need.gold;
      const split = {};
      ["equity", "debt", "gold"].forEach(k => {
        split[k] = needSum > 0 ? Math.min(nm, (need[k] / needSum) * nm) : (target[k] / 100) * nm;
      });
      newMoneyPlan = {
        amount: nm,
        splitByAssetClass: { equity: Math.round(split.equity), debt: Math.round(split.debt), gold: Math.round(split.gold) },
        preferredFunds: verdicts.filter(v => v.addNewMoney === "YES").map(v => v.name),
        staggerOrWait: verdicts.filter(v => v.addNewMoney === "STAGGER_SIP").map(v => v.name),
        avoid: verdicts.filter(v => v.addNewMoney === "NO").map(v => v.name),
        note: "Split moves each asset class toward target. Stagger lump sums into overbought funds via SIP, and avoid equity for goals under 3 years."
      };
    }

    // 6. Ranked actions
    verdicts.forEach(v => {
      if (v.verdict === "REDUCE_OR_EXIT_CANDIDATE") actions.push({ priority: "HIGH", action: `${v.name}: adviser review / trim candidate (${v.score}/100, confidence ${v.confidence}). Verify tax and exit load before redeeming.` });
      else if (v.verdict === "WATCH") actions.push({ priority: "MEDIUM", action: `${v.name}: hold for review (${v.score}/100). Pause fresh allocation and reassess in 6 months.` });
      if (firmMode !== "MFD" && (v.evidence || []).some(e => e.code === "REGULAR_PLAN")) {
        actions.push({ priority: "LOW", action: `${v.name}: Regular plan. Compare the Direct plan; switching triggers redemption tax/exit load, whereas routing new SIPs to Direct avoids unnecessary redemptions.` });
      }
    });
    const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    actions.sort((a, b) => rank[a.priority] - rank[b.priority]);

    const exits = verdicts.filter(v => v.verdict === "REDUCE_OR_EXIT_CANDIDATE").length;
    const watches = verdicts.filter(v => v.verdict === "WATCH").length;
    const offTarget = buckets.filter(b => b.status !== "ON_TARGET").length;
    const overall = exits || offTarget >= 2 ? "NEEDS_ACTION" : watches || offTarget ? "NEEDS_ATTENTION" : "HEALTHY";

    return {
      available: true,
      engine: "Aarya Portfolio Advisor",
      version: VERSION,
      firmMode,
      signalsIntegrated: !!(signalReport && signalReport.available),
      basedOnProfile: { riskProfile: target.profile, horizonYears: Number(profile.horizonYears) || null, horizonCapApplied: target.horizonCapApplied },
      overall,
      allocation: {
        target: { equity: target.equity, debt: target.debt, gold: target.gold },
        buckets,
        equityQuality,
        hybridTreatment: "Multi-Asset funds counted 55% equity / 25% debt / 20% gold; other Hybrid funds 50% equity / 50% debt."
      },
      holdingVerdicts: verdicts.sort((a, b) => a.score - b.score),
      consolidation,
      newMoneyPlan,
      actions,
      disclaimer: "Rule-based analytical output for adviser review. Not personalised SEBI investment advice; confirm major decisions with a registered adviser."
    };
  }

  return Object.freeze({ version: VERSION, advise, targets: TARGETS });
})();


// ############ PART 6: PortfolioGuardian (3-Agent QA, Diff & Auto-Fix) ############
const PortfolioGuardian = (() => {
  const VERSION = "1.1.0";

  const AMFI_SAMPLE_6COL = "119551;INF209K01AJ8;-;Aditya Birla Sun Life Flexi Cap Fund - Regular - Growth;1868.58;09-Oct-2026";
  const AMFI_SAMPLE_8COL = "119551;INF209K01AJ8;-;Aditya Birla Sun Life Flexi Cap Fund;Regular;Growth;1868.58;09-Oct-2026";

  const EXTENDED_ISIN_AMC = Object.freeze({
    INF209: "Aditya Birla Sun Life Mutual Fund", INF846: "Axis Mutual Fund",
    INF194: "Bandhan Mutual Fund", INF955: "Baroda BNP Paribas Mutual Fund",
    INF760: "Canara Robeco Mutual Fund", INF740: "DSP Mutual Fund",
    INF754: "Edelweiss Mutual Fund", INF843: "Edelweiss Mutual Fund",
    INF090: "Franklin Templeton Mutual Fund", INF179: "HDFC Mutual Fund",
    INF917: "HSBC Mutual Fund", INF109: "ICICI Prudential Mutual Fund",
    INF205: "Invesco Mutual Fund", INF174: "Kotak Mahindra Mutual Fund",
    INF767: "LIC Mutual Fund", INF582: "Mahindra Manulife Mutual Fund",
    INF769: "Mirae Asset Mutual Fund", INF247: "Motilal Oswal Mutual Fund",
    INF204: "Nippon India Mutual Fund", INF879: "PPFAS Mutual Fund",
    INF663: "PGIM India Mutual Fund", INF966: "quant Mutual Fund",
    INF200: "SBI Mutual Fund", INF677: "Sundaram Mutual Fund",
    INF903: "Sundaram Mutual Fund", INF277: "Tata Mutual Fund",
    INF789: "UTI Mutual Fund", INF0J8: "WhiteOak Capital Mutual Fund",
    INF0R8: "Zerodha Mutual Fund", INF0QA: "Bajaj Finserv Mutual Fund",
    INF0K1: "Navi Mutual Fund"
  });

  const deepClone = obj => JSON.parse(JSON.stringify(obj));

  function getSuiteMap(suite) {
    return suite || {
      PortfolioAnalysis: typeof PortfolioAnalysis !== "undefined" ? PortfolioAnalysis : null,
      PortfolioLive: typeof PortfolioLive !== "undefined" ? PortfolioLive : null,
      PortfolioSignals: typeof PortfolioSignals !== "undefined" ? PortfolioSignals : null,
      PortfolioDayTrade: typeof PortfolioDayTrade !== "undefined" ? PortfolioDayTrade : null,
      PortfolioAdvisor: typeof PortfolioAdvisor !== "undefined" ? PortfolioAdvisor : null,
      PortfolioPresenter: typeof PortfolioPresenter !== "undefined" ? PortfolioPresenter : null
    };
  }

  // Agent 1: Preservation & Version Diff
  function snapshotBaseline(suite, goldenHoldings = [], options = {}) {
    const s = getSuiteMap(suite);
    const apiShape = {};
    for (const [modName, mod] of Object.entries(s)) {
      if (!mod) continue;
      apiShape[modName] = { version: mod.version || "unknown", exports: Object.keys(mod).sort() };
    }

    let goldenOutput = null;
    if (s.PortfolioAnalysis && Array.isArray(goldenHoldings) && goldenHoldings.length) {
      const rep = s.PortfolioAnalysis.analyze(goldenHoldings, options);
      goldenOutput = {
        topLevelKeys: Object.keys(rep).sort(),
        summaryKeys: Object.keys(rep.summary || {}).sort(),
        holdingsCount: rep.summary.holdingsCount,
        currentValue: rep.summary.currentValue,
        investedValue: rep.summary.investedValue,
        unrealisedGain: rep.summary.unrealisedGain,
        xirrPct: rep.summary.xirrPct
      };
    }

    return { capturedAt: new Date().toISOString(), apiShape, goldenOutput };
  }

  function preservationDiffAgent(previousBaseline, currentSuite, goldenHoldings = [], options = {}) {
    const current = snapshotBaseline(currentSuite, goldenHoldings, options);
    const breakingChanges = [];
    const additions = [];
    const regressions = [];

    if (previousBaseline && previousBaseline.apiShape) {
      for (const [modName, prevMod] of Object.entries(previousBaseline.apiShape)) {
        const curMod = current.apiShape[modName];
        if (!curMod) {
          breakingChanges.push({ module: modName, issue: `Module "${modName}" was removed.` });
          continue;
        }
        const curSet = new Set(curMod.exports);
        const prevSet = new Set(prevMod.exports);
        prevMod.exports.forEach(fn => {
          if (!curSet.has(fn)) breakingChanges.push({ module: modName, issue: `Exported method/key "${fn}" was removed (breaking change).` });
        });
        curMod.exports.forEach(fn => {
          if (!prevSet.has(fn)) additions.push({ module: modName, added: fn, note: "Non-breaking addition." });
        });
      }
      for (const modName of Object.keys(current.apiShape)) {
        if (!previousBaseline.apiShape[modName]) {
          additions.push({ module: modName, added: "NEW_MODULE", note: "New non-breaking module added." });
        }
      }

      const pG = previousBaseline.goldenOutput;
      const cG = current.goldenOutput;
      if (pG && cG) {
        const curTop = new Set(cG.topLevelKeys);
        pG.topLevelKeys.forEach(k => {
          if (!curTop.has(k)) breakingChanges.push({ module: "PortfolioAnalysis", issue: `Report top-level key "${k}" disappeared.` });
        });
        const curSum = new Set(cG.summaryKeys);
        pG.summaryKeys.forEach(k => {
          if (!curSum.has(k)) breakingChanges.push({ module: "PortfolioAnalysis", issue: `Report summary key "${k}" disappeared.` });
        });
        if (pG.currentValue != null && cG.currentValue != null && Math.abs(pG.currentValue - cG.currentValue) > 1) {
          regressions.push({ field: "currentValue", previous: pG.currentValue, current: cG.currentValue, delta: +(cG.currentValue - pG.currentValue).toFixed(2) });
        }
        if (pG.investedValue != null && cG.investedValue != null && Math.abs(pG.investedValue - cG.investedValue) > 1) {
          regressions.push({ field: "investedValue", previous: pG.investedValue, current: cG.investedValue, delta: +(cG.investedValue - pG.investedValue).toFixed(2) });
        }
      }
    }

    const s = getSuiteMap(currentSuite);
    const upgradeBacklog = [];
    if (s.PortfolioLive && typeof s.PortfolioLive.parseAmfi === "function") {
      const p8 = s.PortfolioLive.parseAmfi(AMFI_SAMPLE_8COL);
      if (!p8 || p8.rows === 0) {
        upgradeBacklog.push({ priority: "CRITICAL", module: "PortfolioLive", upgrade: "Support AMFI Aug-2026 8-column NAVAll.txt format.", breaksExisting: false });
      }
    }
    if (s.PortfolioAnalysis && typeof s.PortfolioAnalysis.inferCategory === "function") {
      if (s.PortfolioAnalysis.inferCategory("Axis Multi-Asset Omni FOF") === "unknown") {
        upgradeBacklog.push({ priority: "HIGH", module: "PortfolioAnalysis", upgrade: "Match hyphenated 'Multi-Asset' in CATEGORY_RULES.", breaksExisting: false });
      }
      if (s.PortfolioAnalysis.inferCategory("ICICI Prudential Value Fund") === "unknown") {
        upgradeBacklog.push({ priority: "HIGH", module: "PortfolioAnalysis", upgrade: "Add Value / Contra / Dividend Yield equity category.", breaksExisting: false });
      }
      if (s.PortfolioAnalysis.inferCategory("HDFC Life Cycle Fund 2045") === "unknown") {
        upgradeBacklog.push({ priority: "MEDIUM", module: "PortfolioAnalysis", upgrade: "Add SEBI 2026 'Life Cycle Fund' category.", breaksExisting: false });
      }
    }

    return {
      agent: "PreservationDiffAgent",
      safeToRelease: breakingChanges.length === 0 && regressions.length === 0,
      breakingChanges,
      regressions,
      additions,
      upgradeBacklog,
      currentSnapshot: current
    };
  }

  // Agent 2: Error Finder / QA Auditor
  function errorFinderAgent(rawHoldings = [], options = {}, suite) {
    const s = getSuiteMap(suite);
    const Core = s.PortfolioAnalysis;
    const errors = [];
    const addErr = (severity, code, scope, message, fixable = false, meta = {}) =>
      errors.push({ severity, code, scope, message, fixable, ...meta });

    // A. Engine parser & DayTrade self-checks
    if (s.PortfolioLive && typeof s.PortfolioLive.parseAmfi === "function") {
      const r6 = s.PortfolioLive.parseAmfi(AMFI_SAMPLE_6COL);
      const r8 = s.PortfolioLive.parseAmfi(AMFI_SAMPLE_8COL);
      if (!r6 || r6.rows !== 1) addErr("HIGH", "AMFI_6COL_BROKEN", "PortfolioLive.parseAmfi", "Legacy 6-column AMFI parser failed.", false);
      if (!r8 || r8.rows !== 1) addErr("CRITICAL", "AMFI_8COL_UNSUPPORTED", "PortfolioLive.parseAmfi", "AMFI Aug-2026 8-column NAVAll.txt format is not parsed.", false);
    }
    if (s.PortfolioDayTrade && typeof s.PortfolioDayTrade.estimateIndiaCharges === "function") {
      const est = s.PortfolioDayTrade.estimateIndiaCharges(1000, 1010, 100, "INTRADAY");
      if (!(est > 0)) addErr("HIGH", "INDIA_CHARGES_BROKEN", "PortfolioDayTrade", "India 2026 charge estimator returned <= 0.", false);
    }

    // B. Input / OCR anomaly checks
    if (!Array.isArray(rawHoldings)) {
      addErr("CRITICAL", "INVALID_INPUT", "Input", "Holdings must be an array.", false);
      return { agent: "ErrorFinderAgent", passed: false, errorCount: errors.length, errors };
    }

    rawHoldings.forEach((raw, idx) => {
      const h = raw || {};
      const name = String(h.name || h.schemeName || h.scheme || "").trim();
      const folio = String(h.folio || "").trim().toUpperCase();
      const isin = String(h.isin || "").trim().toUpperCase();

      if (/^(?:grand\s+|sub\s*-?\s*)?(?:total|summary)\b/i.test(name) && !isin && !(Number(h.units) > 0)) {
        addErr("CRITICAL", "SCRAPED_TOTAL_ROW", `Row ${idx}`, `Row "${name}" looks like a CAS footer Total row.`, true, { index: idx });
        return;
      }
      if ((!isin && /IN[A-Z0-9]{10}$/.test(folio)) || (isin && !/^IN[A-Z0-9]{10}$/.test(isin) && /IN[A-Z0-9]{10}$/.test(isin))) {
        addErr("HIGH", "COLLIDED_FOLIO_ISIN", `Row ${idx}`, `Folio and ISIN are merged ("${folio || isin}").`, true, { index: idx });
      }
      if (isin && /^IN[A-Z0-9]{10}$/.test(isin) && Core && !Core.isinChecksumValid(isin)) {
        addErr("HIGH", "ISIN_CHECKSUM_FAIL", `Row ${idx}`, `ISIN "${isin}" (${name}) fails ISO-6166 check digit.`, false, { index: idx, isin });
      }
      const prefix = isin.slice(0, 6);
      if (!h.amc && EXTENDED_ISIN_AMC[prefix]) {
        addErr("LOW", "AMC_MISSING_RESOLVABLE", `Row ${idx}`, `AMC blank for "${name}", resolvable via ISIN prefix ${prefix}.`, true, { index: idx });
      }
    });

    // C. Run engine & verify mathematical invariants
    let report = null;
    if (Core && rawHoldings.length) {
      report = Core.analyze(rawHoldings, options);

      const weightSum = (report.holdings || []).reduce((acc, x) => acc + (x.weightPct || 0), 0);
      if (report.holdings.length && Math.abs(weightSum - 100) > 0.5) {
        addErr("HIGH", "WEIGHT_SUM_DRIFT", "PortfolioAnalysis", `Holding weights sum to ${weightSum.toFixed(2)}% instead of ~100%.`, false);
      }

      const sum = report.summary || {};
      if (sum.currentValue != null && sum.investedValue != null && sum.investedCoveragePct === 100 && sum.unrealisedGain != null) {
        const expectedGain = +(sum.currentValue - sum.investedValue).toFixed(2);
        if (Math.abs(expectedGain - sum.unrealisedGain) > 1) {
          addErr("CRITICAL", "GAIN_MATH_MISMATCH", "PortfolioAnalysis", `currentValue - investedValue (${expectedGain}) != unrealisedGain (${sum.unrealisedGain}).`, false);
        }
      }

      (report.holdings || []).forEach(h => {
        if (h.category === "unknown") {
          const fixable = /multi[\s-]*asset|\bvalue\b|\bcontra\b|dividend\s*yield|life\s*cycle/i.test(h.name || "");
          addErr("MEDIUM", "CATEGORY_UNKNOWN", h.name, `"${h.name}" fell through to "unknown" category.`, fixable, { id: h.id });
        }
      });

      (report.agents.dataIntegrity.rejected || []).forEach(r => {
        addErr("HIGH", "ROW_REJECTED", r.name || `Row ${r.index}`, `Rejected: ${(r.errors || []).join(" ")}`, false, { index: r.index });
      });

      // D. Transaction-ledger audit: independently surface incomplete ledgers.
      // The core engine already excludes these ledgers from FIFO cost and XIRR;
      // Guardian makes the reason explicit so a clean-looking summary cannot hide it.
      (report.holdings || []).forEach(h => {
        if (h.ledgerStatus === "INCOMPLETE") {
          addErr("HIGH", "TRANSACTION_LEDGER_INCOMPLETE", h.name || h.id,
            "Transaction history failed FIFO reconciliation. Transactions are excluded from cost and XIRR; verify dates, units, purchase amounts and redemption quantities.",
            false, { id: h.id, ledgerStatus: h.ledgerStatus });
        } else if (h.ledgerStatus === "UNITS_MISMATCH") {
          addErr("HIGH", "TRANSACTION_LEDGER_UNITS_MISMATCH", h.name || h.id,
            "Units reconstructed from transactions do not match the reported holding units. Transaction history is excluded from cost and XIRR.",
            false, { id: h.id, ledgerStatus: h.ledgerStatus });
        } else if (h.ledgerStatus === "UNVERIFIED") {
          addErr("MEDIUM", "TRANSACTION_LEDGER_UNVERIFIED", h.name || h.id,
            "Transaction history cannot be reconciled without a reliable closing unit balance. FIFO cost and XIRR are not verified.",
            false, { id: h.id, ledgerStatus: h.ledgerStatus });
        }
      });
    }

    const sevOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    errors.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

    return {
      agent: "ErrorFinderAgent",
      passed: errors.filter(e => e.severity === "CRITICAL" || e.severity === "HIGH").length === 0,
      errorCount: errors.length,
      countsBySeverity: {
        CRITICAL: errors.filter(e => e.severity === "CRITICAL").length,
        HIGH: errors.filter(e => e.severity === "HIGH").length,
        MEDIUM: errors.filter(e => e.severity === "MEDIUM").length,
        LOW: errors.filter(e => e.severity === "LOW").length
      },
      errors,
      report
    };
  }

  // Agent 3: Auto-Fixer & Verifier
  function autoFixerAgent(rawHoldings = [], options = {}, suite, previousBaseline = null) {
    const beforeAudit = errorFinderAgent(rawHoldings, options, suite);
    const appliedFixes = [];
    const codePatchesRequired = [];

    const cleaned = [];
    (Array.isArray(rawHoldings) ? rawHoldings : []).forEach((orig, idx) => {
      const h = deepClone(orig || {});
      const name = String(h.name || h.schemeName || h.scheme || "").trim();
      let folio = String(h.folio || "").trim().toUpperCase().replace(/\s+/g, "");
      let isin = String(h.isin || "").trim().toUpperCase();

      if (/^(?:grand\s+|sub\s*-?\s*)?(?:total|summary)\b/i.test(name) && !isin && !(Number(h.units) > 0)) {
        appliedFixes.push({ row: idx, code: "REMOVED_TOTAL_ROW", detail: `Removed CAS footer row "${name}".` });
        return;
      }

      if (!isin && /IN[A-Z0-9]{10}$/.test(folio)) {
        const m = folio.match(/(IN[A-Z0-9]{10})$/);
        isin = m[1];
        folio = folio.slice(0, -12).replace(/[-/]+$/, "");
        h.folio = folio; h.isin = isin;
        appliedFixes.push({ row: idx, code: "SPLIT_FOLIO_ISIN", detail: `Separated collided folio "${folio}" and ISIN "${isin}".` });
      } else if (isin && !/^IN[A-Z0-9]{10}$/.test(isin) && /IN[A-Z0-9]{10}$/.test(isin)) {
        const m = isin.match(/(IN[A-Z0-9]{10})$/);
        if (!folio) h.folio = isin.slice(0, -12).replace(/[-/]+$/, "");
        h.isin = m[1]; isin = m[1];
        appliedFixes.push({ row: idx, code: "SPLIT_FOLIO_ISIN", detail: `Extracted clean ISIN "${isin}" from collided field.` });
      }

      const prefix = isin.slice(0, 6);
      if (!h.amc && EXTENDED_ISIN_AMC[prefix]) {
        h.amc = EXTENDED_ISIN_AMC[prefix];
        appliedFixes.push({ row: idx, code: "BACKFILLED_AMC", detail: `Set AMC to "${h.amc}" from ISIN prefix ${prefix}.` });
      }

      if (!h.category) {
        const cleanName = name.replace(/\(\s*(?:formerly(?:\s+known\s+as)?|erstwhile)\b[^)]*\)/gi, " ");
        if (/multi[\s-]*asset|life\s*cycle/i.test(cleanName)) {
          h.category = "hybrid";
          appliedFixes.push({ row: idx, code: "FIXED_CATEGORY", detail: `Assigned "hybrid" to "${name}".` });
        } else if (/\bvalue\b|\bcontra\b|dividend\s*yield/i.test(cleanName)) {
          h.category = "value";
          appliedFixes.push({ row: idx, code: "FIXED_CATEGORY", detail: `Assigned "value" to "${name}".` });
        }
      }

      cleaned.push(h);
    });

    beforeAudit.errors.forEach(e => {
      if (e.code === "AMFI_8COL_UNSUPPORTED") {
        codePatchesRequired.push({
          module: "PortfolioLive.parseAmfi",
          reason: e.message,
          patch: "Read NAV and Date from the last two columns: f[f.length - 2] and f[f.length - 1]."
        });
      }
    });

    const afterAudit = errorFinderAgent(cleaned, options, suite);
    const diffCheck = previousBaseline
      ? preservationDiffAgent(previousBaseline, suite, cleaned, options)
      : null;

    return {
      agent: "AutoFixerAgent",
      fixedHoldings: cleaned,
      appliedFixes,
      codePatchesRequired,
      verification: {
        errorsBefore: beforeAudit.errorCount,
        errorsAfter: afterAudit.errorCount,
        resolvedCount: Math.max(0, beforeAudit.errorCount - afterAudit.errorCount),
        remainingErrors: afterAudit.errors,
        noRegressions: diffCheck ? diffCheck.safeToRelease : true
      },
      cleanReport: afterAudit.report,
      diffCheck
    };
  }

  function runPipeline(rawHoldings, options = {}, previousBaseline = null, suite = null) {
    const diff = preservationDiffAgent(previousBaseline, suite, rawHoldings, options);
    const audit = errorFinderAgent(rawHoldings, options, suite);
    const fixed = autoFixerAgent(rawHoldings, options, suite, previousBaseline);
    return {
      version: VERSION,
      agent1_preservationDiff: diff,
      agent2_errorFinder: audit,
      agent3_autoFixer: fixed
    };
  }

  return Object.freeze({
    version: VERSION,
    snapshotBaseline,
    preservationDiffAgent,
    errorFinderAgent,
    autoFixerAgent,
    runPipeline
  });
})();


// ############ PART 7: PortfolioPresenter (Client & Wealth-Firm Website Layer) ############
const PortfolioPresenter = (() => {
  const VERSION = "1.1.0";

  const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

  function formatINR(val, opts = {}) {
    if (val === null || val === undefined || !Number.isFinite(val)) return "—";
    const sign = val < 0 ? "-" : (opts.signed && val > 0 ? "+" : "");
    const abs = Math.abs(val);
    if (opts.compact) {
      if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
      if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} Lakh`;
    }
    const d = opts.decimals ?? (abs >= 1000 ? 0 : 2);
    return `${sign}₹${abs.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  }

  function formatPct(val, opts = {}) {
    if (val === null || val === undefined || !Number.isFinite(val)) return "—";
    const sign = val > 0 && opts.signed ? "+" : "";
    return `${sign}${Number(val).toFixed(opts.decimals ?? 1)}%`;
  }

  const OVERALL_BADGE = {
    HEALTHY:         { label: "On Track", tone: "green" },
    NEEDS_ATTENTION: { label: "Needs Adviser Review", tone: "amber" },
    NEEDS_ACTION:    { label: "Adviser Review Recommended", tone: "red" }
  };

  const VERDICT_BADGE = {
    KEEP:                     { label: "Keep", tone: "green" },
    WATCH:                    { label: "Hold — Adviser Review", tone: "amber" },
    REDUCE_OR_EXIT_CANDIDATE: { label: "Adviser Review / Trim", tone: "red" }
  };

  const NEW_MONEY_BADGE = {
    YES:         { label: "Suitable for Fresh Allocation", tone: "green" },
    STAGGER_SIP: { label: "Stagger via SIP", tone: "amber" },
    NEUTRAL:     { label: "Add Only to Maintain Mix", tone: "slate" },
    NO:          { label: "Pause Fresh Allocation", tone: "red" }
  };

  const FLAG_ENGLISH = {
    REGULAR_PLAN:                "Regular plan includes distributor trail commission (Direct plan has a lower expense ratio).",
    LAGS_BENCHMARK:              "Has trailed its benchmark index over the tracked period.",
    NEGATIVE_AFTER_1Y:           "Still in a loss after holding for more than a year.",
    NEGATIVE_XIRR:               "Annualised return (XIRR) is currently negative.",
    DEEP_DRAWDOWN:               "Experienced a steep historical fall (>35%) during market drops.",
    HIGH_EXPENSE_RATIO:          "Annual fund fee is higher than typical peers in its category.",
    SINGLE_SCHEME_CONCENTRATION: "Makes up over 25% of the total portfolio.",
    TINY_POSITION:               "Under 2% of the portfolio — too small to meaningfully impact overall returns.",
    FOLIO_FRAGMENTATION:         "Split across 3+ folios — can be merged into one folio for cleaner tracking.",
    SATELLITE_OVER_LIMIT:        "Small-cap/thematic allocation exceeds the target risk profile limit.",
    OVERLAP_WITH_STRONGER_FUND:  "Holds many of the same stocks as a stronger fund already owned.",
    TECHNICAL_DOWNTREND:         "Currently trading below its long-term 200-day average.",
    TECHNICAL_OVERBOUGHT:        "Recently rallied sharply; consider staggering fresh inflows via SIP.",
    TECHNICAL_LEADER:            "Strong upward momentum compared to other funds in the portfolio.",
    BEATS_BENCHMARK:             "Outperforming its benchmark index.",
    STRONG_LONG_TERM_XIRR:       "Strong annualised return over 3+ years."
  };

  function humanTrend(ts) {
    if (!ts) return { label: "Price History Needed", tone: "slate" };
    if (ts.trend === "UPTREND" && ts.condition === "OVERBOUGHT") return { label: "Uptrend (Stretched — Prefer SIP)", tone: "amber" };
    if (ts.trend === "UPTREND") return { label: "Uptrend", tone: "green" };
    if (ts.trend === "DOWNTREND") return { label: "Weak Trend", tone: "red" };
    if (ts.condition === "OVERSOLD") return { label: "Oversold / Pullback", tone: "amber" };
    return { label: "Sideways", tone: "slate" };
  }

  function consolidateHoldingsForView(holdings) {
    const map = new Map();
    const total = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);
    holdings.forEach(h => {
      const key = h.isin || String(h.name || h.id).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!map.has(key)) {
        map.set(key, {
          key, id: h.id, isin: h.isin, name: h.name, amc: h.amc,
          category: h.category, categoryLabel: h.categoryLabel, assetClass: h.assetClass,
          plan: h.plan, currentValue: 0, investedValue: 0, hasCost: false,
          xirrPct: h.xirrPct, folios: [], flagMap: new Map(), rawFolios: []
        });
      }
      const g = map.get(key);
      g.currentValue += h.currentValue || 0;
      if (h.investedValue != null) { g.investedValue += h.investedValue; g.hasCost = true; }
      if (h.folio) g.folios.push(h.folio);
      (h.flags || []).forEach(f => { if (!g.flagMap.has(f.code)) g.flagMap.set(f.code, f); });
      g.rawFolios.push(h);
    });

    return [...map.values()].map(g => {
      const invested = g.hasCost ? round(g.investedValue) : null;
      const current = round(g.currentValue);
      const gain = invested != null ? round(current - invested) : null;
      const retPct = invested > 0 ? round((gain / invested) * 100) : null;
      return {
        ...g,
        currentValue: current,
        investedValue: invested,
        unrealisedGain: gain,
        absoluteReturnPct: retPct,
        weightPct: total > 0 ? round((current / total) * 100) : 0,
        folioCount: g.rawFolios.length,
        flags: [...g.flagMap.values()]
      };
    }).sort((a, b) => b.currentValue - a.currentValue);
  }

  function buildTaxAndExitLoadCard(holdings) {
    let totalLots = 0;
    let over1YVal = 0, under1YVal = 0, over2YVal = 0;
    let exitLoadFreeVal = 0, withinExitLoadVal = 0, exitLoadTrackedLots = 0;
    let coveredVal = 0;
    const totalVal = holdings.reduce((s, h) => s + (h.currentValue || 0), 0);

    holdings.forEach(h => {
      if (!Array.isArray(h.lots) || !h.lots.length) return;
      coveredVal += h.currentValue || 0;
      h.lots.forEach(l => {
        totalLots++;
        const v = Number(l.currentValue) || 0;
        if (l.daysHeld != null) {
          if (l.daysHeld > 365) over1YVal += v;
          else under1YVal += v;
          if (l.daysHeld > 730) over2YVal += v;
        }
        if (l.exitLoadWindowOpen === false) { exitLoadFreeVal += v; exitLoadTrackedLots++; }
        else if (l.exitLoadWindowOpen === true) { withinExitLoadVal += v; exitLoadTrackedLots++; }
      });
    });

    if (totalLots === 0) {
      return {
        available: false,
        title: "Holding Period & Exit-Load Readiness",
        message: "Upload a Detailed CAS (with purchase dates) to calculate FIFO holding periods (>1Y / <=1Y) and exit-load free units before redeeming.",
        raw: { totalLots: 0, coveragePct: 0 }
      };
    }

    return {
      available: true,
      title: "Holding Period & Exit-Load Readiness",
      coverageText: `${formatPct(totalVal > 0 ? (coveredVal / totalVal) * 100 : 0)} of portfolio covered by FIFO lots`,
      heldOver1YearText: formatINR(over1YVal, { compact: true }),
      heldUnder1YearText: formatINR(under1YVal, { compact: true }),
      heldOver2YearsText: formatINR(over2YVal, { compact: true }),
      exitLoadFreeText: exitLoadTrackedLots > 0 ? formatINR(exitLoadFreeVal, { compact: true }) : "Supply scheme exitLoadDays to check",
      withinExitLoadText: exitLoadTrackedLots > 0 ? formatINR(withinExitLoadVal, { compact: true }) : "—",
      note: "Holding periods are based on FIFO transaction lots. Apply current Income Tax rules (equity vs. debt/gold/FOF holding-period thresholds) and scheme-specific exit-load terms before redeeming.",
      raw: {
        totalLots,
        coveragePct: totalVal > 0 ? round((coveredVal / totalVal) * 100) : 0,
        heldOver1YearValue: round(over1YVal),
        heldUnder1YearValue: round(under1YVal),
        heldOver2YearsValue: round(over2YVal),
        exitLoadFreeValue: exitLoadTrackedLots > 0 ? round(exitLoadFreeVal) : null,
        withinExitLoadValue: exitLoadTrackedLots > 0 ? round(withinExitLoadVal) : null
      }
    };
  }

  function buildComplianceFooter(options = {}, firmMode = "RIA") {
    const c = options.compliance && typeof options.compliance === "object" ? options.compliance : {};
    const regType = c.registrationType || (firmMode === "MFD" ? "AMFI Registered Mutual Fund Distributor (MFD)" : "SEBI Registered Investment Adviser (RIA)");
    const reviewed = Boolean(c.reviewedBy && c.reviewedAt);
    return {
      firmMode,
      firmName: c.firmName || "Aarya Consultants",
      registrationType: regType,
      registrationNumber: c.registrationNumber || (firmMode === "MFD" ? "ARN — Configure before client issue" : "SEBI Reg. No. — Configure before client issue"),
      euin: firmMode === "MFD" ? (c.euin || "EUIN — Configure before client issue") : null,
      signOff: {
        status: reviewed ? "REVIEWED_BY_ADVISER" : "PENDING_ADVISER_SIGN_OFF",
        label: reviewed ? `Reviewed by ${c.reviewedBy} on ${c.reviewedAt}` : "Draft Analytical Summary — Pending Adviser Sign-Off",
        reviewedBy: c.reviewedBy || null,
        reviewedAt: c.reviewedAt || null
      },
      toolDisclosure: "Generated locally via deterministic rule-based calculations on client-supplied data. No client folios or Rupee balances were transmitted to third-party servers.",
      grievanceLinks: {
        scores: "https://scores.sebi.gov.in/",
        smartOdr: "https://smartodr.in/"
      },
      statutoryDisclaimer: "Mutual Fund investments are subject to market risks, read all scheme related documents carefully. Past performance is not indicative of future returns. Registration granted by SEBI/AMFI does not guarantee performance or assure returns."
    };
  }

  function toWebView(report, advice = null, signals = null, options = {}) {
    if (!report || !report.summary) {
      return { available: false, reason: "Pass the report from PortfolioAnalysis.analyze()." };
    }
    const firmMode = String(options.firmMode || (advice && advice.firmMode) || report.firmMode || "RIA").toUpperCase() === "MFD" ? "MFD" : "RIA";
    const s = report.summary;
    const grouped = consolidateHoldingsForView(report.holdings || []);
    const uniqueCount = grouped.length;
    const folioCount = s.holdingsCount || 0;

    const regVal = grouped
      .filter(h => h.plan === "REGULAR" || h.plan === "REGULAR_IMPLIED")
      .reduce((acc, h) => acc + (h.currentValue || 0), 0);
    const dragLow = regVal > 0 ? Math.round(regVal * 0.007) : 0;
    const dragHigh = regVal > 0 ? Math.round(regVal * 0.01) : 0;

    const badge = advice && advice.available
      ? (OVERALL_BADGE[advice.overall] || OVERALL_BADGE.NEEDS_ATTENTION)
      : { label: "Summary Ready", tone: "slate" };

    const headlineParts = [];
    if (s.absoluteReturnPct != null) {
      headlineParts.push(s.absoluteReturnPct >= 0
        ? `Portfolio is up ${formatPct(s.absoluteReturnPct)} overall`
        : `Portfolio is currently down ${formatPct(Math.abs(s.absoluteReturnPct))}`);
    }
    if (uniqueCount > 12) headlineParts.push(`spread across ${uniqueCount} funds (${folioCount} folios)`);
    if (firmMode !== "MFD" && regVal > 0 && s.currentValue > 0 && regVal / s.currentValue >= 0.5) {
      headlineParts.push(`with Regular plans costing an estimated ${formatINR(dragLow, { compact: true })}–${formatINR(dragHigh, { compact: true })}/yr in commissions`);
    }

    const header = {
      badge,
      title: "Portfolio Health Snapshot",
      takeaway: headlineParts.length ? `${headlineParts.join(", ")}.` : "Portfolio analysis complete.",
      asOfDate: s.valuationDate,
      holdingsLabel: folioCount > uniqueCount
        ? `${uniqueCount} Unique Funds (${folioCount} Folios)`
        : `${uniqueCount} Funds`
    };

    const kpiCards = [
      {
        id: "invested", label: "Total Invested",
        value: formatINR(s.investedValue, { compact: true }),
        exact: formatINR(s.investedValue, { decimals: 2 }),
        subtext: s.investedCoveragePct < 100 ? `Known for ${formatPct(s.investedCoveragePct)} of portfolio` : "100% cost verified",
        tone: "neutral"
      },
      {
        id: "current", label: "Current Value",
        value: formatINR(s.currentValue, { compact: true }),
        exact: formatINR(s.currentValue, { decimals: 2 }),
        subtext: `As of ${s.valuationDate || "latest NAV"}`,
        tone: "neutral"
      },
      {
        id: "gain", label: "Total Profit / Loss",
        value: formatINR(s.unrealisedGain, { compact: true, signed: true }),
        exact: formatINR(s.unrealisedGain, { decimals: 2, signed: true }),
        subtext: s.absoluteReturnPct != null ? `${formatPct(s.absoluteReturnPct, { signed: true })} absolute return` : "Cost data needed",
        tone: s.unrealisedGain == null ? "neutral" : (s.unrealisedGain >= 0 ? "green" : "red")
      },
      {
        id: "xirr", label: "Annualised Return (XIRR)",
        value: s.xirrPct != null ? formatPct(s.xirrPct) : "Not Available",
        exact: s.xirrPct != null ? `${s.xirrPct}% p.a.` : null,
        subtext: s.xirrPct != null ? `Covers ${formatPct(s.xirrCoveragePct)} of value` : "Upload detailed CAS (with dates) to compute",
        tone: s.xirrPct == null ? "slate" : (s.xirrPct >= 12 ? "green" : s.xirrPct >= 6 ? "amber" : "red")
      }
    ];

    if (firmMode !== "MFD" && regVal > 0) {
      kpiCards.push({
        id: "commissionDrag", label: "Est. Regular Plan Cost Drag",
        value: `${formatINR(dragLow, { compact: true })} – ${formatINR(dragHigh, { compact: true })}/yr`,
        exact: `${formatINR(dragLow)} to ${formatINR(dragHigh)} per year`,
        subtext: `${formatPct((regVal / s.currentValue) * 100)} of portfolio is in Regular plans (est. 0.7%–1.0% p.a.)`,
        tone: "amber"
      });
    }

    const assetMix = advice && advice.available && advice.allocation
      ? advice.allocation.buckets.map(b => {
          const name = b.bucket.charAt(0).toUpperCase() + b.bucket.slice(1);
          const statusLabel = b.status === "ON_TARGET" ? "On Track" : b.status === "OVERWEIGHT" ? "High" : "Low";
          const tone = b.status === "ON_TARGET" ? "green" : "amber";
          const helper = b.status === "ON_TARGET"
            ? `Close to the ${b.targetPct}% target.`
            : b.status === "OVERWEIGHT"
              ? `${Math.abs(b.gapPct).toFixed(1)}% above the ${b.targetPct}% target.`
              : `${Math.abs(b.gapPct).toFixed(1)}% below the ${b.targetPct}% target.`;
          return { bucket: b.bucket, label: name, actualPct: b.actualPct, targetPct: b.targetPct, statusLabel, tone, helper };
        })
      : (report.agents.portfolioIntelligence.allocation.byAssetClass || []).map(a => ({
          bucket: a.key.toLowerCase(), label: a.label, actualPct: a.weightPct, targetPct: null,
          statusLabel: "Actual", tone: "slate", helper: formatINR(a.value, { compact: true })
        }));

    const topActions = [];
    if (advice && advice.available) {
      advice.allocation.buckets.forEach(b => {
        if (b.status === "OVERWEIGHT") {
          topActions.push({
            priority: "HIGH", tone: "red", title: `Rebalance ${b.bucket.toUpperCase()} with new inflows`,
            detail: `${b.bucket.toUpperCase()} is at ${b.actualPct}% vs. the ${b.targetPct}% target. Direct fresh inflows to underweight buckets first to minimise redemption tax.`
          });
        } else if (b.status === "UNDERWEIGHT") {
          topActions.push({
            priority: "HIGH", tone: "amber", title: `Build ${b.bucket.toUpperCase()} allocation`,
            detail: `${b.bucket.toUpperCase()} is at ${b.actualPct}% vs. the ${b.targetPct}% target. Route upcoming SIPs or fresh investments here.`
          });
        }
      });
    }
    if (uniqueCount > 12) {
      topActions.push({
        priority: "HIGH", tone: "amber", title: `Consolidate ${uniqueCount} funds into a tighter core`,
        detail: `Holding ${uniqueCount} schemes across ${folioCount} folios increases overlap and tracking effort. Focus future SIPs into 5–8 core funds.`
      });
    }
    if (firmMode !== "MFD" && regVal > 0) {
      topActions.push({
        priority: "MEDIUM", tone: "amber", title: "Review routing new SIPs to Direct plans",
        detail: `Regular plans carry an estimated ~${formatINR(dragLow, { compact: true })}–${formatINR(dragHigh, { compact: true })}/year in trail commissions. Check exit load and capital-gains tax before switching existing units.`
      });
    }
    if (advice && advice.consolidation && advice.consolidation.length) {
      advice.consolidation.slice(0, 2).forEach(c => {
        topActions.push({
          priority: "MEDIUM", tone: "amber", title: `Reduce scheme overlap (${c.overlapPct}% shared stocks)`,
          detail: `Review pausing fresh inflows into ${c.mergeAway} and routing future allocation to ${c.keep}.`
        });
      });
    }

    let newMoneyCard = null;
    if (advice && advice.newMoneyPlan) {
      const p = advice.newMoneyPlan;
      newMoneyCard = {
        totalText: formatINR(p.amount),
        split: [
          { label: "Equity", amountText: formatINR(p.splitByAssetClass.equity), amount: p.splitByAssetClass.equity },
          { label: "Debt",   amountText: formatINR(p.splitByAssetClass.debt),   amount: p.splitByAssetClass.debt },
          { label: "Gold",   amountText: formatINR(p.splitByAssetClass.gold),   amount: p.splitByAssetClass.gold }
        ].filter(x => x.amount > 0),
        putHere: p.preferredFunds,
        sipOnly: p.staggerOrWait || [],
        skip: p.avoid,
        note: p.note
      };
    }

    const verdictByKey = new Map();
    if (advice && Array.isArray(advice.holdingVerdicts)) {
      advice.holdingVerdicts.forEach(v => {
        if (v.isin) verdictByKey.set(v.isin, v);
        verdictByKey.set(v.id, v);
        verdictByKey.set(String(v.name || "").toUpperCase(), v);
      });
    }
    const sigById = signals && signals.byId ? signals.byId : {};

    const fundTable = grouped.map(g => {
      const v = verdictByKey.get(g.isin) || verdictByKey.get(g.id) || verdictByKey.get(String(g.name || "").toUpperCase()) || null;
      const sig = sigById[g.id] || null;
      const ts = (v && v.technicalSignal) || (sig && sig.available ? sig.regime : null);
      const codes = new Set([
        ...g.flags.map(f => f.code),
        ...((v && v.evidence) || []).map(e => e.code)
      ]);
      if (firmMode === "MFD") codes.delete("REGULAR_PLAN");
      const plainReasons = [...codes].map(c => FLAG_ENGLISH[c]).filter(Boolean);

      return {
        id: g.id,
        isin: g.isin,
        name: g.name,
        amc: g.amc || "—",
        category: g.categoryLabel,
        planLabel: g.plan === "DIRECT" ? "Direct" : (g.plan === "REGULAR" || g.plan === "REGULAR_IMPLIED" ? "Regular" : "Verify Plan"),
        folioCount: g.folioCount,
        investedText: formatINR(g.investedValue, { compact: true }),
        currentText: formatINR(g.currentValue, { compact: true }),
        gainText: formatINR(g.unrealisedGain, { compact: true, signed: true }),
        returnPctText: formatPct(g.absoluteReturnPct, { signed: true }),
        weightPctText: formatPct(g.weightPct),
        verdict: v ? (VERDICT_BADGE[v.verdict] || VERDICT_BADGE.WATCH) : { label: "Reviewed", tone: "slate" },
        newMoney: v ? (NEW_MONEY_BADGE[v.addNewMoney] || NEW_MONEY_BADGE.NEUTRAL) : null,
        trend: humanTrend(ts),
        plainReasons: plainReasons.length ? plainReasons : ["No review flags triggered on the supplied data."],
        raw: {
          investedValue: g.investedValue,
          currentValue: g.currentValue,
          unrealisedGain: g.unrealisedGain,
          absoluteReturnPct: g.absoluteReturnPct,
          weightPct: g.weightPct,
          score: v ? v.score : null,
          confidence: v ? v.confidence : null,
          technical: sig,
          folios: g.rawFolios
        }
      };
    });

    const di = report.agents.dataIntegrity;
    const dataHealth = {
      status: di.rejected.length ? "Check Rejected Rows" : "All Numbers Verified",
      tone: di.rejected.length ? "red" : "green",
      rejectedCount: di.rejected.length,
      duplicatesRemoved: di.removedDuplicates.length,
      skippedTotalRows: (di.skippedSummaryRows || []).length
    };

    return {
      available: true,
      version: VERSION,
      firmMode,
      header,
      kpiCards,
      assetMix,
      topActions: topActions.slice(0, options.maxActions || 5),
      newMoneyCard,
      taxAndExitLoadCard: buildTaxAndExitLoadCard(report.holdings || []),
      fundTable,
      dataHealth,
      complianceFooter: buildComplianceFooter(options, firmMode),
      raw: { summary: s, adviceOverall: advice ? advice.overall : null }
    };
  }

  function toTradeWebView(setup = null, sizing = null, journal = null) {
    const out = { available: true, version: VERSION, setupCard: null, sizingCard: null, journalCard: null };

    if (setup && setup.available) {
      out.setupCard = {
        asOf: setup.asOf,
        lastPriceText: formatINR(setup.lastCandle.close, { decimals: 2 }),
        volatilityText: `${formatINR(setup.atr.value, { decimals: 2 })} avg daily move (${formatPct(setup.atr.atrPctOfPrice)})`,
        trend: setup.technical && setup.technical.available ? humanTrend(setup.technical.regime) : { label: "Need 20+ Candles", tone: "slate" },
        vwapText: setup.vwap && setup.vwap.value != null
          ? `${formatINR(setup.vwap.value, { decimals: 2 })} (${setup.vwap.mode === "SESSION_VWAP" ? "Session VWAP" : "Multi-Day VWAP"})`
          : "—",
        keyLevels: {
          support: setup.pivots ? `${formatINR(setup.pivots.s1, { decimals: 2 })} / ${formatINR(setup.pivots.s2, { decimals: 2 })}` : "—",
          resistance: setup.pivots ? `${formatINR(setup.pivots.r1, { decimals: 2 })} / ${formatINR(setup.pivots.r2, { decimals: 2 })}` : "—",
          suggestedLongStop: formatINR(setup.suggestedStops.longStop, { decimals: 2 }),
          trailingStop: setup.chandelierLong && setup.chandelierLong.available ? formatINR(setup.chandelierLong.trailingStop, { decimals: 2 }) : "—"
        },
        raw: setup
      };
    }

    if (sizing && sizing.available) {
      out.sizingCard = {
        side: sizing.side,
        quantityLabel: sizing.lotSize > 1 ? `${sizing.quantity} qty (${sizing.lots} lot${sizing.lots === 1 ? "" : "s"})` : `${sizing.quantity} shares`,
        capitalNeeded: `${formatINR(sizing.positionValue)} (${formatPct(sizing.capitalUsedPct)} of capital)`,
        maxRisk: `${formatINR(sizing.actualRiskAmount)} (${formatPct(sizing.actualRiskPct)} of capital)`,
        entryToStop: `${formatINR(sizing.entryPrice, { decimals: 2 })} → Stop ${formatINR(sizing.stopLoss, { decimals: 2 })}`,
        targets: {
          "1R": formatINR(sizing.targets["1R"], { decimals: 2 }),
          "2R": formatINR(sizing.targets["2R"], { decimals: 2 }),
          "3R": formatINR(sizing.targets["3R"], { decimals: 2 })
        },
        rrText: sizing.riskRewardRatio != null ? `1 : ${sizing.riskRewardRatio}` : "—",
        raw: sizing
      };
    }

    if (journal && journal.available) {
      const edgeBadge = journal.netPnl > 0 && (journal.profitFactor == null || journal.profitFactor >= 1.3)
        ? { label: "Positive Edge", tone: "green" }
        : journal.grossPnl > 0 && journal.netPnl <= 0
          ? { label: "Charges Eating Profit", tone: "amber" }
          : { label: "Negative Edge — Review Rules", tone: "red" };

      out.journalCard = {
        badge: edgeBadge,
        netPnlText: formatINR(journal.netPnl, { signed: true }),
        chargesText: journal.totalCharges != null ? `${formatINR(journal.totalCharges)} in taxes & brokerage` : "—",
        winRateText: `${formatPct(journal.winRatePct)} (${journal.wins}W / ${journal.losses}L)`,
        profitFactorText: journal.profitFactor != null ? String(journal.profitFactor) : "—",
        expectancyText: `${formatINR(journal.expectancyPerTrade, { signed: true })} / trade`,
        maxDrawdownText: journal.maxDrawdownPct != null
          ? `${formatINR(journal.maxEquityDrawdown)} (${formatPct(journal.maxDrawdownPct)})`
          : formatINR(journal.maxEquityDrawdown),
        raw: journal
      };
    }

    return out;
  }

  return Object.freeze({ version: VERSION, toWebView, toTradeWebView, formatINR, formatPct });
})();


// ===================================================
// EXPORTS
// ===================================================
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    PortfolioAnalysis,
    PortfolioLive,
    PortfolioSignals,
    PortfolioDayTrade,
    PortfolioAdvisor,
    PortfolioGuardian,
    PortfolioPresenter
  };
}
if (typeof window !== "undefined") {
  window.PortfolioAnalysis = PortfolioAnalysis;
  window.PortfolioLive = PortfolioLive;
  window.PortfolioSignals = PortfolioSignals;
  window.PortfolioDayTrade = PortfolioDayTrade;
  window.PortfolioAdvisor = PortfolioAdvisor;
  window.PortfolioGuardian = PortfolioGuardian;
  window.PortfolioPresenter = PortfolioPresenter;
}