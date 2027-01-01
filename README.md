# Deadly Gambit — First-Person Chess

A 3D military chess game built with Three.js and chess.js. Every chess piece is a rigged soldier with its own weapon. Every capture becomes a first-person firefight.

## Play

Live site: https://itskidd03-byte.github.io/deadly-gambit/

![Deadly Gambit overview](docs/screenshot-overview.png)

![First-person capture](docs/screenshot-fps.png)

It works on phones and can be installed as an app. After the first visit, it also works offline.

## Features

- **First-person captures.** Select a soldier and a red ring. The view jumps to first person: aim, fire and manage ammo. After the kill, your soldier runs onto the captured square.
- **Six ranks, six weapons.** Pawn pistol, rook bazooka, bishop assault rifle, knight SMG, queen sniper, king shotgun. Each has its own ammo, recoil, scope, effects and sound.
- **Two armies.** Ivory and Crimson have different looks, voices and sounds. When the enemy attacks, you watch your own soldier fall.
- **Play either side.** Choose Ivory or Crimson. The board turns so your army starts near you, and the CPU plays the other side.
- **Three difficulty levels.** Easy plays fast and makes mistakes now and then. Normal plays a solid game. Hard searches deeper for the best move.
- **Undo.** Take back your last move, plus the CPU reply if it already moved. Undo works after a loss too.
- **First-time briefing.** A short guide explains the two main actions, and the Help button opens it again with the battle options.
- **Three battlefields.** War Room (warm candlelit table), Night Ops (cool blue night) and Desert Storm (sunlit sand). The choice is saved.
- **Touch controls.** On phones, drag to aim and tap the FIRE button, or tap the target to shoot. The layout fits small screens.
- **Saved battle.** The game saves your position, stats and settings in the browser and restores them when you come back.
- **Sound settings.** Gun, step and impact sounds are balanced for each side. The mute setting is saved, and sound unlocks on the first tap on mobile.
- **Offline play.** A service worker keeps the game files so it opens without a network.
- **Adaptive performance.** On slower devices, the game lowers its render resolution and then turns off shadows to keep the action moving.

## Controls

- Click or tap one of your soldiers, then a green dot to move or a red ring to capture.
- Desktop captures: mouse aims. Click or hold to fire. Right-click or Esc leaves the mouse lock.
- Phone captures: drag to aim with the crosshair, then tap FIRE. A quick tap on the target also shoots.
- Undo button: takes back your last move and the CPU reply.
- Help button: reopens the briefing and the battle options (side, difficulty, battlefield).

## Development

```bash
npm install
npm run dev
npm run build
npm run smoke   # headless browser test of the main flows
npm run media   # refresh README screenshots and the social preview image
npm run icons   # rebuild the app icons
```

The build uses Vite. `npm run smoke` needs Playwright Chromium: run `npx playwright install chromium` once first.

## Deployment

The GitHub Actions workflow in `.github/workflows/pages.yml` installs packages, builds the game, runs the smoke test in headless Chromium, then deploys `dist` to GitHub Pages on every push to `main`.
