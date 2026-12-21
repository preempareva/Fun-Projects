# Preem OS

A phone-first personal dashboard. It covers the day (calendar and habits), training (muscles trained, body measurements, runs), exam prep for MBA CET and GMAT, projects, and music. It is plain HTML, CSS and JavaScript, with no build step and no dependencies.

## Tabs

| Tab | What it does |
|---|---|
| Home | One-tap logging for gym, runs and study, with the muscle you have gone longest without training. Also a countdown to the body goal, agenda, habits, the week at a glance, a playlist for the moment and open tasks. |
| Calendar | Month grid. Events are coloured by type (work, gym, study, personal, gig) and can repeat daily or weekly, with an end date and skipped days. Each day shows dots for gym, run and study, and opens a day view. Gigs, exam dates and the goal date appear on their own. |
| Gym | No fixed split: train when you feel like it and log only the muscles (chest, back, triceps, biceps, legs, shoulders, abs). Shows sessions per muscle this week and over 4 weeks, days since each muscle was trained, abs sessions against 3 a week, and weight, waist and body-fat logging toward a target date. The running log takes treadmill or outdoor runs, km, time, pace and type, with weekly km and best pace. |
| Exams | Study sessions can be logged for any date, with exam, section, topic, minutes, questions and correct answers. Shows accuracy and an 8-week hours chart. Syllabus coverage for each topic is tagged CET, GMAT or both. Mock scores: CET out of 150, GMAT out of 805. Exam-date countdowns. |
| Build | Projects by type (work, side, past, extracurricular) and status, each with its own tasks. Also loose tasks and what was done this week. |
| Music | Yearly listening stats, playlists grouped by moment, artist playlists and gig tracking. |

## Run it

```sh
git clone <this repo> preem-os && cd preem-os
cp js/data.example.js js/data.js   # then put your own name, goal date, links and playlists in it
npm start                          # serves on http://localhost:5173
```

Any static server works, for example `python -m http.server`. Opening `index.html` straight from disk also works, but some browsers keep `localStorage` per file path.

## Your data

- `js/data.js` holds personal facts: your name and role, the goal date, Notion links, listening stats, playlists and the projects to load on first run. Git ignores it, so it never reaches the repo.
- `js/data.example.js` is the public sample. It is used only when `js/data.js` is missing, which is how a fresh clone runs.
- Everything you log (days, runs, study sessions, body measurements, events, tasks, projects, gigs) is stored in the browser's `localStorage` under keys that start with `preemos:`. **Settings → Export data** saves it all as JSON.
- When the page runs as a Claude artifact with the `db` capability, it also mirrors every record to that store. Data then follows you across devices: the newest write wins for each record.

## Layout

```
index.html            markup and script order
css/style.css         dark theme, layout, calendar grid
js/data.example.js    sample personal data (committed)
js/data.js            your personal data (git-ignored)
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

Each run draws every tab and opens every form. It fails on any script error, a tab that does not draw, a form that does not open, or a page wider than the screen. It also checks that the gym log is muscles only and that calendar weeks start on Sunday.

`npm run shots` also saves screenshots of every tab to `shots/`.

## Notes

- Exam patterns shown on the Exams tab are planning notes. Check the official CET and GMAT sites before the exam.
- Apple Music has no API the page can call, so listening stats are typed into `js/data.js` from the yearly Replay.
