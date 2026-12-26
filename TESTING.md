# Testing

## Automated

```
npm test                 unit tests (Node 20+, no install needed)
npm run smoke            end-to-end in headless Edge or Chrome
node tests/run-smoke.mjs puff,chat   only some apps
```

**Unit tests** (`tests/unit/`, `node:test`) cover the logic that has to be right:

| File | What it checks |
|---|---|
| `schedule.test.js` | Critical path, slack, milestones, weekends, holidays, part-time owners, leave, `startAfter`, cycles, slip simulation, overloads, working-day counts |
| `chat.test.js` | WhatsApp Android (24-hour and 12-hour, day-first and month-first, 2- and 4-digit years, `U+202F`), iOS (brackets, seconds, LRM marks), dotted and year-first dates, ambiguous dates, system lines, multi-line messages, media and deleted flags; zip exports (deflated and stored); iMessage; sessions, initiations, replies, double texts, balance and score bounds, findings that quote numbers |
| `freebuy.test.js` | Price formula, flash discount, cooling, sell-back, claim streak, game caps, SHA-256 ledger: edited amount, rehashed entry, deleted entry, reordering, wrong type, legacy migration |
| `marketlens.test.js` | Backtest timing and no look-ahead, costs, metrics, out-of-sample split and sensitivity, the rule language, indicators, position sizing, portfolio P&L, SIMULATED paper fills with idempotent ids, the risk engine and kill switch, the strategy lifecycle, structured signals, theses, screener and alerts, CSV parsing, deterministic SAMPLE data |
| `marketlens-autotrader.test.js` | Auto trader: the trend-day rider (buys the strongest breakouts on an up day, shorts on a down day, sits out a quiet day, no shorts when off), ORB long with the fill at the next bar's open, the ORB volume filter, no second trade in a stock that lost, no look-ahead (a partial day makes the same early decisions), sizing inside ₹5,000 and shorts on or off, flat-by at 15:10, the daily loss limit, the account carrying cash across days without double-booking, stats and the adaptive risk |
| `marketlens-livesim.test.js` | Dhan feed packets (ticker, prev close, quote, full with depth, disconnect, several packets in one message, float rounding, IST-shifted times), subscribe messages, the instrument list in both CSV formats, Dhan charges, bars from ticks, every simulator fill rule (SL-M gap fill, depth walk, stop slippage, target trade-through, bar-close entry, flat-by and square-off fee, entry cut-off, shorts), the coach, and a guard that no order or account API appears in the bridge or the page |
| `tenderbridge.test.js` | Clause citations, parsers, injection and ambiguity, expiry blocking, hard disqualifiers, corrigendum diff, pricing maths, approvals, submissions, payments and aging, consultant access |
| `tripper.test.js` | Haversine, bearing, distance along a route, GPS projection, formatting, polyline decoding, OSRM / Valhalla / GraphHopper parsing, the Valhalla request, engine labels, error handling, and the Nominatim throttle, cache and de-duplication |

The real server apps have their own tests, not part of `npm test` (each needs its dev database from `scripts/devdb.py init`):
- `15-opspilot/app`: `cd api; uv run pytest` (45 tests).
- `16-marketlens/app`: `cd api; uv run pytest` (50 tests), plus `npx tsc --noEmit` and `npm run build` in `web/`.
- `17-tenderbridge/app`: `cd api; uv run pytest` (46 tests), plus `npx tsc --noEmit` and `npm run build` in `web/`.

**Smoke tests** (`tests/smoke.html`, run by `tests/run-smoke.mjs`) drive each app's real UI in an iframe:
- **Puff Tracker**: counting, undo and warnings.
- **Chat Verdict**: the sample chat.
- **Lyric Lab**: lyrics and the locked line.
- **Project Planner**: every tab, what-if, the baseline, and the risks.
- **Freebuy**:
  - claiming and buying, with the ledger verifying afterwards;
  - a hand-edited save, which must freeze the wallet.
- **Footed**: swipes and the judges.
- **NotchPrompter**: scrolling and the offline assistant.
- **Closetly**:
  - items, outfits, the avatar and the shopping check;
  - the ML cutout on a busy background, which downloads about 40 MB the first time.
- **Reel Lab**: the beat plan.
- **Media Sorter**: real moves, the duplicate, folders created, and undo removing them. It uses the browser's private file system.
- **Bloom**: the flower and the gift link.
- **Tripper**: a live route from the public OSRM server.
- **Restored items**: the bits from the original artifacts.

Tripper and the Closetly ML check need internet.

## Manual: things only real hardware or real data can prove

Tick these off and note the date, device and version when you do.

### NotchPrompter hidden from screen share (Windows desktop app)
1. Run `03-notch-prompter\desktop\run.cmd`. The status line should say "hidden from capture". On Windows older than 10 2004 it says "black box in capture" instead.
2. In each app, share **the entire screen** (not a window) and have someone else, or a second device, watch:
   - [ ] Zoom
   - [ ] Microsoft Teams
   - [ ] Google Meet (Chrome tab share and full-screen share)
   - [ ] OBS: Display Capture, and Window Capture of another window
   - [ ] Windows Snipping Tool / Win+Shift+S screenshot
3. Expected: the viewer sees your desktop with no prompter. You still see it.
4. Also check:
   - [ ] the hotkeys work while another app has focus;
   - [ ] click-through (Ctrl+Alt+T) passes clicks to the window behind;
   - [ ] voice mode (Ctrl+Alt+V) pauses when you stop talking. This needs `pip install sounddevice numpy`.

### Bluetooth pod: capture and replay (Tripper `ble/`)
1. [ ] On Android, Developer options > **Enable Bluetooth HCI snoop log** on, then toggle Bluetooth off and on.
2. [ ] Ride 5 minutes with the official app showing navigation on the pod.
3. [ ] Run `adb bugreport bug.zip` and extract `FS/data/misc/bluetooth/logs/btsnoop_hci.log`. The path varies by phone.
4. [ ] Run `python ble/decode_btsnoop.py btsnoop_hci.log --summary`. Note the handles with the most writes; those are the candidates for nav data.
5. [ ] Run `python ble/scan.py --name <pod name>`, then `--address <addr> --services`. Note which handle belongs to which characteristic UUID.
6. [ ] With the official app closed, run `python ble/replay.py --address <addr> --file att_log.csv --handle 0x<h> --heartbeat 1`. The pod should show the captured screen again.
7. [ ] Change one byte at a time in a copy of the CSV and replay it to learn the speed, turn and distance fields.

Use this only on your own pod. Firmware updates may change the protocol.

### Chat Verdict with a real export
1. [ ] **WhatsApp Android**: open the chat, then More > Export chat > Without media. Load the `.txt`.
2. [ ] Do the same with **Include media** and load the `.zip`.
3. [ ] **WhatsApp iPhone**: Export Chat > Without Media. Load the `.zip` (it contains `_chat.txt`).
4. [ ] **iMessage**: run `imessage-exporter -f txt` on a Mac and load one conversation's `.txt`.
5. [ ] Compare the message count with the chat, and check that the first and last dates match the real ones.
6. [ ] Repeat with your phone set to 12-hour time and to a month-first region (US) if you can.

If a real export fails to parse, copy two or three of its lines into `tests/unit/chat.test.js` as a new case. Replace the names and text with made-up ones first.

### Others worth a real run
- [ ] **Tripper**: a real ride with live GPS on a phone, on the GitHub Pages URL (GPS needs https). Check that rerouting happens when you leave the route.
- [ ] **Tripper**: switch to Valhalla motorcycle with "avoid motorways" on a route that has an expressway option.
- [ ] **Closetly**: smart cutout on real clothes photographed on a bedsheet, a patterned floor and a hanger.
- [ ] **Media Sorter**: run it on a copy of a real phone camera folder with EXIF photos and MP4/MOV videos.
- [ ] **AI features**: run them with Ollama (`OLLAMA_ORIGINS=*`) and with a Claude key.
