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
| Gantt "Fit all": the whole timeline on one screen with a month, quarter or year grid; on by default for My projects, the zoom slider turns it off | BUILT (screenshot checked) |
| Team samples: the checkout sample and "Community meetup (sample)" no longer load on a fresh first run; `?demo=1` opens the checkout sample | BUILT+TESTED (smoke: plannersample) |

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

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 09-project-planner` from the repo root on any system); it opens `/09-project-planner/` in your browser, or open `index.html` directly. `schedule.js` also works in Node (`require('./schedule.js')`).
