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
| Chord progressions for every genre, in a major or minor key from the vibe; transpose, capo hint, chords shown above each section and in the `.txt` | BUILT+TESTED (unit and smoke) |
| Rhyme finder: perfect and near rhymes with syllable counts, from a built-in word list plus your song's line endings; `Aa` on a line searches its last word | BUILT+TESTED (unit and smoke). English only; the word list is small (395 words) |
| Tap tempo (median of recent taps), metronome, "use in music prompt" | BUILT+TESTED (unit and smoke; the metronome sound is not checked) |
| `?demo=1` opens an offline draft with chords | BUILT |
| Undo (button or Ctrl+Z): goes back before "Write my song", "Rewrite it", a one-line rewrite, a typed edit or opening a saved song (last 30 steps) | BUILT+TESTED (smoke: lyric-draft) |
| Autosaved draft: the song you are working on, with its settings, comes back after a reload or a closed tab | BUILT+TESTED (smoke: lyric-draft) |
| Song size under the title (sections, lines, words) | BUILT+TESTED (smoke: lyric-draft) |
| Saved songs show the language and the first hook line; Delete asks first | BUILT+TESTED (smoke: lyric-draft) |
| Fix: emptying a line and clicking away left a blank row; the old text now comes back. A one-line rewrite that finds nothing says so instead of failing silently | BUILT |
| Sample data on first run: three saved songs in History (indie folk, Hinglish Bollywood, pop), written by the offline engine and titled "(sample)"; Delete removes them and they do not come back | BUILT+TESTED (smoke: seeds) |
| Light and dark theme: toggle in the header; light is blush paper with a deep rose accent, and the rhyme colours switch to darker shades so they stay readable | BUILT (checked by screenshot, desktop and 390x844) |
| Fix: Save after "Rewrite it" updated the saved song instead of adding a copy; opening a saved song now updates the chord chart to its genre and vibe; the draft keeps the transpose, the major or minor choice, "Show chords" and a tapped tempo | BUILT (checked in headless Edge) |
| Offline writer: a rhyme pair starts in a group of lines with enough unused lines left, so fewer pairs end on words that do not rhyme | BUILT (checked over 300 generated songs; still not perfect, AI writes better) |

## Features
- **Generate**: choose a genre, a vibe, a structure and a topic. With AI it writes full lyrics. Without AI, the built-in engine builds rhyming lines.
- **Rewrite it**: a fresh take on every line you haven't locked, or the whole song if nothing is locked. ↻ on a line rewrites just that line.
- **Edit directly**: click any line to change it. Editing a chorus line updates every repeat of that chorus.
- **Writing aids**: a syllable count on every line and colours that show which line endings rhyme.
- **Export**: copy, download `.txt`, print a lyric sheet, or copy a ready-made style prompt for music tools such as Suno.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 11-lyric-lab` from the repo root on any system); it opens `/11-lyric-lab/` in your browser, or open `index.html` directly.
