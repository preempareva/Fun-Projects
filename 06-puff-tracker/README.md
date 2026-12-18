# Puff Tracker

An offline puff counter you can install. Your data stays on your device.

## Features
- **Countdown per device**: set the starting puffs, tap `+1 puff`, and see how many are left, with a progress bar. When you start a new device the counter resets and your history is kept.
- **Undo** of the last puff. Press `Space` to log a puff on desktop.
- **Daily budget** with an amber warning at 80% and a red one at 100%. Optional vibration and a system notification.
- **Taper mode**: the budget drops by a set amount each week until it reaches your goal.
- **Streak** of full days under budget.
- **Stats**: 7-day average, a projected date the device runs out, and the longest gap between puffs today.
- **Charts**: the last 7 days against your budget line, an hour-of-day heatmap over 14 days, and 30 days of history.
- **Export / import JSON** to move to another phone. Erase everything with one confirmation.
- **Installable PWA** that works offline. Long-press the app icon and choose "Log a puff" to log one with a single tap (`?action=puff`).

## Run
Serve the repo root over http so the service worker can install (`serve.cmd` in the repo root), then open `/06-puff-tracker/`. On a phone, open it and choose **Add to Home Screen**.

Opening `index.html` directly also works, but offline install needs http(s).
