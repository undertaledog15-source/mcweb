Brickhall sign-in relay, for Windows
=====================================

Roblox's sign-in check blocks sign-ins that come from Cloudflare, where Brickhall runs.
This relay lets players sign in through this computer's internet connection instead.
Only the sign-in goes through it (Roblox's pages and its bot check, not games or
pictures), and only for players with a pass from the Launcher. It can't see anyone's
password: everything stays encrypted between the player's browser and Roblox.
No port forwarding or router settings are needed: it uses a Cloudflare tunnel.

Setup
-----
1. Unzip this folder somewhere it can stay, e.g. C:\brickhall-relay.
2. Double-click start.bat.
   - The first time, it installs Node.js and cloudflared (with winget, Windows' own
     installer; say Yes if Windows asks), then asks you to open start.bat again.
   - It then asks for two things you were sent, one after the other. Paste each and press
     Enter (right-click pastes):
       the relay key: it lets this computer tell Brickhall the relay is up (saved in key.txt);
       the tunnel token, a long line starting eyJ: it lets this computer serve
       link.learnacad.dev through Cloudflare (saved in token.txt).
     Keep both files private: with the token, someone else could take over that address.
3. When it says "Relay at wss://link.learnacad.dev/", it's working. Leave the window open.
4. Optional: double-click add-to-startup.bat, so it starts by itself after a restart.

Keep the computer awake
-----------------------
Settings > System > Power: set "When plugged in, put my device to sleep after" to Never.
On a laptop, also Control Panel > Power Options > "Choose what closing the lid does":
"When plugged in" > Do nothing. Keep it plugged in.

Good to know
------------
- Its address is always link.learnacad.dev; it tells Brickhall when it's up.
- If this computer is off, players can still play, but signing in gets Roblox's check.
- Windows Firewall may ask about Node.js: it only needs outgoing connections, so
  "Cancel" or private networks only is fine.
- To change the key or the token: delete key.txt or token.txt and open start.bat again.
- To stop it: close the window.
