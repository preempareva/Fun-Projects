# Media Sorter

Point it at a messy photo and video folder. It plans a clean structure by date, finds duplicates, and moves the files only after you approve the plan. Everything happens on your computer and nothing is uploaded.

## Features
- **Date detection** in this order: JPEG EXIF date, then the MP4/MOV creation time, then the date in the file name (`IMG_20230514_...`, `Screenshot_2024-01-02-...`, WhatsApp names), then the file's modified time.
- **Layouts**: `Year/Month`, `Year/Month/Category`, `Category/Year`, or `Year/Category`.
- **Categories**: Camera, Screenshots, WhatsApp, Videos, Documents. You can also turn on AI tags (food, people, travel and so on), which use a local Ollama vision model.
- **Duplicates**:
  - Exact copies are matched by SHA-256 fingerprint.
  - Near-duplicates are matched by a perceptual hash (dHash). In each group, the sharpest and largest copy is kept and the rest go to `_duplicates/`.
- **Preview before moving**: the full move plan, with each duplicate group side by side. Files that are already in the right place are skipped, and name clashes get a suffix.
- **Safe apply**: each move is logged to `_media_sorter_log.json`. **Undo** puts the last run back.
- **Watch mode**: every 30 seconds it sorts new files that appear at the top of the folder.

## Run
Needs Chrome or Edge, because it uses the File System Access API. Serve the repo root (`serve.cmd`), open `/02-media-sorter/`, and choose a folder. Try it on a copy of a folder first.
