/* Music Room core: no DOM, no network. Used by the page (window.MusicRoom), the bridge and the unit tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MusicRoom = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---- timed lyrics (LRC) ---- */
  // "[01:02.34]line" or "[01:02:34]" or several stamps on one line; [offset:+250] shifts every line (ms).
  function parseLrc(text) {
    if (!text) return [];
    let offset = 0;
    const out = [];
    for (const raw of String(text).replace(/\r/g, '').split('\n')) {
      const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
      if (off) { offset = +off[1]; continue; }
      const stamps = [];
      let rest = raw, m;
      const re = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
      while ((m = rest.match(re))) {
        const frac = m[3] ? +(m[3] + '00').slice(0, 3) : 0;
        stamps.push((+m[1]) * 60000 + (+m[2]) * 1000 + frac);
        rest = rest.slice(m[0].length);
      }
      if (!stamps.length) continue;   // metadata like [ar:...] or plain text
      const line = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();   // drop word-level stamps
      for (const t of stamps) out.push({ t: Math.max(0, t - offset), text: line });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  function plainLines(text) {
    return String(text || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean).map(text => ({ t: null, text }));
  }

  // Index of the line being sung at `ms` (-1 before the first line). Binary search.
  function currentIndex(lines, ms) {
    let lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].t <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // Unsynced lyrics: move through them evenly over the song, skipping the first and last 8%.
  function plainIndex(count, ms, durMs) {
    if (!count || !durMs) return -1;
    const a = durMs * 0.08, b = durMs * 0.92;
    if (ms < a) return -1;
    return Math.min(count - 1, Math.floor(((ms - a) / Math.max(1, b - a)) * count));
  }

  /* ---- playback clock ---- */
  // Windows gives a position and the time it was taken; while playing, add the time since then.
  function livePosition(np, now) {
    if (!np) return 0;
    const dur = Math.max(0, (np.endMs || 0) - (np.startMs || 0));
    let pos = Math.max(0, (np.posMs || 0) - (np.startMs || 0));
    if (np.status === 'Playing' && np.updatedAt > 0) pos += Math.max(0, now - np.updatedAt);
    return dur > 0 ? Math.min(pos, dur) : pos;
  }

  // A smooth song clock. Players such as Apple Music report the position in whole seconds, rounded down,
  // about once a second, so each reading is 0-1 s behind the truth and never ahead. The clock runs on its own
  // and only ever moves forward to a newer reading. For the first 4 s after a new song, a pause or a seek it
  // follows every reading (Apple Music's first readings jump about while it settles); after that a jump back
  // of more than 1.6 s needs two readings in a row before it counts as a seek.
  const SETTLE_MS = 4000;
  function smoothClock(clock, sample, now, playing, key) {
    const fresh = () => ({ base: sample, at: now, playing: !!playing, key, since: now, behind: 0 });
    if (!clock || clock.key !== key || clock.playing !== !!playing) return fresh();
    if (now - (clock.since ?? -Infinity) < SETTLE_MS) return { ...clock, base: sample, at: now, behind: 0 };
    const est = clock.base + (clock.playing ? now - clock.at : 0);
    const err = sample - est;
    if (err > 1500) return fresh();                                              // seek forward
    if (err < -1600) return clock.behind ? fresh() : { ...clock, behind: 1 };    // seek back, once confirmed
    if (err > 0) return { ...clock, base: sample, at: now, behind: 0 };          // a fresher reading: catch up
    return clock.behind ? { ...clock, behind: 0 } : clock;                       // an older, rounded-down reading
  }
  // The song clock for one reading. Apple Music and iTunes report whole seconds, rounded down, so they go
  // through smoothClock. Every other player (Spotify, browsers) reports the exact position with the time it
  // was taken, only when something changes (a new song, play/pause, a seek): each new report is the truth,
  // in either direction, so a seek back or forward lines up at once.
  const ROUNDED = /^(Apple Music|iTunes)$/;
  const XFADE_MS = 2500, XFADE_MIN = 5000;   // within 2.5 s of the old song's clock, and past its first 5 s
  function syncClock(clock, np, now, key, app) {
    const playing = np.status === 'Playing', sample = livePosition(np, now);
    if (ROUNDED.test(app || '')) return smoothClock(clock, sample, now, playing, key);
    const stamp = np.posMs + '|' + np.updatedAt;
    if (clock && clock.key === key && clock.playing === playing && clock.stamp === stamp) return clock;   // the same report again
    // Crossfade: when songs blend, browsers switch to the new song's title while the position still counts
    // on from the old song (seen in Brave, Dec 30 2026), and send nothing more. Time the new song from the
    // switch instead, and ignore reports that only continue the old song; any other report (a seek) counts.
    const raw = Math.max(0, (np.posMs || 0) - (np.startMs || 0)) + (playing && np.updatedAt > 0 ? Math.max(0, now - np.updatedAt) : 0);   // not capped at the new song's length
    if (clock && clock.xfade && clock.key === key) {
      const old = clock.xfade.pos + (clock.playing ? now - clock.xfade.at : 0);
      if (Math.abs(raw - old) < XFADE_MS) return { ...clock, stamp, playing, base: clockAt(clock, now), at: now, xfade: { pos: raw, at: now } };
    } else if (clock && clock.key !== key && clock.playing && playing) {
      // the old song's own clock, or, after an earlier blend, the browser's timeline that still runs on
      const own = clockAt(clock, now), line = clock.xfade ? clock.xfade.pos + (now - clock.xfade.at) : own;
      if (raw > XFADE_MIN && (Math.abs(raw - own) < XFADE_MS || Math.abs(raw - line) < XFADE_MS)) return { base: 0, at: now, playing, key, since: now, behind: 0, stamp, xfade: { pos: raw, at: now } };
    }
    return { base: sample, at: now, playing, key, since: now, behind: 0, stamp };
  }
  // How far a player's reported position runs behind what you hear (+) or ahead of it (-).
  // Apple Music for Windows reports about 1 s behind once a song has settled (measured Dec 2026).
  // Browsers report a position that runs about 0.5 s behind the sound: by ear in Brave on this PC the lyrics
  // were half a second late, fixed by moving them 0.5 s earlier (Dec 30 2026).
  const BROWSERS = /^(Brave|Chrome|Edge|Firefox)$/;
  function playerLag(app) { return app === 'Apple Music' ? 1000 : BROWSERS.test(app || '') ? 500 : 0; }
  function clockAt(clock, now) { return clock ? clock.base + (clock.playing ? now - clock.at : 0) : 0; }

  /* ---- song info ---- */
  const APPS = [
    [/spotify/i, 'Spotify'],
    [/applemusic/i, 'Apple Music'],
    [/itunes/i, 'iTunes'],
    [/msedge/i, 'Edge'],
    [/brave/i, 'Brave'],
    [/chrome/i, 'Chrome'],
    [/firefox/i, 'Firefox'],
    [/zune|media ?player/i, 'Media Player'],
  ];
  function appLabel(id) {
    for (const [re, name] of APPS) if (re.test(id || '')) return name;
    return id ? String(id).split(/[!\\/]/).pop().replace(/\.exe$/i, '') : '';
  }

  // Apple Music for Windows reports the artist as "Artist — Album" and leaves the album empty.
  function cleanMeta(np) {
    let title = (np.title || '').trim(), artist = (np.artist || '').trim(), album = (np.album || '').trim();
    const split = artist.split(/\s+[—–]\s+/);
    if (split.length >= 2 && (!album || album === split.slice(1).join(' — '))) {
      artist = split[0].trim(); album = split.slice(1).join(' — ').trim();
    }
    if (!artist && np.albumArtist) artist = np.albumArtist.trim();
    return { title, artist, album, app: appLabel(np.app), durMs: Math.max(0, (np.endMs || 0) - (np.startMs || 0)) };
  }

  // A plainer title for the lyrics search: no "(Remastered 2011)", "- Live", "[Explicit]" or "feat."
  function searchTitle(title) {
    return String(title || '')
      .replace(/\s*[([][^)\]]*(remaster|live|version|edit|explicit|mono|stereo|deluxe|bonus|original|feat\.?|ft\.|with )[^)\]]*[)\]]/gi, '')
      .replace(/\s+-\s+.*(remaster|live|version|edit|mix|mono|stereo|original).*$/i, '')
      .replace(/\s+(feat\.?|ft\.)\s+.*$/i, '')
      .trim();
  }
  function mainArtist(artist) {
    return String(artist || '').split(/\s*(?:,|&| x | and |feat\.?|ft\.)\s*/i)[0].trim();
  }

  function trackKey(m) { return [m.title, m.artist, m.album].join('|').toLowerCase(); }

  // Pick the best LRCLIB result: closest duration (within 4 s if we know it), synced lyrics preferred.
  function pickLyrics(results, meta) {
    if (!Array.isArray(results) || !results.length) return null;
    const want = meta.durMs ? meta.durMs / 1000 : 0;
    const t = searchTitle(meta.title).toLowerCase();
    const scored = results
      .filter(r => r && (r.syncedLyrics || r.plainLyrics || r.instrumental))
      .filter(r => !(want && r.duration) || Math.abs(r.duration - want) <= 10)   // further off is another recording
      .map(r => {
        const dd = want && r.duration ? Math.abs(r.duration - want) : 0;
        let score = 0;
        if (r.syncedLyrics) score += 3;
        if (want && r.duration) score += dd <= 2 ? 3 : dd <= 4 ? 1 : -5;
        if (searchTitle(r.trackName || r.name || '').toLowerCase() === t) score += 2;
        return { r, score };
      })
      .sort((a, b) => b.score - a.score);
    const titled = (r) => searchTitle(r.trackName || r.name || '').toLowerCase() === t;
    // the right title first; another title only when no result has the right one at all
    const pool = results.some(r => r && titled(r)) ? scored.filter(s => titled(s.r)) : scored;
    if (pool.length && pool[0].score > -3) return pool[0].r;
    // Browsers sometimes report a wrong length (Brave said 6:58 for a 4:21 song after a crossfade). Only for
    // them, and only when at least two LRCLIB entries of the same title agree on one length, take that one.
    if (!want || !/^(Brave|Chrome|Edge|Firefox)$/.test(meta.app || '')) return null;
    const same = results.filter(r => r && (r.syncedLyrics || r.plainLyrics) && titled(r));
    const votes = {}; same.forEach(r => { const d = Math.round(r.duration || 0); votes[d] = (votes[d] || 0) + 1; });
    const common = +Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
    if (!same.length || (votes[common] || 0) < 2) return null;
    return same.filter(r => Math.abs((r.duration || 0) - common) <= 2).sort((a, b) => !!b.syncedLyrics - !!a.syncedLyrics)[0];
  }

  function lyricsFromRecord(r) {
    if (!r) return { kind: 'none', lines: [] };
    if (r.instrumental) return { kind: 'instrumental', lines: [] };
    const synced = parseLrc(r.syncedLyrics);
    if (synced.length) return { kind: 'synced', lines: synced };
    const plain = plainLines(r.plainLyrics);
    return plain.length ? { kind: 'plain', lines: plain } : { kind: 'none', lines: [] };
  }

  /* ---- colour from the cover ---- */
  // rgba pixel array -> a lively average colour [r, g, b], ignoring near-black and near-white pixels.
  function accentFrom(data) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 16) {
      const R = data[i], G = data[i + 1], B = data[i + 2];
      const max = Math.max(R, G, B), min = Math.min(R, G, B);
      if (max < 40 || min > 225) continue;
      const w = 1 + (max - min) / 64;   // favour saturated pixels
      r += R * w; g += G * w; b += B * w; n += w;
    }
    if (!n) return [214, 160, 92];
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  }

  /* ---- demo song (original lyrics, made up for this app) ---- */
  const DEMO = {
    title: 'Paper Lanterns', artist: 'The Night Desk', album: 'Demo Sessions', app: 'Demo', durMs: 72000,
    lrc: [
      '[00:03.00]Paper lanterns on the balcony',
      '[00:08.00]the city hums a song it never wrote',
      '[00:13.00]you left the kettle singing',
      '[00:17.50]and a record turning slow',
      '[00:22.00]',
      '[00:25.00]stay a little longer',
      '[00:29.00]the night is not in a hurry',
      '[00:33.50]count the cars like falling stars',
      '[00:38.00]and let the morning worry',
      '[00:43.00]',
      '[00:46.00]paper lanterns, paper lanterns',
      '[00:51.00]holding all the light we need',
      '[00:56.00]paper lanterns, paper lanterns',
      '[01:01.00]one more song, then we can sleep',
    ].join('\n'),
  };

  function fmtTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  return { parseLrc, plainLines, currentIndex, plainIndex, livePosition, smoothClock, syncClock, clockAt, playerLag, appLabel, cleanMeta, searchTitle, mainArtist, trackKey, pickLyrics, lyricsFromRecord, accentFrom, DEMO, fmtTime };
});
