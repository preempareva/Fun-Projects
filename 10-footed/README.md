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

## Billionaire mode
Pretend to be the rich one. Get past the **Verified billionaires only** gate by verifying your net worth (one tap: $187B), then swipe through people asking you to cover their bill. Swipe right to pay and left to pass. A ledger tracks how much you have given away.

## Receipts mode
Pitch a bill of your own: the amount, what it was for, your best line, and an optional photo (kept on your device). A panel of 3 fictional judges decides whether to cover it and explains why. If they say yes, you get an "I got footed" card and a spot on the leaderboard.

Every person in the app is fictional.

## Run
Serve the repo root (`serve.cmd`), then open `/10-footed/`, or open `index.html` directly.
