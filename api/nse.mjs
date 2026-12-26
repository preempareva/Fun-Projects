// GET /api/nse/?kind=<kind>[&symbol=SYM]
//   kind = announcements | deals | pit | results | holidays | bands (symbols=A,B) | fo | index (name=nifty50) | equities
// Everything from NSE: www.nseindia.com/api/* through a cookie session (see _lib.mjs), the
// nsearchives.nseindia.com files without one. Ported from the india-news, india-insiders,
// india-analyst, india-scanner and india-entry skills. NSE often blocks cloud IPs: every failure
// becomes a 502 JSON with code BLOCKED or UPSTREAM.
import {
  methodGuard, params, ok, fail, ApiError, nseJson, nseArchive, yahoo, sleep, NSE, NSE_ARCHIVES,
  timing, parseSymbol, parseSymbolList, parseDate, parseTime, num, r2, istToday, addDays, nseDate,
  csvObjects, rssItems, xmlText, cleanText,
} from './_lib.mjs';

const SRC = {
  announcements: 'NSE corporate announcements',
  announcementsRss: 'NSE announcements RSS (today only)',
  deals: 'NSE bulk and block deals (last session, nsearchives)',
  pit: 'NSE SEBI PIT disclosures',
  results: 'NSE financial results (XBRL)',
  holidays: 'NSE trading holidays (CM)',
  bands: 'NSE price bands (sec_list.csv)',
  fo: 'NSE F&O list (fo_mktlots.csv)',
  index: 'NSE index constituents (nsearchives ind_*list.csv)',
  equities: 'NSE equities list (EQUITY_L.csv)',
};
const KINDS = Object.keys(SRC).filter(k => k !== 'announcementsRss');

// ---------------------------------------------------------------- announcements

const ANN_TAGS = [
  ['results', /financial result|integrated filing.{0,3}financ|results? update|limited review/i],
  ['order', /bagging|receiving of order|order (?:win|received|book)|award(?:ed)? .{0,30}(?:contract|order)|letter of (?:award|intent)|contract (?:worth|for|from)/i],
  ['board meeting', /board meeting|outcome of (?:the )?board/i],
  ['dividend/bonus/split', /\bdividend\b|\bbonus\b|sub-?division|stock split|split of|record date|book closure/i],
  ['buyback', /\bbuy-?back\b/i],
  ['deal', /acquisition|amalgamation|merger|demerger|scheme of arrangement|sale or disposal|divest|disinvest|joint venture|restructuring|\bstake\b|binding agreement/i],
  ['rating', /credit rating|\bCRISIL\b|\bICRA\b|\bCARE Ratings\b|India Ratings/i],
  ['management', /change in director|appointment|resignation|cessation|\bKMP\b|key managerial|change in management|managing director|\bCEO\b|\bCFO\b|company secretary|auditor/i],
  ['regulatory', /action\(s\) taken or orders passed|\bSEBI\b.{0,40}(?:order|notice|penalt)|show cause|penalt|\border(?:s)? passed\b|\bNCLT\b|\bCCI\b|regulator|GST demand|tax demand/i],
  ['capital', /allotment|preferential|\bQIP\b|rights issue|debenture|\bNCD\b|fund rais|initial public offer|\bIPO\b|\bESOP|\bESOS|warrants/i],
  ['insider/SAST', /insider trading|takeover|\bSAST\b|regulation 31|\bpledge|encumbrance/i],
  ['clarification', /news verification|clarification/i],
  ['meeting/call', /analysts?\/institutional|con\.? call|earnings call|investor meet|investor presentation/i],
  ['risk', /\bdefault\b|insolvency|\bIBC\b|\bfraud\b|forensic|\braid\b|search and seizure|winding up|delay in (?:payment|servicing)|suspension/i],
];
const ROUTINE = /loss of share certificate|duplicate share|copy of newspaper|newspaper publication|trading window|certificate under sebi|declaration of nav|compliance certificate|reg\.? ?74/i;

export function annCategory(subject, detail) {
  const hay = `${subject || ''} ${detail || ''}`;
  if (ROUTINE.test(hay)) return 'routine';
  const hit = ANN_TAGS.find(([, rx]) => rx.test(hay));
  return hit ? hit[0] : 'other';
}

const shortName = n => String(n || '').replace(/\s+/g, ' ').trim().replace(/[\s,.]+(?:limited|ltd\.?)$/i, '').trim();
const normName = n => String(n || '').replace(/\b(?:limited|ltd)\b\.?/gi, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function parseAnnouncementsJson(doc, symbol) {
  const rows = Array.isArray(doc) ? doc : (doc && doc.data) || [];
  return rows.map(r => {
    const subject = cleanText(r.desc);
    const detail = cleanText(r.attchmntText);
    let link = String(r.attchmntFile || '').trim();
    if (link === '-' || link === 'null') link = '';
    return {
      symbol: String(r.symbol || symbol || '').toUpperCase() || null,
      company: shortName(r.sm_name) || null,
      subject, detail,
      time: parseTime(r.an_dt || r.sort_date),
      attachment: link || null,
      category: annCategory(subject, detail),
    };
  });
}

// The public RSS of today's announcements: no symbol in it, so a company is matched on its name.
export function parseAnnouncementsRss(xml, symbol, companyName) {
  const want = companyName ? normName(companyName) : null;
  const out = [];
  for (const it of rssItems(xml)) {
    const company = xmlText(it, 'title');
    if (want && normName(company) !== want) continue;
    let detail = xmlText(it, 'description');
    let subject = '';
    const m = detail.match(/\|\s*SUBJECT:\s*(.*)$/);
    if (m) { subject = m[1].trim(); detail = detail.slice(0, m.index).trim(); }
    out.push({
      symbol: want ? symbol : null, company: shortName(company) || null, subject, detail,
      time: parseTime(xmlText(it, 'pubDate')), attachment: xmlText(it, 'link') || null,
      category: annCategory(subject, detail),
    });
  }
  return out;
}

async function companyName(sym) {
  try {
    const r = await yahoo(`/v8/finance/chart/${encodeURIComponent(sym.yahoo)}?range=1d&interval=1d`);
    const meta = JSON.parse(r.text).chart.result[0].meta;
    return meta.longName || meta.shortName || null;
  } catch { return null; }
}

async function announcements(sym, p) {
  const today = istToday();
  let url = `${NSE}/api/corporate-announcements?index=equities`;
  // recent=1 (market-wide only): the last 4 days, so the previous session's evening filings are in even after a weekend
  const recent = !sym && p.get('recent') === '1';
  if (sym) url += `&symbol=${encodeURIComponent(sym.symbol)}&from_date=${nseDate(addDays(today, -30))}&to_date=${nseDate(today)}`;
  else if (recent) url += `&from_date=${nseDate(addDays(today, -4))}&to_date=${nseDate(today)}`;
  let firstErr;
  try {
    let items = parseAnnouncementsJson(await nseJson(url), sym && sym.symbol);
    items.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
    if (recent) items = items.filter(x => x.category !== 'routine');
    return { source: SRC.announcements, data: { symbol: sym ? sym.symbol : null, items: items.slice(0, recent ? 1500 : 100) } };
  } catch (err) { firstErr = err; }
  // Fallback, as india-news does: the no-cookie RSS of today's announcements.
  try {
    const xml = await nseArchive(NSE_ARCHIVES + 'RSS/Online_announcements.xml');
    let name = null;
    if (sym) name = p.get('name') || await companyName(sym);
    if (sym && !name) throw firstErr;
    const items = parseAnnouncementsRss(xml, sym && sym.symbol, name);
    items.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
    return {
      source: SRC.announcementsRss,
      data: { symbol: sym ? sym.symbol : null, matchedName: name || undefined, items: items.slice(0, 100),
        note: `NSE's announcements API did not answer (${firstErr.message.replace(/\s*NSE often.*$/, '')}); this is the public RSS, which carries today's announcements only${sym ? ' and is matched on the company name' : ''}.` },
    };
  } catch { throw firstErr; }
}

// ---------------------------------------------------------------- deals

export function parseDealsCsv(text, kind) {
  const { hdr, rows } = csvObjects(text);
  for (const need of ['Date', 'Symbol', 'Client Name', 'Buy/Sell', 'Quantity Traded']) {
    if (!hdr.includes(need)) throw new ApiError('UPSTREAM', `NSE's ${kind}.csv does not have the expected columns.`);
  }
  const out = [];
  for (const r of rows) {
    if (!r.Symbol) continue;
    const side = String(r['Buy/Sell'] || '').toUpperCase();
    out.push({
      date: parseDate(r.Date), symbol: r.Symbol.toUpperCase(), company: r['Security Name'] || null,
      client: (r['Client Name'] || '').replace(/\s+/g, ' ').trim(),
      side: side.startsWith('B') ? 'BUY' : side.startsWith('S') ? 'SELL' : side,
      qty: num(r['Quantity Traded']), price: num(r['Trade Price / Wght. Avg. Price']), kind,
      remarks: r.Remarks && r.Remarks !== '-' ? r.Remarks : null,
    });
  }
  return out;
}

async function deals(sym) {
  const items = [], notes = [];
  let lastErr = null;
  for (const [n, kind] of ['bulk', 'block'].entries()) {
    if (n) await sleep(timing.nsePauseMs);
    try { items.push(...parseDealsCsv(await nseArchive(`${NSE_ARCHIVES}equities/${kind}.csv`), kind)); }
    catch (err) { lastErr = err; notes.push(`${kind}.csv: ${err.message}`); }
  }
  if (notes.length === 2) throw lastErr;
  const mine = sym ? items.filter(d => d.symbol === sym.symbol) : items;
  const dates = items.map(d => d.date).filter(Boolean).sort();
  return {
    source: SRC.deals,
    data: { symbol: sym ? sym.symbol : null, session: dates.length ? dates[dates.length - 1] : null, items: mine,
      ...(notes.length ? { note: notes.join(' ') } : {}) },
  };
}

// ---------------------------------------------------------------- PIT

function pitAction(txn, mode) {
  const t = String(txn || '').toLowerCase(), m = String(mode || '').toLowerCase();
  if (t.includes('pledge') || m.includes('pledge') || m.includes('revok')) {
    if (t.includes('revok') || m.includes('revok')) return 'Pledge Revoked';
    if (m.includes('creation')) return 'Pledge Created';
    if (m.includes('invoc') || t.includes('invoke')) return 'Pledge Invoked';
    return 'Pledge';
  }
  if (t.startsWith('buy')) return 'Buy';
  if (t.startsWith('sell')) return 'Sell';
  return txn ? String(txn).trim() : null;
}

function pitMode(mode) {
  const m = String(mode || '').toLowerCase();
  if (m.includes('esop') || m.includes('esos')) return 'ESOP';
  if (m.startsWith('market')) return 'Market';
  if (m.includes('off market') || m.includes('off-market')) return 'Off-market';
  if (m.includes('gift')) return 'Gift';
  if (m.includes('pledge') || m.includes('revok')) return 'Pledge';
  if (m.includes('inter') && m.includes('se')) return 'Inter-se transfer';
  if (m === 'others') return 'Other';
  return mode ? String(mode).trim() : null;
}

export function parsePit(doc) {
  if (!doc || typeof doc !== 'object' || !('data' in doc)) throw new ApiError('UPSTREAM', 'NSE sent something that is not a PIT list.');
  const rows = (doc.data || []).map(r => {
    const value = num(r.secVal);
    const from = parseDate(r.acqfromDt);
    return {
      symbol: String(r.symbol || '').toUpperCase(), company: r.company || null,
      person: String(r.acqName || '').replace(/\s+/g, ' ').trim(), category: r.personCategory || null,
      type: pitAction(r.tdpTransactionType, r.acqMode), qty: num(r.secAcq), value: value === 0 ? null : value,
      from, to: parseDate(r.acqtoDt) || from, intimated: parseDate(r.intimDt),
      disclosed: parseTime(r.date) || parseDate(r.date), mode: pitMode(r.acqMode), security: r.secType || null,
    };
  });
  rows.sort((a, b) => String(b.disclosed || '').localeCompare(String(a.disclosed || '')));
  return rows;
}

async function pit(sym) {
  const today = istToday();
  const since = addDays(today, sym ? -365 : -7);
  let url = `${NSE}/api/corporates-pit?index=equities`;
  if (sym) url += `&symbol=${encodeURIComponent(sym.symbol)}`;
  url += `&from_date=${nseDate(since)}&to_date=${nseDate(today)}`;
  let items = parsePit(await nseJson(url));
  if (sym) items = items.filter(r => r.symbol === sym.symbol);
  const note = !sym && !items.length
    ? 'NSE answers the whole-market PIT query with an empty list for scripts (seen 2026-10-23 and 2026-12-25): ask for one symbol.'
    : undefined;
  return { source: SRC.pit, data: { symbol: sym ? sym.symbol : null, from: since, to: today, items: items.slice(0, 300), note } };
}

// ---------------------------------------------------------------- results (XBRL)

const CONCEPTS = {
  revenue: ['RevenueFromOperations'],
  other_income: ['OtherIncome'],
  total_income: ['Income'],
  finance_costs: ['FinanceCosts'],
  depreciation: ['DepreciationDepletionAndAmortisationExpense'],
  pbt_before_exceptional: ['ProfitBeforeExceptionalItemsAndTax'],
  exceptional: ['ExceptionalItemsBeforeTax', 'ExceptionalItems'],
  pbt: ['ProfitBeforeTax', 'ProfitLossFromOrdinaryActivitiesBeforeTax'],
  profit_owners: ['ProfitOrLossAttributableToOwnersOfParent', 'ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates'],
  profit: ['ProfitLossForPeriod', 'ProfitLossForThePeriod'],
  eps_diluted: ['DilutedEarningsLossPerShareFromContinuingAndDiscontinuedOperations', 'DilutedEarningsLossPerShareFromContinuingOperations',
    'DilutedEarningsPerShareAfterExtraordinaryItems', 'DilutedEarningsPerShareBeforeExtraordinaryItems',
    'BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations', 'BasicEarningsPerShareAfterExtraordinaryItems'],
  interest_earned: ['InterestEarned'],
  interest_expended: ['InterestExpended'],
  ppop: ['OperatingProfitBeforeProvisionAndContingencies'],
};
const CRORE = 1e7;

const dmy = t => parseDate(String(t || '').trim());

export function listFilings(integrated, legacy) {
  const rows = [];
  const intRows = Array.isArray(integrated) ? integrated : (integrated && integrated.data) || [];
  for (const x of intRows) {
    if (!String(x.type || 'Financials').includes('Financ')) continue;
    const end = dmy(x.qe_Date);
    if (!end || !x.xbrl) continue;
    const basis = /^(stand|non)/i.test(x.consolidated || '') ? 'Standalone' : 'Consolidated';
    rows.push({ end, basis, xbrl: x.xbrl, ixbrl: x.ixbrl || null, filed: parseTime(x.broadcast_Date), company: x.cmName || x.smName || null });
  }
  for (const x of Array.isArray(legacy) ? legacy : (legacy && legacy.data) || []) {
    if (/^cumul/i.test(x.cumulative || '') || !x.xbrl) continue;
    if ((x.period || 'Quarterly') !== 'Quarterly') continue;
    const end = dmy(x.toDate);
    if (!end) continue;
    const basis = /^(non|stand)/i.test(x.consolidated || '') ? 'Standalone' : 'Consolidated';
    rows.push({ end, basis, xbrl: x.xbrl, ixbrl: null, filed: parseTime(x.broadCastDate || x.filingDate), company: x.companyName || null });
  }
  const best = new Map();
  for (const r of rows) {
    const k = r.end + '|' + r.basis;
    if (!best.has(k) || (r.filed || '') > (best.get(k).filed || '')) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => b.end.localeCompare(a.end));
}

export function fiscalLabel(end) {
  const y = Number(end.slice(0, 4)), m = Number(end.slice(5, 7));
  const q = { 6: 1, 9: 2, 12: 3, 3: 4 }[m];
  const fy = y + (m > 3 ? 1 : 0);
  return q ? `Q${q} FY${String(fy % 100).padStart(2, '0')}` : end.slice(0, 7);
}

// An NSE results XBRL instance -> { start, end, values, format } for the three-month context.
export function parseXbrl(xml) {
  const text = String(xml || '');
  const ctx = new Map();
  const ctxRx = /<(?:[\w.-]+:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?context>/g;
  let m;
  while ((m = ctxRx.exec(text))) {
    const body = m[2];
    if (/<(?:[\w.-]+:)?scenario\b/.test(body)) continue;
    const s = body.match(/<(?:[\w.-]+:)?startDate>\s*([\d-]{10})/), e = body.match(/<(?:[\w.-]+:)?endDate>\s*([\d-]{10})/);
    if (s && e) ctx.set(m[1], [s[1], e[1]]);
  }
  const quarter = [...ctx].filter(([, [s, e]]) => { const d = (Date.parse(e) - Date.parse(s)) / 86400000; return d >= 80 && d <= 100; })
    .map(([id]) => id).sort((a, b) => (a !== 'OneD') - (b !== 'OneD') || a.localeCompare(b));
  if (!quarter.length) throw new ApiError('UPSTREAM', 'no three-month period in the XBRL file');
  const qid = quarter[0];
  const facts = {};
  const factRx = /<([\w.-]+):([\w.-]+)\s([^>]*?)>([^<]*)<\/\1:\2>/g;
  while ((m = factRx.exec(text))) {
    const attrs = m[3];
    const cref = attrs.match(/\bcontextRef="([^"]+)"/);
    if (!cref || cref[1] !== qid || !/\bunitRef="/.test(attrs)) continue;
    const v = Number(m[4].trim());
    if (m[4].trim() !== '' && Number.isFinite(v) && !(m[2] in facts)) facts[m[2]] = v;
  }
  const values = {};
  for (const [key, tags] of Object.entries(CONCEPTS)) {
    const t = tags.find(tag => tag in facts);
    if (t) values[key] = facts[t];
  }
  const bank = 'interest_earned' in values && !('revenue' in values);
  if (bank) values.revenue = values.total_income;
  const [start, end] = ctx.get(qid);
  return { start, end, values, format: bank ? 'bank' : 'ind-as' };
}

export function quarterRow(q, basis) {
  const v = q.values;
  const cr = x => (x == null ? null : r2(x / CRORE));
  let opProfit = null, ebitda = null;
  if (q.format === 'bank') opProfit = v.ppop != null ? v.ppop : null;
  else {
    let base = v.pbt_before_exceptional;
    if (base == null && v.pbt != null) base = v.pbt - (v.exceptional || 0);
    if (base != null && v.finance_costs != null) {
      opProfit = base + v.finance_costs - (v.other_income || 0);
      if (v.depreciation != null) ebitda = opProfit + v.depreciation;
    }
  }
  // Some companies file 0 for "attributable to owners" (IRCTC, 2026): then the period's profit is the number.
  const np = v.profit_owners != null && !(v.profit_owners === 0 && v.profit) ? v.profit_owners : v.profit;
  return {
    periodEnd: q.end, label: fiscalLabel(q.end), basis, format: q.format,
    revenue: cr(v.revenue), ebitda: cr(ebitda), opProfit: cr(opProfit), netProfit: cr(np),
    eps: v.eps_diluted != null ? r2(v.eps_diluted) : null, unit: '₹ crore',
  };
}

async function results(sym) {
  const s = encodeURIComponent(sym.symbol);
  const errs = [];
  let integrated = null, legacy = null;
  try { integrated = await nseJson(`${NSE}/api/integrated-filing-results?index=equities&symbol=${s}&period_ended=all&type=Integrated%20Filing-%20Financials`); }
  catch (err) { errs.push(err); }
  await sleep(timing.nsePauseMs);
  try { legacy = await nseJson(`${NSE}/api/corporates-financial-results?index=equities&symbol=${s}&period=Quarterly`); }
  catch (err) { errs.push(err); }
  if (!integrated && !legacy) throw errs[0];
  const rows = listFilings(integrated, legacy);
  if (!rows.length) throw new ApiError('NOT_FOUND', `NSE lists no quarterly results for ${sym.symbol} (SME and newly listed companies may have none).`);
  let mine = rows.filter(r => r.basis === 'Consolidated');
  let note = null;
  if (!mine.length) { mine = rows.filter(r => r.basis === 'Standalone'); note = 'No consolidated results filed (no subsidiaries): showing standalone.'; }
  const quarters = [], notes = note ? [note] : [];
  for (const [i, f] of mine.slice(0, 5).entries()) {
    if (!/^https:\/\/([\w-]+\.)*nseindia\.(?:com|in)\//.test(f.xbrl)) { notes.push(`skipped a filing link outside nseindia.com/.in (${f.end})`); continue; }
    if (i) await sleep(timing.nsePauseMs);
    try {
      const q = parseXbrl(await nseArchive(f.xbrl));
      if (quarters.some(x => x.periodEnd === q.end)) continue;
      quarters.push(quarterRow(q, f.basis));
    } catch (err) { notes.push(`could not read the ${f.end} filing: ${err.message}`); }
  }
  quarters.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  if (!quarters.length) notes.push('None of the XBRL files could be read: filings only.');
  if (quarters.some(q => q.format === 'bank')) notes.push('Bank format: revenue is total income, opProfit is operating profit before provisions, no EBITDA.');
  return {
    source: SRC.results,
    data: {
      symbol: sym.symbol, company: (mine[0] && mine[0].company) || null, quarters,
      filings: mine.slice(0, 12).map(f => ({ period: f.end, label: fiscalLabel(f.end), basis: f.basis, filed: f.filed, link: f.ixbrl || f.xbrl, xbrl: f.xbrl })),
      ...(notes.length ? { note: notes.join(' ') } : {}),
    },
  };
}

// ---------------------------------------------------------------- holidays, bands, F&O

export function parseHolidays(doc) {
  const list = (doc && (doc.CM || doc.holidays)) || (Array.isArray(doc) ? doc : []);
  const out = [];
  for (const it of list) {
    const date = parseDate(it.tradingDate || it.date);
    if (date) out.push({ date, name: String(it.description || it.name || 'NSE trading holiday').trim(), weekday: it.weekDay || undefined });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function parseBands(text, wanted) {
  const { hdr, rows } = csvObjects(text);
  if (!hdr.includes('Symbol') || !hdr.includes('Band')) throw new ApiError('UPSTREAM', "NSE's sec_list.csv does not have the expected columns.");
  const found = {};
  const rank = s => (s === 'EQ' ? 0 : s === 'BE' || s === 'BZ' ? 1 : 2);
  for (const r of rows) {
    const symU = String(r.Symbol || '').toUpperCase();
    if (wanted && !wanted.has(symU)) continue;
    const series = String(r.Series || '').toUpperCase();
    const n = num(r.Band);
    const band = n == null ? 'No Band' : String(n);
    if (!found[symU] || rank(series) < rank(found[symU].series)) found[symU] = { series, band };
  }
  return found;
}

export function parseFoList(text) {
  const out = new Set();
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
  for (const ln of lines) {
    const cells = ln.split(',');
    if (cells.length < 2) continue;
    const und = cells[0].trim().toUpperCase(), sym = cells[1].trim().toUpperCase();
    if (!sym || sym === 'SYMBOL' || und === 'UNDERLYING' || und.startsWith('NIFTY')) continue;
    out.add(sym);
  }
  return [...out].sort();
}

// ---------------------------------------------------------------- index constituents, equities list

export const INDEX_FILES = {
  nifty50: 'ind_nifty50list.csv', niftynext50: 'ind_niftynext50list.csv', nifty100: 'ind_nifty100list.csv',
  nifty200: 'ind_nifty200list.csv', nifty500: 'ind_nifty500list.csv', niftybank: 'ind_niftybanklist.csv',
  niftyit: 'ind_niftyitlist.csv', niftymidcap100: 'ind_niftymidcap100list.csv', niftysmallcap100: 'ind_niftysmallcap100list.csv',
};

// ind_nifty50list.csv -> [{ symbol, name, industry }] (Company Name, Industry, Symbol, Series, ISIN Code)
export function parseIndexCsv(text) {
  const { hdr, rows } = csvObjects(text);
  if (!hdr.includes('Symbol')) throw new ApiError('UPSTREAM', "NSE's index list does not have the expected columns.");
  return rows.filter(r => r.Symbol).map(r => ({
    symbol: r.Symbol.toUpperCase(), name: shortName(r['Company Name']) || r.Symbol, industry: r.Industry || null,
  }));
}

// EQUITY_L.csv -> [[symbol, name, series]] (compact: about 2,000 rows)
export function parseEquitiesCsv(text) {
  const { hdr, rows } = csvObjects(text);
  if (!hdr.includes('SYMBOL')) throw new ApiError('UPSTREAM', "NSE's EQUITY_L.csv does not have the expected columns.");
  return rows.filter(r => r.SYMBOL).map(r => [r.SYMBOL.toUpperCase(), shortName(r['NAME OF COMPANY']) || r.SYMBOL, (r.SERIES || '').toUpperCase()]);
}

// ---------------------------------------------------------------- handler

const CACHE = { announcements: 300, deals: 900, pit: 900, results: 3600, holidays: 86400, bands: 86400, fo: 86400, index: 86400, equities: 86400 };

export default async function handler(req, res) {
  if (methodGuard(req, res)) return;
  const p = params(req);
  const kind = (p.get('kind') || '').trim().toLowerCase();
  const source = SRC[kind] || 'NSE';
  try {
    if (!KINDS.includes(kind)) return fail(res, 'BAD_INPUT', `kind must be one of ${KINDS.join(', ')}.`, source);
    let sym = null;
    if (p.get('symbol') && kind !== 'bands') {
      sym = parseSymbol(p.get('symbol'));
      if (!sym || sym.exchange === 'INDEX') return fail(res, 'BAD_INPUT', 'symbol must be an NSE equity symbol such as RELIANCE.', source);
    }
    let out;
    if (kind === 'announcements') out = await announcements(sym, p);
    else if (kind === 'deals') out = await deals(sym);
    else if (kind === 'pit') out = await pit(sym);
    else if (kind === 'results') {
      if (!sym) return fail(res, 'BAD_INPUT', 'results needs a symbol, e.g. kind=results&symbol=RELIANCE.', source);
      out = await results(sym);
    } else if (kind === 'holidays') {
      const items = parseHolidays(await nseJson(`${NSE}/api/holiday-master?type=trading`));
      if (!items.length) throw new ApiError('UPSTREAM', "NSE's holiday list came back empty.");
      out = { source, data: { items } };
    } else if (kind === 'bands') {
      const syms = parseSymbolList(p.get('symbols') || p.get('symbol'), 60);
      if (syms.some(s => s.exchange === 'INDEX')) return fail(res, 'BAD_INPUT', 'bands takes NSE equity symbols, not indices.', source);
      const wanted = new Set(syms.map(s => s.symbol));
      const found = parseBands(await nseArchive(`${NSE_ARCHIVES}equities/sec_list.csv`), wanted);
      const bands = {};
      for (const s of syms) bands[s.symbol] = found[s.symbol] || null;
      out = { source, data: { bands } };
    } else if (kind === 'fo') {
      const symbols = parseFoList(await nseArchive(`${NSE_ARCHIVES}fo/fo_mktlots.csv`));
      if (!symbols.length) throw new ApiError('UPSTREAM', "NSE's fo_mktlots.csv had no stocks in it.");
      out = { source, data: { symbols, note: 'F&O stocks; on NSE these are the closing-auction (CAS) stocks.' } };
    }
    else if (kind === 'index') {
      const name = (p.get('name') || 'nifty50').trim().toLowerCase();
      if (!INDEX_FILES[name]) return fail(res, 'BAD_INPUT', `name must be one of ${Object.keys(INDEX_FILES).join(', ')}.`, source);
      const items = parseIndexCsv(await nseArchive(`${NSE_ARCHIVES}indices/${INDEX_FILES[name]}`));
      if (!items.length) throw new ApiError('UPSTREAM', "NSE's index list came back empty.");
      out = { source, data: { name, items } };
    } else if (kind === 'equities') {
      const items = parseEquitiesCsv(await nseArchive(`${NSE_ARCHIVES}equities/EQUITY_L.csv`));
      if (!items.length) throw new ApiError('UPSTREAM', "NSE's EQUITY_L.csv had no rows.");
      out = { source, data: { fields: ['symbol', 'name', 'series'], items } };
    }
    return ok(res, out.source, { kind, ...out.data }, CACHE[kind], CACHE[kind] * 2);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'BAD_INPUT') return fail(res, 'BAD_INPUT', err.message, source);
    if (err instanceof ApiError && err.code === 'NOT_FOUND') return fail(res, 'NOT_FOUND', err.message, source);
    if (err instanceof ApiError) return fail(res, err.code === 'BLOCKED' ? 'BLOCKED' : 'UPSTREAM', err.message, source, err.status ? { upstreamStatus: err.status } : undefined);
    // Anything else (a timeout, a network error): still the NSE 502 contract.
    return fail(res, 'UPSTREAM', 'NSE did not answer this server. NSE often refuses requests from cloud servers; try again later or run MarketLens locally.', source);
  }
}
