# The Fate of Ippolit (game in progress)

Live at **https://theironyoffate.com**

Ippolit drives his orange Soviet sedan, fast, across a frozen river at night. Get the car through the cyan gate onto the lit quay.

- **Desktop:** WASD / arrows to drive, Space to brake, E to get out / in, R to reset, M to mute the music
- **Phone:** touch stick to steer / walk, Brake, In / Out, Reset; tap ♪ for music

## Layout
- Repository root: the built game, served by GitHub Pages (`index.html`, `assets/`, `models/`, `audio/`, `textures/`)
- `game-source/`: the source (Vite + three.js). To rebuild:
  ```
  cd game-source && npm ci && npx vite build
  ```
  then copy `game-source/dist/*` to the repository root.
