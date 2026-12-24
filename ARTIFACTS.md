# Turning the apps into Claude artifacts

Every app works two ways:

1. **Inside Claude, as an artifact.** AI comes from the viewer's own Claude through the `sample` capability. Files are saved through the `downloads` capability.
2. **Downloaded and opened on a computer.** AI comes from Ollama when it is running. Without Ollama, each app uses its built-in offline logic.

`shared/ai.js` picks the right mode by itself. The pages already handle what the Claude frame blocks: native dialogs, print, storage, clipboard, and outside servers.

Paste the prompt below into Claude in the account that should own the artifacts. Use Claude Code with the claude-artifacts connector and this repo checked out, so it can publish whole folders.

---

## The prompt

```text
Publish every app in this repo (github.com/preempareva/Fun-Projects, checked out here) as a
proper Claude artifact, built from the code as it is. Some of these artifacts already exist in my
account as messy copies. Replace those, and don't create duplicates.

First, read before changing anything:
- README.md, ARTIFACTS.md and shared/ai.js. ai.js already does this, so keep it as is:
  - It picks the AI in this order: the viewer's Claude (claude.use('sample')), then Ollama on
    localhost:11434 (only outside Claude), then the built-in offline writers.
  - It saves files through claude.use('downloads').
  - It uses in-memory storage when localStorage throws.
  - It provides FP.confirm, FP.print and FP.toast in place of native dialogs.
- Each app folder NN-name/ and its README.

For each app folder 01-tripper ... 17-tenderbridge:

1. Find its existing artifact. Call list_artifacts and match on title or content. If there are
   several copies, keep the newest and republish onto its slug.
   - Show me the list of the other copies, and delete them only after I say yes.
   - If no artifact exists yet, create one.

2. Publish it with publish_files, as a multi-file artifact, files unchanged. Serve paths so that
   the folder's index.html is the entry and its relative links still resolve:
   - index.html at the root;
   - the app's own files beside it, under the same relative paths;
   - shared/ai.js and shared/base.css (plus anything else the page loads from ../shared/) under
     shared/. Then change only the "../shared/" prefix in that app's index.html to "shared/".
   Don't bundle, minify, rewrite or "clean up" the code. Don't inline it into one file. On a
   republish, use mode "replace" so stale files from the messy copies go away.
   - Fallback only if you cannot publish files (plain claude.ai chat): build ONE self-contained
     HTML per app. Inline shared/base.css, then the app's CSS, then shared/ai.js, then the app's
     scripts, in the order index.html loads them. Keep CDN script tags from allowed hosts
     (unpkg, cdn.jsdelivr.net/npm, cdnjs, Google Fonts). Change nothing else.

3. Declare capabilities with declare_capabilities (the whole declaration each time):
   - Every app: {sample: {images: true}, downloads: true}
   - 12-reel-lab: add microphone: {} for recording a voice-over. Without it, you add a voice
     file instead.
   - 03-notch-prompter: add microphone: {} and speech: {}. The voice-scrolling modes and the
     Meeting helper's listening use them. Without them you type the question, and Ollama or
     Claude still answers in the notch.
   - 13-preem-os: it already uses claude.use('db') for its data. Read its current declaration
     with read_declaration first, and keep db plus anything else already there.
   - 14-pit-wall uses no AI. Declare just {downloads: true}.
   - 15-opspilot: {sample: {images: true}, downloads: true}. It keeps its data in localStorage;
     inside Claude that may be memory only, so tell the viewer to use Data > Save a backup.
     Publish only the prototype files in 15-opspilot/. Leave out 15-opspilot/app/: that is the
     server application, which does not run as an artifact.
   - 16-marketlens: {sample: {images: true}, downloads: true}. Data in localStorage; tell the
     viewer to use Data > Save a backup. Publish only the prototype files (index.html, style.css,
     app.js, core.js, seed.js, plus shared/). Leave out 16-marketlens/app/, SMOKE_SNIPPET.js and
     INTEGRATION.md. It uses SAMPLE prices or the viewer's CSV and makes no market-data calls.
   - 17-tenderbridge: {sample: {images: true}, downloads: true}. Data in localStorage (key
     tenderbridge.v1); tell the viewer to use Data > Save a backup. Publish only the prototype
     files (index.html, style.css, app.js, core.js, seed.js, plus shared/). Leave out
     17-tenderbridge/app/, SMOKE_SNIPPET.js and INTEGRATION.md. PDF reading loads pdf.js from
     cdnjs; if that is blocked, pasting the tender text still works.
   For a new artifact: publish first, then declare. For an existing one that gains a
   capability: declare first, then publish.

4. Check every page. Each index.html already has <title> and
   <meta name="claude:search" content="..."> right after it; keep them. Hash routes must stay
   plain #name (Reel Lab uses #home, #editor, #calendar and so on).

5. Verify. After publishing, open each artifact URL and check that:
   - it loads with no console errors;
   - the AI button reads "Claude";
   - one AI action answers;
   - one Save or Export asks to download.
   Report per app: URL, what you checked, and anything that failed. Don't call it done without
   this list.

Limits that are expected inside Claude (don't "fix" them by adding servers or keys):
- Tripper: map tiles, place search and routing servers are blocked. It shows a grid map and a
  demo route so the ride and the pod still work. Real routes need the downloaded copy.
- Closetly: live weather and the smart background-removal model are blocked. You type the
  temperature yourself, and the fast cut-out is used instead.
- Media Sorter: the frame cannot open a folder for writing, so it makes a sorted copy as a zip
  (the originals are not touched). "Look closer with AI" sends small previews to the viewer's
  Claude, 6 photos per call.
- Bloom: gift links (#g=...) do not pass through artifact URLs, and Preview plays in the page.
- Printing is blocked. Print buttons explain this and point to Copy or Save.
- Anything saved in the browser may be forgotten on reload inside Claude. Each app has a backup
  or export button. Preem OS keeps its data in db.
- Ollama is never reached from inside Claude. It is for the downloaded copy.

Never put API keys in a page, and never add a server.
```

---

## Running a downloaded copy with Ollama

1. Install Ollama, then run `ollama pull llama3.2`. For apps that read photos, also run `ollama pull llama3.2-vision`.
2. Start Ollama so browser pages may call it. In PowerShell:
   ```powershell
   $env:OLLAMA_ORIGINS="*"; ollama serve
   ```
3. Double-click `run.cmd` in the repo root (needs Node 20+), which serves the repo and opens `http://localhost:8080/`. Use the server, not a double-clicked index.html: Bloom loads modules and several apps store data, which needs a real http:// address.
4. Each app finds Ollama by itself; the AI button shows "Ollama". To switch model, open that button.
