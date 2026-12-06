@echo off
rem The Brickhall sign-in relay (README.txt). Double-click to run; leave the window open.
setlocal
cd /d "%~dp0"
title Brickhall sign-in relay

set NEED=
where node >nul 2>nul || (
  echo Installing Node.js...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  set NEED=1
)
where cloudflared >nul 2>nul || (
  echo Installing cloudflared...
  winget install -e --id Cloudflare.cloudflared --accept-source-agreements --accept-package-agreements
  set NEED=1
)
if defined NEED (
  echo.
  echo Installed. Close this window and open start.bat again.
  pause
  exit /b
)

if exist key.txt goto havekey
echo Paste the relay key you were given (right-click pastes), then press Enter:
set /p KEY=
rem (redirect first, so a key ending in a digit isn't read as a file handle)
>key.txt (echo(%KEY%)
:havekey
set /p ROBLOX_RELAY_KEY=<key.txt

rem The relay's fixed address, and the token of the Cloudflare tunnel that carries it there.
set ROBLOX_RELAY_URL=wss://link.learnacad.dev/
if exist token.txt goto havetoken
echo Paste the tunnel token you were given (a long line starting eyJ), then press Enter:
set /p TOKEN=
>token.txt (echo(%TOKEN%)
:havetoken
set /p TUNNEL_TOKEN=<token.txt

:run
node tools\roblox-home-exit.mjs --tunnel
echo The relay stopped. Starting it again in 10 seconds (close this window to stop it).
timeout /t 10 /nobreak >nul
goto run
