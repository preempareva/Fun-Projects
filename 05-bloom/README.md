# Bloom

Type a name and a 3D flower grows from it. The same name always grows the same flower. Make a bouquet and send it as a link.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Flower from a name, sliders, bouquet | BUILT+TESTED (smoke) |
| Gift link with message and "Tap to bloom" reveal | BUILT+TESTED (smoke) |
| Short gift links: the bouquet is packed into bits in the fragment (`#b...`, no JSON; defaults left out, repeated flower names stored once), e.g. 2 roses and a tulip for Riya is `#bER6KMAI0UAMBtFKAFESAkhSEg` (27 characters, was 166). Old `#g=` links still open | BUILT+TESTED (unit: round trip, old links, broken links; smoke: bloom-link, bloom-gift-short, bloom-gift) |
| Anonymous gifts: the gift view says "A bouquet for Riya" (or "A bouquet for you" with no name) and never names the sender unless they tick "Sign it with my name" (off by default). Copy shows a toast with the link length; Share uses the phone share sheet | BUILT+TESTED (unit + smoke; gift view checked by screenshot in light and dark) |
| PNG and 6-second WebM export | BUILT |
| Offline PWA (app files network first, three.js cached) | BUILT |
| Smooth petals: the old per-vertex jitter that made petals look crumpled is gone; fuzz now adds soft, low-frequency ruffles | BUILT (checked by screenshot) |
| Five forms: daisy, rose, tulip, lily (with stamens) and wild; picked from the name or chosen by hand, and carried in gift links | BUILT+TESTED (smoke: gift link with a form; shapes checked by screenshot) |
| Scene: soft shadows, gradient sky, drifting pollen, sheen on petals | BUILT |
| Link to one flower: `?name=Ria&form=lily&grow=6&color=1` | BUILT |
| 15 real flowers (rose, tulip, lily, daisy, sunflower, gerbera, cosmos, orchid, lotus, hibiscus, marigold, carnation, lavender, hydrangea, baby's breath) plus "wild", each in its real colours; a Colour picker lists that flower's real shades | BUILT (checked by screenshot, all 15) |
| Real bouquet: stems gathered and tied, heads in a dome (big flowers in the middle, fillers round the edge, sizes evened out so every flower shows), eucalyptus greenery, two-sheet paper wrap, ribbon and bow; wrap choice (kraft, blush, ivory, midnight, none) is carried in gift links | BUILT+TESTED (smoke; checked by screenshot with 2, 3, 7 and 11 flowers) |
| Sample data: the first visit opens a ready sample bouquet (8 flowers) and 5 saved flowers; the bouquet is kept between visits; "Clear" empties it and the sample never comes back | BUILT+TESTED (smoke) |
| Undo after removing a flower or clearing the bouquet (button in the message); Save skips a flower that is already saved; bouquet and saved chips work with Tab + Enter | BUILT+TESTED (smoke: bloom-extras) |
| Gift link summary under the gift fields ("The link holds 8 flowers: a sunflower, 2 roses..."), message counter, length limits (name 40, message 300) | BUILT+TESTED (smoke: bloom-extras) |
| Gift card after it blooms: "Inside: 2 roses, a lily and some baby's breath", a "Bloom again" button, and the bouquet lifted above the card | BUILT+TESTED (smoke: bloom-gift-extras; layout checked by screenshot) |
| Share button (phone share sheet), shown only where the browser has one | BUILT (no share sheet in the headless test browser) |
| Loading note, and a clear message with "Try again" if three.js cannot load or WebGL is off, instead of an empty page | BUILT+TESTED (smoke checks the note goes away; the failure path is not driven by a test) |
| Pasting another gift link into the same tab loads it (hash change) | BUILT |
| Layout: on wide screens the flower is centred in the space right of the panel; on phones the bouquet steps back so it fits above the panel, and the "?" and all-apps buttons move to the top | BUILT (checked by screenshot at 1280x860 and 390x844) |
| Reduced motion setting: the pollen stays still | BUILT |
| Light and dark theme (toggle at the top right, follows the device until chosen): light turns the night garden into a soft blush morning (sky, fog, ground, pollen) and the panel and gift card to match | BUILT (checked by screenshot, both themes, 1280x860 and 390x844) |
| Fix: changing the name, type, colour, sliders or dice while "Show the whole bouquet" was ticked changed nothing on screen; it now switches to that flower ("Add to bouquet" switches back). A `?name=` link also shows its flower instead of the saved bouquet | BUILT (checked in headless Edge; smoke still passes) |
| Gift card: "Grow one back" opens Bloom without the gift, so the person who got it can make their own | BUILT (checked by screenshot at 500px) |
| Picture and video are named "bouquet" when the bouquet is showing; the video button says so when the browser cannot record instead of failing; labels are tied to their fields for screen readers; the sample note goes once you change the bouquet | BUILT |

## Features
- **Flower from a name**: the name picks the flower (unless you choose one) and one of that flower's real colours (unless you choose one), plus the petal count and arrangement. The petals use a parametric shape laid out in a phyllotaxis spiral, around a seed head, on a stem with leaves. Lavender, hydrangea and baby's breath have their own builders (a spike of buds, a dome of florets, branching sprays).
- **Controls** for growth, fuzz and spin, plus orbit and zoom.
- **Bouquet** of up to 13 flowers. Save the ones you like.
- **Gift link**: the bouquet, the recipient's name and a message are packed into a short link (`giftcode.js`), so no server is needed. The person who opens it sees "A bouquet for <name>" and "Tap to bloom". It does not say who sent it unless the sender ticks "Sign it". The flower names (the seeds that shape each flower) are in the link in lower case, but are never shown.
- **Export** a PNG, or a 6-second WebM video of the flower blooming.

## Run
Uses ES modules and three.js from a CDN, so it must be served over http. Double-click `run.cmd` in this folder (or `node shared/run.mjs 05-bloom` from the repo root); it serves the repo and opens `/05-bloom/`. Gift links only work for other people once the app is hosted, for example on GitHub Pages.
