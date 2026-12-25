# Footed

A joke app about getting someone else to pay the bill. It has two modes.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Billionaires, judges and their fortunes | SIMULATED (all fictional, by design) |
| "Verified billionaires only" gate and net-worth check | SIMULATED (a joke: it accepts any number) |
| Swipe deck (drag or arrow keys), ledger | BUILT+TESTED (smoke) |
| Receipts mode: panel of 3 judges, result | BUILT+TESTED (smoke, written-template reactions) |
| AI reactions | BUILT (needs Ollama or Claude) |
| "I got footed" PNG card, leaderboard | BUILT |
| Swipe physics: flick speed counts, fly-off along the throw, tilt from where you grab, the next card rises as you drag, springy snap-back | BUILT+TESTED (smoke flicks a card) |
| Take back the last swipe (button or Backspace), with refunds | BUILT+TESTED (smoke) |
| More personas: 26 first names, 20 surnames, 16 fortunes, 9 weak spots, 5 play styles that change how they judge (pickiness and bill size) | BUILT |
| 21 starter receipts, with weak-spot tags and a "your type of pitch" hint | BUILT |
| Stats: your billionaire type, % footed, average and biggest bill, streak, what you fall for; your pitching record in receipts mode | BUILT+TESTED (smoke) |
| `?demo=1` opens as a billionaire with a dozen swipes | BUILT |
| Pitch coach: a live score bar and a list of what is adding or costing points (length, a number, comic timing, weak spots, begging, bill size), with tips for what to try next; it updates when you change the total too | BUILT+TESTED (smoke: footed-coach) |
| Pitching twice by double-clicking runs one panel only (the button waits while the judges read) | BUILT+TESTED (smoke: footed-coach) |
| The pile never shows the same receipt twice, and receipts you just swiped wait a while before coming back | BUILT+TESTED (smoke: footed-coach swipes 12 cards) |
| Fix: pressing Undo while a card was still flying away lost that swipe from the history | BUILT |
| Leaderboard marks sample pitches "(sample)"; phone layout tightened (buttons, stats, persona card) | BUILT (checked by screenshot at 390x844) |
| Sample data on first run: three made-up past pitches on the leaderboard and in "Your pitching record"; "Clear sample data" there removes them and they do not come back | BUILT+TESTED (smoke: seeds) |
| Light and dark theme: toggle in the header (shared with the other apps, follows the device until you pick); light is paper-and-banknote green with darker accents for contrast | BUILT (checked by screenshot, desktop and 390x844) |
| Fix: the receipt photo was read and then never shown; it now shows in the result and goes on the "I got footed" card | BUILT (result checked in headless Edge; the card drawing is not checked by a test) |
| Fix: two judges on one panel could say the same written line; amounts show cents ("$3.40", not "$3.4"); arrow keys no longer swipe behind the open leaderboard; Enter in the net-worth box verifies; form labels are tied to their fields | BUILT (checked in headless Edge) |

## Billionaire mode
Pretend to be the rich one. Get past the **Verified billionaires only** gate by verifying your net worth (one tap: $187B), then swipe through people asking you to cover their bill. Swipe right to pay and left to pass. A ledger tracks how much you have given away.

## Receipts mode
Pitch a bill of your own: the amount, what it was for, your best line, and an optional photo (kept on your device). A panel of 3 fictional judges decides whether to cover it and explains why. If they say yes, you get an "I got footed" card and a spot on the leaderboard.

Every person in the app is fictional.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 10-footed` from the repo root on any system); it opens `/10-footed/` in your browser, or open `index.html` directly.
