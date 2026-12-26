// Downloads two years of 60-minute bars (the longest intraday history Yahoo serves) for the NIFTY 500 through the
// site's /api/chart route, into the git-ignored research/data folder. Used by ml.mjs.
//   node 16-marketlens/research/fetch-hourly.mjs [siteBase]
// Note: the lists are today's index members, so the data has survivorship bias (stocks that left the index are missing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, 'data');
const BASE = (process.argv[2] || 'https://preem-projects.vercel.app').replace(/\/$/, '');
const H = { headers: { Referer: BASE + '/16-marketlens/' } };   // /api only serves the site's own pages
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(url) { for (let a = 0; a < 4; a++) { try { const r = await fetch(url, H); if (r.ok) return await r.json(); } catch { /* retry */ } await sleep(3000); } throw new Error('failed: ' + url); }
const list = name => json(BASE + '/api/nse?kind=index&name=' + name).then(r => r.items.map(x => x.symbol));
const n50 = await list('nifty50'), nx = await list('niftynext50'), n500 = await list('nifty500');
const all = [...new Set([...n50, ...nx, ...n500])], out = {};
for (let i = 0; i < all.length; i += 10) {
  const b = await json(BASE + '/api/chart?symbols=' + encodeURIComponent(all.slice(i, i + 10).join(',')) + '&interval=60m&range=2y');
  for (const [k, v] of Object.entries(b.results || {})) out[k] = v.ok ? v.bars.map(x => [x.t, x.o, x.h, x.l, x.c, x.v]) : null;
  if (i % 100 === 0) console.log(i + 10, 'of', all.length);
}
fs.writeFileSync(path.join(OUT, 'h60.json'), JSON.stringify({ fetched: new Date().toISOString(), lists: { nifty50: n50, next50: nx, nifty500: n500 }, bars: out }));
console.log('stocks with bars', Object.values(out).filter(Boolean).length, 'of', all.length);
