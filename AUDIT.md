# Audit, December 2026

Each app was opened in headless Edge at 1280x860 and the code was read. This file lists what held each app back and what the upgrade pass changes. The status of each change is in the app's README.

## Across all apps

| Finding | Fix |
|---|---|
| Plain look: flat panels, no icons, weak hierarchy, and no visible focus ring for keyboard users | Refresh `shared/base.css`: type scale, elevation, `:focus-visible` rings, input and select styling, scrollbars, `prefers-reduced-motion` |
| No way back to the app list from an app | Shared header link to all apps |
| `window.confirm` / `alert` dialogs look like the browser's own | Add `FP.confirm` (styled dialog) and `FP.toast` with an Undo action |
| Several apps open on an empty screen, so a visitor sees nothing until they bring their own data | One-click sample data in Media Sorter (demo), Closetly, Project Planner and Reel Idea Lab |
| The landing page is a plain list of text cards | Landing page with icons, accent colours, search and keyboard navigation |

## Per app

| App | What held it back | Upgrade |
|---|---|---|
| Tripper | Search fields wrap badly, and the pin sits alone on its own row. No turn list, no arrival time, no voice | Compact search bar with a swap button, recent places, a turn-by-turn list, ETA and arrival time, spoken turn prompts, and Wake Lock during a ride |
| Media Sorter | The screen is empty until a folder is chosen. No drag and drop, no thumbnails | Drag and drop a folder, a plan preview with thumbnails, side-by-side duplicate groups, and a space-saved figure |
| NotchPrompter | No countdown, no cue marks, no sense of pace | 3-2-1 countdown, `[pause]` and `*emphasis*` cues, a pace meter against the target time, section jumps, and clicker keys (PageUp/PageDown) |
| Closetly | Empty with no closet, and no planning beyond today | Sample closet, a trip packing list driven by the forecast, laundry status, and a calendar of outfits worn |
| Bloom | Petals render as jagged, crumpled shards, the most visible defect in the repo | Smooth, curved petal geometry, softer lighting, a gradient sky and more flower forms |
| Puff Tracker | Bare onboarding and only basic charts | Hour-of-day heatmap, craving log with triggers, money saved, and goals |
| Chat Verdict | Results are mostly numbers | Activity timeline, reply-time distribution, initiator chart, top emoji and words |
| Freebuy | Flat red line under every product (empty price sparkline) | Real price sparklines, a cart, achievements, a daily bonus and price alerts |
| Project Planner | Empty first screen; Gantt has no today line or dependency arrows | Sample project, dependency arrows, today line, milestones, and `.ics` and Markdown export |
| Footed | Swipe cards have no motion; few personas | Swipe physics with fly-off animation, more personas, stats |
| Lyric Lab | No help with music or rhymes beyond the lyric text | Chord progression per genre and vibe, rhyme finder, tap tempo |
| Reel Idea Lab | BPM has to be typed in | Tap tempo, BPM detection from an audio file, hook and hashtag packs |

## Result

Every upgrade above has shipped, one commit per app. Each app also opens with sample data at `?demo=1`. What is tested is listed in each README; the points below are where the delivery differs from the plan.

- Puff Tracker: the "goals" are milestone badges, with money saved counted from the second week on.
- Freebuy: the daily bonus is the daily claim that was already there (100 coins, plus 25 for each day of the streak, up to 400). No second bonus was added.
- Lyric Lab: the rhyme finder uses a built-in list of 395 words, so rarer words may not find a rhyme.
- Reel Idea Lab: the song tempo is found in two passes, a coarse one and then a finer one. On click tracks it gives the exact BPM; on real songs it may land on half or double the tempo, so Tap is still offered.
- Not in the automated tests: video analysis in Reel Idea Lab, playback of the song in the preview, and the voice of Tripper's spoken turn prompts (only their distance rounding is unit-tested).
