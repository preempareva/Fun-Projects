# NotchPrompter

A teleprompter that sits at the top of your screen, next to the webcam, so you keep eye contact on calls and recordings. It comes in two versions: a web app, and a Windows desktop app that screen shares and recordings can't see.

## Web app
- **Three scrolling modes**:
  - **Constant**: scrolls at a set speed.
  - **Voice-activated**: scrolls only while you are talking (uses the mic level, with a sensitivity slider).
  - **Follow my speech**: uses speech recognition and moves to the words you just said.
- **Pop out**: in Chrome or Edge, the prompter goes into a small window that stays on top of other windows.
- Current-line highlight, a words-per-minute meter, and mirror and font-size controls.
- **Script helper**:
  - Fits a script to 30 seconds, 1 minute or 2 minutes, or turns it into bullet points.
  - Can make it shorter or more casual.
  - Uses AI when it is set up. Otherwise it uses offline rules.
- Saved scripts, opening a `.txt` file, and keyboard shortcuts (Space plays or pauses, the arrow keys change speed).

Serve the repo root (`serve.cmd`), then open `/03-notch-prompter/`.

## Desktop app (Windows)
`desktop/notch_prompter.py` uses only the Python standard library. The window is excluded from screen capture (`SetWindowDisplayAffinity`), so Zoom, Teams, Meet and OBS show your screen without it.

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
| Q | quit |

Drag the window to move it, and use the mouse wheel to nudge the text. Right-click opens the menu with Settings. The settings are saved in `%APPDATA%\NotchPrompter\config.json`.
