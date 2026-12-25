# Closetly

Your wardrobe on your phone. Take photos of your clothes, get an outfit for today's weather, and check whether something new goes with what you already own. All photos stay on your device (IndexedDB).

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| **Smart** background removal: ML segmentation running in the browser | BUILT+TESTED (smoke: a synthetic shirt on stripes where Fast mode fails; real photos not tested yet, see TESTING.md) |
| **Fast** background removal (flood fill), offline fallback | BUILT+TESTED (smoke) |
| Colour palette, outfit of the day, avatar builder, shopping check | BUILT+TESTED (smoke) |
| Weather (Open-Meteo) driving warmth | BUILT (not in the automated test) |
| AI auto-tagging | BUILT (needs Ollama or Claude) |
| Insights, wear log, cost per wear, export/import, offline PWA | BUILT |
| Sample closet: 13 drawn garments with 60 days of wear history, one click from an empty closet | BUILT+TESTED (smoke) |
| Sample data on first run: the sample closet and two saved outfits load by themselves; "Clear sample data" in the Closet tab removes both, and they do not come back | BUILT+TESTED (smoke: seeds) |
| Trip packing: per-day outfits from the Open-Meteo forecast (up to 16 days ahead, or an assumed temperature), re-wears bottoms and shoes, adds a layer on cold or rainy days, checklist and copy | BUILT+TESTED (unit: planner; smoke: assumed temperature. The live forecast path needs a destination and network) |
| Laundry: worn tops and dresses go to a laundry basket and drop out of daily picks until marked clean | BUILT+TESTED (smoke) |
| Wear calendar, last 5 weeks | BUILT+TESTED (smoke) |
| Delete with undo; the offline cache now updates straight away (network first) | BUILT |
| "Wore it today" and "I wore this" can be undone from the message (wear log and laundry go back as they were) | BUILT+TESTED (smoke: closetmore) |
| Wear dates use your own calendar day (a wear logged after midnight no longer lands on yesterday's UTC date) | BUILT+TESTED (unit) |
| Closet search (name, brand, colour, category, season, occasion) with a "Show everything" button when nothing matches | BUILT+TESTED (smoke: closetmore) |
| Item details: number of wears, when last worn, cost per wear and the pieces it is most often worn with | BUILT+TESTED (unit: itemStats; smoke: closetmore) |
| Keyboard: closet tiles, outfit-builder pieces, laundry and saved outfits open with Enter or Space; tabs scroll sideways on phones | BUILT+TESTED (smoke: Enter on a tile) |
| Import checks every item (needs an id and a photo, fixes unknown categories, bad prices and dates), reports what it skipped, and adds saved outfits instead of replacing yours | BUILT+TESTED (unit: normalizeImport) |
| Shopping check: shows progress while it cuts out the photo, re-scores when you change the category or price, says when your closet has nothing to pair it with; photos the browser cannot open give a clear message | BUILT |
| Add / edit item: Enter in a field saves (it used to close the form without saving); the suggested name follows the category ("Navy bottom", not "Navy top"); negative prices are stored as 0; the photo picker offers the gallery as well as the camera on phones | BUILT (checked in headless Edge) |
| Trip packing looks up a typed destination when you press Plan (no need to press Find first); place search prefers an exact name and takes "Name, Country"; shows region and country so you can see which place it found | BUILT (checked against the live Open-Meteo search) |
| Closet tiles in the laundry have a "Clean" button; deleting a saved outfit can be undone; empty-state messages for Today, the outfit builder and the shopping check say what to do next | BUILT (checked in headless Edge) |
| Light and dark theme: the original cream look plus a warm dark one (toggle in the header after "+ Add item", follows the device until you pick one) | BUILT (checked by eye in headless Edge screenshots, desktop and phone width) |

## Background removal
- **Smart** (default): the [`@imgly/background-removal`](https://github.com/imgly/background-removal-js) IS-Net model.
  - Loaded only the first time you use it. The quantised model, about 40 MB, downloads once and is then cached by the browser.
  - The photo never leaves your device; the model runs locally in WebAssembly. It copes with beds, patterned floors and hangers.
  - About 20 seconds the first time (including the download), and a few seconds per photo after that.
- **Fast**: a flood fill from the photo's edges, with a strength slider. It works offline and instantly, but only on **plain** backgrounds. A patterned sheet or floor will break it. It is used automatically if the smart model can't load, for example when you are offline.
- **Off**: keeps the whole photo.

The smart library is AGPL-3.0. It is loaded from a CDN, and this repo is public source.

## Other features
- **Today**:
  - Uses Open-Meteo weather for your city (or GPS) to work out how warm you need to be.
  - Picks a top and bottom, or a dress, plus shoes, and a jacket when it is cold.
  - Choices are scored on colour harmony and how recently you wore them.
  - Shuffle for another outfit, and log what you wore.
- **Closet**: filter and sort by category, colour, season, most worn, least worn or cost per wear.
- **Avatar builder** with saved outfits.
- **Shopping check**: add a photo of something you are thinking of buying. It shows the similar items you already own, a "pairs with" score, and a try-on view.
- **Insights**: clothes you never wear, your most-worn colours, and cost per wear. Full backup and restore with images.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 04-closetly` from the repo root on any system); it opens `/04-closetly/` in your browser. On a phone, choose **Add to Home Screen**.
