# Record Room

Turn a second monitor into a quiet room. Whatever is playing on this PC (Spotify, Apple Music, iTunes or a browser) shows up as a scene: the album cover standing on the desk, a record turning on a turntable, a lamp, and the song's lyrics on the wall, line by line in time with the music.

It runs on Windows. The website shows a demo with a made-up song.

## Run it
1. Play a song in the **Spotify** or **Apple Music** app.
2. Double-click `run.cmd` in this folder. It starts a small bridge on this PC (`http://127.0.0.1:4518`, this PC only) and opens Record Room full screen on the second monitor. With one monitor it opens on this screen.
3. Keep the black `run.cmd` window open (minimised is fine). Close it to stop Record Room.

Start it with Windows: `node bridge.mjs --startup on` in this folder adds a shortcut to your Startup folder; `--startup off` removes it.

Keys: `Space` play/pause, `←` `→` previous/next song, `[` `]` lyrics 0.25 s earlier/later, `F` full screen, `?` help. Moving the mouse shows the controls; they hide again after 3 seconds.

## How it works
- **What's playing:** `media.ps1` asks Windows for the current media session, the same thing the volume pop-up shows. No Spotify or Apple login and no API key. It picks the session that is playing, preferring Spotify, Apple Music and iTunes over a browser. Play/pause and skip go back to the same session.
- **Apple Music:** the Windows app reports the artist as "Artist — Album" with an empty album; Record Room splits it before searching.
- **Timing:** Windows gives a position and the time it was taken; the page adds the time since then. A player that gives no position (a browser tab, for example) is timed from when the song started, and a note says so. `[` and `]` fix small offsets; the choice is remembered.
- **Lyrics:** looked up on [LRCLIB](https://lrclib.net), a free, open lyrics database, by title, artist, album and length. A result more than 10 seconds longer or shorter than the song is treated as a different recording. Titles are tidied first ("(Remastered 2011)", "feat. …" removed). Results are cached in `%LOCALAPPDATA%\RecordRoom\lyrics`.
- **Colour:** the light on the wall and the label take their colour from the cover.

## What leaves your PC
Only the song's title, artist, album and length, sent to LRCLIB to find the lyrics. The bridge listens on 127.0.0.1 only and refuses requests from other sites.

## Status
| Feature | Status | Notes |
|---|---|---|
| Now playing from Windows (Spotify, Apple Music, iTunes, browsers) | BUILT | Checked with a test track in Edge (title, artist, playing, no position). Spotify and Apple Music give a position too, so lyrics are timed from it; not yet checked with those apps on this laptop. |
| Timed lyrics from LRCLIB, cache, title clean-up | BUILT+TESTED | Unit tests on parsing, matching and the clock; lookups checked against LRCLIB. |
| Scene: wall, print, sleeve, turntable, lamp; light and dark | BUILT+TESTED | Smoke test on the demo; headless screenshots at 1600×900 and 420×860 in both themes. |
| Second monitor full screen, start with Windows | BUILT | `--open` places an Edge app window on the first non-primary screen. Checked with one screen only. |
| Play/pause, next, previous from the page | BUILT | Sent to the playing app through Windows. |

## Limits
- Windows only (the now-playing info comes from Windows).
- Some songs have no timed lyrics on LRCLIB; then the plain lyrics move through the song evenly, or just the title shows.
- Spotify's web player and other browser tabs often share no position, so the timing starts when Record Room first sees the song.
- Lyrics are never stored in this repo; they are fetched on your PC when a song plays.

## Files
- `media.ps1`: reads the Windows media session, prints one JSON line per change, takes play/pause/next/prev on stdin.
- `bridge.mjs`: local server (page, `/api/now`, `/api/art/<id>`, `/api/lyrics`, `/api/control/<cmd>`), LRCLIB lookups, the second-monitor window and the Startup shortcut. No dependencies.
- `core.js`: LRC parsing, current line, clock, song-info clean-up, lyrics matching, cover colour, the demo song. Tested by `tests/unit/record-room.test.js`.
- `index.html`, `style.css`, `app.js`: the room.
