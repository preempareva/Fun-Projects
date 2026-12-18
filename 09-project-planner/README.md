# Project Planner

Describe a project in one line, add your team, and get a realistic schedule: tasks, dependencies, a critical path and a deadline check. It takes part-time people, leave and holidays into account.

## Features
- **Generate a plan**: from templates (software, marketing, event, general) sized S to XL, or with AI. Tasks go to the least-loaded person on the matching team.
- **Scheduler**:
  - Uses working days, with dependencies, a forward and backward pass, slack and the critical path.
  - Part-time people and leave stretch the task durations.
  - Holidays are skipped.
- **Overview**: project status against the deadline, milestones, risks, team load (with a one-click rebalance), and what is due next.
- **Plan**: an editable table. Dependencies are written as task numbers, for example `2, 5`.
- **Gantt**: dependency arrows, today and deadline lines, the baseline shown as ghost bars, and zoom.
- **Board**: a drag-and-drop kanban with person and team filters.
- **People**:
  - Enter each person as "Name, Team, days/week".
  - Leave ranges are written as `2027-01-05..2027-01-09; ...`.
  - A weekly load heatmap and a "my tasks" view.
- **What-if**: see how far the end date moves if a task slips by N days, then apply the change. Save a baseline and compare drift.
- **Report**: a printable summary, or plain text to copy. Export JSON or CSV, and import JSON.

## Run
Serve the repo root (`serve.cmd`), then open `/09-project-planner/`, or open `index.html` directly. `schedule.js` also works in Node (`require('./schedule.js')`).
