# Media Sorter

Point it at a messy photo and video folder. It looks at every picture, works out what is in it, groups photos into events, finds duplicates, and sorts everything into folders after you approve the plan. Nothing is uploaded unless you turn on "Look closer with AI".

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Plan by date from file names, exact duplicates to `_duplicates/`, apply, undo | BUILT+TESTED (smoke, on the browser's private file system) |
| "Folders created" stat; undo removes the empty folders it made | BUILT+TESTED (smoke) |
| What's in each photo, on the device (vision.js): people, nature, documents and receipts, screenshots, memes and graphics, night shots, blank shots, plus blurry and dark flags | BUILT+TESTED (unit tests on synthetic pixels; checked on 15 real app screenshots and 16 Windows wallpapers, see below) |
| Look closer with AI: category, tags, caption, people count and quality per photo. Claude inside Claude (6 photos per call), Ollama vision locally (one per call) | BUILT+TESTED (against a stand-in Claude and a stand-in Ollama; not yet against a real model) |
| Events: photos close together in time (break of 3 h to a day) grouped and named, e.g. `2024-07-03 to 07-05 3-day beach` | BUILT+TESTED (unit + demo) |
| Fix a category by hand (click a photo in "What's in them"); the plan follows | BUILT+TESTED (walkthrough) |
| `_review/Blurry`, `_review/Blank`, `_review/Dark` option; rename to `2024-05-12 1830 beach sunset.jpg` option | BUILT+TESTED (walkthrough) |
| Search by what is in the photo (beach, dog, receipt), file name or folder | BUILT+TESTED (walkthrough) |
| Sorted copy as a zip (any browser, and inside Claude), plan as CSV | BUILT+TESTED (zip extracted and checked) |
| JPEG EXIF date, EXIF inside HEIC / PNG / WebP, MP4/MOV creation time; dates before 1995 or in the future ignored | BUILT (EXIF not covered by a test yet; try a real camera folder) |
| Near-duplicates by perceptual hash (dHash, noise-steady), only between pictures of the same shape | BUILT+TESTED (demo bursts) |
| Every folder inside the chosen one, at every level. Only its own `_duplicates` / `_review`, hidden (`.name`) and system folders are skipped; folders that cannot be opened are named, not fatal | BUILT+TESTED (4 levels deep, in both move and zip-copy mode) |
| "Found in" tab: each folder with its photos, videos, size and main contents; click one to see its files. "Folders looked in" count | BUILT+TESTED (walkthrough) |
| Remove folders left empty after sorting (on by default; undo brings them back; a folder with other files in it stays) | BUILT+TESTED (walkthrough + smoke) |
| Watch mode (top folder, every 30 s) | BUILT |
| Demo folder: 22 drawn files (copies, bursts, people, documents, a meme, night, blank and blurry shots, a day out) | BUILT+TESTED (smoke + walkthrough) |
| Drag and drop a folder or photos | BUILT (needs a real drag; headless tests cannot drag from the desktop) |
| Faces | Uses the browser's FaceDetector where it exists (Chrome on Mac and Android); elsewhere skin tones in the middle of the picture |

## How it tells pictures apart (no AI)
- **Screenshots**: a screen is made of a few exact colours (backgrounds, cards, bars), at a screen size or shape. Camera photos have sensor noise, so even a clear sky is thousands of slightly different colours. Named screenshots always count.
- **Documents and receipts**: rows that switch between dark ink and light paper many times, on a mostly white, low-colour picture.
- **Memes and graphics**: few exact colours with text, at a shape that is not a screen.
- **People**: a detected face, or skin tones filling the middle of the picture with real detail around them.
- **Nature and outdoors**: lots of green, or sky at the top.
- **Night**, **Blank or dark**, **Blurry**: brightness, how flat the picture is, and sharpness.

It is a good first sort, not perfect. Abstract art with warm colours can read as people. Turn on "Look closer with AI" for pets, food, places, events and captions, or fix a photo by hand.

Checked on real images: 14 of 15 real app screenshots read as screenshots (one at an unusual 1280x900 size read as a graphic). No smooth wallpaper render read as a screenshot, and both real lake photos read as nature.

## Run
- **Chrome or Edge on a computer**: serve the repo root (`serve.cmd`), open `/02-media-sorter/`, and choose a folder. Files are moved inside it, with undo. Try it on a copy of a folder first.
- **Any other browser, or inside Claude as an artifact**: choose a folder or photos. You get a sorted copy as a zip and your originals are not touched.
- **AI locally**: `ollama pull llama3.2-vision` (or pick a smaller vision model such as `moondream` in the AI settings), start Ollama with `OLLAMA_ORIGINS=*`, then tick "Look closer with AI".
