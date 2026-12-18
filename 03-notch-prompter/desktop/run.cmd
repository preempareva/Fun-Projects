@echo off
rem Starts NotchPrompter without a console window. Pass a .txt script as the first argument if you like.
start "" pythonw "%~dp0notch_prompter.py" %*
