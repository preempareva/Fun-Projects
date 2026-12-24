// Screenshots of every app for visual review.
//   node tests/screenshots.mjs <outDir> [app1,app2] [--mobile]
// Serves the repo, opens each app in headless Edge/Chrome and saves <app>.png (desktop 1280x860,
// or 390x844 with --mobile). Optional per-app setup: ?demo=1 is passed so apps can show sample data.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || 'shots');
const pick = (process.argv[3] && !process.argv[3].startsWith('--')) ? process.argv[3].split(',') : null;
const mobile = process.argv.includes('--mobile');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const port = server.address().port;
const exe = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .filter(Boolean).find(p => fs.existsSync(p));
if (!exe) { console.error('No Edge or Chrome found. Set BROWSER.'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'funprojects-shots-'));
const dbgPort = 9800 + Math.floor(Math.random() * 150);
const browser = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--enable-unsafe-swiftshader', '--hide-scrollbars', `--user-data-dir=${profile}`, `--remote-debugging-port=${dbgPort}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const apps = ['', '01-tripper', '02-media-sorter', '03-notch-prompter', '04-closetly', '05-bloom', '06-puff-tracker', '07-chat-verdict', '08-freebuy', '09-project-planner', '10-footed', '11-lyric-lab', '12-reel-lab', '13-preem-os', '14-pit-wall', '15-opspilot', '16-marketlens', '17-tenderbridge']
  .filter(a => !pick || pick.some(p => (a || 'index').includes(p)));
try {
  let targets;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json`)).json(); } catch { await sleep(500); } }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const [w, h] = mobile ? [390, 844] : [1280, 860];
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  for (const app of apps) {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/${app ? app + '/' : ''}?demo=1` });
    await sleep(app === '01-tripper' ? 6000 : 2500);
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const name = (app || 'index') + (mobile ? '-m' : '') + '.png';
    fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64'));
    console.log('saved', name);
  }
  ws.close();
} finally {
  browser.kill(); server.close();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ } process.exit(0); }, 800);
}
