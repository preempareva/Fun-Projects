// Music Room bridge: runs on this PC only (127.0.0.1). It reads what Windows says is playing
// (Spotify, Apple Music, iTunes, a browser) through media.ps1, finds timed lyrics on LRCLIB,
// serves the page, and can make it the desktop wallpaper or open it full screen on the second monitor.
//
//   node bridge.mjs                 start the bridge (http://127.0.0.1:4518/)
//   node bridge.mjs --wallpaper     start it and put the room behind the desktop icons (wallpaper.ps1, tray icon)
//   node bridge.mjs --open          start it (if needed) and open the window on the second monitor
//   node bridge.mjs --startup on    start Music Room when Windows starts (off to remove)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RR = require('./core.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHARED = path.resolve(HERE, '../shared');
const PORT = +(process.env.MUSIC_ROOM_PORT || 4518);
const HOST = '127.0.0.1';
const URL_ = `http://${HOST}:${PORT}/`;
const DATA = path.join(process.env.LOCALAPPDATA || os.homedir(), 'MusicRoom');
const LYRICS_DIR = path.join(DATA, 'lyrics');
const UA = 'MusicRoom/1.0 (personal desktop lyrics display; https://github.com/preempareva/Fun-Projects)';
const args = process.argv.slice(2);

/* ---------- settings the tray icon and the page share ---------- */
const SETTINGS_FILE = path.join(DATA, 'settings.json');
let settings = { offset: 0, theme: '', monitor: 'second' };
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch {
  // first run since the rename from Record Room: keep the theme and monitor, but not the lyrics offset,
  // which was a hand fix for the browser timing the clock now corrects by itself
  try { const old = JSON.parse(fs.readFileSync(path.join(path.dirname(DATA), 'RecordRoom', 'settings.json'), 'utf8')); settings = { ...settings, theme: old.theme || '', monitor: old.monitor || 'second' }; } catch { /* first run */ }
}
function saveSettings(patch) {
  if (typeof patch.offset === 'number' && Number.isFinite(patch.offset)) settings.offset = Math.max(-10000, Math.min(10000, Math.round(patch.offset)));
  if (['', 'light', 'dark'].includes(patch.theme)) settings.theme = patch.theme;
  if (['second', 'primary'].includes(patch.monitor)) settings.monitor = patch.monitor;
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings)); } catch { /* optional */ }
}

/* ---------- now playing, from media.ps1 ---------- */
let now = { ok: false, starting: true };
let art = { id: '', buf: null, type: 'image/png' };
let ps = null, restarts = 0;

function startReader() {
  ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'media.ps1')],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buf = '';
  ps.stdout.setEncoding('utf8');
  ps.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try { onReading(JSON.parse(line)); } catch { /* half a line; the next one will do */ }
    }
  });
  ps.stderr.on('data', d => { const s = String(d).trim(); if (s) console.error('[media] ' + s.slice(0, 300)); });
  ps.on('exit', code => {
    ps = null;
    now = { ok: false, error: `The media reader stopped (code ${code}). Restarting.` };
    if (restarts++ < 50) setTimeout(startReader, Math.min(30000, 1000 * restarts));
  });
}

function onReading(r) {
  if (r.ok && r.art) {
    const id = crypto.createHash('sha1').update(r.art).digest('hex').slice(0, 16);
    if (id !== art.id) {
      const buf = Buffer.from(r.art, 'base64');
      const type = buf[0] === 0xff ? 'image/jpeg' : buf[0] === 0x89 ? 'image/png' : 'application/octet-stream';
      art = { id, buf, type };
    }
    r.artId = id;
  } else if (r.ok && !r.none) {
    r.artId = '';
  }
  delete r.art;
  r.receivedAt = Date.now();
  now = r;
}

function command(cmd) {
  if (!ps || !ps.stdin.writable) return false;
  ps.stdin.write(cmd + '\n');
  return true;
}

/* ---------- lyrics, from LRCLIB (free, no key), cached on this PC ---------- */
const memo = new Map();
async function lrclib(pathname, params) {
  const u = new URL('https://lrclib.net' + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) u.searchParams.set(k, v);
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(u, { headers: { 'User-Agent': UA, 'Lrclib-Client': UA }, signal: ctl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB answered ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

async function findLyrics(meta) {
  const key = RR.trackKey(meta);
  if (memo.has(key)) return memo.get(key);
  const file = path.join(LYRICS_DIR, crypto.createHash('sha1').update(key).digest('hex') + '.json');
  try { const hit = JSON.parse(fs.readFileSync(file, 'utf8')); if (hit.source) { memo.set(key, hit); return hit; } } catch { /* not cached */ }   // an old saved miss is looked up again

  const title = RR.searchTitle(meta.title), artist = meta.artist, main = RR.mainArtist(meta.artist);
  const dur = meta.durMs ? Math.round(meta.durMs / 1000) : '';
  let record = null;
  if (title && artist) {
    record = await lrclib('/api/get', { track_name: title, artist_name: artist, album_name: meta.album, duration: dur });
    if (!record && main !== artist) record = await lrclib('/api/get', { track_name: title, artist_name: main, duration: dur });
  }
  if (!record && title) {
    const list = await lrclib('/api/search', { track_name: title, artist_name: main });
    record = RR.pickLyrics(list || [], meta);
    if (!record) record = RR.pickLyrics((await lrclib('/api/search', { q: `${title} ${main}`.trim() })) || [], meta);
  }
  const result = { ...RR.lyricsFromRecord(record), source: record ? 'LRCLIB' : '', matched: record ? `${record.trackName} · ${record.artistName}` : '' };
  // keep what was found; a miss is remembered only for 10 minutes and never saved, so it is tried again
  memo.set(key, result);
  if (record) { try { fs.mkdirSync(LYRICS_DIR, { recursive: true }); fs.writeFileSync(file, JSON.stringify(result)); } catch { /* cache is optional */ } }
  else setTimeout(() => { if (memo.get(key) === result) memo.delete(key); }, 10 * 60 * 1000).unref();
  return result;
}

/* ---------- http ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.jpg': 'image/jpeg', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream' };
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function serveFile(res, base, rel) {
  const file = path.resolve(base, '.' + rel);
  if (!file.startsWith(base + path.sep) && file !== base) return send(res, 403, { ok: false });
  fs.readFile(file, (err, data) => err ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream'));
}

const server = http.createServer(async (req, res) => {
  // Only this PC: refuse other hosts (DNS rebinding) and other sites' pages.
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return send(res, 403, { ok: false, error: 'local only' });
  const origin = req.headers.origin;
  if (origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) return send(res, 403, { ok: false, error: 'local only' });
  const u = new URL(req.url, URL_);
  const p = decodeURIComponent(u.pathname);
  try {
    if (p === '/api/now') return send(res, 200, { ...now, settings, serverNow: Date.now() });
    if (p === '/api/settings') {
      if (req.method === 'POST') {
        let body = ''; for await (const c of req) { body += c; if (body.length > 4096) break; }
        try { saveSettings(JSON.parse(body || '{}')); } catch { return send(res, 400, { ok: false }); }
      }
      return send(res, 200, { ok: true, settings, quit: quitting });
    }
    if (p === '/api/quit' && req.method === 'POST') { send(res, 200, { ok: true }); setTimeout(stopAll, 100); return; }
    if (p.startsWith('/api/art/')) {
      return art.buf && p.slice(9) === art.id ? send(res, 200, art.buf, art.type, { 'Cache-Control': 'max-age=86400' }) : send(res, 404, { ok: false });
    }
    if (p === '/api/lyrics') {
      const meta = { title: u.searchParams.get('title') || '', artist: u.searchParams.get('artist') || '', album: u.searchParams.get('album') || '', durMs: +u.searchParams.get('durMs') || 0 };
      if (!meta.title) return send(res, 400, { ok: false, error: 'title needed' });
      try { return send(res, 200, { ok: true, ...(await findLyrics(meta)) }); }
      catch (e) { return send(res, 200, { ok: false, kind: 'none', lines: [], error: `Lyrics could not be fetched: ${e.message}` }); }
    }
    if (p.startsWith('/api/control/')) {
      if (req.method !== 'POST') return send(res, 405, { ok: false });
      const cmd = p.slice(13);
      if (!['play', 'pause', 'toggle', 'next', 'prev'].includes(cmd)) return send(res, 400, { ok: false });
      return send(res, 200, { ok: command(cmd) });
    }
    if (p.startsWith('/shared/')) return serveFile(res, SHARED, p.slice(7));
    return serveFile(res, HERE, p === '/' ? '/index.html' : p);
  } catch (e) {
    return send(res, 500, { ok: false, error: e.message });
  }
});

/* ---------- window on the second monitor ---------- */
function screens() {
  const cmd = "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { @{ primary = $_.Primary; x = $_.Bounds.X; y = $_.Bounds.Y; w = $_.Bounds.Width; h = $_.Bounds.Height } } | ConvertTo-Json -Compress";
  return new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }, (err, out) => {
    try { const j = JSON.parse(out); resolve(Array.isArray(j) ? j : [j]); } catch { resolve([]); }
  }));
}
function edgePath() {
  for (const p of [
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft/Edge/Application/msedge.exe'),
  ]) if (fs.existsSync(p)) return p;
  return null;
}
async function openWindow() {
  const list = await screens();
  const target = list.find(s => !s.primary) || list.find(s => s.primary) || { x: 0, y: 0, w: 1280, h: 800 };
  const edge = edgePath();
  const winArgs = [`--app=${URL_}`, `--user-data-dir=${path.join(DATA, 'window')}`, `--window-position=${target.x},${target.y}`,
    `--window-size=${target.w},${target.h}`, '--start-fullscreen', '--no-first-run', '--autoplay-policy=no-user-gesture-required'];
  if (edge) spawn(edge, winArgs, { detached: true, stdio: 'ignore' }).unref();
  else spawn('cmd', ['/c', 'start', '', URL_], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  console.log(list.length > 1 ? `Opened on the second monitor (${target.w}x${target.h}).` : 'Only one monitor found: opened on this screen. Press F11 or F to leave full screen.');
}

/* ---------- desktop wallpaper (behind the icons) ---------- */
let wallHost = null;
function startWallpaper() {
  const edge = edgePath();
  if (!edge) { console.error('Edge was not found, so the wallpaper cannot start. Opening a window instead.'); return openWindow(); }
  wallHost = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', path.join(HERE, 'wallpaper.ps1'),
    '-Url', URL_ + '?wall=1', '-Edge', edge, '-DataDir', path.join(DATA, 'wallpaper'), '-Monitor', settings.monitor, '-Api', URL_],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  wallHost.stdout.setEncoding('utf8');
  wallHost.stdout.on('data', d => String(d).split(/\r?\n/).filter(Boolean).forEach(l => console.log('[wallpaper] ' + l)));
  wallHost.stderr.on('data', d => { const s = String(d).trim(); if (s) console.error('[wallpaper] ' + s.slice(0, 400)); });
  wallHost.on('exit', code => { wallHost = null; console.log(`The wallpaper host stopped (code ${code}).`); if (!quitting) stopAll(); });
}

// Stopping: the wallpaper host sees `quit` in /api/settings, closes its Edge window and puts the
// normal wallpaper back, then exits; the bridge waits for that (at most 15 s).
let quitting = false;
function stopAll() {
  if (quitting) return;
  quitting = true;
  try { ps && ps.kill(); } catch { /* gone */ }
  if (!wallHost) return setTimeout(() => process.exit(0), 300);
  wallHost.on('exit', () => process.exit(0));
  setTimeout(() => process.exit(0), 15000);
}

/* ---------- start with Windows ---------- */
function startup(on) {
  const lnk = path.join(process.env.APPDATA || '', 'Microsoft/Windows/Start Menu/Programs/Startup/Music Room.lnk');
  try { fs.unlinkSync(lnk.replace('Music Room.lnk', 'Record Room.lnk')); } catch { /* the shortcut from before the rename, if any */ }
  if (!on) { try { fs.unlinkSync(lnk); } catch { /* already gone */ } console.log('Music Room will no longer start with Windows.'); return; }
  const vbs = path.join(HERE, 'wallpaper.vbs').replace(/'/g, "''"), l = lnk.replace(/'/g, "''"), dir = HERE.replace(/'/g, "''");
  const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe').replace(/'/g, "''");
  const cmd = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${l}'); $s.TargetPath = '${wscript}'; $s.Arguments = '"${vbs}"'; $s.WorkingDirectory = '${dir}'; $s.Description = 'Music Room: your desktop wallpaper plays along with your music'; $s.Save()`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }, err => {
    console.log(err ? 'Could not add Music Room to startup: ' + err.message : 'Music Room will start with Windows as your desktop wallpaper (shortcut in your Startup folder).');
  });
}

/* ---------- main ---------- */
if (args[0] === '--startup') { startup(args[1] !== 'off'); }
else {
  server.on('error', async e => {
    if (e.code === 'EADDRINUSE') {
      console.log(`Music Room is already running at ${URL_}`);
      if (args.includes('--open') || args.includes('--window')) await openWindow();
      setTimeout(() => process.exit(0), 500);
    } else { console.error(e.message); process.exit(1); }
  });
  server.listen(PORT, HOST, async () => {
    console.log(`Music Room is running at ${URL_} (this PC only).`);
    startReader();
    if (args.includes('--wallpaper')) startWallpaper();
    else if (args.includes('--open')) await openWindow();
  });
  process.on('SIGINT', stopAll); process.on('SIGTERM', stopAll);
}
