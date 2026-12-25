/* Coin Runner: a small endless runner on canvas. Returns {coins, seconds, jumps}. */
window.CoinRunner = (function () {
  let running = false, lastIdle = null;
  // colours follow the site theme (shared/theme.js): a night track or a daylight one
  const PAL = {
    dark:  { sky: '#0a0c12', ground: '#1c2030', dash: '#2a3042', runner: '#7c9cff', eye: '#0a0c12', box: '#ff6b6b', coin: '#ffcc33', coinMark: '#b38600', text: '#e8eaf0', sub: '#a8b0c4' },
    light: { sky: '#f3f5fb', ground: '#e2e6f0', dash: '#c9cfdd', runner: '#4c6ef5', eye: '#14161c', box: '#e5484d', coin: '#f2b705', coinMark: '#9a6b00', text: '#14161c', sub: '#4f5869' },
  };
  const pal = () => PAL[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
  window.addEventListener('themechange', () => { if (!running && lastIdle) idle(lastIdle[0], lastIdle[1]); });
  function start(canvas, onEnd) {
    if (running) return;
    running = true; lastIdle = null;
    const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, GROUND = H - 30;
    const p = { x: 70, y: GROUND - 34, w: 30, h: 34, vy: 0, onGround: true };
    let obstacles = [], coins = [], particles = [];
    let speed = 5, dist = 0, collected = 0, jumps = 0, t0 = performance.now(), last = t0, spawnIn = 60, coinIn = 40, dead = false;

    const jump = e => {
      if (e && e.type === 'keydown' && !['Space', 'ArrowUp', 'KeyW'].includes(e.code)) return;
      // typing in a box (the shop search) must not jump, or lose its spaces
      if (e && e.type === 'keydown' && e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
      // the game is not on screen (another tab): leave the keys alone
      if (e && e.type === 'keydown' && !canvas.offsetParent) return;
      if (e) e.preventDefault();
      if (p.onGround) { p.vy = -11.5; p.onGround = false; jumps++; }
    };
    window.addEventListener('keydown', jump);
    canvas.addEventListener('pointerdown', jump);

    function frame(now) {
      const dt = Math.min(2, (now - last) / 16.67); last = now;
      // physics
      p.vy += 0.6 * dt; p.y += p.vy * dt;
      if (p.y >= GROUND - p.h) { p.y = GROUND - p.h; p.vy = 0; p.onGround = true; }
      speed = 5 + Math.min(7, dist / 1500);
      dist += speed * dt;
      if ((spawnIn -= dt) <= 0) {
        const tall = Math.random() < 0.3;
        obstacles.push({ x: W + 10, w: tall ? 22 : 30, h: tall ? 46 : 26 });
        spawnIn = 55 + Math.random() * 70 - Math.min(30, dist / 400);
      }
      if ((coinIn -= dt) <= 0) {
        const high = Math.random() < 0.5;
        const n = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) coins.push({ x: W + 10 + i * 28, y: high ? GROUND - 95 : GROUND - 22, r: 9 });
        coinIn = 45 + Math.random() * 60;
      }
      obstacles.forEach(o => { o.x -= speed * dt; });
      coins.forEach(c => { c.x -= speed * dt; });
      obstacles = obstacles.filter(o => o.x + o.w > -10);
      coins = coins.filter(c => c.x > -20 && !c.got);
      // collisions (slightly forgiving hitbox)
      for (const o of obstacles) {
        if (p.x + 4 < o.x + o.w && p.x + p.w - 4 > o.x && p.y + p.h > GROUND - o.h + 4) dead = true;
      }
      for (const c of coins) {
        const cx = Math.max(p.x, Math.min(c.x, p.x + p.w)), cy = Math.max(p.y, Math.min(c.y, p.y + p.h));
        if ((cx - c.x) ** 2 + (cy - c.y) ** 2 < c.r * c.r) { c.got = true; collected++; for (let i = 0; i < 6; i++) particles.push({ x: c.x, y: c.y, vx: Math.random() * 4 - 2, vy: -Math.random() * 3, life: 20 }); }
      }
      particles.forEach(q => { q.x += q.vx; q.y += q.vy; q.vy += 0.2; q.life--; });
      particles = particles.filter(q => q.life > 0);

      // draw
      const c0 = pal();
      g.fillStyle = c0.sky; g.fillRect(0, 0, W, H);
      g.fillStyle = c0.ground; g.fillRect(0, GROUND, W, H - GROUND);
      g.strokeStyle = c0.dash; g.beginPath();
      for (let x = -(dist % 40); x < W; x += 40) { g.moveTo(x, GROUND + 10); g.lineTo(x + 18, GROUND + 10); }
      g.stroke();
      g.fillStyle = c0.runner; roundRect(g, p.x, p.y, p.w, p.h, 7); g.fill();
      g.fillStyle = c0.eye; g.fillRect(p.x + 18, p.y + 9, 5, 5);
      g.fillStyle = c0.box; obstacles.forEach(o => { roundRect(g, o.x, GROUND - o.h, o.w, o.h, 4); g.fill(); });
      coins.forEach(c => { g.beginPath(); g.arc(c.x, c.y, c.r, 0, 7); g.fillStyle = c0.coin; g.fill(); g.fillStyle = c0.coinMark; g.fillRect(c.x - 1.5, c.y - 5, 3, 10); });
      g.fillStyle = c0.coin; particles.forEach(q => g.fillRect(q.x, q.y, 3, 3));
      g.fillStyle = c0.text; g.font = '700 16px Segoe UI, sans-serif';
      g.fillText('Coins ' + collected, 12, 24); g.fillText(Math.round(dist / 10) + ' m', W - 80, 24);

      if (dead) return end();
      requestAnimationFrame(frame);
    }
    function end() {
      running = false;
      window.removeEventListener('keydown', jump);
      canvas.removeEventListener('pointerdown', jump);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff'; g.font = '800 28px Segoe UI, sans-serif'; g.textAlign = 'center';
      g.fillText('Bonk! ' + collected + ' coins', W / 2, H / 2); g.textAlign = 'left';
      onEnd({ coins: collected, seconds: (performance.now() - t0) / 1000, jumps, meters: Math.round(dist / 10) });
    }
    requestAnimationFrame(frame);
  }
  /** The screen before a run: ground, the runner and how to play, so the canvas is never a black box. */
  function idle(canvas, best) {
    if (running) return;
    lastIdle = [canvas, best];
    const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, GROUND = H - 30, c0 = pal();
    g.fillStyle = c0.sky; g.fillRect(0, 0, W, H);
    g.fillStyle = c0.ground; g.fillRect(0, GROUND, W, H - GROUND);
    g.fillStyle = c0.runner; roundRect(g, 70, GROUND - 34, 30, 34, 7); g.fill();
    g.fillStyle = c0.eye; g.fillRect(88, GROUND - 25, 5, 5);
    g.fillStyle = c0.coin; [0, 1, 2].forEach(i => { g.beginPath(); g.arc(200 + i * 28, GROUND - 22, 9, 0, 7); g.fill(); });
    g.fillStyle = c0.box; roundRect(g, 330, GROUND - 26, 30, 26, 4); g.fill();
    g.fillStyle = c0.text; g.textAlign = 'center'; g.font = '800 22px Segoe UI, sans-serif'; g.fillText('Press Play', W / 2, 60);
    g.font = '15px Segoe UI, sans-serif'; g.fillStyle = c0.sub; g.fillText('Space, Up or tap to jump. Grab coins, dodge the red boxes.', W / 2, 88);
    if (best) g.fillText('Best run: ' + best + ' coins', W / 2, 112);
    g.textAlign = 'left';
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  return { start, idle, get running() { return running; } };
})();
