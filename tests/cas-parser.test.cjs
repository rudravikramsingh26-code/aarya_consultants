"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const toolsHtml = fs.readFileSync(path.join(root, "tools.html"), "utf8");
const suiteJs = fs.readFileSync(path.join(root, "portfolio-suite.js"), "utf8");
const startMarker = "      async function parseCasTextPrecision(raw) {";
const endMarker = "\n      }\n\n      function localAgentValidateHoldings";
const start = toolsHtml.indexOf(startMarker);
const end = toolsHtml.indexOf(endMarker, start);
assert.ok(start >= 0 && end > start, "CAS parser must exist in tools.html");

const parserSource = toolsHtml.slice(start, end + 8);
const context = {
  NOISE_BLACKLIST: [
    "mutual fund investments are subject to market risks",
    "read all scheme related documents",
    "consolidated account statement",
    "statement of account",
    "cams investor",
    "kfin technologies",
    "total market value",
    "total cost",
    "investor name",
    "address:",
    "email:",
    "mobile:",
    "pan:"
  ],
  classifyFundSmart: () => "Equity"
};
vm.runInNewContext(parserSource + "\nthis.parseCasTextPrecision = parseCasTextPrecision;", context);
const parse = context.parseCasTextPrecision;

test("parses scheme before ISIN with labelled folio after ISIN", async () => {
  const rows = await parse("HDFC Flexi Cap Fund ISIN: INF204K01AB1 Folio No: 123456 Cost: 50000 Units: 500 01-Jan-2026 NAV: 100 Value: 50000");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "HDFC Flexi Cap Fund");
  assert.equal(rows[0].folio, "123456");
  assert.equal(rows[0].invested, 50000);
  assert.equal(rows[0].units, 500);
  assert.equal(rows[0].nav, 100);
  assert.equal(rows[0].value, 50000);
});

test("parses unlabelled folio before scheme and ISIN", async () => {
  const rows = await parse("123456 HDFC Flexi Cap Fund INF204K01AB1 50000 500 01-Jan-2026 100 50000");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "HDFC Flexi Cap Fund");
  assert.equal(rows[0].folio, "123456");
  assert.equal(rows[0].invested, 50000);
  assert.equal(rows[0].units, 500);
});

test("parses wrapped CAMS/KFintech fields and numeric NAV dates", async () => {
  const rows = await parse([
    "HDFC Flexi Cap Fund",
    "ISIN: INF204K01AB1",
    "Folio No: 123456",
    "Cost Value: 50,000",
    "Closing Unit Balance: 500",
    "NAV Date: 01/01/2026",
    "NAV: 100",
    "Market Value: 50,000"
  ].join("\n"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "HDFC Flexi Cap Fund");
  assert.equal(rows[0].invested, 50000);
  assert.equal(rows[0].units, 500);
  assert.equal(rows[0].navDate, "01/01/2026");
  assert.equal(rows[0].value, 50000);
});

test("parses folio on a preceding wrapped line", async () => {
  const rows = await parse([
    "Folio No: 123456",
    "HDFC Flexi Cap Fund",
    "ISIN: INF204K01AB1",
    "Cost Value: 50,000",
    "Closing Unit Balance: 500",
    "NAV Date: 01-Jan-2026",
    "NAV: 100",
    "Market Value: 50,000"
  ].join("\n"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].folio, "123456");
  assert.equal(rows[0].name, "HDFC Flexi Cap Fund");
});

test("parses multiple holdings without mixing their rows", async () => {
  const rows = await parse([
    "HDFC Flexi Cap Fund INF204K01AB1 Folio No: 123456 50000 500 01-Jan-2026 100 50000",
    "SBI Bluechip Fund INF879O01027 Folio No: 123457 20000 100 01-Jan-2026 200 20000"
  ].join("\n"));
  assert.equal(rows.length, 2);
  assert.equal(Array.from(rows, x => x.name).join("|"), "HDFC Flexi Cap Fund|SBI Bluechip Fund");
  assert.equal(Array.from(rows, x => x.folio).join("|"), "123456|123457");
  assert.equal(Array.from(rows, x => x.invested).join("|"), "50000|20000");
});

test("parses multiple holdings printed on the same extracted PDF line", async () => {
  const rows = await parse("HDFC Flexi Cap Fund INF204K01AB1 Folio No: 123456 50000 500 01-Jan-2026 100 50000 SBI Bluechip Fund INF879O01027 Folio No: 123457 20000 100 01-Jan-2026 200 20000");
  assert.equal(rows.length, 2);
  assert.equal(Array.from(rows, x => x.name).join("|"), "HDFC Flexi Cap Fund|SBI Bluechip Fund");
  assert.equal(Array.from(rows, x => x.folio).join("|"), "123456|123457");
});

test("parses real CAMS/KFintech mixed statement layout from supplied page-1 image OCR", async () => {
  const page = [
    "Folio No. ISIN Scheme Name Cost Value (INR) Unit Balance NAV Date NAV (INR) Market Value (INR) Registrar",
    "1017896287 INF209K01165 B201G - Aditya Birla Sun Life Large & Mid 112,500.000 274.738 09-Oct-2026 898.69 246,904.29 CAMS",
    "Cap Fund - Growth-Regular Plan (formerly",
    "known as Aditya Birla Sun Life Equity",
    "Advantage Fund) (Non-Demat)",
    "1017896287 INF209K01AJ8 B51 - Aditya Birla Sun Life Flexi Cap Fund - 15,000.000 12.997 09-Oct-2026 1,868.58 24,285.93 CAMS",
    "Growth-Regular Plan (Non-Demat)",
    "91084710401/OINF846KA1333 128MAGPG - Axis Multi-Asset Omni FOF - 1,034,883.140 97,862.875 09-Oct-2026 10.4897 1,026,552.20 KFINTECH",
    "Regular Growth (Non Demat)",
    "5407690/83 INF740K01037 D167 - DSP Flexi Cap Fund - Regular Plan - 255,289.990 2,454.117 09-Oct-2026 97.587 239,489.92 CAMS",
    "Growth (Non-Demat)",
    "20050199/0 INF090I01239 FT1037 - Franklin India Flexi Cap Fund - 62,500.000 120.087 09-Oct-2026 1,502.8825 180,476.65 CAMS",
    "Growth (erstwhile Franklin India Equity Fund) (Non-Demat)"
  ].join("\n");
  const rows = await parse(page);
  assert.equal(rows.length, 5, JSON.stringify(rows));
  assert.equal(rows[0].folio, "1017896287");
  assert.equal(rows[0].invested, 112500);
  assert.equal(rows[0].units, 274.738);
  assert.equal(rows[0].nav, 898.69);
  assert.equal(rows[0].value, 246904.29);
  assert.ok(rows.some(x => x.isin === "INF846KA1333" && x.invested === 1034883.14));
  assert.ok(rows.some(x => x.isin === "INF740K01037" && x.value === 239489.92));
  assert.ok(rows.some(x => x.isin === "INF090I01239" && x.value === 180476.65));
});

test("deduplicates repeated folio and ISIN pairs", async () => {
  const row = "HDFC Flexi Cap Fund INF204K01AB1 Folio No: 123456 50000 500 01-Jan-2026 100 50000";
  const rows = await parse(row + "\n" + row);
  assert.equal(rows.length, 1);
});

test("does not invent holdings when mandatory identity or values are absent", async () => {
  const noFolio = await parse("HDFC Flexi Cap Fund INF204K01AB1 50000 500 01-Jan-2026 100 50000");
  const noDate = await parse("HDFC Flexi Cap Fund INF204K01AB1 Folio No: 123456 50000 500 100 50000");
  assert.equal(noFolio.length, 0);
  assert.equal(noDate.length, 0);
});

test("preserves all seven portfolio engines and their browser exports", () => {
  for (const name of [
    "PortfolioAnalysis", "PortfolioLive", "PortfolioSignals", "PortfolioDayTrade",
    "PortfolioAdvisor", "PortfolioGuardian", "PortfolioPresenter"
  ]) {
    assert.match(suiteJs, new RegExp("window\\." + name + "\\s*="));
  }
});

test("inline JavaScript in tools and analyzer pages remains syntactically valid", () => {
  for (const file of ["tools.html", "portfolio-analyzer.html"]) {
    const html = fs.readFileSync(path.join(root, file), "utf8");
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let match;
    let index = 0;
    while ((match = scriptRe.exec(html))) {
      const attrs = match[1] || "";
      if (/\bsrc\s*=/.test(attrs)) continue;
      const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || "";
      if (type && !/(java|ecma)script|module/i.test(type)) continue;
      new vm.Script(match[2], { filename: file + ":inline-script-" + (++index) });
    }
    assert.ok(index > 0, file + " should contain inline application scripts");
  }
});
