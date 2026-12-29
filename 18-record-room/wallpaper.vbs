' Record Room: start it as the desktop wallpaper without a console window.
' run.cmd and the Startup shortcut call this file.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node bridge.mjs --wallpaper", 0, False
