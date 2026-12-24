# Adding MarketLens to the shared files

MarketLens did not edit any shared or root file. Add these by hand.

## 1. `index.html` (home page card)

Add after the OpsPilot card (`href="15-opspilot/"`), inside the same grid:

```html
    <a class="app" style="--c:#338ced" href="16-marketlens/" data-t="tools offline"><div class="ico">📈</div><div><h3>MarketLens <span class="num">16</span></h3><p>Research Indian shares, track why you own them, backtest simple strategies and practise with paper trades. Sample data, never advice.</p><div class="tags"><span>investing</span><span>backtesting</span></div></div></a>
```

## 2. `README.md` (apps table)

Add after row 15:

```markdown
| 16 | [MarketLens](16-marketlens/) | Indian share research and practice: watchlists and alerts, research with labelled fundamentals, a thesis tracker, portfolio P&L against NIFTY 50, a screener, a trade planner with position sizing, a strategy lab with an honest backtester, and SIMULATED paper trading with a risk engine. Never gives buy or sell advice. The folder is the browser prototype on SAMPLE data; `app/` is the real FastAPI, Postgres and Next.js application with delayed Yahoo prices |
```

## 3. `ARTIFACTS.md`

- Change the range line `For each app folder 01-tripper ... 15-opspilot:` to `... 16-marketlens:`.
- Add under the per-app capability notes, after the 15-opspilot entry:

```
   - 16-marketlens: {sample: {images: true}, downloads: true}. It keeps its data in localStorage;
     inside Claude that may be memory only, so tell the viewer to use Data > Save a backup.
     Publish only the prototype files in 16-marketlens/ (index.html, style.css, app.js, core.js,
     seed.js, plus ../shared/). Leave out 16-marketlens/app/ (the server application),
     SMOKE_SNIPPET.js and INTEGRATION.md. The prototype uses SAMPLE prices or the viewer's CSV only
     and makes no network calls for market data; AI is optional and used only by Ask.
```

## 4. `tests/smoke.html`

Paste the `async marketlens() { ... },` entry from `16-marketlens/SMOKE_SNIPPET.js` into the `tests` object, after `async opspilot() { ... },` and before the line `  };` that is followed by `const only = new URLSearchParams`. It uses the page's own `frame`, `sleep`, `click`, `$`, `log` and `errs` helpers. It checks: 5 Today numbers and at least one "needs you" item, the SAMPLE label, the TCS thesis status, plan sizing, a SIMULATED paper fill, a kill-switch rejection, a backtest plus out-of-sample check, and the no-advice answer.

Checked in a scratch copy of smoke.html: `marketlens` passed, and `opspilot` still passed beside it (2/2).

## 5. `tests/screenshots.mjs`

Add `'16-marketlens'` to the end of the `apps` array:

```js
const apps = [..., '14-pit-wall', '15-opspilot', '16-marketlens']
```

## 6. `TESTING.md`

Under the unit tests section, add a line:

```markdown
- `tests/unit/marketlens.test.js` (20 tests): backtest timing and no look-ahead, pending last-bar signals, stop gap fills, Indian delivery costs, metrics, out-of-sample split and sensitivity, the rule language, indicators, position sizing, portfolio P&L, SIMULATED paper fills with idempotent ids, the risk engine and kill switch, limit orders, the strategy lifecycle, structured signals, theses, screener and alerts, CSV parsing, and deterministic SAMPLE data.
```

And a note for the server app (it is not part of `npm test`):

```markdown
MarketLens's server app has its own tests: `cd 16-marketlens/app/api; uv run pytest` (50 tests, needs the dev database from `scripts/devdb.py init`), plus `npx tsc --noEmit` and `npm run build` in `16-marketlens/app/web`.
```

`tests/unit/marketlens.test.js` is already in place and runs with `npm test` (no `package.json` change needed).
