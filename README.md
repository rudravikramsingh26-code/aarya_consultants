# AI Mutual Fund Portfolio Analyzer — Live Production Package

This package contains the complete, production-ready source code of the **AI Mutual Fund Portfolio Analyzer** as currently deployed and running live on:
`https://rudravikramsingh26-code.github.io/aarya_consultants/tools.html#analyzer`

---

## What's new in this version

- **Live NAV drives every number.** On *Analyze* (and on the refresh button) each fund's latest AMFI/MFAPI NAV is fetched in parallel; **Current value = exact units × live NAV**. A NAV that looks like a different scheme/option (outside −20% / +25% of the statement NAV) is rejected and the statement value is kept, and the panel says so. Search retains numeric index tokens (e.g. `50`, `100`, `500`) and penalises discriminator mismatches (e.g. `Nifty 50` vs `Nifty Next 50`).
- **Invested and gain are never mixed.** Total invested is the sum of known costs; gain/loss is computed only on funds whose cost is known, and labelled "on N of M funds with cost".
- **Portfolio Intelligence now reads the analyzer table directly** (it previously only saw the retired tracker), so findings, XIRR, stress test and recommendations all follow what you analysed.
- **Recommendation engine (`PIE.recommend`)**: looks through each fund (hybrids split into equity/debt/gold), compares your mix with a Conservative / Moderate / Aggressive target, and directs *fresh money* to the gaps (share of each new rupee, or ₹ amounts if you enter an amount). It never says sell. If total equity is already above target, new money goes to debt/gold only. Suggested Direct-Growth funds come from the editable `PIE.CATALOG` in `engine/portfolio-engine.js` and each one is confirmed with a live NAV lookup (shows a warning if it cannot be confirmed).
- Ask the engine: "Where should I invest next?"

**Maintenance note:** the fund shortlist is a curated list, not a live ranking. Review `CATALOG` quarterly (expense ratio, rolling returns, exit load, and AMC fresh-subscription status — especially for international funds, which have had periodic subscription pauses under SEBI overseas investment limits). Only fund *names* are sent to `api.mfapi.in` for NAV lookup; units and amounts stay in your browser (unless optional Gemini Vision mode is enabled).

---

## 📦 Package Contents

1. **`tools.html`**:
   The full integrated multi-tool web page containing:
   - SIP, Lumpsum, Retirement, EMI, Tax, and Freedom calculators
   - The integrated **AI Mutual Fund Portfolio Analyzer** (`#panel-analyzer`)
   - Dual-Source AMFI/MFAPI live NAV verification
   - Exact-ID BigInt valuation core
   - Portfolio Intelligence Engine (`PIE` v1.0)
   - Zero unverified header tracker (unwanted `#simple-mf-app` block removed)

2. **`analyzer-standalone.html`**:
   A 100% self-contained, standalone single-file version of the Portfolio Analyzer **including the full embedded Portfolio Intelligence & Recommendation Engine (`PIE`)** (feature-parity with `tools.html`).
   - Double-click to run in any browser (Chrome, Edge, Firefox, Safari)
   - Zero local dependencies required
   - Can be deployed directly to any static host, S3, Cloudflare Pages, Netlify, or Vercel.

3. **`engine/portfolio-engine.js`**:
   The pure JavaScript analysis core (`window.PIE` / Node module) providing offline portfolio risk diagnostics, concentration warnings, and stress-test beta calculations.

4. **`engine/intelligence-panel.html` & `engine/intelligence-panel.js`**:
   The modular UI components for displaying asset allocation, top-holding risks, AMC crowding, and customized alternatives.

---

## ⚡ Core Engine Features

- **100% Free Local Hardware Processing**:
  - Uses client-side **PDF.js** for digital statements and in-browser **Tesseract.js OCR** for camera photos and screenshots.
  - Zero API keys, zero rate-limits, and zero quota exhaustion.
  - **Privacy & Network Disclosure**: Units, invested amounts, and portfolio calculations stay in your browser. Only **scheme names** (and shortlist search strings) are sent to `api.mfapi.in` for live NAV lookups. If you enable the optional **Gemini Vision AI Mode** with your own API key, uploaded statement images/text are sent to Google's Gemini API for extraction.

- **Optional Gemini Vision AI Mode**:
  - Integrated with Google's latest multimodal models (`gemini-3.8-flash`, `gemini-2.5-flash`, `gemini-2.0-flash`).
  - Seamless automatic fallback: if cloud quota is exhausted (HTTP 429), it automatically falls back to the in-browser local engine.

- **Zero-Noise Regex & Accurate Scheme Parsing**:
  - `NOISE_BLACKLIST` protects vital CAS rows (`Closing Unit Balance`, `Total Cost`, `Market Value`).
  - Automatically strips folio codes (e.g., `B51 -`, `101 -`) so AMFI scheme name lookups match with 100% accuracy.
  - Tabular Rule C heuristic detects integer and decimal values for units, cost, and market valuation while discarding folio numbers.

- **Valuation Formula Reconciled with AMFI**:
  $$\text{Current Value} = \text{Exact Units} \times \text{Latest Official NAV}$$
  - Displays **Total Invested Cost**, **Current Market Value**, and **Unrealized Gain / Profit** (+₹ and +%) side by side.
  - Auto-enriches holdings with official AMFI / MFAPI daily NAV data.

---

## 🚀 How to Run Locally

1. **Option A (Standalone Analyzer)**:
   - Simply double-click `analyzer-standalone.html` to open it in your browser.
   - Drag & drop your CAS statement (PDF or JPG/PNG image) and click **Analyze Portfolio**.

2. **Option B (Full Website Preview)**:
   - Run a simple local HTTP server from this folder:
     ```bash
     python -m http.server 8080
     ```
   - Open your browser to: `http://localhost:8080/tools.html#analyzer`


---

## NEW: Fund Verdict (added module)

After you analyse a statement, scroll to **"Fund Verdict: is each fund good, and is there a better one?"** and press **Rate my funds**.

For every fund it:
1. Downloads the real NAV history (AMFI via MFAPI) and measures 1/3/5-year returns, volatility, worst fall and consistency.
2. Compares the fund with 4-6 similar Direct-Growth funds of the same category.
3. Reads recent news headlines (Google News, GDELT fallback) and flags red flags: manager exit, SEBI action, halted SIP/lumpsum, credit stress.
4. Estimates growth potential (category long-run range + the fund's own trend).
5. Gives **GOOD / AVERAGE / WEAK** with a score out of 100, and for AVERAGE/WEAK funds suggests a better similar fund with numbers side by side.
6. Lets you **download the report** (HTML), **Save as PDF / Print**, or download a **CSV**.

Weights: returns vs peers 40%, safety & consistency 25%, growth potential 20%, news 15% (if news cannot be fetched it is dropped and the rest re-weighted). GOOD >= 65, AVERAGE 45-64, WEAK < 45.

**Files:** `engine/fund-verdict.js` is the source; it is also embedded at the end of `analyzer-standalone.html` and `tools.html` (nothing above that block was changed). To edit the comparison list or category assumptions, change `POOLS` / `CATS` at the top of `engine/fund-verdict.js` (and the same block inside the two HTML files), and review them every quarter.

**Honest limits:** history is not a forecast; news scoring is keyword based; expense ratio, fund size, tax and exit load are not included; the peer list is curated, not a ranking of every fund. Existing rule: it never says "sell" - it directs new SIPs / fresh money to stronger funds and warns that switching existing units can cost exit load and tax.
