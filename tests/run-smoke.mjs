// End-to-end smoke tests for all apps.
//   node tests/run-smoke.mjs            run everything (Tripper needs internet for OSM / OSRM)
//   node tests/run-smoke.mjs puff,chat  run a subset
// Starts a static server for the repo, opens tests/smoke.html in headless Edge or Chrome over the
// DevTools protocol, and prints PASS / FAIL per app. Exit code 1 if anything fails.
// Set BROWSER=path\to\chrome.exe to choose the browser.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2] || '';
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

const candidates = [process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'].filter(Boolean);
const exe = candidates.find(p => fs.existsSync(p));
if (!exe) { console.error('No Edge or Chrome found. Set BROWSER=path to one.'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'funprojects-smoke-'));
const dbgPort = 9300 + Math.floor(Math.random() * 500);
const browser = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream',
  // keep timers and animation frames at full speed for the whole run: without these Edge throttles a page it thinks is
  // in the background, and a long run stalls part-way (the teleprompter stops scrolling, sleeps never return)
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, `--remote-debugging-port=${dbgPort}`, 'about:blank'], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let code = 1;
try {
  let targets;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json`)).json(); } catch { await sleep(500); } }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  // a native alert/confirm left open in an app frame would freeze the whole test page, so accept it and say so
  const dialogs = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(`${m.params.type}: ${m.params.message}`.slice(0, 120)); ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } })); }
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/tests/smoke.html${only ? '?only=' + only : ''}` });
  const t0 = Date.now();
  while (Date.now() - t0 < 600000) {
    await sleep(1500);
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__results)', returnByValue: true });
    const v = r.result && r.result.result && r.result.result.value;
    if (v && v !== 'null') {
      const results = JSON.parse(v);
      for (const x of results) console.log((x.ok ? 'PASS ' : 'FAIL ') + x.app + ': ' + x.msg);
      code = results.every(x => x.ok) ? 0 : 1;
      if (dialogs.length) console.log('\nDialogs accepted by the runner:\n  ' + dialogs.join('\n  '));
      console.log(`\n${results.filter(x => x.ok).length}/${results.length} passed`);
      break;
    }
  }
  if (code === 1 && Date.now() - t0 >= 600000) {
    // say where it stopped: the results so far and the test that never finished
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify({ current: window.__current, done: R })', returnByValue: true });
    try { const p = JSON.parse(r.result.result.value); for (const x of p.done) console.log((x.ok ? 'PASS ' : 'FAIL ') + x.app + ': ' + x.msg); console.log(`Timed out in "${p.current}" after ${p.done.length} results`); }
    catch { console.log('Timed out'); }
  }
  ws.close();
} finally {
  browser.kill(); server.close();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* browser may still hold files */ } process.exit(code); }, 800);
}
