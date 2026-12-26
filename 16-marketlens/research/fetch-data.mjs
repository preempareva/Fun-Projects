// Fetch the research data into research/data/ (git-ignored): 60 days of 5-minute bars for NIFTY 50, NIFTY Next 50
// and the rest of the NIFTY 500 through the site's own /api/chart, plus the NIFTY 500 list with industries.
// Usage: node 16-marketlens/research/fetch-data.mjs [base]   (base defaults to the live site; a local run.mjs works too)
// Yahoo keeps 60 days of 5-minute bars, so a later fetch covers a later window: record the dates you used.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, 'data');
const BASE = (process.argv[2] || 'https://preem-projects.vercel.app').replace(/\/$/, '');
const H = { headers: { Referer: BASE + '/16-marketlens/' } };   // /api only serves the site's own pages
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(url) { for (let a = 0; a < 3; a++) { try { const r = await fetch(url, H); if (r.ok) return await r.json(); } catch { /* retry */ } await sleep(2000); } throw new Error('failed: ' + url); }
async function bars(symbols) {
  const out = {};
  for (let i = 0; i < symbols.length; i += 10) {
    const b = await json(BASE + '/api/chart?symbols=' + encodeURIComponent(symbols.slice(i, i + 10).join(',')) + '&interval=5m&range=60d');
    for (const [k, v] of Object.entries(b.results || {})) out[k] = v.ok ? v.bars : null;
    await sleep(400);
  }
  return out;
}
const list = name => json(BASE + '/api/nse?kind=index&name=' + name).then(r => r.items);
const n50 = await list('nifty50'), nx = await list('niftynext50'), n500 = await list('nifty500');
fs.writeFileSync(path.join(OUT, 'nifty500-list.json'), JSON.stringify(n500));
const have = new Set([...n50, ...nx].map(x => x.symbol));
for (const [file, syms] of [['nifty50.json', n50.map(x => x.symbol)], ['next50.json', nx.map(x => x.symbol)], ['rest400.json', n500.map(x => x.symbol).filter(s => !have.has(s))]]) {
  const b = await bars(syms); fs.writeFileSync(path.join(OUT, file), JSON.stringify(b));
  const ok = Object.values(b).filter(Boolean);
  console.log(file, ok.length + ' of ' + syms.length, ok.length ? ok[0][0].d + ' to ' + ok[0][ok[0].length - 1].d : '');
}
