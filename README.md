# Monsterloom — Monster Mash Survivor

A spooky top-down survival game where you build your own monster from the
body parts of the enemies you defeat. Evolve bizarre mutations, survive the
night, and make it to dawn.

**Play:** https://w.run/solarspark486/monster-mash-survivor

Monsterloom was built for the RUN October Jam (theme: *Monster Mash*) and
continues to grow — including a machine-learning upgrade, the Living
Ecosystem Engine, described below.

## The game

You are a small monster alone in the dark. Waves of creatures close in from
every direction, growing in number, strength, and variety as the night goes
on. Your attacks fire on their own — your job is positioning, collecting the
energy your kills drop, and choosing how your monster evolves.

Every level-up offers body parts taken from fallen monsters: fangs, an extra
eye, a tentacle, bat wings, a ribcage, a swamp gut, and more. Parts appear
on your monster, change *how* it fights rather than just raising numbers,
and combine into mutations — three eyes and a tentacle can become the
rotating Beholder Gaze beam. Enemies you leave alive fuse on contact into
larger, stronger versions of themselves, so clearing the horde now versus
letting it merge is a constant decision.

One run is one night, roughly nine minutes. Survive until dawn: the sky
slowly lightens, the Night Mother arrives near the end, and seeing sunrise
is a win.

## Features

- **Build-a-monster progression** — 7 body parts, 5 levels each, rarity
  tiers, rerolls and bans, and 4 set-combination mutations (Beholder Gaze,
  Werewolf Frenzy, Bone Storm, Bog Kraken).
- **A bestiary that keeps changing** — shamblers, imps, and skull knights,
  then charging bats, splitting slimes, phasing ghosts, ranged witches,
  gold-glowing elites, merging up to tier 3, swarm events (closing rings,
  stampedes), and the Night Mother boss fight.
- **Frenzy and Blood Moon** — a kill-charged damage/speed window, and seeded
  red-sky surges that densify the horde for bonus rewards.
- **Meta-progression** — earn Bones from every run to unlock permanent stat
  tracks, starting body parts, and cosmetic looks (body tints and rim
  colours, visual only — never gameplay power).
- **Daily challenge and leaderboards** — one ranked attempt per UTC day on a
  shared seed, with a daily leaderboard and practice replays.
- **Friend challenges** — share a monster card with your score; the link
  opens the same seeded night for a friend to beat.
- **Achievements** — 7 badges, from first dawn to a no-damage streak.
- **Duel Night** — a 2-player ghost race: two players, one seed, fair
  starting conditions, live rival progress.

## Controls

Movement only — aiming and attacking are automatic.

- **Keyboard:** WASD or arrow keys
- **Mouse:** hold the left button to walk toward the cursor
- **Touch:** one-thumb virtual joystick

## Getting started

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173 and press Start. Outside the RUN host the
game runs against an in-memory platform stand-in, so the full game is
playable locally with no account.

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Type-check and production build to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run test` | Full test suite (unit + property-based) |
| `npm run check:size` | Verify the 15 MB bundle budget |
| `npm run deploy` | Build and deploy to RUN (requires the RUN CLI + login) |

## How it is built

Monsterloom is a TypeScript browser game with an unusual split: the game
*logic* knows nothing about rendering, and the renderer owns no rules.

- **`src/sim/`** — a pure, deterministic simulation running at a fixed
  60 Hz step: struct-of-arrays enemy stores, a spatial hash, seeded RNG
  streams, and 14+ systems (spawning, abilities, damage, merging, frenzy,
  blood moon, boss, and more). Same seed, same night — every time.
- **`src/data/`** — all balance and content: body parts, mutations,
  enemies, stages, and swarm events.
- **`src/render/`** — every texture is generated procedurally in code as
  pixel art, and all music and sound effects are synthesised with WebAudio.
  There are no binary art or audio assets to load.
- **`src/scenes/`** — Boot → Title → Game (with HUD and upgrade overlays)
  → Results.
- **`src/meta/`** — Bones, unlocks, the daily challenge, challenge links,
  achievements, and the cosmetic shop.
- **`src/platform/`** — a single adapter over the RUN platform services
  (cloud storage, leaderboards, shop, social sharing, launch intents,
  analytics, lifecycle, fullscreen), with an in-memory stand-in for local
  play and tests.
- **`src/duel/`, `src/rooms/`** — Duel Night multiplayer: a 2-player room
  that deals one seed, relays progress, and declares the winner.
- **`tests/`** — Vitest unit tests plus fast-check property tests over the
  simulation.

## Living Ecosystem Engine (v6)

The Living Ecosystem Engine (MLEE) defines Monsterloom's machine-learning
layer: an intelligence system wrapped around the deterministic simulation,
with a Python training lab beside the game. TypeScript stays the single
authority on game rules — models only ever choose from bounded, allowed
options, and the game runtime evaluates small exported model files locally.

MLEE is organised in five layers:

- **Perception** — schema-versioned telemetry from every run, a headless
  runner that plays the real simulation faster than real time, and bot
  players that generate training data in the actual game.
- **Intelligence** — a player profiler that recognises play styles by
  clustering behaviour windows, and a calibrated threat predictor that
  forecasts critical danger seconds ahead.
- **Evolution** — enemy species carry genomes. Between nights, species
  adapt to the damage families you rely on, so your favourite build breeds
  its own counters over generations.
- **Encounter** — a director that picks encounter intents with a
  contextual bandit, and tactical policies for elites and the boss,
  including reinforcement-learned (PPO/MAPPO) behaviours.
- **Memory and narrative** — a persistent world history and species
  journal, with lore generated from what actually happened in your world,
  grounded by retrieval over that history and checked against the facts.

Training lives in Python — scikit-learn and XGBoost for profiling and
threat, PyTorch with Stable-Baselines3 for reinforcement learning,
quality-diversity search (MAP-Elites, CMA-ES) for evolution, and a small
LoRA-fine-tuned language model for lore. Competitive modes (daily ranked,
challenges, duels) always run the baseline rules — adaptation never touches
a fair fight.

The work runs in phases P0–P10, from AI contracts and the model registry
through telemetry, evolution, reinforcement learning, and a shared
server-run world. It draws on design research into player archetypes,
multi-armed bandits, genetic algorithms, and a hybrid human/bot
intelligence architecture, distilled into the phased roadmap, Python
training plan, and TypeScript integration design behind MLEE.

## Project layout

```text
src/
  sim/        deterministic simulation (systems, abilities, behaviours)
  data/       balance and content definitions
  render/     procedural textures and entity renderers
  scenes/     Boot, Title, Game, HUD, Upgrade, Results
  meta/       progression, daily challenge, challenges, shop, achievements
  platform/   RUN service adapter + in-memory stand-in
  duel/       Duel Night client transports
  rooms/      Duel Night multiplayer room
  juice/      particles, screen shake, synthesised audio
  game/       session, layout, shared helpers
tests/        unit and property-based tests
rundot/       server-side service configuration (leaderboard, shop, realtime)
```

## Licence

Monsterloom's original source code is released under the
[MIT License](LICENSE).

This project was scaffolded from a RUN template. Series Inc. retains all
rights in its template material, which remains under the RUN.world Terms
of Service — see [`LICENSE-RUN.txt`](LICENSE-RUN.txt). The licence split,
third-party notices, and asset terms are spelled out in
[`NOTICE.md`](NOTICE.md).

