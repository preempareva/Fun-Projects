// GET /api/search/?q=reliance
// Yahoo Finance symbol search, kept to NSE (.NS) and BSE (.BO) equities and Indian indices (^).
// For a BSE row, "symbol" is the bare code (as for NSE); chart it with the "yahoo" value (XYZ.BO).
import { methodGuard, params, ok, fail, failFrom, yahoo } from './_lib.mjs';

const SOURCE = 'Yahoo Finance search (unofficial)';
const Q = /^[A-Za-z0-9 &.\-]{1,40}$/;
const INDIAN_INDEX_EXCHANGES = new Set(['NSI', 'BSE', 'BOM']);
// NSE companies that changed symbol or name: Yahoo's search knows only the new one ("zomato" finds nothing).
export const RENAMED = {
  ZOMATO: 'ETERNAL', TATAMOTORS: 'TMPV', 'TATA MOTORS': 'TMPV', MOTHERSUMI: 'MOTHERSON', ADANITRANS: 'ADANIENSOL',
  MINDTREE: 'LTIM', LTI: 'LTIM', CADILAHC: 'ZYDUSLIFE', PVR: 'PVRINOX', GMRINFRA: 'GMRAIRPORT', SRTRANSFIN: 'SHRIRAMFIN',
  INFRATEL: 'INDUSTOWER', IBULHSGFIN: 'SAMMAANCAP', AMARAJABAT: 'ARE&M', HDFC: 'HDFCBANK', MCDOWELL: 'UNITDSPR', 'MCDOWELL-N': 'UNITDSPR',
};
export function renamedTo(q) { return RENAMED[String(q || '').trim().toUpperCase()] || null; }

export function filterQuotes(quotes) {
  const out = [];
  const seen = new Set();
  for (const x of quotes || []) {
    const ysym = String((x && x.symbol) || '').toUpperCase();
    const type = String((x && x.quoteType) || '').toUpperCase();
    let row = null;
    if (type === 'EQUITY' && /\.(NS|BO)$/.test(ysym)) {
      row = { symbol: ysym.slice(0, -3), yahoo: ysym, exchange: ysym.endsWith('.NS') ? 'NSE' : 'BSE', type: 'EQUITY' };
    } else if (type === 'INDEX' && ysym.startsWith('^') && INDIAN_INDEX_EXCHANGES.has(String(x.exchange || '').toUpperCase())) {
      row = { symbol: ysym, yahoo: ysym, exchange: 'INDEX', type: 'INDEX' };
    }
    if (!row || seen.has(ysym)) continue;
    seen.add(ysym);
    const r = { symbol: row.symbol, yahoo: row.yahoo, name: x.longname || x.shortname || row.symbol, exchange: row.exchange, type: row.type };
    if (x.sector || x.sectorDisp) r.sector = x.sectorDisp || x.sector;
    if (x.industry || x.industryDisp) r.industry = x.industryDisp || x.industry;
    out.push(r);
  }
  return out;
}

export default async function handler(req, res) {
  if (methodGuard(req, res)) return;
  try {
    const q = (params(req).get('q') || '').trim();
    if (!Q.test(q)) return fail(res, 'BAD_INPUT', 'q must be 1-40 letters, digits, spaces or & . -', SOURCE);
    const renamed = renamedTo(q);
    const r = await yahoo(`/v1/finance/search?q=${encodeURIComponent(renamed || q)}&quotesCount=10&newsCount=0`);
    let doc;
    try { doc = JSON.parse(r.text); } catch { return fail(res, 'UPSTREAM', 'Yahoo search sent something unexpected.', SOURCE); }
    const extra = renamed ? { renamed: { from: q.toUpperCase(), to: renamed } } : {};
    return ok(res, SOURCE, { q, ...extra, results: filterQuotes(doc && doc.quotes) }, 86400, 86400);
  } catch (err) {
    return failFrom(res, err, SOURCE);
  }
}
