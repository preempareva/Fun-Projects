# Project Planner

Describe a project in one line, add your team, and get a realistic schedule: tasks, dependencies, a critical path and a deadline check. It takes part-time people, leave and holidays into account.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Scheduler: critical path, slack, milestones, working days, holidays, part-time, leave, cycles, slips, overloads | BUILT+TESTED (unit) |
| Plan from a template; every tab; what-if; baseline drift | BUILT+TESTED (smoke) |
| Risks, including "Key person unavailable" and the change-request rule | BUILT+TESTED (smoke) |
| Plan from AI | BUILT (needs Ollama or Claude) |
| Drag-and-drop board, CSV/JSON export, import, print report | BUILT |
| Sample project a few weeks in (done, in progress, one overdue, leave, a saved baseline); also `?demo=1` | BUILT+TESTED (smoke) |
| Calendar export (.ics): milestones and deadline, or every task, as all-day events | BUILT+TESTED (unit and smoke; not yet opened in Google Calendar or Outlook by a test) |
| Markdown summary: status, milestones table, task checklist per phase, risks; download or copy | BUILT+TESTED (unit and smoke) |
| Delete with undo | BUILT |
| My projects on first run: a personal timeline of every project from Notion, GitHub and the portfolio (college and research, analytics portfolio, learning, personal tools, Fun Projects apps and products), from `mine.js`. Dates marked `~` are estimates to fix in the Plan tab. Delete it like any project and it does not come back | BUILT+TESTED (smoke: seeds) |
| Gantt "Fit to screen": the whole timeline on one screen with a month, quarter or year grid, plus a range (everything, last 2 years, last 12 months, last 3 months; bars that ended earlier show "◀ month"); on by default for My projects, the zoom slider turns it off; re-fits on resize and on a phone | BUILT+TESTED (smoke: plannermine) |
| Gantt rows grouped under a coloured header per phase or area; click a bar or name to open its row in the Plan tab; dashed bars = estimated dates; "today" label no longer clipped | BUILT+TESTED (smoke: plannermine) |
| My projects view: its own Overview (finished, in progress, planned, finished this year, dates to check; recently finished; by area; now and next), no deadline, no team tabs (People, What-if hidden) | BUILT+TESTED (smoke: plannermine) |
| My projects Plan tab: start and end date pickers, a "~" box to mark or clear an estimate, "+ item" and "Add area" that start today; editing a start keeps the end date | BUILT+TESTED (smoke: plannermine) |
| Delete a task with Undo; board cards move with the arrow keys; tabs work with the arrow keys and announce the selected tab | BUILT+TESTED (smoke: plannermine covers undo) |
| Scheduler calendar grows with the plan (it stopped at 1,200 working days, about 4.6 years) | BUILT+TESTED (unit) |
| Team samples: the checkout sample and "Community meetup (sample)" no longer load on a fresh first run; `?demo=1` opens the checkout sample | BUILT+TESTED (smoke: plannersample) |
| Light and dark theme (toggle in the header, follows the device until chosen); phase colours and the Gantt grid redraw for each theme | BUILT (checked by screenshot, both themes, desktop and phone) |
| "Edit details": rename a project, change its goal, start date and deadline (the deadline must be after the start) | BUILT (checked in headless Edge, not in a smoke test) |
| Delete a phase (or area) with its tasks, with Undo; later tasks keep their place in line | BUILT (checked in headless Edge) |
| Deleting a task: whatever depended on it now waits for what it waited for, so a milestone no longer jumps back to the start; Undo restores everything | BUILT (checked in headless Edge) |
| Import checks the file: a non-JSON or non-plan file says so, and a plan with missing dates, owners or phases is repaired before saving (a bad file used to break the app on every reload) | BUILT (checked in headless Edge) |
| Import is a real button (keyboard works); "Open a sample instead" in the New project dialog; plan and people tables scroll sideways on a phone instead of squashing | BUILT (checked by screenshot at 500px) |

## Features
- **Generate a plan**: from templates (software, marketing, event, general) sized S to XL, or with AI. Tasks go to the least-loaded person on the matching team.
- **Scheduler**:
  - Uses working days, with dependencies, a forward and backward pass, slack and the critical path.
  - Part-time people and leave stretch task durations.
  - Holidays are skipped.
- **Risks** (on the Overview tab and in the report):
  - Deadline overrun or a thin buffer.
  - Overdue tasks.
  - Overloaded people.
  - **Key person unavailable**: whoever carries the most critical-path work, with a nudge to name a backup.
  - Leave that clashes with critical tasks.
  - Tasks with no owner.
  - Circular dependencies.
  - A standing scope-creep rule: **change requests go through the lead**, and the date impact is checked in What-if first.
- **Gantt** chart with dependency arrows, today and deadline lines, the baseline shown as ghost bars, and zoom.
- **Board**: a drag-and-drop kanban with person and team filters.
- **People**:
  - Enter each person as "Name, Team, days/week".
  - Leave ranges are written as `2027-01-05..2027-01-09; ...`.
  - A weekly load heatmap and a "my tasks" view.
- **What-if**: see how far the end date moves if a task slips, then apply the change. Save a baseline and compare drift.
- **Report**: a printable summary, or plain text to copy.
- **Import**: takes the "Plan file (.json)" from Export. It does not read the CSV.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 09-project-planner` from the repo root on any system); it opens `/09-project-planner/` in your browser, or open `index.html` directly. `schedule.js` also works in Node (`require('./schedule.js')`).
