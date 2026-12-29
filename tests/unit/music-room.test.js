// Music Room: timed-lyrics parsing, the playback clock, Apple Music's song info and lyrics matching.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../18-music-room/core.js');

test('parseLrc: stamps, several stamps on a line, offset, metadata and word stamps', () => {
  const lines = R.parseLrc([
    '[ar:Someone]', '[offset:+500]',
    '[00:01.50]first line',
    '[00:10.00][00:20.25]chorus <00:20.50>with <00:21.00>words',
    '[01:02:3]third format',
    'no stamp here',
    '[00:05.00]',
  ].join('\r\n'));
  assert.deepEqual(lines.map(l => l.t), [1000, 4500, 9500, 19750, 61800]);
  assert.equal(lines[2].text, 'chorus with words');
  assert.equal(lines[1].text, '', 'an empty stamped line is a pause');
  assert.equal(lines[4].text, 'third format');
  assert.deepEqual(R.parseLrc(''), []);
});

test('currentIndex: the line being sung, -1 before the first', () => {
  const lines = R.parseLrc(R.DEMO.lrc);
  assert.equal(R.currentIndex(lines, 0), -1);
  assert.equal(R.currentIndex(lines, 3000), 0);
  assert.equal(R.currentIndex(lines, 7999), 0);
  assert.equal(R.currentIndex(lines, 8000), 1);
  assert.equal(lines[R.currentIndex(lines, 30000)].text, 'the night is not in a hurry');
  assert.equal(R.currentIndex(lines, 999999), lines.length - 1);
});

test('plainIndex: unsynced lyrics move evenly through the middle of the song', () => {
  assert.equal(R.plainIndex(10, 1000, 100000), -1);
  assert.equal(R.plainIndex(10, 8000, 100000), 0);
  assert.equal(R.plainIndex(10, 50000, 100000), 5);
  assert.equal(R.plainIndex(10, 99000, 100000), 9);
  assert.equal(R.plainIndex(0, 5000, 100000), -1);
});

test('livePosition: adds the time since Windows took the reading, only while playing, capped at the end', () => {
  const np = { posMs: 10000, startMs: 0, endMs: 200000, updatedAt: 1000, status: 'Playing' };
  assert.equal(R.livePosition(np, 4000), 13000);
  assert.equal(R.livePosition({ ...np, status: 'Paused' }, 4000), 10000);
  assert.equal(R.livePosition({ ...np, posMs: 199000 }, 9000), 200000);
  assert.equal(R.livePosition(null, 5), 0);
});

test('cleanMeta: Apple Music puts "Artist — Album" in the artist field', () => {
  const m = R.cleanMeta({ app: 'AppleInc.AppleMusicWin_nzyj5cx40ttqa!App', title: 'Night Drive', artist: 'The Example Band — Long Roads', album: '', startMs: 0, endMs: 215000 });
  assert.deepEqual(m, { title: 'Night Drive', artist: 'The Example Band', album: 'Long Roads', app: 'Apple Music', durMs: 215000 });
  const s = R.cleanMeta({ app: 'Spotify.exe', title: 'Night Drive', artist: 'The Example Band', album: 'Long Roads', endMs: 0 });
  assert.equal(s.app, 'Spotify'); assert.equal(s.artist, 'The Example Band'); assert.equal(s.durMs, 0);
  const hyphenated = R.cleanMeta({ app: 'Spotify.exe', title: 'x', artist: 'Jean-Luc', album: 'y' });
  assert.equal(hyphenated.artist, 'Jean-Luc', 'a plain hyphen is not a separator');
});

test('appLabel: names the player', () => {
  assert.equal(R.appLabel('Spotify.exe'), 'Spotify');
  assert.equal(R.appLabel('AppleInc.AppleMusicWin_nzyj5cx40ttqa!App'), 'Apple Music');
  assert.equal(R.appLabel('C:\\Program Files\\iTunes\\iTunes.exe'), 'iTunes');
  assert.equal(R.appLabel('MSEdge.127.0.0.1_x'), 'Edge');
  assert.equal(R.appLabel('Brave.exe'), 'Brave');
  assert.equal(R.appLabel('BraveSoftware.Brave-Browser.chrome'), 'Brave');
  assert.equal(R.appLabel('Chrome'), 'Chrome');
  assert.equal(R.appLabel('Foobar2000.exe'), 'Foobar2000');
  assert.equal(R.appLabel(''), '');
});

test('searchTitle and mainArtist: plainer keys for the lyrics search', () => {
  assert.equal(R.searchTitle('Night Drive (Remastered 2011)'), 'Night Drive');
  assert.equal(R.searchTitle('Night Drive - 2009 Remaster'), 'Night Drive');
  assert.equal(R.searchTitle('Night Drive (feat. Someone)'), 'Night Drive');
  assert.equal(R.searchTitle('Night Drive [Explicit]'), 'Night Drive');
  assert.equal(R.searchTitle('Love (Song)'), 'Love (Song)', 'ordinary brackets stay');
  assert.equal(R.mainArtist('A & B'), 'A');
  assert.equal(R.mainArtist('A feat. B'), 'A');
  assert.equal(R.mainArtist('A, B'), 'A');
});

test('pickLyrics: closest duration wins, synced preferred, far-off durations rejected', () => {
  const meta = { title: 'Night Drive', artist: 'X', durMs: 200000 };
  const a = { trackName: 'Night Drive', duration: 260, syncedLyrics: '[00:01.00]a' };
  const b = { trackName: 'Night Drive', duration: 201, plainLyrics: 'b' };
  const c = { trackName: 'Night Drive', duration: 199.5, syncedLyrics: '[00:01.00]c' };
  assert.equal(R.pickLyrics([a, b, c], meta), c);
  assert.equal(R.pickLyrics([a], meta), null, 'a minute off is a different recording');
  assert.equal(R.pickLyrics([a], { ...meta, durMs: 0 }), a, 'no duration known: take it');
  assert.equal(R.pickLyrics([], meta), null);
});

test('lyricsFromRecord: synced, plain, instrumental, none', () => {
  assert.equal(R.lyricsFromRecord({ syncedLyrics: '[00:01.00]x' }).kind, 'synced');
  assert.equal(R.lyricsFromRecord({ plainLyrics: 'x\n\ny' }).lines.length, 2);
  assert.equal(R.lyricsFromRecord({ instrumental: true }).kind, 'instrumental');
  assert.equal(R.lyricsFromRecord(null).kind, 'none');
});

test('accentFrom: ignores black and white, defaults to warm amber', () => {
  const px = (r, g, b) => [r, g, b, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];   // one sampled pixel in every 4
  assert.deepEqual(R.accentFrom([...px(0, 0, 0), ...px(255, 255, 255)]), [214, 160, 92]);
  assert.deepEqual(R.accentFrom([...px(200, 40, 40), ...px(0, 0, 0)]), [200, 40, 40]);
});

test('fmtTime', () => {
  assert.equal(R.fmtTime(0), '0:00');
  assert.equal(R.fmtTime(65400), '1:05');
  assert.equal(R.fmtTime(-5), '0:00');
});

test('smoothClock follows the freshest whole-second reading and ignores older rounded-down ones', () => {
  // Apple Music style: readings are floor(seconds) at each tick; start after the 4 s settling time
  let c = R.smoothClock(null, 6000, 0, true, 'a');
  c = R.smoothClock(c, 10000, 4000, true, 'a');
  assert.equal(R.clockAt(c, 4000), 10000);
  c = R.smoothClock(c, 11000 + 50, 4450, true, 'a');   // tick to 11 s arrives 50 ms late: catch up
  assert.equal(R.clockAt(c, 4450), 11050);
  const before = R.clockAt(c, 4900);
  c = R.smoothClock(c, 11000 + 300, 4900, true, 'a');  // an older reading of the same second: keep running
  assert.equal(R.clockAt(c, 4900), before);
  assert.ok(R.clockAt(c, 5900) > R.clockAt(c, 4900));
});

test('smoothClock follows every reading while a song settles, and needs two readings to seek back', () => {
  let c = R.smoothClock(null, 0, 0, true, 'a');
  c = R.smoothClock(c, 0, 2000, true, 'a');            // settling: an older reading still counts
  assert.equal(R.clockAt(c, 2000), 0);
  c = R.smoothClock(c, 3000, 5000, true, 'a');         // settled
  c = R.smoothClock(c, 6000 - 1800, 8000, true, 'a');  // one stray reading 1.8 s behind: ignored
  assert.equal(R.clockAt(c, 8000), 6000);
  c = R.smoothClock(c, 6500 - 1800, 8500, true, 'a');  // a second one in a row: a seek back
  assert.equal(R.clockAt(c, 8500), 4700);
});

test('playerLag: Apple Music about a second behind, browsers half a second', () => {
  assert.equal(R.playerLag('Apple Music'), 1000);
  assert.equal(R.playerLag('Brave'), 500);
  assert.equal(R.playerLag('Chrome'), 500);
  assert.equal(R.playerLag('Spotify'), 0);
  assert.equal(R.playerLag(''), 0);
});

test('syncClock: exact players line up on every new report, in either direction', () => {
  const np = (posMs, updatedAt, status = 'Playing') => ({ posMs, updatedAt, status, startMs: 0, endMs: 200000 });
  let c = R.syncClock(null, np(60000, 1000), 1000, 'a', 'Brave');
  assert.equal(R.clockAt(c, 5000), 64000);
  const same = R.syncClock(c, np(60000, 1000), 5000, 'a', 'Brave');   // the same report again: keep running
  assert.equal(same, c);
  c = R.syncClock(c, np(20000, 6000), 6000, 'a', 'Brave');             // seek back 44 s: at once
  assert.equal(R.clockAt(c, 6000), 20000);
  c = R.syncClock(c, np(19000, 7000), 7000, 'a', 'Brave');             // a small seek back (1 s): at once too
  assert.equal(R.clockAt(c, 8000), 20000);
  c = R.syncClock(c, np(120000, 9000), 9000, 'a', 'Spotify');          // seek forward
  assert.equal(R.clockAt(c, 9500), 120500);
  const p = R.syncClock(c, np(121000, 10000, 'Paused'), 10000, 'a', 'Spotify');
  assert.equal(R.clockAt(p, 20000), 121000);                           // paused: holds
});

test('syncClock: a crossfade in the browser times the new song from the switch', () => {
  // replay of Brave on Dec 30 2026: the title changes, the position keeps counting on from the old song
  const np = (posMs, updatedAt, status = 'Playing', endMs = 225000) => ({ posMs, updatedAt, status, startMs: 0, endMs });
  let c = R.syncClock(null, np(200029, 1), 1, 'popular', 'Brave');
  c = R.syncClock(c, np(200029, 1, 'Playing', 150000), 16400, 'stuff', 'Brave');   // new title (a 2:30 song), old song's clock (216 s)
  assert.equal(R.clockAt(c, 16400), 0);
  c = R.syncClock(c, np(216786, 16776), 16800, 'stuff', 'Brave');           // reports that only continue the old song
  c = R.syncClock(c, np(218021, 18100), 18200, 'stuff', 'Brave');
  assert.equal(R.clockAt(c, 30400), 14000);                                 // 14 s into the new song
  const paused = R.syncClock(c, np(230300, 30400, 'Paused'), 30400, 'stuff', 'Brave');
  assert.equal(R.clockAt(paused, 40000), 14000);                            // a pause during it holds the new song's time
  const resumed = R.syncClock(paused, np(230300, 40000), 40000, 'stuff', 'Brave');
  assert.equal(R.clockAt(resumed, 41000), 15000);
  const seek = R.syncClock(c, np(60000, 31000), 31000, 'stuff', 'Brave');   // a real seek still counts
  assert.equal(R.clockAt(seek, 31000), 60000);
  // the next song while the browser still counts on the old timeline (~400 s): timed from its switch too
  const next = R.syncClock(c, np(400000, 200400), 200400, 'third', 'Brave');
  assert.equal(R.clockAt(next, 205400), 5000);
  // a normal song change (new song at 0) is not a crossfade
  const normal = R.syncClock(R.syncClock(null, np(170000, 0), 0, 'a', 'Brave'), np(300, 10000), 10000, 'b', 'Brave');
  assert.equal(R.clockAt(normal, 11000), 1300);
});

test('pickLyrics still finds the song when the browser reports a wrong length', () => {
  // LRCLIB results for "Initiation (Original)" by The Weeknd (4:21); Brave reported 6:58 after a crossfade
  const r = (trackName, duration, synced = true) => ({ trackName, artistName: 'The Weeknd', duration, syncedLyrics: synced ? '[00:01.00]x' : null, plainLyrics: 'x' });
  const results = [r('Initiation (Original)', 261), r('Initiation - Original', 261), r('Initiation (Original)', 260.78), r('Something Else', 418)];
  const meta = { title: 'Initiation (Original)', artist: 'The Weeknd', durMs: 418539, app: 'Brave' };
  const hit = R.pickLyrics(results, meta);
  assert.ok(hit && /Initiation/.test(hit.trackName) && Math.round(hit.duration) === 261);
  assert.equal(R.pickLyrics(results.slice(0, 3), { ...meta, app: 'Spotify' }), null);   // apps with true lengths: no guessing
  assert.equal(R.pickLyrics([r('Initiation', 261)], meta), null);                       // one entry alone is not enough
  assert.equal(R.searchTitle('Initiation (Original)'), 'Initiation');
  assert.equal(R.searchTitle('Initiation - Original Mix'), 'Initiation');
  assert.equal(R.pickLyrics([r('Other Song', 200)], meta), null);   // a different title is still no match
});

test('syncClock keeps the rounding filter for Apple Music', () => {
  const np = (posMs, updatedAt) => ({ posMs, updatedAt, status: 'Playing', startMs: 0, endMs: 200000 });
  let c = R.syncClock(null, np(3000, 0), 0, 'a', 'Apple Music');
  c = R.syncClock(c, np(9000, 6000), 6000, 'a', 'Apple Music');        // settled at 9 s
  c = R.syncClock(c, np(8000, 7000), 7000, 'a', 'Apple Music');        // one older rounded reading: ignored
  assert.equal(R.clockAt(c, 7000), 10000);
});

test('smoothClock snaps on a seek, a pause or a new song', () => {
  let c = R.smoothClock(null, 30000, 0, true, 'a');
  assert.equal(R.clockAt(R.smoothClock(c, 90000, 1000, true, 'a'), 1000), 90000);   // seek forward
  assert.equal(R.clockAt(R.smoothClock(c, 5000, 1000, true, 'a'), 1000), 5000);     // seek back
  const s = R.smoothClock(R.smoothClock(c, 35000, 5000, true, 'a'), 95000, 6000, true, 'a');
  assert.equal(R.clockAt(s, 6000), 95000);                                          // seek forward, settled
  const p = R.smoothClock(c, 31000, 1000, false, 'a');                              // paused
  assert.equal(R.clockAt(p, 5000), 31000);
  assert.equal(R.clockAt(R.smoothClock(c, 0, 1000, true, 'b'), 1000), 0);           // new song
});
