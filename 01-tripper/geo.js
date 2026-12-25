/* Geometry helpers for route following: metre-accurate distances along a polyline. */
(function () {
  const R = 6371008.8;
  const rad = d => d * Math.PI / 180;
  function haversine(a, b) { // [lat, lon]
    const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  /** cumulative distance (m) at each vertex */
  function cumulative(line) { const c = [0]; for (let i = 1; i < line.length; i++) c.push(c[i - 1] + haversine(line[i - 1], line[i])); return c; }
  /** point at distance d along the line */
  function pointAt(line, cum, d) {
    if (d <= 0) return { p: line[0], i: 0 };
    for (let i = 1; i < line.length; i++) {
      if (cum[i] >= d) { const t = (d - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]); return { p: [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t], i }; }
    }
    return { p: line[line.length - 1], i: line.length - 1 };
  }
  /** project a GPS fix onto the line, returns distance along the line (m) and offset from it (m) */
  function project(line, cum, p) {
    let best = { d: 0, off: Infinity };
    const kx = Math.cos(rad(p[0])) * 111320, ky = 110540; // local equirectangular metres per degree
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1][1] * kx, ay = line[i - 1][0] * ky, bx = line[i][1] * kx, by = line[i][0] * ky, px = p[1] * kx, py = p[0] * ky;
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2));
      const off = Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
      if (off < best.off) best = { d: cum[i - 1] + t * (cum[i] - cum[i - 1]), off };
    }
    return best;
  }
  function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : (m >= 100 ? Math.round(m / 10) * 10 : Math.round(m)) + ' m'; }
  /** distance for voice prompts: rounded the way a person says it ("400 metres", "1.5 kilometres") */
  function spokenDist(m) {
    if (m >= 950) { const km = Math.round(m / 100) / 10; return (km % 1 ? km.toFixed(1) : km.toFixed(0)) + (km === 1 ? ' kilometre' : ' kilometres'); }
    const r = m >= 300 ? Math.round(m / 100) * 100 : Math.max(50, Math.round(m / 50) * 50);
    return r + ' metres';
  }
  /**
   * The manoeuvre right after step i when it comes soon after (two turns close together), else null.
   * Steps carry `at` = metres along the route. Navigation apps show it as "then turn left".
   */
  function thenStep(steps, i, gap = 150) {
    const a = steps[i], b = steps[i + 1];
    if (!a || !b || a.type === 'arrive' || b.type === 'depart') return null;
    return b.at - a.at <= gap ? b : null;
  }
  /** short pod label for a step: "left", "slight right", "exit 2", "arrive" */
  function shortTurn(s) {
    if (!s) return '';
    if (s.type === 'arrive') return 'arrive';
    if (s.type === 'roundabout' || s.type === 'rotary') return 'roundabout' + (s.exit ? ' exit ' + s.exit : '');
    if (s.mod === 'uturn') return 'U-turn';
    return s.mod || 'straight';
  }
  /**
   * Coordinates typed or left in a search box ("18.52, 73.85", "Dropped pin 18.52024, 73.85653") as [lat, lon],
   * so they never go to the place search (which cannot find "Dropped pin ..."). Null when the text is not coordinates.
   */
  function parseLatLon(q) {
    const m = String(q || '').trim().match(/^(?:dropped pin\s*)?(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/i);
    if (!m) return null;
    const lat = +m[1], lon = +m[2];
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  }
  const api = { parseLatLon, haversine, bearing, cumulative, pointAt, project, fmtDist, spokenDist, thenStep, shortTurn };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.Geo = api;
})();
