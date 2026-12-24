# Puff Tracker

An offline puff counter you can install. Your data stays on your device.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Countdown per device, undo, budget warning, avg / day | BUILT+TESTED (smoke) |
| Taper mode, streak, run-out projection, charts, history | BUILT |
| Device presets, live "time since last puff" on the button | BUILT+TESTED (smoke) |
| Trigger tags after each puff, "resisted a craving" log, trigger ranking | BUILT+TESTED (unit + smoke) |
| Money: spent today, monthly projection, saved vs first week (needs device price) | BUILT+TESTED (unit + smoke) |
| 30-day trend with 7-day average line | BUILT+TESTED (unit) |
| 12 milestones with progress rings | BUILT+TESTED (unit + smoke) |
| `?demo=1` sample data (only when the tracker is empty) | BUILT |
| Sample data on first run: three weeks of made-up puffs that taper down, with tags and resisted cravings, under a "Sample data" note; "Clear sample data" starts the tracker fresh and it does not come back | BUILT+TESTED (smoke: seeds) |
| Vibration and system notifications | BUILT (needs permission on a real phone) |
| Export / import, offline PWA, "Log a puff" app shortcut | BUILT |

## Features
- **Countdown per device**: set the starting puffs, tap `+1 puff`, and see how many are left, with a progress bar. When you start a new device the counter resets and your history is kept.
- **Today / avg / day / budget left** at a glance under the counter. **Undo** removes the last puff, and `Space` logs a puff on desktop.
- **Daily budget** with an amber warning at 80% and a red one at 100%, plus optional vibration and a system notification.
- **Taper mode**: the budget drops by a set amount each week until it reaches your goal.
- **Streak** of full days under budget.
- **Stats**: 7-day average, a projected date the device runs out, and the longest gap between puffs today.
- **Charts**: the last 7 days against your budget line, an hour-of-day heatmap over 14 days, and 30 days of history.
- **Export / import JSON** to move to another phone.
- **Installable PWA** that works offline. Long-press the app icon and choose "Log a puff" to log one with a single tap (`?action=puff`).

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 06-puff-tracker` from the repo root). It serves over http so the service worker can install, and opens `/06-puff-tracker/`. On a phone, choose **Add to Home Screen**.
