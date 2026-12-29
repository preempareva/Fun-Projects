# Music Room wallpaper host. Started by bridge.mjs --wallpaper; do not run it by hand.
# It opens the room in its own Edge window, puts that window behind the desktop icons
# (the same layer Windows draws the wallpaper on) and adds a tray icon with the controls.
# Quitting from the tray closes the window and puts your normal wallpaper back.
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Edge,
  [Parameter(Mandatory = $true)][string]$DataDir,
  [string]$Monitor = 'second',
  [string]$Api = 'http://127.0.0.1:4518/'
)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class RRWall {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string c, string n);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr c, IntPtr p);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SystemParametersInfo(uint a, uint p, StringBuilder s, uint f);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  public static string DpiMode() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return "per-monitor v2"; } catch { }
    try { if (SetProcessDPIAware()) return "system"; } catch { }
    return "unchanged";
  }

  static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }

  // The Edge app window: a visible, titled top-level window of one of our Edge processes.
  public static IntPtr FindApp(uint[] pids) {
    IntPtr byPid = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || Cls(h) != "Chrome_WidgetWin_1") return true;
      string t = Title(h);
      if (t.Length == 0) return true;
      uint p; GetWindowThreadProcessId(h, out p);
      if (byPid == IntPtr.Zero && Array.IndexOf(pids, p) >= 0) byPid = h;
      return true;
    }, IntPtr.Zero);
    return byPid;
  }

  // The layer behind the desktop icons. 0x052C asks Explorer to create it.
  // Windows 11 24H2 and later: a WorkerW child of Progman. Before: the top-level WorkerW after the icons' window.
  public static IntPtr WallHost() {
    IntPtr progman = FindWindow("Progman", null);
    if (progman == IntPtr.Zero) return IntPtr.Zero;
    IntPtr r;
    SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), 2, 1000, out r);
    SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 2, 1000, out r);
    IntPtr child = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
    if (child != IntPtr.Zero) return child;
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) found = FindWindowEx(IntPtr.Zero, h, "WorkerW", null);
      return true;
    }, IntPtr.Zero);
    return found != IntPtr.Zero ? found : progman;
  }

  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
  public static void Attach(IntPtr win, IntPtr host, int x, int y, int w, int h) {
    long style = GetWindowLongPtr(win, -16).ToInt64();
    style &= ~(0x00C00000L | 0x00040000L | 0x00020000L | 0x00010000L | 0x80000000L); // caption, sizing frame, min/max, popup
    style |= 0x40000000L | 0x10000000L;                                               // child, visible
    SetWindowLongPtr(win, -16, new IntPtr(style));
    long ex = GetWindowLongPtr(win, -20).ToInt64();
    ex &= ~(0x00040000L | 0x00000100L | 0x00000200L | 0x00000001L);                    // app window, edges
    ex |= 0x00000080L | 0x08000000L;                                                   // tool window, no activate
    SetWindowLongPtr(win, -20, new IntPtr(ex));
    if (GetParent(win) != host) SetParent(win, host);
    int none = unchecked((int)0xFFFFFFFE);                                             // DWMWA_COLOR_NONE: no Windows 11 border line
    try { DwmSetWindowAttribute(win, 34, ref none, 4); } catch { }
    Place(win, host, x, y, w, h);
  }

  public static void Place(IntPtr win, IntPtr host, int x, int y, int w, int h) {
    POINT p = new POINT { X = x, Y = y };
    ScreenToClient(host, ref p);
    SetWindowPos(win, IntPtr.Zero, p.X, p.Y, w, h, 0x0010 | 0x0020 | 0x0040 | 0x0004); // no activate, frame changed, show, no z-order
  }

  // Edge draws its own title bar inside the window. Grow the window until the page itself fills the
  // screen exactly; the desktop layer clips the frame away. Returns true if it moved anything.
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static bool Fit(IntPtr win, IntPtr host, int x, int y, int w, int h) {
    IntPtr view = FindWindowEx(win, IntPtr.Zero, "Chrome_RenderWidgetHostHWND", null);
    if (view == IntPtr.Zero) return false;
    RECT a, b; GetWindowRect(win, out a); GetWindowRect(view, out b);
    // overscan: the page reaches a few pixels past every screen edge, so the 1 px window border that
    // Windows 11 and Edge draw (a thin white line at the top and right) falls outside the screen
    const int m = 4;
    int dl = b.L - (x - m), dt = b.T - (y - m), dr = (x + w + m) - b.R, db = (y + h + m) - b.B;
    if (dl <= 0 && dt <= 0 && dr <= 0 && db <= 0) return false;   // covers the screen with the margin (the overhang is clipped)
    if (Math.Abs(dl) > 200 || Math.Abs(dt) > 200 || Math.Abs(dr) > 200 || Math.Abs(db) > 200) return false;
    POINT p = new POINT { X = a.L - dl, Y = a.T - dt };
    ScreenToClient(host, ref p);
    SetWindowPos(win, IntPtr.Zero, p.X, p.Y, (a.R - a.L) + dl + dr, (a.B - a.T) + dt + db, 0x0010 | 0x0004);
    return true;
  }

  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  public static void Close(IntPtr win) { if (IsWindow(win)) { ShowWindow(win, 0); PostMessage(win, 0x0010, IntPtr.Zero, IntPtr.Zero); } }

  // Ask Windows to draw the normal wallpaper again.
  public static void RepaintWallpaper() {
    var s = new StringBuilder(1024);
    SystemParametersInfo(0x0073, 1024, s, 0);
    SystemParametersInfo(0x0014, 0, s, 0x02);
  }
}
'@

$dpi = [RRWall]::DpiMode()
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

# The bridge reads this output; if the bridge is gone the pipe is closed, which must not stop the cleanup.
# Everything it says also goes to %LOCALAPPDATA%\MusicRoom\wallpaper.log (new file each start).
$LogFile = Join-Path (Split-Path $DataDir -Parent) 'wallpaper.log'
try { Set-Content -Path $LogFile -Value ("Music Room wallpaper " + (Get-Date -Format s)) -Encoding UTF8 } catch { }
function Say($msg) {
  try { Add-Content -Path $LogFile -Value ((Get-Date -Format 'HH:mm:ss') + ' ' + $msg) -Encoding UTF8 } catch { }
  try { [Console]::Out.WriteLine($msg); [Console]::Out.Flush() } catch { }
}

# Our Edge: the browser processes started with our own profile folder (never the user's normal Edge).
function Get-OurEdge {
  $needle = '*--user-data-dir="' + $DataDir + '"*'
  @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like $needle -and $_.CommandLine -notlike '*--type=*' } |
    ForEach-Object { [uint32]$_.ProcessId })
}

function Call-Api([string]$method, [string]$path, [string]$body = '') {
  try {
    $req = [System.Net.HttpWebRequest]::Create($Api.TrimEnd('/') + $path)
    $req.Method = $method; $req.Timeout = 2000; $req.ReadWriteTimeout = 2000; $req.Proxy = $null
    if ($method -eq 'POST') {
      $req.ContentType = 'application/json'
      $bytes = [Text.Encoding]::UTF8.GetBytes($body)
      $req.ContentLength = $bytes.Length
      $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
    }
    $res = $req.GetResponse()
    $rd = New-Object System.IO.StreamReader($res.GetResponseStream())
    $text = $rd.ReadToEnd(); $res.Close()
    return ($text | ConvertFrom-Json)
  } catch { return $null }
}

function Get-Target {
  $all = [System.Windows.Forms.Screen]::AllScreens
  $t = $null
  if ($script:monitorPref -eq 'second') { $t = $all | Where-Object { -not $_.Primary } | Select-Object -First 1 }
  if (-not $t) { $t = [System.Windows.Forms.Screen]::PrimaryScreen }
  return $t.Bounds
}

$script:monitorPref = $Monitor
$script:lost = 0
$script:win = [IntPtr]::Zero
$script:hostWin = [IntPtr]::Zero
$script:bounds = $null
$script:launches = 0
$script:misses = 0
$script:quitting = $false

function Start-Edge {
  $b = Get-Target
  $flags = @(
    "--app=`"$Url`"", "--user-data-dir=`"$DataDir`"",
    "--window-position=$($b.X),$($b.Y)", "--window-size=$($b.Width),$($b.Height)",
    '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', '--disable-session-crashed-bubble',
    '--autoplay-policy=no-user-gesture-required',
    # keep drawing while it sits behind the icons (Edge would otherwise pause a window it thinks is covered)
    '--disable-features=CalculateNativeWinOcclusion,Translate', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling'
  )
  foreach ($id in Get-OurEdge) { try { Stop-Process -Id $id -Force -ErrorAction Stop } catch { } }   # a stale copy would swallow the launch
  $script:launches++
  [void](Start-Process -FilePath $Edge -ArgumentList $flags -PassThru)
  $script:win = [IntPtr]::Zero
  $script:lost = 0
}

function Attach-Now {
  if ($script:win -eq [IntPtr]::Zero -or -not [RRWall]::IsWindow($script:win)) {
    $pids = [uint32[]](Get-OurEdge)
    if ($pids.Count -eq 0) { return $false }
    $script:win = [RRWall]::FindApp($pids)
    if ($script:win -eq [IntPtr]::Zero) { return $false }
  }
  $hostWin = [RRWall]::WallHost()
  if ($hostWin -eq [IntPtr]::Zero) { return $false }
  $b = Get-Target
  [RRWall]::Attach($script:win, $hostWin, $b.X, $b.Y, $b.Width, $b.Height)
  $script:hostWin = $hostWin
  $script:bounds = "$($b.X),$($b.Y),$($b.Width),$($b.Height)"
  Say "On the desktop: $($b.Width)x$($b.Height) at $($b.X),$($b.Y) (DPI $dpi)."
  return $true
}

function Stop-All {
  if ($script:quitting) { return }
  $script:quitting = $true
  $timer.Stop()
  [RRWall]::Close($script:win)
  Start-Sleep -Milliseconds 700
  foreach ($id in Get-OurEdge) { try { Stop-Process -Id $id -Force -ErrorAction Stop } catch { } }
  [RRWall]::RepaintWallpaper()
  $tray.Visible = $false
  $tray.Dispose()
  [System.Windows.Forms.Application]::Exit()
}

# ---------- tray icon: a small record ----------
$bmp = New-Object System.Drawing.Bitmap 32, 32
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 18, 18, 20))), 1, 1, 30, 30)
$g.DrawEllipse((New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 70, 70, 76)), 1), 6, 6, 20, 20)
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 232, 160, 82))), 11, 11, 10, 10)
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 18, 18, 20))), 15, 15, 2, 2)
$g.Dispose()
$icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icon
$tray.Text = 'Music Room'
$menu = New-Object System.Windows.Forms.ContextMenuStrip

function Add-Item([string]$text, [scriptblock]$onClick) {
  $item = New-Object System.Windows.Forms.ToolStripMenuItem $text
  if ($onClick) { $item.add_Click($onClick) } else { $item.Enabled = $false }
  [void]$menu.Items.Add($item)
  return $item
}
function Add-Line { [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) }
function Set-Offset([int]$delta, [bool]$reset = $false) {
  $s = Call-Api 'GET' '/api/settings'
  $cur = 0; if ($s -and $s.settings) { $cur = [int]$s.settings.offset }
  $next = if ($reset) { 0 } else { $cur + $delta }
  [void](Call-Api 'POST' '/api/settings' (@{ offset = $next } | ConvertTo-Json -Compress))
  $tray.ShowBalloonTip(1200, 'Music Room', ('Lyrics timing: {0:+0.0;-0.0;0} s' -f ($next / 1000)), 'None')
}
function Set-Theme([string]$theme) {
  [void](Call-Api 'POST' '/api/settings' (@{ theme = $theme } | ConvertTo-Json -Compress))
  $miNight.Checked = ($theme -eq 'dark'); $miDay.Checked = ($theme -eq 'light')
}
function Set-Monitor([string]$pref) {
  $script:monitorPref = $pref
  [void](Call-Api 'POST' '/api/settings' (@{ monitor = $pref } | ConvertTo-Json -Compress))
  $miSecond.Checked = ($pref -eq 'second'); $miMain.Checked = ($pref -eq 'primary')
  [void](Attach-Now)
}

$miHead = Add-Item 'Music Room · on your desktop' $null
Add-Line
[void](Add-Item 'Play / pause' { [void](Call-Api 'POST' '/api/control/toggle') })
[void](Add-Item 'Next song' { [void](Call-Api 'POST' '/api/control/next') })
[void](Add-Item 'Previous song' { [void](Call-Api 'POST' '/api/control/prev') })
Add-Line
[void](Add-Item 'Lyrics 0.5 s earlier' { Set-Offset -500 })
[void](Add-Item 'Lyrics 0.5 s later' { Set-Offset 500 })
[void](Add-Item 'Reset lyrics timing' { Set-Offset 0 $true })
Add-Line
$miNight = Add-Item 'Night' { Set-Theme 'dark' }
$miDay = Add-Item 'Day' { Set-Theme 'light' }
Add-Line
$miSecond = Add-Item 'Second monitor (if there is one)' { Set-Monitor 'second' }
$miMain = Add-Item 'Main monitor' { Set-Monitor 'primary' }
Add-Line
[void](Add-Item 'Open in a browser window' { Start-Process ($Api) })
[void](Add-Item 'Quit and restore my wallpaper' { Say 'Quit from the tray.'; Stop-All })
$tray.ContextMenuStrip = $menu
$tray.add_DoubleClick({ [void](Call-Api 'POST' '/api/control/toggle') })

$s0 = Call-Api 'GET' '/api/settings'
if ($s0 -and $s0.settings) {
  $miNight.Checked = ($s0.settings.theme -eq 'dark'); $miDay.Checked = ($s0.settings.theme -eq 'light')
}
$miSecond.Checked = ($script:monitorPref -eq 'second'); $miMain.Checked = ($script:monitorPref -eq 'primary')

# ---------- watchdog: attach, re-attach after Explorer restarts, follow screen changes, stop with the bridge ----------
# Windows 11 hides a new tray icon in the ^ overflow. Show ours on the taskbar the first time, but keep a
# choice the person made later in Settings (IsPromoted 0).
function Pin-Tray {
  try {
    Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' -ErrorAction Stop | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath
      if ($p.InitialTooltip -eq 'Music Room' -and $null -eq $p.IsPromoted) {
        Set-ItemProperty $_.PSPath -Name IsPromoted -Value 1 -Type DWord
        Say 'Pinned the tray icon to the taskbar.'
      }
    }
  } catch { }
}
$script:pinTicks = 0

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 1500
$timer.add_Tick({
  try {
    if ($script:quitting) { return }
    if ($script:pinTicks -lt 4) { $script:pinTicks++; Pin-Tray }
    $answer = Call-Api 'GET' '/api/settings'
    if ($null -eq $answer) { $script:misses++; Say "The bridge did not answer ($($script:misses))." } else { $script:misses = 0 }
    if ($answer -and $answer.quit) { Say 'The bridge is stopping; closing the wallpaper.'; Stop-All; return }
    if ($script:misses -ge 4) { Say 'The bridge stopped; closing the wallpaper.'; Stop-All; return }

    # no window for ~12 s (Edge closed or crashed): open it again
    if (-not [RRWall]::IsWindow($script:win)) { $script:lost++ } else { $script:lost = 0 }
    if ($script:lost -ge 8) {
      if ($script:launches -ge 20) { Say 'Edge keeps closing; giving up.'; Stop-All; return }
      Say 'The Edge window is gone; opening it again.'
      Start-Edge; return
    }
    $b = Get-Target
    $now = "$($b.X),$($b.Y),$($b.Width),$($b.Height)"
    $attached = [RRWall]::IsWindow($script:win) -and [RRWall]::IsWindow($script:hostWin) -and ([RRWall]::GetParent($script:win) -eq $script:hostWin)
    if (-not $attached -or $now -ne $script:bounds) { [void](Attach-Now) }
    elseif ([RRWall]::Fit($script:win, $script:hostWin, $b.X, $b.Y, $b.Width, $b.Height)) { Say 'Trimmed the window frame.' }
  } catch { Say ('Watchdog: ' + $_.Exception.Message + ' at line ' + $_.InvocationInfo.ScriptLineNumber) }
})

Start-Edge
$tray.Visible = $true
$timer.Start()
Say "Wallpaper host started (DPI $dpi)."
[System.Windows.Forms.Application]::Run()
