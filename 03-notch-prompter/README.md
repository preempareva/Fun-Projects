# NotchPrompter

A teleprompter that sits at the top of your screen, next to the webcam, so you keep eye contact on calls and recordings. It comes in two versions: a web app, and a Windows desktop app that screen shares can't see.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Constant-speed scrolling, current-line highlight, saved scripts, `.txt` open | BUILT+TESTED (smoke) |
| Font choice: System sans, Georgia, Consolas | BUILT+TESTED (smoke) |
| **Replace script** from the clipboard, with undo | BUILT (the button is checked; clipboard permission needs a real click) |
| Script helper offline: talking points, shorten, more casual, 30 s / 1 min / 2 min | BUILT+TESTED (smoke, offline mode) |
| Voice-activated scrolling (mic level) and follow-my-speech (speech recognition) | BUILT (needs a real mic) |
| Pop-out window that stays on top (Chrome / Edge) | BUILT |
| Script marks (web app): `# Section` headings with a jump list, `[pause]` cues that hold the scroll 1.5 s, `*emphasis*` | BUILT+TESTED (smoke) |
| 3-2-1 countdown, elapsed time, target length with ahead / behind pace, "Fit speed to target", progress bar | BUILT+TESTED (smoke) |
| Click or tap the text to start / pause (cancels the countdown too) | BUILT+TESTED (smoke) |
| Run-time estimate under the Speed slider ("whole script takes ~1m 40s at this speed", pause cues included) | BUILT+TESTED (smoke) |
| At the end: the notch says "end of script" and the button reads "Start again", which restarts from the top | BUILT+TESTED (smoke) |
| The script on screen is kept as the draft however it got there (typing, a saved script, a .txt file, the helper), so a reload keeps it | BUILT+TESTED (smoke) |
| Delete a saved script with Undo | BUILT+TESTED (smoke) |
| **New** (empty script) and **Save .txt** (download the script); New, Open .txt, a saved script and the script helper all keep the old text on the box's Ctrl+Z | BUILT (undo checked in headless Edge) |
| Start on an empty script says so instead of counting down over nothing; keyboard shortcuts ignore Ctrl / Cmd / Alt combinations (Ctrl+A no longer triggers "answer") | BUILT (checked in headless Edge) |
| The pop-out keeps working when started before the first countdown (it used to throw on Start) | BUILT (checked in headless Edge's Document Picture-in-Picture) |
| Space on a focused button presses only that button (no double toggle); pop-out errors show a message; notch fits narrow phone screens | BUILT |
| Presentation clicker keys: PageDown / PageUp (or arrows) jump a paragraph, B / `.` pause | BUILT (keys checked in code; try your clicker, they usually send these keys) |
| **Meeting helper** (web): hears the call, spots questions, shows a short answer in the notch from your notes; type a question or press A; Esc goes back to the script | BUILT+TESTED (walkthrough with a fake Ollama and a fake Claude; real speech needs a real mic) |
| **Ask AI** (desktop, Ctrl+Alt+A): type the question, a local Ollama model answers in the notch, still hidden from capture | BUILT+TESTED (against a fake Ollama server; the answer drawn in the window) |
| Desktop app hidden from screen capture | BUILT (startup confirms the Windows setting; not yet checked in a real Zoom/Teams/Meet share, see TESTING.md) |
| Desktop global hotkeys, with a fallback when a key is taken | BUILT (the fallback was seen working once on one PC) |
| Sample data on first run: three saved scripts (standup, product demo, YouTube intro), titled "Sample: ..."; Delete removes them and they do not come back | BUILT+TESTED (smoke: seeds) |
| Light and dark theme (toggle at the bottom left next to the home and ? buttons, follows the device until you pick one); the notch stays black in both | BUILT (checked by eye in headless Edge screenshots, desktop and phone width) |

## Web app
- **Three scroll modes**:
  - **Constant**: scrolls at a set speed.
  - **Voice-activated**: scrolls only while you are talking (uses the mic level, with a sensitivity slider).
  - **Follow my speech**: moves to the words you just said.
- **Fonts**: System sans, Georgia (serif) or Consolas (monospace), plus size, width, height, opacity, mirror and position controls.
- **Replace script**: swaps the whole script for what is on your clipboard. Ctrl+Z in the box brings the old one back. If clipboard access is blocked, it selects the text so you can paste over it.
- **New** clears the box for a fresh script, **Open .txt** loads a text file, **Save .txt** downloads the script. Ctrl+Z in the box brings back what was there before.
- **Script helper**:
  - Writes a 30 second, 1 minute or 2 minute script from a topic, or turns yours into bullet points. Offline it needs the topic; with AI it can also work from your script.
  - Can make it shorter or more conversational.
  - Uses AI when it is set up. Otherwise it uses offline rules.
- A words-per-minute meter, the pop-out window, and keyboard shortcuts (Space plays or pauses, the arrow keys change speed).

- **Meeting helper**: write a few lines about yourself and the meeting, press **Start listening**, and when someone asks a question the answer appears in the notch: 2 to 4 short points in your words, from your notes. It answers on its own when "Answer questions automatically" is on; otherwise press **A** (or **Answer what was just said**). You can also type the question. Click the answer or press **Esc** to get the script back.
  - AI: Ollama on your computer (a small model such as llama3.2 keeps answers quick; how quick depends on the laptop), or your Claude when the page is open inside Claude. With no AI it shows the lines of your notes that match the question.
  - What it hears: your default microphone, through the browser's speech-to-text (Chrome sends audio to Google, Edge to Microsoft). With headphones it only hears you: play the call on speakers, or set "Stereo Mix" as the microphone to hear the other side.
  - The web page shows in screen shares. For an answer nobody else sees, use the desktop app's Ctrl+Alt+A.

Double-click `run.cmd` in this folder (or `node shared/run.mjs 03-notch-prompter` from the repo root on any system); it opens `/03-notch-prompter/` in your browser.

## Desktop app (Windows)
`desktop/notch_prompter.py` uses only the Python standard library. It calls `SetWindowDisplayAffinity` with `WDA_EXCLUDEFROMCAPTURE`, so screen capture skips the window. The status line tells you which mode you got:
- **hidden from capture**: Windows 10 version 2004 or later.
- **black box in capture**: older Windows.
- **VISIBLE in capture**: not supported on this system.

```
desktop\run.cmd            (or: pythonw desktop\notch_prompter.py)
```

Hotkeys (Ctrl+Alt + key, global):

| Key | Action |
|---|---|
| Space (P if Space is taken) | play / pause |
| Up / Down | faster / slower |
| Left / Right | jump back / forward |
| + / - | bigger / smaller text |
| R | back to the top |
| H | hide / show |
| T | click-through on or off (clicks pass to the app behind) |
| E | edit the script |
| V | voice-activated scrolling (needs `pip install sounddevice numpy`) |
| A | Ask AI: type the question, Ollama answers in the notch (press again or click to go back) |
| Q | quit |

Drag the window to move it, and use the mouse wheel to nudge the text. Right-click opens the menu with Settings. The settings are saved in `%APPDATA%\NotchPrompter\config.json`.
