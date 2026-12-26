#!/usr/bin/env node
// One launcher for every project in this repo. Each project's run.cmd calls it.
//
//   node shared/run.mjs                       home page with every app
//   node shared/run.mjs 05-bloom              one app in the browser
//   node shared/run.mjs 16-marketlens app     the full app: database, API and web
//   node shared/run.mjs 16-marketlens demo    the browser prototype, without asking
//   node shared/run.mjs 03-notch-prompter desktop
//
// Ctrl+C stops everything this script started (and the full app's database).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';

// Projects that also have a real application in app/.
const APPS = {
  '15-opspilot': {
    name: 'OpsPilot', pkg: 'opspilot', api: 8000, web: 3000, db: 54329,
    login: 'owner@shakti.example / sample-pass-1 (also manager@ and operator@)',
  },
  '16-marketlens': {
    name: 'MarketLens', pkg: 'marketlens', api: 8011, web: 3011, db: 54330,
    login: 'demo@marketlens.example / sample-pass-1',
  },
  '17-tenderbridge': {
    name: 'TenderBridge', pkg: 'tenderbridge', api: 8012, web: 3012, db: 54331,
    login: 'anita@sample.example / sample-password-1 (also vikram@, farah@, suresh@, kulkarni@)',
  },
};

const [folderArg, modeArg] = process.argv.slice(2);
const folder = folderArg ? folderArg.replace(/[\\/]+$/, '') : '';
if (folder && !fs.existsSync(path.join(ROOT, folder, 'index.html'))) {
  console.error(`No app called "${folder}" here. Folders: ${fs.readdirSync(ROOT).filter(d => /^\d\d-/.test(d)).join(', ')}`);
  process.exit(2);
}

const children = [];
let stopping = false;
const cleanups = [];

function openBrowser(url) {
  if (process.env.RUN_NO_BROWSER) return; // used by tests
  const cmd = WIN ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true, windowsVerbatimArguments: WIN }).unref(); } catch { /* user can open it */ }
}

function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

function answers(port, host) {
  return new Promise(resolve => {
    const s = net.connect({ port, host });
    s.setTimeout(800);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}

// True when something is listening on the port, over IPv4 or IPv6 (Next.js may use either).
async function inUse(port) {
  return (await answers(port, '127.0.0.1')) || (await answers(port, '::1')) || !(await portFree(port));
}

function has(cmd) {
  return spawnSync(WIN ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0;
}

// npm ci installs exactly what the lockfile says and never rewrites it.
function npmInstall(dir) {
  return fs.existsSync(path.join(dir, 'package-lock.json')) ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund';
}

function run(cmd, cwd, label) {
  // Runs a setup command to the end, output shown. Returns true when it worked.
  console.log(`\n> ${label || cmd}`);
  return spawnSync(cmd, { cwd, shell: true, stdio: 'inherit' }).status === 0;
}

function start(cmd, cwd, tag) {
  // Starts a long-running process and prefixes its output.
  const child = spawn(cmd, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const pipe = stream => readline.createInterface({ input: stream }).on('line', l => console.log(`[${tag}] ${l}`));
  pipe(child.stdout); pipe(child.stderr);
  // Ctrl+C reaches the children too; wait a moment so a normal stop is not reported as a crash.
  child.on('exit', code => setTimeout(() => {
    if (!stopping) { console.log(`\n[${tag}] stopped (exit ${code}). Shutting the rest down.`); shutdown(2); }
  }, 1500));
  children.push(child);
  return child;
}

function killTree(child) {
  if (child.exitCode !== null) return;
  if (WIN) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); } }
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping...');
  for (const c of children) killTree(c);
  for (const f of cleanups) { try { f(); } catch { /* keep going */ } }
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function waitFor(port, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await inUse(port)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

// ---------- static apps (no build step) ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.mp4': 'video/mp4', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.ics': 'text/calendar', '.gpx': 'application/gpx+xml',
};

// /api/<name> and /api/<name>/ run api/<name>.mjs (the same files Vercel deploys as functions).
const apiHandlers = new Map();
function apiJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function serveApi(name, req, res) {
  const file = path.join(ROOT, 'api', name + '.mjs');
  if (!/^[a-z]+$/.test(name) || name.startsWith('_') || !fs.existsSync(file)) {
    return apiJson(res, 404, { ok: false, error: 'No such API endpoint.', code: 'NOT_FOUND', source: 'MarketLens' });
  }
  try {
    if (!apiHandlers.has(name)) apiHandlers.set(name, import(pathToFileURL(file).href).then(m => m.default));
    await (await apiHandlers.get(name))(req, res);
  } catch (err) {
    apiHandlers.delete(name);
    console.error(`[api/${name}] ${(err && err.stack) || err}`);
    if (!res.headersSent) apiJson(res, 500, { ok: false, error: 'The local API handler crashed: ' + ((err && err.message) || err), code: 'UPSTREAM', source: 'MarketLens' });
    else res.end();
  }
}

async function serveStatic() {
  let port = 8080;
  while (!(await portFree(port))) { port++; if (port > 8120) { console.error('Ports 8080-8120 are all busy.'); process.exit(2); } }
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
    const api = p.match(/^\/api\/([^/]*)\/?$/);
    if (api) return serveApi(api[1], req, res);
    let file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      if (!p.endsWith('/')) { res.writeHead(301, { Location: p + '/' }); return res.end(); }
      file = path.join(file, 'index.html');
    }
    if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}/${folder ? folder + '/' : ''}`;
    console.log(`\n${folder || 'Fun Projects'} is running at ${url}`);
    console.log('Leave this window open while you use it. Press Ctrl+C to stop.\n');
    openBrowser(url);
  });
}

// ---------- full applications (database + API + web) ----------
async function runApp(id) {
  const a = APPS[id];
  const dir = path.join(ROOT, id, 'app');
  const api = path.join(dir, 'api');
  const web = path.join(dir, 'web');
  console.log(`Starting the full ${a.name} app (database ${a.db}, API ${a.api}, web ${a.web}).`);

  const missing = ['node', 'npm', 'uv'].filter(c => !has(c));
  if (missing.length) {
    console.error(`\nMissing: ${missing.join(', ')}. Install Node 20+ (nodejs.org) and uv (docs.astral.sh/uv), then run this again.`);
    console.error('The browser demo needs neither: run this file again and pick 1.');
    process.exit(2);
  }
  const webUrl = `http://localhost:${a.web}`;
  const apiBusy = await inUse(a.api);
  const webBusy = await inUse(a.web);
  if (apiBusy && webBusy) {
    console.log(`\nPorts ${a.api} and ${a.web} are already in use: ${a.name} looks like it is already running. Opening ${webUrl}.`);
    openBrowser(webUrl);
    return;
  }
  if (apiBusy || webBusy) {
    console.error(`\nPort ${apiBusy ? a.api : a.web} is already used by another program. Close it and run this again.`);
    process.exit(2);
  }

  if (!fs.existsSync(path.join(dir, 'tools', 'devdb', 'node_modules'))) {
    if (!run(npmInstall(path.join(dir, 'tools', 'devdb')), path.join(dir, 'tools', 'devdb'),'First run: downloading the Postgres database files (once)')) process.exit(2);
  }
  if (!run('uv run --project api python scripts/devdb.py init', dir, 'Starting the database and applying migrations')) process.exit(2);
  cleanups.push(() => {
    console.log('Stopping the database...');
    spawnSync('uv run --project api python scripts/devdb.py stop', { cwd: dir, shell: true, stdio: 'ignore' });
  });

  const marker = path.join(dir, '.devdb', 'sample-loaded');
  if (!fs.existsSync(marker)) {
    console.log('\n> Loading the sample data (once)');
    const r = spawnSync(`uv run python -m ${a.pkg}.sample`, { cwd: api, shell: true, encoding: 'utf8' });
    const text = `${r.stdout || ''}${r.stderr || ''}`;
    const already = /already exists|EMAIL_TAKEN/i.test(text);
    if (r.status === 0 || already) {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, new Date().toISOString());
      console.log(r.status === 0 ? (r.stdout || '').trim() : 'The sample data is already there.');
    } else {
      console.log(text.trim().split(/\r?\n/).slice(-6).join('\n'));
      console.log('The sample data did not load (see above). You can still sign up for a new account. Carrying on.');
    }
  }
  if (!fs.existsSync(path.join(web, 'node_modules'))) {
    if (!run(npmInstall(web), web,'First run: installing the web app (once, takes a few minutes)')) shutdown(2);
  }

  start(`uv run uvicorn ${a.pkg}.main:app --port ${a.api}`, api, 'api');
  start('npm run dev', web, 'web');
  if (!(await waitFor(a.api, 120))) { console.error('The API did not start; see the [api] lines above.'); shutdown(2); }
  if (!(await waitFor(a.web, 180))) { console.error('The web app did not start; see the [web] lines above.'); shutdown(2); }
  console.log(`\n${a.name} is running at ${webUrl}`);
  console.log(`Sample sign-in: ${a.login}`);
  console.log('Leave this window open while you use it. Press Ctrl+C to stop everything, including the database.\n');
  openBrowser(webUrl);
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans.trim()); }));
}

// ---------- main ----------
if (folder === '03-notch-prompter' && modeArg === 'desktop') {
  const py = WIN ? 'pythonw' : 'python3';
  spawn(py, [path.join(ROOT, folder, 'desktop', 'notch_prompter.py'), ...process.argv.slice(4)], { stdio: 'ignore', detached: true }).unref();
  console.log('NotchPrompter desktop started.');
} else if (APPS[folder]) {
  let mode = modeArg;
  if (!mode) {
    if (process.stdin.isTTY) {
      console.log(`${APPS[folder].name}\n  1  Quick demo in the browser (no setup, sample data)\n  2  Full app: database, API and web (first run installs things)`);
      mode = (await ask('Pick 1 or 2 [1]: ')) === '2' ? 'app' : 'demo';
    } else mode = 'demo';
  }
  if (mode === 'app') await runApp(folder);
  else if (mode === 'live' && folder === '16-marketlens') {
    // the browser prototype plus the Dhan bridge (real-time prices for Live sim; reads prices only, never orders)
    const bridge = spawn(process.execPath, [path.join(ROOT, folder, 'dhan-bridge.mjs'), ...process.argv.slice(4)], { stdio: 'inherit' });
    const stop = () => { try { bridge.kill(); } catch (e) { /* already gone */ } };
    process.on('exit', stop); process.on('SIGINT', () => { stop(); process.exit(0); });
    bridge.on('exit', code => { if (code) console.log('The Dhan bridge stopped (code ' + code + '). The page still works with Replay.'); });
    await serveStatic();
  }
  else await serveStatic();
} else {
  await serveStatic();
}
