# Chat Verdict

Upload a chat export and see how balanced the conversation really is. Every score comes from counts in your chat, not guesses. The file is read in your browser and never uploaded.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| WhatsApp parser: Android and iOS, 12-hour and 24-hour, day-first and month-first, dotted and year-first dates, `.txt` and `.zip` | BUILT+TESTED (unit, with made-up fixtures) |
| iMessage parser (imessage-exporter `.txt`) | BUILT+TESTED (unit, with made-up fixtures) |
| Scores, findings, charts, comparison table | BUILT+TESTED (unit and smoke) |
| A real export from your phone | Not checked yet (see TESTING.md) |
| AI read on a name-scrubbed sample | BUILT (needs Ollama or Claude) |
| Share card PNG (scores only) | BUILT |

## What it measures
- Five scores out of 100:
  - **Balance**: who sends more messages and words.
  - **Initiative**: who starts conversations after a 6-hour gap.
  - **Responsiveness**: reply times.
  - **Warmth**: kind words, questions, emoji and sorry.
  - **Consistency**: how regularly you talk lately.
- The findings and next steps quote the actual numbers, for example "you started 71% of conversations".

## Run
Serve the repo root (`serve.cmd`), then open `/07-chat-verdict/`. Choose **Try a made-up sample chat** to see it without your own chat.
