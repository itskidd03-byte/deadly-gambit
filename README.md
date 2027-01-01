# Deadly Gambit — First-Person Chess

A 3D military chess game built with Three.js and chess.js. Every chess piece is a rigged soldier with its own weapon.

## Play

Live site: https://itskidd03-byte.github.io/deadly-gambit/

## Features

- Each rank is a soldier with its own gun: pawn pistol, rook bazooka, bishop assault rifle, knight SMG, queen sniper, king shotgun.
- Ivory and Crimson armies with different looks and different combat sounds.
- Captures switch to a first-person view: aim, fire, and manage ammo. After the kill, the attacker runs onto the captured square.
- Board soldiers turn, walk, run, aim, fire and fall with smooth procedural animation, plus idle breathing, sniper scans and rook turret sweeps.
- Castling, en passant and promotion work; play against the CPU.

## Controls

- Click one of your soldiers, then click a green dot to move or a red ring to capture.
- In first-person captures: mouse aims, click or hold to fire, right-click or Esc to move the view.
- On touch screens: drag to aim and tap to fire.

## Development

```bash
npm install
npm run dev
npm run build
```

Built with Vite. The GitHub Actions workflow in `.github/workflows/pages.yml` restores, builds and deploys the game to GitHub Pages on every push to `main`.
