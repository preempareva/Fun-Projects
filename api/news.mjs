// GET /api/news/?q=Reliance%20Industries[&symbol=RELIANCE][&days=7]
// Google News RSS, India edition, built as india-news builds it. Newest first, at most 30.
// days (1-30, optional) appends Google's " when:<n>d" filter.
import { methodGuard, params, ok, fail, failFrom, get, isTimeout, ApiError, TOOL_UA, rssItems, xmlText, parseTime, parseSymbol } from './_lib.mjs';

const SOURCE = 'Google News (India edition)';
const Q = /^[A-Za-z0-9 &.,'"\-()]{1,80}$/;

export function parseGoogleNews(xml) {
  const items = [];
  for (const it of rssItems(xml)) {
    let title = xmlText(it, 'title');
    const publisher = xmlText(it, 'source');
    if (publisher && title.endsWith(' - ' + publisher)) title = title.slice(0, -(publisher.length + 3)).trimEnd();
    const link = xmlText(it, 'link');
    if (!title || !link) continue;
    items.push({ title, link, publisher: publisher || null, published: parseTime(xmlText(it, 'pubDate')) });
  }
  items.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  return items.slice(0, 30);
}

export default async function handler(req, res) {
  if (methodGuard(req, res)) return;
  try {
    const p = params(req);
    const q = (p.get('q') || '').trim();
    if (!Q.test(q)) return fail(res, 'BAD_INPUT', "q must be 1-80 letters, digits, spaces or & . , ' \" - ( )", SOURCE);
    const extra = {};
    if (p.get('symbol')) {
      const s = parseSymbol(p.get('symbol'));
      if (!s) return fail(res, 'BAD_INPUT', 'symbol is not a valid NSE/BSE symbol.', SOURCE);
      extra.symbol = s.key;
    }
    let query = q;
    if (p.get('days')) {
      const days = Number(p.get('days'));
      if (!Number.isInteger(days) || days < 1 || days > 30) return fail(res, 'BAD_INPUT', 'days must be a whole number from 1 to 30.', SOURCE);
      query += ` when:${days}d`;
    }
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query).replace(/%20/g, '+')}&hl=en-IN&gl=IN&ceid=IN:en`;
    let r;
    try {
      r = await get(url, { 'User-Agent': TOOL_UA, Accept: 'application/rss+xml, application/xml, text/xml' });
    } catch (err) {
      if (isTimeout(err)) throw new ApiError('TIMEOUT', 'Google News did not answer in time. Try again in a minute.');
      throw new ApiError('UPSTREAM', `Google News could not be reached (${err.message || err}).`);
    }
    if (r.status !== 200) return fail(res, r.status === 403 || r.status === 429 ? 'BLOCKED' : 'UPSTREAM', `Google News answered HTTP ${r.status}.`, SOURCE);
    if (!/<rss\b|<channel\b/i.test(r.text)) return fail(res, 'UPSTREAM', 'Google News sent something that is not an RSS feed.', SOURCE);
    return ok(res, SOURCE, { q, ...extra, items: parseGoogleNews(r.text) }, 600, 600);
  } catch (err) {
    return failFrom(res, err, SOURCE);
  }
}
