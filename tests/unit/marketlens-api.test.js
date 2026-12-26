// MarketLens live-data endpoints (api/*.mjs): validation, normalisation, errors. fetch is mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const API = path.join(__dirname, '..', '..', 'api');
const load = name => import(pathToFileURL(path.join(API, name + '.mjs')).href);

function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = b; this.json = b ? JSON.parse(b) : null; },
  };
}
async function call(handler, url, method = 'GET') {
  const res = fakeRes();
  await handler({ method, url, headers: {} }, res);
  return res;
}

// fetch mock: route(url, opts) -> Response | throws. Records every URL.
const realFetch = globalThis.fetch;
let calls = [];
function mockFetch(route) {
  calls = [];
  globalThis.fetch = async (url, opts) => { calls.push(String(url)); return route(String(url), opts || {}); };
}
const json = (obj, status = 200, headers) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...(headers || {}) } });
const text = (body, status = 200) => new Response(body, { status });
const timeoutError = () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; return e; };

test.afterEach(() => { globalThis.fetch = realFetch; });

test.before(async () => {
  const lib = await load('_lib');
  lib.timing.nsePauseMs = 0; // no polite pauses in tests
  lib.timing.now = () => Date.parse('2026-12-25T15:00:00Z'); // NSE closed: the long cache times
});

const ist = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`) / 1000;

function yahooDoc(sym, name, stamps, closes, extraMeta) {
  return {
    chart: {
      result: [{
        meta: { symbol: sym, currency: 'INR', longName: name, regularMarketPrice: 1228.8049, regularMarketTime: ist('2026-12-24', '15:30'),
          regularMarketDayHigh: 1235.6, regularMarketDayLow: 1223, regularMarketVolume: 9095754, chartPreviousClose: 1200, ...(extraMeta || {}) },
        timestamp: stamps,
        indicators: { quote: [{
          open: closes.map(c => (c == null ? null : c - 1)), high: closes.map(c => (c == null ? null : c + 2)),
          low: closes.map(c => (c == null ? null : c - 2)), close: closes, volume: closes.map(() => 1000),
        }] },
      }],
      error: null,
    },
  };
}

// ---------------------------------------------------------------- symbols

test('symbols: allowlist, aliases and limits', async () => {
  const { parseSymbol, parseSymbolList } = await load('_lib');
  assert.deepEqual(parseSymbol('reliance'), { key: 'RELIANCE', symbol: 'RELIANCE', yahoo: 'RELIANCE.NS', exchange: 'NSE' });
  assert.equal(parseSymbol('M&M').yahoo, 'M&M.NS');
  assert.equal(parseSymbol('BAJAJ-AUTO').symbol, 'BAJAJ-AUTO');
  assert.equal(parseSymbol('infy.bo').exchange, 'BSE');
  assert.equal(parseSymbol('NIFTY50').yahoo, '^NSEI');
  assert.equal(parseSymbol('banknifty').yahoo, '^NSEBANK');
  assert.equal(parseSymbol('^BSESN').exchange, 'INDEX');
  for (const bad of ['../etc', 'RELIANCE;rm', 'A B', '', '^X', 'TOOLONGSYMBOLNAME12345', '-ABC', 'REL/IANCE', 'reliance.ns.ns']) {
    assert.equal(parseSymbol(bad), null, bad);
  }
  const many = Array.from({ length: 61 }, (_, i) => 'S' + i).join(',');
  assert.throws(() => parseSymbolList(many), /At most 60/);
  assert.equal(parseSymbolList(Array.from({ length: 60 }, (_, i) => 'S' + i).join(',')).length, 60);
  assert.equal(parseSymbolList('TCS,tcs, TCS ').length, 1);
});

test('chart: bad input is a 400 JSON with no-store and no upstream call', async () => {
  const { default: chart } = await load('chart');
  mockFetch(() => { throw new Error('should not fetch'); });
  for (const q of ['symbols=../etc', 'symbols=RELIANCE;rm', 'symbols=' + Array.from({ length: 61 }, (_, i) => 'S' + i).join(','), 'symbols=', 'symbols=TCS&interval=2h', 'symbols=TCS&interval=1m&range=1mo', 'symbols=TCS&interval=5m&range=1y']) {
    const res = await call(chart, '/api/chart/?' + q);
    assert.equal(res.statusCode, 400, q);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.code, 'BAD_INPUT');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.match(res.headers['content-type'], /^application\/json; charset=utf-8/);
  }
  assert.equal(calls.length, 0);
});

test('chart: POST is 405, OPTIONS is harmless', async () => {
  const { default: chart } = await load('chart');
  mockFetch(() => { throw new Error('should not fetch'); });
  assert.equal((await call(chart, '/api/chart/?symbols=TCS', 'POST')).statusCode, 405);
  assert.equal((await call(chart, '/api/chart/?symbols=TCS', 'OPTIONS')).statusCode, 204);
});

// ---------------------------------------------------------------- chart normalisation

test('chart: daily bars become IST dates, null bars dropped, NIFTY50 -> ^NSEI, cache header', async () => {
  const { default: chart } = await load('chart');
  const days = ['2026-12-22', '2026-12-23', '2026-12-24'];
  mockFetch(url => {
    if (url.includes('RELIANCE.NS')) return json(yahooDoc('RELIANCE.NS', 'Reliance Industries Limited', [...days.map(d => ist(d, '09:15')), ist('2026-12-24', '15:29')], [1240.456, null, 1235, 1228.8]));
    if (url.includes('%5ENSEI')) return json(yahooDoc('^NSEI', 'NIFTY 50', days.map(d => ist(d, '09:15')), [25600, 25526, 25280.4], { exchangeDataDelayedBy: 0 }));
    return json({ chart: { result: null, error: { description: 'nope' } } }, 404);
  });
  const res = await call(chart, '/api/chart/?symbols=RELIANCE,nifty50&interval=1d&range=1mo');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=300, stale-while-revalidate=600');
  assert.ok(calls.every(u => u.startsWith('https://query1.finance.yahoo.com/v8/finance/chart/') && u.includes('range=1mo&interval=1d&includePrePost=false')));
  const j = res.json;
  assert.equal(j.ok, true);
  assert.equal(j.source, 'Yahoo Finance (unofficial, delayed)');
  assert.ok(!Number.isNaN(Date.parse(j.fetchedAt)));
  const r = j.results.RELIANCE;
  assert.equal(r.ok, true);
  assert.equal(r.yahoo, 'RELIANCE.NS');
  assert.equal(r.exchange, 'NSE');
  assert.equal(r.name, 'Reliance Industries Limited');
  assert.equal(r.price, 1228.8);
  assert.equal(r.delayMin, 15);
  assert.equal(r.marketTime, '2026-12-24T10:00:00.000Z');
  // null bar on 23 Dec dropped; the repeated 24 Dec bar keeps the later one
  assert.deepEqual(r.bars.map(b => b.d), ['2026-12-22', '2026-12-24']);
  assert.equal(r.bars[0].c, 1240.46);
  assert.equal(r.bars[0].time, undefined);
  assert.equal(r.bars[1].c, 1228.8);
  assert.equal(r.prevClose, 1240.46); // last close before the latest session in the bars
  const n = j.results.NIFTY50;
  assert.equal(n.ok, true);
  assert.equal(n.yahoo, '^NSEI');
  assert.equal(n.exchange, 'INDEX');
  assert.equal(n.delayMin, 0);
  assert.equal(n.prevClose, 25526);
});

test('chart: a 00:00 UTC-ish stamp keeps the IST date; intraday gets IST time and a 60 s cache', async () => {
  const { default: chart } = await load('chart');
  const stamps = [ist('2026-12-24', '09:15'), ist('2026-12-24', '09:20'), ist('2026-12-24', '09:25')];
  mockFetch(() => json(yahooDoc('TCS.NS', 'TCS', stamps, [3000, 3001.111, null], { previousClose: 2990.5 })));
  const res = await call(chart, '/api/chart?symbols=TCS&interval=5m&range=5d');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=60, stale-while-revalidate=60');
  const r = res.json.results.TCS;
  assert.deepEqual(r.bars.map(b => [b.d, b.time]), [['2026-12-24', '09:15'], ['2026-12-24', '09:20']]);
  assert.equal(r.bars[1].c, 3001.11);
  assert.equal(r.prevClose, 2990.5);
  assert.equal(r.prevCloseFrom, 'previousClose');
  // 05:30 IST on a date is 00:00 UTC: the date must still be the IST one
  const { istParts } = await load('_lib');
  assert.deepEqual(istParts(Date.parse('2026-12-23T19:00:00Z') / 1000), { d: '2026-12-24', time: '00:30' });
});

test('chart: one failed symbol is per-symbol; all failed is a 502', async () => {
  const { default: chart } = await load('chart');
  mockFetch(url => (url.includes('TCS.NS')
    ? json(yahooDoc('TCS.NS', 'TCS', [ist('2026-12-24', '09:15')], [3000]))
    : json({ chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } }, 404)));
  let res = await call(chart, '/api/chart/?symbols=TCS,NOSUCH');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.results.TCS.ok, true);
  assert.equal(res.json.results.NOSUCH.ok, false);
  assert.match(res.json.results.NOSUCH.error, /delisted/);
  res = await call(chart, '/api/chart/?symbols=NOSUCH,ALSONOT');
  assert.equal(res.statusCode, 502);
  assert.equal(res.json.ok, false);
  assert.equal(res.json.code, 'UPSTREAM');
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('chart: Yahoo 429 on query1 falls back to query2', async () => {
  const { default: chart } = await load('chart');
  mockFetch(url => (url.startsWith('https://query1.') ? text('Too Many Requests', 429) : json(yahooDoc('TCS.NS', 'TCS', [ist('2026-12-24', '09:15')], [3000]))));
  const res = await call(chart, '/api/chart/?symbols=TCS');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.results.TCS.ok, true);
  assert.ok(calls.some(u => u.startsWith('https://query2.')));
});

test('chart: a timeout is a 504 TIMEOUT, never a throw', async () => {
  const { default: chart } = await load('chart');
  mockFetch(() => { throw timeoutError(); });
  const res = await call(chart, '/api/chart/?symbols=TCS,INFY');
  assert.equal(res.statusCode, 504);
  assert.equal(res.json.code, 'TIMEOUT');
  assert.equal(res.headers['cache-control'], 'no-store');
});

// ---------------------------------------------------------------- search

test('search: keeps NSE/BSE equities and Indian indices only', async () => {
  const { default: search } = await load('search');
  mockFetch(() => json({ quotes: [
    { symbol: 'RELIANCE.NS', quoteType: 'EQUITY', longname: 'Reliance Industries Limited', exchange: 'NSI' },
    { symbol: 'RELIANCE.BO', quoteType: 'EQUITY', shortname: 'RELIANCE IND', exchange: 'BSE' },
    { symbol: 'RIGD.IL', quoteType: 'EQUITY', longname: 'Reliance GDR', exchange: 'IOB' },
    { symbol: 'RELI', quoteType: 'EQUITY', longname: 'US thing', exchange: 'NMS' },
    { symbol: '^NSEI', quoteType: 'INDEX', shortname: 'NIFTY 50', exchange: 'NSI' },
    { symbol: '^GSPC', quoteType: 'INDEX', shortname: 'S&P 500', exchange: 'SNP' },
    { symbol: 'RELIANCE.NS', quoteType: 'EQUITY', longname: 'dup', exchange: 'NSI' },
    { symbol: '0P0000XVZ1.BO', quoteType: 'MUTUALFUND', exchange: 'BSE' },
  ] }));
  const res = await call(search, '/api/search/?q=reliance');
  assert.equal(res.statusCode, 200);
  assert.match(calls[0], /v1\/finance\/search\?q=reliance&quotesCount=10&newsCount=0/);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=86400, stale-while-revalidate=86400');
  assert.deepEqual(res.json.results, [
    { symbol: 'RELIANCE', yahoo: 'RELIANCE.NS', name: 'Reliance Industries Limited', exchange: 'NSE', type: 'EQUITY' },
    { symbol: 'RELIANCE', yahoo: 'RELIANCE.BO', name: 'RELIANCE IND', exchange: 'BSE', type: 'EQUITY' },
    { symbol: '^NSEI', yahoo: '^NSEI', name: 'NIFTY 50', exchange: 'INDEX', type: 'INDEX' },
  ]);
  for (const q of ['', 'a;b', 'x'.repeat(41), '<script>']) {
    assert.equal((await call(search, '/api/search/?q=' + encodeURIComponent(q))).statusCode, 400, q);
  }
});

// ---------------------------------------------------------------- news

const RSS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>"Reliance" - Google News</title>
<item><title>Reliance &amp; Jio: Q3 &quot;beats&quot; estimates &#8377;20,000 cr - Mint</title><link>https://news.google.com/rss/articles/AAA?oc=5</link><guid isPermaLink="false">AAA</guid><pubDate>Wed, 23 Dec 2026 06:00:00 GMT</pubDate><description>&lt;a href="x"&gt;Reliance&lt;/a&gt;</description><source url="https://www.livemint.com">Mint</source></item>
<item><title><![CDATA[RIL's O2C arm <b>rallies</b> - The Economic Times]]></title><link>https://news.google.com/rss/articles/BBB?oc=5</link><pubDate>Thu, 24 Dec 2026 10:30:00 GMT</pubDate><source url="https://economictimes.indiatimes.com">The Economic Times</source></item>
<item><title>No link item</title><pubDate>Thu, 24 Dec 2026 10:30:00 GMT</pubDate></item>
</channel></rss>`;

test('news: Google News RSS parsed (CDATA, entities, publisher) newest first', async () => {
  const { default: news, parseGoogleNews } = await load('news');
  const items = parseGoogleNews(RSS);
  assert.deepEqual(items, [
    { title: "RIL's O2C arm rallies", link: 'https://news.google.com/rss/articles/BBB?oc=5', publisher: 'The Economic Times', published: '2026-12-24T10:30:00.000Z' },
    { title: 'Reliance & Jio: Q3 "beats" estimates ₹20,000 cr', link: 'https://news.google.com/rss/articles/AAA?oc=5', publisher: 'Mint', published: '2026-12-23T06:00:00.000Z' },
  ]);
  mockFetch(() => text(RSS));
  const res = await call(news, '/api/news/?q=Reliance%20Industries&symbol=reliance');
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0], 'https://news.google.com/rss/search?q=Reliance+Industries&hl=en-IN&gl=IN&ceid=IN:en');
  assert.equal(res.json.source, 'Google News (India edition)');
  assert.equal(res.json.symbol, 'RELIANCE');
  assert.equal(res.json.items.length, 2);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=600, stale-while-revalidate=600');
  assert.equal((await call(news, '/api/news/?q=' + encodeURIComponent('a<b>'))).statusCode, 400);
  mockFetch(() => { throw timeoutError(); });
  const slow = await call(news, '/api/news/?q=Reliance');
  assert.equal(slow.statusCode, 504);
  assert.equal(slow.json.code, 'TIMEOUT');
});

// ---------------------------------------------------------------- NSE

test('nse: a refusing NSE gives a 502 BLOCKED JSON, never a throw', async () => {
  const { default: nse } = await load('nse');
  const { resetNseSession } = await load('_lib');
  resetNseSession();
  mockFetch(() => text('<html>Access Denied</html>', 403));
  const res = await call(nse, '/api/nse/?kind=holidays');
  assert.equal(res.statusCode, 502);
  assert.equal(res.json.ok, false);
  assert.equal(res.json.code, 'BLOCKED');
  assert.match(res.json.error, /NSE did not answer this server \(HTTP 403\)\. NSE often refuses requests from cloud servers/);
  assert.equal(res.headers['cache-control'], 'no-store');
  // retried once with a fresh cookie: the warm-up page was asked for again
  assert.ok(calls.filter(u => u.includes('/companies-listing/')).length >= 2);
  // unknown kind and missing symbol are 400s
  assert.equal((await call(nse, '/api/nse/?kind=nope')).statusCode, 400);
  assert.equal((await call(nse, '/api/nse/?kind=results')).statusCode, 400);
  assert.equal((await call(nse, '/api/nse/?kind=pit&symbol=../etc')).statusCode, 400);
});

test('nse: holidays through the cookie session, following NSE redirects by hand', async () => {
  const { default: nse } = await load('nse');
  const { resetNseSession, nseSession } = await load('_lib');
  resetNseSession();
  nseSession.host = 'https://www.nseindia.com';
  const seen = [];
  mockFetch((url, opts) => {
    seen.push([url, opts.headers.Cookie || '']);
    const u = new URL(url);
    if (u.hostname === 'www.nseindia.com') return new Response('', { status: 301, headers: { location: url.replace('nseindia.com', 'nseindia.in'), 'set-cookie': 'bm_sz=1; Path=/' } });
    if (u.pathname.startsWith('/companies-listing')) return new Response('<html></html>', { status: 200, headers: { 'set-cookie': 'nsit=abc; Path=/' } });
    return json({ CM: [{ tradingDate: '25-Dec-2026', weekDay: 'Friday', description: 'Christmas' }, { tradingDate: '26-Jan-2026', description: 'Republic Day' }] });
  });
  const res = await call(nse, '/api/nse/?kind=holidays');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json.items.map(i => [i.date, i.name]), [['2026-01-26', 'Republic Day'], ['2026-12-25', 'Christmas']]);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=86400, stale-while-revalidate=172800');
  const api = seen.filter(([u]) => u.includes('/api/holiday-master'));
  assert.equal(api[api.length - 1][0], 'https://www.nseindia.in/api/holiday-master?type=trading');
  assert.equal(api[api.length - 1][1], 'nsit=abc');
  nseSession.host = 'https://www.nseindia.com';
  resetNseSession();
});

const BULK = '﻿Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\r\n'
  + '24-DEC-2026,AFIL,Akme Fintrade (India) Ltd,"STELLANT  SECURITIES, (INDIA) LIMITED",BUY,"3,487,671",7.34,-\r\n'
  + '24-DEC-2026,RELIANCE,Reliance Industries Ltd,SOME FUND,SELL,337692,1225.20,\r\n';
const BLOCK = 'Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n'
  + '24-Dec-2026,RELIANCE,Reliance Industries Ltd,VALIANT CAPITAL MASTER FUND L P,BUY,337692,1225.2\n';

test('nse: deals CSV parsing and symbol filter', async () => {
  const { default: nse, parseDealsCsv } = await load('nse');
  const rows = parseDealsCsv(BULK, 'bulk');
  assert.deepEqual(rows[0], { date: '2026-12-24', symbol: 'AFIL', company: 'Akme Fintrade (India) Ltd', client: 'STELLANT SECURITIES, (INDIA) LIMITED', side: 'BUY', qty: 3487671, price: 7.34, kind: 'bulk', remarks: null });
  assert.throws(() => parseDealsCsv('<html>blocked</html>', 'bulk'), /expected columns/);
  mockFetch(url => {
    assert.ok(url.startsWith('https://nsearchives.nseindia.com/content/equities/'));
    return text(url.endsWith('bulk.csv') ? BULK : BLOCK);
  });
  const res = await call(nse, '/api/nse/?kind=deals&symbol=RELIANCE');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.session, '2026-12-24');
  assert.deepEqual(res.json.items.map(d => [d.kind, d.side, d.qty, d.price]), [['bulk', 'SELL', 337692, 1225.2], ['block', 'BUY', 337692, 1225.2]]);
  assert.equal(res.headers['cache-control'], 'public, s-maxage=900, stale-while-revalidate=1800');
});

test('nse: bands and F&O list from the archives', async () => {
  const { default: nse } = await load('nse');
  const SEC = 'Symbol,Series,Security Name,Band,Remarks\nRELIANCE,EQ,Reliance,No Band,\nAFIL,BE,Akme,5,\nAFIL,EQ,Akme,20,\nTINY,BZ,Tiny,2,\n';
  const FO = 'UNDERLYING                                        ,SYMBOL    ,DEC-26 ,JAN-27\nNIFTY 50,NIFTY,75,75\nRELIANCE INDUSTRIES LTD,RELIANCE  ,500,500\nSymbol,SYMBOL,,\nTATA CONSULTANCY,TCS,175,175\n';
  mockFetch(url => text(url.endsWith('sec_list.csv') ? SEC : FO));
  let res = await call(nse, '/api/nse/?kind=bands&symbols=RELIANCE,AFIL,TINY,NONE');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json.bands, { RELIANCE: { series: 'EQ', band: 'No Band' }, AFIL: { series: 'EQ', band: '20' }, TINY: { series: 'BZ', band: '2' }, NONE: null });
  res = await call(nse, '/api/nse/?kind=fo');
  assert.deepEqual(res.json.symbols, ['RELIANCE', 'TCS']);
});

test('nse: results XBRL picks the three-month context and converts to crore', async () => {
  const { parseXbrl, quarterRow, fiscalLabel } = await load('nse');
  const xml = `<?xml version="1.0"?><xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:in-capmkt="x">
  <xbrli:context id="OneD"><xbrli:entity><xbrli:identifier scheme="s">R</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2026-07-01</xbrli:startDate><xbrli:endDate>2026-09-30</xbrli:endDate></xbrli:period></xbrli:context>
  <xbrli:context id="FourD"><xbrli:entity><xbrli:identifier scheme="s">R</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2026-04-01</xbrli:startDate><xbrli:endDate>2026-09-30</xbrli:endDate></xbrli:period></xbrli:context>
  <xbrli:context id="OneD_seg"><xbrli:entity><xbrli:identifier scheme="s">R</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>2026-07-01</xbrli:startDate><xbrli:endDate>2026-09-30</xbrli:endDate></xbrli:period><xbrli:scenario>seg</xbrli:scenario></xbrli:context>
  <in-capmkt:RevenueFromOperations contextRef="OneD_seg" unitRef="INR" decimals="-5">1</in-capmkt:RevenueFromOperations>
  <in-capmkt:RevenueFromOperations contextRef="FourD" unitRef="INR" decimals="-5">999</in-capmkt:RevenueFromOperations>
  <in-capmkt:RevenueFromOperations contextRef="OneD" unitRef="INR" decimals="-5">3328610000000</in-capmkt:RevenueFromOperations>
  <in-capmkt:OtherIncome contextRef="OneD" unitRef="INR">50000000000</in-capmkt:OtherIncome>
  <in-capmkt:FinanceCosts contextRef="OneD" unitRef="INR">60000000000</in-capmkt:FinanceCosts>
  <in-capmkt:DepreciationDepletionAndAmortisationExpense contextRef="OneD" unitRef="INR">150000000000</in-capmkt:DepreciationDepletionAndAmortisationExpense>
  <in-capmkt:ProfitBeforeExceptionalItemsAndTax contextRef="OneD" unitRef="INR">400000000000</in-capmkt:ProfitBeforeExceptionalItemsAndTax>
  <in-capmkt:ProfitOrLossAttributableToOwnersOfParent contextRef="OneD" unitRef="INR">255480000000</in-capmkt:ProfitOrLossAttributableToOwnersOfParent>
  <in-capmkt:DilutedEarningsLossPerShareFromContinuingAndDiscontinuedOperations contextRef="OneD" unitRef="INRPerShare">18.876</in-capmkt:DilutedEarningsLossPerShareFromContinuingAndDiscontinuedOperations>
  <in-capmkt:NameOfTheCompany contextRef="OneD">RELIANCE</in-capmkt:NameOfTheCompany>
  </xbrli:xbrl>`;
  const q = parseXbrl(xml);
  assert.equal(q.end, '2026-09-30');
  const row = quarterRow(q, 'Consolidated');
  assert.deepEqual(row, { periodEnd: '2026-09-30', label: 'Q2 FY27', basis: 'Consolidated', format: 'ind-as', revenue: 332861, ebitda: 56000, opProfit: 41000, netProfit: 25548, eps: 18.88, unit: '₹ crore' });
  assert.equal(fiscalLabel('2027-03-31'), 'Q4 FY27');
  assert.throws(() => parseXbrl('<xbrl/>'), /three-month/);
});

test('nse: announcements JSON mapping and RSS fallback matched on the company name', async () => {
  const { parseAnnouncementsJson, parseAnnouncementsRss } = await load('nse');
  const items = parseAnnouncementsJson([{ symbol: 'RELIANCE', sm_name: 'Reliance Industries Limited', desc: 'Credit Rating', attchmntText: 'informed about Credit Rating', an_dt: '22-Dec-2026 21:35:01', attchmntFile: 'https://nsearchives.nseindia.in/corporate/x.pdf' }]);
  assert.deepEqual(items[0], { symbol: 'RELIANCE', company: 'Reliance Industries', subject: 'Credit Rating', detail: 'informed about Credit Rating', time: '2026-12-22T16:05:01.000Z', attachment: 'https://nsearchives.nseindia.in/corporate/x.pdf', category: 'rating' });
  const rss = '<rss><channel><item><title>Reliance Industries Limited</title><link>https://n/x.pdf</link><description><![CDATA[Reliance Industries Limited has informed the Exchange |SUBJECT: Board Meeting Intimation]]></description><pubDate>25-Dec-2026 18:59:12</pubDate></item>'
    + '<item><title>Other Co Ltd</title><link>https://n/y.pdf</link><description>x |SUBJECT: y</description><pubDate>25-Dec-2026 18:00:00</pubDate></item></channel></rss>';
  const got = parseAnnouncementsRss(rss, 'RELIANCE', 'Reliance Industries Ltd.');
  assert.equal(got.length, 1);
  assert.equal(got[0].subject, 'Board Meeting Intimation');
  assert.equal(got[0].category, 'board meeting');
  assert.equal(got[0].time, '2026-12-25T13:29:12.000Z');
  assert.equal(parseAnnouncementsRss(rss, null, null).length, 2);
});

// ---------------------------------------------------------------- live-data upgrades

test('price cache: short while NSE trades (IST weekday 09:00-15:45), long when closed', async () => {
  const lib = await load('_lib');
  const at = iso => Date.parse(iso);
  assert.equal(lib.nseSessionNow(at('2026-12-24T04:00:00Z')), true, 'Thu 09:30 IST');
  assert.equal(lib.nseSessionNow(at('2026-12-24T03:20:00Z')), false, 'Thu 08:50 IST');
  assert.equal(lib.nseSessionNow(at('2026-12-24T10:16:00Z')), false, 'Thu 15:46 IST');
  assert.equal(lib.nseSessionNow(at('2026-12-26T05:00:00Z')), false, 'Saturday');
  assert.deepEqual(lib.priceCache(false, at('2026-12-24T05:00:00Z')), [20, 20]);
  assert.deepEqual(lib.priceCache(true, at('2026-12-24T05:00:00Z')), [20, 20]);
  assert.deepEqual(lib.priceCache(false, at('2026-12-26T05:00:00Z')), [300, 600]);
  assert.deepEqual(lib.priceCache(true, at('2026-12-26T05:00:00Z')), [60, 60]);
});

test('search: a renamed company (zomato) searches its new symbol; sector is kept', async () => {
  const { default: search, renamedTo } = await load('search');
  assert.equal(renamedTo('zomato'), 'ETERNAL');
  assert.equal(renamedTo('Tata Motors'), 'TMPV');
  assert.equal(renamedTo('tcs'), null);
  mockFetch(() => json({ quotes: [{ symbol: 'ETERNAL.NS', quoteType: 'EQUITY', longname: 'Eternal Limited', exchange: 'NSI', sector: 'Consumer Cyclical', industry: 'Internet Retail' }] }));
  const res = await call(search, '/api/search/?q=zomato');
  assert.match(calls[0], /search\?q=ETERNAL&/);
  assert.deepEqual(res.json.renamed, { from: 'ZOMATO', to: 'ETERNAL' });
  assert.deepEqual(res.json.results[0], { symbol: 'ETERNAL', yahoo: 'ETERNAL.NS', name: 'Eternal Limited', exchange: 'NSE', type: 'EQUITY', sector: 'Consumer Cyclical', industry: 'Internet Retail' });
});

test('nse: index constituents and the equities list from the archives', async () => {
  const { default: nse, parseIndexCsv, parseEquitiesCsv } = await load('nse');
  const IDX = ['Company Name,Industry,Symbol,Series,ISIN Code', 'Adani Enterprises Ltd.,Metals & Mining,ADANIENT,EQ,INE423A01024', 'BSE Ltd.,Financial Services,BSE,EQ,INE118H01025', ''].join('\r\n');
  assert.deepEqual(parseIndexCsv(IDX), [{ symbol: 'ADANIENT', name: 'Adani Enterprises', industry: 'Metals & Mining' }, { symbol: 'BSE', name: 'BSE', industry: 'Financial Services' }]);
  const EQ = ['SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING', '20MICRONS,20 Microns Limited,EQ,06-OCT-2008', 'M&M,Mahindra & Mahindra Limited,EQ,17-NOV-1995', ''].join('\n');
  assert.deepEqual(parseEquitiesCsv(EQ), [['20MICRONS', '20 Microns', 'EQ'], ['M&M', 'Mahindra & Mahindra', 'EQ']]);
  mockFetch(url => /ind_nifty50list/.test(url) ? text(IDX) : /EQUITY_L/.test(url) ? text(EQ) : text('', 404));
  let res = await call(nse, '/api/nse/?kind=index&name=nifty50');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.items.length, 2);
  assert.match(calls[0], /nsearchives\.nseindia\.com\/content\/indices\/ind_nifty50list\.csv/);
  res = await call(nse, '/api/nse/?kind=index&name=../../etc');
  assert.equal(res.statusCode, 400);
  res = await call(nse, '/api/nse/?kind=equities');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json.fields, ['symbol', 'name', 'series']);
  assert.equal(res.json.items[1][0], 'M&M');
});

test('nse: results use the period profit when "attributable to owners" is filed as 0', async () => {
  const { quarterRow } = await load('nse');
  const q = { end: '2026-09-30', format: 'ind-as', values: { revenue: 13330700000, profit_owners: 0, profit: 2635621000 } };
  assert.equal(quarterRow(q, 'Consolidated').netProfit, 263.56);
  const q2 = { end: '2026-09-30', format: 'ind-as', values: { revenue: 1e10, profit_owners: 5e8, profit: 6e8 } };
  assert.equal(quarterRow(q2, 'Consolidated').netProfit, 50);
});

test('api routes are not an open proxy: own site, localhost or allow-listed origins only, plus a per-IP limit', async () => {
  const lib = await load('_lib');
  const remote = (headers, ip = '203.0.113.5') => ({ method: 'GET', url: '/api/search?q=tcs', headers: { host: 'markets.example.app', ...headers }, socket: { remoteAddress: ip } });
  const run = req => { const res = fakeRes(); const refused = lib.methodGuard(req, res); return { refused, res }; };
  lib.resetRateLimit();
  assert.equal(run(remote({ referer: 'https://markets.example.app/16-marketlens/' })).refused, false, 'own pages');
  assert.equal(run(remote({ origin: 'http://127.0.0.1:5173' })).refused, false, 'localhost origin');
  assert.equal(run(remote({ 'sec-fetch-site': 'same-origin' })).refused, false, 'browser with the Referer stripped');
  const evil = run(remote({ origin: 'https://evil.example' }));
  assert.equal(evil.refused, true); assert.equal(evil.res.statusCode, 403); assert.equal(evil.res.json.code, 'FORBIDDEN');
  assert.equal(run(remote({})).res.statusCode, 403, 'curl with no Origin/Referer from the internet');
  assert.equal(run({ method: 'GET', url: '/', headers: {}, socket: { remoteAddress: '127.0.0.1' } }).refused, false, 'local runner, no headers');
  process.env.MARKETLENS_ALLOWED_ORIGINS = 'https://friend.example';
  assert.equal(run(remote({ origin: 'https://friend.example' })).refused, false);
  delete process.env.MARKETLENS_ALLOWED_ORIGINS;
  // rate limit
  lib.resetRateLimit();
  const max = lib.RATE.max; lib.RATE.max = 3;
  const r = [1, 2, 3, 4].map(() => run(remote({ referer: 'https://markets.example.app/' }, '198.51.100.9')));
  assert.deepEqual(r.map(x => x.res.statusCode), [200, 200, 200, 429]);
  assert.ok(Number(r[3].res.headers['retry-after']) > 0);
  assert.equal(run(remote({ referer: 'https://markets.example.app/' }, '198.51.100.10')).refused, false, 'other IPs unaffected');
  assert.equal([1, 2, 3, 4, 5].every(() => !run({ method: 'GET', url: '/', headers: {}, socket: { remoteAddress: '::1' } }).refused), true, 'loopback is not limited');
  lib.RATE.max = max; lib.resetRateLimit();
  // the real handlers use the guard
  const { default: search } = await load('search');
  const res = fakeRes(); await search(remote({ origin: 'https://evil.example' }), res);
  assert.equal(res.statusCode, 403);
});

test('on Vercel a request with no Origin, Referer or same-origin signal is refused (no loopback pass)', async () => {
  const lib = await load('_lib');
  const old = process.env.VERCEL; process.env.VERCEL = '1';
  try {
    const req = h => ({ headers: Object.assign({ host: 'preem-projects.vercel.app' }, h), socket: { remoteAddress: '127.0.0.1' } });
    assert.equal(lib.allowedCaller(req({})), false);
    assert.equal(lib.allowedCaller(req({ referer: 'https://preem-projects.vercel.app/16-marketlens/' })), true);
    assert.equal(lib.allowedCaller(req({ origin: 'https://evil.example' })), false);
  } finally { if (old === undefined) delete process.env.VERCEL; else process.env.VERCEL = old; }
});
