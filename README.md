# cemetery-run-demo

A small low-poly 3D browser game. Drive a black hearse through a night cemetery and protect the chapel from cartoon zombies. Made for phones.

This is a hidden demo: the page has `noindex` and `robots.txt` blocks crawlers. No site links to it.

- Play: https://tomiwu.github.io/cemetery-run-demo/
- Product decisions: [docs/PRD.md](docs/PRD.md)
- Overview: [docs/overview.md](docs/overview.md)
- Third-party assets and licences: [docs/ASSETS.md](docs/ASSETS.md)

## How to play

- Wait for the loading bar. A short intro shows the hearse at the cemetery gate. Tap to skip it, then tap to start.
- Phone: put a thumb anywhere on the screen and drag. The hearse turns to that direction and drives. Let go to stop.
- Desktop: use the arrow keys or WASD.
- Drive slowly into the chapel door to take a coffin. Follow the arrow to the freshly dug grave and drive slowly into it to deliver (5 points).
- Drive fast over a zombie to pop it (1 point). If the hearse is slow, zombies climb in. Three inside and the coffin is lost. Speed shakes them off.
- Yellow "?" boxes give a short power-up: boost or flames.
- A round lasts 60 seconds. The speaker button at the top right mutes the sound.

## Develop

```bash
npm ci
npm run dev
scripts/precommit.sh
```

## Repository

Public repository. Licence: MIT (see `LICENSE`). Third-party assets keep their own licences (CC0 and SIL OFL 1.1, see `docs/ASSETS.md`).

Code is written by a Sandcastle loop (Claude Code) from GitHub issues. Each PR is squash-merged only when all CI jobs pass.
