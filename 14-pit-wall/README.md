# Ferrari Pit Wall

A fan-made Formula 1 race engineering page in the style of pit wall software, with Ferrari red. Tune the car, watch the air in a 3D wind tunnel, run a simulated lap, compare pit strategies, and read a Ferrari season review built from real results.

Not affiliated with Scuderia Ferrari or Formula 1. Setup, telemetry and strategy come from a simplified physics model, not team data.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Garage: setup sliders, predicted lap, aero numbers, tyre temperatures, setup check, balance chart | BUILT+TESTED (smoke: a wing change moves the lap time; setup check lights) |
| 3D wind tunnel (raw WebGL, no libraries): orbit camera, streamlines, surface pressure view; flat SVG car as the fallback | BUILT+TESTED (smoke: WebGL starts and the 3D view replaces the SVG) |
| Telemetry: lap simulated on the real circuit outline, track map replay, timing tower, speed, throttle, brake, gear and g traces | BUILT+TESTED (smoke: traces, map and a running replay clock) |
| Strategy: plans with stops, safety car what-if, lap-time trace, tyre wear curves, one-stop pit window, fastest-strategy search | BUILT+TESTED (smoke: 5 KPIs, safety car band, all charts, search result). Safety car and warm-up numbers are model choices, not F1 data |
| Season review from real 2026 results | BUILT+TESTED (smoke: KPIs and the race table) |
| Strategy: "The real race" line (both Ferraris grid to flag, retirements, winner, Ferrari's fastest lap) from the season data; a race row in Season opens that circuit's strategy (click or Enter) | BUILT+TESTED (smoke: pitwallrace) |
| Robustness: a broken saved plan list falls back to the default plans; race distance comes from a Ferrari that finished (or the first lap past 305 km), so a double retirement no longer shortens the race; a clear message when the data files cannot load (for example opened from disk) | BUILT+TESTED (smoke: pitwallrace covers the plans) |
| Setup link: "Copy setup link" in the Garage copies a link with the six setup values, season and round; opening it loads that setup (Undo brings back your own). Values are clamped to the slider ranges; a broken link is ignored | BUILT+TESTED (unit: tests/unit/pit-wall.test.js) |
| Accessibility and phones: telemetry traces read by tap or by arrow keys (Shift for 500 m steps) with a screen-reader summary; Season weekend columns are buttons that open that round in Strategy; on phones the sliders and lap time sit above the wind tunnel | BUILT |
| Light and dark theme (shared toggle in the header; charts, map and telemetry follow CSS variables; the 3D wind tunnel keeps its dark backdrop) | BUILT |
| Weekly data refresh (`tools/refresh.ps1`) | BUILT (Windows Task Scheduler on one PC) |

## Data
The page cannot reach the internet, so data ships as files in `data/`:
- `tools/build-season.mjs <year>` fetches results and the calendar from the Jolpica F1 API (Ergast-compatible) into `data/season-<year>.json` and lists the year in `data/seasons.json`.
- `tools/build-circuits.mjs` turns the bacinger/f1-circuits GeoJSON (MIT licence) into `data/circuits.json`, scaled to each circuit's official length.
- `tools/refresh.ps1` runs both and, only when the season changed, commits and pushes this folder (`tools/sync-fun-projects.ps1`). It logs "REVIEW NEEDED" if Ferrari's drivers are no longer LEC and HAM. The page opens the newest season on its own, so 2027 appears once its calendar or first results exist.

## Files
- `index.html`, `style.css`, `app.js`: the page, lap model, strategy model and charts.
- `car3d.js`: the WebGL car, wind tunnel and camera.
- `data/`: season and circuit files.
- `tools/`: the build and refresh scripts.

This folder is the working source. Double-click `run.cmd` in this folder (or `node shared/run.mjs 14-pit-wall` from the repo root); it opens http://localhost:8080/14-pit-wall/.
