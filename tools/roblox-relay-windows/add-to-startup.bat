@echo off
rem Starts the relay (start.bat, minimised) whenever you sign in to Windows.
powershell -NoProfile -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Brickhall relay.lnk'); $s.TargetPath = '%~dp0start.bat'; $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Save()"
echo Done: the relay starts by itself when you sign in to Windows.
echo (To undo: delete "Brickhall relay" from the folder Win+R, shell:startup opens.)
pause
