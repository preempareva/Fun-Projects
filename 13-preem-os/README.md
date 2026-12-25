# Preem OS

A phone-first personal dashboard. It covers the day (calendar and habits), training (muscles trained, body measurements, runs), exam prep for CAT, MBA CET and GMAT, projects, and music. It is plain HTML, CSS and JavaScript, with no build step and no dependencies.

## Tabs

| Tab | What it does |
|---|---|
| Home | One-tap logging for gym, runs and study, with the muscle you have gone longest without training. The header says whether today is an office day, a holiday, leave or the weekend; on the 1st and 3rd Monday the training card says the gym is closed. Also a countdown to the body goal, agenda, habits, the week at a glance, a playlist for the moment and open tasks. |
| Calendar | Month grid, Sunday to Saturday. Events are coloured by type (work, gym, study, personal, gig, leave, holiday) and can repeat daily or weekly, with an end date and skipped days. Mon–Fri are office days (a purple line on top of the cell) unless they are holidays (green) or leave (pink). **+ Leave** takes a date range and skips weekends; the year's leave days are counted. Each day shows dots for gym, run and study, and opens a day view. Gigs, exam dates, holidays, the goal date and "Gym closed" on the 1st and 3rd Monday appear on their own. |
| Gym | The gym is shut on the 1st and 3rd Monday of the month: a banner shows on those days and a line gives the next one. No fixed split: train when you feel like it and log only the muscles (chest, back, triceps, biceps, legs, shoulders, abs). Shows sessions per muscle this week and over 4 weeks, days since each muscle was trained, abs sessions against 3 a week, and weight, waist and body-fat logging toward a target date. The running log takes treadmill or outdoor runs, km, time, pace and type, with weekly km and best pace. |
| Exams | CAT, MBA CET and GMAT, each with a date countdown, hours logged, questions and accuracy. The syllabus lists all 104 topics from the Notion page "CAT and GMAT" in its order, as collapsible headings with a tick box and a note per topic. Picking an exam shows only its topics and its pattern (CAT and GMAT from Notion; CET written separately, as Notion has none). Study sessions can be logged for any date. Mock scores: CAT out of ~204, CET out of 200, GMAT out of 805. |
| Build | Projects by type (work, side, past, extracurricular) and status, each with its own tasks. Also loose tasks and what was done this week. |
| Music | Yearly listening stats, playlists grouped by moment, artist playlists, gig tracking and a concert ticklist: artists still to see, artists seen with how many times and which shows. |
| Theme | Deep blue night or a light "morning sky" theme; the toggle sits next to the settings gear on Home and follows the device until you pick. |

## Run it

In this repo: double-click `run.cmd` in this folder (or `node shared/run.mjs 13-preem-os` from the repo root). It serves the repo, opens the dashboard, and stops with Ctrl+C.

On its own:

```sh
git clone <this repo> preem-os && cd preem-os
cp js/data.example.js js/data.js   # then put your own name, goal date, links and playlists in it
npm start                          # serves on http://localhost:5173
```

Any static server works, for example `python -m http.server`. Opening `index.html` straight from disk also works, but some browsers keep `localStorage` per file path.

## Your data

- `js/data.js` holds personal facts: your name and role, the goal date, Notion links, listening stats, playlists, the concert ticklist (`BUCKET`), office holidays (`HOLIDAYS`) and the projects to load on first run. Projects and the ticklist are loaded once with fixed ids, so ticks made in the app are never overwritten. It is committed and published with the site, so the live page matches the Claude artifact; `LOG` carries records logged in the artifact, added once per browser and never over a newer local save.
- `js/data.example.js` is the public sample. It is used only when `js/data.js` is missing, which is how a fresh clone runs.
- Everything you log (days, runs, study sessions, syllabus ticks, body measurements, events and leave, tasks, projects, gigs, the concert ticklist) is stored in the browser's `localStorage` under keys that start with `preemos:`. **Settings → Export data** saves it all as JSON.
- When the page runs as a Claude artifact with the `db` capability, it also mirrors every record to that store. Data then follows you across devices: the newest write wins for each record.

## Layout

```
index.html            markup and script order
css/style.css         dark theme, layout, calendar grid
js/data.example.js    sample personal data (committed)
js/data.js            your personal data (published)
js/core.js            helpers, storage and sync, training, exam and calendar models, nav, charts
js/home-calendar.js   Home and Calendar tabs, event forms
js/gym-exams.js       Gym and Exams tabs, gym, run, body, study and mock forms
js/build-music.js     Build and Music tabs, day view, settings, render and boot
tests/qa.mjs          headless check of every tab and form
```

## Tests

```sh
npm test
```

This opens the app in headless Edge or Chrome (set `BROWSER` to point at another one) twice:

- with your `js/data.js` on a desktop viewport;
- with the sample data on a 390 px phone viewport.

Each run draws every tab and opens every form. It fails on any script error, a tab that does not draw, a form that does not open, or a page wider than the screen. It also checks that the gym log is muscles only, calendar weeks start on Sunday, the syllabus follows Notion order and filters by exam, ticks save, the concert ticklist loads, office, leave and weekend days are told apart, and the gym shows closed on the 1st and 3rd Monday only. It also checks that Export saves a `.json` file in a normal browser, that an empty weight or waist shows a dash and opens the measurement form, that forms open as dialogs and give focus back when closed, and that a new day redraws the page. Finally it checks the 25 Dec audit fixes: Skip removes the day you opened the event from (the first day too), an artist with an apostrophe can be removed, deleting a project deletes its tasks, saved tracks can be removed, and a JSON file that is not an export is refused.

## Recent fixes (Dec 2026)

- **Export data** saves a `preemos-<date>.json` file in a normal browser; before, outside Claude it only copied to the clipboard.
- Left open past midnight, the page now redraws for the new day (checked every minute and when the tab comes back; not while a form is open).
- If the browser cannot save (storage full or blocked), a message says so once instead of failing silently.
- Home: an empty weight or waist shows "–" and "tap to log" (it showed "Log" as if it were a value); with no gym sessions at all, the training line says how to start instead of "Chest, never trained".
- Forms open as dialogs for screen readers and give focus back when closed; the current tab is marked in the bottom bar; messages stay up longer when they are long.
- "Skip" on a repeating event skips the day you opened it from (Home agenda, day view or calendar). Before, it skipped the calendar's selected day, and skipping the first day did nothing.
- Removing an artist whose name has an apostrophe (Guns N' Roses) failed; it works now.
- Deleting a project also deletes its tasks; tasks left from a project deleted earlier show under Loose tasks instead of being counted but hidden.
- Saved tracks and past gigs have a remove button. "Done this week" on Build counts from Sunday, like Home.
- Import says when a file is not a Preem OS export. Settings says plainly that sync is off outside Claude.
- The goal card and targets use the goal text and year from `js/data.js` instead of fixed words. Tick buttons name the task, topic or artist for screen readers.
- Storage format and your data files are unchanged.

`npm run shots` also saves screenshots of every tab to `shots/`.

## Notes

- Exam patterns shown on the Exams tab are planning notes. Check the official CAT, CET and GMAT sites before the exam.
- Syllabus ticks are stored per section, heading and topic, so a topic that appears twice (Assumption, Inference) is ticked separately in RC and CR.
- Apple Music has no API the page can call, so listening stats are typed into `js/data.js` from the yearly Replay.
