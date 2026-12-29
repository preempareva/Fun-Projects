# Fun Projects

Eighteen small apps. There is no build step, no account and no server-side data. Each folder holds one app with its own README.

The home page (live at https://preem-projects.vercel.app) is also the hub for the rest of my work:
- `bi/`: a page per Power BI dashboard (from the [Analyst](https://github.com/preempareva/Analyst) repo): the story, what the data showed, the report screens and how it was built.
- `research/`: the Festival NFT ticketing project behind the IEEE HSWTech-2025 paper.
- Work case studies link to my [portfolio](https://preempareva.vercel.app).

`bi/` and `research/` are generated: edit `tools/build_showcase.py`, then run `uv run --no-project --with pillow python tools/build_showcase.py` with the Analyst repo cloned next to this one (`../Repos/...`). It also rewrites `sitemap.xml`, re-renders the share card `og.png` in headless Edge or Chrome from the live counts (`--no-og` skips it) and warns when the counts on the hub are stale.

Home page search: type any words (all must match, including kinds such as `offline`, `play` or `create`), press `/` to jump to the box, Enter to open the first result and Esc to clear. The search and the chosen section stay in the address bar (`?q=3d&g=apps`), so a filtered view can be shared.

| # | App | What it does |
|---|---|---|
| 01 | [Tripper](01-tripper/) | Ride navigator with a handlebar pod mirror. Bluetooth reverse-engineering scripts are in `ble/` |
| 02 | [Media Sorter](02-media-sorter/) | Looks at every photo (people, documents, screenshots, nature, blurry...), groups events, finds duplicates and sorts folders, with undo or a zip copy |
| 03 | [NotchPrompter](03-notch-prompter/) | Teleprompter next to your webcam. The Windows desktop version is hidden from screen capture |
| 04 | [Closetly](04-closetly/) | Wardrobe: background removal, outfits for the weather, shopping check |
| 05 | [Bloom](05-bloom/) | 3D flower grown from a name, with gift links |
| 06 | [Puff Tracker](06-puff-tracker/) | Offline puff counter with budget and taper (in the repo only, not on the live site) |
| 07 | [Chat Verdict](07-chat-verdict/) | Shows how balanced a WhatsApp or iMessage chat is |
| 08 | [Freebuy](08-freebuy/) | Pretend shop with demand-based prices |
| 09 | [Project Planner](09-project-planner/) | Plans a schedule with a critical path, a Gantt chart and capacity |
| 10 | [Footed](10-footed/) | Joke "who pays the bill" app |
| 11 | [Lyric Lab](11-lyric-lab/) | Song lyrics with structure, in English, Hinglish or Hindi |
| 12 | [Reel Lab](12-reel-lab/) | A content studio for reels and carousels: strategy, scripts, hooks, an editor that saves MP4s, versions for trial reels, a carousel builder and a calendar |
| 13 | [Preem OS](13-preem-os/) | Personal dashboard: calendar with office days, gym and runs, CAT / CET / GMAT syllabus, projects, music |
| 14 | [Ferrari Pit Wall](14-pit-wall/) | F1 setup sim with a 3D wind tunnel, lap telemetry, pit strategy and a Ferrari season review from real results |
| 15 | [OpsPilot](15-opspilot/) | Operations workspace for a small manufacturer: reads purchase orders with field-level confidence and human review, an order board, a stock ledger with reservations, purchasing, quick capture of calls and payment claims, one exception queue and an audit trail. The folder is the browser prototype; `app/` is the real FastAPI, Postgres and Next.js application |
| 16 | [MarketLens](16-marketlens/) | Indian share research and practice: watchlists and alerts, research with labelled fundamentals, a thesis tracker, portfolio P&L against NIFTY 50, a screener, a trade planner with position sizing, a strategy lab with an honest backtester, and SIMULATED paper trading with a risk engine. Never gives buy or sell advice. The folder is the browser prototype on SAMPLE data; `app/` is the real FastAPI, Postgres and Next.js application with delayed Yahoo prices |
| 17 | [TenderBridge](17-tenderbridge/) | Tender, bid and contract workspace for a small Indian manufacturer: reads tenders with page and clause citations and confidence, checks eligibility against a document vault with expiry, compares corrigenda, runs bid tasks with review gates, a pricing worksheet with approvals, a readiness review and submission log, then contracts, deliveries, invoices and payments. The folder is the browser prototype; `app/` is the real FastAPI, Postgres and Next.js application |
| 18 | [Record Room](18-record-room/) | Desktop wallpaper as a lamp-lit 3D room (three.js): the song playing in Spotify or Apple Music (read from Windows, no login), its cover, a spinning record and timed lyrics from LRCLIB on the wall, behind your desktop icons, with a tray icon. Windows bridge (`run.cmd`); the site shows a demo |

## Status tags
Every app README has a status table. The tags mean:
- **BUILT+TESTED**: built, and covered by an automated test (unit, or smoke in a real browser). The note says which.
- **BUILT**: built and working when tried by hand, but no automated test covers it, or it needs real hardware or data (see [TESTING.md](TESTING.md)).
- **SIMULATED**: a stand-in on purpose, for example a simulated ride, play money, or fictional billionaires.
- **PLANNED**: not built yet.

## Run
```
run.cmd                        home page with every app (Windows: double-click)
<folder>\run.cmd               one app, e.g. 05-bloom\run.cmd
node shared/run.mjs [folder]   the same on macOS or Linux (Node 20+)
```
Each one serves the repo on http://localhost:8080 (or the next free port), opens your browser, and stops with Ctrl+C. OpsPilot, MarketLens and TenderBridge ask whether you want the quick browser demo or the full app (database, API and web; needs uv and Node, first run installs them). Some apps also work when you open `index.html` directly, but Bloom, the service workers (offline install) and Media Sorter need http. Media Sorter moves files in place only in Chrome or Edge; other browsers get a sorted zip copy.

## AI (optional)
Every app works without AI. Until you pick a provider, each app looks for one by itself: Claude when the app is open inside Claude, else a running Ollama, else it stays offline. The gear button in each app sets the provider:
- **Claude (your Claude account)**: works when the app is published as a Claude artifact whose capabilities include `{sample: {images: true}}`. No key needed; Claude asks you once to allow it, and calls use your own Claude usage.
- **Ollama** (local, free, private): install it from ollama.com, then run `ollama pull llama3.2` and, for photo features, `ollama pull llama3.2-vision`. Set the environment variable `OLLAMA_ORIGINS=*` before starting Ollama so the browser is allowed to call it.
- **Claude API**: paste your own API key. It is stored only in that browser's localStorage. Never commit it or put it in a shared file. Use a separate key with a low spend limit, and revoke it if the device is shared.
- **Off**: the built-in offline logic is used.

## Tests
```
npm test                              unit tests: scheduler, chat parsers and metrics, Freebuy engine, Tripper routing and geometry
npm run smoke                         every app end to end in headless Edge or Chrome (Tripper and Closetly's ML check need internet)
node tests/run-smoke.mjs puff,chat    a subset
```
No `npm install` is needed. Set `BROWSER=path\to\chrome.exe` if the browser is not found. Things only real hardware or real data can prove, such as the Bluetooth pod, NotchPrompter in a live Zoom share, or a real WhatsApp export, are checklists in [TESTING.md](TESTING.md).

## As Claude artifacts
Every app also runs inside Claude as an artifact: AI from the viewer's Claude, files saved through Claude's download prompt, and fallbacks for what the Claude frame blocks (maps, weather, printing, storage). [ARTIFACTS.md](ARTIFACTS.md) has the one prompt that publishes them all, the capabilities each app needs, and the known limits.

## Host it
The site is on Vercel as plain static files: every push to `main` deploys it, with no build step (`vercel.json`). `.vercelignore` keeps tests, tools and the server versions of 15-17 out of the upload. `vercel.json` also adds trailing slashes (so `/05-bloom` loads its files correctly), a one-day browser cache for images, PDFs and other media, and two safe security headers. `404.html` is the not-found page; `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` and `og.png` (the share card) sit at the root, with `robots.txt` and `sitemap.xml`.

Any other static host works too, for example GitHub Pages (Settings > Pages > Deploy from branch `main`, folder `/`). Over https, GPS, offline install and Bloom gift links work for anyone.

## Structure
- `shared/` holds `base.css` (the base styles, with dark and light tokens), `theme.js` (the light / dark toggle every page loads in `<head>`: saved choice, else the device setting; `?theme=light` forces one), `site.css` (the portfolio's look, used by the hub, `bi/` and `research/`) and `ai.js` (AI providers, the settings dialog and small helpers).
- Each app folder has `index.html`, `style.css`, `app.js` and its helper scripts.
