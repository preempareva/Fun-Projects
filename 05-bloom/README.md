# Bloom

Type a name and a 3D flower grows from it. The same name always grows the same flower. Make a bouquet and send it as a link.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Flower from a name, sliders, bouquet | BUILT+TESTED (smoke) |
| Gift link with message and "Tap to bloom" reveal | BUILT+TESTED (smoke) |
| PNG and 6-second WebM export | BUILT |
| Offline PWA | BUILT |

## Features
- **Flower from a name**: the name picks the species shape, the colours, the petal count and the arrangement. The petals use a parametric shape laid out in a phyllotaxis spiral, around a seed head, on a stem with leaves.
- **Controls** for growth, fuzz and spin, plus orbit and zoom.
- **Bouquet** of up to 13 flowers. Save the ones you like.
- **Gift link**: the bouquet, the recipient's name and a message are encoded in the link itself, so no server is needed. The person who opens it sees "Tap to bloom".
- **Export** a PNG, or a 6-second WebM video of the flower blooming.

## Run
Uses ES modules and three.js from a CDN, so it must be served over http. Serve the repo root (`serve.cmd`), then open `/05-bloom/`. Gift links only work for other people once the app is hosted, for example on GitHub Pages.
