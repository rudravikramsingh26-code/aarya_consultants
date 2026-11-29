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
