"""
NotchPrompter for Windows: a teleprompter pinned under the top-centre "notch" of the screen.

- Always on top, borderless, adjustable opacity.
- Hidden from screen capture (Zoom, Meet, Teams, OBS) via SetWindowDisplayAffinity
  (WDA_EXCLUDEFROMCAPTURE, Windows 10 2004 or later).
- Global hotkeys that work while another app (your call) has focus.
- Click-through mode so it never steals clicks from the app underneath.
- Optional voice-activated scrolling (pip install sounddevice numpy).
- Ask AI (Ctrl+Alt+A): type the question you were asked; a local Ollama model answers from
  your notes and the answer shows in the notch, still hidden from capture.

Run:  python notch_prompter.py [script.txt]
Only the Python standard library is required.
"""
import ctypes
import json
import os
import queue
import sys
import threading
import urllib.error
import urllib.request
import tkinter as tk
from ctypes import wintypes
from tkinter import filedialog, messagebox

if sys.platform != "win32":
    sys.exit("NotchPrompter desktop is Windows-only (it uses Win32 capture exclusion).")

user32 = ctypes.windll.user32
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)  # crisp text on high-DPI screens
except Exception:
    pass

CONFIG = os.path.join(os.environ.get("APPDATA", "."), "NotchPrompter", "config.json")
DEFAULTS = {"speed": 40, "font": 24, "width": 640, "height": 170, "opacity": 0.9,
            "position": "center", "capture_hidden": True, "voice": False, "sensitivity": 0.02,
            "last_script": "", "notes": "", "ollama_url": "http://localhost:11434",
            "ollama_model": "llama3.2"}
SAMPLE = ("Hi everyone, thanks for joining.\n\nToday I want to cover three things: where we are, "
          "what changed, and what I need from you.\n\nFirst, where we are. We are on track.\n\n"
          "Press Ctrl+Alt+E to edit this script, Ctrl+Alt+Space to start.")

WDA_NONE, WDA_MONITOR, WDA_EXCLUDEFROMCAPTURE = 0x0, 0x1, 0x11
GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW = -20, 0x80000, 0x20, 0x80
MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, WM_HOTKEY = 0x1, 0x2, 0x4000, 0x0312
VK = {"SPACE": 0x20, "UP": 0x26, "DOWN": 0x28, "LEFT": 0x25, "RIGHT": 0x27, "R": 0x52, "H": 0x48,
      "T": 0x54, "E": 0x45, "Q": 0x51, "V": 0x56, "P": 0x50, "A": 0x41, "OEM_PLUS": 0xBB, "OEM_MINUS": 0xBD}
ALTERNATES = {"SPACE": "P"}  # used when another app already owns the first choice
HOTKEYS = {  # Ctrl+Alt + key
    1: ("SPACE", "toggle"), 2: ("UP", "faster"), 3: ("DOWN", "slower"), 4: ("R", "reset"),
    5: ("H", "hide"), 6: ("T", "clickthrough"), 7: ("E", "edit"), 8: ("Q", "quit"),
    9: ("LEFT", "back"), 10: ("RIGHT", "forward"), 11: ("OEM_PLUS", "bigger"), 12: ("OEM_MINUS", "smaller"),
    13: ("V", "voice"), 14: ("A", "ask"),
}
ANSWER_SYSTEM = ("You help a person answer live in a meeting. Reply with exactly what they could say: "
                 "2 to 4 short bullet points starting with '- ', under 60 words in total, first person, "
                 "plain spoken words, no preamble. Use their notes when relevant. Never invent facts about "
                 "them, their work or numbers: if the notes do not cover it, give an honest general answer "
                 "or a good clarifying question.")


def ask_ollama(cfg, question, timeout=60):
    """One answer from the local Ollama server (standard library only). Returns (text, error)."""
    body = json.dumps({
        "model": cfg.get("ollama_model") or "llama3.2", "stream": False,
        "options": {"temperature": 0.4, "num_predict": 220},
        "messages": [{"role": "system", "content": ANSWER_SYSTEM},
                     {"role": "user", "content": f"My notes:\n{cfg.get('notes') or '(none)'}\n\nThe question to answer now:\n{question}"}],
    }).encode("utf-8")
    url = (cfg.get("ollama_url") or "http://localhost:11434").rstrip("/") + "/api/chat"
    try:
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
        return (data.get("message") or {}).get("content", "").strip(), None
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return "", f"Model {cfg.get('ollama_model')} is not pulled. Run: ollama pull {cfg.get('ollama_model')}"
        return "", f"Ollama error {e.code}"
    except (urllib.error.URLError, OSError):
        return "", "Ollama is not running. Start it with: ollama serve"
    except ValueError:
        return "", "Ollama sent something unexpected"

GetWindowLong = user32.GetWindowLongW
SetWindowLong = user32.SetWindowLongW
GetWindowLong.restype = ctypes.c_long
GetWindowLong.argtypes = [wintypes.HWND, ctypes.c_int]
SetWindowLong.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]


def load_config():
    cfg = dict(DEFAULTS)
    try:
        with open(CONFIG, encoding="utf-8") as f:
            cfg.update(json.load(f))
    except (OSError, ValueError):
        pass
    return cfg


def save_config(cfg):
    os.makedirs(os.path.dirname(CONFIG), exist_ok=True)
    with open(CONFIG, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)


class HotkeyThread(threading.Thread):
    """Registers global hotkeys and forwards presses to the Tk thread through a queue."""

    def __init__(self, out):
        super().__init__(daemon=True)
        self.out = out
        self.thread_id = None
        self.failed = []
        self.replaced = []

    def run(self):
        self.thread_id = ctypes.windll.kernel32.GetCurrentThreadId()
        for hid, (key, _action) in HOTKEYS.items():
            if user32.RegisterHotKey(None, hid, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK[key]):
                continue
            alt = ALTERNATES.get(key)
            if alt and user32.RegisterHotKey(None, hid, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK[alt]):
                self.replaced.append(f"Ctrl+Alt+{key} is taken, using Ctrl+Alt+{alt}")
            else:
                self.failed.append("Ctrl+Alt+" + key)
        msg = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
            if msg.message == WM_HOTKEY and msg.wParam in HOTKEYS:
                self.out.put(HOTKEYS[msg.wParam][1])
        for hid in HOTKEYS:
            user32.UnregisterHotKey(None, hid)

    def stop(self):
        if self.thread_id:
            user32.PostThreadMessageW(self.thread_id, 0x0012, 0, 0)  # WM_QUIT


class VoiceGate:
    """Scroll only while the microphone hears speech. Needs sounddevice + numpy."""

    def __init__(self):
        self.level = 0.0
        self.stream = None

    def start(self):
        try:
            import numpy as np
            import sounddevice as sd
        except ImportError:
            return "Voice mode needs: pip install sounddevice numpy"

        def cb(indata, frames, t, status):
            self.level = float(np.sqrt(np.mean(indata ** 2)))

        self.stream = sd.InputStream(channels=1, samplerate=16000, blocksize=800, callback=cb)
        self.stream.start()
        return None

    def stop(self):
        if self.stream:
            self.stream.stop()
            self.stream.close()
            self.stream = None
        self.level = 0.0


class Prompter:
    def __init__(self, script_path=None):
        self.cfg = load_config()
        self.root = tk.Tk()
        self.root.title("NotchPrompter")
        self.root.overrideredirect(True)
        self.root.attributes("-topmost", True)
        self.root.attributes("-alpha", self.cfg["opacity"])
        self.root.configure(bg="black")
        self.running = False
        self.offset = 0.0
        self.click_through = False
        self.hidden = False
        self.voice = VoiceGate()
        self.speaking_until = 0.0
        self.events = queue.Queue()
        self.answer = None  # (question, text) while an AI answer covers the script

        self.canvas = tk.Canvas(self.root, bg="black", highlightthickness=0, bd=0)
        self.canvas.pack(fill="both", expand=True)
        self.status = tk.Label(self.root, bg="black", fg="#777", font=("Segoe UI", 8), anchor="w")
        self.status.place(relx=0, rely=1.0, anchor="sw", x=12, y=-2)
        self.text_id = None
        self.script = ""
        self.load_script(script_path or self.cfg.get("last_script") or None)

        self.place_window()
        self.canvas.bind("<ButtonPress-1>", self.drag_start)
        self.canvas.bind("<B1-Motion>", self.drag_move)
        self.canvas.bind("<MouseWheel>", lambda e: self.nudge(-e.delta / 4))
        self.canvas.bind("<Double-Button-1>", lambda e: self.edit())
        self.canvas.bind("<ButtonRelease-1>", lambda e: self.close_answer() if self.answer else None)
        self.canvas.bind("<Button-3>", self.menu)
        self.root.bind("<space>", lambda e: self.toggle())

        self.hotkeys = HotkeyThread(self.events)
        self.hotkeys.start()
        self.root.after(300, self.after_start)
        self.last = None
        self.tick()

    # ---------- window ----------
    def hwnd(self):
        return user32.GetAncestor(self.root.winfo_id(), 2)  # GA_ROOT

    def after_start(self):
        self.apply_capture()
        ex = GetWindowLong(self.hwnd(), GWL_EXSTYLE)
        SetWindowLong(self.hwnd(), GWL_EXSTYLE, ex | WS_EX_TOOLWINDOW)  # no taskbar button
        if self.hotkeys.failed or self.hotkeys.replaced:
            self.flash("; ".join(self.hotkeys.replaced + (["in use by another app: " + ", ".join(self.hotkeys.failed)] if self.hotkeys.failed else [])), 8)
        else:
            self.flash("Ctrl+Alt+Space start  |  Ctrl+Alt+E edit  |  right-click for menu")

    def apply_capture(self):
        hwnd = self.hwnd()
        if self.cfg["capture_hidden"]:
            if user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE):
                self.capture_state = "hidden from capture"
            elif user32.SetWindowDisplayAffinity(hwnd, WDA_MONITOR):  # Windows before 10 2004
                self.capture_state = "black box in capture (old Windows)"
            else:
                self.capture_state = "VISIBLE in capture (unsupported)"
        else:
            user32.SetWindowDisplayAffinity(hwnd, WDA_NONE)
            self.capture_state = "visible in capture"

    def place_window(self):
        sw = self.root.winfo_screenwidth()
        w, h = int(self.cfg["width"]), int(self.cfg["height"])
        x = {"left": 12, "right": sw - w - 12}.get(self.cfg["position"], (sw - w) // 2)
        self.root.geometry(f"{w}x{h}+{x}+0")
        self.root.update_idletasks()
        self.render()

    def set_click_through(self, on):
        hwnd = self.hwnd()
        ex = GetWindowLong(hwnd, GWL_EXSTYLE)
        ex = (ex | WS_EX_LAYERED | WS_EX_TRANSPARENT) if on else (ex & ~WS_EX_TRANSPARENT)
        SetWindowLong(hwnd, GWL_EXSTYLE, ex)
        self.click_through = on
        self.flash("Click-through ON (Ctrl+Alt+T to turn off)" if on else "Click-through off")

    # ---------- script ----------
    def load_script(self, path):
        self.script = SAMPLE
        if path and os.path.exists(path):
            with open(path, encoding="utf-8", errors="replace") as f:
                self.script = f.read()
            self.cfg["last_script"] = os.path.abspath(path)
            save_config(self.cfg)
        self.offset = 0
        self.render()

    def render(self):
        self.canvas.delete("all")
        w = int(self.cfg["width"])
        if self.answer:
            q, a = self.answer
            self.canvas.create_text(w // 2, 8, text=q, fill="#a3e635", width=w - 44, anchor="n", font=("Segoe UI", 9))
            self.text_id = None
            self.canvas.create_text(w // 2, 30, text=a, fill="white", width=w - 44, anchor="n",
                                    font=("Segoe UI Semibold", max(11, int(self.cfg["font"] * 0.7))), justify="left")
            return
        self.text_id = self.canvas.create_text(
            w // 2, 0, text=self.script, fill="white", width=w - 44, anchor="n",
            font=("Segoe UI Semibold", int(self.cfg["font"])), justify="center")
        h = int(self.cfg["height"])
        self.canvas.create_line(14, h * 0.38, w - 14, h * 0.38, fill="#2f4a12", dash=(4, 4))
        self.draw()

    def draw(self):
        if self.text_id and not self.answer:
            h = int(self.cfg["height"])
            self.canvas.coords(self.text_id, int(self.cfg["width"]) // 2, h * 0.3 - self.offset)

    def text_height(self):
        box = self.canvas.bbox(self.text_id)
        return (box[3] - box[1]) if box else 0

    # ---------- loop ----------
    def tick(self):
        import time
        now = time.perf_counter()
        dt = 0 if self.last is None else min(0.1, now - self.last)
        self.last = now
        while not self.events.empty():
            self.handle(self.events.get())
        if self.running:
            move = self.cfg["speed"] * self.cfg["font"] / 24 * dt
            if self.cfg["voice"]:
                if self.voice.level > self.cfg["sensitivity"]:
                    self.speaking_until = now + 0.45
                if now > self.speaking_until:
                    move = 0
            self.offset += move
            if self.text_id and self.offset > self.text_height():
                self.running = False
            self.draw()
        if not hasattr(self, "_flash_until") or now > self._flash_until:
            state = "scrolling" if self.running else "paused"
            if self.cfg["voice"]:
                state += " (voice)"
            self.status.config(text=f"{state}  |  speed {self.cfg['speed']}  |  {getattr(self, 'capture_state', '')}")
        self.root.after(16, self.tick)

    def flash(self, msg, secs=4):
        import time
        self._flash_until = time.perf_counter() + secs
        self.status.config(text=msg)

    # ---------- actions ----------
    def handle(self, action):
        if isinstance(action, tuple) and action[0] == "answer":
            self.answer = (action[1], action[2])
            self.render()
            return
        acts = {
            "ask": self.ask,
            "toggle": self.toggle, "faster": lambda: self.speed(+5), "slower": lambda: self.speed(-5),
            "reset": self.reset, "hide": self.toggle_hide, "clickthrough": lambda: self.set_click_through(not self.click_through),
            "edit": self.edit, "quit": self.quit, "back": lambda: self.nudge(-80), "forward": lambda: self.nudge(80),
            "bigger": lambda: self.font(+2), "smaller": lambda: self.font(-2), "voice": self.toggle_voice,
        }
        acts[action]()

    def toggle(self):
        self.running = not self.running

    def reset(self):
        self.offset = 0
        self.running = False
        self.draw()

    def nudge(self, px):
        self.offset = max(0, self.offset + px)
        self.draw()

    def speed(self, d):
        self.cfg["speed"] = max(5, min(250, self.cfg["speed"] + d))
        save_config(self.cfg)

    def font(self, d):
        self.cfg["font"] = max(12, min(72, self.cfg["font"] + d))
        save_config(self.cfg)
        self.render()

    def toggle_hide(self):
        self.hidden = not self.hidden
        self.root.withdraw() if self.hidden else self.root.deiconify()
        if not self.hidden:
            self.root.after(100, self.apply_capture)

    def toggle_voice(self):
        if self.cfg["voice"]:
            self.voice.stop()
            self.cfg["voice"] = False
            self.flash("Voice mode off")
        else:
            err = self.voice.start()
            if err:
                self.flash(err, 6)
                return
            self.cfg["voice"] = True
            self.flash("Voice mode on: scrolls while you speak")
        save_config(self.cfg)

    def drag_start(self, e):
        self._drag = (e.x_root, e.y_root, self.root.winfo_x(), self.root.winfo_y())

    def drag_move(self, e):
        x0, y0, wx, wy = self._drag
        self.root.geometry(f"+{wx + e.x_root - x0}+{max(0, wy + e.y_root - y0)}")

    def menu(self, e):
        m = tk.Menu(self.root, tearoff=0)
        m.add_command(label="Start / pause   Ctrl+Alt+Space", command=self.toggle)
        m.add_command(label="Reset   Ctrl+Alt+R", command=self.reset)
        m.add_command(label="Edit script   Ctrl+Alt+E", command=self.edit)
        m.add_command(label="Open .txt file...", command=self.open_file)
        m.add_separator()
        m.add_command(label="Ask AI   Ctrl+Alt+A", command=self.ask)
        m.add_command(label="My notes for answers...", command=self.edit_notes)
        m.add_separator()
        m.add_command(label="Settings...", command=self.settings)
        m.add_command(label="Voice mode on/off   Ctrl+Alt+V", command=self.toggle_voice)
        m.add_command(label="Click-through on/off   Ctrl+Alt+T", command=lambda: self.set_click_through(not self.click_through))
        m.add_separator()
        m.add_command(label="Quit   Ctrl+Alt+Q", command=self.quit)
        m.tk_popup(e.x_root, e.y_root)

    # ---------- ask AI ----------
    def ask(self):
        """Ctrl+Alt+A: while an answer shows, go back to the script; otherwise open the question box."""
        if self.answer:
            return self.close_answer()
        win = tk.Toplevel(self.root)
        win.title("Ask AI")
        win.attributes("-topmost", True)
        tk.Label(win, text="The question you were asked (Enter to answer, Esc to cancel)").pack(anchor="w", padx=8, pady=(8, 2))
        entry = tk.Entry(win, width=70, font=("Segoe UI", 11))
        entry.pack(fill="x", padx=8, pady=(0, 8))

        def go(_e=None):
            q = entry.get().strip()
            win.destroy()
            if not q:
                return
            self.answer = (q, "Thinking...")
            self.render()

            def work():
                text, err = ask_ollama(self.cfg, q)
                self.events.put(("answer", q, text or err))
            threading.Thread(target=work, daemon=True).start()

        entry.bind("<Return>", go)
        win.bind("<Escape>", lambda e: win.destroy())
        win.after(50, entry.focus_force)
        win.after(100, lambda: user32.SetWindowDisplayAffinity(user32.GetAncestor(win.winfo_id(), 2), WDA_EXCLUDEFROMCAPTURE) if self.cfg["capture_hidden"] else None)

    def close_answer(self):
        self.answer = None
        self.render()

    def edit_notes(self):
        win = tk.Toplevel(self.root)
        win.title("My notes for answers")
        win.attributes("-topmost", True)
        tk.Label(win, text="Who you are, your work, this meeting, numbers to remember. The AI answers from this.").pack(anchor="w", padx=8, pady=(8, 2))
        txt = tk.Text(win, wrap="word", font=("Segoe UI", 11), width=70, height=14)
        txt.pack(fill="both", expand=True, padx=8)
        txt.insert("1.0", self.cfg.get("notes", ""))
        model = tk.StringVar(value=self.cfg.get("ollama_model", "llama3.2"))
        row = tk.Frame(win)
        row.pack(fill="x", padx=8, pady=8)
        tk.Label(row, text="Ollama model").pack(side="left")
        tk.Entry(row, textvariable=model, width=20).pack(side="left", padx=6)

        def apply():
            self.cfg["notes"] = txt.get("1.0", "end-1c")
            self.cfg["ollama_model"] = model.get().strip() or "llama3.2"
            save_config(self.cfg)
            win.destroy()
            self.flash("Notes saved")

        tk.Button(row, text="Save", command=apply).pack(side="right")
        win.after(100, lambda: user32.SetWindowDisplayAffinity(user32.GetAncestor(win.winfo_id(), 2), WDA_EXCLUDEFROMCAPTURE) if self.cfg["capture_hidden"] else None)

    def open_file(self):
        path = filedialog.askopenfilename(filetypes=[("Text", "*.txt *.md"), ("All files", "*.*")])
        if path:
            self.load_script(path)

    def edit(self):
        win = tk.Toplevel(self.root)
        win.title("Edit script")
        win.attributes("-topmost", True)
        txt = tk.Text(win, wrap="word", font=("Segoe UI", 11), width=70, height=22, undo=True)
        txt.pack(fill="both", expand=True, padx=8, pady=8)
        txt.insert("1.0", self.script)

        def apply():
            self.script = txt.get("1.0", "end-1c")
            self.offset = 0
            self.render()
            win.destroy()

        def save_as():
            path = filedialog.asksaveasfilename(defaultextension=".txt", filetypes=[("Text", "*.txt")])
            if path:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(txt.get("1.0", "end-1c"))
                self.cfg["last_script"] = path
                save_config(self.cfg)

        bar = tk.Frame(win)
        bar.pack(fill="x", padx=8, pady=(0, 8))
        tk.Button(bar, text="Save to file...", command=save_as).pack(side="left")
        tk.Button(bar, text="Use this script", command=apply).pack(side="right")
        win.after(100, lambda: user32.SetWindowDisplayAffinity(user32.GetAncestor(win.winfo_id(), 2), WDA_EXCLUDEFROMCAPTURE) if self.cfg["capture_hidden"] else None)

    def settings(self):
        win = tk.Toplevel(self.root)
        win.title("NotchPrompter settings")
        win.attributes("-topmost", True)
        vars_ = {}
        rows = [("speed", "Speed", 5, 250), ("font", "Font size", 12, 72), ("width", "Width", 280, 1600),
                ("height", "Height", 80, 600), ("opacity", "Opacity", 0.3, 1.0)]
        for i, (k, label, lo, hi) in enumerate(rows):
            tk.Label(win, text=label).grid(row=i, column=0, sticky="w", padx=8, pady=4)
            v = tk.DoubleVar(value=self.cfg[k])
            tk.Scale(win, variable=v, from_=lo, to=hi, orient="horizontal", length=260,
                     resolution=0.05 if k == "opacity" else 1).grid(row=i, column=1, padx=8)
            vars_[k] = v
        pos = tk.StringVar(value=self.cfg["position"])
        tk.Label(win, text="Position").grid(row=5, column=0, sticky="w", padx=8)
        tk.OptionMenu(win, pos, "left", "center", "right").grid(row=5, column=1, sticky="w", padx=8)
        cap = tk.BooleanVar(value=self.cfg["capture_hidden"])
        tk.Checkbutton(win, text="Hide from screen capture / sharing", variable=cap).grid(row=6, column=0, columnspan=2, sticky="w", padx=8)
        sens = tk.DoubleVar(value=self.cfg["sensitivity"])
        tk.Label(win, text="Voice threshold").grid(row=7, column=0, sticky="w", padx=8)
        tk.Scale(win, variable=sens, from_=0.002, to=0.1, resolution=0.002, orient="horizontal", length=260).grid(row=7, column=1, padx=8)

        def apply():
            for k, v in vars_.items():
                self.cfg[k] = round(v.get(), 2) if k == "opacity" else int(v.get())
            self.cfg["position"] = pos.get()
            self.cfg["capture_hidden"] = cap.get()
            self.cfg["sensitivity"] = sens.get()
            save_config(self.cfg)
            self.root.attributes("-alpha", self.cfg["opacity"])
            self.place_window()
            self.apply_capture()
            win.destroy()

        tk.Button(win, text="Apply", command=apply).grid(row=8, column=1, sticky="e", padx=8, pady=8)

    def quit(self):
        self.voice.stop()
        self.hotkeys.stop()
        save_config(self.cfg)
        self.root.destroy()

    def run(self):
        self.root.mainloop()


if __name__ == "__main__":
    try:
        Prompter(sys.argv[1] if len(sys.argv) > 1 else None).run()
    except Exception as exc:  # show errors even when started with pythonw
        messagebox.showerror("NotchPrompter", str(exc))
        raise
