/* MarketLens page: renders the desk and sends every change through MarketCore. */
(async () => {
  'use strict';
  const C = window.MarketCore, SEED = window.MarketSeed, L = window.MarketLive, T = window.MarketTrade, I = window.MarketInd, AL = window.MarketAlerts, E = FP.esc, $ = id => document.getElementById(id);
  /* ---------- LIVE or SAMPLE, decided once (see live.js); the two never mix ---------- */
  const LIVE_KEY = 'marketlens.live.v1';
  const storedLive = (() => { try { return JSON.parse(localStorage.getItem(LIVE_KEY) || 'null'); } catch (e) { return null; } })();
  const extraSyms = x => (x && x.extras ? x.extras.map(e => e.symbol) : []).concat(x && x.watchlist ? x.watchlist : [], x && x.transactions ? x.transactions.map(t => t.symbol) : []);
  const bootSyms = [...new Set(C.UNIVERSE.map(u => u.symbol).concat(extraSyms(storedLive)))].filter(x => x !== C.INDEX.symbol).slice(0, 58).concat([C.INDEX.symbol]);
  if (!/[?&]data=sample/.test(location.search) && location.protocol !== 'file:') $('mode-banner').innerHTML = '<div class="mode live-loading"><span class="pulse"></span> Loading live NSE prices…</div>';
  await L.boot(bootSyms);
  const LIVE = L.mode === 'live';
  document.documentElement.dataset.data = LIVE ? 'live' : 'sample';
  if (LIVE) SEED.setProvider(sym => L.bars[sym] || null);
  const KEY = LIVE ? LIVE_KEY : 'marketlens.v1';
  const { money, pct, num, niceDate } = C;
  let s = load();
  let view = 'today', researchSym = null, range = '6M', ticketId = newTicketId();
  let labSel = null, labDraft = null, labRun = null;
  let scr = { filters: JSON.parse(JSON.stringify(C.PRESET_SCREENS[0].filters)), sortBy: C.PRESET_SCREENS[0].sortBy, preset: C.PRESET_SCREENS[0].id };
  const answers = [];

  /* ---------- storage ---------- */
  function load() { try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); if (x && x.v === 1) return x; } catch (e) { /* fall through */ } return null; }
  let warnedFull = false, liveBack = false;
  function save() { try { saveDay(); } catch (e) { /* not ready during start-up */ } try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { if (!warnedFull) { warnedFull = true; FP.toast('This browser will not keep more data. Save a backup from the Data menu.', 6000); } } }
  function fresh() { s = SEED.build(); upgrade(); save(); }
  /** Fields added with the live-data version. */
  function upgrade() {
    if (!s.extras) s.extras = []; if (!s.dayRisk) s.dayRisk = Object.assign({}, T.DEFAULT_RISK_CONFIG, { blocked: [] }); if (!s.dayLog) s.dayLog = [];
    if (!s.priceAlerts) s.priceAlerts = []; if (!s.rang) s.rang = []; if (!s.recent) s.recent = []; if (!s.ui) s.ui = { overlays: { sma: true, st: false, vol: true } };
    if (!LIVE) s.extras.forEach(x => C.registerSample(x.symbol, x.name, x.sector));
  }
  if (!s) { fresh(); setTimeout(() => FP.toast(LIVE ? 'Sample investor loaded: made-up trades at real NSE closes. Everything stays in this browser.' : 'Sample investor loaded. Prices are generated SAMPLE data. Everything stays in this browser.', 5000), 400); }
  upgrade();
  function newTicketId() { return 'manual-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6); }
  function log(action, detail) { s.audit.push({ at: C.now(), action, detail }); if (s.audit.length > 600) s.audit.splice(0, s.audit.length - 600); }
  function nextId(prefix) { return prefix + '-' + (s.seq++); }

  /** Run a change, then save and redraw. Errors become a message, never a crash. */
  function act(fn, ok) {
    try { const r = fn(); save(); render(); if (ok) FP.toast(typeof ok === 'function' ? ok(r) : ok); return r; }
    catch (e) { save(); render(); FP.toast(e.message || String(e), 5500); return null; }
  }

  /* ---------- market data (SAMPLE or your CSV) ---------- */
  function seriesOf(sym) {
    if (s.csvBars[sym]) return { bars: s.csvBars[sym].bars, source: 'csv' };
    if (LIVE) return L.bars[sym] ? { bars: L.bars[sym], source: L.label(sym), live: true } : null;
    if (C.meta(sym)) return { bars: SEED.barsFor(sym), source: 'sample' };
    return null;
  }
  const barsOf = sym => (seriesOf(sym) || {}).bars || null;
  const lastBar = sym => { const b = barsOf(sym); return b && b.length ? b[b.length - 1] : null; };
  const priceOf = sym => { const b = lastBar(sym); return b ? b.c : null; };
  const sectorOf = sym => { const x = (C.meta(sym) || {}).sector || (s.csvBars[sym] && s.csvBars[sym].sector) || ((s.extras || []).find(e => e.symbol === sym) || {}).sector; return x && x !== 'Unknown' ? x : (L.sectors || {})[sym] || 'Unknown'; };
  const extraOf = sym => (s.extras || []).find(x => x.symbol === sym);
  const nameOf = sym => LIVE && sym === C.INDEX.symbol ? 'Nifty 50' : (C.meta(sym) || {}).name || (extraOf(sym) || {}).name || L.names[sym] || (s.csvBars[sym] && s.csvBars[sym].name) || sym;
  const symbols = () => [...new Set(C.UNIVERSE.map(u => u.symbol).concat((s.extras || []).map(x => x.symbol).filter(x => LIVE ? L.bars[x] : C.meta(x)), Object.keys(s.csvBars).filter(k => k !== C.INDEX.symbol)))];
  const isSample = sym => !LIVE && !s.csvBars[sym] && !!C.meta(sym);
  /** The source tag for a card: SAMPLE in sample mode, LIVE (with its delay) otherwise. */
  const srcTag = syms => LIVE ? '<span class="tag-live" title="Real prices from Yahoo Finance, delayed about 15 minutes">LIVE · delayed</span>' : cardSample(syms || [C.INDEX.symbol]);
  const IDX_NAME = LIVE ? 'Nifty 50' : 'Nifty 50 (sample index)';
  /** One SAMPLE note per card (the header pill and the banner already say it for the page). */
  const cardSample = syms => syms.some(isSample) ? '<span class="tag-sample" title="Generated sample prices, not real market prices">SAMPLE</span>' : '';
  const SIM = '<span class="tag-sim" title="Simulated: no broker, no real money">SIMULATED</span>';
  const updown = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
  const sigPct = (v, dp = 1) => '<span class="' + updown(C.signOf(v * 100, dp)) + '">' + pct(v, dp) + '</span>';
  const sigMoney = (v, dp = 2) => '<span class="' + updown(C.signOf(v, dp)) + '">' + money(v, dp, true) + '</span>';
  const symCell = sym => '<td class="sym"><b>' + E(sym) + '</b><small>' + E(nameOf(sym)) + '</small></td>';
  /** Tiny inline line of the last ~1 month of closes; colour follows the month's direction. */
  function spark(sym, n = 22) {
    const b = (barsOf(sym) || []).slice(-n); if (b.length < 2) return '';
    const vals = b.map(x => x.c), lo = Math.min(...vals), hi = Math.max(...vals), W = 84, H = 24;
    const pts = vals.map((v, i) => (i * W / (vals.length - 1)).toFixed(1) + ',' + (hi === lo ? H / 2 : 2 + (hi - v) * (H - 4) / (hi - lo)).toFixed(1)).join(' ');
    const dir = C.signOf(vals[vals.length - 1] / vals[0] - 1, 3);
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + E(sym) + ' last month: ' + E(pct(vals[vals.length - 1] / vals[0] - 1)) + '"><polyline points="' + pts + '" fill="none" stroke="' + (dir > 0 ? 'var(--up)' : dir < 0 ? 'var(--down)' : 'var(--muted)') + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>';
  }
  const trendOf = f => C.trendWord(f.price, f.sma50, f.sma200);
  const trendTag = f => { const t = trendOf(f); return '<span class="trend t-' + t.key + '" title="' + E(t.text) + '">' + E(t.word) + '</span>'; };
  const tip = key => C.GLOSSARY[key] ? '<span class="tip-q" data-tip="' + E(key) + '" title="' + E(C.GLOSSARY[key]) + '" tabindex="0" role="button" aria-label="What is ' + E(key) + '?">?</span>' : '';
  const symOptions = (sel, list) => (list || symbols()).map(x => '<option value="' + E(x) + '"' + (x === sel ? ' selected' : '') + '>' + E(x + ' · ' + nameOf(x)) + '</option>').join('');

  let factCache = {}, sigCache = null;
  function facts(sym) {
    if (factCache[sym]) return factCache[sym];
    const b = barsOf(sym); if (!b || !b.length) return (factCache[sym] = { symbol: sym });
    const closes = b.map(x => x.c), i = b.length - 1, last = b[i];
    const s200 = C.sma(closes, 200)[i], s50 = C.sma(closes, 50)[i];
    const fu = LIVE ? liveFund(sym) : C.meta(sym) && C.meta(sym).sector !== 'Index' ? C.sampleFundamentals(sym, C.today()) : null;
    const ff = C.fundamentalFacts(fu, last.c);
    return (factCache[sym] = Object.assign({ symbol: sym, sector: sectorOf(sym), price: last.c, date: last.d,
      chg1d: i ? last.c / b[i - 1].c - 1 : null, chg1m: i >= 21 ? last.c / b[i - 21].c - 1 : null, rsi14: C.rsi(closes, 14)[i],
      sma50: s50, sma200: s200, aboveSma200: isFinite(s200) ? last.c / s200 - 1 : null, fund: fu, ff, volume: last.v }, ff || {}));
  }
  /** Live company results come from NSE's XBRL filings, one stock at a time, only when a screen asks for them. */
  const fundState = {};
  function liveFund(sym) { const x = fundState[sym]; return x && x.data && x.data.quarters.length ? x.data : null; }
  function wantFund(sym) {
    if (!LIVE || sym === C.INDEX.symbol || fundState[sym]) return fundState[sym] || null;
    fundState[sym] = { loading: true };
    L.fundamentals(sym).then(d => { fundState[sym] = { data: d }; softRender(); }).catch(e => { fundState[sym] = { error: e.message }; softRender(); });
    return fundState[sym];
  }
  /** Redraw after background data arrives, unless the user is typing or a dialog is open. */
  function softRender() {
    const a = document.activeElement;
    if ($('dlg-form').open || (a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.closest('.main'))) { pendingRender = true; return; }
    pendingRender = false; render();
  }
  let pendingRender = false;
  document.addEventListener('focusout', () => setTimeout(() => { if (pendingRender) softRender(); }, 50));
  function signalsAll() {
    if (sigCache) return sigCache;
    const held = holdingsSyms();
    const list = [...new Set(s.watchlist.concat(held))];
    sigCache = list.flatMap(sym => C.signalsFor(sym, barsOf(sym), dataLabel(sym)).map(x => Object.assign(x, { held: held.includes(sym) })));
    return sigCache;
  }
  const dataLabel = sym => { const f = C.freshness(seriesOf(sym), C.today()); return f.text; };
  function holdingsSyms() { try { return C.positionsFrom(s.transactions).positions.filter(p => p.qty > 0).map(p => p.symbol); } catch (e) { return []; } }
  function portfolio() { try { return C.portfolioSummary(s.transactions, s.startCash, priceOf, sectorOf, s.settings.limits); } catch (e) { return { error: e.message }; } }
  function lastDay() { const ds = symbols().map(x => (lastBar(x) || {}).d).filter(Boolean).sort(); return ds[ds.length - 1] || C.lastCompleteDay(C.today()); }

  /* ---------- charts: one y-axis, thin lines, legend for 2+ series, crosshair tooltip ---------- */
  const charts = {}; let chartSeq = 0;
  function lineChart(series, o = {}) {
    const id = 'ch' + (chartSeq++), W = o.w || 760, H = o.h || 220, P = { l: 62, r: 14, t: 10, b: 24 };
    const dates = series[0].points.map(p => p.d), maps = series.map(se => new Map(se.points.map(p => [p.d, p.v])));
    const vals = series.flatMap(se => se.points.map(p => p.v)).filter(v => isFinite(v));
    if (!vals.length || dates.length < 2) return '<div class="empty">Not enough data to draw a chart.</div>';
    let lo = Math.min(...vals), hi = Math.max(...vals); if (o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi === lo) { hi += 1; lo -= 1; } const pad = (hi - lo) * 0.06; lo -= o.zero && lo === 0 ? 0 : pad; hi += pad;
    const sx = i => P.l + i * (W - P.l - P.r) / (dates.length - 1), sy = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo);
    const fmt = o.fmt || (v => num(v, 0));
    let g = '<g class="grid">', ax = '<g class="axis">';
    for (let k = 0; k <= 3; k++) { const v = lo + (hi - lo) * k / 3, y = sy(v); g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y + '" y2="' + y + '"/>'; ax += '<text x="' + (P.l - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + E(fmt(v)) + '</text>'; }
    [0, Math.floor((dates.length - 1) / 2), dates.length - 1].forEach((i, k) => { ax += '<text x="' + sx(i) + '" y="' + (H - 6) + '" text-anchor="' + (k === 0 ? 'start' : k === 2 ? 'end' : 'middle') + '">' + E(niceDate(dates[i])) + '</text>'; });
    g += '</g>'; ax += '</g>';
    const paths = series.map((se, k) => {
      let d = '', pen = false;
      dates.forEach((dt, i) => { const v = maps[k].get(dt); if (!isFinite(v)) { pen = false; return; } d += (pen ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(v).toFixed(1); pen = true; });
      const area = o.area && k === 0 ? '<path d="' + d + 'L' + sx(dates.length - 1) + ' ' + sy(Math.max(lo, 0)) + 'L' + sx(0) + ' ' + sy(Math.max(lo, 0)) + 'Z" fill="' + se.color + '" opacity=".16"/>' : '';
      return area + '<path d="' + d + '" fill="none" stroke="' + se.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    }).join('');
    charts[id] = { dates, series, maps, sx, W, P, fmt: o.tipFmt || fmt };
    const legend = series.length > 1 ? '<div class="legend">' + series.map(se => '<span><i style="background:' + se.color + '"></i>' + E(se.name) + '</span>').join('') + '</div>' : '';
    return legend + '<div class="chart" data-chart="' + id + '"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + E(o.label || series.map(x => x.name).join(', ')) + '">' + g + ax + paths + '<line class="xhair" y1="' + P.t + '" y2="' + (H - P.b) + '" visibility="hidden"/></svg></div>';
  }
  function chartHover(e) {
    const el = e.target.closest && e.target.closest('.chart'); const t = $('tip');
    document.querySelectorAll('.chart .xhair').forEach(l => { if (!el || !el.contains(l)) l.setAttribute('visibility', 'hidden'); });
    if (!el) { t.classList.add('hidden'); return; }
    const c = charts[el.dataset.chart]; if (!c) return;
    const r = el.getBoundingClientRect(), xv = (e.clientX - r.left) / r.width * c.W;
    const i = c.idx ? c.idx(xv) : Math.max(0, Math.min(c.dates.length - 1, Math.round((xv - c.P.l) / ((c.W - c.P.l - c.P.r) / (c.dates.length - 1)))));
    const line = el.querySelector('.xhair'); line.setAttribute('x1', c.sx(i)); line.setAttribute('x2', c.sx(i)); line.setAttribute('visibility', 'visible');
    const ob = c.ohlc && c.ohlc[i];
    t.innerHTML = '<b>' + E(c.ohlc ? c.dates[i] : niceDate(c.dates[i])) + '</b>' + (ob ? '<div>O ' + E(c.fmt(ob.o)) + ' · H ' + E(c.fmt(ob.h)) + '</div><div>L ' + E(c.fmt(ob.l)) + ' · C ' + E(c.fmt(ob.c)) + '</div>' + (ob.v ? '<div>Volume ' + E(num(ob.v, 0)) + '</div>' : '') : '') + c.series.map((se, k) => { const v = c.maps[k].get(c.dates[i]); return '<div><i style="display:inline-block;width:.7em;height:2px;background:' + se.color + ';vertical-align:middle;margin-right:.3em"></i>' + E(se.name) + ': ' + (isFinite(v) ? E(c.fmt(v)) : '-') + '</div>'; }).join('');
    t.classList.remove('hidden');
    const x = Math.min(window.innerWidth - t.offsetWidth - 8, e.clientX + 14); t.style.left = x + 'px'; t.style.top = (e.clientY - t.offsetHeight - 12) + 'px';
  }
  document.addEventListener('pointermove', chartHover);
  document.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') chartHover(e); });

  /* ---------- generic form dialog ---------- */
  function ask(title, fields, { ok = 'Save', danger = false, intro = '' } = {}) {
    const d = $('dlg-form');
    d.innerHTML = '<form method="dialog" autocomplete="off"><h2>' + E(title) + '</h2>' + (intro ? '<p class="muted small">' + intro + '</p>' : '') +
      fields.map(f => f.type === 'html' ? f.html : '<label for="f-' + f.id + '">' + E(f.label) + (f.tip ? tip(f.tip) : '') + '</label>' + (f.type === 'select'
        ? '<select id="f-' + f.id + '">' + f.options.map(o => '<option value="' + E(o[0]) + '"' + (String(o[0]) === String(f.value) ? ' selected' : '') + '>' + E(o[1]) + '</option>').join('') + '</select>'
        : f.type === 'textarea' ? '<textarea id="f-' + f.id + '" rows="' + (f.rows || 3) + '" placeholder="' + E(f.placeholder || '') + '">' + E(f.value || '') + '</textarea>'
          : '<input id="f-' + f.id + '" type="' + (f.type || 'text') + '" value="' + E(f.value == null ? '' : f.value) + '" placeholder="' + E(f.placeholder || '') + '"' + (f.step ? ' step="' + f.step + '"' : '') + '>') + (f.hint ? '<small class="muted">' + E(f.hint) + '</small>' : '')).join('') +
      '<p class="err-text" id="f-err"></p><div class="row end"><button value="" class="ghost" type="button" data-x>Cancel</button><button value="ok" class="' + (danger ? 'danger' : 'primary') + '">' + E(ok) + '</button></div></form>';
    return new Promise(resolve => {
      let result = null;
      d.querySelector('[data-x]').onclick = () => d.close();
      d.querySelector('form').onsubmit = ev => { ev.preventDefault(); result = Object.fromEntries(fields.filter(f => f.id).map(f => [f.id, $('f-' + f.id).value.trim()])); d.close(); };
      d.onclose = () => resolve(result);
      d.showModal(); const first = d.querySelector('input,select,textarea'); if (first) first.focus();
    });
  }

  /* ---------- sections, header, live status, nav ---------- */
  const SECTIONS = [
    { id: 'today', views: [['today', 'Today']] },
    { id: 'markets', views: [['watchlist', 'Watchlist'], ['markets', 'Movers & sectors'], ['screener', 'Screener']] },
    { id: 'stock', views: [['research', 'Overview & chart'], ['news', 'News & filings'], ['insiders', 'Insiders & deals']], sym: true },
    { id: 'day', views: [['autotrade', 'Auto trader'], ['scan', 'Scanner'], ['entry', 'Entry timer'], ['trade', 'Exit, size & risk'], ['timemachine', 'Odds'], ['livesim', 'Live sim']] },
    { id: 'portfolio', views: [['portfolio', 'Holdings'], ['paper', 'Paper trades'], ['plan', 'Plan a trade']] },
    { id: 'alerts', views: [['alerts', 'Alerts']] },
    { id: 'journal', views: [['journal', 'Journal']] },
    { id: 'more', views: [['lab', 'Strategy lab'], ['ask', 'Ask'], ['settings', 'Settings & data']] },
  ];
  const VIEWS = SECTIONS.flatMap(x => x.views.map(v => v[0]));
  const sectionOf = v => SECTIONS.find(x => x.views.some(w => w[0] === v)) || SECTIONS[0];
  const lastViewOf = {};
  /** The live / closed / stale / sample state shown in the header pill and the status bar. */
  function liveState() {
    const ms = T.marketStatus(new Date(), { extraHolidays: L.holidays });
    if (!LIVE) return { key: 'sample', ms, pill: 'SAMPLE', text: 'SAMPLE data: generated prices, not real.' };
    const open = /^(open|closing-auction|pre-open)$/.test(ms.state);
    const pt = L.priceTime(), age = pt ? (Date.now() - Date.parse(pt)) / 60000 : null;
    const stale = !!(L.status.fails && L.status.lastErr) || (open && age != null && age > 45);
    return { key: stale ? 'stale' : open ? 'live' : 'closed', ms, open, pt, age };
  }
  let nextRefreshAt = 0, refreshing = false;
  function renderStatus() {
    const st = liveState(), ms = st.ms, pill = $('live-pill'), bar = $('statusbar');
    const pt = st.pt ? L.istHHMM(st.pt) : '';
    const ago = t => { if (!t) return 'never'; const sec = Math.max(0, Math.round((Date.now() - t) / 1000)); return sec < 60 ? sec + ' s ago' : Math.round(sec / 60) + ' min ago'; };
    if (st.key === 'sample') { pill.className = 'live-pill st-sample'; pill.innerHTML = '<i></i>SAMPLE'; bar.className = 'statusbar st-sample'; bar.innerHTML = '<span><b>SAMPLE data.</b> ' + E(L.reason || '') + '</span>' + (L.forced || location.protocol === 'file:' ? '' : '<button class="link" data-retry-live>Try live data again</button>'); return; }
    const next = nextRefreshAt ? Math.max(0, Math.round((nextRefreshAt - Date.now()) / 1000)) : null;
    if (st.key === 'live') {
      pill.className = 'live-pill st-live'; pill.innerHTML = '<i></i>LIVE · ' + E(pt.split(' IST')[0] || '');
      bar.className = 'statusbar st-live';
      bar.innerHTML = '<span><b>NSE open.</b> Prices as of <b>' + E(pt) + '</b> (Yahoo, delayed about ' + (((L.quotes.NIFTY50 || {}).delayMin) || 15) + ' min) · checked ' + E(ago(L.status.lastOk)) + (refreshing ? ' · updating…' : next != null ? ' · next update in ' + next + ' s' : '') + '</span><button class="link" data-refresh>Refresh now</button>';
    } else if (st.key === 'stale') {
      pill.className = 'live-pill st-stale'; pill.innerHTML = '<i></i>DELAYED';
      bar.className = 'statusbar st-stale';
      bar.innerHTML = '<span><b>Prices may be old.</b> Last good update ' + E(ago(L.status.lastOk)) + ' (prices as of ' + E(pt || '-') + '). ' + E(L.status.lastErr || 'The newest price is more than 45 minutes old.') + ' Trying again automatically.</span><button class="link" data-refresh>Retry now</button>';
    } else {
      const why = ms.state === 'holiday' ? 'NSE holiday (' + (ms.holiday || 'market closed') + ')' : ms.state === 'weekend' ? 'Weekend' : ms.state === 'before-open' ? 'Before the open' : 'After the close';
      const no = ms.nextOpen ? ms.nextOpen.split(' ') : null;
      pill.className = 'live-pill st-closed'; pill.innerHTML = '<i></i>CLOSED';
      bar.className = 'statusbar st-closed';
      bar.innerHTML = '<span><b>' + E(why) + ': the market is closed.</b> Showing the last close' + (ms.lastSession ? ' of <b>' + E(niceDate(ms.lastSession)) + '</b>' : '') + (pt ? ' (last price ' + E(pt) + ')' : '') + '. ' + (no ? 'Next session ' + E(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(no[0] + 'T12:00:00Z').getUTCDay()]) + ' ' + E(niceDate(no[0])) + ', 09:15 IST.' : '') + ' Day-trade screens replay the last session.</span><button class="link" data-refresh>Check again</button>';
    }
    pill.title = st.key === 'live' ? 'Live: real NSE prices from Yahoo Finance, delayed about 15 minutes, refreshed every 30 seconds while NSE is open' : st.key === 'closed' ? 'NSE is closed: the last close is shown' : 'The last update failed; showing the last good prices';
  }
  function renderHeader() {
    renderStatus();
    $('sample-pill').classList.toggle('hidden', LIVE);
    const q = L.quotes[C.INDEX.symbol];
    $('data-line').innerHTML = LIVE ? '<span class="tag-live">LIVE</span> Prices: Yahoo Finance (unofficial), delayed ~' + ((q && q.delayMin) || 15) + ' min; filings from NSE; headlines from Google News. Nifty 50 as of ' + E(L.istHHMM(q && q.marketTime)) + '.'
      : '<span class="tag-sample">SAMPLE</span> Prices and results marked SAMPLE are generated for practice, not real market data. Last close ' + E(niceDate(lastDay())) + '.';
    $('mode-banner').innerHTML = LIVE ? '' : '<div class="mode sample"><b>SAMPLE DATA</b> Every price on this page is made up by a generator. ' + E(L.reason) + (L.forced ? ' <a href="' + E(location.pathname) + '">Use live data</a>' : location.protocol === 'file:' ? '' : ' <a href="' + E(location.pathname + location.hash) + '">Try live data again</a>') + (liveBack ? ' <b class="up">Live data answers again.</b> <a href="' + E(location.pathname + location.hash) + '">Switch to live</a>' : '') + '</div>';
    const needs = needsYou();
    const counts = { today: needs.filter(n => n.sev !== 'low').length, portfolio: (portfolio().warnings || []).length, paper: s.paper.orders.filter(o => o.status === 'open').length + (s.settings.risk.killSwitch ? 1 : 0), alerts: s.rang.filter(r => !r.seen).length };
    document.querySelectorAll('[data-count]').forEach(b => { const n = counts[b.dataset.count]; b.textContent = n || ''; b.className = n && b.dataset.count === 'today' && needs.some(x => x.sev === 'high') ? 'hot' : ''; });
    const sec = sectionOf(view);
    document.querySelectorAll('#nav .nav-sec').forEach(x => x.classList.toggle('open', x.dataset.sec === sec.id));
    document.querySelectorAll('#nav .nav-sec > button').forEach(b => b.classList.toggle('active', b.parentNode.dataset.sec === sec.id));
    document.querySelectorAll('#nav .nav-sub button').forEach(b => b.classList.toggle('active', b.dataset.v === view));
    // phones: five main sections in a bottom bar plus More (the current section's pages are tabs at the top)
    const primary = ['today', 'markets', 'stock', 'day', 'portfolio'];
    const secondary = !primary.includes(sec.id);
    $('nav-more').classList.toggle('active', secondary);
    $('nav-more-label').textContent = secondary && !$('nav').classList.contains('open') ? ({ alerts: 'Alerts', journal: 'Journal', more: 'More' })[sec.id] : 'More';
    $('nav-more-count').textContent = counts.alerts && !$('nav').classList.contains('open') ? counts.alerts : '';
    renderTabs(sec);
  }
  /** The pages of the current section as tabs (the day-trade flow as numbered steps that carry the setup along). */
  function renderTabs(sec) {
    const t = $('tabs');
    if (sec.views.length < 2) { t.innerHTML = ''; t.className = 'tabs'; return; }
    const symTag = sec.sym && researchSym ? '<span class="tab-sym">' + E(researchSym) + '</span>' : '';
    t.className = 'tabs' + (sec.steps ? ' steps-bar' : '');
    t.innerHTML = symTag + sec.views.map(([v, label]) => '<button role="tab" data-v="' + v + '" aria-selected="' + (v === view) + '" class="' + (v === view ? 'on' : '') + '">' + E(label) + '</button>').join(sec.steps ? '<span class="arrow" aria-hidden="true">›</span>' : '');
  }
  $('tabs').onclick = e => { const b = e.target.closest('button[data-v]'); if (b) go(b.dataset.v); };
  $('nav-more').onclick = () => { const n = $('nav'), open = !n.classList.contains('open'); n.classList.toggle('open', open); $('nav-more').setAttribute('aria-expanded', open); renderHeader(); };
  function go(v, opts = {}) {
    if (!VIEWS.includes(v)) v = 'today';
    view = v; lastViewOf[sectionOf(v).id] = v;
    if (opts.sym) setSymbol(opts.sym);
    if (location.hash !== '#' + v) history.replaceState(null, '', location.pathname + location.search + '#' + v);
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('hidden', x.id !== 'v-' + v));
    $('nav').classList.remove('open'); $('nav-more').setAttribute('aria-expanded', 'false');
    render(); if (!opts.keepScroll) window.scrollTo(0, 0);
  }
  $('nav').onclick = e => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    // a section button returns to the page you last used in that section
    const sec = b.hasAttribute('data-sec-btn') ? SECTIONS.find(x => x.id === b.parentNode.dataset.sec) : null;
    go(sec && lastViewOf[sec.id] && sectionOf(view).id !== sec.id ? lastViewOf[sec.id] : b.dataset.v);
  };
  function render() {
    factCache = {}; sigCache = null; chartSeq = 0; Object.keys(charts).forEach(k => delete charts[k]);
    runChecks();
    renderHeader();
    const own = { today: renderToday, watchlist: renderWatchlist, markets: renderMarkets, research: renderResearch, portfolio: renderPortfolio, screener: renderScreener, plan: renderPlan, lab: renderLab, paper: renderPaper, journal: renderJournal, alerts: renderAlerts, ask: renderAsk, settings: renderSettings };
    if (own[view]) own[view](); else window.MLViews[view](ctx, $('v-' + view));
  }
  /** Alerts and open simulated orders are checked against the latest prices on every draw. */
  function runChecks() {
    const fired = C.checkAlerts(s.alerts, barsOf);
    if (fired.length) { s.notifications.push(...fired); log('alert.fire', fired.map(f => f.text).join('; ')); save(); fired.forEach(f => ring({ text: f.text + ', close of ' + niceDate(f.dataTime), symbol: f.symbol, important: false }, true)); }
    checkPriceAlerts();
    const fills = C.processOpenOrders(s.paper, s.settings.risk, priceOf, lastDay());
    if (fills.length) { fills.forEach(journalStub); log('paper.fill', fills.map(f => f.symbol + ' ' + f.side + ' ' + f.qty).join('; ')); save(); }
  }

  /* ---------- the current stock: one symbol shared by every screen, any NSE stock ---------- */
  const dow = day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(day + 'T00:00:00Z').getUTCDay()];
  function setSymbol(sym) {
    if (!sym || sym === C.INDEX.symbol) return;
    researchSym = sym; dayCtx.symbol = sym;
    if (window.MLDay) { const d = window.MLDay.state; d.entry.symbol = sym; d.news.symbol = sym; d.insiders.symbol = sym; if (!dayCtx.plan || dayCtx.plan.symbol !== sym) dayCtx.plan = null; }
    s.recent = [sym].concat(s.recent.filter(x => x !== sym)).slice(0, 12);
  }
  const loadingSym = {};
  /**
   * Make any NSE stock usable everywhere: load its live daily bars (or register SAMPLE ones offline), keep its
   * name and sector, and make it the current stock. Resolves to the symbol, or throws a readable Error.
   */
  async function ensureSymbol(raw, info = {}) {
    const sym = I.normSymbol(raw); if (!sym) throw new Error('"' + String(raw).slice(0, 20) + '" is not an NSE symbol (try RELIANCE or M&M)');
    if (sym === C.INDEX.symbol) return sym;
    if (LIVE && !L.bars[sym] && !s.csvBars[sym]) {
      if (!loadingSym[sym]) loadingSym[sym] = L.load([sym]).finally(() => { delete loadingSym[sym]; });
      const n = await loadingSym[sym];
      if (!n || !L.bars[sym]) throw new Error('No prices for ' + sym + ': ' + (L.errors[sym] || 'Yahoo did not know this symbol') + '.');
    }
    if (!C.meta(sym) || C.meta(sym).extra) {
      let sector = info.sector || (L.sectors || {})[sym] || null;
      // Yahoo's chart has no sector: NSE's NIFTY 500 list names the industry of most stocks people look up (cached a day)
      if (!sector && LIVE) { try { const ix = await L.indexList('nifty500'); const hit = ix.items.find(x => x.symbol === sym); if (hit && hit.industry) sector = hit.industry; } catch (e) { /* stays Unknown */ } }
      sector = sector || 'Unknown';
      const name = info.name || L.names[sym] || (C.meta(sym) || {}).name || sym;
      if (!LIVE) C.registerSample(sym, name, sector);
      const ex = s.extras.find(x => x.symbol === sym);
      if (!ex) s.extras.push({ symbol: sym, name, sector }); else { if (name !== sym) ex.name = name; if (sector !== 'Unknown') ex.sector = sector; }
    }
    return sym;
  }
  /** Pick a stock from anywhere (search, a table row, a scanner hit): load it, make it current, then show it. */
  async function openSymbol(raw, info = {}, toView) {
    let sym;
    try { FP.toast('Loading ' + String(raw).toUpperCase() + '…', 1500); sym = await ensureSymbol(raw, info); }
    catch (e) { FP.toast(e.message, 6000); return null; }
    setSymbol(sym); save();
    const symViews = ['research', 'news', 'insiders', 'entry', 'trade', 'timemachine'];
    go(toView || (symViews.includes(view) ? view : 'research'), { keepScroll: false });
    return sym;
  }

  /* ---------- Ctrl+K: find any NSE stock or jump to a screen ---------- */
  let eqList = null, cmdSel = 0, cmdItems = [], cmdTimer = null, cmdYahoo = {};
  const SCREENS = SECTIONS.flatMap(x => x.views.map(([v, label]) => ({ screen: v, label: label.replace(/^\d · /, '') })));
  function knownList() {
    const out = [], add = (symbol, name) => { if (symbol && symbol !== C.INDEX.symbol) out.push({ symbol, name: name || nameOf(symbol) }); };
    s.recent.forEach(x => add(x)); s.watchlist.forEach(x => add(x)); holdingsSyms().forEach(x => add(x)); symbols().forEach(x => add(x));
    (mkt.items || []).forEach(x => add(x.symbol, x.name));
    if (LIVE) T.NIFTY50.forEach(x => add(x, L.names[x] || x));
    (eqList || []).forEach(r => { if (r[2] === 'EQ' || r[2] === 'BE' || r[2] === 'BZ') add(r[0], r[1]); });
    return out;
  }
  function openCmdk() {
    const d = $('cmdk'); if (d.open) return;
    $('cmdk-q').value = ''; cmdSel = 0; drawCmdk(); d.showModal(); $('cmdk-q').focus();
    if (LIVE && !eqList) L.equities().then(x => { eqList = x; if (d.open) drawCmdk(); }).catch(() => { eqList = []; });
  }
  function drawCmdk() {
    const q = $('cmdk-q').value.trim(), list = $('cmdk-list');
    let items;
    if (!q) items = s.recent.slice(0, 6).map(x => ({ symbol: x, name: nameOf(x), hint: 'recent' })).concat(SCREENS.slice(0, 8));
    else {
      const loc = I.searchSymbols(knownList(), q, 8).map(x => Object.assign({}, x));
      const y = (cmdYahoo[q.toUpperCase()] || []).filter(x => !loc.some(l => l.symbol === x.symbol)).map(x => Object.assign({ hint: 'Yahoo search' }, x));
      const scr = SCREENS.filter(x => x.label.toLowerCase().includes(q.toLowerCase())).slice(0, 3);
      // "as typed" only when the symbol could exist: a known rename (ZOMATO -> ETERNAL), in NSE's equity list when that
      // is loaded, else (live only) not ruled out by Yahoo search. "xyzqq" gets no such offer.
      const ns = I.normSymbol(q), yq = cmdYahoo[q.toUpperCase()];
      const plausible = !!ns && (ns !== q.trim().toUpperCase().replace(/\.(NS|BO)$/, '') || (eqList && eqList.length ? eqList.some(e => e.symbol === ns) : LIVE && !(yq && !yq.length)));
      const direct = plausible && !loc.concat(y).some(x => x.symbol === ns) && q.length >= 2 ? [{ symbol: I.normSymbol(q), name: 'Open ' + I.normSymbol(q) + ' as typed', hint: 'NSE symbol' }] : [];
      items = loc.concat(y, scr, direct);
      if (LIVE && q.length >= 3 && !cmdYahoo[q.toUpperCase()]) { clearTimeout(cmdTimer); cmdTimer = setTimeout(() => { L.search(q).then(r => { cmdYahoo[q.toUpperCase()] = (r.results || []).filter(x => x.exchange === 'NSE' && x.type === 'EQUITY'); if ($('cmdk').open && $('cmdk-q').value.trim() === q) drawCmdk(); }).catch(() => { cmdYahoo[q.toUpperCase()] = []; }); }, 300); }
    }
    cmdItems = items; cmdSel = Math.min(cmdSel, Math.max(0, items.length - 1));
    list.innerHTML = items.length ? items.map((x, i) => '<button type="button" role="option" class="cmdk-item' + (i === cmdSel ? ' on' : '') + '" data-i="' + i + '" aria-selected="' + (i === cmdSel) + '">' +
      (x.screen ? '<span class="ck-k">Go to</span><b>' + E(x.label) + '</b>' : '<b>' + E(x.symbol) + '</b><span class="ck-n">' + E(x.name || '') + '</span>' + (x.hint ? '<span class="ck-k">' + E(x.hint) + '</span>' : '') + (s.watchlist.includes(x.symbol) ? '<span class="ck-k">watching</span>' : '')) + '</button>').join('')
      : '<div class="empty">No match yet. ' + (LIVE ? 'Searching Yahoo…' : 'SAMPLE mode: type any NSE symbol and press Enter to try it on generated prices.') + '</div>';
  }
  function pickCmd(i) {
    const x = cmdItems[i]; if (!x) return;
    $('cmdk').close();
    if (x.screen) go(x.screen); else openSymbol(x.symbol, { name: x.name && !/^Open /.test(x.name) ? x.name : undefined, sector: x.sector });
  }
  $('cmdk-q').oninput = () => { cmdSel = 0; drawCmdk(); };
  $('cmdk-q').onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cmdSel = Math.max(0, Math.min(cmdItems.length - 1, cmdSel + (e.key === 'ArrowDown' ? 1 : -1))); drawCmdk(); }
    if (e.key === 'Enter') { e.preventDefault(); pickCmd(cmdSel); }
  };
  $('cmdk-list').onclick = e => { const b = e.target.closest('[data-i]'); if (b) pickCmd(+b.dataset.i); };
  $('cmdk').onclick = e => { if (e.target === $('cmdk')) $('cmdk').close(); };
  $('cmdk-open').onclick = openCmdk;
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdk(); }
    else if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || '') && !document.querySelector('dialog[open]')) { e.preventDefault(); openCmdk(); }
  });

  /* ---------- market data for Today and Markets: index members, indices, sector indices ---------- */
  const INDICES = [['NIFTY50', 'Nifty 50'], ['BANKNIFTY', 'Bank Nifty'], ['SENSEX', 'Sensex'], ['^CNXIT', 'Nifty IT'], ['^NSEMDCP50', 'Midcap 50'], ['^INDIAVIX', 'India VIX']];
  const SECTOR_IDX = [['^NSEBANK', 'Banks'], ['^CNXFIN', 'Financial services'], ['^CNXIT', 'IT'], ['^CNXAUTO', 'Auto'], ['^CNXPHARMA', 'Pharma'], ['^CNXFMCG', 'FMCG'], ['^CNXMETAL', 'Metal'], ['^CNXENERGY', 'Energy'],
    ['^CNXREALTY', 'Realty'], ['^CNXPSUBANK', 'PSU banks'], ['^CNXINFRA', 'Infra'], ['^CNXMEDIA', 'Media'], ['^CNXPSE', 'PSE'], ['^CNXCONSUM', 'Consumption']];
  L.sectors = L.sectors || {};
  const mkt = { list: 'nifty50', rows: null, items: null, idx: null, loading: false, error: '', at: 0, source: '', bars: {} };
  function loadMarket(force) {
    const open = /^(open|closing-auction|pre-open)$/.test(T.marketStatus(new Date(), { extraHolidays: L.holidays }).state);
    if (mkt.loading || (!force && mkt.rows && mkt.rowsList === mkt.list && Date.now() - mkt.at < (open ? 60e3 : 30 * 60e3))) return;
    mkt.loading = true; mkt.error = '';
    (async () => {
      let items;
      if (mkt.list === 'mine') items = [...new Set(s.watchlist.concat(holdingsSyms()))].filter(x => x !== C.INDEX.symbol).map(x => ({ symbol: x, name: nameOf(x), industry: sectorOf(x) }));
      else if (!LIVE) items = symbols().filter(x => x !== C.INDEX.symbol).map(x => ({ symbol: x, name: nameOf(x), industry: sectorOf(x) }));
      else { const li = await L.indexList(mkt.list); items = li.items; mkt.source = li.source; }
      items.forEach(x => { if (x.industry && LIVE) L.sectors[x.symbol] = L.sectors[x.symbol] || x.industry; if (x.name && x.name !== x.symbol && !L.names[x.symbol]) L.names[x.symbol] = x.name; });
      const syms = items.map(x => x.symbol);
      const [d, ix] = await Promise.all([
        LIVE ? L.dailyMany(syms, '1y') : { results: Object.fromEntries(syms.map(x => [x, { ok: !!barsOf(x), bars: barsOf(x) || [] }])), sample: true },
        LIVE ? L.dailyMany(INDICES.concat(SECTOR_IDX).map(x => x[0]).filter((x, i, a) => a.indexOf(x) === i), '6mo').catch(() => null) : null,
      ]);
      mkt.bars = {}; Object.entries(d.results).forEach(([k, x]) => { if (x && x.ok) mkt.bars[k] = x.bars; });
      mkt.rows = items.map(it => I.statRow(it.symbol, mkt.bars[it.symbol], { name: it.name, sector: it.industry || sectorOf(it.symbol) }));
      mkt.items = items; mkt.rowsList = mkt.list;
      mkt.idx = ix ? Object.fromEntries(Object.entries(ix.results).filter(([, x]) => x && x.ok).map(([k, x]) => [k, x.bars])) : { NIFTY50: barsOf(C.INDEX.symbol) };
      mkt.at = Date.now(); if (!LIVE) mkt.source = 'SAMPLE: the ' + items.length + ' generated stocks';
    })().catch(e => { mkt.error = e.message; }).finally(() => { mkt.loading = false; if (view === 'markets' || view === 'today') softRender(); });
  }
  const chgCell = v => v == null ? '<span class="muted">-</span>' : sigPct(v, 2);
  function heatColor(v) { const x = Math.max(-1, Math.min(1, (v || 0) / 0.03)); return x >= 0 ? 'color-mix(in srgb, var(--up) ' + Math.round(12 + x * 55) + '%, var(--panel-2))' : 'color-mix(in srgb, var(--down) ' + Math.round(12 - x * 55) + '%, var(--panel-2))'; }
  function indexStrip() {
    const list = LIVE ? INDICES : [['NIFTY50', IDX_NAME]];
    return '<div class="idx-strip" id="idx-strip">' + list.map(([k, label]) => {
      const b = (mkt.idx && mkt.idx[k]) || (k === C.INDEX.symbol ? barsOf(k) : null);
      if (!b || b.length < 2) return '<div class="idx"><span>' + E(label) + '</span><b class="muted">' + (mkt.loading ? '…' : '-') + '</b></div>';
      const last = b[b.length - 1], ch = last.c / b[b.length - 2].c - 1;
      return '<div class="idx"><span>' + E(label) + '</span><b>' + num(last.c, k === '^INDIAVIX' ? 2 : 0) + '</b><small>' + sigPct(ch, 2) + '</small></div>';
    }).join('') + '</div>';
  }
  function sectorTiles() {
    if (LIVE && mkt.idx) {
      const tiles = SECTOR_IDX.map(([k, label]) => { const b = mkt.idx[k]; if (!b || b.length < 2) return null; return { label, ch: b[b.length - 1].c / b[b.length - 2].c - 1 }; }).filter(Boolean).sort((a, b) => b.ch - a.ch);
      if (tiles.length) return '<div class="heat" id="sector-heat">' + tiles.map(t => '<div class="tile" style="background:' + heatColor(t.ch) + '"><span>' + E(t.label) + '</span><b>' + pct(t.ch, 2) + '</b></div>').join('') + '</div><p class="small muted">NSE sector indices, change on the last session (Yahoo, delayed).</p>';
    }
    if (!mkt.rows) return '<div class="empty">' + (mkt.loading ? 'Loading sectors…' : 'No sector data.') + '</div>';
    const h = I.sectorHeat(mkt.rows.filter(r => r.sector && r.sector !== 'Unknown'));
    return '<div class="heat" id="sector-heat">' + h.map(t => '<div class="tile" style="background:' + heatColor(t.avg) + '"><span>' + E(t.name) + '</span><b>' + pct(t.avg, 2) + '</b><small>' + t.up + '↑ ' + t.down + '↓</small></div>').join('') + '</div>';
  }
  function moverTable(rows, title, val) {
    return '<div><h4 class="mt0">' + title + '</h4>' + (rows.length ? '<table class="tbl"><tbody>' + rows.map(r => '<tr class="click" data-sym="' + E(r.symbol) + '"><td class="sym"><b>' + E(r.symbol) + '</b><small>' + E((n => n === r.symbol ? '' : n)(r.name && r.name !== r.symbol ? r.name : nameOf(r.symbol))) + '</small></td><td class="num">' + money(r.price) + '</td><td class="num">' + val(r) + '</td></tr>').join('') + '</tbody></table>' : '<p class="small muted">None.</p>') + '</div>';
  }
  function renderMarkets() {
    loadMarket();
    const v = $('v-markets'), rows = mkt.rows || [], br = I.breadth(rows), mv = I.marketMovers(rows, 6);
    const listOpts = (LIVE ? [['nifty50', 'NIFTY 50'], ['niftynext50', 'NIFTY Next 50'], ['niftybank', 'NIFTY Bank'], ['mine', 'My watchlist and holdings']] : [['nifty50', 'The SAMPLE stocks'], ['mine', 'My watchlist and holdings']]);
    v.innerHTML = '<h2 class="view-title">Movers &amp; sectors</h2><p class="view-sub">How the market moved on the last session: indices, sectors, breadth and the biggest movers. Tap a stock to open it.</p>' +
      indexStrip() +
      '<div class="card"><div class="row"><h3 class="mt0">Breadth</h3><span class="spacer"></span><label class="inline small" for="mk-list">Stocks</label><select id="mk-list" style="width:auto">' + listOpts.map(o => '<option value="' + o[0] + '"' + (mkt.list === o[0] ? ' selected' : '') + '>' + E(o[1]) + '</option>').join('') + '</select><button id="mk-reload" class="ghost" title="Load again">↻</button></div>' +
      (mkt.error ? '<div class="empty err-box">Could not load the list: ' + E(mkt.error) + ' <button data-mk-retry>Retry</button></div>' : '') +
      (mkt.loading && !rows.length ? '<div class="empty"><span class="pulse"></span> Loading ' + (LIVE ? 'about 50 charts from Yahoo' : 'stocks') + '…</div>' : '') +
      (rows.length ? '<div class="adbar" role="img" aria-label="' + br.adv + ' up, ' + br.dec + ' down"><span class="a" style="flex:' + br.adv + '"></span><span class="u" style="flex:' + br.unch + '"></span><span class="d" style="flex:' + br.dec + '"></span></div><p class="insight" id="mk-breadth">' + E(br.text) + '</p>' +
        '<div class="facts"><div class="fact"><span>Advance / decline</span><b>' + br.adv + ' / ' + br.dec + '</b><small>' + (br.ratio != null ? 'ratio ' + num(br.ratio, 2) : '') + '</small></div><div class="fact"><span>Above 50-day avg</span><b>' + (br.pctAbove50 == null ? '-' : pct(br.pctAbove50, 0, false)) + '</b></div><div class="fact"><span>Above 200-day avg</span><b>' + (br.pctAbove200 == null ? '-' : pct(br.pctAbove200, 0, false)) + '</b></div><div class="fact"><span>52-week highs / lows</span><b>' + br.highs + ' / ' + br.lows + '</b></div></div>' +
        '<p class="small muted src">' + (LIVE ? '<span class="tag-live">LIVE</span> ' : '<span class="tag-sample">SAMPLE</span> ') + E((mkt.source || '') + ' · daily bars, 1 year · ' + rows.filter(r => r.ok).length + ' of ' + rows.length + ' loaded') + (rows.some(r => !r.ok) ? ' · no prices for ' + E(rows.filter(r => !r.ok).map(r => r.symbol).slice(0, 8).join(', ')) : '') + '</p>' : '') + '</div>' +
      '<div class="card"><h3 class="mt0">Sectors</h3>' + sectorTiles() + '</div>' +
      (rows.length ? '<div class="card"><h3 class="mt0">Movers</h3><div class="grid movers">' +
        moverTable(mv.gainers, 'Top gainers', r => sigPct(r.chg1d, 2)) + moverTable(mv.losers, 'Top losers', r => sigPct(r.chg1d, 2)) +
        moverTable(mv.active, 'Most traded (₹ turnover)', r => '₹' + num(r.turnover / 1e7, 0) + ' cr') + moverTable(mv.volume, 'Unusual volume', r => num(r.relVol, 1) + '× usual') +
        moverTable(mv.nearHigh, 'Near a 52-week high', r => pct(r.fromHigh, 1)) + moverTable(mv.nearLow, 'Near a 52-week low', r => '+' + pct(r.fromLow, 1, false)) + '</div>' +
        '<p class="small muted">Turnover is the last session\'s volume times its close. Unusual volume is at least 1.5 times the 20-day average. These describe what happened; they are not picks.</p></div>' : '');
    $('mk-list').onchange = e => { mkt.list = e.target.value; mkt.rows = null; loadMarket(true); render(); };
    $('mk-reload').onclick = () => { loadMarket(true); render(); };
    const rt = v.querySelector('[data-mk-retry]'); if (rt) rt.onclick = () => { loadMarket(true); render(); };
  }

  /* ---------- price alerts (india-alerts): checked on every draw, every refresh and every 30 s for the clock ones ---------- */
  const bandCache = {};
  function quoteOf(sym) {
    const b = barsOf(sym) || [], q = LIVE ? L.quotes[sym] : null;
    const price = q && q.price != null ? q.price : b.length ? b[b.length - 1].c : null;
    const prevClose = q && q.prevClose != null ? q.prevClose : b.length > 1 ? b[b.length - 2].c : null;
    return { price, prevClose, source: LIVE ? 'Yahoo, delayed ~' + ((q && q.delayMin) || 15) + ' min' : 'SAMPLE close' };
  }
  function checkPriceAlerts() {
    const act = s.priceAlerts.filter(r => r.active); if (!act.length) return;
    const prices = {}; act.forEach(r => { if (r.symbol && !prices[r.symbol]) prices[r.symbol] = quoteOf(r.symbol); });
    act.filter(r => r.type === 'circuit' && LIVE && !bandCache[r.symbol]).forEach(r => { bandCache[r.symbol] = { loading: true }; L.api('nse', { kind: 'bands', symbols: r.symbol }).then(b => { bandCache[r.symbol] = (b.bands || {})[r.symbol] || { band: 'No Band' }; }).catch(() => { delete bandCache[r.symbol]; }); });
    const rang = AL.checkRules(s.priceAlerts, { now: new Date(), prices, bands: bandCache, extraHolidays: L.holidays });
    if (!rang.length) return;
    rang.forEach(x => ring(x)); log('alert.ring', rang.map(x => x.text).join('; ')); save();
  }
  /** One alert rang: keep it, show it, and send a browser notification when allowed. */
  function ring(x, quiet) {
    s.rang.push({ id: (x.id || 'close') + ':' + Date.now(), text: x.text, symbol: x.symbol, at: C.now(), important: !!x.important, seen: false });
    if (s.rang.length > 200) s.rang.splice(0, s.rang.length - 200);
    if (!quiet) FP.toast('Alert: ' + x.text, 9000);
    try { if (window.Notification && Notification.permission === 'granted') new Notification('MarketLens alert' + (x.symbol ? ': ' + x.symbol : ''), { body: x.text, tag: x.id || undefined }); } catch (e) { /* notifications are optional */ }
  }

  /* ---------- Today ---------- */
  function needsYou() {
    const out = []; const add = (sev, title, text, label, fn, why) => out.push({ sev, title, text, label, fn, why });
    s.rang.filter(r => !r.seen && !/^close:/.test(r.id || '') && C.daysBetween(r.at.slice(0, 10), C.today()) <= 1).slice(-5).reverse().forEach(r => add(r.important ? 'high' : 'medium', 'Alert rang' + (r.symbol ? ': ' + r.symbol : ''), r.text + ' · ' + new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), 'Alerts', () => go('alerts'), 'You asked to be told. An alert is a fact about a price or the clock; nothing was bought or sold.'));
    if (s.settings.risk.killSwitch) add('high', 'Kill switch is on', 'No new practice orders can be placed. Open orders are frozen for your review.', 'Review', () => go('paper'), 'You cannot practise new trades until you turn it off.');
    const day = lastDay();
    s.notifications.filter(n => n.dataTime === day).forEach(n => add('medium', 'Alert: ' + n.symbol, n.text + ' · close of ' + niceDate(n.dataTime), 'Research', () => go('research', { sym: n.symbol }), 'You asked to hear about this move. Check whether it changes your reason for watching or owning it.'));
    s.theses.forEach(t => {
      const r = C.checkThesis(t, facts(t.symbol).ff, { aboveSma200: facts(t.symbol).aboveSma200 });
      if (r.challenged) add('high', 'Thesis challenged: ' + t.symbol, r.results.filter(x => x.status === 'challenged').map(x => x.detail).join('. '), 'Open thesis', () => go('research', { sym: t.symbol }), 'A reason you wrote down for this stock no longer matches the numbers.');
      else if (r.overdue) add('medium', 'Thesis review overdue: ' + t.symbol, 'You planned to review "' + t.title + '" by ' + niceDate(t.reviewDate) + '.', 'Review', () => go('research', { sym: t.symbol }), 'Reviewing on schedule stops an old reason from quietly going stale.');
    });
    signalsAll().forEach(g => {
      if (g.kind === 'warning' && g.held) add('medium', 'You hold ' + g.symbol + ': ' + g.name.toLowerCase(), g.invalidation, 'See why', () => go('research', { sym: g.symbol }), 'It is about a stock you own, so it affects your money directly.');
      else if (g.kind === 'setup') add('low', g.symbol + ': ' + g.name, (g.contrary.length ? g.contrary.length + ' point' + (g.contrary.length > 1 ? 's' : '') + ' against. ' : 'Nothing found against by this rule. ') + 'Data: close of ' + niceDate(g.dataTime) + '.', 'See signal', () => go('research', { sym: g.symbol }), 'A pattern you can study matched. It is not a recommendation.');
    });
    const pf = portfolio(); (pf.warnings || []).forEach(w => add('medium', w.code === 'NEGATIVE_CASH' ? 'Cash below zero' : w.code === 'NO_PRICE' ? 'Missing price' : 'Concentration', w.text, 'Portfolio', () => go('portfolio'),
      w.code === 'NEGATIVE_CASH' ? 'The maths assumes money you did not have, so returns look better than they are.' : w.code === 'NO_PRICE' ? 'Without a price this holding counts as zero in your totals.' : 'If that one stock or sector falls, a big share of your account falls with it.'));
    if (pf.error) add('high', 'Transactions do not add up', pf.error, 'Fix', () => go('portfolio'), 'Every portfolio number depends on them.');
    Object.entries(s.csvBars).forEach(([sym, x]) => { const f = C.freshness({ bars: x.bars, source: 'csv' }, C.today()); if (f.stale) add('medium', 'Old prices for ' + sym, 'Last close ' + niceDate(f.last) + ' (' + f.age + ' days ago). Import a newer file.', 'Settings', () => go('settings'), 'Old prices make values, alerts and checks wrong.'); });
    const open = s.paper.orders.filter(o => o.status === 'open');
    if (open.length) add('low', open.length + ' practice order' + (open.length > 1 ? 's' : '') + ' waiting', open.map(o => o.side + ' ' + o.qty + ' ' + o.symbol + ' at ' + money(o.limit)).join(', '), 'Paper trading', () => go('paper'), 'They fill on their own if a close reaches your price.');
    const bare = s.journal.filter(j => !j.reason);
    if (bare.length) add('low', 'Add notes to ' + bare.length + ' trade' + (bare.length > 1 ? 's' : ''), 'Why you traded and how you felt.', 'Journal', () => go('journal'), 'Notes written now are what you learn from later.');
    const order = { high: 0, medium: 1, low: 2 }; return out.sort((a, b) => order[a.sev] - order[b.sev]);
  }
  function needList(list, limit) {
    const box = document.createElement('div');
    if (!list.length) { box.innerHTML = '<div class="empty">Nothing needs you. New alerts, signals and thesis checks appear here after each close.</div>'; return box; }
    list.slice(0, limit || 99).forEach(n => {
      const el = document.createElement('div'); el.className = 'need ' + n.sev;
      el.innerHTML = '<span class="dot" aria-hidden="true"></span><div class="body"><b>' + E(n.title) + '</b><p>' + E(n.text) + '</p>' + (n.why ? '<p class="why"><span>Why it matters:</span> ' + E(n.why) + '</p>' : '') + '</div>';
      const b = document.createElement('button'); b.textContent = n.label; b.onclick = n.fn; el.appendChild(b); box.appendChild(el);
    });
    return box;
  }
  function kpi(v, label, sub, to, hot) { return '<button class="kpi' + (hot ? ' hot' : '') + '"' + (to ? ' data-go="' + to + '"' : '') + '><b>' + v + '</b><span>' + E(label) + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</button>'; }
  function renderToday() {
    const pf = portfolio(), idx = facts(C.INDEX.symbol), day = lastDay(), needs = needsYou();
    loadMarket();
    const uni = mkt.rows && mkt.rows.length ? mkt.rows.filter(r => r.ok) : C.UNIVERSE.map(u => facts(u.symbol)).filter(f => f.chg1d != null);
    // the same thresholds as Markets (a move under 0.05% either way is flat), so both screens give the same count
    const brd = I.breadth(uni.map(f => ({ ok: true, chg1d: f.chg1d }))), up = brd.adv, down = brd.dec, flat = brd.unch;
    const pfDay = (pf.holdings || []).reduce((a, h) => { const b = barsOf(h.symbol); return a + (b && b.length > 1 ? h.qty * (b[b.length - 1].c - b[b.length - 2].c) : 0); }, 0);
    const wl = s.watchlist.map(facts), wsum = C.watchSummary(wl);
    const movers = wl.filter(f => f.chg1d != null).sort((a, b) => Math.abs(b.chg1d) - Math.abs(a.chg1d)).slice(0, 5);
    const sectors = {}; uni.forEach(f => { (sectors[f.sector] = sectors[f.sector] || []).push(f.chg1d); });
    const secRows = Object.entries(sectors).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length, v.length]).sort((a, b) => b[1] - a[1]);
    const events = SEED.sampleEvents().filter(e => C.daysBetween(C.today(), e.date) <= 21);
    const idxBars = barsOf(C.INDEX.symbol).slice(-126);
    const v = $('v-today');
    const demo = s.profile && s.profile.sample;
    v.innerHTML = '<h2 class="view-title">Today</h2><p class="view-sub">' + (LIVE ? 'Your briefing on real NSE prices, latest session ' + E(niceDate(day)) + '.' : 'Your briefing for the close of ' + E(niceDate(day)) + '. Daily prices only: nothing here is live.') + '</p>' +
      (demo ? '<div class="note demo-note" id="t-demo"><b>Demo portfolio.</b> The holdings, theses and trades here are made up' + (LIVE ? ', priced at real NSE closes' : '') + ' so every screen has something in it. <button class="link" data-cmd-empty>Start my own (empty)</button> · <button class="link" data-open-cmdk>Find a stock</button></div>' : '') +
      (LIVE ? indexStrip() : "") +
      '<div class="kpi-row">' +
      kpi(pf.error ? '-' : money(pf.total, 0), 'Account value', pf.error ? 'fix your transactions' : sigMoney(pfDay, 0) + ' on the last day', 'portfolio') +
      kpi(pf.error ? '-' : sigMoney(pf.unrealized, 0), 'Unrealised gain or loss', 'on shares you still hold', 'portfolio') +
      kpi(num(idx.price, 0), IDX_NAME, sigPct(idx.chg1d, 2) + (LIVE ? ' · ' + E(L.istHHMM((L.quotes[C.INDEX.symbol] || {}).marketTime)) : ' on the day'), '') +
      kpi(up + ' up / ' + down + ' down', 'Market breadth', (flat ? flat + ' flat, ' : '') + 'of ' + uni.length + (LIVE ? (mkt.rows && mkt.rowsList === 'nifty50' ? ' NIFTY 50 stocks' : ' stocks tracked here') : ' sample large caps'), 'markets') +
      kpi(needs.length, 'Things to look at', needs.filter(n => n.sev === 'high').length + ' important', '', needs.some(n => n.sev === 'high')) +
      '</div>' +
      '<div class="grid two-col"><div class="card"><div class="row"><h3 style="margin:0">Needs you now</h3><span class="spacer"></span><small class="muted">most important first</small></div><div id="t-needs"></div></div>' +
      '<div class="card"><div class="row"><h3 style="margin:0">Market overview</h3><span class="spacer"></span>' + srcTag() + '</div>' +
      lineChart([{ name: IDX_NAME, color: 'var(--s1)', points: idxBars.map(b => ({ d: b.d, v: b.c })) }], { h: 190, w: 460, area: true, label: IDX_NAME + ', last 6 months', fmt: v => num(v, 0) }) +
      '<p class="small muted" style="margin:.4rem 0 .6rem">Index level, last 6 months of daily closes.</p>' +
      (mkt.rows || (LIVE && mkt.idx) ? '<h4 class="mt0">Sectors today</h4>' + sectorTiles() + '<button class="link" data-go="markets">All movers and sectors</button>'
        : '<div class="table-wrap"><table class="tbl"><thead><tr><th>Sector (' + (LIVE ? 'stocks here' : 'sample stocks') + ')</th><th class="num">Avg change, 1 day</th><th class="num">Stocks</th></tr></thead><tbody>' +
      secRows.map(r => '<tr><td>' + E(r[0]) + '</td><td class="num">' + sigPct(r[1], 2) + '</td><td class="num">' + r[2] + '</td></tr>').join('') + '</tbody></table></div>') + '</div></div>' +
      '<div class="grid two-col"><div class="card"><div class="row"><h3 style="margin:0">Watchlist movers</h3><span class="spacer"></span>' + cardSample(movers.map(f => f.symbol)) + '<button class="link" data-go="watchlist">All ' + wl.length + '</button></div>' +
      (movers.length ? '<p class="insight">' + E(wsum.text) + '</p><div class="table-wrap"><table class="tbl"><thead><tr><th>Biggest moves</th><th class="num">1 day</th><th class="hide-m">Last month</th></tr></thead><tbody>' +
        movers.map(f => '<tr class="click" data-sym="' + E(f.symbol) + '">' + symCell(f.symbol) + '<td class="num">' + sigPct(f.chg1d, 2) + '<br><small class="muted">' + money(f.price) + '</small></td><td class="hide-m">' + spark(f.symbol) + '</td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">Your watchlist is empty. Add stocks in Watchlist &amp; alerts.</div>') + '</div>' +
      marketCard() + (LIVE ? '' :
      '<div class="card"><div class="row"><h3 style="margin:0">Coming up (next 3 weeks)</h3><span class="spacer"></span><span class="tag-sample">SAMPLE</span></div><p class="small muted">Made-up dates to show how the calendar works. Check the exchange or the company for real dates.</p>' +
      '<div class="table-wrap"><table class="tbl"><tbody>' + events.map(e => '<tr' + (e.symbol ? ' class="click" data-sym="' + E(e.symbol) + '"' : '') + '><td class="nowrap">' + E(niceDate(e.date)) + '</td><td>' + E(e.title) + (e.symbol && (s.watchlist.includes(e.symbol) || holdingsSyms().includes(e.symbol)) ? ' <span class="pill">yours</span>' : '') + '</td></tr>').join('') + '</tbody></table></div></div>') + '</div>';
    $('t-needs').appendChild(needList(needs, 8));
  }
  /** NSE hours today and the next holidays (built-in 2026 list from the skills, plus NSE's live list when it answers). */
  function marketCard() {
    const now = new Date(), ms = T.marketStatus(now, { extraHolidays: L.holidays }), ms2 = T.marketStatus(now, { cas: false, extraHolidays: L.holidays });
    const all = new Map(T.NSE_HOLIDAYS.map(h => [h.date, h.name])); (L.holidays || []).forEach(h => all.set(h.date, h.name));
    const next = [...all.entries()].filter(([d]) => d >= ms.day).sort().slice(0, 4);
    return '<div class="card" id="t-market"><div class="row"><h3 style="margin:0">Market hours (NSE, IST)</h3><span class="spacer"></span><span class="mkt mkt-' + E(ms.state) + '">' + E(ms.state.replace('-', ' ')) + '</span></div>' +
      '<p class="insight">' + E(ms.label) + '</p><table class="tbl"><tbody>' +
      '<tr><td>Pre-open</td><td class="num">' + E(ms.preOpen || '09:00-09:08') + '</td></tr><tr><td>Normal session</td><td class="num">09:15 to ' + E(ms2.sessionClose) + ' (' + E(ms.sessionClose) + ' for closing-auction F&amp;O stocks)</td></tr>' +
      '<tr><td>Practice day trades: flat by</td><td class="num">' + E(ms.flatBy) + ' (F&amp;O stocks) / ' + E(ms2.flatBy) + ' (others)</td></tr><tr><td>Next open</td><td class="num">' + E(ms.nextOpen) + '</td></tr></tbody></table>' +
      '<h4 style="margin:.7rem 0 .2rem">Next NSE holidays</h4><table class="tbl"><tbody>' + (next.length ? next.map(([d, n]) => '<tr><td class="nowrap">' + E(niceDate(d)) + '</td><td>' + E(n) + '</td></tr>').join('') : '<tr><td>' + E(T.HOLIDAYS_NOTE) + '</td></tr>') + '</tbody></table>' +
      (next.length && (ms.calendarKnown === false || next[next.length - 1][0] < '2027-01-01') ? /* empty list: the note is already the table row */ '<p class="small muted" style="margin:.3rem 0 0">' + E(T.HOLIDAYS_NOTE) + '</p>' : '') + '</div>';
  }
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-go]'); if (g && !g.closest('dialog') && g.dataset.go) { go(g.dataset.go); return; }
    const r = e.target.closest('[data-sym]:not(button):not([data-goto])'); if (r && !e.target.closest('button, a, input, select') && r.closest('.main')) { openSymbol(r.dataset.sym, {}, 'research'); return; }
    const t = e.target.closest('[data-tip]'); if (t) FP.toast(C.GLOSSARY[t.dataset.tip], 7000);
  });

  /* ---------- Watchlist ---------- */
  function renderWatchlist() {
    const v = $('v-watchlist'), sig = signalsAll();
    s.watchlist.forEach(x => { if (LIVE && !L.bars[x] && !s.csvBars[x]) ensureSymbol(x).then(() => softRender()).catch(() => {}); });
    const rows = s.watchlist.map(facts), wsum = C.watchSummary(rows.filter(f => f.price != null));
    v.innerHTML = '<h2 class="view-title">Watchlist</h2><p class="view-sub">The stocks you follow, with ' + (LIVE ? 'the latest delayed price' : 'the last SAMPLE close') + '. Tap a row to open the stock.</p>' +
      '<div class="card"><form class="row" id="w-find" autocomplete="off"><input id="w-q" placeholder="Add any NSE stock: name or symbol (IRCTC, tata power, zomato)" maxlength="40" style="flex:1;min-width:200px"><button class="primary">Add</button>' + cardSample(s.watchlist) + '</form><div class="small muted" id="w-found" style="margin-top:.4rem"></div>' +
      (rows.length ? '<p class="insight" id="w-summary">' + E(wsum.text) + '</p><div class="table-wrap"><table class="tbl stack" id="w-table"><thead><tr><th>Stock</th><th class="num">Price ₹</th><th class="num">1 day</th><th class="hide-m">Last month</th><th>Trend' + tip('trend') + '</th><th class="num hide-m">RSI 14' + tip('rsi') + '</th><th class="num hide-m">From 52w high</th><th></th></tr></thead><tbody>' +
        rows.map(f => {
          const sg = sig.filter(x => x.symbol === f.symbol), b = barsOf(f.symbol) || [], y = I.near52w(b), na = f.price == null;
          return '<tr class="click" data-sym="' + E(f.symbol) + '">' + symCell(f.symbol) + '<td class="num" data-label="Price">' + (na ? '<span class="muted">' + (LIVE ? 'loading…' : '-') + '</span>' : money(f.price)) + '</td><td class="num" data-label="1 day">' + (na ? '-' : sigPct(f.chg1d, 2)) + '</td><td class="hide-m nowrap">' + spark(f.symbol) + ' <small class="muted">' + pct(f.chg1m) + '</small></td><td class="wide" data-label="Trend"><span>' + (na ? '' : trendTag(f)) + (sg.length ? '<br>' + sg.map(x => '<span class="pill' + (x.kind === 'warning' ? ' warn' : '') + '">' + E(x.name) + '</span>').join(' ') : '') + '</span></td><td class="num hide-m">' + num(f.rsi14, 0) + '</td><td class="num hide-m">' + (y ? pct(y.fromHigh, 1) : '-') + '</td><td class="nowrap"><button data-alert="' + E(f.symbol) + '">Alert</button> <button class="ghost" data-unwatch="' + E(f.symbol) + '" title="Remove from watchlist" aria-label="Remove ' + E(f.symbol) + '">✕</button></td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="empty" style="margin-top:.6rem">No stocks yet. Type a name or symbol above.</div>') + '</div>' +
      '<p class="small muted">Price alerts (above, below, stop, target, % move, circuit, time of day) live in <button class="link" data-go="alerts">Alerts</button>.</p>';
    $('w-find').onsubmit = async e => {
      e.preventDefault(); const q = $('w-q').value.trim(), out = $('w-found'); if (!q) return;
      const sym0 = I.normSymbol(q);
      const add = async (sym, info) => {
        out.textContent = 'Loading ' + sym + '…';
        try { const x = await ensureSymbol(sym, info); act(() => { if (!s.watchlist.includes(x)) s.watchlist.push(x); log('watch.add', x); }, x + ' added' + (LIVE ? ' with live prices' : ' (SAMPLE prices)')); }
        catch (err) { out.textContent = err.message; }
      };
      const local = I.searchSymbols(knownList(), q, 6);
      if (local.length && (local[0].symbol === sym0 || !LIVE)) return add(local[0].symbol, { name: local[0].name });
      if (!LIVE) return sym0 ? add(sym0) : (out.textContent = 'Type an NSE symbol like IRCTC.');
      out.textContent = 'Searching…';
      try {
        const r = await L.search(q), hits = (r.results || []).filter(x => x.exchange === 'NSE' && x.type === 'EQUITY').slice(0, 6);
        const all = local.concat(hits.filter(h => !local.some(l => l.symbol === h.symbol)));
        if (!all.length) { out.textContent = 'No NSE stock found for "' + q + '".'; return; }
        if (all.length === 1) return add(all[0].symbol, all[0]);
        out.innerHTML = 'Which one? ' + all.slice(0, 6).map((x, i) => '<button type="button" data-pick="' + i + '">' + E(x.symbol) + ' · ' + E(x.name || '') + '</button>').join(' ');
        out.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => add(all[+b.dataset.pick].symbol, all[+b.dataset.pick]));
      } catch (err) { out.textContent = 'Search failed: ' + err.message; }
    };
    v.querySelectorAll('[data-unwatch]').forEach(b => b.onclick = () => { const x = b.dataset.unwatch; const i = s.watchlist.indexOf(x); act(() => { s.watchlist.splice(i, 1); }); FP.toast(x + ' removed', { action: 'Undo', onAction: () => act(() => s.watchlist.splice(i, 0, x)) }); });
    v.querySelectorAll('[data-alert]').forEach(b => b.onclick = () => alertDialog(b.dataset.alert));
  }

  /* ---------- Alerts (india-alerts): price, stop, target, % move, circuit, clock; plus the daily-close alerts ---------- */
  function renderAlerts() {
    const v = $('v-alerts'), perm = window.Notification ? Notification.permission : 'unsupported';
    const today = T.ist(new Date()).day;
    const live = s.priceAlerts.slice().sort((a, b) => (a.symbol || '').localeCompare(b.symbol || ''));
    const qtxt = sym => { if (!sym) return ''; const q = quoteOf(sym); return q.price != null ? money(q.price) : '-'; };
    v.innerHTML = '<h2 class="view-title">Alerts</h2><p class="view-sub">Tell me when a price, a stop or the clock hits. Each alert rings once (a toast, the list below and, if you allow it, a browser notification). ' + (LIVE ? 'Checked every 30 seconds while NSE is open, on Yahoo prices that are about 15 minutes late.' : 'SAMPLE mode checks the generated closes.') + ' An alert never buys or sells anything.</p>' +
      '<div class="card"><div class="row"><b>Browser notifications:</b> <span class="' + (perm === 'granted' ? 'up' : 'muted') + '">' + E({ granted: 'on', denied: 'blocked in this browser\'s settings', default: 'off', unsupported: 'not supported here' }[perm] || perm) + '</span><span class="spacer"></span>' + (perm === 'default' ? '<button id="al-perm">Turn on notifications</button>' : '') + '<button class="primary" id="al-new">New alert</button><button id="al-bell">Opening bell + pre-open</button></div>' +
      '<p class="small muted" style="margin:.4rem 0 0">Notifications only arrive while this page is open in a tab. From a day-trade plan, "Add stop, target and flat-by alerts" makes the three alerts in one go.</p></div>' +
      '<div class="card"><h3 class="mt0">Price and clock alerts</h3>' + (live.length ? '<div class="table-wrap"><table class="tbl" id="al-table"><thead><tr><th>Stock</th><th>Rings when</th><th class="num">Now</th><th>Status</th><th></th></tr></thead><tbody>' +
        live.map(r => '<tr><td><b>' + E(r.symbol || 'NSE') + '</b>' + (r.date ? '<br><small class="muted">' + (r.date === today ? 'today only' : E(niceDate(r.date)) + ' only') + '</small>' : '') + '</td><td>' + E(AL.describe(r)) + '</td><td class="num">' + qtxt(r.symbol) + '</td><td>' + (r.rang || r.rangDay ? '<span class="pill warn">rang ' + E(r.rangDay || new Date(r.rang).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + '</span>' + (r.rang ? ' <button class="link" data-al-reset="' + E(r.id) + '">re-arm</button>' : '') : r.date && r.date < today ? '<span class="muted">expired</span>' : '<span class="up">watching</span>') + '</td><td class="nowrap"><label class="small" style="display:inline-flex"><input type="checkbox" data-pal-on="' + E(r.id) + '"' + (r.active ? ' checked' : '') + '> on</label> <button class="ghost" data-pal-del="' + E(r.id) + '" aria-label="Delete alert">✕</button></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">No price alerts yet. Press New alert, or Alert next to a stock.</div>') + '</div>' +
      '<div class="grid two-col"><div class="card"><h3 class="mt0">Daily-close alerts</h3><p class="small muted">Checked on each daily close (close above or below, 1-day move, RSI). Each tells you once per close.</p>' +
      (s.alerts.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th>When</th><th></th></tr></thead><tbody>' + s.alerts.map(a => '<tr><td><b>' + E(a.symbol) + '</b></td><td>' + E(C.ALERT_KINDS[a.kind].label) + ' ' + E(a.kind === 'above' || a.kind === 'below' ? money(a.value) : a.value + C.ALERT_KINDS[a.kind].unit) + (a.lastBar ? '<br><small class="muted">last told you: close of ' + E(niceDate(a.lastBar)) + '</small>' : '') + '</td><td class="nowrap"><label class="small" style="display:inline-flex"><input type="checkbox" data-al-on="' + a.id + '"' + (a.active ? ' checked' : '') + '> on</label> <button class="ghost" data-al-del="' + a.id + '" aria-label="Delete alert">✕</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">None.</div>') + '</div>' +
      '<div class="card"><div class="row"><h3 class="mt0">What rang</h3><span class="spacer"></span>' + (s.rang.some(r => !r.seen) ? '<button class="ghost" id="al-seen">Mark all read</button>' : '') + '</div>' + (s.rang.length ? '<ul class="feed">' +
        s.rang.slice(-20).reverse().map(r => '<li class="' + (r.seen ? '' : 'unseen') + '"><span class="muted small">' + E(new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + '</span> ' + E(r.text) + '</li>').join('') +
        '</ul>' : '<div class="empty">Nothing yet.</div>') + '</div></div>';
    $('al-new').onclick = () => alertDialog(researchSym || s.watchlist[0]);
    $('al-bell').onclick = () => act(() => { ['pre_open', 'opening_bell'].forEach(t => { if (!s.priceAlerts.some(r => r.type === t)) s.priceAlerts.push(AL.makeRule({ type: t, id: 'nse-' + t })); }); }, 'Pre-open (09:00) and opening bell (09:15) alerts on, once each trading day');
    if ($('al-perm')) $('al-perm').onclick = () => Notification.requestPermission().then(() => render());
    if ($('al-seen')) $('al-seen').onclick = () => act(() => s.rang.forEach(r => { r.seen = true; }));
    v.querySelectorAll('[data-pal-on]').forEach(c => c.onchange = () => act(() => { s.priceAlerts.find(a => a.id === c.dataset.palOn).active = c.checked; }));
    v.querySelectorAll('[data-pal-del]').forEach(b => b.onclick = () => act(() => { s.priceAlerts = s.priceAlerts.filter(a => a.id !== b.dataset.palDel); }, 'Alert deleted'));
    v.querySelectorAll('[data-al-reset]').forEach(b => b.onclick = () => act(() => { AL.resetRule(s.priceAlerts.find(a => a.id === b.dataset.alReset)); }, 'Re-armed: it can ring again'));
    v.querySelectorAll('[data-al-on]').forEach(c => c.onchange = () => act(() => { s.alerts.find(a => a.id === c.dataset.alOn).active = c.checked; }));
    v.querySelectorAll('[data-al-del]').forEach(b => b.onclick = () => act(() => { s.alerts = s.alerts.filter(a => a.id !== b.dataset.alDel); }, 'Alert deleted'));
    if (view === 'alerts' && s.rang.some(r => !r.seen)) setTimeout(() => { s.rang.forEach(r => { r.seen = true; }); save(); renderHeader(); }, 4000);
  }
  async function alertDialog(sym) {
    sym = sym || researchSym || s.watchlist[0];
    const opts = [...new Set([sym].concat(s.watchlist, holdingsSyms(), s.recent, symbols()))].filter(x => x && x !== C.INDEX.symbol);
    const kinds = Object.entries(AL.TYPES).filter(([k]) => !['pre_open', 'opening_bell'].includes(k)).map(([k, d]) => ['p:' + k, d.label + (d.unit && d.unit !== 'HH:MM' ? ' (' + d.unit + ')' : '')])
      .concat(Object.entries(C.ALERT_KINDS).map(([k, d]) => ['c:' + k, 'Daily close: ' + d.label.replace(/^Price /, '').toLowerCase() + (d.unit ? ' (' + d.unit + ')' : '')]));
    const px = priceOf(sym);
    const r = await ask('New alert', [
      { id: 'symbol', label: 'Stock', type: 'select', value: sym, options: opts.map(x => [x, x + ' · ' + nameOf(x)]) },
      { id: 'kind', label: 'Tell me when', type: 'select', value: 'p:below', options: kinds },
      { id: 'value', label: 'Value', type: 'text', value: px ? C.round(px * 0.97, 1) : '', hint: '₹ for price levels, % for moves and circuits, HH:MM (IST) for a time, 0-100 for RSI. MIS reminder needs no value.' }], { ok: 'Create alert', intro: px ? E(sym) + ' is ' + E(money(px)) + ' now (' + E(dataLabel(sym)) + ').' : '' });
    if (!r) return;
    act(() => {
      const [src, kind] = r.kind.split(':');
      if (src === 'c') { const v = +r.value; if (!(v > 0)) throw new Error('Enter a value above 0'); s.alerts.push({ id: nextId('AL'), symbol: r.symbol, kind, value: v, active: true, created: C.now() }); log('alert.create', r.symbol + ' ' + kind + ' ' + v); return; }
      const x = { type: kind, symbol: r.symbol };
      if (AL.TYPES[kind].price) x.price = +r.value; if (kind === 'pct_move') x.pct = +r.value; if (kind === 'circuit') x.within = +r.value || 1; if (kind === 'time') x.at = String(r.value).trim();
      const rule = AL.makeRule(x); s.priceAlerts.push(rule); log('alert.create', r.symbol + ' ' + AL.describe(rule));
    }, 'Alert created: ' + r.symbol);
  }

  /* ---------- Research ---------- */
  function signalCard(g) {
    return '<div class="signal ' + g.kind + '"><div class="row"><h4>' + E(g.symbol) + ': ' + E(g.name) + '</h4><span class="spacer"></span><span class="pill">' + (g.kind === 'warning' ? 'Warning' : 'Setup to study') + '</span></div>' +
      '<div class="meta">Rule ' + E(g.ruleId) + ' version ' + g.ruleVersion + ' · data: close of ' + E(niceDate(g.dataTime)) + ' · checked ' + E(new Date(g.triggeredAt).toLocaleString()) + '</div><dl>' +
      '<dt>What triggered it</dt><dd><ul>' + g.conditions.map(c => '<li>' + E(c.text) + '</li>').join('') + '</ul></dd>' +
      '<dt>What argues against</dt><dd>' + (g.contrary.length ? '<ul>' + g.contrary.map(c => '<li>' + E(c.text) + ' <small class="muted">(' + E(c.detail) + ')</small></li>').join('') + '</ul>' : 'None of this rule\'s checks found anything against it.') + '</dd>' +
      '<dt>What would cancel it</dt><dd>' + E(g.invalidation) + '</dd>' +
      '<dt>Risk' + tip('stop loss') + '</dt><dd>' + (g.risk.stop ? 'Example stop ' + money(g.risk.stop) + ' (' + pct(g.risk.stopPct, 1, false) + ' below the close). ' : '') + E(g.risk.note) + '</dd>' +
      '<dt>Limits</dt><dd><ul>' + g.limitations.map(l => '<li>' + E(l) + '</li>').join('') + '</ul></dd></dl>' +
      '<p class="small muted" style="margin:.5rem 0 0">A rule matched; that is all. It is not a recommendation to buy or sell.</p>' +
      (g.kind === 'setup' ? '<div class="row" style="margin-top:.5rem"><button data-plan="' + E(g.symbol) + '" data-stop="' + (g.risk.stop || '') + '">Plan a practice trade</button></div>' : '') + '</div>';
  }
  function liveResultsEmpty(sym) {
    const st = wantFund(sym) || {};
    return st.loading ? '<div class="empty">Reading ' + E(sym) + '\'s quarterly results from NSE (XBRL filings)…</div>'
      : st.error ? '<div class="empty err-box">Could not read results from NSE: ' + E(st.error) + ' <button data-res-retry>Retry</button></div>'
        : '<div class="empty">NSE lists no quarterly results that this reader can parse for ' + E(sym) + '.</div>';
  }
  /** india-analyst style read: what changed in the latest quarter against the same quarter a year earlier. */
  function resultsSummary(fu) {
    const q = fu.quarters, last = q[q.length - 1], ya = q.find(x => x.periodEnd && last.periodEnd && C.daysBetween(x.periodEnd, last.periodEnd) > 350 && C.daysBetween(x.periodEnd, last.periodEnd) < 380);
    const ch = (a, b) => a != null && b ? pct(a / b - 1) : '-';
    if (!ya) return '<p class="insight">' + E(last.period) + ': revenue ₹' + num(last.revenue, 0) + ' cr, net profit ₹' + num(last.netProfit, 0) + ' cr, EPS ₹' + num(last.eps, 2) + '. No year-earlier quarter in the filings read, so no growth is shown.</p>';
    return '<p class="insight">' + E(last.period) + ' against ' + E(ya.period) + ': revenue ' + ch(last.revenue, ya.revenue) + ' to ₹' + num(last.revenue, 0) + ' cr, net profit ' + ch(last.netProfit, ya.netProfit) + ' to ₹' + num(last.netProfit, 0) + ' cr, diluted EPS ' + ch(last.eps, ya.eps) + ' to ₹' + num(last.eps, 2) +
      (last.opMarginPct != null && ya.opMarginPct != null ? ', operating margin ' + num(ya.opMarginPct, 1) + '% to ' + num(last.opMarginPct, 1) + '%' : '') + '. Reported numbers only; not a judgement of the company.</p>';
  }
  /* ---------- candle chart: OHLC, overlays, level lines, volume; one y-axis, crosshair tooltip ---------- */
  function candleChart(bars, o = {}) {
    if (!bars || bars.length < 2) return '<div class="empty">Not enough bars to draw a chart.</div>';
    const id = 'ch' + (chartSeq++), W = 760, H = o.h || 300, volH = o.volume ? 46 : 0, P = { l: 62, r: 14, t: 10, b: 24 + volH };
    const n = bars.length, step = (W - P.l - P.r) / n, overlays = (o.overlays || []).filter(x => x.points);
    const vals = bars.flatMap(b => [b.h, b.l]).concat(...overlays.map(x => x.points.filter(v => v != null && isFinite(v))), (o.levels || []).filter(x => isFinite(x.v) && x.v > 0).map(x => x.v));
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
    const sx = i => P.l + (i + 0.5) * step, sy = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo), cw = Math.max(1, Math.min(9, step * 0.7));
    const fmt = v => num(v, v < 100 ? 2 : 0);
    let g = '<g class="grid">', ax = '<g class="axis">';
    for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4, y = sy(v); g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y + '" y2="' + y + '"/>'; ax += '<text x="' + (P.l - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + E(fmt(v)) + '</text>'; }
    const lab = i => bars[i].time ? (o.multiDay ? niceDate(bars[i].d).replace(/ \d{4}$/, '') + ' ' : '') + bars[i].time : niceDate(bars[i].d);
    [0, Math.floor((n - 1) / 2), n - 1].forEach((i, k) => { ax += '<text x="' + sx(i) + '" y="' + (H - 6) + '" text-anchor="' + (k === 0 ? 'start' : k === 2 ? 'end' : 'middle') + '">' + E(lab(i)) + '</text>'; });
    g += '</g>'; ax += '</g>';
    let body = '';
    if (o.volume) { const vmax = Math.max(...bars.map(b => b.v || 0)) || 1, base = H - 22; bars.forEach((b, i) => { const h = (b.v || 0) / vmax * (volH - 6); if (h > 0) body += '<rect x="' + (sx(i) - cw / 2).toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (b.c >= b.o ? 'var(--up)' : 'var(--down)') + '" opacity=".35"/>'; }); }
    (o.levels || []).forEach(x => { if (!isFinite(x.v) || x.v < lo || x.v > hi) return; const y = sy(x.v).toFixed(1); body += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y + '" y2="' + y + '" stroke="' + x.color + '" stroke-dasharray="4 4" stroke-width="1"/><text class="lvl" x="' + (W - P.r - 3) + '" y="' + (y - 3) + '" text-anchor="end" fill="' + x.color + '">' + E(x.label) + ' ' + E(fmt(x.v)) + '</text>'; });
    if (o.line) { body += '<path d="' + bars.map((b, i) => (i ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(b.c).toFixed(1)).join('') + '" fill="none" stroke="var(--s1)" stroke-width="1.8"/>'; }
    else bars.forEach((b, i) => { const up = b.c >= b.o, c = up ? 'var(--up)' : 'var(--down)', x = sx(i).toFixed(1), y1 = sy(Math.max(b.o, b.c)), y2 = sy(Math.min(b.o, b.c));
      body += '<line x1="' + x + '" x2="' + x + '" y1="' + sy(b.h).toFixed(1) + '" y2="' + sy(b.l).toFixed(1) + '" stroke="' + c + '" stroke-width="1"/><rect x="' + (sx(i) - cw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + c + '"/>'; });
    overlays.forEach(se => { let d = '', pen = false; se.points.forEach((v, i) => { if (v == null || !isFinite(v) || (se.breakOn && i && se.breakOn[i] !== se.breakOn[i - 1])) { pen = false; if (v == null || !isFinite(v)) return; } d += (pen ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(v).toFixed(1); pen = true; }); body += '<path d="' + d + '" fill="none" stroke="' + se.color + '" stroke-width="' + (se.width || 1.6) + '"' + (se.dash ? ' stroke-dasharray="' + se.dash + '"' : '') + ' stroke-linejoin="round"/>'; });
    const dates = bars.map((b, i) => lab(i));
    charts[id] = { dates, series: overlays.map(x => ({ name: x.name, color: x.color })), maps: overlays.map(x => new Map(x.points.map((v, i) => [dates[i], v]))), sx, W, P, fmt: v => money(v), ohlc: bars, idx: xv => Math.max(0, Math.min(n - 1, Math.floor((xv - P.l) / step))) };
    const legend = overlays.length ? '<div class="legend">' + overlays.map(se => '<span><i style="background:' + se.color + '"></i>' + E(se.name) + '</span>').join('') + '</div>' : '';
    return legend + '<div class="chart" data-chart="' + id + '"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + E(o.label || 'Price chart') + '">' + g + ax + body + '<line class="xhair" y1="' + P.t + '" y2="' + (H - P.b) + '" visibility="hidden"/></svg></div>';
  }
  const intraCache = {};
  function intradayOf(sym, rangeKey) {
    const k = sym + ':' + rangeKey, c = intraCache[k], open = liveState().open;
    if (c && (c.loading || Date.now() - c.at < (LIVE && open ? 60000 : 30 * 60000))) return c;
    const x = intraCache[k] = { loading: true, at: Date.now(), data: c && c.data, error: '' };
    L.intraday(sym, { interval: rangeKey === '1D' ? '5m' : '15m', range: '5d' }).then(d => { x.data = d; }).catch(e => { x.error = e.message; }).finally(() => { x.loading = false; x.at = Date.now(); if (view === 'research') softRender(); });
    return x;
  }
  const RANGES = ['1D', '5D', '1M', '3M', '6M', '1Y', '2Y'];
  function chartBlock(sym, b) {
    const ov = s.ui.overlays, intra = range === '1D' || range === '5D';
    const toggles = '<span class="toggles">' + [['sma', '50/200-day avg'], ['st', 'SuperTrend (10, 3)'], ['vol', 'Volume']].concat(intra ? [['vwap', 'VWAP'], ['piv', 'Pivots & CPR']] : []).map(([k, l]) => '<label class="inline small"><input type="checkbox" data-ov="' + k + '"' + (ov[k] || (k === 'vwap' && ov.vwap !== false) || (k === 'piv' && ov.piv !== false) ? ' checked' : '') + '> ' + E(l) + '</label>').join('') + '</span>';
    const head = '<div class="row chart-head"><span class="ranges">' + RANGES.map(r => '<button data-range="' + r + '" class="' + (r === range ? 'on' : '') + '">' + r + '</button>').join('') + '</span><span class="spacer"></span>' + toggles + '</div>';
    if (intra) {
      const c = intradayOf(sym, range);
      if (!c.data) return head + (c.error ? '<div class="empty err-box">' + E(c.error) + ' <button data-intra-retry>Retry</button></div>' : '<div class="empty"><span class="pulse"></span> Loading ' + (range === '1D' ? '5-minute' : '15-minute') + ' bars…</div>');
      let ib = c.data.bars; const days = [...new Set(ib.map(x => x.d))];
      if (range === '1D') ib = ib.filter(x => x.d === days[days.length - 1]);
      const vw = I.vwap(ib), prevDay = b.filter(x => x.d < ib[0].d).pop(), pv = I.pivots(prevDay);
      const st = ov.st ? I.superTrend(ib, 10, 3) : null;
      const overlays = [].concat(ov.vwap !== false && vw.some(x => x != null) ? [{ name: 'VWAP', color: 'var(--s3)', points: vw, breakOn: ib.map(x => x.d) }] : [],
        st ? [{ name: 'SuperTrend', color: 'var(--s2)', points: st.map(x => x && x.v), breakOn: st.map(x => x && x.dir) }] : []);
      const levels = ov.piv !== false && pv && range === '1D' ? [['R1', pv.r1, 'var(--down)'], ['TC', pv.tc, 'var(--muted)'], ['Pivot', pv.p, 'var(--accent)'], ['BC', pv.bc, 'var(--muted)'], ['S1', pv.s1, 'var(--up)']].map(([label, v, color]) => ({ label, v, color })) : [];
      return head + candleChart(ib, { h: 300, volume: ov.vol, overlays, levels, multiDay: range === '5D', label: sym + ' intraday' }) +
        '<p class="small muted src">' + (c.data.sample ? '<span class="tag-sample">SAMPLE</span> ' : '<span class="tag-live">LIVE</span> ') + E(c.data.source) + (range === '1D' ? ' · session of ' + E(niceDate(days[days.length - 1])) : '') + '</p>';
    }
    const nBars = { '1M': 22, '3M': 63, '6M': 126, '1Y': 252, '2Y': 504 }[range] || 126, from = Math.max(0, b.length - nBars), vb = b.slice(from);
    const closes = b.map(x => x.c), cut = arr => arr.slice(from);
    const st = ov.st ? I.superTrend(b, 10, 3) : null;
    const overlays = [].concat(ov.sma ? [{ name: '50-day avg', color: 'var(--s2)', points: cut(C.sma(closes, 50)) }, { name: '200-day avg', color: 'var(--s3)', points: cut(C.sma(closes, 200)) }] : [],
      st ? [{ name: 'SuperTrend (10, 3)', color: 'var(--s4)', points: cut(st.map(x => x && x.v)), breakOn: cut(st.map(x => x && x.dir)), width: 2 }] : []);
    return head + candleChart(vb, { h: 300, volume: ov.vol, overlays, line: vb.length > 300, label: sym + ' daily' });
  }
  /** Key levels a day trader reads before the open: pivots and CPR from the last session, ATR, 52-week range, SuperTrend. */
  function levelsCard(sym, b) {
    if (!b || b.length < 20) return '';
    const last = b[b.length - 1], pv = I.pivots(last), atr = I.atrSeries(b, 14).pop(), st = I.superTrend(b, 10, 3).pop(), y = I.near52w(b), rv = I.relVolume(b);
    const q = quoteOf(sym), near = I.nearestLevels(q.price, pv);
    const lv = pv ? [['R3', pv.r3], ['R2', pv.r2], ['R1', pv.r1], ['TC', pv.tc], ['Pivot', pv.p], ['BC', pv.bc], ['S1', pv.s1], ['S2', pv.s2], ['S3', pv.s3]] : [];
    return '<div class="card" id="r-levels"><div class="row"><h3 class="mt0">Key levels for the next session</h3><span class="spacer"></span>' + cardSample([sym]) + '</div>' +
      '<p class="small muted mt0">Classic floor pivots and the central pivot range (CPR) from the session of ' + E(niceDate(last.d)) + ' (high ' + money(last.h) + ', low ' + money(last.l) + ', close ' + money(last.c) + '). Levels many traders watch; they are not predictions.</p>' +
      '<div class="levels">' + lv.map(([k, v]) => '<div class="lv' + (k === 'Pivot' ? ' piv' : /^R/.test(k) ? ' r' : /^S/.test(k) ? ' s' : ' c') + '"><span>' + k + '</span><b>' + money(v) + '</b></div>').join('') + '</div>' +
      (pv ? '<p class="insight">CPR ' + money(pv.bc) + ' to ' + money(pv.tc) + ' is ' + num(pv.widthPct, 2) + '% wide (' + E(pv.cpr) + ': under 0.25% counts as narrow, over 0.75% as wide).' + (near && q.price != null ? ' The price ' + money(q.price) + ' sits ' + (near.below ? 'above ' + near.below[0] + ' ' + money(near.below[1]) : 'below every level') + (near.above ? ' and below ' + near.above[0] + ' ' + money(near.above[1]) : '') + '.' : '') + '</p>' : '') +
      '<div class="facts"><div class="fact"><span>ATR (14 days)' + tip('atr') + '</span><b>' + money(atr) + '</b><small>' + pct(atr / last.c, 2, false) + ' of the price: a typical day\'s range</small></div>' +
      '<div class="fact"><span>SuperTrend (10, 3)</span><b class="' + (st && st.dir > 0 ? 'up' : 'down') + '">' + (st ? (st.dir > 0 ? 'Up' : 'Down') + ' · ' + money(st.v) : '-') + '</b><small>' + (st ? (st.dir > 0 ? 'line below the price' : 'line above the price') + ' on daily bars' : 'needs more bars') + '</small></div>' +
      '<div class="fact"><span>52-week high / low</span><b>' + money(y.high) + ' / ' + money(y.low) + '</b><small>' + pct(y.fromHigh, 1) + ' from the high</small></div>' +
      '<div class="fact"><span>Volume vs 20-day avg</span><b>' + (rv == null ? '-' : num(rv, 2) + '×') + '</b><small>last session</small></div></div></div>';
  }
  function renderResearch() {
    const syms = symbols();
    // after a reload, the stock you last opened (s.recent[0]) is still the current one
    if (!researchSym) researchSym = (s.recent || [])[0] || s.watchlist[0] || syms[0];
    const sym = researchSym;
    if (!barsOf(sym)) {
      $('v-research').innerHTML = '<div class="card"><div class="empty"><span class="pulse"></span> Loading ' + E(sym) + '…</div></div>';
      ensureSymbol(sym).then(() => softRender()).catch(e => { $('v-research').innerHTML = '<div class="card"><div class="empty err-box">' + E(e.message) + ' <button data-open-cmdk>Find another stock</button></div></div>'; researchSym = s.watchlist[0] || syms[0]; });
      return;
    }
    wantFund(sym);
    if (LIVE) symbols().filter(x => x !== sym && sectorOf(x) === sectorOf(sym)).slice(0, 5).forEach(wantFund);
    const f = facts(sym), b = barsOf(sym) || [], ff = f.ff;
    const closes = b.map(x => x.c);
    const sig = C.signalsFor(sym, b, dataLabel(sym));
    const th = s.theses.find(t => t.symbol === sym);
    const fact = (label, value, sub, key) => '<div class="fact"><span>' + E(label) + (key ? tip(key) : '') + '</span><b>' + value + '</b><small>' + sub + '</small></div>';
    const fsub = ff ? E(ff.period) + ' · ' + E(ff.source) : '';
    const q = LIVE ? L.quotes[sym] : null, px = q && q.price != null ? q.price : f.price, chg = q && q.prevClose ? q.price / q.prevClose - 1 : f.chg1d;
    const pickList = [...new Set([sym].concat(s.recent, s.watchlist, holdingsSyms(), syms))].filter(x => x !== C.INDEX.symbol && (barsOf(x) || x === sym));
    const v = $('v-research');
    v.innerHTML = '<div class="row toolbar"><select id="r-sym" style="width:auto;max-width:280px" aria-label="Stock">' + symOptions(sym, pickList) + '</select><button data-open-cmdk>Find any stock <kbd>Ctrl K</kbd></button><span class="spacer"></span>' +
      (s.watchlist.includes(sym) ? '<button id="r-watch">Watching ✓</button>' : '<button id="r-watch">Add to watchlist</button>') + '<button id="r-alert">Alert</button><button data-goto="entry" data-sym="' + E(sym) + '">Day trade it</button><button class="primary" data-plan="' + E(sym) + '">Plan a trade</button></div>' +
      '<div class="card"><div class="row"><div><h2 class="view-title" style="margin:0">' + E(nameOf(sym)) + ' <span class="muted" style="font-weight:400">' + E(sym) + '</span></h2><span class="muted small">' + E(sectorOf(sym)) + ' · NSE' + (q ? ' · ' + E(q.yahoo) : '') + '</span></div><span class="spacer"></span>' +
      '<div style="text-align:right"><b style="font-size:1.4rem">' + money(px) + '</b> ' + sigPct(chg, 2) + '<br><small class="muted">' + E(LIVE ? L.label(sym) : dataLabel(sym)) + '</small></div></div>' +
      chartBlock(sym, b) + rangeBar(C.rangePosition(b)) + '</div>' +
      levelsCard(sym, b) +
      snapshotCard(sym, f, b) +
      riskCard(sym, b) +
      plainReadCard(sym, f, closes) +
      '<div class="card" id="r-results"><div class="row"><h3 style="margin:0">' + (LIVE ? 'Results analyst' : 'Key numbers') + '</h3><span class="spacer"></span>' + (ff ? (LIVE ? '<span class="tag-live">NSE XBRL</span>' : '<span class="tag-sample">SAMPLE</span>') : '') + '</div>' +
      (LIVE && !ff ? liveResultsEmpty(sym) : '') +
      (ff ? '<p class="small muted">Latest quarter ' + E(ff.period) + ' (ended ' + E(niceDate(ff.periodEnd)) + '). Amounts in ' + E(ff.unit) + '. ' + (LIVE ? 'Source: ' + E(ff.source) + ' filed with NSE, read ' + E(L.istHHMM(f.fund.fetchedAt)) + '. ROE and debt need the balance sheet, which this reader does not take, so they show -.' + (f.fund.note ? ' ' + E(f.fund.note) : '') : 'Sample results are generated, not the company\'s real figures.') + '</p>' + (LIVE ? resultsSummary(f.fund) : '') + '<div class="facts">' +
        fact('P/E', num(ff.pe, 1) + 'x', 'price ÷ last 4 quarters EPS', 'pe') + fact('Revenue growth', pct(ff.revenueGrowthYoY), 'vs same quarter a year ago · ' + fsub, '') +
        fact('Operating margin', num(ff.opMarginPct, 1) + '%', fsub, '') + (ff.roePct == null ? '' : fact('Return on equity', num(ff.roePct, 1) + '%', 'yearly · ' + E(ff.source), 'roe')) +
        (ff.debtToEquity == null ? '' : fact('Debt to equity', num(ff.debtToEquity, 2) + 'x', E(ff.source), 'debt to equity')) + fact('RSI (14 days)', num(f.rsi14, 0), 'close of ' + E(niceDate(f.date)), 'rsi') + '</div>' +
        '<details class="more"' + (LIVE ? ' open' : '') + '><summary>Last ' + f.fund.quarters.length + ' quarters</summary><div class="table-wrap"><table class="tbl"><thead><tr><th>Quarter</th><th class="num">Revenue ₹ cr</th><th class="num">Net profit ₹ cr</th><th class="num">Op. margin</th><th class="num">EPS ₹</th></tr></thead><tbody>' +
        f.fund.quarters.slice().reverse().map(q => '<tr><td>' + E(q.period) + '</td><td class="num">' + num(q.revenue, 0) + '</td><td class="num">' + num(q.netProfit, 0) + '</td><td class="num">' + num(q.opMarginPct, 1) + '%</td><td class="num">' + num(q.eps, 2) + '</td></tr>').join('') + '</tbody></table></div></details>'
        : LIVE ? '' : '<div class="empty">No company results for this stock. Prices come from your CSV; results import is not built yet.</div>') + '</div>' +
      peerCard(sym) +
      '<div class="grid two-col"><div class="card"><h3>Signals on the last close</h3>' + (sig.length ? sig.map(signalCard).join('') : '<div class="empty">No rule matched on the close of ' + E(niceDate(f.date)) + '. ' + (b.length < 210 ? 'Rules need at least 210 days of prices.' : 'That is normal: most days nothing happens.') + '</div>') + '</div>' +
      '<div class="card" id="r-thesis"></div></div>' +
      '<p class="small muted">More on ' + E(sym) + ': <button class="link" data-goto="news" data-sym="' + E(sym) + '">News &amp; filings</button> · <button class="link" data-goto="insiders" data-sym="' + E(sym) + '">Insiders &amp; deals</button></p>';
    renderThesis(sym, th);
    $('r-sym').onchange = e => { setSymbol(e.target.value); render(); };
    v.querySelectorAll('[data-range]').forEach(x => x.onclick = () => { range = x.dataset.range; render(); });
    v.querySelectorAll('[data-ov]').forEach(x => x.onchange = () => { s.ui.overlays[x.dataset.ov] = x.checked; save(); render(); });
    const ir = v.querySelector('[data-intra-retry]'); if (ir) ir.onclick = () => { delete intraCache[sym + ':' + range]; render(); };
    const rr = v.querySelector('[data-res-retry]'); if (rr) rr.onclick = () => { delete fundState[sym]; delete L.results[sym]; render(); };
    $('r-watch').onclick = () => act(() => { const i = s.watchlist.indexOf(sym); if (i >= 0) s.watchlist.splice(i, 1); else s.watchlist.push(sym); }, s.watchlist.includes(sym) ? 'Removed from your watchlist' : 'Added to watchlist');
    $('r-alert').onclick = () => alertDialog(sym);
  }
  /** 52-week low to high with a marker at the last close. */
  function rangeBar(rp) {
    if (!rp) return '';
    return '<div class="range52" id="r-range"><div class="row small"><span>52-week low ' + money(rp.low) + '</span><span class="spacer"></span><span>high ' + money(rp.high) + '</span></div>' +
      '<div class="range-track" role="img" aria-label="Last close ' + E(money(rp.price)) + ', ' + E(num(rp.pos * 100, 0)) + '% of the way from the 52-week low to the high"><span class="range-mark" style="left:' + (rp.pos * 100).toFixed(1) + '%"></span></div>' +
      '<p class="small muted" style="margin:.3rem 0 0">' + E(rp.text) + '</p></div>';
  }
  /** Every stock with results, as rows for the peer table: 1-year return plus the latest-quarter numbers. */
  function peerRows() {
    return symbols().map(facts).filter(x => x.ff).map(x => { const b = barsOf(x.symbol) || []; return { symbol: x.symbol, name: nameOf(x.symbol), sector: x.sector, ret1y: b.length > 252 ? b[b.length - 1].c / b[b.length - 253].c - 1 : null,
      pe: x.ff.pe, roePct: x.ff.roePct, opMarginPct: x.ff.opMarginPct, revenueGrowthYoY: x.ff.revenueGrowthYoY, debtToEquity: x.ff.debtToEquity }; });
  }
  /** Performance against the index over 1M / 3M / 1Y, and a strengths / things-to-check list from stated rules. */
  function snapshotCard(sym, f, b) {
    const idxName = LIVE ? 'the Nifty 50' : 'the Nifty 50 (sample)';
    const rp = C.rangePosition(b), perf = sym === C.INDEX.symbol ? null : C.relativePerformance(b, barsOf(C.INDEX.symbol), sym, idxName);
    let ck = null;
    if (f.ff) {
      const pc = C.peerCompare(sym, peerRows()), peF = pc && pc.fields.find(x => x.key === 'pe');
      ck = C.checklist({ sector: f.sector, roePct: f.ff.roePct, debtToEquity: f.ff.debtToEquity, revenueGrowthYoY: f.ff.revenueGrowthYoY, profitGrowthYoY: f.ff.profitGrowthYoY,
        opMargins: f.fund.quarters.map(q => q.opMarginPct), pe: f.ff.pe, peMedian: peF && peF.median, peGroup: pc && (pc.group === 'sector' ? 'the ' + pc.groupSize + ' ' + f.sector + ' stocks here' : 'all ' + pc.groupSize + ' stocks here'), fromHigh: rp && rp.fromHigh });
    }
    const item = (x, cls, mark) => '<li class="' + cls + '"><span aria-hidden="true">' + mark + '</span> ' + E(x.text) + ' <small class="muted">(rule: ' + E(x.rule) + ')</small></li>';
    return '<div class="grid two-col" id="r-snapshot">' +
      (perf ? '<div class="card"><div class="row"><h3 style="margin:0">Against the index</h3><span class="spacer"></span>' + cardSample([sym]) + '</div><p class="insight" id="r-perf">' + E(perf.text) + '</p>' +
        '<table class="tbl"><thead><tr><th>Period</th><th class="num">' + E(sym) + '</th><th class="num">Nifty 50</th><th class="num">Difference</th></tr></thead><tbody>' +
        perf.rows.map(r => '<tr><td>' + E(r.label) + '</td><td class="num">' + (r.stock == null ? '-' : sigPct(r.stock)) + '</td><td class="num">' + (r.index == null ? '-' : sigPct(r.index)) + '</td><td class="num">' + (r.gap == null ? '-' : '<span class="' + updown(C.signOf(r.gap * 100, 1)) + '">' + (C.signOf(r.gap * 100, 1) > 0 ? '+' : '') + num(r.gap * 100, 1) + ' pts</span>') + '</td></tr>').join('') + '</tbody></table>' +
        '<p class="small muted" style="margin:.4rem 0 0">Price change only; dividends are not included. Past moves say nothing certain about future ones.</p></div>' : '') +
      (ck ? '<div class="card" id="r-check"><div class="row"><h3 style="margin:0">Strengths and things to check</h3><span class="spacer"></span>' + (LIVE ? '<span class="tag-live">NSE results</span>' : '<span class="tag-sample">SAMPLE</span>') + '</div><p class="small muted" style="margin:.2rem 0 .4rem">' + E(ck.text) + ' Each line comes from a fixed rule on the latest data. A place to start reading, not a score or a verdict.</p>' +
        (ck.strengths.length ? '<ul class="checklist">' + ck.strengths.map(x => item(x, 'good', '✓')).join('') + '</ul>' : '') +
        (ck.checks.length ? '<ul class="checklist">' + ck.checks.map(x => item(x, 'check', '!')).join('') + '</ul>' : '') +
        (!ck.strengths.length && !ck.checks.length ? '<p class="small">No rule fired: every number sits between the usual "strong" and "weak" lines.</p>' : '') +
        ck.notes.map(n => '<p class="small muted" style="margin:.3rem 0 0">' + E(n) + '</p>').join('') + '</div>' : '') + '</div>';
  }
  /** How bumpy the price has been: typical weekly move next to the index and the median stock here, beta, worst fall, worst day. */
  function riskCard(sym, b) {
    const isIdx = sym === C.INDEX.symbol, idx = isIdx ? null : barsOf(C.INDEX.symbol);
    const others = symbols().filter(x => x !== C.INDEX.symbol).map(x => C.avgWeeklyMove(barsOf(x) || []));
    const r = C.riskProfile(b, idx, isIdx ? 'the Nifty 50' : sym, LIVE ? 'the Nifty 50' : 'the Nifty 50 (sample)', others); if (!r) return '';
    const fact = (label, value, sub, cls) => '<div class="fact"><span>' + label + '</span><b class="' + (cls || '') + '">' + value + '</b><small>' + (sub || '') + '</small></div>';
    const lv = ['low', 'medium', 'high'].indexOf(r.level || '');
    return '<div class="card" id="r-risk"><div class="row"><h3 style="margin:0">How bumpy the price has been</h3><span class="spacer"></span>' + cardSample([sym]) + '</div><p class="insight">' + E(r.text) + '</p>' +
      (lv >= 0 ? '<div style="max-width:420px"><div class="small">Typical weekly move against the 15 stocks here: <b>' + E(r.level) + '</b></div><div class="gauge" role="img" aria-label="Bumpiness ' + E(r.level) + ' compared with the 15 stocks here">' +
        [0, 1, 2].map(i => '<span class="' + (i <= lv ? 'on' : '') + '"></span>').join('') + '</div><div class="gauge-l" aria-hidden="true"><span>Calmer</span><span>Middle</span><span>Bumpier</span></div></div>' : '') +
      '<div class="facts">' + fact('Typical weekly move', pct(r.weekly, 1, false), isIdx ? '' : E(sym)) +
      (isIdx ? '' : fact('Nifty 50 weekly move', pct(r.indexWeekly, 1, false), LIVE ? 'index' : 'sample index') + fact('Beta vs Nifty 50' + tip('beta'), num(r.beta, 2), '1 = moves like the index')) +
      fact('Yearly volatility' + tip('volatility'), pct(r.volatility, 0, false), 'from daily closes') +
      fact('Worst fall from a peak', pct(r.maxDrawdown, 1), r.drawdownFrom ? E(niceDate(r.drawdownFrom)) + ' to ' + E(niceDate(r.drawdownTo)) : '', 'down') +
      fact('Worst single day', pct(r.worstDay, 1), E(niceDate(r.worstDayDate)), r.worstDay < 0 ? 'down' : '') + '</div>' +
      '<p class="small muted" style="margin:.4rem 0 0">From daily closes over ' + (r.days >= 250 ? 'the last year' : 'the last ' + r.days + ' trading days') + '. It describes how the price moved, not how it will move: a bumpier price swings further both ways.</p></div>';
  }
  /** The stock next to the others in its sector, with the sector median and the median of every stock here. */
  function peerCard(sym) {
    if (!facts(sym).ff) return '';
    const pc = C.peerCompare(sym, peerRows()); if (!pc) return '';
    const cell = (f, v) => '<td class="num">' + (v == null || !isFinite(v) ? '-' : E(f.fmt(v))) + '</td>';
    const medRow = (label, m) => m ? '<tr class="median"><td><i>' + E(label) + '</i></td>' + pc.FIELDS.map(f => cell(f, m[f.key])).join('') + '<td></td></tr>' : '';
    const head = '<thead><tr><th>Stock</th>' + pc.FIELDS.map(f => '<th class="num">' + E(f.label) + (f.key === 'pe' ? tip('pe') : f.key === 'roePct' ? tip('roe') : '') + '</th>').join('') + '<th></th></tr></thead>';
    const row = r => '<tr class="' + (r.symbol === sym ? 'self' : 'click') + '"' + (r.symbol === sym ? '' : ' data-sym="' + E(r.symbol) + '"') + '>' + symCell(r.symbol) + pc.FIELDS.map(f => cell(f, r[f.key])).join('') +
      '<td>' + (r.symbol === sym ? '<span class="pill">this stock</span>' : s.watchlist.includes(r.symbol) ? '<span class="pill">watching</span>' : '<button data-watch-peer="' + E(r.symbol) + '">Watch</button>') + '</td></tr>';
    const others = pc.group === 'all' ? peerRows().filter(r => r.symbol !== sym).sort((a, b) => a.sector.localeCompare(b.sector) || a.symbol.localeCompare(b.symbol)) : [];
    return '<div class="card" id="r-peers"><div class="row"><h3 style="margin:0">Compared with peers</h3><span class="spacer"></span>' + srcTag() + '</div>' +
      '<p class="insight">' + E(pc.text) + '</p><div class="table-wrap"><table class="tbl sticky1">' + head + '<tbody>' +
      pc.peers.map(row).join('') + medRow('Median, ' + pc.sector + ' here', pc.sectorMedian) + medRow('Median, all stocks here', pc.allMedian) + '</tbody></table></div>' +
      (others.length ? '<details class="more"><summary>See the other ' + others.length + ' stocks</summary><div class="table-wrap"><table class="tbl sticky1">' + head + '<tbody>' + others.map(row).join('') + '</tbody></table></div></details>' : '') +
      '<p class="small muted" style="margin:.4rem 0 0">1-year return is the price change over the last 252 trading days. ' + (LIVE ? 'Results are NSE filings, loaded only for stocks you open in Research (others show -). Only the stocks here are compared.' : 'Results are the latest SAMPLE quarter. Only the 15 sample stocks are compared.') + '</p></div>';
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-watch-peer]'); if (b) { const x = b.dataset.watchPeer; act(() => { if (!s.watchlist.includes(x)) { s.watchlist.push(x); log('watch.add', x); } }, x + ' added to your watchlist'); } });
  /** Trend, momentum, valuation against sector peers here, quality: what each number says and why it matters. */
  function plainReadCard(sym, f, closes) {
    const peers = symbols().map(facts).filter(x => x.ff).map(x => ({ symbol: x.symbol, sector: x.sector, pe: x.ff.pe }));
    const lines = C.plainRead({ symbol: sym, sector: f.sector, price: f.price, sma50: f.sma50, sma200: f.sma200, rsi14: f.rsi14, pe: f.ff && f.ff.pe, roePct: f.ff && f.ff.roePct, debtToEquity: f.ff && f.ff.debtToEquity, cross: C.recentCross(closes, 60) }, peers);
    return '<div class="card" id="r-read"><div class="row"><h3 style="margin:0">Plain-English read</h3><span class="spacer"></span>' + cardSample([sym]) + '</div>' +
      '<p class="small muted" style="margin:.2rem 0 .5rem">What the numbers say today, close of ' + E(niceDate(f.date)) + '. A description, not a recommendation to buy or sell.</p><div class="reads">' +
      lines.map(l => '<div class="read"><span class="read-k">' + E(l.title) + '</span><div><b class="' + l.tone + '">' + E(l.headline) + '</b><p>' + E(l.text) + '</p><p class="why"><span>Why it matters:</span> ' + E(l.why) + '</p></div></div>').join('') + '</div></div>';
  }
  function renderThesis(sym, th) {
    const box = $('r-thesis');
    if (!th) { box.innerHTML = '<h3>Your thesis</h3><div class="empty">Why do you own or want this stock? Write it down with a review date, and MarketLens will tell you when the numbers start to disagree.<br><br><button class="primary" id="th-new">Write a thesis</button></div>'; $('th-new').onclick = () => thesisDialog(sym); return; }
    const r = C.checkThesis(th, facts(sym).ff, { aboveSma200: facts(sym).aboveSma200 });
    const cls = r.challenged ? 'bad' : r.overdue ? 'warn' : 'good';
    box.innerHTML = '<div class="row"><h3 style="margin:0">Thesis: ' + E(th.title) + '</h3><span class="spacer"></span><span class="status-pill ' + cls + '">' + E(r.status) + '</span></div>' +
      '<p class="small muted">Review by ' + E(niceDate(th.reviewDate)) + (r.overdue ? ' (overdue)' : '') + '</p>' +
      '<p><b>Why it could work:</b> ' + E(th.bull) + '</p><p><b>Why it could fail:</b> ' + E(th.bear) + '</p>' + (th.catalysts ? '<p><b>What to watch:</b> ' + E(th.catalysts) + '</p>' : '') +
      '<h4 style="margin:.6rem 0 .2rem">Assumptions, checked against the latest data</h4>' + r.results.map(x => '<div class="assume"><span class="st st-' + x.status.replace(' ', '-') + '">' + E(x.status) + '</span><div>' + E(x.text) + '<br><small class="muted">' + E(x.detail) + '</small></div></div>').join('') +
      '<h4 style="margin:.6rem 0 .2rem">Evidence</h4>' + (th.evidence.length ? '<ul style="margin:0;padding-left:1.1rem">' + th.evidence.map(e => '<li><span class="' + (e.stance === 'supports' ? 'up' : 'down') + '">' + E(e.stance) + '</span> · ' + E(niceDate(e.date)) + ': ' + E(e.text) + '</li>').join('') + '</ul>' : '<p class="muted small">No evidence logged yet.</p>') +
      '<div class="row" style="margin-top:.6rem"><button id="th-ev">Add evidence</button><button id="th-rev">Mark reviewed</button><button id="th-edit" class="ghost">Edit</button><button id="th-del" class="ghost danger">Delete</button></div>';
    $('th-ev').onclick = async () => { const x = await ask('Add evidence', [{ id: 'stance', label: 'Does it support or weaken the thesis?', type: 'select', value: 'supports', options: [['supports', 'Supports'], ['weakens', 'Weakens']] }, { id: 'text', label: 'What did you see? (and where)', type: 'textarea' }, { id: 'date', label: 'Date', type: 'date', value: C.today() }], { ok: 'Add' }); if (x && x.text) act(() => { th.evidence.push({ date: x.date || C.today(), stance: x.stance, text: x.text }); log('thesis.evidence', sym + ' ' + x.stance); }, 'Evidence added'); };
    $('th-rev').onclick = async () => { const x = await ask('Mark reviewed', [{ id: 'next', label: 'Next review date', type: 'date', value: C.addDays(C.today(), 90) }, { id: 'note', label: 'What did you conclude?', type: 'textarea' }], { ok: 'Save' }); if (x) act(() => { th.reviewDate = x.next; if (x.note) th.evidence.push({ date: C.today(), stance: 'supports', text: 'Review: ' + x.note }); log('thesis.review', sym); }, 'Review saved'); };
    $('th-edit').onclick = () => thesisDialog(sym, th);
    $('th-del').onclick = async () => { if (await FP.confirm('Delete the thesis for ' + sym + '?', { ok: 'Delete', danger: true })) act(() => { s.theses = s.theses.filter(t => t !== th); }, 'Thesis deleted'); };
  }
  async function thesisDialog(sym, th) {
    const a = (th && th.assumptions.filter(x => x.metric)) || [];
    const metricOpts = [['', 'Not measured']].concat(Object.entries(C.THESIS_METRICS).map(([k, m]) => [k, m.label + ' (' + m.unit + ')']));
    const fields = [{ id: 'title', label: 'One-line idea', value: th ? th.title : '', placeholder: 'e.g. Margins recover as costs fall' },
      { id: 'bull', label: 'Why it could work', type: 'textarea', value: th ? th.bull : '' }, { id: 'bear', label: 'Why it could fail', type: 'textarea', value: th ? th.bear : '' },
      { id: 'catalysts', label: 'What to watch (optional)', value: th ? th.catalysts : '' }, { id: 'review', label: 'Review by', type: 'date', value: th ? th.reviewDate : C.addDays(C.today(), 90) },
      { type: 'html', html: '<p class="small muted" style="margin:.8rem 0 0">Measurable assumptions are checked against new data automatically.</p>' }];
    for (let i = 0; i < 2; i++) fields.push({ id: 'm' + i, label: 'Measurable assumption ' + (i + 1), type: 'select', value: a[i] ? a[i].metric : '', options: metricOpts }, { id: 'o' + i, label: 'should be', type: 'select', value: a[i] ? a[i].op : '>=', options: [['>=', 'at least'], ['<=', 'at most']] }, { id: 'v' + i, label: 'Value', type: 'number', step: 'any', value: a[i] ? a[i].value : '' });
    fields.push({ id: 'free', label: 'Other assumptions you will judge yourself (one per line)', type: 'textarea', value: th ? th.assumptions.filter(x => !x.metric).map(x => x.text).join('\n') : '' });
    const r = await ask(th ? 'Edit thesis: ' + sym : 'New thesis: ' + sym, fields, { ok: 'Save thesis' });
    if (!r) return;
    act(() => {
      if (!r.title || !r.bull || !r.bear) throw new Error('Fill in the idea, why it could work and why it could fail');
      const assumptions = [];
      for (let i = 0; i < 2; i++) if (r['m' + i]) { if (r['v' + i] === '') throw new Error('Give a value for assumption ' + (i + 1)); const m = C.THESIS_METRICS[r['m' + i]]; assumptions.push({ text: m.label + ' ' + (r['o' + i] === '>=' ? 'at least ' : 'at most ') + r['v' + i] + m.unit, metric: r['m' + i], op: r['o' + i], value: +r['v' + i] }); }
      r.free.split('\n').map(x => x.trim()).filter(Boolean).forEach(text => assumptions.push({ text }));
      const data = { symbol: sym, title: r.title, bull: r.bull, bear: r.bear, catalysts: r.catalysts, reviewDate: r.review || C.addDays(C.today(), 90), assumptions };
      if (th) Object.assign(th, data); else s.theses.push(Object.assign({ id: nextId('TH'), evidence: [], created: C.now() }, data));
      log('thesis.save', sym);
    }, 'Thesis saved');
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-plan]'); if (b) { planPrefill = { symbol: b.dataset.plan, stop: b.dataset.stop ? +b.dataset.stop : null }; go('plan'); } });

  /* ---------- Portfolio ---------- */
  function renderPortfolio() {
    const v = $('v-portfolio'), pf = portfolio();
    if (pf.error) {
      v.innerHTML = '<h2 class="view-title">Portfolio</h2><div class="bad-box"><b>Your transactions do not add up:</b> ' + E(pf.error) + '. Delete or fix the transaction below.</div>' + txTable();
      wireTx(v); return;
    }
    const days = (barsOf(C.INDEX.symbol) || []).map(b => b.d);
    const firstTx = s.transactions.length ? s.transactions.map(t => t.date).sort()[0] : null;
    const span = firstTx ? days.filter(d => d >= firstTx) : [];
    let chartHtml = '<div class="empty">Add a transaction to see your account over time.</div>', vs = null, dd = null;
    if (span.length > 5) {
      const acct = C.accountSeries(s.transactions, s.startCash, barsOf, span);
      const idx = barsOf(C.INDEX.symbol).filter(b => b.d >= firstTx); const base = idx[0].c;
      const tracked = s.startCash > 0;
      const bench = tracked ? idx.map(b => ({ d: b.d, v: s.startCash * b.c / base })) : [];
      const ddS = C.drawdownSeries(acct.map(a => a.v));
      vs = tracked ? { mine: acct[acct.length - 1].v / s.startCash - 1, bench: bench[bench.length - 1].v / s.startCash - 1 } : null;
      dd = C.maxDrawdown(acct.map(a => a.v));
      const ddMax = Math.max(...ddS.map(x => Math.abs(x * 100)), 0);
      chartHtml = lineChart([{ name: 'Your account', color: 'var(--s1)', points: acct }].concat(tracked ? [{ name: LIVE ? 'Same money in Nifty 50' : 'Same money in Nifty 50 (sample)', color: 'var(--s2)', points: bench }] : []), { h: 240, w: 460, fmt: v => '₹' + num(v / 1e5, 1) + 'L', tipFmt: v => money(v, 0), label: tracked ? 'Account value against the index' : 'Holdings value (set your opening cash in Settings to compare with the index)' }) +
        '<h4 style="margin:.8rem 0 .2rem">Drawdown' + tip('drawdown') + '</h4>' + lineChart([{ name: 'Drawdown', color: 'var(--s4)', points: acct.map((a, i) => ({ d: a.d, v: ddS[i] * 100 })) }], { h: 140, w: 460, zero: true, area: true, fmt: v => num(v, ddMax < 2 ? 2 : ddMax < 10 ? 1 : 0) + '%', label: 'Drawdown in percent' });
    }
    const vsLine = vs ? C.vsIndex(vs.mine, vs.bench, span[0], LIVE ? 'the Nifty 50' : 'the Nifty 50 (sample)') : null;
    // XIRR on the shares: every buy is money in, every sale money out, today's value of what you hold is the last flow
    const flows = s.transactions.map(t => ({ date: t.date, amount: t.side === 'buy' ? -(t.qty * t.price + (t.fees || 0)) : t.qty * t.price - (t.fees || 0) })).concat(pf.invested > 0 ? [{ date: lastDay(), amount: pf.invested }] : []);
    const xr = I.xirr(flows);
    const dayPl = pf.holdings.reduce((a, h) => { const q = quoteOf(h.symbol); return a + (q.price != null && q.prevClose != null ? h.qty * (q.price - q.prevClose) : 0); }, 0);
    const otherWarn = pf.warnings.filter(w => !/CONCENTRATION/.test(w.code));
    v.innerHTML = '<h2 class="view-title">Portfolio</h2><p class="view-sub">Valued at the ' + (LIVE ? 'latest delayed price (Yahoo, about 15 minutes behind)' : 'last close') + '. ' + (s.startCash > 0 ? 'All money is assumed to come from your opening cash of ' + money(s.startCash, 0) + ' (change it in Settings).' : 'Account value is your holdings only: no cash is assumed. Set your opening cash in Settings to track cash too.') + '</p>' +
      '<div class="kpi-row k4">' + kpi(money(pf.total, 0), 'Account value', pf.cashTracked ? 'shares + cash' : 'shares only (no cash set)') + kpi(money(pf.invested, 0), 'In shares', pct(pf.total ? pf.invested / pf.total : 0, 0, false) + ' of the account') + kpi(money(pf.cash, 0), 'Cash', pct(pf.total ? pf.cash / pf.total : 0, 0, false) + ' of the account') +
      kpi(sigMoney(pf.unrealized, 0), 'Unrealised', 'shares you still hold') + '</div><div class="kpi-row k4">' + kpi(sigMoney(dayPl, 0), 'Today', 'change since the previous close') + kpi(sigMoney(pf.realized, 0), 'Realised', 'from sales, after fees') +
      kpi(xr == null ? '-' : sigPct(xr, 1), 'XIRR (yearly)', 'your dated buys and sales ' + tip('xirr')) + kpi(dd ? '<span class="down">' + pct(dd.maxDd, 1) + '</span>' : '-', 'Worst drop', (vs ? 'since first buy ' + pct(vs.mine) + ' vs index ' + pct(vs.bench) + ' · ' : '') + 'max drawdown ' + tip('max drawdown')) + '</div>' +
      (s.profile && s.profile.sample ? '<div class="note demo-note"><b>Demo portfolio:</b> made-up trades' + (LIVE ? ' at real NSE closes' : '') + '. <button class="link" data-cmd-empty>Start my own (empty)</button> or import your broker’s CSV from Data ▾.</div>' : '') +
      (otherWarn.length ? '<div class="card"><h3>Worth a look</h3>' + otherWarn.map(w => '<p class="warn" style="margin:.2rem 0">' + E(w.text) + '</p>').join('') + '</div>' : '') +
      '<div class="card"><div class="row"><h3 style="margin:0">Holdings</h3><span class="spacer"></span><button class="primary" id="tx-add">Add a transaction</button></div><div class="table-wrap"><table class="tbl stack" id="p-holdings" style="margin-top:.5rem"><thead><tr><th>Stock</th><th class="num">Qty</th><th class="num hide-t">Avg cost ₹</th><th class="num">Close ₹</th><th class="num">Value ₹</th><th class="num">Gain/loss</th><th class="num hide-t">Weight</th></tr></thead><tbody>' +
      (pf.holdings.map(h => '<tr class="click" data-sym="' + E(h.symbol) + '">' + symCell(h.symbol) + '<td class="num" data-label="Shares">' + h.qty + '</td><td class="num hide-t" data-label="Average cost">' + money(h.avgCost) + '</td><td class="num" data-label="Last close">' + money(h.price) + '</td><td class="num" data-label="Value">' + money(h.value, 0) + '</td><td class="num wide" data-label="Gain or loss"><span>' + sigMoney(h.unrealized, 0) + ' <small>' + sigPct(h.unrealizedPct) + '</small></span></td><td class="num hide-t" data-label="Share of account">' + pct(h.weight, 1, false) + '</td></tr>').join('') || '<tr><td colspan="7"><div class="empty">No holdings. Add a transaction or import a CSV from the Data menu.</div></td></tr>') +
      '</tbody></table></div><p class="small muted">Gain/loss uses the average cost method, including fees. Prices: ' + (pf.holdings.some(h => isSample(h.symbol)) ? '<span class="tag-sample">SAMPLE</span> generated, not real' : LIVE ? '<span class="tag-live">LIVE</span> Yahoo Finance, delayed ~15 min' : 'your CSV') + ', ' + (LIVE ? 'latest session ' : 'close of ') + E(niceDate(lastDay())) + '.</p></div>' +
      movedCard(pf) +
      '<div class="grid two-col"><div class="card"><h3>Account vs the index</h3>' + (vsLine ? '<p class="insight" id="p-vs">' + E(vsLine.text) + '</p>' : '') + chartHtml + '</div>' +
      '<div class="card"><h3>Where your money is</h3><p class="small muted">Share of account value by sector. Amber bars are over your ' + s.settings.limits.sectorPct + '% limit.</p><div class="bars">' +
      pf.sectors.map(x => '<div class="barrow"><span>' + E(x.sector) + '</span><span class="track"><span class="fill' + (x.weight > s.settings.limits.sectorPct / 100 ? ' over' : '') + '" style="width:' + (x.weight * 100).toFixed(1) + '%"></span></span><span class="num">' + pct(x.weight, 0, false) + '</span></div>').join('') +
      '<div class="barrow"><span>Cash</span><span class="track"><span class="fill" style="width:' + Math.max(0, pf.cash / pf.total * 100).toFixed(1) + '%;background:var(--muted)"></span></span><span class="num">' + pct(pf.cash / pf.total, 0, false) + '</span></div></div></div></div>' +
      txTable();
    $('tx-add').onclick = () => txDialog();
    wireTx(v);
  }
  /** Biggest rupee gains and losses per stock (unrealised plus anything already sold), and concentration against your limits. */
  function movedCard(pf) {
    let pos = []; try { pos = C.positionsFrom(s.transactions).positions; } catch (e) { return ''; }
    const byH = Object.fromEntries(pf.holdings.map(h => [h.symbol, h]));
    const items = pos.map(p => ({ symbol: p.symbol, gain: (p.realized || 0) + (byH[p.symbol] && byH[p.symbol].unrealized != null ? byH[p.symbol].unrealized : 0), sold: p.qty === 0 }));
    const mv = C.movers(items, 3);
    if (!mv.up.length && !mv.down.length) return '';
    const lim = s.settings.limits, conc = pf.warnings.filter(w => /CONCENTRATION/.test(w.code));
    const topH = pf.holdings.filter(h => h.weight != null).sort((a, b) => b.weight - a.weight)[0], topS = pf.sectors[0];
    const row = x => '<tr class="click" data-sym="' + E(x.symbol) + '"><td><b>' + E(x.symbol) + '</b>' + (x.sold ? ' <small class="muted">sold</small>' : '') + '</td><td class="num">' + sigMoney(x.gain, 0) + '</td></tr>';
    const list = (title, xs, empty) => '<div><h4 style="margin:.2rem 0">' + title + '</h4>' + (xs.length ? '<table class="tbl"><tbody>' + xs.map(row).join('') + '</tbody></table>' : '<p class="small muted">' + empty + '</p>') + '</div>';
    return '<div class="card" id="p-moved"><h3>What moved your account</h3><p class="small muted" style="margin-top:-.3rem">Gain or loss in rupees per stock since you bought it, after fees, including shares already sold. Together: ' + sigMoney(mv.total, 0) + '.</p>' +
      '<div class="grid two-col tight">' + list('Helped most', mv.up, 'No stock is up yet.') + list('Held back most', mv.down, 'No stock is down.') + '</div>' +
      (conc.length ? conc.map(w => '<p class="warn small" style="margin:.5rem 0 0">Concentration: ' + E(w.text) + '. If it falls, a big share of your account falls with it.</p>').join('')
        : '<p class="small muted" style="margin:.5rem 0 0">Concentration: nothing is over your limits (' + lim.stockPct + '% in one stock, ' + lim.sectorPct + '% in one sector). Largest: ' + (topH ? E(topH.symbol) + ' ' + pct(topH.weight, 0, false) : '-') + (topS ? ', ' + E(topS.sector) + ' ' + pct(topS.weight, 0, false) : '') + '.</p>') + '</div>';
  }
  function txTable() {
    const rows = s.transactions.map((t, i) => [t, i]).sort((a, b) => a[0].date < b[0].date ? 1 : -1);
    return '<div class="card"><details class="more" ' + (s.transactions.length < 12 ? 'open' : '') + '><summary>Transactions (' + s.transactions.length + ')</summary><div class="table-wrap"><table class="tbl sticky1"><thead><tr><th>Date</th><th>Stock</th><th>Side</th><th class="num">Qty</th><th class="num">Price ₹</th><th class="num">Fees ₹</th><th></th></tr></thead><tbody>' +
      rows.map(([t, i]) => '<tr><td class="nowrap">' + E(niceDate(t.date)) + '</td><td>' + E(t.symbol) + '</td><td class="' + (t.side === 'buy' ? '' : 'warn') + '">' + E(t.side) + '</td><td class="num">' + t.qty + '</td><td class="num">' + money(t.price) + '</td><td class="num">' + money(t.fees) + '</td><td><button class="ghost" data-tx-del="' + i + '" aria-label="Delete transaction">✕</button></td></tr>').join('') +
      '</tbody></table></div><p class="small muted">Import from your broker\'s statement: Data ▾ → Import transactions. Columns: date, symbol, side, qty, price, fees.</p></details></div>';
  }
  function wireTx(v) {
    v.querySelectorAll('[data-tx-del]').forEach(b => b.onclick = () => { const i = +b.dataset.txDel, t = s.transactions[i]; act(() => { s.transactions.splice(i, 1); log('tx.delete', t.symbol + ' ' + t.side + ' ' + t.qty); }); FP.toast('Transaction deleted', { action: 'Undo', onAction: () => act(() => s.transactions.splice(i, 0, t)) }); });
  }
  async function txDialog() {
    const r = await ask('Add a transaction', [
      { id: 'date', label: 'Date', type: 'date', value: lastDay() }, { id: 'symbol', label: 'Stock', type: 'select', value: s.watchlist[0], options: symbols().map(x => [x, x + ' · ' + nameOf(x)]) },
      { id: 'side', label: 'Bought or sold', type: 'select', value: 'buy', options: [['buy', 'Bought'], ['sell', 'Sold']] }, { id: 'qty', label: 'Number of shares', type: 'number', step: '1' },
      { id: 'price', label: 'Price per share (₹)', type: 'number', step: 'any' }, { id: 'fees', label: 'Fees and taxes (₹, leave blank to estimate)', type: 'number', step: 'any' }], { ok: 'Add transaction' });
    if (!r) return;
    act(() => {
      const t = { date: r.date, symbol: r.symbol, side: r.side, qty: +r.qty, price: +r.price, fees: r.fees === '' ? C.round(C.tradeCosts(r.side, +r.qty * +r.price, s.settings.costs).total) : +r.fees };
      if (!C.parseDay(t.date)) throw new Error('Pick a date');
      if (!(t.qty > 0) || !Number.isInteger(t.qty)) throw new Error('Shares must be a whole number above 0');
      if (!(t.price > 0)) throw new Error('Price must be above 0');
      C.positionsFrom(s.transactions.concat(t)); // refuses selling more than you hold
      s.transactions.push(t); log('tx.add', t.symbol + ' ' + t.side + ' ' + t.qty + ' @ ' + t.price);
    }, 'Transaction added');
  }

  /* ---------- Screener ---------- */
  function renderScreener() {
    const v = $('v-screener'), rows = symbols().map(facts);
    const res = C.screen(rows, scr.filters, scr.sortBy), passed = res.filter(r => r.passed), sum = C.screenSummary(res, scr.filters);
    const newPass = passed.map(r => r.symbol).filter(x => !s.watchlist.includes(x));
    const fieldOpts = sel => Object.entries(C.SCREEN_FIELDS).map(([k, d]) => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + E(d.label + (d.unit ? ' (' + d.unit + ')' : '')) + '</option>').join('');
    const cols = [...new Set(scr.filters.map(f => f.field).concat(['chg1m']))].slice(0, 4);
    v.innerHTML = '<h2 class="view-title">Screener</h2><p class="view-sub">Filter stocks by rules you can read. Every result shows the number it was judged on.</p>' +
      '<div class="card"><div class="row"><b>Start from:</b>' + C.PRESET_SCREENS.map(p => '<button data-preset="' + p.id + '" class="' + (scr.preset === p.id ? 'primary' : '') + '">' + E(p.name) + '</button>').join('') + s.screens.map(p => '<button data-saved="' + p.id + '">' + E(p.name) + '</button>').join('') + '</div>' +
      '<div id="filters" style="margin-top:.6rem">' + scr.filters.map((f, i) => '<div class="row" style="margin-bottom:.35rem"><select data-ff="' + i + '" aria-label="Filter ' + (i + 1) + ' measure" style="flex:2;min-width:180px">' + fieldOpts(f.field) + '</select><select data-fo="' + i + '" aria-label="Filter ' + (i + 1) + ' comparison" style="width:auto">' + ['>=', '<=', '>', '<'].map(o => '<option' + (o === f.op ? ' selected' : '') + '>' + o + '</option>').join('') + '</select><input data-fv="' + i + '" aria-label="Filter ' + (i + 1) + ' value" type="number" step="any" value="' + E(f.value) + '" style="width:7rem"><button class="ghost" data-fdel="' + i + '" aria-label="Remove filter">✕</button></div>').join('') + '</div>' +
      '<div class="row"><button id="f-add">Add a filter</button><label class="small" style="display:inline-flex;margin:0">Sort by <select id="f-sort" style="width:auto;margin-left:.4rem">' + fieldOpts(scr.sortBy) + '</select></label><span class="spacer"></span><button id="f-save" class="ghost">Save this screen</button></div>' +
      '<p class="small muted" style="margin:.5rem 0 0">Percent values are written as numbers: 15 means 15%. Fundamentals are <span class="tag-sample">SAMPLE</span> results for the latest quarter.</p></div>' +
      '<div class="card"><div class="row"><h3 style="margin:0">' + passed.length + ' of ' + res.length + ' stocks pass</h3><span class="spacer"></span>' + (newPass.length ? '<button id="s-watch-all">Watch the ' + newPass.length + ' passing stock' + (newPass.length > 1 ? 's' : '') + ' you do not follow yet</button>' : passed.length ? '<small class="muted">You already watch every stock that passes.</small>' : '') + '</div>' + (sum ? '<p class="insight" id="s-summary">' + E(sum.text) + '</p>' : '') + '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th>Result</th>' + cols.map(c => '<th class="num hide-m">' + E(C.SCREEN_FIELDS[c].label) + '</th>').join('') + '<th>Why</th><th></th></tr></thead><tbody>' +
      res.map(r => '<tr class="click" data-sym="' + E(r.symbol) + '">' + symCell(r.symbol) + '<td>' + (r.passed ? '<span class="up">passes</span>' : '<span class="muted">fails ' + r.checks.filter(c => !c.ok).length + '</span>') + '</td>' + cols.map(c => '<td class="num hide-m">' + (r[c] == null ? '-' : C.SCREEN_FIELDS[c].fmt(r[c])) + '</td>').join('') + '<td class="small">' + (r.passed ? '<span class="up">✓</span> ' + (r.checks.length === 1 ? 'The rule passes' : 'All ' + r.checks.length + ' rules pass') : r.checks.filter(c => !c.ok).map(c => '<div><span class="down">✕</span> ' + E(c.text) + '</div>').join('')) + '</td>' +
        '<td>' + (s.watchlist.includes(r.symbol) ? '<span class="pill">watching</span>' : '<button data-watch-peer="' + E(r.symbol) + '">Watch</button>') + '</td></tr>').join('') + '</tbody></table></div></div>';
    if (newPass.length) $('s-watch-all').onclick = () => act(() => { newPass.forEach(x => s.watchlist.push(x)); log('watch.add', newPass.join(', ')); }, newPass.length + ' added to your watchlist');
    v.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => { const p = C.PRESET_SCREENS.find(x => x.id === b.dataset.preset); scr = { filters: JSON.parse(JSON.stringify(p.filters)), sortBy: p.sortBy, preset: p.id }; render(); });
    v.querySelectorAll('[data-saved]').forEach(b => b.onclick = () => { const p = s.screens.find(x => x.id === b.dataset.saved); scr = { filters: JSON.parse(JSON.stringify(p.filters)), sortBy: p.sortBy, preset: null }; render(); });
    v.querySelectorAll('[data-ff]').forEach(x => x.onchange = () => { scr.filters[+x.dataset.ff].field = x.value; scr.preset = null; render(); });
    v.querySelectorAll('[data-fo]').forEach(x => x.onchange = () => { scr.filters[+x.dataset.fo].op = x.value; scr.preset = null; render(); });
    v.querySelectorAll('[data-fv]').forEach(x => x.onchange = () => { scr.filters[+x.dataset.fv].value = +x.value; scr.preset = null; render(); });
    v.querySelectorAll('[data-fdel]').forEach(x => x.onclick = () => { scr.filters.splice(+x.dataset.fdel, 1); scr.preset = null; render(); });
    $('f-add').onclick = () => { scr.filters.push({ field: 'chg1m', op: '>', value: 0 }); scr.preset = null; render(); };
    $('f-sort').onchange = e => { scr.sortBy = e.target.value; render(); };
    $('f-save').onclick = async () => { const r = await ask('Save screen', [{ id: 'name', label: 'Name' }], { ok: 'Save' }); if (r && r.name) act(() => s.screens.push({ id: nextId('SC'), name: r.name, filters: JSON.parse(JSON.stringify(scr.filters)), sortBy: scr.sortBy }), 'Screen saved'); };
  }

  /* ---------- Plan a trade ---------- */
  let planPrefill = null;
  function renderPlan() {
    const v = $('v-plan'), pre = planPrefill || {}; planPrefill = null;
    const sym = pre.symbol || (researchSym && symbols().includes(researchSym) ? researchSym : s.watchlist[0] || symbols()[0]), px = priceOf(sym) || 0;
    const stop = pre.stop || C.round(px * 0.95, 1), target = C.round(px + (px - stop) * 2, 1);
    v.innerHTML = '<h2 class="view-title">Plan a trade</h2><p class="view-sub">Decide where you are wrong before you buy. The planner works out how many shares keep your loss small if the stop is hit.</p>' +
      '<div class="grid two-col"><div class="card"><form id="pl-form" autocomplete="off"><div class="form-grid">' +
      '<div><label for="pl-sym">Stock</label><select id="pl-sym">' + symOptions(sym) + '</select></div>' +
      '<div><label for="pl-entry">Entry price ₹</label><input id="pl-entry" type="number" step="any" value="' + px + '"></div>' +
      '<div><label for="pl-stop">Stop loss ₹' + tip('stop loss') + '</label><input id="pl-stop" type="number" step="any" value="' + stop + '"></div>' +
      '<div><label for="pl-target">Target ₹ (optional)</label><input id="pl-target" type="number" step="any" value="' + target + '"></div>' +
      '<div><label for="pl-cap">Your capital ₹</label><input id="pl-cap" type="number" step="any" value="' + s.settings.capital + '"></div>' +
      '<div><label for="pl-risk">Risk per trade %' + tip('risk per trade') + '</label><input id="pl-risk" type="number" step="0.1" value="' + s.settings.riskPct + '"></div>' +
      '</div><details class="fold" style="margin-top:.8rem"><summary>More options <span class="muted">position cap, holding period, notes</span></summary><div class="form-grid">' +
      '<div><label for="pl-cap-pct">Max share of capital in one stock %</label><input id="pl-cap-pct" type="number" step="1" value="' + s.settings.risk.maxPositionPct + '"></div>' +
      '<div><label for="pl-hold">Planned holding (days)</label><input id="pl-hold" type="number" step="1" value="30"></div></div>' +
      '<label for="pl-why">Why this trade?</label><textarea id="pl-why" rows="2" placeholder="e.g. Breakout above the 20-day high on strong volume"></textarea></details>' +
      '<p class="small muted">Entry is pre-filled with the last close (' + E(dataLabel(sym)) + ').</p></form></div>' +
      '<div class="card"><h3>Result</h3><div id="pl-out"></div></div></div>' +
      '<div class="card"><h3>Saved plans</h3>' + (s.plans.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th class="num">Entry</th><th class="num">Stop</th><th class="num hide-m">Target</th><th class="num">Shares</th><th>Status</th><th></th></tr></thead><tbody>' +
        s.plans.slice().reverse().map(p => { let q = '-'; try { q = C.positionSize({ capital: p.capital, riskPct: p.riskPct, entry: p.entry, stop: p.stop, maxPositionPct: s.settings.risk.maxPositionPct }).qty; } catch (e) { /* shown as - */ } return '<tr><td><b>' + E(p.symbol) + '</b><br><small class="muted">' + E(p.why || '') + '</small></td><td class="num">' + money(p.entry) + '</td><td class="num">' + money(p.stop) + '</td><td class="num hide-m">' + money(p.target) + '</td><td class="num">' + q + '</td><td>' + E(p.status) + '</td><td class="nowrap">' + (p.status === 'planned' ? '<button data-pl-paper="' + p.id + '">Practise it</button> ' : '') + '<button class="ghost" data-pl-del="' + p.id + '" aria-label="Delete plan">✕</button></td></tr>'; }).join('') + '</tbody></table></div>'
        : '<div class="empty">No saved plans yet.</div>') + '</div>';
    const calc = () => {
      const g = id => $(id).value, out = $('pl-out');
      try {
        const r = C.positionSize({ capital: +g('pl-cap'), riskPct: +g('pl-risk'), entry: +g('pl-entry'), stop: +g('pl-stop'), target: g('pl-target') === '' ? null : +g('pl-target'), maxPositionPct: +g('pl-cap-pct') || 100, costs: s.settings.costs });
        out.innerHTML = '<div class="result"><span class="muted small">Buy up to</span><div class="big">' + r.qty + ' shares</div><span class="muted small">' + money(r.value, 0) + ' · ' + pct(r.positionPct, 1, false) + ' of your capital' + (r.cappedBy === 'position cap' ? ' (limited by your position cap)' : '') + '</span>' +
          '<dl><dt>If the stop is hit you lose</dt><dd class="down">' + money(r.lossAtStop, 0) + ' (' + pct(r.lossAtStopPct, 2, false) + ')</dd>' +
          '<dt>If it opens far below the stop (2× the distance)</dt><dd class="down">' + money(r.lossIfGap, 0) + '</dd>' +
          '<dt>Stop distance</dt><dd>' + pct(r.stopPct, 1, false) + ' below entry</dd>' +
          (r.rewardToRisk != null ? '<dt>Reward to risk' + tip('reward to risk') + '</dt><dd>' + num(r.rewardToRisk, 1) + ' : 1</dd><dt>If the target is hit you make</dt><dd class="up">' + money(r.gainAtTarget, 0) + '</dd>' : '') +
          '</dl><p class="small muted" style="margin:.6rem 0 0">Includes estimated charges both ways. A plan, not a prediction.</p></div>' +
          (r.qty === 0 ? '<p class="warn">Your risk budget is smaller than one share\'s risk: widen your capital, raise risk %, or move the stop closer.</p>' : '') +
          (r.rewardToRisk != null && r.rewardToRisk < 1.5 ? '<p class="warn small">Reward to risk below 1.5: you need to be right more often than not to come out ahead.</p>' : '') +
          '<div class="row" style="margin-top:.8rem"><button class="primary" id="pl-save"' + (r.qty ? '' : ' disabled') + '>Save plan</button><button id="pl-paper"' + (r.qty ? '' : ' disabled') + '>Save and practise it</button></div>';
        $('pl-save').onclick = () => savePlan(r, false); $('pl-paper').onclick = () => savePlan(r, true);
      } catch (e) { out.innerHTML = '<p class="err-text">' + E(e.message) + '</p>'; }
    };
    $('pl-form').oninput = calc;
    $('pl-sym').onchange = () => { const p = priceOf($('pl-sym').value) || 0; $('pl-entry').value = p; $('pl-stop').value = C.round(p * 0.95, 1); $('pl-target').value = C.round(p * 1.1, 1); calc(); };
    calc();
    v.querySelectorAll('[data-pl-del]').forEach(b => b.onclick = () => act(() => { s.plans = s.plans.filter(p => p.id !== b.dataset.plDel); }, 'Plan deleted'));
    v.querySelectorAll('[data-pl-paper]').forEach(b => b.onclick = () => practisePlan(s.plans.find(p => p.id === b.dataset.plPaper)));
  }
  function savePlan(r, practise) {
    const g = id => $(id).value;
    const p = { id: nextId('PL'), symbol: g('pl-sym'), entry: +g('pl-entry'), stop: +g('pl-stop'), target: g('pl-target') === '' ? null : +g('pl-target'), capital: +g('pl-cap'), riskPct: +g('pl-risk'), holdDays: +g('pl-hold'), why: g('pl-why'), created: C.now(), status: 'planned', qty: r.qty };
    act(() => { s.plans.push(p); log('plan.save', p.symbol); }, 'Plan saved');
    if (practise) practisePlan(p);
  }
  function practisePlan(p) {
    let qty; try { qty = C.positionSize({ capital: p.capital, riskPct: p.riskPct, entry: p.entry, stop: p.stop, maxPositionPct: s.settings.risk.maxPositionPct }).qty; } catch (e) { return FP.toast(e.message); }
    const r = placeOrder({ clientOrderId: 'plan-' + p.id, symbol: p.symbol, side: 'buy', qty, type: 'limit', limit: p.entry, planId: p.id, source: 'plan', note: p.why });
    if (r && r.order.status !== 'rejected') { p.status = 'sent to paper'; save(); }
    go('paper');
  }

  /* ---------- Strategy lab ---------- */
  const STEPS = ['Draft', 'Tested', 'Paper', 'Paused'];
  function curVersion(st) { return st.versions[st.versions.length - 1]; }
  function renderLab() {
    const v = $('v-lab');
    if (!labSel || !s.strategies.find(x => x.id === labSel)) labSel = (s.strategies[0] || {}).id || null;
    const st = s.strategies.find(x => x.id === labSel);
    if (st && (!labDraft || labDraft.id !== st.id)) { const cv = curVersion(st); labDraft = { id: st.id, rules: JSON.parse(JSON.stringify(cv.rules)), symbol: cv.rules.symbol || st.symbol, custom: !cv.rules.template }; }
    v.innerHTML = '<h2 class="view-title">Strategy lab</h2><p class="view-sub">Write simple rules, test them on past prices honestly (costs included, no peeking ahead), then practise them with pretend money.</p>' +
      '<div class="grid lab-grid" id="lab-grid"><div class="card"><div class="row"><h3 style="margin:0">Strategies</h3><span class="spacer"></span><button id="st-new" class="primary">New</button></div><div class="strat-list" style="margin-top:.6rem">' +
      (s.strategies.map(x => '<button class="strat' + (x.id === labSel ? ' active' : '') + '" data-st="' + x.id + '"><b>' + E(x.name) + '</b><br><small class="muted">' + E(curVersion(x).rules.symbol || x.symbol) + ' · v' + curVersion(x).v + ' · ' + E(x.status) + '</small></button>').join('') || '<div class="empty">No strategies yet. Press New.</div>') +
      '</div></div><div id="lab-main"></div></div>' +
      '<div class="card"><h3>Live trading: not available</h3><p>MarketLens never sends orders to a broker. Live trading would need: a broker\'s official order API, a compliance review of the rules for automated trading in India (SEBI and the exchanges), and your explicit authorisation for each strategy. Until all three exist, strategies stop at paper trading.</p></div>';
    v.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { labSel = b.dataset.st; labDraft = null; labRun = null; render(); });
    $('st-new').onclick = () => act(() => { const id = nextId('ST'); const rules = Object.assign(C.fromTemplate('ma_cross', {}), { symbol: s.watchlist[0] || symbols()[0] }); s.strategies.push({ id, name: 'New strategy', symbol: rules.symbol, status: 'Draft', created: C.now(), versions: [{ v: 1, rules, createdAt: C.now(), results: null }], history: [] }); labSel = id; labDraft = null; labRun = null; log('strategy.create', id); }, 'Strategy created. Pick a template and press Run backtest.');
    if (!st) return;
    renderLabMain(st);
  }
  function renderLabMain(st) {
    const box = $('lab-main'), cv = curVersion(st), d = labDraft, r = d.rules, t = TEMPLATE_OF(r);
    const changed = JSON.stringify(stripMeta(r)) !== JSON.stringify(stripMeta(cv.rules)) || d.symbol !== (cv.rules.symbol || st.symbol);
    const res = cv.results, run = labRun && labRun.version === cv.v && labRun.id === st.id ? labRun : null;
    const idx = STEPS.indexOf(st.status);
    box.innerHTML = '<div class="card"><div class="row"><input id="st-name" value="' + E(st.name) + '" style="max-width:260px;font-weight:600" aria-label="Strategy name"><span class="spacer"></span><span class="muted small">version ' + cv.v + (changed ? ' · unsaved changes' : '') + '</span></div>' +
      '<div class="steps" aria-label="Lifecycle">' + STEPS.map((x, i) => '<span class="' + (x === st.status ? 'now' : i < idx ? 'done' : '') + '">' + x + '</span>').join('<span style="border:0;padding:0">›</span>') + '</div>' +
      '<p class="small muted" style="margin:0 0 .6rem">' + E(LIFE_HELP[st.status]) + '</p>' +
      '<div class="form-grid"><div><label for="st-sym">Test it on</label><select id="st-sym">' + symOptions(d.symbol) + '</select></div>' +
      '<div><label for="st-tpl">Type of rule</label><select id="st-tpl">' + Object.entries(C.TEMPLATES).map(([k, x]) => '<option value="' + k + '"' + (!d.custom && r.template === k ? ' selected' : '') + '>' + E(x.name) + '</option>').join('') + '<option value="custom"' + (d.custom ? ' selected' : '') + '>My own rules</option></select></div>' +
      (!d.custom && t ? Object.keys(t.params).map(k => '<div><label for="st-p-' + k + '">' + E(PARAM_LABEL[k] || k) + '</label><input id="st-p-' + k + '" data-param="' + k + '" type="number" step="1" value="' + E(r.params[k]) + '"></div>').join('') : '') +
      '<div><label for="st-stop">Stop loss %' + tip('stop loss') + '</label><input id="st-stop" type="number" step="0.5" value="' + E(r.stopLossPct == null ? '' : r.stopLossPct) + '" placeholder="none"></div></div>' +
      (!d.custom && t ? '<p class="small muted">' + E(t.plain) + '</p>' : '') +
      '<details class="fold" style="margin-top:.6rem"' + (d.custom ? ' open' : '') + '><summary>Rules as text <span class="muted">read or edit them</span></summary>' +
      '<div class="form-grid"><div><label for="st-entry">Buy when ALL of these are true (one per line)</label><textarea id="st-entry" class="rules"' + (d.custom ? '' : ' readonly') + '>' + E((r.entry || []).join('\n')) + '</textarea></div>' +
      '<div><label for="st-exit">Sell when ANY of these is true</label><textarea id="st-exit" class="rules"' + (d.custom ? '' : ' readonly') + '>' + E((r.exit || []).join('\n')) + '</textarea></div></div>' +
      '<div class="form-grid"><div><label for="st-tp">Take profit % (optional)</label><input id="st-tp" type="number" step="0.5" value="' + E(r.takeProfitPct == null ? '' : r.takeProfitPct) + '" placeholder="none"></div><div><label for="st-pos">Money used per trade %</label><input id="st-pos" type="number" step="5" value="' + E(r.positionPct || 100) + '"></div></div>' +
      '<p class="rules-help">The rule language: <code>close</code>, <code>open</code>, <code>high</code>, <code>low</code>, <code>volume</code>, a number, or <code>sma(n)</code> <code>ema(n)</code> <code>rsi(n)</code> <code>highest(n)</code> <code>lowest(n)</code> <code>change(n)</code> <code>avgvolume(n)</code>, compared with <code>&gt;</code> <code>&lt;</code> <code>&gt;=</code> <code>&lt;=</code> <code>crosses above</code> <code>crosses below</code>. Example: <code>close crosses above sma(50)</code>. Rules are read, never run as code. Choose "My own rules" above to edit.</p></details>' +
      '<p class="err-text" id="st-err"></p><div class="row"><button class="primary" id="st-run">Run backtest</button>' + (changed ? '<button id="st-savev">Save as version ' + (cv.v + 1) + '</button><button class="ghost" id="st-undo">Discard changes</button>' : '') +
      '<span class="spacer"></span>' + lifeButtons(st, res) + '</div></div><div id="lab-results"></div>';
    wireLab(st, cv, changed);
    renderLabResults(st, cv, run, res);
  }
  const LIFE_HELP = { Draft: 'Draft: change the rules and run a backtest.', Tested: 'Tested: check it on data it was not tuned on, then start paper trading.', Paper: 'Paper: practise with pretend money. "Run today\'s check" places SIMULATED orders when the rules fire.', Paused: 'Paused: no practice orders. Resume or go back to Draft.' };
  const PARAM_LABEL = { fast: 'Short average (days)', slow: 'Long average (days)', entryDays: 'Buy above the high of (days)', exitDays: 'Sell below the low of (days)', buyBelow: 'Buy when RSI below', sellAbove: 'Sell when RSI above' };
  const TEMPLATE_OF = r => r.template ? C.TEMPLATES[r.template] : null;
  const stripMeta = r => ({ entry: r.entry, exit: r.exit, stopLossPct: r.stopLossPct == null || r.stopLossPct === '' ? null : +r.stopLossPct, takeProfitPct: r.takeProfitPct == null || r.takeProfitPct === '' ? null : +r.takeProfitPct, positionPct: +(r.positionPct || 100) });
  function lifeButtons(st, res) {
    const b = [];
    if (st.status === 'Draft') b.push('<button data-life="Tested"' + (res ? '' : ' disabled title="Run a backtest first"') + '>Mark as tested</button>');
    if (st.status === 'Tested') b.push('<button data-life="Paper"' + (res && res.split ? '' : ' disabled title="Run the unseen-data check first"') + '>Start paper trading</button>');
    if (st.status === 'Paper') b.push('<button class="primary" id="st-today">Run today\'s check</button><button data-life="Paused">Pause</button>');
    if (st.status === 'Paused') b.push('<button data-life="Paper">Resume paper trading</button>');
    return b.join('');
  }
  function readDraft() {
    const d = labDraft, r = d.rules;
    d.symbol = $('st-sym').value;
    const tpl = $('st-tpl').value;
    if (tpl === 'custom') { d.custom = true; delete r.template; delete r.params; r.entry = $('st-entry').value.split('\n').map(x => x.trim()).filter(Boolean); r.exit = $('st-exit').value.split('\n').map(x => x.trim()).filter(Boolean); }
    else {
      const params = {}; document.querySelectorAll('[data-param]').forEach(i => { params[i.dataset.param] = +i.value; });
      const fresh = tpl !== r.template; d.custom = false;
      Object.assign(r, C.fromTemplate(tpl, fresh ? {} : params, { stopLossPct: r.stopLossPct, takeProfitPct: r.takeProfitPct, positionPct: r.positionPct }));
    }
    const sl = $('st-stop').value, tp = $('st-tp').value, pp = $('st-pos').value;
    r.stopLossPct = sl === '' ? null : +sl; r.takeProfitPct = tp === '' ? null : +tp; r.positionPct = pp === '' ? 100 : +pp;
    r.symbol = d.symbol;
  }
  function saveVersion(st) {
    readDraft(); const r = labDraft.rules;
    if (r.template && !C.TEMPLATES[r.template].valid(r.params)) throw new Error('Those settings do not make sense together (for example the short average must be shorter than the long one)');
    const v = C.newVersion(st, Object.assign({}, r, { symbol: labDraft.symbol })); st.symbol = labDraft.symbol; labDraft = null;
    st.versions.slice(0, -1).forEach(x => { if (x.results) { delete x.results.equity; delete x.results.holdEquity; delete x.results.trades; } }); // older versions keep their numbers only log('strategy.version', st.id + ' v' + v.v); return v;
  }
  function wireLab(st, cv, changed) {
    $('st-name').onchange = e => act(() => { st.name = e.target.value.trim() || st.name; });
    const live = () => { try { readDraft(); $('st-err').textContent = C.validateStrategy(labDraft.rules).join('. '); } catch (e) { $('st-err').textContent = e.message; } };
    ['st-sym', 'st-tpl'].forEach(id => $(id).onchange = () => { readDraft(); render(); });
    document.querySelectorAll('#lab-main [data-param], #st-stop, #st-tp, #st-pos, #st-entry, #st-exit').forEach(i => i.onchange = () => { live(); render(); });
    if ($('st-savev')) $('st-savev').onclick = () => act(() => saveVersion(st), v => 'Saved as version ' + v.v + '. Status back to Draft.');
    if ($('st-undo')) $('st-undo').onclick = () => { labDraft = null; render(); };
    $('st-run').onclick = () => act(() => {
      if (changed) saveVersion(st);
      const v = curVersion(st), bars = barsOf(v.rules.symbol || st.symbol);
      if (!bars || bars.length < 60) throw new Error('Not enough price history for ' + (v.rules.symbol || st.symbol) + ' (need 60+ days)');
      const opts = { capital: 100000, costs: s.settings.costs };
      const bt = C.backtest(bars, v.rules, opts), hold = C.buyAndHold(bars, opts);
      v.results = resultsFrom(bt, hold, v.rules.symbol || st.symbol, v.results);
      labRun = { id: st.id, version: v.v, bt, hold };
      log('backtest.run', st.id + ' v' + v.v + ' ' + pct(bt.metrics.totalReturn));
      return bt;
    }, bt => 'Backtest done: ' + bt.metrics.trades + ' trades, ' + pct(bt.metrics.totalReturn) + ' total. Read the costs and the unseen-data check before trusting it.');
    document.querySelectorAll('[data-life]').forEach(b => b.onclick = () => act(() => { C.moveStrategy(st, b.dataset.life); log('strategy.move', st.id + ' ' + b.dataset.life); }, 'Moved to ' + b.dataset.life));
    if ($('st-today')) $('st-today').onclick = () => strategyToday(st);
  }
  const slim = eq => eq.map(p => ({ d: p.d, v: Math.round(p.v) }));
  /** What a backtest keeps: metrics plus the curve, trades and buy-and-hold, so a saved result can be drawn again. */
  function resultsFrom(bt, hold, sym, prev) {
    return { at: C.now(), dataLabel: dataLabel(sym), metrics: bt.metrics, from: bt.from, to: bt.to, split: prev && prev.split ? prev.split : null,
      holdMetrics: hold.metrics, equity: slim(bt.equity), holdEquity: slim(hold.equity), trades: bt.trades, pendingAtEnd: bt.pendingAtEnd };
  }
  function renderLabResults(st, cv, run, res) {
    const box = $('lab-results');
    if (!res) { box.innerHTML = '<div class="card"><div class="empty">Press <b>Run backtest</b> to see how these rules would have done on past prices, with charges included.</div></div>'; return; }
    const sym = cv.rules.symbol || st.symbol;
    if (!run && !res.equity) { // saved before curves were kept: redo it once (same rules, same prices) and keep it
      const bars = barsOf(sym);
      if (bars && bars.length >= 60) { try { const opts = { capital: 100000, costs: s.settings.costs }; cv.results = res = resultsFrom(C.backtest(bars, cv.rules, opts), C.buyAndHold(bars, opts), sym, res); save(); } catch (e) { /* keep the stored metrics */ } }
    }
    const m = run ? run.bt.metrics : res.metrics, h = run ? run.hold.metrics : res.holdMetrics || null;
    const eqS = run ? run.bt.equity : res.equity, eqH = run ? run.hold.equity : res.holdEquity, trades = run ? run.bt.trades : res.trades, pend = run ? run.bt.pendingAtEnd : res.pendingAtEnd;
    const cell = (label, val, holdVal, key) => '<div class="metric"><span>' + E(label) + (key ? tip(key) : '') + '</span><b>' + val + '</b>' + (holdVal != null ? '<small>buy &amp; hold: ' + holdVal + '</small>' : '') + '</div>';
    const pf = m.profitFactor === Infinity ? 'no losing trades' : m.profitFactor == null ? '-' : num(m.profitFactor, 2);
    let html = '<div class="card"><div class="row"><h3 style="margin:0">Backtest, version ' + cv.v + '</h3><span class="spacer"></span>' + (/SAMPLE/.test(res.dataLabel) ? '<span class="tag-sample">SAMPLE</span>' : '') + '</div>' +
      '<p class="verdict" id="bt-verdict">' + E(C.backtestVerdict(m, h, sym)) + '</p>' +
      '<p class="small muted">' + E(sym) + ', ' + E(niceDate(res.from)) + ' to ' + E(niceDate(res.to)) + ' · ₹1,00,000 start · decisions on the close, orders at the next open · charges and ' + s.settings.costs.slippageBps + ' bps slippage both ways · ' + E(res.dataLabel) + '</p>' +
      '<div class="metric-grid">' + cell('Total return', sigPct(m.totalReturn), h ? pct(h.totalReturn) : null) + cell('Yearly growth (CAGR)', pct(m.cagr), h ? pct(h.cagr) : null, 'cagr') +
      cell('Worst drop', '<span class="down">' + pct(m.maxDrawdown) + '</span>', h ? pct(h.maxDrawdown) : null, 'max drawdown') + cell('Sharpe ratio', num(m.sharpe, 2), h ? num(h.sharpe, 2) : null, 'sharpe') +
      cell('Trades', m.trades, null) + cell('Win rate', m.winRate == null ? '-' : pct(m.winRate, 0, false), null, 'win rate') + cell('Profit factor', pf, null, 'profit factor') + cell('Time in the market', pct(m.exposure, 0, false), null, 'exposure') +
      (m.costsPaid != null ? cell('Charges paid', money(m.costsPaid, 0), null, 'stt') : '') + '</div>';
    if (m.trades < 10) html += '<p class="warn small" style="margin:.6rem 0 0">Only ' + m.trades + ' trades: too few to tell skill from luck.</p>';
    if (eqS && eqS.length > 1) {
      html += '<h4 style="margin:.8rem 0 .2rem">Growth of ₹1,00,000</h4>' + lineChart([{ name: 'Strategy', color: 'var(--s1)', points: eqS }].concat(eqH ? [{ name: 'Buy and hold', color: 'var(--s2)', points: eqH }] : []), { h: 200, fmt: v => '₹' + num(v / 1000, 0) + 'k', tipFmt: v => money(v, 0) });
      if (pend) html += '<p class="small muted">A ' + pend.side + ' signal fired on the last close (' + E(niceDate(pend.date)) + '); it would fill at the next open, so it is not counted.</p>';
      if (!run) html += '<p class="small muted">Saved result from ' + E(new Date(res.at).toLocaleString()) + '. Run backtest again to use today\'s prices and charges.</p>';
      html += '<details class="more"><summary>All ' + (trades || []).length + ' trades</summary><div class="table-wrap"><table class="tbl"><thead><tr><th>Signal</th><th>Bought (open)</th><th class="num">at ₹</th><th>Sold</th><th class="num">at ₹</th><th>Why sold</th><th class="num">Result</th></tr></thead><tbody>' +
        (trades || []).map(t =>'<tr><td class="nowrap">' + E(niceDate(t.signalDate)) + '</td><td class="nowrap">' + E(niceDate(t.entryDate)) + '</td><td class="num">' + money(t.entryPrice) + '</td><td class="nowrap">' + E(niceDate(t.exitDate)) + '</td><td class="num">' + money(t.exitPrice) + '</td><td>' + E(t.reason) + '</td><td class="num">' + sigMoney(t.pnl) + '</td></tr>').join('') + '</tbody></table></div></details>';
    }
    html += '</div>';
    // out-of-sample and sensitivity
    const sp = res.split;
    html += '<div class="card"><div class="row"><h3 style="margin:0">Does it hold up on data it has not seen?' + tip('out of sample') + '</h3><span class="spacer"></span><button id="st-split"' + (st.status === 'Draft' && !res ? ' disabled' : '') + '>' + (sp ? 'Run again' : 'Check on unseen data') + '</button></div>' +
      (sp ? '<p class="small muted">First 70% of the days vs the last 30% (from ' + E(niceDate(sp.date)) + ').</p><div class="table-wrap"><table class="tbl"><thead><tr><th></th><th class="num">Total return</th><th class="num">CAGR</th><th class="num">Worst drop</th><th class="num">Trades</th><th class="num">Buy &amp; hold return</th></tr></thead><tbody>' +
        [['Tuned period (first 70%)', sp.inSample, sp.holdIn], ['Unseen period (last 30%)', sp.outOfSample, sp.holdOut]].map(([l, x, hh]) => '<tr><td>' + l + '</td><td class="num">' + sigPct(x.totalReturn) + '</td><td class="num">' + pct(x.cagr) + '</td><td class="num">' + pct(x.maxDrawdown) + '</td><td class="num">' + x.trades + '</td><td class="num">' + (hh ? pct(hh.totalReturn) : '-') + '</td></tr>').join('') + '</tbody></table></div>' +
        '<p class="small">' + (sp.outOfSample.totalReturn > 0 && sp.inSample.totalReturn > 0 ? 'It made money in both stretches. That is encouraging, not proof.' : sp.inSample.totalReturn > 0 ? '<span class="warn">It made money in the tuned stretch but not in the unseen one: a sign of overfitting.</span>' : 'It did not make money in the tuned stretch either.') + '</p>'
        : '<p class="small muted">Splits the history in two and tests each part separately. Needed before paper trading.</p>');
    if (cv.rules.template) {
      html += '<div class="row" style="margin-top:.6rem"><h4 style="margin:0">Nearby settings</h4><span class="spacer"></span><button id="st-sens">Test nearby settings</button></div>' + (run && run.sens ? sensTable(run.sens) : '<p class="small muted">Re-runs the backtest with other values. A good idea should work across many of them, not only one lucky setting.</p>');
    }
    html += '</div><div class="card"><details class="more"><summary>Versions (' + st.versions.length + ') and history</summary><ul>' + st.versions.slice().reverse().map(x => '<li>v' + x.v + ' · ' + E(new Date(x.createdAt).toLocaleString()) + ' · ' + E((x.rules.entry || []).join(' and ')) + ' / exit: ' + E((x.rules.exit || []).join(' or ') || 'stop or target') + ' · ' + (x.results ? 'tested: ' + pct(x.results.metrics.totalReturn) : 'not tested') + '</li>').join('') + '</ul><ul>' + (st.history || []).map(x => '<li class="small muted">' + E(new Date(x.at).toLocaleString()) + ': ' + E(x.to) + ' (v' + x.version + ')' + (x.note ? ' · ' + E(x.note) : '') + '</li>').join('') + '</ul></details></div>';
    box.innerHTML = html;
    $('st-split').onclick = () => act(() => {
      const v = curVersion(st), bars = barsOf(v.rules.symbol || st.symbol);
      const sp2 = C.splitTest(bars, v.rules, { capital: 100000, costs: s.settings.costs });
      if (!v.results) { const opts = { capital: 100000, costs: s.settings.costs }; v.results = resultsFrom(C.backtest(bars, v.rules, opts), C.buyAndHold(bars, opts), v.rules.symbol || st.symbol, null); }
      v.results.split = { date: sp2.splitDate, inSample: sp2.inSample.metrics, outOfSample: sp2.outOfSample.metrics, holdIn: sp2.holdIn, holdOut: sp2.holdOut };
      log('backtest.split', st.id + ' v' + v.v);
    }, 'Unseen-data check done');
    if ($('st-sens')) $('st-sens').onclick = () => {
      const v = curVersion(st), bars = barsOf(v.rules.symbol || st.symbol);
      try {
        const sens = C.sensitivity(bars, v.rules.template, v.rules.params, { capital: 100000, costs: s.settings.costs }, { stopLossPct: v.rules.stopLossPct, takeProfitPct: v.rules.takeProfitPct, positionPct: v.rules.positionPct });
        if (!labRun || labRun.version !== v.v || labRun.id !== st.id) { const opts = { capital: 100000, costs: s.settings.costs }; labRun = { id: st.id, version: v.v, bt: C.backtest(bars, v.rules, opts), hold: C.buyAndHold(bars, opts) }; }
        labRun.sens = sens; render();
      } catch (e) { FP.toast(e.message, 5000); }
    };
  }
  function sensTable(x) {
    return '<p class="small muted">Total return for each pair of settings. ' + x.positive + ' of ' + x.total + ' made money.</p><div class="table-wrap"><table class="tbl sens"><thead><tr><th>' + E(PARAM_LABEL[x.rowParam] || x.rowParam) + ' ↓ / ' + E(PARAM_LABEL[x.colParam] || x.colParam) + ' →</th>' + x.cols.map(c => '<th class="num">' + c + '</th>').join('') + '</tr></thead><tbody>' +
      x.rows.map(r => '<tr><th>' + r[x.rowParam] + '</th>' + r.cells.map(c => c.skip ? '<td class="num muted">n/a</td>' : '<td class="num ' + (c.totalReturn > 0 ? 'pos' : 'neg') + '">' + pct(c.totalReturn, 0) + '<br><small class="muted">' + c.trades + ' trades</small></td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }
  /** Paper-stage strategies: check the rules on the last close and place SIMULATED orders. Same day, same id. */
  function strategyToday(st) {
    const v = curVersion(st), sym = v.rules.symbol || st.symbol, bars = barsOf(sym); if (!bars) return FP.toast('No prices for ' + sym);
    const i = bars.length - 1, day = bars[i].d;
    const entry = C.compileConditions(bars, v.rules.entry || []), exit = C.compileConditions(bars, v.rules.exit || []);
    const held = (C.paperPositions(s.paper).find(x => x.symbol === sym) || { qty: 0 }).qty;
    const inNow = !held && entry.length && entry.every(c => c.test(i)), outNow = held && exit.length && exit.some(c => c.test(i));
    if (!inNow && !outNow) return FP.toast('No rule fired on the close of ' + niceDate(day) + (held ? ' (you hold ' + held + ' ' + sym + ')' : '') + '. Nothing to do.', 5000);
    const eq = C.paperEquity(s.paper, priceOf), px = bars[i].c;
    const qty = inNow ? Math.floor(eq * Math.min(v.rules.positionPct || 100, s.settings.risk.maxPositionPct) / 100 / px) : held;
    const r = placeOrder({ clientOrderId: st.id + '-v' + v.v + '-' + sym + '-' + day + '-' + (inNow ? 'buy' : 'sell'), symbol: sym, side: inNow ? 'buy' : 'sell', qty, type: 'market', strategyId: st.id, source: 'strategy ' + st.name + ' v' + v.v });
    if (r && r.duplicate) FP.toast('Already placed for the close of ' + niceDate(day) + ' (same order id). No second order made.', 5000);
  }

  /* ---------- Paper trading (SIMULATED) ---------- */
  function placeOrder(req) {
    const last = lastBar(req.symbol); if (!last) { FP.toast('No price for ' + req.symbol); return null; }
    return act(() => {
      const r = C.placePaperOrder(s.paper, s.settings.risk, req, { price: last.c, dataDay: last.d, today: C.today(), priceOf });
      if (!r.duplicate) { log('paper.order', r.order.id + ' ' + r.order.side + ' ' + r.order.qty + ' ' + r.order.symbol + ' ' + r.order.status); if (r.order.status === 'filled') journalStub(s.paper.fills.find(f => f.orderId === r.order.id)); }
      return r;
    }, r => r.duplicate ? 'Already placed (same order id): no second order.' : r.order.status === 'filled' ? 'SIMULATED fill: ' + r.order.side + ' ' + r.order.qty + ' ' + r.order.symbol : r.order.status === 'open' ? 'SIMULATED limit order waiting for the price' : 'Blocked by risk checks: ' + r.order.reason);
  }
  function journalStub(f) {
    if (!f || s.journal.some(j => j.orderId === f.orderId)) return;
    const o = s.paper.orders.find(x => x.id === f.orderId) || {};
    s.journal.push({ id: nextId('JN'), date: f.date, symbol: f.symbol, side: f.side, orderId: f.orderId, reason: o.note || '', followedPlan: o.planId ? true : null, feeling: '', lesson: '', simulated: true });
  }
  /** Day trades placed from the day-trade flow that are still open: stop, target, flat-by and a SIMULATED flatten (india-broker). */
  function dayTradesCard(pos) {
    const open = (s.dayLog || []).filter(d => !d.closed && pos.some(x => x.symbol === d.symbol));
    if (!open.length) return '';
    return '<div class="card" id="pp-day"><h3 class="mt0">Open day trades ' + SIM + '</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th class="num">Qty</th><th class="num">Now</th><th class="num">Stop</th><th class="num">Target</th><th>Flat by</th><th></th></tr></thead><tbody>' +
      open.map(d => { const q = quoteOf(d.symbol), held = (pos.find(x => x.symbol === d.symbol) || {}).qty || 0; return '<tr><td><b>' + E(d.symbol) + '</b><br><small class="muted">' + E(niceDate(d.day)) + '</small></td><td class="num">' + Math.min(held, d.qty) + '</td><td class="num">' + money(q.price) + '</td><td class="num down">' + money(d.stop) + '</td><td class="num up">' + money(d.target) + '</td><td>' + E(d.flatBy || '-') + '</td><td><button data-flatten="' + E(d.orderId) + '">Flatten (SIMULATED sell)</button></td></tr>'; }).join('') +
      '</tbody></table></div><p class="small muted">The stop, target and flat-by alerts ring in Alerts. Flatten sells at the latest delayed price in this practice account; nothing goes to a broker.</p></div>';
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-flatten]'); if (!b) return;
    const d = s.dayLog.find(x => x.orderId === b.dataset.flatten); if (!d) return;
    const held = (C.paperPositions(s.paper).find(x => x.symbol === d.symbol) || {}).qty || 0, qty = Math.min(held, d.qty);
    const t = AL.flattenTicket({ symbol: d.symbol, qty, price: quoteOf(d.symbol).price, flatBy: d.flatBy, cas: d.cas !== false });
    if (!t.ok) return FP.toast(t.text);
    const r = placeOrder({ clientOrderId: 'flat-' + d.orderId, symbol: d.symbol, side: 'sell', qty, type: 'market', source: 'daytrade flatten', note: t.text });
    if (r && r.order && r.order.status === 'filled') act(() => { d.closed = C.now(); s.priceAlerts.forEach(a => { if (a.fromPlan && a.symbol === d.symbol && a.date === d.day) a.active = false; }); });
  });
  function renderPaper() {
    const v = $('v-paper'), p = s.paper, risk = s.settings.risk, pos = C.paperPositions(p), eq = C.paperEquity(p, priceOf), day = lastDay();
    const ds = p.dayStart && p.dayStart.date === day ? p.dayStart.equity : eq;
    const sym = (v.dataset.sym && symbols().includes(v.dataset.sym)) ? v.dataset.sym : researchSym && symbols().includes(researchSym) ? researchSym : (s.watchlist[0] || symbols()[0]);
    v.innerHTML = '<h2 class="view-title">Paper trading ' + SIM + '</h2><p class="view-sub">Practise with pretend money. Orders fill at ' + (LIVE ? 'the latest delayed Yahoo price' : 'the last daily close') + ' plus slippage, with charges. Nothing goes to a broker, ever.</p>' +
      '<div class="sim-banner"><b>SIMULATED.</b> These are practice orders and fills, not real trades. Results here say nothing about what a real broker would fill.</div>' +
      '<div class="card kill' + (risk.killSwitch ? ' on' : '') + '"><div style="flex:1;min-width:220px"><b>Kill switch' + tip('kill switch') + ': ' + (risk.killSwitch ? '<span class="down">ON</span>' : 'off') + '</b><br><small class="muted">' + (risk.killSwitch ? 'Every new order is blocked' + (risk.killReason ? ' (' + E(risk.killReason) + ')' : '') + '. Open orders are frozen below for your review.' : 'One press blocks every new practice order.') + '</small></div>' +
      '<button id="kill" class="' + (risk.killSwitch ? '' : 'danger') + '">' + (risk.killSwitch ? 'Turn off' : 'Stop all new orders') + '</button></div>' +
      '<div class="kpi-row" style="margin-top:1rem">' + kpi(money(eq, 0), 'Practice account', 'started with ' + money(p.startCash, 0)) + kpi(money(p.cash, 0), 'Cash', '') + kpi(sigPct(eq / p.startCash - 1, 2), 'Since start', sigMoney(eq - p.startCash, 0)) + kpi(sigPct((eq - ds) / ds, 2), 'Today', 'limit -' + risk.dailyLossPct + '%') + '</div>' +
      dayTradesCard(pos) +
      '<div class="grid two-col"><div class="card"><h3>New practice order</h3><form id="tk" autocomplete="off"><div class="form-grid">' +
      '<div><label for="tk-sym">Stock</label><select id="tk-sym">' + symOptions(sym) + '</select></div>' +
      '<div><label for="tk-side">Buy or sell</label><select id="tk-side"><option value="buy">Buy</option><option value="sell">Sell</option></select></div>' +
      '<div><label for="tk-qty">Shares</label><input id="tk-qty" type="number" step="1" min="1" value="10"></div>' +
      '<div><label for="tk-type">Order type</label><select id="tk-type"><option value="market">' + (LIVE ? 'At the latest price' : 'At the last close') + '</option><option value="limit">Only at my price (limit)</option></select></div>' +
      '<div><label for="tk-limit">My price ₹</label><input id="tk-limit" type="number" step="any" placeholder="limit orders only"></div></div>' +
      '<div id="tk-preview" style="margin-top:.6rem"></div><div class="row" style="margin-top:.6rem"><button class="primary" id="tk-go">Place SIMULATED order</button></div></form></div>' +
      '<div class="card"><div class="row"><h3 style="margin:0">Positions</h3><span class="spacer"></span>' + cardSample(pos.map(x => x.symbol)) + '</div>' + (pos.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th class="num">Qty</th><th class="num">Avg ₹</th><th class="num">Close ₹</th><th class="num">Gain/loss</th></tr></thead><tbody>' +
        pos.map(x => { const px = priceOf(x.symbol), val = px * x.qty; return '<tr>' + symCell(x.symbol) + '<td class="num">' + x.qty + '</td><td class="num">' + money(x.cost / x.qty) + '</td><td class="num">' + money(px) + '</td><td class="num">' + sigMoney(val - x.cost) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="empty">No practice positions.</div>') + '</div></div>' +
      '<div class="card"><h3>Orders</h3>' + (p.orders.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Order</th><th>What</th><th>Status</th><th>Checks</th><th></th></tr></thead><tbody>' +
        p.orders.slice().reverse().slice(0, 60).map(o => '<tr><td class="nowrap">' + E(o.id) + '<br><small class="muted mono">' + E(o.clientOrderId) + '</small></td><td>' + E(o.side + ' ' + o.qty + ' ' + o.symbol) + (o.type === 'limit' ? ' at ' + money(o.limit) : ' at close') + '<br><small class="muted">' + E(o.source) + ' · ' + E(niceDate(o.dataDay)) + '</small></td><td><span class="order-st ' + o.status + '">' + E(o.status) + '</span> ' + SIM + (o.fillId ? '<br><small class="muted">' + E((p.fills.find(f => f.id === o.fillId) || {}).basis || '') + '</small>' : '') + '</td><td><details><summary class="small">' + o.checks.filter(c => c.ok).length + '/' + o.checks.length + ' passed</summary><ul class="checks">' + o.checks.map(c => '<li class="' + (c.ok ? '' : 'no') + '">' + E(c.name) + ': ' + E(c.detail) + '</li>').join('') + '</ul></details></td><td>' + (o.status === 'open' ? '<button data-cancel="' + o.id + '">Cancel</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">No practice orders yet. Use the form above.</div>') + '</div>' +
      '<div class="card"><details class="fold"><summary>Risk limits <span class="muted">checked before every practice order</span></summary><div class="form-grid">' +
      '<div><label for="rk-pos">Max in one stock (% of account)</label><input id="rk-pos" type="number" step="1" value="' + risk.maxPositionPct + '"></div>' +
      '<div><label for="rk-exp">Max invested (% of account)</label><input id="rk-exp" type="number" step="1" value="' + risk.maxExposurePct + '"></div>' +
      '<div><label for="rk-day">Daily loss limit (%)</label><input id="rk-day" type="number" step="0.5" value="' + risk.dailyLossPct + '"></div>' +
      '<div><label for="rk-stale">Block if prices older than (days)</label><input id="rk-stale" type="number" step="1" value="' + risk.staleDays + '"></div></div>' +
      '<div class="row" style="margin-top:.6rem"><button id="rk-save">Save limits</button><span class="spacer"></span><button id="pp-reset" class="ghost danger">Reset practice account</button></div></details></div>';
    const preview = () => {
      const req = ticket(), last = lastBar(req.symbol), box = $('tk-preview'); if (!last) { box.innerHTML = ''; return; }
      const checks = C.preTradeChecks(p, risk, req, { price: last.c, dataDay: last.d, today: C.today(), priceOf });
      const value = req.qty * (req.type === 'limit' && req.limit ? Math.min(req.limit, last.c) : last.c);
      box.innerHTML = '<p class="small" style="margin:0">' + (LIVE ? 'Latest price ' : 'Last close ') + money(last.c) + ' (' + E(dataLabel(req.symbol)) + ') · about ' + money(value, 0) + ' + charges ' + money(C.tradeCosts(req.side, value || 0, s.settings.costs).total) + '</p><ul class="checks">' + checks.map(c => '<li class="' + (c.ok ? '' : 'no') + '">' + E(c.name) + ': ' + E(c.detail) + '</li>').join('') + '</ul>';
    };
    const ticket = () => ({ clientOrderId: ticketId, symbol: $('tk-sym').value, side: $('tk-side').value, qty: Math.floor(+$('tk-qty').value), type: $('tk-type').value, limit: $('tk-type').value === 'limit' ? +$('tk-limit').value : null });
    $('tk').oninput = preview; $('tk-sym').onchange = () => { v.dataset.sym = $('tk-sym').value; preview(); }; preview();
    $('tk').onsubmit = e => { e.preventDefault(); };
    $('tk-go').onclick = () => { const r = placeOrder(ticket()); if (r && !r.duplicate) ticketId = newTicketId(); };
    $('kill').onclick = async () => {
      if (risk.killSwitch) { act(() => { risk.killSwitch = false; risk.killReason = ''; log('risk.kill_off', ''); }, 'Kill switch off. New practice orders allowed.'); return; }
      const r = await ask('Stop all new orders', [{ id: 'why', label: 'Why? (kept in the log)', placeholder: 'e.g. Too many losses today' }], { ok: 'Turn kill switch on', danger: true });
      if (r) act(() => { risk.killSwitch = true; risk.killReason = r.why; log('risk.kill_on', r.why); }, 'Kill switch ON. No new orders until you turn it off.');
    };
    v.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => act(() => { C.cancelPaperOrder(p, b.dataset.cancel); log('paper.cancel', b.dataset.cancel); }, 'Order cancelled'));
    $('rk-save').onclick = () => act(() => {
      const n = id => +$(id).value; const x = { maxPositionPct: n('rk-pos'), maxExposurePct: n('rk-exp'), dailyLossPct: n('rk-day'), staleDays: n('rk-stale') };
      if (!(x.maxPositionPct > 0 && x.maxPositionPct <= 100 && x.maxExposurePct > 0 && x.maxExposurePct <= 100 && x.dailyLossPct > 0 && x.dailyLossPct <= 50 && x.staleDays >= 1)) throw new Error('Limits must be above 0 and percentages at most 100');
      Object.assign(risk, x); log('risk.limits', JSON.stringify(x));
    }, 'Limits saved');
    $('pp-reset').onclick = async () => { if (await FP.confirm('Delete all practice orders and fills and start again with ₹10,00,000?', { ok: 'Reset', danger: true })) act(() => { s.paper = C.newPaper(1000000); log('paper.reset', ''); }, 'Practice account reset'); };
  }

  /* ---------- Journal ---------- */
  function renderJournal() {
    const v = $('v-journal'), j = s.journal.slice().reverse();
    const withPlan = s.journal.filter(x => x.followedPlan != null), followed = withPlan.filter(x => x.followedPlan).length;
    v.innerHTML = '<h2 class="view-title">Journal</h2><p class="view-sub">Why you traded, how you felt, what you learned. Practice fills add an entry for you to complete.</p>' +
      '<div class="kpi-row">' + kpi(s.journal.length, 'Entries', '') + kpi(withPlan.length ? pct(followed / withPlan.length, 0, false) : '-', 'Followed the plan', withPlan.length + ' answered') + kpi(s.journal.filter(x => !x.reason).length, 'Missing a reason', '') + '</div>' +
      '<div class="card"><div class="row"><h3 style="margin:0">Entries</h3><span class="spacer"></span><button class="primary" id="jn-new">New entry</button></div>' +
      (j.length ? '<div class="table-wrap"><table class="tbl" style="margin-top:.5rem"><thead><tr><th>Date</th><th>Trade</th><th>Why</th><th class="hide-m">Lesson</th><th></th></tr></thead><tbody>' +
        j.map(x => '<tr><td class="nowrap">' + E(niceDate(x.date)) + '</td><td>' + E(x.side + ' ' + x.symbol) + (x.simulated ? ' ' + SIM : '') + (x.followedPlan != null ? '<br><small class="muted">' + (x.followedPlan ? 'followed the plan' : 'broke the plan') + '</small>' : '') + '</td><td>' + (x.reason ? E(x.reason) : '<span class="warn">add a reason</span>') + (x.feeling ? '<br><small class="muted">felt ' + E(x.feeling) + '</small>' : '') + '</td><td class="hide-m">' + E(x.lesson || '') + '</td><td><button data-jn="' + x.id + '">Edit</button></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">No entries. Write one after any trade, real or practice.</div>') + '</div>';
    $('jn-new').onclick = () => journalDialog();
    v.querySelectorAll('[data-jn]').forEach(b => b.onclick = () => journalDialog(s.journal.find(x => x.id === b.dataset.jn)));
  }
  async function journalDialog(x) {
    const r = await ask(x ? 'Journal: ' + x.side + ' ' + x.symbol : 'New journal entry', [
      ...(x ? [] : [{ id: 'date', label: 'Date', type: 'date', value: C.today() }, { id: 'symbol', label: 'Stock', type: 'select', value: s.watchlist[0], options: symbols().map(k => [k, k]) }, { id: 'side', label: 'Side', type: 'select', value: 'buy', options: [['buy', 'Buy'], ['sell', 'Sell']] }]),
      { id: 'reason', label: 'Why did you trade?', type: 'textarea', value: x ? x.reason : '' },
      { id: 'followed', label: 'Did you follow your plan?', type: 'select', value: x && x.followedPlan != null ? String(x.followedPlan) : '', options: [['', 'No plan / not sure'], ['true', 'Yes'], ['false', 'No']] },
      { id: 'feeling', label: 'How did you feel?', type: 'select', value: x ? x.feeling : '', options: [['', '-'], ['calm', 'Calm'], ['excited', 'Excited'], ['anxious', 'Anxious'], ['fear of missing out', 'Fear of missing out'], ['frustrated', 'Frustrated']] },
      { id: 'lesson', label: 'What did you learn? (fill in later)', type: 'textarea', value: x ? x.lesson : '' }], { ok: 'Save' });
    if (!r) return;
    act(() => {
      const data = { reason: r.reason, followedPlan: r.followed === '' ? null : r.followed === 'true', feeling: r.feeling, lesson: r.lesson };
      if (x) Object.assign(x, data); else s.journal.push(Object.assign({ id: nextId('JN'), date: r.date, symbol: r.symbol, side: r.side, simulated: false }, data));
      log('journal.save', x ? x.id : 'new');
    }, 'Saved');
  }

  /* ---------- Ask ---------- */
  const SUGGEST = ['How is my portfolio doing?', 'What moved in my watchlist?', 'Why did SUNPHARMA fall?', 'Is my portfolio concentrated?', 'Should I buy TCS?', 'What is drawdown?', 'Any signals today?', 'How are my theses?'];
  function findSym(q) { const u = q.toUpperCase(); return symbols().find(x => new RegExp('\\b' + x + '\\b').test(u)) || symbols().find(x => nameOf(x).split(' ')[0].length > 3 && u.includes(nameOf(x).split(' ')[0].toUpperCase())); }
  function sampleNote(syms) { return LIVE ? '\n\nData: real NSE prices from Yahoo Finance (unofficial), delayed about 15 minutes; latest session ' + niceDate(lastDay()) + '.' : syms.some(isSample) ? '\n\nData: SAMPLE prices and results (generated, not real), close of ' + niceDate(lastDay()) + '.' : '\n\nData: your CSV prices, close of ' + niceDate(lastDay()) + '.'; }
  function answer(q) {
    const t = q.toLowerCase(), sym = findSym(q);
    if (/guarantee|sure.?shot|double my|certain|will .* (go up|rise|fall)|predict|target price/.test(t)) return 'Nobody can promise where a price will go, and MarketLens will not guess. It can show what has happened, test rules on the past, and help you size a trade so a wrong call stays small.' + (sym ? '\n\n' + facts1(sym) : '');
    if (/should i (buy|sell)|buy or sell|recommend|good (buy|stock)|tip/.test(t)) return 'MarketLens does not tell you to buy or sell: it is a research and practice tool, not an adviser. Here is what the data shows' + (sym ? ' for ' + sym + ':\n\n' + facts1(sym) + '\n\nNext steps: read its signals and your thesis in Research, and use Plan a trade to see how much you could lose if you are wrong.' : '. Name a stock to see its numbers.') + (sym ? sampleNote([sym]) : '');
    for (const k of Object.keys(C.GLOSSARY)) if (t.includes(k) && /what|explain|mean|define/.test(t)) return C.GLOSSARY[k];
    if (/why did|why is|why has|fell|fall|drop|jump|rise/.test(t) && sym) {
      const f = facts(sym), b = barsOf(sym), avgV = b.slice(-21, -1).reduce((a, x) => a + x.v, 0) / 20;
      return 'What the data shows for ' + sym + ' on the close of ' + niceDate(f.date) + ':\n- 1 day: ' + pct(f.chg1d, 2) + ', 1 month: ' + pct(f.chg1m) + '\n- Volume ' + num(f.volume, 0) + ' vs a 20-day average of ' + num(avgV, 0) + (avgV ? ' (' + num(f.volume / avgV, 1) + '×)' : '') + '\n- RSI(14) ' + num(f.rsi14, 0) + ', ' + pct(f.aboveSma200) + ' vs its 200-day average' + '\n\nWhy it moved: not known from prices alone, so no cause is confirmed here. ' + (LIVE ? 'See this stock\'s News & filings screen (NSE announcements and headlines) and the company\'s exchange filings for the date.' : 'Real headlines and NSE announcements need live data; check the company\'s exchange filings for the date.') + ' Possible explanations to check: results, a sector-wide move (see Today), or a broad market move.' + sampleNote([sym]);
    }
    if (/portfolio|account|holding|how am i|p&l|profit|loss/.test(t) && !/concentrat|diversif|sector/.test(t)) {
      const pf = portfolio(); if (pf.error) return 'Your transactions do not add up: ' + pf.error;
      const best = pf.holdings.slice().sort((a, b) => b.unrealizedPct - a.unrealizedPct);
      return 'Account value ' + money(pf.total, 0) + ' (' + money(pf.invested, 0) + ' in shares, ' + money(pf.cash, 0) + ' cash).\nUnrealised ' + money(pf.unrealized, 0) + ', realised ' + money(pf.realized, 0) + ' after fees.\nBest: ' + (best[0] ? best[0].symbol + ' ' + pct(best[0].unrealizedPct) : '-') + '. Worst: ' + (best.length ? best[best.length - 1].symbol + ' ' + pct(best[best.length - 1].unrealizedPct) : '-') + '.\nStarting cash used for the maths: ' + money(s.startCash, 0) + '.' + sampleNote(pf.holdings.map(h => h.symbol));
    }
    if (/concentrat|diversif|sector|allocation/.test(t)) { const pf = portfolio(); if (pf.error) return pf.error; return 'By sector (share of account value):\n' + pf.sectors.map(x => '- ' + x.sector + ': ' + pct(x.weight, 0, false)).join('\n') + '\n- Cash: ' + pct(pf.cash / pf.total, 0, false) + '\n\n' + (pf.warnings.filter(w => /CONCENTRATION/.test(w.code)).map(w => w.text).join('\n') || 'Nothing is over your limits (' + s.settings.limits.stockPct + '% per stock, ' + s.settings.limits.sectorPct + '% per sector).'); }
    if (/moved|mover|today|watchlist/.test(t)) { const m = s.watchlist.map(facts).filter(f => f.chg1d != null).sort((a, b) => Math.abs(b.chg1d) - Math.abs(a.chg1d)); return 'Biggest moves in your watchlist on the close of ' + niceDate(lastDay()) + ':\n' + m.slice(0, 5).map(f => '- ' + f.symbol + ' ' + pct(f.chg1d, 2) + ' to ' + money(f.price)).join('\n') + sampleNote(s.watchlist); }
    if (/signal|setup/.test(t)) { const g = signalsAll(); return g.length ? 'Rules that matched on the last close:\n' + g.map(x => '- ' + x.symbol + ': ' + x.name + ' (rule ' + x.ruleId + ' v' + x.ruleVersion + ', ' + x.contrary.length + ' points against)').join('\n') + '\n\nThese are rule matches to study, not advice. Open Research for each one.' : 'No rule matched on the last close for your watchlist or holdings.'; }
    if (/thes[ie]s/.test(t)) return s.theses.length ? s.theses.map(th => { const r = C.checkThesis(th, facts(th.symbol).ff, { aboveSma200: facts(th.symbol).aboveSma200 }); return '- ' + th.symbol + ' "' + th.title + '": ' + r.status + (r.challenged ? ' (' + r.results.filter(x => x.status === 'challenged').map(x => x.detail).join('; ') + ')' : ''); }).join('\n') : 'No theses yet. Write one in Research.';
    if (sym) return facts1(sym) + sampleNote([sym]);
    return null;
  }
  function facts1(sym) { const f = facts(sym), ff = f.ff; return sym + ' (' + nameOf(sym) + '): close ' + money(f.price) + ' on ' + niceDate(f.date) + ', ' + pct(f.chg1d, 2) + ' on the day, ' + pct(f.chg1m) + ' over a month, RSI(14) ' + num(f.rsi14, 0) + '.' + (ff ? '\n' + ff.period + ' (' + ff.source + '): revenue growth ' + pct(ff.revenueGrowthYoY) + ' vs a year ago, operating margin ' + num(ff.opMarginPct, 1) + '%, P/E ' + num(ff.pe, 1) + 'x, debt to equity ' + num(ff.debtToEquity, 2) + '.' : ''); }
  function renderAsk() {
    $('ask-chips').innerHTML = SUGGEST.map(q => '<button type="button" class="chip" data-q="' + E(q) + '">' + E(q) + '</button>').join('');
    $('answers').innerHTML = answers.slice().reverse().map(a => '<div class="card answer"><p><b>' + E(a.q) + '</b></p><pre class="ans">' + E(a.text) + '</pre><small class="muted">' + E(a.src) + '</small></div>').join('');
  }
  $('ask-chips').onclick = e => { const b = e.target.closest('[data-q]'); if (b) { $('ask-q').value = b.dataset.q; askQ(); } };
  $('ask-form').onsubmit = e => { e.preventDefault(); askQ(); };
  function snapshot() {
    const pf = portfolio();
    return { dataNote: LIVE ? 'Prices are real NSE prices from Yahoo Finance (unofficial), delayed about 15 minutes. Company results, when present, are NSE XBRL filings. Headlines (Google News) and NSE announcements are on each stock\'s News & filings screen; recentNews lists the ones already loaded. Paper trades are SIMULATED.' : 'Prices and fundamentals marked SAMPLE are generated, not real. Daily closes only. Announcements in SAMPLE mode are made up; real headlines need live data.', recentNews: LIVE && window.MLDay && window.MLDay.recentNews ? window.MLDay.recentNews() : [], lastClose: lastDay(),
      portfolio: pf.error ? { error: pf.error } : { total: C.round(pf.total, 0), cash: C.round(pf.cash, 0), unrealized: C.round(pf.unrealized, 0), realized: C.round(pf.realized, 0), holdings: pf.holdings.map(h => ({ symbol: h.symbol, qty: h.qty, avgCost: C.round(h.avgCost), close: h.price, weight: C.round(h.weight, 3), sample: isSample(h.symbol) })), sectors: pf.sectors.map(x => ({ sector: x.sector, weight: C.round(x.weight, 3) })) },
      watchlist: s.watchlist.map(x => { const f = facts(x); return { symbol: x, close: f.price, chg1d: C.round(f.chg1d, 4), chg1m: C.round(f.chg1m, 4), rsi14: C.round(f.rsi14, 1), pe: f.ff ? C.round(f.ff.pe, 1) : null, sample: isSample(x) }; }),
      signals: signalsAll().map(g => ({ symbol: g.symbol, rule: g.ruleId + ' v' + g.ruleVersion, name: g.name, contrary: g.contrary.map(c => c.text) })),
      theses: s.theses.map(th => ({ symbol: th.symbol, title: th.title, status: C.checkThesis(th, facts(th.symbol).ff, { aboveSma200: facts(th.symbol).aboveSma200 }).status })) };
  }
  async function askQ() {
    const q = $('ask-q').value.trim(); if (!q) return;
    const r = answer(q);
    if (r) answers.push({ q, text: r, src: 'Worked out from the data in this app by rules. Read-only.' });
    else if (AI.enabled) {
      const a = { q, text: 'Thinking...', src: 'Asking ' + AI.providerLabel }; answers.push(a); render();
      try {
        a.text = await AI.chat({ system: 'You are a research assistant inside a personal investing app. Answer ONLY from the JSON snapshot. Quote the numbers you used. Say plainly when data is SAMPLE (generated, not real) or older than a few days. Never promise or predict returns, never tell the user to buy or sell, and do not claim to know why a price moved: if recentNews has a relevant headline or announcement, mention it as a possible reason (not a confirmed cause); otherwise point to the stock\'s News & filings screen. Be brief. You cannot change anything.', prompt: 'Snapshot:\n' + JSON.stringify(snapshot()) + '\n\nQuestion: ' + q, temperature: 0.2, maxTokens: 700 });
        a.src = AI.providerLabel + ', from a snapshot of this app\'s data taken just now. Check the figures before acting. Not investment advice.';
      } catch (e) { a.text = 'AI did not answer: ' + e.message; a.src = ''; }
    } else answers.push({ q, text: 'I can answer: how your portfolio is doing, what moved, why a stock moved (facts only), concentration, signals, theses, the facts for a stock, and what a word like drawdown or Sharpe means. Turn on AI (the AI button) for other questions.', src: 'Rules only: AI is off.' });
    $('ask-q').value = ''; render();
  }

  /* ---------- Settings & data ---------- */
  function renderSettings() {
    const v = $('v-settings'), c = s.settings.costs, used = [...new Set(s.watchlist.concat(holdingsSyms(), [C.INDEX.symbol]))];
    v.innerHTML = '<h2 class="view-title">Settings &amp; data</h2><p class="view-sub">Where prices come from, how charges are estimated, and your limits.</p>' +
      '<div class="card"><h3>Where prices come from</h3>' + (LIVE ? '<p class="small"><span class="tag-live">LIVE</span> Prices come from Yahoo Finance (unofficial, delayed about 15 minutes) through this site\'s own <code>/api/</code> functions; company results, announcements, bulk and block deals and insider (SEBI PIT) disclosures from NSE; headlines from Google News (India edition). When the first price call fails, the whole page switches to SAMPLE data and says so. Add <code>?data=sample</code> to the address to use SAMPLE data on purpose.</p>'
        : '<p class="small">' + E(L.reason || '') + ' This page is using <span class="tag-sample">SAMPLE</span> generated prices for 15 well-known NSE large caps and a sample Nifty 50, plus any daily prices you import as CSV (from your broker or the exchange website).</p>') +
      '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th>Source</th><th>Last close</th><th></th></tr></thead><tbody>' +
      used.concat(Object.keys(s.csvBars).filter(x => !used.includes(x))).map(x => { const f = C.freshness(seriesOf(x), C.today()); return '<tr><td><b>' + E(x) + '</b></td><td>' + (isSample(x) ? '<span class="tag-sample">SAMPLE</span> generated' : LIVE && !s.csvBars[x] ? E(L.label(x)) : 'your CSV (' + (s.csvBars[x] ? s.csvBars[x].bars.length : 0) + ' days)') + '</td><td class="' + (f.stale ? 'warn' : '') + '">' + E(niceDate(f.last)) + (f.stale ? ' · ' + f.age + ' days old' : '') + '</td><td class="nowrap"><button data-imp="' + E(x) + '">Import CSV</button>' + (s.csvBars[x] ? ' <button class="ghost" data-unimp="' + E(x) + '">' + (LIVE ? 'Use live' : 'Use sample') + '</button>' : '') + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="small muted">CSV columns: date, open, high, low, close, volume. Dates like 2026-12-01 or 01-12-2026 (day first). Rows that do not make sense are listed, never guessed.</p></div>' +
      '<div class="grid two-col"><div class="card"><h3>Money</h3><div class="form-grid">' +
      '<div><label for="se-cash">Opening cash for your portfolio ₹ (0 = holdings only, no cash assumed)</label><input id="se-cash" type="number" step="any" value="' + s.startCash + '"></div>' +
      '<div><label for="se-cap">Capital for trade plans ₹</label><input id="se-cap" type="number" step="any" value="' + s.settings.capital + '"></div>' +
      '<div><label for="se-risk">Default risk per trade %</label><input id="se-risk" type="number" step="0.1" value="' + s.settings.riskPct + '"></div>' +
      '<div><label for="se-stock">Warn above this % in one stock</label><input id="se-stock" type="number" step="1" value="' + s.settings.limits.stockPct + '"></div>' +
      '<div><label for="se-sector">Warn above this % in one sector</label><input id="se-sector" type="number" step="1" value="' + s.settings.limits.sectorPct + '"></div></div>' +
      '<div class="row" style="margin-top:.7rem"><button class="primary" id="se-save">Save</button></div></div>' +
      '<div class="card"><details class="fold"><summary>Charges model <span class="muted">used by backtests, plans and paper trading</span></summary><p class="small muted">Approximate charges for delivery trades on NSE. Check your own broker\'s rates.</p><div class="form-grid">' +
      [['brokeragePct', 'Brokerage % of value'], ['brokerageMax', 'Brokerage cap per order ₹'], ['sttPct', 'STT % (buy and sell)'], ['exchangePct', 'Exchange charge %'], ['stampBuyPct', 'Stamp duty % (buy)'], ['gstPct', 'GST % on fees'], ['slippageBps', 'Slippage (basis points, 1 = 0.01%)']].map(([k, l]) => '<div><label for="co-' + k + '">' + E(l) + '</label><input id="co-' + k + '" data-cost="' + k + '" type="number" step="any" value="' + c[k] + '"></div>').join('') +
      '</div><div class="row" style="margin-top:.6rem"><button id="co-save">Save charges</button><button class="ghost" id="co-reset">Reset to typical</button></div></details>' +
      '<details class="fold" style="margin-top:.8rem"><summary>Activity log <span class="muted">' + s.audit.length + ' entries</span></summary><ul class="small" style="max-height:240px;overflow:auto">' + s.audit.slice(-80).reverse().map(a => '<li><span class="muted">' + E(new Date(a.at).toLocaleString()) + '</span> ' + E(a.action) + ' ' + E(a.detail) + '</li>').join('') + '</ul></details></div></div>' +
      '<div class="card"><h3>Live trading</h3><p><b>Not available.</b> It needs a broker\'s official order API, a compliance review (SEBI, exchange and broker rules for automated orders) and your explicit authorisation. MarketLens stops at simulated paper trading.</p></div>';
    v.querySelectorAll('[data-imp]').forEach(b => b.onclick = () => pickBars(b.dataset.imp));
    v.querySelectorAll('[data-unimp]').forEach(b => b.onclick = () => act(() => { delete s.csvBars[b.dataset.unimp]; log('data.csv_remove', b.dataset.unimp); }, 'Back to sample prices for ' + b.dataset.unimp));
    $('se-save').onclick = () => act(() => {
      const n = id => +$(id).value;
      if (!(n('se-cash') >= 0) || !(n('se-cap') > 0) || !(n('se-risk') > 0 && n('se-risk') <= 10)) throw new Error('Cash and capital must be positive; risk between 0 and 10%');
      s.startCash = n('se-cash'); s.settings.capital = n('se-cap'); s.settings.riskPct = n('se-risk'); s.settings.limits = { stockPct: n('se-stock'), sectorPct: n('se-sector') }; log('settings.save', '');
    }, 'Saved');
    $('co-save').onclick = () => act(() => { v.querySelectorAll('[data-cost]').forEach(i => { const x = +i.value; if (!(x >= 0)) throw new Error('Charges cannot be negative'); c[i.dataset.cost] = x; }); log('settings.costs', JSON.stringify(c)); }, 'Charges saved');
    $('co-reset').onclick = () => act(() => { s.settings.costs = Object.assign({}, C.DEFAULT_COSTS); }, 'Charges reset');
  }

  /* ---------- the day-trading screens (daytrade.js) get the app's helpers through this ---------- */
  const dayCtx = { symbol: null, plan: null };
  // the day-trade steps (current stock, plan, stop and target choices, replay clock) survive a reload of this tab
  const DAY_KEY = 'marketlens.day.' + (LIVE ? 'live' : 'sample');
  function saveDay() {
    try { const d = window.MLDay && window.MLDay.state; sessionStorage.setItem(DAY_KEY, JSON.stringify({ day: dayCtx, clock: d && d.clock, entry: d && d.entry, trade: d && d.trade, seed: d && d.tm.seed, scanList: d && d.scan.list, scanCustom: d && d.scan.custom })); } catch (e) { /* storage blocked: the steps start fresh */ }
  }
  (function restoreDay() {
    try {
      const x = JSON.parse(sessionStorage.getItem(DAY_KEY) || 'null'), d = window.MLDay && window.MLDay.state; if (!x || !d) return;
      if (x.day) Object.assign(dayCtx, x.day);
      ['clock', 'entry', 'trade'].forEach(k => { if (x[k]) Object.assign(d[k], x[k]); });
      if (x.seed) d.tm.seed = x.seed; if (x.scanList) d.scan.list = x.scanList; if (x.scanCustom) d.scan.custom = x.scanCustom;
      if (dayCtx.symbol) { d.news.symbol = dayCtx.symbol; d.insiders.symbol = dayCtx.symbol; }
    } catch (e) { /* a bad copy is ignored */ }
  })();
  window.addEventListener('pagehide', saveDay); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDay(); });
  const ctx = {
    get s() { return s; }, C, T, L, E, LIVE, act, save, log, nextId, go, render, softRender, ask,
    priceOf, barsOf, lastBar, symbols, nameOf, sectorOf, srcTag, holdingsSyms, symOptions, kpi, lineChart, sigPct, sigMoney, money, pct, num, niceDate, SIM, tip, day: dayCtx,
    placeOrder: req => placeOrder(req), get view() { return view; },
    I, AL, ensureSymbol, openSymbol, setSymbol, quoteOf, ring, liveState, knownList,
    addPlanAlerts(plan) { const rules = AL.planAlerts(plan); s.priceAlerts = s.priceAlerts.filter(r => !rules.some(x => x.id === r.id)).concat(rules.map(r => AL.makeRule(r))); log('alert.plan', plan.symbol + ' stop ' + plan.stop + ' target ' + plan.target); save(); return rules; },
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-goto]'); if (!b) return; e.preventDefault();
    const sym = b.dataset.sym;
    // a stock with no prices loaded yet (a scanner hit, a mover, a search result) loads first, then opens there
    if (sym && sym !== C.INDEX.symbol && !barsOf(sym)) openSymbol(sym, {}, b.dataset.goto); else go(b.dataset.goto, { sym: sym || undefined });
  });

  /* ---------- data menu ---------- */
  function readFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(file); }); }
  let barsTarget = null;
  function pickBars(sym) { barsTarget = sym || null; $('in-bars').click(); }
  $('in-bars').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; $('data-menu').open = false; if (!f) return;
    const parsed = C.parseBarsCsv(await readFile(f));
    if (!parsed.bars.length) { FP.toast('No usable rows: ' + (parsed.errors[0] || 'empty file'), 7000); return; }
    const guess = barsTarget || (f.name.toUpperCase().match(/^[A-Z&]+/) || [''])[0];
    const r = await ask('Import daily prices', [{ id: 'symbol', label: 'Stock symbol (NSE)', value: guess, placeholder: 'e.g. RELIANCE' },
      { id: 'sector', label: 'Sector (for new stocks)', value: (C.meta(guess) || {}).sector || '' }],
    { ok: 'Import ' + parsed.bars.length + ' days', intro: E(parsed.bars.length + ' days from ' + niceDate(parsed.bars[0].d) + ' to ' + niceDate(parsed.bars[parsed.bars.length - 1].d) + '.') + (parsed.errors.length ? '<br><span class="warn">' + parsed.errors.length + ' rows skipped: ' + E(parsed.errors.slice(0, 3).join('; ')) + (parsed.errors.length > 3 ? '…' : '') + '</span>' : '') + '<br>These prices replace the sample for this stock everywhere.' });
    barsTarget = null;
    if (!r || !r.symbol) return;
    act(() => { const sym = r.symbol.toUpperCase().replace(/\.(NS|BO)$/, '').trim(); s.csvBars[sym] = { bars: parsed.bars, importedAt: C.now(), file: f.name, sector: r.sector || (C.meta(sym) || {}).sector || 'Unknown', name: nameOf(sym) }; log('data.csv_import', sym + ' ' + parsed.bars.length + ' days'); }, 'Prices imported. Screens now show "your CSV" for this stock.');
  };
  $('in-tx').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; $('data-menu').open = false; if (!f) return;
    const text = await readFile(f);
    const parsed = C.parseTransactionsCsv(text, { existing: s.transactions }), fresh0 = C.parseTransactionsCsv(text);
    if (!fresh0.rows.length) { FP.toast('No usable rows: ' + (fresh0.errors[0] || 'empty file'), 7000); return; }
    const unknown = [...new Set(fresh0.rows.map(r => r.symbol))].filter(x => !symbols().includes(x));
    const mode = await ask('Import transactions', [{ id: 'mode', label: 'What to do', type: 'select', value: 'add', options: [['add', 'Add ' + parsed.rows.length + ' new rows to my transactions'], ['replace', 'Replace all my transactions with these ' + fresh0.rows.length]] }],
      { ok: 'Import', intro: (parsed.duplicates ? '<span class="warn">' + parsed.duplicates + ' rows already in your transactions: skipped when adding.</span><br>' : '') + (parsed.errors.length ? '<span class="warn">' + parsed.errors.length + ' rows skipped: ' + E(parsed.errors.slice(0, 3).join('; ')) + '</span><br>' : '') + (unknown.length ? 'No prices yet for ' + E(unknown.join(', ')) + ': import their daily prices to value them.' : '') });
    if (!mode) return;
    const use = mode.mode === 'replace' ? fresh0 : parsed;
    act(() => { const next = (mode.mode === 'replace' ? [] : s.transactions).concat(use.rows); C.positionsFrom(next); s.transactions = next; log('tx.import', use.rows.length + ' rows ' + mode.mode + (use.duplicates ? ', ' + use.duplicates + ' duplicates skipped' : '') + (use.errors.length ? ', ' + use.errors.length + ' bad rows skipped' : '')); }, use.rows.length + ' transactions imported' + (use.duplicates ? ', ' + use.duplicates + ' duplicates skipped' : '') + (use.errors.length ? ', ' + use.errors.length + ' bad rows skipped' : ''));
  };
  document.querySelector('#data-menu .menu-list').addEventListener('click', async e => {
    const b = e.target.closest('button[data-cmd]'); if (!b) return; $('data-menu').open = false;
    const cmd = b.dataset.cmd, name = n => 'marketlens-' + n + '-' + C.today() + '.' + (n === 'backup' ? 'json' : 'csv');
    if (cmd === 'backup') FP.download(name('backup'), JSON.stringify(s, null, 1), 'application/json');
    if (cmd === 'csv-tx') FP.download(name('transactions'), C.toCsv(s.transactions), 'text/csv');
    if (cmd === 'csv-journal') FP.download(name('journal'), C.toCsv(s.journal.map(j => ({ date: j.date, symbol: j.symbol, side: j.side, simulated: j.simulated, reason: j.reason, followed_plan: j.followedPlan, feeling: j.feeling, lesson: j.lesson }))), 'text/csv');
    if (cmd === 'sample' && await FP.confirm('Replace everything in this browser with the sample investor?', { ok: 'Reload sample', danger: true })) { fresh(); labSel = null; labDraft = null; labRun = null; answers.length = 0; go('today'); FP.toast('Sample investor reloaded'); }
    if (cmd === 'empty' && await FP.confirm('Start with an empty portfolio, watchlist and journal? Sample prices stay available until you import your own.', { ok: 'Start fresh', danger: true })) {
      const b0 = SEED.build(); s = Object.assign(b0, { profile: { name: 'You', sample: false }, startCash: 0, watchlist: [], alerts: [], notifications: [], transactions: [], theses: [], plans: [], journal: [], strategies: [], paper: C.newPaper(1000000), audit: [] });
      upgrade(); log('workspace.fresh', ''); save(); labSel = null; labDraft = null; labRun = null; go('portfolio'); FP.toast('Empty. Add transactions or import your broker CSV (Data menu).', 6000);
    }
  });
  $('in-backup').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; $('data-menu').open = false; if (!f) return;
    try {
      const x = JSON.parse(await readFile(f));
      if (!x || x.v !== 1 || !Array.isArray(x.transactions) || !x.paper) throw new Error('not a MarketLens backup');
      if (!await FP.confirm('Replace everything here with ' + f.name + '?', { ok: 'Restore', danger: true })) return;
      s = x; upgrade(); save(); go('today'); FP.toast('Backup restored');
    } catch (err) { FP.toast('Could not restore: ' + err.message, 5000); }
  };

  AI.mountSettings(() => render());
  FP.help({ key: 'marketlens', title: 'How MarketLens works', steps: [
    'Today is your briefing after each close: what needs you, how the market moved, and what is coming up.',
    'Research a stock, write down why you own it (a thesis), and MarketLens flags when new numbers disagree.',
    'Practise before you risk money: Plan a trade sizes it so a wrong call stays small, the Strategy lab tests rules on past prices, and Paper trading uses pretend money.'],
    note: 'Prices marked SAMPLE are generated, not real. This is a research and practice tool, not investment advice.', inline: 'main.main' });
  $('mode-switch').textContent = LIVE ? 'Use SAMPLE data instead' : L.forced ? 'Use live data' : 'Try live data again';
  $('mode-switch').href = LIVE ? '?data=sample' + location.hash : location.pathname + location.hash;
  window.__ml = { get state() { return s; }, answer, go, openSymbol, get mode() { return L.mode; }, live: L };
  const h = location.hash.slice(1);
  go(VIEWS.includes(h) ? h : 'today');
  /* ---------- live refresh: every 30 s while NSE trades (pre-open to the closing auction), on return to the tab, and on demand ---------- */
  const REFRESH_MS = 30000;
  async function refreshNow(manual) {
    if (!LIVE || refreshing) return;
    refreshing = true; renderStatus();
    const syms = [...new Set(s.watchlist.concat(holdingsSyms(), s.recent.slice(0, 6), symbols(), s.priceAlerts.map(r => r.symbol).filter(Boolean)))].filter(x => x && x !== C.INDEX.symbol && !s.csvBars[x] && L.bars[x]);
    try { await L.refresh(syms.slice(0, 110).concat([C.INDEX.symbol])); if (manual) FP.toast('Prices updated: as of ' + L.istHHMM(L.priceTime())); }
    catch (e) { if (manual) FP.toast('Could not update prices: ' + e.message + ' Showing the last good prices.', 6000); }
    refreshing = false; nextRefreshAt = Date.now() + REFRESH_MS;
    Object.keys(intraCache).forEach(k => { if (!intraCache[k].loading) intraCache[k].at = 0; });
    if (view === 'markets' || view === 'today') loadMarket(true);
    softRender();
  }
  if (LIVE) {
    const tick = () => { const st = liveState(); if ((st.open || st.key === 'stale') && !document.hidden && Date.now() >= nextRefreshAt) refreshNow(false); else { checkPriceAlerts(); renderStatus(); } };
    nextRefreshAt = Date.now() + REFRESH_MS;
    setInterval(tick, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && liveState().open && Date.now() - (L.status.lastOk || 0) > REFRESH_MS) refreshNow(false); });
    // a holiday or weekend page opened long after the close still checks once that it has the final close
    const ms0 = T.marketStatus(new Date(), { extraHolidays: L.holidays });
    if (!liveState().open && L.priceTime() && ms0.lastSession && L.priceTime().slice(0, 10) < ms0.lastSession) refreshNow(false);
  } else {
    setInterval(() => { checkPriceAlerts(); }, 30000);
    if (!L.forced && location.protocol !== 'file:') { const probe = () => L.probe().then(ok => { if (ok && !liveBack) { liveBack = true; renderHeader(); } }); setTimeout(probe, 20000); setInterval(probe, 120000); }
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-refresh]')) { refreshNow(true); return; }
    if (e.target.closest('[data-retry-live]')) { location.href = location.pathname + location.hash; return; }
    if (e.target.closest('[data-open-cmdk]')) { openCmdk(); return; }
    if (e.target.closest('[data-cmd-empty]')) { const b = document.querySelector('#data-menu [data-cmd=empty]'); if (b) b.click(); }
  });
  $('live-pill').onclick = () => { if (LIVE) refreshNow(true); else go('settings'); };
})();
