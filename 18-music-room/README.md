# Music Room

Your desktop wallpaper becomes a quiet room built on a real photograph, lit in the colours of the album cover. Whatever is playing on this PC (Spotify, Apple Music, iTunes or a browser) shows up there: the album cover framed on the wall, a record turning on a turntable, an arm lamp, and the song's lyrics on the wall, line by line in time with the music. The room's light takes on the colours of the cover. It sits behind your desktop icons, like any wallpaper; it is not a window.

It runs on Windows. The website shows a demo with a made-up song.

## Run it
1. Play a song in the **Spotify** or **Apple Music** app, or on music.apple.com or Spotify's web player in **Edge**, **Chrome** or **Brave**.
2. Double-click `run.cmd` in this folder. The room becomes your desktop wallpaper, on your second monitor if you have one, otherwise on the main one. Show the desktop (`Win+D`) to see it.
3. Use the record icon in the tray (by the clock): play/pause, next, previous, lyrics earlier/later, night or day, which monitor, open in a window, and **Quit and restore my wallpaper**. Double-click the icon to play/pause. Windows 11 hides new tray icons under the `^` arrow; Music Room pins its icon on first start, unless you turned it off in Settings > Personalization > Taskbar > Other system tray icons.

`run.cmd window` opens it in a full-screen window on the second monitor instead (the older mode, with on-screen controls).

Start it with Windows as your wallpaper: `node bridge.mjs --startup on` in this folder adds a shortcut to your Startup folder; `--startup off` removes it.

Keys (window mode): `Space` play/pause, `←` `→` previous/next song, `[` `]` lyrics 0.25 s earlier/later, `F` full screen, `?` help. Moving the mouse shows the controls; they hide again after 3 seconds.

## How it works
- **The room:** a real photograph of a dark room with a sofa and a plant (`photo.js`; Poly Haven CC0 backplate, see `assets/CREDITS.md`). The cover's colours tint and light the whole photo evenly through CSS blend layers (there is no lamp: the room itself takes on the colour), the album cover hangs in perspective on the side wall, and the lyrics are projected on the back wall: the current line bright, the others faded and blurred. The room drifts slowly so it feels alive.
- **The 3D room** (`?room=3d`): a realistic real-time 3D room (`scene3d.js`, three.js) seen at an angle: a photo-scanned walnut desk and plaster wall, an arm lamp, books, a plant and a vase (from [Poly Haven](https://polyhaven.com), CC0; see `assets/CREDITS.md`), a turntable with a glossy record that spins up to 33⅓ rpm while the song plays and a tonearm that swings in, and the album cover framed on the wall with a backlight in the cover's colour. Physically based materials and soft shadows. The lyrics are painted on the wall in the lamp light; the current line is bright and the others fade and blur. Without WebGL (or with `?flat`) the page falls back to a flat CSS room.
- **Lighting mood:** the lamp, the wall light, the frame's backlight and the shadows take their colours from the album cover, and ease to the new song's colours over a couple of seconds when the song changes.
- **Performance:** shadows only redraw when something moves; it draws at 60 frames a second while playing and 24 when paused, and lowers its resolution automatically if the graphics card falls behind.
- **Wallpaper:** `wallpaper.ps1` opens the page in its own Edge window (its own profile, so your normal Edge is never touched) and moves that window into the desktop layer behind the icons, the same layer Windows draws the wallpaper on. It handles the Windows 11 24H2+ layout, high-DPI screens, Edge's title bar (trimmed off), Explorer restarts (it re-attaches) and screen changes. Quitting closes that Edge and asks Windows to redraw your normal wallpaper. Its log is `%LOCALAPPDATA%\MusicRoom\wallpaper.log`.
- **What's playing:** `media.ps1` asks Windows for the current media session, the same thing the volume pop-up shows. No Spotify or Apple login and no API key. It picks the session that is playing, preferring Spotify, Apple Music and iTunes over a browser. Play/pause and skip go back to the same session. The cover art comes from the same place.
- **Apple Music:** the Windows app reports the artist as "Artist — Album" with an empty album; Music Room splits it before searching.
- **Timing:** Windows gives a position and the time it was taken; the page adds the time since then. Players like Apple Music report the position in whole seconds, rounded down, so Music Room keeps a smooth clock that follows the freshest reading (`RR.smoothClock` in `core.js`). Spotify and browsers report exact positions, so every new report (a seek forward or back, play/pause) resets the clock at once (`RR.syncClock`). Each player's reporting delay is corrected (`RR.playerLag`: Apple Music about 1 s, browsers about 0.5 s, measured by ear) and each line starts 150 ms early so its glide lands on time. Bluetooth earbuds add their own delay; fix that with "Lyrics later" in the tray. **Crossfade:** when a browser blends songs it switches to the new title while the position keeps counting on from the old song, and sends nothing to correct it; Music Room times the new song from the switch and ignores reports that only continue the old song (a seek still counts). After a crossfade the browser can also report the wrong song length, so for browsers the lyrics search accepts the length most LRCLIB entries of the same title agree on. A lyrics miss is retried after 10 minutes and never saved. A player that gives no position (some browser tabs) is timed from when the song started. Lyrics timing fixes from the tray or `[` `]` are saved in `%LOCALAPPDATA%\MusicRoom\settings.json`.
- **Lyrics:** looked up on [LRCLIB](https://lrclib.net), a free, open lyrics database, by title, artist, album and length. A result more than 10 seconds longer or shorter than the song is treated as a different recording. Titles are tidied first ("(Remastered 2011)", "feat. …" removed). Results are cached in `%LOCALAPPDATA%\MusicRoom\lyrics`.

## What leaves your PC
Only the song's title, artist, album and length, sent to LRCLIB to find the lyrics, plus the three.js library loaded from jsDelivr. The bridge listens on 127.0.0.1 only and refuses requests from other sites.

## Status
| Feature | Status | Notes |
|---|---|---|
| Now playing from Windows (Spotify, Apple Music, iTunes, browsers) | BUILT+TESTED | Checked with Apple Music (title, artist, position, cover art) and a test track in Edge. |
| Timed lyrics from LRCLIB, cache, title clean-up | BUILT+TESTED | Unit tests on parsing, matching and the clock; lookups checked against LRCLIB; synced with Apple Music. |
| Photo room (default) | BUILT | Checked by screenshots at 1920×1080 with warm, neon and teal covers. |
| 3D room (three.js, `?room=3d`) | BUILT | Checked by screenshots (headless at 1280×720, and the live wallpaper at 1920×1080). |
| Desktop wallpaper behind the icons, tray icon | BUILT+TESTED | Checked on Windows 11 (build 26300, 125% scaling, one screen): attaches behind the icons, page fills the screen, quit closes everything and restores the wallpaper. Not yet checked with two screens or an Explorer restart. |
| Window mode on the second monitor, start with Windows | BUILT | `run.cmd window`. Checked with one screen only. |
| Flat room (no WebGL) | BUILT+TESTED | Smoke test on the demo. |

## Limits
- Windows only (the now-playing info comes from Windows).
- The wallpaper uses Edge (installed with Windows). It draws at up to 60 frames a second while a song plays; on a laptop on battery you may prefer to quit it.
- Some songs have no timed lyrics on LRCLIB; then the plain lyrics move through the song evenly, or just the title shows.
- Works with the Apple Music app, Spotify, and music.apple.com or Spotify's web player in Edge, Chrome or Brave. If a site doesn't share the song position, the lyrics are timed from when the song started; nudge them with **Lyrics earlier/later** in the tray.
- Lyrics are never stored in this repo; they are fetched on your PC when a song plays.

## Files
- `run.cmd`, `wallpaper.vbs`: start it (the VBS starts it without a console window; the Startup shortcut uses it).
- `bridge.mjs`: local server (page, `/api/now`, `/api/art/<id>`, `/api/lyrics`, `/api/control/<cmd>`, `/api/settings`, `/api/quit`), LRCLIB lookups, wallpaper mode, the second-monitor window and the Startup shortcut. No dependencies.
- `wallpaper.ps1`: puts the room behind the desktop icons; the tray icon.
- `media.ps1`: reads the Windows media session, prints one JSON line per change, takes play/pause/next/prev on stdin.
- `core.js`: LRC parsing, current line, clock, song-info clean-up, lyrics matching, cover colour, the demo song. Tested by `tests/unit/music-room.test.js`.
- `photo.js`: the photo room (the default). `scene3d.js`: the 3D room (`?room=3d`). `assets/`: its textures and models (Poly Haven, CC0; `assets/CREDITS.md`). `index.html`, `style.css`, `app.js`: the page, the flat room and the controls.
