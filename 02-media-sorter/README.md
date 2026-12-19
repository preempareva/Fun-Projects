# Media Sorter

Point it at a messy photo and video folder. It plans a clean structure by date, finds duplicates, and moves the files only after you approve the plan. Everything happens on your computer and nothing is uploaded.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Plan by date from file names, exact duplicates to `_duplicates/`, apply, undo | BUILT+TESTED (smoke, on the browser's private file system) |
| "Folders created" stat; undo removes the empty folders it made | BUILT+TESTED (smoke) |
| JPEG EXIF date and MP4/MOV creation time | BUILT (not covered by a test yet; try a real camera folder, see TESTING.md) |
| Near-duplicates by perceptual hash (dHash) | BUILT |
| AI categories (local Ollama vision model) | BUILT (needs Ollama) |
| Watch mode (top folder, every 30 s) | BUILT |
| Demo folder: 14 generated photos (with exact copies and burst shots) written to the browser's private storage, then sorted for real | BUILT+TESTED (smoke) |
| Drag and drop a folder onto the page (Chrome / Edge) | BUILT (needs a real drag; headless tests cannot drag from the desktop) |
| Thumbnails, filter by name / type / duplicates, timeline of files per month, space held by duplicates | BUILT+TESTED (smoke) |

## Features
- **Date detection** in this order: JPEG EXIF date, then the MP4/MOV creation time, then the date in the file name (`IMG_20230514_...`, `Screenshot_2024-01-02-...`, WhatsApp names), then the file's modified time.
- **Layouts**: `Year/Month`, `Year/Month/Category`, `Category/Year` or `Year/Category`.
- **Duplicates**:
  - Exact copies are matched by SHA-256 fingerprint.
  - Near-duplicates are matched by perceptual hash. In each group, the sharpest and largest copy is kept and the rest go to `_duplicates/`.
- **Preview before moving**: the full plan, and each duplicate group side by side. Files already in place are skipped, and name clashes get a suffix.
- **Safe apply**: files are only moved, never deleted, and each move is logged to `_media_sorter_log.json`. The summary shows the number of **folders created** and files moved. **Undo** puts the last run back and removes the folders it created if they are now empty.

## Run
Needs Chrome or Edge, because it uses the File System Access API. Serve the repo root (`serve.cmd`), open `/02-media-sorter/`, and choose a folder. Try it on a copy of a folder first.
