# Reel Lab

A content studio for Instagram Reels and carousels that runs in the browser. A wine-red sidebar shows Home, Create, Calendar and Results, with the rest in three folded groups: Plan (what to post, scripts, hooks), Make (video editor, sort my clips, carousel, trial reels, my projects) and Publish (versions, schedule, comments and DMs, brand deals). The table below uses the internal page names. Everything you make stays in this browser.

Nobody can promise virality, and this app doesn't either. It helps you plan more, test more versions and repeat what your own numbers say works.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Area | What it does | Status |
|---|---|---|
| Home | Greeting, upcoming ideas, a quick idea box (Reel / Slides / Not sure), the pipeline, and a weekly review laid out as the next 7 days (free days show as free) | BUILT+TESTED (walkthrough) |
| Your profile (Brain) | Your niche, audience, voice, offer, comment word, proof and pillars. Every AI prompt reads it. Sample creator, backup download and restore | BUILT+TESTED |
| Strategist | Add inspo posts with their numbers, rank outliers against each account's median, "why these work" | BUILT+TESTED |
| Scriptwriter | Paste a winner, pick a mode, get 3 scripts in your voice; save, put on the calendar, open in the editor or carousel; copy the prompt | BUILT+TESTED |
| Hook bank | Add or generate hooks, score out of 100, filter by style, use on today's reel | BUILT+TESTED |
| Editor | Inspo and "what should change?", clips, moments (clip, from, to, speed, move, time, text), 8 looks, 7 text styles, photo cards, stickers, timestamps, generated beats or your own music with beat snap, voice-over, cut the pauses, b-roll, drag text on the preview | BUILT+TESTED (walkthrough) |
| Save video | Records the preview with sound into an MP4 (or WebM where MP4 recording is missing) | BUILT+TESTED (a 14 s MP4 saved in the walkthrough) |
| Versions | Make 3 to 20 versions with different hooks, looks and openers; preview, edit, select, save as videos (zip), schedule as trial reels | BUILT+TESTED |
| Trial reels | Daily queue, max 20 a day, approval per reel, "move to my feed" rule | BUILT+TESTED |
| Footage sorter | Bins (talking head, b-roll, remakes, screenshots, photos, to check), drag or tap to move, auto-sort, copy into folders where the browser allows | BUILT (drag and folder copy not in the automated test) |
| Carousel builder | 8 looks, 4:5 / 3:4 / 1:1, drag text and photo, copy a look from screenshots, write the text, use a script, zip of PNGs, caption, plan | BUILT+TESTED |
| Schedule | By hand, or a planner export (.ics with reminders, .csv); approval per post, re-approval when it changes | BUILT+TESTED |
| Calendar | Month grid, filters, drag or tap to move, statuses, ideas panel, month numbers | BUILT+TESTED |
| Results | Score out of 100 with reasons, pick the winner or top 3, your stats by hand or CSV, "analyse my stats" | BUILT+TESTED |
| Social manager | Queue, draft a comment reply, approve before copying, DM writer | BUILT+TESTED |
| Brand deals | Find brands, track status and notes, rough rate guide, pitch with approval | BUILT+TESTED |
| My Instagram | On first run (or when only the old Maya sample is there) my real public profile loads: @preempareva, 1,143 followers and 309 following, bio, highlights as pillars, the dates of my last 12 grid posts (all carousels, numbered) on the calendar, plus 6 post ideas built from real things and placed on real dates (an every-concert reel on New Year's Eve, my 2026 Apple Music Replay on 1 Jan, Seedhe Maut 4 times ranked, the 2027 concert bucket list, on Thursdays, the account's usual day) and 5 hooks that do not repeat them. A browser that loaded the first version is upgraded once, keeping anything I added or edited. Snapshot of 24 Dec 2026; likes, views and captions need a login, so Results starts empty. "Load my Instagram profile" in Your profile reloads it | BUILT+TESTED (smoke: seeds) |
| Posting rhythm (Home) | A square per week for the last 52 weeks and the next 4 (filled = posted, dashed = planned), last post, posts in 90 days, usual and longest gap, most-used weekday, week streak, and an optional posts-a-week goal with "this week: N of goal". Built only from the dates of posts marked posted (the real grid dates for the loaded profile); nothing is guessed | BUILT+TESTED (unit: reel-packs; smoke: reelmine) |
| Results: numbers for a posted post | Pick a posted post (e.g. a real grid post) to fill the title and type; the stat keeps that post's date. Engagement column, empty-state note, a check when likes exceed views | BUILT+TESTED (smoke: reelmine) |
| Safe restore | A partial or hand-edited backup (missing lists, text instead of a list) is filled in, so no page crashes | BUILT+TESTED (smoke: reelmine) |
| Sample data | The made-up sample creator (Maya: ideas, hooks, inspo, a month of plans, stats) loads from Your profile or `?demo=1`; "Clear everything" removes it for good | BUILT+TESTED (smoke: reelpro) |
| Light and dark theme | Toggle at the top of the sidebar (in the top bar on phones); a saved choice wins over the device setting | BUILT (checked by screenshot, desktop and 390x844) |

## Fixes (25 Dec 2026 audit)
- Schedule keeps overdue posts (a day in the past, not marked posted) in the list, marked "overdue", so you can still mark them posted. Before, they vanished from the page.
- "Clear everything" also deletes the clips, photos and songs stored in this browser. Before, the files stayed behind.
- Writing a script from an idea that already has a day attaches the script to that idea instead of adding a second post.
- Pressing Enter in the inspo link box on What to post opens the details form (it did nothing).
- Carousel: "Put on calendar" twice updates the same post instead of adding a duplicate; saving with no slides says so instead of making an empty zip.
- The Home idea box keeps its + button beside the text; the Calendar month arrows stay together on a phone; clip names are escaped in the Moments panel.

## Honest limits
- It does not read Instagram. Instagram does not let a web page fetch posts or stats, so you paste links and type numbers (or import a CSV).
- It never posts, DMs or comments for you. It prepares everything; you approve and post. "Instagram direct" posting would need Instagram's business API and a server, so it is listed as not here.
- Metricool and similar planners are covered by the .ics and .csv exports, not by a live connection.
- Without AI, the built-in writers use templates. Turn on AI for better words.

## AI
Same order as every app (see the root README): inside Claude it uses your Claude account; on your computer it uses Ollama when it is running; otherwise the built-in writers.

## Inside Claude
- Saving files (video, zip, PNG, backup, .ics) goes through Claude's download prompt; the page must declare the `downloads` capability.
- Recording a voice-over needs the `microphone` capability. Without it, add a voice file instead.
- If the frame blocks storage, the app still works but forgets on reload: use Your profile > Download backup.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 12-reel-lab` from the repo root on any system); it opens `/12-reel-lab/` in your browser. Add `?demo=1` to load the sample creator.
