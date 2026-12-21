# Backing up Preem OS to GitHub

Everything logged in the app is saved in the browser and in the artifact's database on the owner's Claude account. The page itself cannot write to GitHub, so a Claude session does the backup when asked ("Back up Preem OS to GitHub", the message the Settings button copies).

## Steps for the Claude session

1. Read every collection from the artifact's database (slug `571c5b81-5fcc-4aee-82f6-0a3b2b5f678c`) with `db_list`, `as_file: true`, `limit: 1000`, following `nextCursor`. Collections: days, tasks, projects, cet, events, concerts, tunes, meta, runs, study, body, bucket.
2. Run `node tools/backup.mjs ../fun-projects/13-preem-os/backup <collection>=<saved file> ...`, naming every collection (an empty one as `name=`).
3. Copy `js/data.js` to `../fun-projects/13-preem-os/backup/data.js`.
4. In `fun-projects`: commit `13-preem-os/backup` with the counts in the message and push to `origin main`.
5. Write `meta/backup` in the artifact's database as `{at: <ISO time>, n: <total records>, u: <epoch ms>}` so Settings shows the date.

## Restoring

Settings → Import data → pick `backup/all.json`. Per record, the newer save wins, so nothing newer in the app is overwritten.

## What is in `backup/`

| File | Holds |
|---|---|
| `<collection>.json` | One collection, `{id: record}` |
| `all.json` | Every collection, the shape Import data takes |
| `backup.json` | When the backup ran and how many records each collection had |
| `data.js` | The personal data file: name, goal, Notion links, Replay, playlists, concert list, holidays, projects |

The Music tab's Replay card is drawn from `data.js` (`REPLAY`), so it is backed up with that file. The app stores no photos.
