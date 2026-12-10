# Wobble Dash

A local multiplayer party game in the spirit of Stumble Guys / Fall Guys.
One big screen shows the course; each player's phone is their controller.
No app install, no accounts, no internet needed — everything runs on your own Wi-Fi.

## What works right now (M1 lobby + M2 controller + M3 solo course)

- Big screen (host): shows QR code, 4-letter room code and join URL
- Phones: scan the QR (or type the URL), enter name, auto-assigned color
- Live player list on the big screen, Ready button on phones
- Start button on the big screen (enabled with 2+ players)
- **Solo tester mode**: tick "Solo tester" on the big screen to start with 1 player (for testing)
- Phone controller: virtual joystick (left) + JUMP (big) and DIVE buttons, ~25 inputs/sec
- Phones vibrate on jump and on status changes (Android; iPhones silently skip vibration)
- One playable side-scrolling course: hammers, spinning bar, moving platform,
  checkpoints, finish line, knockback, stumble + squash-and-stretch wobble
- Everything works fully offline — Phaser is vendored in `public/vendor/`
- Reconnect: a phone that drops can rejoin with the same name within 60s

## Requirements

- Node.js 18 or newer (check with `node --version`)
- A laptop/computer and 2+ phones, all on the **same Wi-Fi network**

## How to run (step by step)

1. Open a terminal in this folder.
2. Run `npm install` (only needed the first time).
3. Run `npm start`.
4. You will see a line like `Big screen: http://192.168.1.15:3000/host.html`.
   Open that on the big screen (tablet / TV browser / laptop).
5. Players scan the QR code on the big screen with their phone cameras.
   (Or open `http://<same-IP>:3000/controller.html?room=CODE` in the phone browser.)
6. Each player types their name and taps **Join Game**, then **I'm Ready!**.
7. The host presses **Start Game** on the big screen.

### Finding your computer's local IP manually

- Windows: `ipconfig` → look for "IPv4 Address" (usually 192.168.x.x)
- Mac: `ifconfig | grep "inet "` (usually 192.168.x.x)
- Linux: `hostname -I`

The server auto-detects this IP for the QR code, but if your network has
multiple interfaces the printed IP may differ — use the manual lookup if
phones can't connect.

## Controls

- Left side of the phone: virtual joystick to move
- Right side: JUMP button (big) and DIVE button
- Landscape orientation is expected

## Solo testing on one phone + one tablet

1. Tablet = big screen (browser at the server URL).
2. Phone = controller (Termux runs the server, or any laptop).
3. On the big screen, tick **Solo tester** — the Start button enables with 1 player.
4. Tap Start, then use the phone's joystick + JUMP to run the course.

## Updating your clone

```
git pull origin arena/afe1ae91-game
npm start
```

Then refresh the big screen.

## Notes & limitations

- HTTPS is **not** required for the core game. HTTPS is only needed for
  iPhone gyroscope/tilt features (not in the core). To test with HTTPS,
  use a tunnel like `ngrok http 3000` (not needed for normal play).
- iPhones don't support the Vibration API; Android phones do.
- The server is a relay only — the big screen is the authority for game logic.
