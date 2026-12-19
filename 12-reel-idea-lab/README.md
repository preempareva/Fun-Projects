# Reel Idea Lab

Drop in your photos and clips, choose a template, and get a shot-by-shot reel plan timed to the beat. It also gives you an in-browser preview, editing steps for CapCut, and captions.

Nobody can promise virality, and this doesn't either. It gives you a clean hook, cuts on the beat and a loop, which help people watch to the end.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Photo analysis, template plan on the beat grid, shot list, preview player | BUILT+TESTED (smoke, with images) |
| Video analysis (frames, motion, in-points) | BUILT (not in the automated test) |
| Face detection | BUILT (only where the browser has `FaceDetector`; otherwise it falls back to skin tones) |
| AI punch-up | BUILT (needs Ollama or Claude) |
| CapCut steps, caption pack, print, JSON | BUILT |
| Tap tempo; BPM, beat phase and loudest section from a song file (decoded in the browser) | BUILT+TESTED (unit: click tracks at 84, 100, 120, 128 and 140 BPM; smoke: a generated 100 BPM WAV gives exactly 100) |
| Hook pack (5 styles × 3 lines, click to put on shot 1), hashtag pack by niche with toggles | BUILT+TESTED (unit + smoke) |
| 6 sample shots drawn on canvas, `?demo=1` | BUILT+TESTED (smoke) |
| Preview plays the song from its loudest part | BUILT (not in the automated test) |

## Features
- **Media analysis** (done locally):
  - Sharpness, exposure, contrast and colourfulness.
  - Faces and skin tones, and motion in videos.
  - A "hook score" that picks the strongest opener.
- **Six templates**: day in the life, before and after, travel montage, transformation / glow-up, recipe / how-to and product showcase.
- **Plan on the beat**:
  - Every cut lands on the beat grid at your BPM.
  - The hook shot lasts about 1 second.
  - The last shot is chosen to loop back into the first.
  - Each shot has an in-point for video, a camera move and on-screen text.
- **Preview player**: 9:16 canvas playback with Ken Burns moves, the text overlays and a beat click.
- **Export**: step-by-step CapCut instructions, a caption pack with hashtags, a print view, and JSON.

## Run
Serve the repo root (`serve.cmd`), then open `/12-reel-idea-lab/`.
