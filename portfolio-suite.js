/**
   * AARYA CONSULTANTS - PORTFOLIO SUITE v3.6.0 (Single File)
   * Modules (in required dependency order):
   * 1. PortfolioAnalysis v3.6.0 Local MF CAS engine (FIFO, XIRR, risk, overlap)
   * 2. PortfolioLive        v1.1.0 Optional live AMFI (6/8-col) + mfapi.in fetcher
   * 3. PortfolioSignals v1.1.0 Technical indicators, trend regime & momentum
   * 4. PortfolioDayTrade v1.1.0 OHLCV setups, sizing & India-2026 trade journal
   * 5. PortfolioAdvisor v1.2.0 Rule-based allocation & signal-aware verdicts
   * 6. PortfolioGuardian v1.1.0 3-Agent QA (PreservationDiff, ErrorFinder,
  AutoFixer)
   * 7. PortfolioPresenter v1.0.0 Plain-English website cards & INR formatter
   *
   * Not personalised financial advice. Deterministic rule-based output on supplied
  data.
   */
  "use strict";

  // ############ PART 1: PortfolioAnalysis (v3.6.0) ############
  const PortfolioAnalysis = (() => {
    const VERSION = "3.6.0";
    const DAY_MS = 86400000;
    const YEAR_DAYS = 365;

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
       valueTolerancePct: 3, costMismatchPct: 1, staleNavDays: 7,
       maxSingleSchemePct: 25, tinyPositionPct: 2, maxSchemeCount: 12,
       overlapWarnPct: 50, drawdownWarnPct: -35, benchmarkLagPct: -2,
       maxSingleCategoryPct: 50, smallPlusSectoralPct: 35,
       expenseRatioMaxPct: {
         Equity: 2.0, "International Equity": 2.25, Hybrid: 1.75,
         Debt: 1.0, Gold: 1.0, Other: 1.75, Unclassified: 2.0
       }
     });




<PARSED TEXT FOR PAGE: 4 / 51>
  





<PARSED TEXT FOR PAGE: 5 / 51>
       const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
       const isNil = v => v === null || v === undefined || v === "";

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

       const num = v => { const n = parseNumber(v); return Number.isFinite(n) ? n : 0;
  };
       const round = (v, d = 2) => {
         if (v === null || v === undefined || !Number.isFinite(v)) return null;
         const f = 10 ** d;
         const r = Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f;
         return r === 0 ? 0 : r;
       };
       const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);

       function ksum(arr, f = x => x) {
         let s = 0, c = 0;
         for (const item of arr) {
           const y = f(item) - c; const t = s + y; c = (t - s) - y; s = t;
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

       const MONTH3 = {
         jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
         jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11

<PARSED TEXT FOR PAGE: 6 / 51>
  





<PARSED TEXT FOR PAGE: 7 / 51>
    const CATEGORY_RULES = [
      ["elss", /\belss\b|tax\s*saver|tax\s*saving|long\s*term\s*equity/],
      ["gold", /\bgold\b/],
      ["international",
  /nasdaq|s&p\s*500|\bus\b|u\.s\.|global|international|overseas|\bworld\b|emerging\s*
  markets|\bchina\b|\bjapan\b|\beurope\b|\bfang/],
      ["debt", /liquid|overnight|money\s*market|ultra\s*short|low\s*duration|short\s*
  (term|duration)|medium\s*(term|duration)|long\s*
  (term|duration)|gilt|\bbond\b|\bdebt\b|credit\s*risk|floater|floating\s*rate|bankin
  g\s*(&|and)\s*psu|corporate\s*bond|treasury|income\s*fund|g-?
  sec|target\s*maturity|\bsdl\b|constant\s*maturity|fixed\s*maturity|\bfmp\b/],
      ["hybrid",
  /hybrid|balanced|arbitrage|equity\s*savings|dynamic\s*asset|asset\s*allocation|mult
  i[\s-]*asset|life\s*cycle|retirement|children/],
      ["small", /small\s*-?\s*cap|smallcap/],
      ["largemid", /large\s*(&|and)\s*mid|large\s*-?\s*mid/],
      ["mid", /mid\s*-?\s*cap|midcap/],
      ["large", /large\s*-?\s*cap|largecap|blue\s*-?
  \s*chip|nifty\s*50\b|sensex|next\s*50|nifty\s*100/],
      ["flexi", /flexi\s*-?\s*cap|flexicap|multi\s*-?\s*cap|multicap|focused/],
      ["value", /\bvalue\b|\bcontra\b|dividend\s*yield/],
      ["sectoral",
  /bank|pharma|health|technology|\btech\b|digital|infra|consumption|fmcg|\bpsu\b|ener
  gy|power|\bauto\b|manufacturing|financial\s*services|realty|real\s*estate|\bmnc\b|\
  besg\b|thematic|sector|defence|commodit|transport|logistic|innovation|business\s*cy
  cle/],
      ["large", /\bindex\b|\betf\b/]
    ];

    function stripFormerName(text) {
      return String(text || "").replace(/\(\s*(?:formerly(?:\s+known\s+as)?
  |erstwhile)\b[^)]*\)/gi, " ");
    }
    function inferCategory(text) {
      const t = stripFormerName(text).toLowerCase();
      if (!t) return "unknown";
      for (const [key, re] of CATEGORY_RULES) if (re.test(t)) return key;
      return "unknown";
    }
    function resolveCategory(h, inferEnabled) {
      const raw = String(h.category || "").trim().toLowerCase();
      if (raw && hasOwn(CATEGORY_LABELS, raw)) return { category: raw, source:
  "SUPPLIED" };
      if (raw && inferEnabled) {
        const c = inferCategory(raw);
        if (c !== "unknown") return { category: c, source:
  "MAPPED_FROM_CATEGORY_TEXT" };
      }
      if (inferEnabled) {
        const c = inferCategory(h.name);
        if (c !== "unknown") return { category: c, source: "INFERRED_FROM_NAME" };
      }
      return { category: "unknown", source: "NONE" };
    }

     const ISIN_AMC_MAP = Object.freeze({
       INF209: "Aditya Birla Sun Life Mutual Fund", INF846: "Axis Mutual Fund",
       INF194: "Bandhan Mutual Fund", INF955: "Baroda BNP Paribas Mutual Fund",

<PARSED TEXT FOR PAGE: 8 / 51>
  





<PARSED TEXT FOR PAGE: 9 / 51>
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
           if (uniq.length && uniq[uniq.length - 1].t === p.t) uniq[uniq.length - 1] =
  p;
             else uniq.push(p);
           }
           return uniq;
       }

    function returnsFromSeries(series) {
      const s = Array.isArray(series) && series.length && series[0].t !== undefined
        ? series : normalizeSeries(series);
      const out = [];
      for (let i = 1; i < s.length; i++) {
        out.push({ date: s[i].date, startDate: s[i - 1].date, value: s[i].value / s[i
  - 1].value - 1 });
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
         let peak = s[0].value, peakDate = s[0].date, worst = 0;
         let worstPeakDate = s[0].date, troughDate = s[0].date;
         for (const p of s) {
           if (p.value > peak) { peak = p.value; peakDate = p.date; }
           const dd = p.value / peak - 1;
           if (dd < worst) { worst = dd; troughDate = p.date; worstPeakDate = peakDate;
  }
           }
           return {
             maxDrawdownPct: round(worst * 100), peakDate: worstPeakDate,
             troughDate, observations: s.length
           };
       }

<PARSED TEXT FOR PAGE: 10 / 51>
  





<PARSED TEXT FOR PAGE: 11 / 51>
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
             if (windowDays > YEAR_DAYS) r = Math.pow(1 + r, YEAR_DAYS / windowDays) -
  1;
           out.push({ startDate: s[j].date, endDate: s[i].date, returnPct: round(r *
  100) });
         }
      }
      const vals = out.map(x => x.returnPct);
      return {
         windowDays, annualised: windowDays > YEAR_DAYS, count: out.length,
         summary: out.length ? {
           minPct: round(Math.min(...vals)), maxPct: round(Math.max(...vals)),
           medianPct: round(median(vals)), averagePct: round(mean(vals)),
           pctOfWindowsNegative: round((vals.filter(v => v < 0).length / vals.length)
  * 100)
         } : null,
         series: opts.includeSeries ? out : undefined,
         note: out.length ? undefined : "Not enough history for this window."
      };
    }

    function trailingReturns(series) {
      const s = normalizeSeries(series);
      const res = {};
      const periods = [["1M", 30], ["3M", 91], ["6M", 182], ["1Y", 365], ["3Y",
  1095], ["5Y", 1826]];
      if (s.length < 2) return Object.fromEntries(periods.map(([k]) => [k, null]));
      const end = s[s.length - 1];
      for (const [label, days] of periods) {
        const target = end.t - days * DAY_MS;
        let start = null;
        for (let i = s.length - 1; i >= 0; i--) { if (s[i].t <= target) { start =
  s[i]; break; } }
        if (!start || target - start.t > 10 * DAY_MS) { res[label] = null; continue;
  }
        const r = end.value / start.value - 1;
        res[label] = days > YEAR_DAYS ? round((Math.pow(1 + r, YEAR_DAYS / days) - 1)
  * 100) : round(r * 100);
      }
      res.note = "1Y and shorter are absolute; 3Y and 5Y are annualised (CAGR).";
      return res;
    }

    function benchmarkComparison(fundSeries, benchmarkSeries, options = {}) {
      const f = normalizeSeries(fundSeries), b = normalizeSeries(benchmarkSeries);
      if (f.length < 2 || b.length < 2)
        return { available: false, reason: "Matching dated fund and benchmark series
  required." };
      const bMap = new Map(b.map(x => [x.date, x.value]));

<PARSED TEXT FOR PAGE: 12 / 51>
  





<PARSED TEXT FOR PAGE: 13 / 51>
    const TX = {
      REINVEST: /reinvest/i,
      BONUS: /bonus|split/i,
      OUT:
  /redeem|redemption|withdraw|\bsale\b|\bsell\b|switch[\s_-]*out|stp[\s_-]*out|\bswp\
  b|transfer[\s_-]*out|maturity/i,
      DIV: /dividend|idcw|payout/i,
      CHARGE: /stamp|\bstt\b|\btax\b|\btds\b|charge|\bfee\b|\bload\b/i,
      IN:
  /purchase|\bsip\b|\bbuy\b|invest|switch[\s_-]*in|stp[\s_-]*in|systematic|\bnfo\b|al
  lot|lump|transfer[\s_-]*in|subscription|additional/i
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
        status: "NONE", transactionCount: 0, remainingUnits: null, remainingCost:
  null,
        realisedProceeds: 0, realisedCost: 0, realisedGain: 0, cashflows: [], lots:
  [],
        ignoredChargeLines: 0, errors: []
      };
      if (!Array.isArray(transactions) || !transactions.length) return result;
      result.transactionCount = transactions.length;
      const parsed = [];
      transactions.forEach((raw, i) => {
        const r = raw || {}, t = dateMs(r.date);
        let units = parseNumber(r.units), amount = parseNumber(r.amount);
        const nav = parseNumber(r.nav);
        const kind = classifyTx(r.type, Number.isFinite(units) ? units : 0);
        if (kind === "CHARGE") { result.ignoredChargeLines++; return; }
        if (kind === "UNKNOWN") { result.errors.push(`Tx ${i + 1}: unrecognised type
  "${r.type}".`); return; }
        if (!Number.isFinite(t)) { result.errors.push(`Tx ${i + 1}: invalid date
  "${r.date}".`); return; }
        if (Number.isNaN(units) || Number.isNaN(amount) || Number.isNaN(nav)) {
          result.errors.push(`Tx ${i + 1}: unreadable number.`); return;
        }
        units = units == null ? null : Math.abs(units);
        amount = amount == null ? null : Math.abs(amount);
        if (units == null && amount != null && nav > 0) units = amount / nav;
        if (amount == null && units != null && nav > 0) amount = units * nav;
        if (kind === "DIVIDEND") {
          if (amount == null) { result.errors.push(`Tx ${i + 1}: dividend amount
  missing.`); return; }
          parsed.push({ i, t, kind, units: 0, amount, order: 1 }); return;
        }

<PARSED TEXT FOR PAGE: 14 / 51>
  





<PARSED TEXT FOR PAGE: 15 / 51>
    function resolveOptions(options) {
      const o = options && typeof options === "object" ? options : {};
      return {
        ...o,
        costPreference: o.costPreference === "supplied" ? "supplied" :
  "transactions",
        duplicatePolicy: o.duplicatePolicy === "flag" ? "flag" : "removeExact",
        inferCategory: o.inferCategory !== false,
        includeClosedInXirr: o.includeClosedInXirr === true,
        thresholds: {
          ...DEFAULT_THRESHOLDS, ...(o.thresholds || {}),
          expenseRatioMaxPct: {
            ...DEFAULT_THRESHOLDS.expenseRatioMaxPct,
            ...((o.thresholds && o.thresholds.expenseRatioMaxPct) || {})
          }
        }
      };
    }

    function normalizeHolding(raw, i, opts) {
      const h = raw && typeof raw === "object" ? raw : {};
      const parseErrors = [];
      const readNum = (label, keys) => {
         const v = parseNumber(pick(h, keys));
         if (Number.isNaN(v)) { parseErrors.push(`${label} is not a readable
  number.`); return null; }
         return v;
      };
      const name = String(pick(h, ["name", "schemeName", "scheme"]) || "").trim();
      let folio = String(h.folio || "").trim().toUpperCase().replace(/\s+/g, "");
      let isin = String(h.isin || "").trim().toUpperCase().replace(/\s+/g, "");
      if (!isin && folio) {
         const m = folio.match(/(IN[A-Z0-9]{10})$/);
         if (m) { isin = m[1]; folio = folio.slice(0, -12).replace(/[-/]+$/, ""); }
      } else if (isin && !/^IN[A-Z0-9]{10}$/.test(isin)) {
         const m = isin.match(/(IN[A-Z0-9]{10})$/);
         if (m) { if (!folio) folio = isin.slice(0, -12).replace(/[-/]+$/, ""); isin =
  m[1]; }
      }
      const rawAmc = String(h.amc || "").trim();
      const amcInfo = rawAmc ? { amc: rawAmc, source: "SUPPLIED" } : inferAmc(isin,
  name);
      const cat = resolveCategory({ category: h.category, name },
  opts.inferCategory);
      return {
         id: String(h.id || `holding-${i + 1}`), index: i, name, folio, isin,
         amc: amcInfo.amc, amcSource: amcInfo.source,
         category: cat.category, categorySource: cat.source,
         invested: readNum("Invested amount", ["invested", "investedAmount",
  "costValue", "cost"]),
         value: readNum("Current value", ["value", "currentValue", "marketValue"]),
         units: readNum("Units", ["units", "closingUnitBalance", "balanceUnits"]),
         nav: readNum("NAV", ["nav", "currentNav"]),
         navDate: h.navDate || null,
         transactions: Array.isArray(h.transactions) ? h.transactions : [],
         navHistory: Array.isArray(h.navHistory) ? h.navHistory : [],
         benchmarkSeries: Array.isArray(h.benchmarkSeries) ? h.benchmarkSeries : [],
         underlying: Array.isArray(h.underlying) ? h.underlying : [],

<PARSED TEXT FOR PAGE: 16 / 51>
  





<PARSED TEXT FOR PAGE: 17 / 51>
        if (h.isin) {
          if (!/^IN[A-Z0-9]{10}$/.test(h.isin)) warn(h, "ISIN_FORMAT", "ISIN is not a
  12-char Indian ISIN.");
          else if (!isinChecksumValid(h.isin)) warn(h, "ISIN_CHECKSUM", "ISIN fails
  ISO-6166 check digit.");
        } else warn(h, "ISIN_MISSING", "ISIN missing; scheme matching limited.");
        if (!h.folio) warn(h, "FOLIO_MISSING", "Folio missing; duplicate-folio checks
  limited.");
        if (!h.amc) warn(h, "AMC_MISSING", "AMC not supplied.");
        if (h.categorySource === "INFERRED_FROM_NAME" || h.categorySource ===
  "MAPPED_FROM_CATEGORY_TEXT") {
          warn(h, "CATEGORY_INFERRED", `Category inferred as
  "${CATEGORY_LABELS[h.category]}".`);
        }
        if (h.category === "unknown") warn(h, "CATEGORY_UNKNOWN", "Category
  unclassified.");

           if (h.units > 0 && h.nav > 0 && h.value > 0 && h.valueSource === "REPORTED")
  {
          const implied = h.units * h.nav;
          const diff = (Math.abs(implied - h.value) / h.value) * 100;
          if (diff > T.valueTolerancePct) {
            warn(h, "VALUE_MISMATCH", "Units x NAV differs from current value.", {
              impliedValue: round(implied), reportedValue: round(h.value),
  differencePct: round(diff)
            });
          }
        }

        h.ledger = buildLedger(h.transactions, h);
        if (h.ledger.status === "INCOMPLETE")
          warn(h, "LEDGER_INCOMPLETE", "Transaction history has issues; excluded from
  cost/XIRR.", { errors: h.ledger.errors });
        else if (h.ledger.status === "UNITS_MISMATCH")
          warn(h, "LEDGER_UNITS_MISMATCH", "Ledger units mismatch holding units;
  excluded.", { ledgerUnits: round(h.ledger.remainingUnits, 3), holdingUnits: h.units
  });
        else if (h.ledger.status === "UNVERIFIED")
          warn(h, "LEDGER_UNVERIFIED", "Supply units to verify transaction ledger.");

        const suppliedCost = h.invested > 0 ? h.invested : null;
        const ledgerCost = h.ledger.status === "RECONCILED" ? h.ledger.remainingCost
  : null;
        h.cost = null; h.costSource = "UNAVAILABLE";
        if (ledgerCost != null && ledgerCost > 0 && (opts.costPreference ===
  "transactions" || suppliedCost == null)) {
          h.cost = ledgerCost; h.costSource = "TRANSACTIONS_FIFO";
          if (suppliedCost != null) {
            const d = (Math.abs(suppliedCost - ledgerCost) / ledgerCost) * 100;
            if (d > T.costMismatchPct)
              warn(h, "COST_MISMATCH", "Supplied cost differs from FIFO cost; FIFO
  used.", { supplied: round(suppliedCost), fifo: round(ledgerCost), differencePct:
  round(d) });
          }
        } else if (suppliedCost != null) {
          h.cost = suppliedCost; h.costSource = "SUPPLIED";
        } else if (ledgerCost != null && ledgerCost > 0) {
          h.cost = ledgerCost; h.costSource = "TRANSACTIONS_FIFO";

<PARSED TEXT FOR PAGE: 18 / 51>
  





<PARSED TEXT FOR PAGE: 19 / 51>
    function holdingAgeInfo(h, valuationMs) {
      const lots = (h.ledger && h.ledger.status === "RECONCILED") ? h.ledger.lots :
  [];
      if (!lots.length) return null;
      const totalUnits = ksum(lots, l => l.units);
      if (!(totalUnits > 0)) return null;
      const weighted = ksum(lots, l => l.units * daysBetween(l.t, valuationMs)) /
  totalUnits;
      const earliest = Math.min(...lots.map(l => l.t));
      return {
        earliestPurchase: toISO(earliest),
        weightedAverageDaysHeld: Math.round(weighted),
        oldestLotDays: daysBetween(earliest, valuationMs)
      };
    }

    function holdingMetrics(h, valuationMs, opts, totalValue) {
      const termMs = Number.isFinite(dateMs(h.navDate)) ? dateMs(h.navDate) :
  valuationMs;
      const out = {
        id: h.id, name: h.name, folio: h.folio, isin: h.isin, amc: h.amc,
        category: h.category, categoryLabel: CATEGORY_LABELS[h.category],
        categorySource: h.categorySource, assetClass: ASSET_CLASS[h.category], plan:
  detectPlan(h),
        units: h.units, nav: h.nav, navDate: toISO(dateMs(h.navDate)),
        currentValue: round(h.value), valueSource: h.valueSource,
        weightPct: round(pct(h.value, totalValue)),
        investedValue: h.cost == null ? null : round(h.cost), costSource:
  h.costSource,
        unrealisedGain: h.cost == null ? null : round(h.value - h.cost),
        absoluteReturnPct: h.cost == null ? null : round((h.value / h.cost - 1) *
  100),
        xirrPct: null, xirrNote: null,
        realisedGain: h.ledger.status === "RECONCILED" ? round(h.ledger.realisedGain)
  : null,
        ledgerStatus: h.ledger.status, holdingPeriod: holdingAgeInfo(h, termMs),
        lots: undefined, history: null
      };
      if (h.ledger.status === "RECONCILED") {
        const x = xirrDetailed([...h.ledger.cashflows, { date: toISO(termMs), amount:
  h.value }]);
        if (x.rate != null) {
          out.xirrPct = round(x.rate * 100);
          out.xirrNote = x.annualisedFromUnderOneYear
            ? "Annualised from under 1 year; indicative only."
            : "Calculated from dated cashflows plus current value.";
        } else out.xirrNote = x.reason;
        out.lots = h.ledger.lots.map(l => {
          const uv = h.units > 0 ? h.value / h.units : (h.nav > 0 ? h.nav : null);
          const cur = uv == null ? null : l.units * uv;
          const days = daysBetween(l.t, termMs);
          return {
            date: l.date, units: round(l.units, 3), cost: round(l.cost),
            currentValue: cur == null ? null : round(cur),
            gain: cur == null ? null : round(cur - l.cost), daysHeld: days,
            exitLoadWindowOpen: h.metadata.exitLoadDays != null ? days <
  num(h.metadata.exitLoadDays) : null
          };

<PARSED TEXT FOR PAGE: 20 / 51>
  
  Flags)





<PARSED TEXT FOR PAGE: 21 / 51>
    function allocation(items, total, keyFn, labelFn) {
      const map = new Map();
      items.forEach(h => map.set(keyFn(h), (map.get(keyFn(h)) || 0) + h.value));
      return [...map.entries()]
        .map(([k, v]) => ({ key: k, label: labelFn ? labelFn(k) : k, value: round(v),
  weightPct: round(pct(v, total)) }))
        .sort((a, b) => b.value - a.value);
    }
    function concentration(list) {
      const w = list.map(x => (x.weightPct || 0) / 100);
      const hhi = ksum(w, x => x * x);
      return {
        largestExposurePct: list.length ? list[0].weightPct : 0,
        topThreeExposurePct: round(ksum(list.slice(0, 3), x => x.weightPct || 0)),
        hhi: round(hhi, 4), effectiveBuckets: hhi > 0 ? round(1 / hhi) : null,
        note: "Concentration statistic only."
      };
    }
    const normName = s => String(s ||
  "").toUpperCase().replace(/\b(LIMITED|LTD|INC|CORP|CORPORATION|CO)\b\.?/g,
  "").replace(/[^A-Z0-9]/g, "");

    function consolidateSchemes(holdings, total) {
      const map = new Map();
      holdings.forEach(h => {
        const key = h.isin || normName(stripFormerName(h.name)) || h.id;
        if (!map.has(key)) {
          map.set(key, {
            key, isin: h.isin || "", name: h.name, amc: h.amc,
            category: h.category, categoryLabel: CATEGORY_LABELS[h.category],
            assetClass: ASSET_CLASS[h.category], plan: detectPlan(h),
            value: 0, folioCount: 0, ids: [], largestId: h.id, largestVal: -1
          });
        }
        const g = map.get(key);
        g.value += h.value; g.folioCount++; g.ids.push(h.id);
        if (h.value > g.largestVal) { g.largestVal = h.value; g.largestId = h.id; }
      });
      return [...map.values()]
        .map(g => ({ ...g, currentValue: round(g.value), weightPct:
  round(pct(g.value, total)) }))
        .sort((a, b) => b.value - a.value);
    }

    function underlyingMap(f) {
      const m = new Map();
      f.underlying.forEach(x => {
        const id = String(x.isin || "").trim().toUpperCase() || normName(x.symbol ||
  x.name);
        const w = num(x.weightPct);
        if (id && w > 0) m.set(id, (m.get(id) || 0) + w);
      });
      return m;
    }

    function stockOverlap(holdings, totalValue) {
      const funds = holdings.filter(h => Array.isArray(h.underlying) &&
  h.underlying.length);

<PARSED TEXT FOR PAGE: 22 / 51>
  





<PARSED TEXT FOR PAGE: 23 / 51>
     const SEV_RANK = { high: 3, medium: 2, low: 1, info: 0 };

    function reviewFlags(perHolding, holdingsById, alloc, overlap, opts,
  consolidated) {
      const T = opts.thresholds;
      const holdingFlags = new Map();
      const push = (id, f) => { if (!holdingFlags.has(id)) holdingFlags.set(id, []);
  holdingFlags.get(id).push(f); };

       perHolding.forEach(p => {
         const h = holdingsById.get(p.id);
         const oldest = p.holdingPeriod ? p.holdingPeriod.oldestLotDays : null;
         const eqLike = ["Equity", "International Equity"].includes(p.assetClass);
         if (p.absoluteReturnPct != null && p.absoluteReturnPct < 0 && oldest != null
  && oldest >= 365)
           push(p.id, { code: "NEGATIVE_AFTER_1Y", severity: oldest >= 730 ? "high" :
  "medium", message: `Negative return (${p.absoluteReturnPct}%) after 1+ year.` });
         else if (p.xirrPct != null && p.xirrPct < 0 && oldest != null && oldest >=
  365)
           push(p.id, { code: "NEGATIVE_XIRR", severity: "medium", message: `Negative
  XIRR (${p.xirrPct}%).` });
         const bm = p.history && p.history.benchmark;
         if (bm && bm.available && bm.excessCagrPct != null && bm.excessCagrPct <=
  T.benchmarkLagPct)
           push(p.id, { code: "LAGS_BENCHMARK", severity: "high", message: `Trails
  benchmark by ${Math.abs(bm.excessCagrPct)}%/yr.` });
         const mdd = p.history && p.history.risk && p.history.risk.maxDrawdown;
         if (mdd && eqLike && mdd.maxDrawdownPct <= T.drawdownWarnPct)
           push(p.id, { code: "DEEP_DRAWDOWN", severity: "medium", message: `Max
  drawdown ${mdd.maxDrawdownPct}%.` });
         if (p.plan === "REGULAR" || p.plan === "REGULAR_IMPLIED") {
           push(p.id, {
             code: "REGULAR_PLAN", severity: "low",
             message: p.plan === "REGULAR_IMPLIED"
               ? "Scheme omits 'Direct' (likely Regular plan with commission);
  verify."
               : "Regular plan carries distributor commission; Direct plan costs
  less."
           });
         }
         const er = parseNumber(h.metadata.expenseRatioPct);
         if (Number.isFinite(er)) {
           const cap = T.expenseRatioMaxPct[p.assetClass] ?? 2;
           if (er > cap) push(p.id, { code: "HIGH_EXPENSE_RATIO", severity: "medium",
  message: `Expense ratio ${er}% exceeds ${cap}%.` });
         }
         if (p.lots) {
           const open = p.lots.filter(l => l.exitLoadWindowOpen);
           if (open.length) push(p.id, { code: "EXIT_LOAD_WINDOW", severity: "info",
  message: `${open.length} lot(s) inside exit-load window.` });
         }
       });

      consolidated.forEach(sc => {
        if (sc.weightPct != null && sc.weightPct > T.maxSingleSchemePct)
          push(sc.largestId, { code: "SINGLE_SCHEME_CONCENTRATION", severity:
  "medium", message: `${sc.weightPct}% in this scheme${sc.folioCount > 1 ? `
  (${sc.folioCount} folios)` : ""}.` });

<PARSED TEXT FOR PAGE: 24 / 51>
  





<PARSED TEXT FOR PAGE: 25 / 51>
  // ############ PART 2: PortfolioLive (v1.1.0) ############
  const PortfolioLive = (() => {
    const VERSION = "1.1.0";
    const Core = PortfolioAnalysis;
    const DEFAULTS = {
      amfiUrl: "https://www.amfiindia.com/spages/NAVAll.txt",
      mfapiBase: "https://api.mfapi.in/mf",
      concurrency: 6, timeoutMs: 20000, retries: 3, cacheTtlMs: 3600000,
      history: true, useAmfi: true, proxy: ""
    };
    const cache = new Map();
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const toISO = ms => new Date(ms).toISOString().slice(0, 10);

    async function request(url, o, kind) {
      const key = `${kind}|${url}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < o.cacheTtlMs) return hit.data;
      const f = o.fetch || (typeof fetch !== "undefined" ? fetch : null);
      if (!f) throw new Error("No fetch available (use modern browser or Node
  18+).");
      let lastErr;
      for (let attempt = 0; attempt <= o.retries; attempt++) {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() :
  null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), o.timeoutMs) : null;
        try {
           const res = await f((o.proxy || "") + url, ctrl ? { signal: ctrl.signal } :
  undefined);
           if (!res.ok) throw new Error(`HTTP ${res.status}`);
           const data = kind === "json" ? await res.json() : await res.text();
           cache.set(key, { at: Date.now(), data });
           return data;
        } catch (e) {
           lastErr = e;
           if (attempt < o.retries) await sleep(500 * 2 ** attempt);
        } finally { if (timer) clearTimeout(timer); }
      }
      throw new Error(`${url} failed: ${lastErr && lastErr.message}`);
    }

    async function pool(items, limit, worker) {
      const out = new Array(items.length);
      let next = 0;
      const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length))
  }, async () => {
        while (true) { const i = next++; if (i >= items.length) return; out[i] =
  await worker(items[i], i); }
      });
      await Promise.all(runners);
      return out;
    }

     // Supports both legacy 6-column and Aug-2026 8-column AMFI NAVAll.txt files
     function parseAmfi(text) {
       const byIsin = new Map();
       let rows = 0;
       for (const line of String(text).split(/\r?\n/)) {

<PARSED TEXT FOR PAGE: 26 / 51>
  





<PARSED TEXT FOR PAGE: 27 / 51>
    async function enrich(rawHoldings, options = {}) {
       const o = { ...DEFAULTS, ...options };
       const log = [], say = m => { if (typeof o.onProgress === "function")
  o.onProgress(m); };
       if (!Array.isArray(rawHoldings)) throw new Error("Holdings must be an array.");
       const holdings = rawHoldings.map(h => ({ ...h, metadata: { ...(h && h.metadata)
  } }));
       const stats = { amfiRows: 0, navUpdated: 0, historyLoaded: 0, benchmarkLoaded:
  0 };

      let amfi = null;
      if (o.useAmfi) {
        say("Downloading AMFI NAV file...");
        try {
          amfi = parseAmfi(await request(o.amfiUrl, o, "text"));
          stats.amfiRows = amfi.rows;
          if (!amfi.rows) amfi = null;
        } catch (e) { log.push({ level: "warn", message: `AMFI unavailable
  (${e.message}).` }); }
      }

      say("Matching schemes and loading NAV history...");
      await pool(holdings, o.concurrency, async h => {
        const isin = String(h.isin || "").trim().toUpperCase();
        const rec = amfi && isin ? amfi.byIsin.get(isin) : null;
        const code = h.metadata.schemeCode || (o.schemeCodes && o.schemeCodes[isin])
  || (rec && rec.code) || null;
        if (rec) {
          h.metadata.schemeCode = rec.code; h.metadata.amfiName = rec.name;
          h.nav = rec.nav; h.navDate = rec.date; stats.navUpdated++;
          const units = Core.parseNumber(h.units);
          if (units > 0) { h.metadata.reportedValue = Core.parseNumber(h.value);
  h.value = units * rec.nav; }
        }
        if (o.history && code) {
          const hist = await schemeHistory(code, o, log);
          if (hist) {
            h.navHistory = hist.nav; stats.historyLoaded++;
            if (!rec) {
              const last = hist.nav[hist.nav.length - 1];
              h.nav = last.nav; h.navDate = last.date;
              const u = Core.parseNumber(h.units);
              if (u > 0) h.value = u * last.nav;
              stats.navUpdated++;
            }
            if (!h.category && hist.meta.scheme_category) h.category =
  hist.meta.scheme_category;
            if (!h.amc && hist.meta.fund_house) h.amc = hist.meta.fund_house;
          }
        }
      });

      const bmCache = new Map(), needed = new Set();
      const bmCodeFor = h => {
        if (h.metadata.benchmarkSchemeCode) return h.metadata.benchmarkSchemeCode;
        if (!o.benchmarkSchemeCodes) return null;
        const cat = h.category &&
  Core.categoryLabels[String(h.category).toLowerCase()]

<PARSED TEXT FOR PAGE: 28 / 51>
  





<PARSED TEXT FOR PAGE: 29 / 51>
  // ############ PART 3: PortfolioSignals (v1.1.0) ############
  const PortfolioSignals = (() => {
    const VERSION = "1.1.0";
    const Core = PortfolioAnalysis;
    const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v)
  ? Math.round(v * 10 ** d) / 10 ** d : null);

    function normalizePriceSeries(series) {
       if (!Array.isArray(series)) return [];
       const out = [];
       for (const p of series) {
         if (!p) continue;
         const t = Core.parseDate(p.date);
         const close = Number(p.close ?? p.nav ?? p.value ?? p.price);
         if (!Number.isFinite(t) || !(close > 0)) continue;
         const open = Number(p.open), high = Number(p.high), low = Number(p.low),
  volume = Number(p.volume);
         out.push({
           date: new Date(t).toISOString().slice(0, 10), t,
           open: Number.isFinite(open) && open > 0 ? open : close,
           high: Number.isFinite(high) && high > 0 ? high : close,
           low: Number.isFinite(low) && low > 0 ? low : close,
           close, volume: Number.isFinite(volume) && volume >= 0 ? volume : null
         });
       }
       out.sort((a, b) => a.t - b.t);
       const uniq = [];
       for (const bar of out) {
         if (uniq.length && uniq[uniq.length - 1].t === bar.t) uniq[uniq.length - 1] =
  bar;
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
      for (let i = period; i < values.length; i++) { prev = values[i] * k + prev * (1
  - k); out[i] = prev; }
      return out;

<PARSED TEXT FOR PAGE: 30 / 51>
  





<PARSED TEXT FOR PAGE: 31 / 51>
    function analyzeSeries(rawSeries, options = {}) {
      const bars = normalizePriceSeries(rawSeries);
      if (bars.length < 20)
        return { available: false, observations: bars.length, reason: "At least 20
  dated points required." };
      const closes = bars.map(b => b.close), lastIdx = closes.length - 1, close =
  closes[lastIdx];
      const sma20 = smaSeries(closes, 20)[lastIdx], sma50 = smaSeries(closes, 50)
  [lastIdx], sma200 = smaSeries(closes, 200)[lastIdx];
      const ema20 = emaSeries(closes, 20)[lastIdx], ema50 = emaSeries(closes, 50)
  [lastIdx];
      const rsi14 = rsiSeries(closes, options.rsiPeriod || 14)[lastIdx];
      const macd = macdLatest(closes), bb = bollingerLatest(closes, 20, 2);

      const priceAbove20DMA = sma20 != null ? close > sma20 : null;
      const priceAbove50DMA = sma50 != null ? close > sma50 : null;
      const priceAbove200DMA = sma200 != null ? close > sma200 : null;
      const goldenCrossActive = sma50 != null && sma200 != null ? sma50 > sma200 :
  null;
      const deathCrossActive = sma50 != null && sma200 != null ? sma50 < sma200 :
  null;

        let trend = "SIDEWAYS";
        if (sma200 != null && sma50 != null) {
          if (close > sma50 && sma50 > sma200) trend = "UPTREND";
          else if (close < sma50 && sma50 < sma200) trend = "DOWNTREND";
        } else if (sma50 != null && sma20 != null) {
          if (close > sma20 && sma20 > sma50) trend = "UPTREND";
          else if (close < sma20 && sma20 < sma50) trend = "DOWNTREND";
        }

      let condition = "NEUTRAL";
      if ((rsi14 != null && rsi14 >= 70) || (bb && bb.percentB != null && bb.percentB
  >= 1.0)) condition = "OVERBOUGHT";
      else if ((rsi14 != null && rsi14 <= 30) || (bb && bb.percentB != null &&
  bb.percentB <= 0.0)) condition = "OVERSOLD";

      let score = 50;
      if (priceAbove200DMA === true) score += 15; else if (priceAbove200DMA ===
  false) score -= 15;
      if (priceAbove50DMA === true) score += 10; else if (priceAbove50DMA === false)
  score -= 10;
      if (goldenCrossActive === true) score += 10; else if (deathCrossActive ===
  true) score -= 10;
      if (macd) score += macd.histogram > 0 ? 10 : -10;
      if (rsi14 != null) {
        if (rsi14 >= 50 && rsi14 <= 68) score += 5;
        else if (rsi14 > 75) score -= 10;
        else if (rsi14 < 40 && rsi14 > 30) score -= 5;
      }
      score = Math.max(0, Math.min(100, score));
      const signal = score >= 75 && condition !== "OVERBOUGHT" ? "STRONG_BUY_ZONE"
        : score >= 60 ? "BULLISH" : score >= 40 ? "NEUTRAL" : score >= 25 ? "BEARISH"
  : "AVOID_OR_TRIM";

      return {
        available: true, asOf: bars[lastIdx].date, observations: bars.length,
  lastPrice: round(close, 4),

<PARSED TEXT FOR PAGE: 32 / 51>
  
  Pivots)





<PARSED TEXT FOR PAGE: 33 / 51>
  // ############ PART 4: PortfolioDayTrade (v1.1.0) ############
  const PortfolioDayTrade = (() => {
    const VERSION = "1.1.0";
    const Core = PortfolioAnalysis;
    const Signals = PortfolioSignals;
    const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v)
  ? Math.round(v * 10 ** d) / 10 ** d : null);

    function parseCandleTime(d) {
      if (typeof d === "number" && Number.isFinite(d)) return d > 1e11 ? d : d *
  1000;
      if (d instanceof Date) return d.getTime();
      if (typeof d === "string" && (d.includes("T") || /\d{1,2}:\d{2}/.test(d))) {
        const t = Date.parse(d);
        if (Number.isFinite(t)) return t;
      }
      return Core.parseDate(d);
    }

    function normalizeCandles(raw) {
       if (!Array.isArray(raw)) return [];
       const out = raw.map(c => {
         if (!c) return null;
         const t = parseCandleTime(c.date || c.time || c.timestamp);
         const open = Number(c.open), high = Number(c.high), low = Number(c.low),
  close = Number(c.close);
         const volume = Number(c.volume);
         if (!Number.isFinite(t) || !(high > 0) || !(low > 0) || !(close > 0)) return
  null;
         return {
           date: new Date(t).toISOString().slice(0, 10), timestamp: new
  Date(t).toISOString(), t,
           open: Number.isFinite(open) && open > 0 ? open : close,
           high, low, close, volume: Number.isFinite(volume) && volume >= 0 ? volume :
  0
         };
       }).filter(Boolean).sort((a, b) => a.t - b.t);
       const uniq = [];
       for (const bar of out) {
         if (uniq.length && uniq[uniq.length - 1].t === bar.t) uniq[uniq.length - 1] =
  bar;
         else uniq.push(bar);
       }
       return uniq;
    }

    function atrSeries(candles, period = 14) {
      const out = new Array(candles.length).fill(null);
      if (candles.length <= period) return out;
      const tr = [candles[0].high - candles[0].low];
      for (let i = 1; i < candles.length; i++) {
        const pc = candles[i - 1].close;
        tr.push(Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high -
  pc), Math.abs(candles[i].low - pc)));
      }
      let atr = tr.slice(1, period + 1).reduce((s, x) => s + x, 0) / period;
      out[period] = atr;
      for (let i = period + 1; i < candles.length; i++) { atr = (atr * (period - 1) +

<PARSED TEXT FOR PAGE: 34 / 51>
  
  Journal





<PARSED TEXT FOR PAGE: 35 / 51>
    function estimateIndiaCharges(entry, exit, qty, segment = "INTRADAY",
  brokeragePerOrder = 20) {
      const buyVal = entry * qty, sellVal = exit * qty, turnover = buyVal + sellVal;
      const seg = String(segment || "INTRADAY").toUpperCase();
      const brok = seg === "DELIVERY" ? 0
        : Math.min(brokeragePerOrder, buyVal * 0.0003) + Math.min(brokeragePerOrder,
  sellVal * 0.0003);
      const stt = seg === "DELIVERY" ? turnover * 0.001
        : seg === "FUTURES" ? sellVal * 0.0005
        : seg === "OPTIONS" ? sellVal * 0.0015
        : sellVal * 0.00025; // INTRADAY equity
      const exch = seg === "OPTIONS" ? turnover * 0.0003503 : turnover * 0.0000307;
      const sebi = turnover * 0.000001;
      const stamp = buyVal * (seg === "DELIVERY" ? 0.00015 : seg === "FUTURES" ?
  0.00002 : 0.00003);
      const gst = 0.18 * (brok + exch + sebi);
      return round(brok + stt + exch + sebi + stamp + gst, 2);
    }

    function analyzeCandles(rawCandles, options = {}) {
      const candles = normalizeCandles(rawCandles);
      if (candles.length < 21) return { available: false, reason: "At least 21 OHLCV
  candles required." };
      const atrPeriod = options.atrPeriod || 14, atrMult = options.atrMult || 2;
      const atrVal = atrSeries(candles, atrPeriod)[candles.length - 1];
      const last = candles[candles.length - 1], prev = candles[candles.length - 2];
      const vwapSlice = options.vwapLookback ? candles.slice(-options.vwapLookback) :
  candles;
      const vwapVal = vwap(vwapSlice);
      const sameDay = vwapSlice[0].date === vwapSlice[vwapSlice.length - 1].date;
      return {
        available: true, asOf: last.date, asOfTimestamp: last.timestamp,
        lastCandle: { open: last.open, high: last.high, low: last.low, close:
  last.close, volume: last.volume },
        atr: { period: atrPeriod, value: round(atrVal, 4), atrPctOfPrice:
  round((atrVal / last.close) * 100) },
        vwap: {
           value: vwapVal, mode: sameDay ? "SESSION_VWAP" : "ANCHORED_MULTI_DAY_VWAP",
           priceAboveVwap: vwapVal != null ? last.close > vwapVal : null
        },
        donchian: donchian(candles, options.donchianPeriod || 20),
        pivots: pivotPoints(prev),
        suggestedStops: {
           longStop: round(last.close - atrMult * atrVal, 4),
           shortStop: round(last.close + atrMult * atrVal, 4), atrMultiplier: atrMult
        },
        chandelierLong: trailingStop(candles, { side: "LONG", atrPeriod, atrMult: 2.5
  }),
        technical: Signals.analyzeSeries(candles, options)
      };
    }

    function positionSize(params = {}) {
      const capital = Number(params.capital), riskPct = Number(params.riskPct ?? 1);
      const entry = Number(params.entryPrice), side = String(params.side ||
  "LONG").toUpperCase();
      const atr = Number(params.atr), atrMult = Number(params.atrMult ?? 2);
      const tick = Number(params.tickSize || 0);

<PARSED TEXT FOR PAGE: 36 / 51>
  





<PARSED TEXT FOR PAGE: 37 / 51>
  // ############ PART 5: PortfolioAdvisor (v1.2.0) ############
  const PortfolioAdvisor = (() => {
    const VERSION = "1.2.0";
    const TARGETS = Object.freeze({
      conservative: { equity: 25, debt: 65, gold: 10, satelliteMaxPctOfEquity: 10 },
      moderate:     { equity: 60, debt: 32, gold: 8, satelliteMaxPctOfEquity: 25 },
      aggressive: { equity: 80, debt: 14, gold: 6, satelliteMaxPctOfEquity: 35 }
    });
    const BAND = 10;
    const PENALTY = {
      NEGATIVE_AFTER_1Y: { high: 25, medium: 15, low: 5 },
      NEGATIVE_XIRR: { medium: 15, high: 15, low: 5 },
      LAGS_BENCHMARK: { high: 25 }, DEEP_DRAWDOWN: { medium: 10 },
      REGULAR_PLAN: { low: 10 }, HIGH_EXPENSE_RATIO: { medium: 10 },
      SINGLE_SCHEME_CONCENTRATION: { medium: 10 }, TINY_POSITION: { low: 5 }
    };
    const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 **
  d : null);
    const CORE = new Set(["large", "largemid", "flexi", "elss", "value"]);
    const SATELLITE = new Set(["small", "sectoral"]);

    function resolveTarget(profile) {
      const key = TARGETS[profile.riskProfile] ? profile.riskProfile : "moderate";
      let { equity, debt, gold } = TARGETS[key];
      const h = Number(profile.horizonYears);
      let cap = null;
      if (Number.isFinite(h)) { if (h < 3) cap = 20; else if (h < 5) cap = 45; }
      if (cap != null && equity > cap) { debt += (equity - cap); equity = cap; }
      return { profile: key, equity, debt, gold, satelliteMaxPctOfEquity:
  TARGETS[key].satelliteMaxPctOfEquity, horizonCapApplied: cap };
    }

    function consolidateForAdvisor(rawHoldings) {
      const map = new Map();
      const total = rawHoldings.reduce((s, h) => s + (h.currentValue || 0), 0);
      rawHoldings.forEach(h => {
        const key = h.isin || String(h.name || h.id).toUpperCase().replace(/[^A-Z0-
  9]/g, "");
        if (!map.has(key)) {
           map.set(key, {
             ...h, folioCount: 1, _hasCost: h.investedValue != null,
             investedValue: h.investedValue != null ? h.investedValue : 0,
             flags: [...(h.flags || [])], _flagSeen: new Set((h.flags || []).map(f =>
  f.code))
           });
        } else {
           const g = map.get(key);
           g.folioCount++; g.currentValue = (g.currentValue || 0) + (h.currentValue ||
  0);
           if (h.investedValue != null) { g.investedValue += h.investedValue;
  g._hasCost = true; }
           (h.flags || []).forEach(f => { if (!g._flagSeen.has(f.code)) {
  g._flagSeen.add(f.code); g.flags.push(f); } });
        }
      });
      return [...map.values()].map(g => {
        const inv = g._hasCost ? round(g.investedValue) : null;
        const cur = round(g.currentValue);

<PARSED TEXT FOR PAGE: 38 / 51>
  





<PARSED TEXT FOR PAGE: 39 / 51>
    function advise(report, profileIn = {}) {
      if (!report || !Array.isArray(report.holdings))
        return { available: false, reason: "Pass report from
  PortfolioAnalysis.analyze()." };
      const profile = { riskProfile: "moderate", horizonYears: 7, newMoney: 0,
  ...profileIn };
      const target = resolveTarget(profile);
      const holdings = consolidateForAdvisor(report.holdings);
      const mix = actualMix(holdings);
      const actions = [];

        let signalReport = profile.signals || report.signals || null;
        if (!signalReport && Array.isArray(profile.rawHoldings))
          signalReport = PortfolioSignals.analyzePortfolio(profile.rawHoldings);
        const sigById = signalReport && signalReport.byId ? signalReport.byId : {};

      const buckets = ["equity", "debt", "gold"].map(k => {
        const actual = mix.pct[k], gap = actual - target[k], band = k === "gold" ? 7
  : BAND;
        const status = Math.abs(gap) <= band ? "ON_TARGET" : gap > 0 ? "OVERWEIGHT" :
  "UNDERWEIGHT";
        return { bucket: k, targetPct: target[k], actualPct: round(actual), gapPct:
  round(gap), status };
      });
      buckets.forEach(b => {
        if (b.status === "OVERWEIGHT") {
          const amt = (b.gapPct / 100) * mix.total;
          actions.push({ priority: "HIGH", action: `${b.bucket.toUpperCase()} is
  ${b.gapPct} pts above target. Direct new money elsewhere first; trim
  ~${Math.round(amt).toLocaleString("en-IN")} only if needed.` });
        } else if (b.status === "UNDERWEIGHT") {
          actions.push({ priority: "HIGH", action: `${b.bucket.toUpperCase()} is
  ${Math.abs(b.gapPct)} pts below target. Direct new money here.` });
        }
      });
      if (mix.pct.other > 10) actions.push({ priority: "MEDIUM", action:
  `${round(mix.pct.other)}% unclassified; fix categories.` });

      const eq = holdings.filter(h => ["Equity", "International
  Equity"].includes(h.assetClass));
      const eqTotal = eq.reduce((s, h) => s + h.currentValue, 0);
      const sat = eq.filter(h => SATELLITE.has(h.category)).reduce((s, h) => s +
  h.currentValue, 0);
      const core = eq.filter(h => CORE.has(h.category)).reduce((s, h) => s +
  h.currentValue, 0);
      const satPct = eqTotal > 0 ? (sat / eqTotal) * 100 : 0, corePct = eqTotal > 0 ?
  (core / eqTotal) * 100 : 0;
      const equityQuality = {
        corePctOfEquity: round(corePct), satellitePctOfEquity: round(satPct),
        satelliteLimitPct: target.satelliteMaxPctOfEquity,
        status: eqTotal === 0 ? "NO_EQUITY" : (satPct >
  target.satelliteMaxPctOfEquity ? "TOO_MUCH_SMALLCAP_THEMATIC" : (corePct < 50 ?
  "CORE_TOO_SMALL" : "OK"))
      };
      if (equityQuality.status === "TOO_MUCH_SMALLCAP_THEMATIC")
        actions.push({ priority: "HIGH", action: `Small-cap/sectoral =
  ${equityQuality.satellitePctOfEquity}% of equity (limit
  ${target.satelliteMaxPctOfEquity}%).` });

<PARSED TEXT FOR PAGE: 40 / 51>
  





<PARSED TEXT FOR PAGE: 41 / 51>
  // ############ PART 6: PortfolioGuardian (v1.1.0 - 3-Agent QA) ############
  const PortfolioGuardian = (() => {
    const VERSION = "1.1.0";
    const AMFI_6 = "119551;INF209K01AJ8;-;ABSL Flexi Cap - Regular -
  Growth;1868.58;09-Oct-2026";
    const AMFI_8 = "119551;INF209K01AJ8;-;ABSL Flexi Cap;Regular;Growth;1868.58;09-
  Oct-2026";
    const deepClone = obj => JSON.parse(JSON.stringify(obj));

    function getSuiteMap(suite) {
      return suite || {
         PortfolioAnalysis: typeof PortfolioAnalysis !== "undefined" ?
  PortfolioAnalysis : null,
         PortfolioLive: typeof PortfolioLive !== "undefined" ? PortfolioLive : null,
         PortfolioSignals: typeof PortfolioSignals !== "undefined" ? PortfolioSignals
  : null,
         PortfolioDayTrade: typeof PortfolioDayTrade !== "undefined" ?
  PortfolioDayTrade : null,
         PortfolioAdvisor: typeof PortfolioAdvisor !== "undefined" ? PortfolioAdvisor
  : null
      };
    }

    function snapshotBaseline(suite, goldenHoldings = [], options = {}) {
      const s = getSuiteMap(suite), apiShape = {};
      for (const [k, mod] of Object.entries(s)) {
        if (mod) apiShape[k] = { version: mod.version || "unknown", exports:
  Object.keys(mod).sort() };
      }
      let goldenOutput = null;
      if (s.PortfolioAnalysis && Array.isArray(goldenHoldings) &&
  goldenHoldings.length) {
        const rep = s.PortfolioAnalysis.analyze(goldenHoldings, options);
        goldenOutput = {
          topLevelKeys: Object.keys(rep).sort(), summaryKeys: Object.keys(rep.summary
  || {}).sort(),
          holdingsCount: rep.summary.holdingsCount, currentValue:
  rep.summary.currentValue,
          investedValue: rep.summary.investedValue, unrealisedGain:
  rep.summary.unrealisedGain
        };
      }
      return { capturedAt: new Date().toISOString(), apiShape, goldenOutput };
    }

    function preservationDiffAgent(previousBaseline, currentSuite, goldenHoldings =
  [], options = {}) {
      const current = snapshotBaseline(currentSuite, goldenHoldings, options);
      const breakingChanges = [], additions = [], regressions = [];
      if (previousBaseline && previousBaseline.apiShape) {
        for (const [m, prev] of Object.entries(previousBaseline.apiShape)) {
          const cur = current.apiShape[m];
          if (!cur) { breakingChanges.push({ module: m, issue: `Module "${m}"
  removed.` }); continue; }
          const cSet = new Set(cur.exports), pSet = new Set(prev.exports);
          prev.exports.forEach(fn => { if (!cSet.has(fn)) breakingChanges.push({
  module: m, issue: `Export "${fn}" removed.` }); });
          cur.exports.forEach(fn => { if (!pSet.has(fn)) additions.push({ module: m,

<PARSED TEXT FOR PAGE: 42 / 51>
  





<PARSED TEXT FOR PAGE: 43 / 51>
     function errorFinderAgent(rawHoldings = [], options = {}, suite) {
       const s = getSuiteMap(suite), Core = s.PortfolioAnalysis, errors = [];
       const addErr = (severity, code, scope, message, fixable = false, meta = {}) =>
         errors.push({ severity, code, scope, message, fixable, ...meta });

      // Engine & parser self-probes (AMFI 6/8-col + DayTrade 2026 STT + Intraday
  candles)
      if (s.PortfolioLive) {
        if (s.PortfolioLive.parseAmfi(AMFI_6).rows !== 1) addErr("HIGH",
  "AMFI_6COL_BROKEN", "PortfolioLive", "6-col AMFI failed.");
        if (s.PortfolioLive.parseAmfi(AMFI_8).rows !== 1) addErr("CRITICAL",
  "AMFI_8COL_UNSUPPORTED", "PortfolioLive", "8-col AMFI failed.");
      }
      if (s.PortfolioDayTrade) {
        const tChk = s.PortfolioDayTrade.analyzeTrades([{ side: "LONG", entryPrice:
  1000, exitPrice: 1050, qty: 10, segment: "INTRADAY" }]);
        if (!tChk.available || !(tChk.totalCharges > 0)) addErr("MEDIUM",
  "DAYTRADE_ZERO_CHARGES", "PortfolioDayTrade", "India 2026 charges not applied.");
      }
      if (!Array.isArray(rawHoldings)) {
        addErr("CRITICAL", "INVALID_INPUT", "Input", "Holdings must be an array.");
        return { agent: "ErrorFinderAgent", passed: false, errorCount: errors.length,
  errors };
      }

      rawHoldings.forEach((raw, idx) => {
        const h = raw || {}, name = String(h.name || h.schemeName || h.scheme ||
  "").trim();
        const folio = String(h.folio || "").trim().toUpperCase(), isin =
  String(h.isin || "").trim().toUpperCase();
        if (/^(?:grand\s+|sub\s*-?\s*)?(?:total|summary)\b/i.test(name) && !isin && !
  (Number(h.units) > 0)) {
          addErr("CRITICAL", "SCRAPED_TOTAL_ROW", `Row ${idx}`, `Footer row "${name}"
  detected.`, true, { index: idx }); return;
        }
        if ((!isin && /IN[A-Z0-9]{10}$/.test(folio)) || (isin && !/^IN[A-Z0-9]
  {10}$/.test(isin) && /IN[A-Z0-9]{10}$/.test(isin)))
          addErr("HIGH", "COLLIDED_FOLIO_ISIN", `Row ${idx}`, `Merged folio+ISIN
  "${folio || isin}".`, true, { index: idx });
        if (isin && /^IN[A-Z0-9]{10}$/.test(isin) && Core &&
  !Core.isinChecksumValid(isin))
          addErr("HIGH", "ISIN_CHECKSUM_FAIL", `Row ${idx}`, `ISIN "${isin}" failed
  check digit.`, false, { index: idx });
      });

      let report = null;
      if (Core && rawHoldings.length) {
        report = Core.analyze(rawHoldings, options);
        const wSum = (report.holdings || []).reduce((acc, x) => acc + (x.weightPct ||
  0), 0);
        if (report.holdings.length && Math.abs(wSum - 100) > 0.5)
          addErr("HIGH", "WEIGHT_SUM_DRIFT", "PortfolioAnalysis", `Weights sum to
  ${wSum.toFixed(2)}%.`);
        (report.holdings || []).forEach(h => {
          if (h.category === "unknown") addErr("MEDIUM", "CATEGORY_UNKNOWN", h.name,
  `"${h.name}" unclassified.`, true, { id: h.id });
        });
        (report.agents.dataIntegrity.rejected || []).forEach(r =>

<PARSED TEXT FOR PAGE: 44 / 51>
  
  Maps)





<PARSED TEXT FOR PAGE: 45 / 51>
  // ############ PART 7: PortfolioPresenter (v1.0.0 - Website UI Layer) ############
  const PortfolioPresenter = (() => {
    const VERSION = "1.0.0";
    const round = (v, d = 2) => (v !== null && v !== undefined && Number.isFinite(v)
  ? Math.round(v * 10 ** d) / 10 ** d : null);

    function formatINR(val, opts = {}) {
      if (val === null || val === undefined || !Number.isFinite(val)) return "—";
      const sign = val < 0 ? "-" : (opts.signed && val > 0 ? "+" : "");
      const abs = Math.abs(val);
      if (opts.compact) {
        if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
        if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} Lakh`;
      }
      const d = opts.decimals ?? (abs >= 1000 ? 0 : 2);
      return `${sign}₹${abs.toLocaleString("en-IN", { minimumFractionDigits: d,
  maximumFractionDigits: d })}`;
    }
    function formatPct(val, opts = {}) {
      if (val === null || val === undefined || !Number.isFinite(val)) return "—";
      const sign = val > 0 && opts.signed ? "+" : "";
      return `${sign}${Number(val).toFixed(opts.decimals ?? 1)}%`;
    }

    const OVERALL_BADGE = {
      HEALTHY: { label: "On Track", tone: "green" },
      NEEDS_ATTENTION: { label: "Needs Review", tone: "amber" },
      NEEDS_ACTION: { label: "Action Needed", tone: "red" }
    };
    const VERDICT_BADGE = {
      KEEP: { label: "Keep", tone: "green" },
      WATCH: { label: "Hold, Don't Add", tone: "amber" },
      REDUCE_OR_EXIT_CANDIDATE: { label: "Review / Exit", tone: "red" }
    };
    const NEW_MONEY_BADGE = {
      YES: { label: "Good for New Money", tone: "green" },
      STAGGER_SIP: { label: "SIP Only (Avoid Lump Sum)", tone: "amber" },
      NEUTRAL: { label: "Add Only to Maintain Mix", tone: "slate" },
      NO: { label: "Do Not Add", tone: "red" }
    };
    const FLAG_ENGLISH = {
      REGULAR_PLAN: "Regular plan includes distributor commission (Direct plan costs
  less).",
      LAGS_BENCHMARK: "Has trailed its benchmark index over the tracked period.",
      NEGATIVE_AFTER_1Y: "Still in a loss after holding for more than a year.",
      NEGATIVE_XIRR: "Annualised return (XIRR) is currently negative.",
      DEEP_DRAWDOWN: "Experienced a steep historical fall (>35%) during market
  drops.",
      HIGH_EXPENSE_RATIO: "Annual fund fee is higher than typical peers.",
      SINGLE_SCHEME_CONCENTRATION: "Makes up over 25% of your total portfolio.",
      TINY_POSITION: "Under 2% of your portfolio — too small to meaningfully impact
  returns.",
      FOLIO_FRAGMENTATION: "Split across 3+ folios — can be merged into one folio.",
      SATELLITE_OVER_LIMIT: "Small-cap/thematic allocation exceeds your risk profile
  limit.",
      OVERLAP_WITH_STRONGER_FUND: "Shares many stocks with a stronger fund you
  already own.",
      TECHNICAL_DOWNTREND: "Trading below its long-term 200-day average.",

<PARSED TEXT FOR PAGE: 46 / 51>
  





<PARSED TEXT FOR PAGE: 47 / 51>
    function toWebView(report, advice = null, signals = null, options = {}) {
      if (!report || !report.summary) return { available: false, reason: "Pass
  PortfolioAnalysis report." };
      const s = report.summary, grouped = consolidateHoldingsForView(report.holdings
  || []);
      const uniqueCount = grouped.length, folioCount = s.holdingsCount || 0;
      const regVal = grouped.filter(h => h.plan === "REGULAR" || h.plan ===
  "REGULAR_IMPLIED")
        .reduce((acc, h) => acc + (h.currentValue || 0), 0);
      const dragLow = regVal > 0 ? Math.round(regVal * 0.007) : 0;
      const dragHigh = regVal > 0 ? Math.round(regVal * 0.01) : 0;

      const badge = advice && advice.available
        ? (OVERALL_BADGE[advice.overall] || OVERALL_BADGE.NEEDS_ATTENTION) : { label:
  "Summary Ready", tone: "slate" };
      const parts = [];
      if (s.absoluteReturnPct != null)
        parts.push(s.absoluteReturnPct >= 0 ? `Your portfolio is up
  ${formatPct(s.absoluteReturnPct)}` : `Your portfolio is down
  ${formatPct(Math.abs(s.absoluteReturnPct))}`);
      if (uniqueCount > 12) parts.push(`spread across ${uniqueCount} funds
  (${folioCount} folios)`);
      if (regVal > 0 && s.currentValue > 0 && regVal / s.currentValue >= 0.5)
        parts.push(`with Regular plans costing ~${formatINR(dragLow, { compact: true
  })}–${formatINR(dragHigh, { compact: true })}/yr`);

      const header = {
        badge, title: "Portfolio Health Snapshot",
        takeaway: parts.length ? `${parts.join(", ")}.` : "Portfolio analysis
  complete.",
        asOfDate: s.valuationDate,
        holdingsLabel: folioCount > uniqueCount ? `${uniqueCount} Unique Funds
  (${folioCount} Folios)` : `${uniqueCount} Funds`
      };

      const kpiCards = [
        { id: "invested", label: "Total Invested", value: formatINR(s.investedValue,
  { compact: true }), exact: formatINR(s.investedValue, { decimals: 2 }), subtext:
  s.investedCoveragePct < 100 ? `Known for ${formatPct(s.investedCoveragePct)}` :
  "100% cost verified", tone: "neutral" },
        { id: "current", label: "Current Value", value: formatINR(s.currentValue, {
  compact: true }), exact: formatINR(s.currentValue, { decimals: 2 }), subtext: `As
  of ${s.valuationDate || "latest NAV"}`, tone: "neutral" },
        { id: "gain", label: "Total Profit / Loss", value:
  formatINR(s.unrealisedGain, { compact: true, signed: true }), exact:
  formatINR(s.unrealisedGain, { decimals: 2, signed: true }), subtext:
  s.absoluteReturnPct != null ? `${formatPct(s.absoluteReturnPct, { signed: true })}
  return` : "Cost needed", tone: s.unrealisedGain == null ? "neutral" :
  (s.unrealisedGain >= 0 ? "green" : "red") },
        { id: "xirr", label: "Annualised Return (XIRR)", value: s.xirrPct != null ?
  formatPct(s.xirrPct) : "Not Available", exact: s.xirrPct != null ? `${s.xirrPct}%
  p.a.` : null, subtext: s.xirrPct != null ? `Covers ${formatPct(s.xirrCoveragePct)}`
  : "Upload detailed CAS for XIRR", tone: s.xirrPct == null ? "slate" : (s.xirrPct >=
  12 ? "green" : s.xirrPct >= 6 ? "amber" : "red") }
      ];
      if (regVal > 0) kpiCards.push({ id: "commissionDrag", label: "Est. Regular Plan
  Drag", value: `${formatINR(dragLow, { compact: true })} – ${formatINR(dragHigh, {
  compact: true })}/yr`, exact: `${formatINR(dragLow)} to ${formatINR(dragHigh)}/yr`,

<PARSED TEXT FOR PAGE: 48 / 51>
  





<PARSED TEXT FOR PAGE: 49 / 51>
    function toTradeWebView(setup = null, sizing = null, journal = null) {
       const out = { available: true, version: VERSION, setupCard: null, sizingCard:
  null, journalCard: null };
       if (setup && setup.available) {
         out.setupCard = {
           asOf: setup.asOf, lastPriceText: formatINR(setup.lastCandle.close, {
  decimals: 2 }),
           volatilityText: `${formatINR(setup.atr.value, { decimals: 2 })} avg move
  (${formatPct(setup.atr.atrPctOfPrice)})`,
           trend: setup.technical && setup.technical.available ?
  humanTrend(setup.technical.regime) : { label: "Need 20+ Candles", tone: "slate" },
           keyLevels: {
             support: setup.pivots ? `${formatINR(setup.pivots.s1, { decimals: 2 })} /
  ${formatINR(setup.pivots.s2, { decimals: 2 })}` : "—",
             resistance: setup.pivots ? `${formatINR(setup.pivots.r1, { decimals: 2
  })} / ${formatINR(setup.pivots.r2, { decimals: 2 })}` : "—",
             suggestedLongStop: formatINR(setup.suggestedStops.longStop, { decimals: 2
  }),
             trailingStop: setup.chandelierLong && setup.chandelierLong.available ?
  formatINR(setup.chandelierLong.trailingStop, { decimals: 2 }) : "—"
           },
           raw: setup
         };
       }
       if (sizing && sizing.available) {
         out.sizingCard = {
           side: sizing.side,
           quantityLabel: sizing.lotSize > 1 ? `${sizing.quantity} qty (${sizing.lots}
  lot${sizing.lots === 1 ? "" : "s"})` : `${sizing.quantity} shares`,
           capitalNeeded: `${formatINR(sizing.positionValue)}
  (${formatPct(sizing.capitalUsedPct)} of capital)`,
           maxRisk: `${formatINR(sizing.actualRiskAmount)}
  (${formatPct(sizing.actualRiskPct)} of capital)`,
           entryToStop: `${formatINR(sizing.entryPrice, { decimals: 2 })} → Stop
  ${formatINR(sizing.stopLoss, { decimals: 2 })}`,
           targets: { "1R": formatINR(sizing.targets["1R"], { decimals: 2 }), "2R":
  formatINR(sizing.targets["2R"], { decimals: 2 }), "3R":
  formatINR(sizing.targets["3R"], { decimals: 2 }) },
           rrText: sizing.riskRewardRatio != null ? `1 : ${sizing.riskRewardRatio}` :
  "—",
           raw: sizing
         };
       }
       if (journal && journal.available) {
         const badge = journal.netPnl > 0 && (journal.profitFactor == null ||
  journal.profitFactor >= 1.3)
           ? { label: "Positive Edge", tone: "green" }
           : journal.grossPnl > 0 && journal.netPnl <= 0
             ? { label: "Charges Eating Profit", tone: "amber" }
             : { label: "Negative Edge — Review Rules", tone: "red" };
         out.journalCard = {
           badge, netPnlText: formatINR(journal.netPnl, { signed: true }),
           chargesText: journal.totalCharges != null ?
  `${formatINR(journal.totalCharges)} in taxes & brokerage` : "—",
           winRateText: `${formatPct(journal.winRatePct)} (${journal.wins}W /
  ${journal.losses}L)`,
           profitFactorText: journal.profitFactor != null ?
  String(journal.profitFactor) : "—",

<PARSED TEXT FOR PAGE: 50 / 51>
  

  // ############ EXPORTS (Node 18+ & Browser) ############
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      PortfolioAnalysis, PortfolioLive, PortfolioSignals,
      PortfolioDayTrade, PortfolioAdvisor, PortfolioGuardian, PortfolioPresenter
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
