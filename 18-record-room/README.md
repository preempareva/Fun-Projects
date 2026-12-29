# Record Room

Your desktop wallpaper becomes a quiet, lamp-lit room. Whatever is playing on this PC (Spotify, Apple Music, iTunes or a browser) shows up there: the album cover leaning on the wall, a record turning on a turntable, a brass lamp, and the song's lyrics on the wall, line by line in time with the music. It sits behind your desktop icons, like any wallpaper; it is not a window.

It runs on Windows. The website shows a demo with a made-up song.

## Run it
1. Play a song in the **Spotify** or **Apple Music** app.
2. Double-click `run.cmd` in this folder. The room becomes your desktop wallpaper, on your second monitor if you have one, otherwise on the main one. Show the desktop (`Win+D`) to see it.
3. Use the record icon in the tray (by the clock): play/pause, next, previous, lyrics earlier/later, night or day, which monitor, open in a window, and **Quit and restore my wallpaper**. Double-click the icon to play/pause.

`run.cmd window` opens it in a full-screen window on the second monitor instead (the older mode, with on-screen controls).

Start it with Windows as your wallpaper: `node bridge.mjs --startup on` in this folder adds a shortcut to your Startup folder; `--startup off` removes it.

Keys (window mode): `Space` play/pause, `←` `→` previous/next song, `[` `]` lyrics 0.25 s earlier/later, `F` full screen, `?` help. Moving the mouse shows the controls; they hide again after 3 seconds.

## How it works
- **The room:** a real-time 3D scene (`scene3d.js`, three.js): a plaster wall, an oak desk, the sleeve with the song's cover, a turntable with a glossy record that spins up to 33⅓ rpm while the song plays and a tonearm that swings in, and a brass lamp lighting the wall. Physically based materials, soft shadows, bloom, film grain and a slow camera drift. The lyrics are painted on the wall in the lamp light; the current line is bright and the others fade and blur. The lamp light leans towards the cover's colour. Without WebGL (or with `?flat`) the page falls back to a flat CSS room.
- **Wallpaper:** `wallpaper.ps1` opens the page in its own Edge window (its own profile, so your normal Edge is never touched) and moves that window into the desktop layer behind the icons, the same layer Windows draws the wallpaper on. It handles the Windows 11 24H2+ layout, high-DPI screens, Edge's title bar (trimmed off), Explorer restarts (it re-attaches) and screen changes. Quitting closes that Edge and asks Windows to redraw your normal wallpaper. Its log is `%LOCALAPPDATA%\RecordRoom\wallpaper.log`.
- **What's playing:** `media.ps1` asks Windows for the current media session, the same thing the volume pop-up shows. No Spotify or Apple login and no API key. It picks the session that is playing, preferring Spotify, Apple Music and iTunes over a browser. Play/pause and skip go back to the same session. The cover art comes from the same place.
- **Apple Music:** the Windows app reports the artist as "Artist — Album" with an empty album; Record Room splits it before searching.
- **Timing:** Windows gives a position and the time it was taken; the page adds the time since then. A player that gives no position (a browser tab, for example) is timed from when the song started. Lyrics timing fixes from the tray or `[` `]` are saved in `%LOCALAPPDATA%\RecordRoom\settings.json`.
- **Lyrics:** looked up on [LRCLIB](https://lrclib.net), a free, open lyrics database, by title, artist, album and length. A result more than 10 seconds longer or shorter than the song is treated as a different recording. Titles are tidied first ("(Remastered 2011)", "feat. …" removed). Results are cached in `%LOCALAPPDATA%\RecordRoom\lyrics`.

## What leaves your PC
Only the song's title, artist, album and length, sent to LRCLIB to find the lyrics, plus the three.js library loaded from jsDelivr. The bridge listens on 127.0.0.1 only and refuses requests from other sites.

## Status
| Feature | Status | Notes |
|---|---|---|
| Now playing from Windows (Spotify, Apple Music, iTunes, browsers) | BUILT+TESTED | Checked with Apple Music (title, artist, position, cover art) and a test track in Edge. |
| Timed lyrics from LRCLIB, cache, title clean-up | BUILT+TESTED | Unit tests on parsing, matching and the clock; lookups checked against LRCLIB; synced with Apple Music. |
| 3D room (three.js) | BUILT | Checked by screenshots (headless at 1280×720, and the live wallpaper at 1920×1080). |
| Desktop wallpaper behind the icons, tray icon | BUILT+TESTED | Checked on Windows 11 (build 26300, 125% scaling, one screen): attaches behind the icons, page fills the screen, quit closes everything and restores the wallpaper. Not yet checked with two screens or an Explorer restart. |
| Window mode on the second monitor, start with Windows | BUILT | `run.cmd window`. Checked with one screen only. |
| Flat room (no WebGL) | BUILT+TESTED | Smoke test on the demo. |

## Limits
- Windows only (the now-playing info comes from Windows).
- The wallpaper uses Edge (installed with Windows). It draws at up to 30 frames a second; on a laptop on battery you may prefer to quit it.
- Some songs have no timed lyrics on LRCLIB; then the plain lyrics move through the song evenly, or just the title shows.
- Spotify's web player and other browser tabs often share no position, so the timing starts when Record Room first sees the song.
- Lyrics are never stored in this repo; they are fetched on your PC when a song plays.

## Files
- `run.cmd`, `wallpaper.vbs`: start it (the VBS starts it without a console window; the Startup shortcut uses it).
- `bridge.mjs`: local server (page, `/api/now`, `/api/art/<id>`, `/api/lyrics`, `/api/control/<cmd>`, `/api/settings`, `/api/quit`), LRCLIB lookups, wallpaper mode, the second-monitor window and the Startup shortcut. No dependencies.
- `wallpaper.ps1`: puts the room behind the desktop icons; the tray icon.
- `media.ps1`: reads the Windows media session, prints one JSON line per change, takes play/pause/next/prev on stdin.
- `core.js`: LRC parsing, current line, clock, song-info clean-up, lyrics matching, cover colour, the demo song. Tested by `tests/unit/record-room.test.js`.
- `scene3d.js`: the 3D room. `index.html`, `style.css`, `app.js`: the page, the flat room and the controls.
