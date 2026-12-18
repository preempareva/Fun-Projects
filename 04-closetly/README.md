# Closetly

Your wardrobe on your phone. Take photos of your clothes, get an outfit for today's weather, and check whether something new goes with what you already own. All photos stay on your device (IndexedDB).

## Features
- **Add an item**:
  - The background is removed automatically (with a tolerance slider) and the photo is cropped.
  - The main colours are detected.
  - The category, warmth and occasion can be filled in with AI, or you can set them yourself.
- **Today**:
  - Uses Open-Meteo weather for your city (or GPS) to work out how warm you need to be.
  - Picks a top and bottom, or a dress, plus shoes, and a jacket when it is cold.
  - Choices are scored on colour harmony and how recently you wore them.
  - Shuffle for another outfit, and log what you wore.
- **Closet**: filter by category, colour or season, and sort by most worn, least worn or cost per wear.
- **Avatar builder**: dress a figure with your own items and save outfits.
- **Shopping check**: add a photo of something you are thinking of buying. It shows the similar items you already own, a "pairs with" score, and a try-on view.
- **Insights**: clothes you never wear, your most-worn colours, and cost per wear.
- Export and import a full backup, with images, as JSON.
- Installable PWA that works offline.

## Run
Serve the repo root (`serve.cmd`), then open `/04-closetly/`. On a phone, choose **Add to Home Screen**.
