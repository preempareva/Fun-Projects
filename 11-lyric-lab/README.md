# Lyric Lab

Write song lyrics with real structure (verse, pre-chorus, chorus, bridge) in English, Hinglish or Hindi. Lock the lines you like and use **Rewrite it** for the rest.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Offline lyric engine (rhyming lines grouped by rhyme, song structure, hook) | BUILT+TESTED (smoke) |
| Lock lines and **Rewrite it** | BUILT+TESTED (smoke: the locked line is kept) |
| AI lyrics and single-line rewrite | BUILT (needs Ollama or Claude) |
| Syllable counts (Devanagari too), rhyme colours, chorus edits that update every repeat | BUILT |
| Copy, `.txt`, print sheet, Suno-style prompt, history | BUILT |

## Features
- **Generate**: choose a genre, a vibe, a structure and a topic. With AI it writes full lyrics. Without AI, the built-in engine builds rhyming lines.
- **Rewrite it**: a fresh take on every line you haven't locked, or the whole song if nothing is locked. ↻ on a line rewrites just that line.
- **Edit directly**: click any line to change it. Editing a chorus line updates every repeat of that chorus.
- **Writing aids**: a syllable count on every line and colours that show which line endings rhyme.
- **Export**: copy, download `.txt`, print a lyric sheet, or copy a ready-made style prompt for music tools such as Suno.

## Run
Serve the repo root (`serve.cmd`), then open `/11-lyric-lab/`, or open `index.html` directly.
