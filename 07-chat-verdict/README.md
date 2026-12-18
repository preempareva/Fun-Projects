# Chat Verdict

Upload a chat export and see how balanced the conversation really is. Every score comes from counts in your chat, not guesses. The file is read in your browser and never uploaded.

## Supported exports
- **WhatsApp**: "Export chat" as a `.txt` or `.zip`, from Android or iOS. 12-hour, 24-hour and both date orders are detected.
- **iMessage**: text exported with `imessage-exporter`.

## What it measures
- Five scores out of 100:
  - **Balance**: who sends more messages and words.
  - **Initiative**: who starts conversations after a 6-hour gap.
  - **Responsiveness**: reply times.
  - **Warmth**: kind words, emoji and sorry.
  - **Consistency**: monthly trend.
- The findings and next steps quote the actual numbers, for example "you started 71% of conversations".
- Charts of messages per month, reply-time distribution, and time of day. There is also a full side-by-side comparison table.
- **AI read** (optional): sends a small sample with names replaced by "You" and "Them" to your local Ollama or the Claude API.
- **Share card**: a PNG with the scores only, never the messages.

## Run
Serve the repo root (`serve.cmd`), then open `/07-chat-verdict/`. Choose **Try a made-up sample chat** to see it without your own chat.
