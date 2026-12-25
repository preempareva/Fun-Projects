# Chat Verdict

Upload a chat export and see how balanced the conversation really is. Every score comes from counts in your chat, not guesses. The file is read in your browser and never uploaded.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| WhatsApp parser: Android and iOS, 12-hour and 24-hour, day-first and month-first, dotted and year-first dates, `.txt` and `.zip` | BUILT+TESTED (unit, with made-up fixtures) |
| iMessage parser (imessage-exporter `.txt`) | BUILT+TESTED (unit, with made-up fixtures) |
| Scores, findings, charts, comparison table | BUILT+TESTED (unit and smoke) |
| Timeline calendar (messages per day), days talked, longest run, busiest day, longest silence | BUILT+TESTED (unit and smoke) |
| Who starts conversations, month by month | BUILT+TESTED (unit and smoke) |
| Reply-time spread (under 1 min to 6 h+) for each side | BUILT+TESTED (unit and smoke) |
| Day-of-week by hour heatmap | BUILT+TESTED (unit and smoke) |
| Top emoji and top words per side (common words filtered, English and some Hinglish) | BUILT+TESTED (unit and smoke) |
| Cleaner parsing: `<This message was edited>` marks removed, voice and video call lines counted as calls (not words), media placeholders in French, German, Spanish, Dutch, Portuguese and Italian exports, view-once "null" lines, quoted group-subject changes skipped | BUILT+TESTED (unit) |
| "Look at" range: the whole chat or its last 12 / 6 / 3 months or 30 days; every score and chart follows | BUILT+TESTED (unit: lastDays; smoke: chat-more) |
| Group chats: a table with each person's messages, share, words per message, conversations started and median reply | BUILT+TESTED (unit: perPerson; smoke: chat-more with a 3-person file) |
| Count a word or phrase: you vs them (and each person in a group), first and last time, busiest month; whole words only | BUILT+TESTED (unit: countPhrase; smoke: chat-more) |
| Clear message on the page when a file is not a chat, has too few messages or only one person; drop zone works from the keyboard; phone layout tightened | BUILT+TESTED (smoke: chat-more, a non-chat file) |
| `?demo=1` opens straight to the sample chat's results | BUILT |
| "Not you? Switch" on the results picks the other person without loading the file again | BUILT (checked in headless Edge) |
| "Look at" only offers ranges shorter than the chat (no "last 12 months" for a 5-month chat); months read "Jul 26" on charts and "Sept 2026" in the phrase count instead of "26-07" | BUILT (checked by screenshot) |
| Fix: reply-spread percentages sat on top of the coloured bars and were hard to read; they now sit beside them | BUILT (checked by screenshot, both themes) |
| Fix: the made-up sample chat ran from 5 pm to 6 am, so a quarter of it counted as "late night"; it now runs in the daytime and evening | BUILT (smoke) |
| A real export from your phone | Not checked yet (see TESTING.md) |
| AI read on a name-scrubbed sample | BUILT (needs Ollama or Claude) |
| Share card PNG (scores only) | BUILT |
| Light and dark theme (toggle in the header, follows the device until chosen); "you" amber and "them" blue are deepened in light for contrast, charts and heatmaps follow | BUILT (checked by screenshot, both themes; the share-card PNG stays dark) |

## What it measures
- Five scores out of 100:
  - **Balance**: who sends more messages and words.
  - **Initiative**: who starts conversations after a 6-hour gap.
  - **Responsiveness**: reply times.
  - **Warmth**: kind words, questions, emoji and sorry.
  - **Consistency**: how regularly you talk lately.
- The findings and next steps quote the actual numbers, for example "you started 71% of conversations".

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 07-chat-verdict` from the repo root on any system); it opens `/07-chat-verdict/` in your browser. Choose **Try a made-up sample chat** to see it without your own chat.
