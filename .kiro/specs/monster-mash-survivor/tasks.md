# Implementation Plan: Monster Mash Survivor

## Overview

TypeScript implementation on the official RUN 2D Phaser template. The order puts a public v1 MVP out as early as possible (days 1–5). First comes a deterministic, Phaser-free simulation core in `src/sim/` that is fully covered by Vitest + fast-check. Then the Phaser presentation layer, then the v1 deploy. v2 adds depth and polish. v3 adds the SDK-backed retention, social and monetization features, starting with mapping `PlatformService` onto the real SDK using `.rundot-docs/`.

Conventions:
- Terminal is PowerShell on Windows. Chain commands with `;`, not `&&`.
- Each property test is tagged `// Feature: monster-mash-survivor, Property N: <title>` and uses `numRuns: 100` or more.
- Gameplay code never imports the SDK directly. All SDK access goes through `src/platform/PlatformService.ts`.

## Tasks

### v1 – MVP (target: days 1–5)

- [x] 1. Scaffold the project from the RUN 2D Phaser template
  - [x] 1.1 Scaffold the template into the project root and install
    - Clone `https://github.com/series-ai/run-template-2d-phaser` (`--depth 1`) into a temporary folder. Copy its contents (excluding `.git`) directly into `current dir path` with no nested directory. Don't overwrite `PROJECT_CONTEXT.md` or `.kiro/`. Delete the temporary folder.
    - Run `npm install`. Confirm `phaser@3.90.0` and `@series-inc/rundot-game-sdk@5.28.1` in `package.json`, Vite 6 + TS, `base: './'`, build target `es2022`, output `./dist`, and a Phaser config of 720×1560 with `Scale.FIT` + `CENTER_BOTH`.
    - Run `rundot download-docs` and confirm `.rundot-docs/` exists. Add `.rundot-docs/` to `.gitignore` if the template doesn't already ignore it.
    - Run `npm run build` once to confirm the untouched template builds.
    - _Requirements: 1.1, 1.2, 1.4, 1.5_

  - [x] 1.2 Add the Vitest + fast-check test setup
    - Install `vitest` and `fast-check` as devDependencies with exact pinned versions (`npm install -D --save-exact`). Pick the current stable releases compatible with Vite 6.
    - Add `"test": "vitest --run"` to `package.json` scripts. Keep `build` as `tsc && vite build`.
    - Add `vitest.config.ts` (Node environment, `tests/**/*.test.ts`). Create `tests/unit/` and `tests/property/` with one smoke test, and make sure `tsc` used by the build excludes `tests/` or type-checks it cleanly.
    - Run `npm run test` and `npm run build` to confirm both pass.
    - _Requirements: 17.2 (test infrastructure for all properties)_

  - [x] 1.3 Create the source layout and the PlatformService adapter
    - Create the folder layout from the design: `src/platform`, `src/sim/{rng,spatial,pool,input,systems,upgrades,abilities}`, `src/data`, `src/scenes`, `src/render`, `src/juice`, `src/meta`.
    - Write the `PlatformService` interface in `src/platform/PlatformService.ts`, plus `RundotPlatform` (v1 methods: `log`, `onPause`/`onResume` via `lifecycles.onPause/onSleep/onResume`, `track` via `analytics.recordCustomEvent`, `funnel` via `analytics.trackFunnelStep`, `fetchCdnAsset` via `cdn.fetchAsset`) and an in-memory `FakePlatform`.
    - v3 methods (`load`, `save`, `submitScore`, `getLeaderboard`, `share`, `getLaunchParams`, `paymentsSupported`, `purchase`) are safe stubs for now: in-memory or no-op, with `paymentsSupported() = false`.
    - _Requirements: 1.3, 1.7, 1.8_

- [x] 2. Build the simulation foundations
  - [x] 2.1 Implement SeededRNG with forked streams
    - `src/sim/rng/SeededRNG.ts`: mulberry32 with `next`, `int`, `range`, `pick`, `weighted`, `shuffle`, and `fork(name)` to derive the `spawn`, `drops`, `upgrades` and `ai` streams. Add a `newSeed()` helper for runs with no provided seed.
    - _Requirements: 17.1, 17.2, 17.3_

  - [ ]* 2.2 Write property test for SeededRNG determinism
    - **Property 6: Seeded RNG determinism**
    - **Validates: Requirements 17.2**
    - File: `tests/property/rng.test.ts`

  - [x] 2.3 Create the data-driven balance config and validateConfig
    - `src/data/balance.ts` with the `Balance` values from the design (run 540 s within 480–600, `merge.maxTier: 1`, caps, threshold, credits, hpScale, spawn, orbs, rarity weights, menu, `maxParts: 6`).
    - `src/data/enemies.ts` with the v1 types Shambler, Imp and Skull Knight (each differs in hp, speed, contact damage and sprite). `src/data/stages.ts` adds Skull Knight at 120 s.
    - `src/data/bodyParts.ts` with Blob Spit (starter) plus Extra Eye, Fangs, Tentacle, Bat Wings, Ribcage and Swamp Gut, covering the projectile, piercing, grab, dash, orbital and area-of-effect kinds. Each has `maxLevel: 5` and per-level params where every level changes at least one non-damage field.
    - `src/data/mutations.ts` with Beholder Gaze (Extra Eye ≥ 3, Tentacle ≥ 1, consumes both sprites).
    - `src/data/validateConfig.ts` checks the design's invariants: rarity weights ordered, credit coefficients ≥ 0, non-damage change per level, recipes reference existing parts, duration within bounds, and the stage gap check, which only applies once a `v2` flag is enabled.
    - _Requirements: 6.3, 11.1, 11.3, 11.4, 12.2, 12.3, 13.2, 20.1a_

  - [ ]* 2.4 Write unit tests for validateConfig and v1 content
    - Shipped data passes. Crafted bad configs fail each invariant. There are ≥ 6 parts covering all 6 ability kinds, including the eye and the tentacle. There are ≥ 3 enemy types with distinct stats.
    - File: `tests/unit/config.test.ts`
    - _Requirements: 6.3, 10.2, 11.1, 11.3, 12.3_

  - [x] 2.5 Implement RunState, stores, FixedStepLoop, EventBus, IdPool and StatCaps
    - `RunState.ts` with preallocated SoA stores: enemies (400 + boss slot), projectiles (600 with a side flag), orbs (320 with an age ring), and tokens. Add `createRunState(seed, config)` and `resetRunState()`, which returns every slot to its pool.
    - `FixedStepLoop.ts` (1/60 s step, max 5 steps, 0.25 s clamp, returns α, no stepping while paused). `EventBus.ts` is a typed ring buffer of 1024 that doesn't allocate on push. `pool/IdPool.ts` is a free list. `StatCaps.clamp()` uses the balance caps. Add a `safeNormalize` helper.
    - _Requirements: 9.7, 12.1, 15.3, 16.2_

  - [x] 2.6 Implement SpatialHash
    - `src/sim/spatial/SpatialHash.ts`: hashed cell keys, pooled bucketSs, `clear`, `insert`, `queryRadius(out[])`, and an exact ring-expanding `nearest(x, y, maxR, filter?)`.
    - _Requirements: 16.3, 16.4_

  - [ ]* 2.7 Write property test for SpatialHash vs brute force
    - **Property 5: Spatial hash equals brute force**
    - **Validates: Requirements 16.3, 16.4**
    - File: `tests/property/spatialHash.test.ts`

- [x] 3. Implement input, player and night clock
  - [x] 3.1 Implement the pure InputManager
    - `src/sim/input/InputManager.ts`: initial mode from `hasTouch`, keyboard vector (arrows + WASD, opposing keys cancel, normalized), floating joystick (lower 60% zone excluding HUD rects, 90 px radius, 8 px dead zone, clamped to 1, hidden and zeroed on touch end), mode switching, and `lastMoveDir`.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 4.3_

  - [ ]* 3.2 Write property test for movement vectors
    - **Property 1: Movement vectors are bounded and opposing keys cancel**
    - **Validates: Requirements 2.2, 2.3, 2.4, 2.5**
    - File: `tests/property/inputVector.test.ts`

  - [ ]* 3.3 Write property test for input mode switching
    - **Property 2: Input mode switching**
    - **Validates: Requirements 2.7, 2.8**
    - File: `tests/property/inputMode.test.ts`

  - [ ]* 3.4 Write unit tests for InputManager
    - Initial mode with and without touch, the dead zone, and the joystick hiding with a zero vector on touch end.
    - File: `tests/unit/input.test.ts`
    - _Requirements: 2.6, 2.9_

  - [x] 3.5 Implement ClockSystem and PlayerSystem
    - `ClockSystem`: `elapsed += dt`, `skyPhase(elapsed, duration)` as a pure non-decreasing brightness function, Dawn detection → `outcome = 'victory'` when hp > 0, emits `runEnded`.
    - `PlayerSystem`: `pos += v · speed · dt` (with the move-speed stat capped), a `damagePlayer(amount)` helper that respects invulnerability (0.5 s) and clamps hp to `[0, maxHp]`, `healPlayer`, and death at 0 hp → `outcome = 'defeat'`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 13.1, 13.3, 13.4_

  - [ ]* 3.6 Write property test for player health bounds
    - **Property 3: Player health stays in bounds**
    - **Validates: Requirements 3.2, 3.3, 3.4**
    - File: `tests/property/playerHealth.test.ts`

  - [ ]* 3.7 Write property test for the night clock and sky
    - **Property 19: Night clock and sky are monotonic**
    - **Validates: Requirements 9.7, 13.1, 13.3, 13.4**
    - File: `tests/property/nightClock.test.ts`
    - Also covers: death at exactly 0 hp is a defeat, and invulnerability lasts exactly 0.5 s (unit cases in the same file are fine)

- [x] 4. Implement spawning and basic enemy behaviour
  - [x] 4.1 Implement SpawnDirector (v1)
    - `src/sim/systems/SpawnDirector.ts`: credit accumulator with `creditRate(t)` and `maxCarry`, weighted type pick from the stage pool via `rng.spawn`, the `maxActive` cap, a quadrant shuffle bag, spawn points on the camera rectangle + a 48–120 px margin band, `hpScale(t)`, stage boundaries emitting `behaviourIntroduced`, and despawn beyond `1.6 × screen diagonal` with no kill and no orb.
    - Expose a per-spawn record hook (time, cost, position, quadrant) for tests and the debug overlay.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 12.2_

  - [x] 4.2 Implement EnemyAISystem (chaser), SpatialIndexSystem and SeparationSystem
    - Behaviour functions keyed by `behaviourId`, with `chaser` steering at type speed. Rebuild the enemy hash every tick. Separation pushes overlapping enemies apart, with at most 6 neighbours and a skip for `NO_SEP`.
    - _Requirements: 6.1, 6.2, 16.3_

  - [ ]* 4.3 Write property test for threat budget and spawn constraints
    - **Property 8: Threat budget and spawn constraints**
    - **Validates: Requirements 5.1, 5.3, 5.4, 5.6**
    - File: `tests/property/spawnBudget.test.ts` (short runs of 60 s or less)

  - [ ]* 4.4 Write property test for quadrant coverage
    - **Property 9: Spawns cover all quadrants**
    - **Validates: Requirements 5.2**
    - File: `tests/property/spawnQuadrants.test.ts`

  - [ ]* 4.5 Write unit tests for SpawnDirector edge cases
    - Despawn awards no kill and no orb. A stage boundary adds its types exactly once.
    - File: `tests/unit/spawnDirector.test.ts`
    - _Requirements: 5.5, 5.7_

- [x] 5. Implement combat and body-part abilities
  - [x] 5.1 Implement the ability framework, Auto_Aim, Blob Spit and the combat systems
    - `src/sim/abilities/` registry with `onEquip`, `onLevel` and `tick`. `autoAim(state, range)` uses `hash.nearest` and falls back to `lastMoveDir`.
    - Blob Spit is the fixed starter, so every run starts with exactly one ability.
    - Add `AbilitySystem` (cooldowns), `ProjectileSystem` (movement, hash hit tests, pierce, lifetime), `DamageSystem` (queued damage, `enemyHit`/`enemyKilled` events, kill count, orb drop of `energyValue` at the enemy's position via `rng.drops`) and `ContactSystem` (enemy contact and enemy projectiles → `damagePlayer`, `playerHurt`).
    - _Requirements: 3.2, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 7.1, 16.2, 16.3_

  - [ ]* 5.2 Write property test for Auto_Aim
    - **Property 4: Auto-aim picks the nearest enemy in range**
    - **Validates: Requirements 4.2, 4.3**
    - File: `tests/property/autoAim.test.ts`

  - [x] 5.3 Implement the remaining six body-part abilities
    - Extra Eye (homing bolts, +1 eye per level), Fangs (piercing fan), Tentacle (grab and hurl with AoE), Bat Wings (dash with i-frames and path damage), Ribcage (orbital bones) and Swamp Gut (pulse with slow, puddle at L4). Each reads its per-level params from `bodyParts.ts` and pulls targets from the hash.
    - _Requirements: 11.1, 11.3_

  - [ ]* 5.4 Write unit tests for the starter loadout and level-param application
    - Starter loadout is exactly one Blob Spit. `onLevel` changes the expected non-damage parameter for each part.
    - File: `tests/unit/abilities.test.ts`
    - _Requirements: 4.4, 11.3_

- [x] 6. Implement energy orbs and level-up thresholds
  - [x] 6.1 Implement OrbSystem and EnergySystem
    - Orb magnet inside `pickupRadius` (capped). Orbs outside it stay put. Collection at `playerRadius + orbRadius` emits `orbCollected`. The cap merge folds the oldest orb into its nearest orb when `count > 300`.
    - `threshold(n)` from the balance curve. Collection adds energy, and while `energy ≥ T(n)` it subtracts T(n), increments n and `pendingLevelUps`, and emits `levelUp`. Add `fillFraction()` clamped to `[0, 1]`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5_

  - [ ]* 6.2 Write property test for the threshold curve
    - **Property 10: Energy threshold is strictly increasing**
    - **Validates: Requirements 8.3**
    - File: `tests/property/threshold.test.ts`

  - [ ]* 6.3 Write property test for energy accounting
    - **Property 11: Energy accounting is conserved**
    - **Validates: Requirements 8.1, 8.2, 8.4, 8.5**
    - File: `tests/property/energyAccounting.test.ts`

  - [ ]* 6.4 Write property test for the orb cap
    - **Property 12: Orb cap preserves energy**
    - **Validates: Requirements 7.5**
    - File: `tests/property/orbCap.test.ts`

  - [ ]* 6.5 Write unit tests for orb movement and level-up overflow
    - Orbs outside the radius don't move. Overflow triggers two menus in a row.
    - File: `tests/unit/energy.test.ts`
    - _Requirements: 7.2, 7.4, 8.4_

- [x] 7. Implement upgrades, the v1 mutation and v1 merging
  - [x] 7.1 Implement UpgradeSystem
    - `eligiblePool` (new parts while below `maxParts`, level-ups below `maxLevel`, a banned-set filter), `drawOffers(state, rng.upgrades, 3)` (rarity weights 70/24/6, downgrade when a rarity is unsupported, weighted sampling without replacement, `fallbackHeal` fill), and `apply` (new part, level-up with the Rare bonus and Epic new part at L2, heal, all stats via `StatCaps.clamp`, emits `partGained`/`partLevelled`). Each offer carries its name, icon, rarity, from/to levels and a description key for the menu.
    - Leave a hook for mutation candidates, filled in by 7.6.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 11.4, 11.5, 11.6, 12.1_

  - [ ]* 7.2 Write property test for upgrade offer validity
    - **Property 13: Upgrade offers are valid**
    - **Validates: Requirements 9.1, 9.2, 9.3, 11.5, 11.6, 25.7**
    - File: `tests/property/upgradeOffers.test.ts` (include generated banned sets so the 25.7 clause is exercised before v2)

  - [ ]* 7.3 Write property test for rarity weights
    - **Property 14: Rarity weights ordering and frequencies**
    - **Validates: Requirements 10.1, 10.2**
    - File: `tests/property/rarity.test.ts`

  - [ ]* 7.4 Write property test for part level caps
    - **Property 15: Part levels stay capped**
    - **Validates: Requirements 11.4, 11.5**
    - File: `tests/property/partLevels.test.ts`

  - [ ]* 7.5 Write property test for stat caps
    - **Property 16: Stat multipliers stay capped**
    - **Validates: Requirements 12.1, 26.5**
    - File: `tests/property/statCaps.test.ts` (task 20.1 extends the generator with meta bonuses)

  - [x] 7.6 Implement MutationSystem and the Beholder Gaze ability
    - `isEligible(recipe, owned, ownedMutations)`. Wire eligible mutations into `UpgradeSystem.eligiblePool`/`drawOffers` as forced Epic offers in the first slots.
    - Applying a mutation adds its ability, flags consumed parts as `merged` (their abilities stay active), records it in `build.mutations` and emits `mutation`.
    - Beholder Gaze ability: a rotating sweep beam using ray-versus-circle tests over the hash cells it crosses.
    - _Requirements: 20.1a, 20.2, 20.3, 20.4, 20.5_

  - [ ]* 7.7 Write property test for mutation eligibility
    - **Property 17: Mutation eligibility**
    - **Validates: Requirements 20.2, 20.4, 20.5**
    - File: `tests/property/mutations.test.ts` (plus unit cases: Beholder Gaze appears as the forced Epic once eligible and is never offered again)

  - [x] 7.8 Implement MergeSystem (maxTier from config, v1 = 1)
    - Contact partner and timer tracking, a 1.0 s contact time, lower id resolves, midpoint, tier + 1, scale `1 + 0.35·tier`, hp/maxHp × `hpMult`, summed `energyValue`, frees exactly one slot, `maxMergesPerStep = 8`, skips `NO_MERGE` (boss, elite, ghost), emits `merge`.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.6_

  - [ ]* 7.9 Write property test for merge invariants
    - **Property 18: Merge invariants**
    - **Validates: Requirements 21.1, 21.2, 21.3, 21.4, 21.6, 22.4**
    - File: `tests/property/merge.test.ts` (generate `maxTier` in 1..3 so v2 is covered too)

- [x] 8. Assemble the simulation
  - [x] 8.1 Implement Sim.ts and wire the systems in order
    - `Sim` creates the RunState from a seed (or generates one and records it), runs systems 1–13 in the design order on each fixed step, sets `paused = 'menu'` when `pendingLevelUps > 0 || pendingTokens > 0`, exposes `pause(kind)`/`resume()`, `restart(seed?)` (full reset, all pools returned), `snapshot()` for tests, and a dev-build non-finite state assert.
    - _Requirements: 3.1, 9.7, 13.1, 15.2, 15.3, 17.1, 17.3_

  - [ ]* 8.2 Write property test for whole-run determinism
    - **Property 7: Whole-run determinism**
    - **Validates: Requirements 17.1**
    - File: `tests/property/determinism.test.ts` (scripted inputs, 60 simulated seconds or less, auto-pick slot 0 on menus)

  - [ ]* 8.3 Write unit tests for restart and pool reset
    - After restart every store count is 0, the build holds only Blob Spit, energy and the clock are zeroed, and a new seed is recorded when none was given.
    - File: `tests/unit/sim.test.ts`
    - _Requirements: 15.2, 15.3, 17.3_

- [x] 9. Checkpoint - simulation core
  - Run `npm run test` and `npm run build`. Ensure all tests pass, ask the user if questions arise.

- [x] 10. Build the presentation layer
  - [x] 10.1 Set up main.ts, BootScene, TitleScene and assets
    - `main.ts`: keep 720×1560, `Scale.FIT`, `CENTER_BOTH`, add `pixelArt: true`, register scenes, init `RundotPlatform` (falling back to `FakePlatform` in dev if the SDK is unavailable).
    - Create original pixel-art assets (player blob, 7 part sprites + Beholder Gaze sprite, 3 enemies, orb, projectiles, ground tile, UI icons) with `rundot generate` or by hand, packed into one atlas in `public/`. Generate SFX (hurt, levelup, pickup, merge, mutation). Music goes in `public/cdn-assets/`.
    - `BootScene` loads the atlas and SFX, builds placeholder textures on failure, logs and tracks `asset_load_failed`. `TitleScene` has a Start Run button, a settings entry, and unlocks audio on first interaction. Add a non-blocking rotate-to-portrait hint on landscape touch devices.
    - _Requirements: 1.4, 1.5, 1.6, 1.9, 18.7, 19.1, 19.2_

  - [x] 10.2 Implement GameScene and the renderers
    - `GameScene` owns the `Sim`, an `InputAdapter` (Phaser keyboard and pointer → `RawInput` → `InputManager`), drives `FixedStepLoop` from `update`, and follows the player with the camera.
    - Auto-pause is idempotent and wired to SDK lifecycle plus `visibilitychange`/`blur`. It mutes audio and requires a tap or key to resume. Wrap `update` in an error boundary that shows "Something broke, restart run".
    - Launches `HudScene` in parallel, `UpgradeScene` when paused for the menu, and `ResultsScene` on `runEnded`.
    - Renderers: `EntityRenderer` (pooled atlas Images with interpolation, merge-tier scale, offscreen hidden, depth layers), `PlayerRenderer` (body + part anchors attached on the `partGained` frame, merged parts hidden, mutation sprite), `SkyRenderer` (tiled ground + gradient keyed to `skyPhase`), and a joystick visual.
    - Readability: dark enemy outlines, a bright player rim, cyan glowing orbs, magenta enemy projectiles.
    - _Requirements: 1.7, 1.8, 2.4, 3.1, 11.2, 13.3, 16.2, 19.1, 19.3, 20.3_

  - [x] 10.3 Implement HudScene and the debug overlay
    - Health, Energy_Bar (`fillFraction`), Level_Up_Count, time to Dawn, kills, owned part icons with levels, and a pause button. Lay out inside safe-area insets (CSS `env(safe-area-inset-*)` read at boot) and outside the joystick zone, exporting the HUD rects used by `InputManager`. Tap targets are 44 px or larger.
    - With `?debug=1`, show the threat budget/credit rate, active enemies, a DPS estimate and fps.
    - _Requirements: 8.5, 12.4, 13.5, 14.1, 14.2, 14.3, 14.4_

  - [x] 10.4 Implement UpgradeScene
    - Modal with 3 cards (name, icon, rarity frame colour + label, current → next level, one-line description). Select by tap/click, or keys 1–3 in keyboard mode. Applies the offer and loops while `pendingLevelUps > 0`, then resumes the sim.
    - _Requirements: 8.4, 9.4, 9.5, 9.6, 9.7, 10.3_

  - [x] 10.5 Implement ResultsScene and restart
    - Outcome, survival time, kills, Level_Up_Count, seed, and the final monster drawn with `PlayerRenderer`. Restart calls `Sim.restart()` and resets the renderers' pools.
    - _Requirements: 15.1, 15.2, 15.3, 17.3_

  - [x] 10.6 Implement JuiceSystem, ParticlePool, AudioManager and QualityScaler
    - Drain the EventBus each frame and wire it into GameScene and HudScene.
    - Effects: 80 ms white hit flash, pooled death bursts in the enemy colour, `playerHurt` shake (respects the setting) + vignette + hurt cue, level-up flash + cue on menu open, pickup cue rate-limited to one per 50 ms with pitch stepping, merge and mutation effects + cues.
    - `AudioManager`: separate music/SFX mute and a shake toggle, kept for the session, settings UI reachable from the title and pause screens, music fetched via `fetchCdnAsset` with an 8 s timeout and silent fallback.
    - `QualityScaler`: frame-time EMA. Below 45 fps for 5 s it steps `particleScale` 1.0 → 0.75 → 0.5 → 0.35. Above 55 fps for 10 s it recovers. Nothing but particle counts changes.
    - Keep the rate limiter and QualityScaler as pure classes so they can be tested.
    - _Requirements: 16.7, 16.8, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 20.3, 21.5_

  - [x]* 10.7 Write unit tests for the pickup rate limiter and QualityScaler
    - Rate limiter: at most one cue per 50 ms. QualityScaler: step-down and recovery timings, and only `particleScale` changes.
    - File: `tests/unit/juice.test.ts`
    - _Requirements: 16.8, 18.5_

  - [x] 10.8 Add the stress flag and a build-size check
    - A `?stress=300` dev flag keeps 300 enemies alive with all effects on, for measuring fps on the reference device.
    - `scripts/check-size.mjs` fails if `dist/` is over 15 MB or `dist/index.html` references absolute asset paths. Add a `check:size` npm script.
    - _Requirements: 1.2, 16.1, 16.6, 16.7_

- [x] 11. Checkpoint - v1 build and tests
  - Run `npm run test`, `npm run build` and `npm run check:size`. Ensure all tests pass, ask the user if questions arise.

- [x] 12. Update the project handoff notes for v1
  - [x] 12.1 Update PROJECT_CONTEXT.md for the v1 milestone
    - Mark scaffold and build done in the setup table. Record pinned Vitest/fast-check versions, the npm scripts (`test`, `build`, `check:size`), dev flags (`?debug=1`, `?stress=300`), the source layout, and any SDK findings from `.rundot-docs/`. Update "Next steps" to the v1 deploy.
    - _Requirements: 1.1, 1.2_

- [x] 13. Checkpoint - v1 public release
  - Run `rundot init --name "Monster Mash Survivor" --description "<one-liner>"` (only if the game isn't initialized yet), then `npm run build`, `rundot preflight` (fix any issues), and `rundot deploy`. Share the private URL/QR with the user for device checks: iOS, Android and desktop web, covering the rotation hint, auto-pause on app switch, audio unlock, safe areas and fps with `?stress=300`.
  - Ask the user for explicit confirmation before running `rundot game set-public`, which submits the game for review.
  - Remind the user that publishing alone doesn't enter the jam: they must open Creator Hub → October Jam card → "Enter the jam". Mention `rundot jam promo` for share/vote links. Then record the deploy status in PROJECT_CONTEXT.md.
  - _Requirements: 1.2, 1.3, 16.1, 16.5, 16.6_

### v2 – Depth and polish

- [x] 14. Add enemy behaviour variety and elites
  - [x] 14.1 Extend the config data for v2
    - Set `merge.maxTier: 3` and enable the `v2` validation flag. Add ≥ 3 more mutation recipes (≥ 4 total) to `mutations.ts`. Add bat, ghost (`canMerge: false`, `NO_SEP`), slime (sizes) and witch enemy types plus a boss def to `enemies.ts`. Use a v2 `stages.ts` table that introduces a new behaviour every 120 s or less, with banners. Add `swarmEvents.ts` with ≥ 2 events (ring + stampede) and `eliteChance(t)` in `balance.ts`.
    - _Requirements: 20.1b, 21.1, 22.2, 23.1_

  - [x]* 14.2 Write unit tests for v2 config validation
    - Stage gaps of 120 s or less, ≥ 4 recipes referencing existing parts, ≥ 2 swarm events, and ghost/boss/elite flagged `NO_MERGE`.
    - File: `tests/unit/configV2.test.ts`
    - _Requirements: 20.1b, 21.4, 22.2, 22.4, 23.1_

  - [x] 14.3 Implement the additional mutation abilities
    - One ability module plus sprite per new recipe, registered in the ability registry.
    - _Requirements: 20.1b, 20.3_

  - [x] 14.4 Implement the bat, ghost, slime and witch behaviours
    - Bat: spawn group → 0.75 s telegraph (direction locked) → straight charge at ×3 speed → despawn. Ghost: sine wobble, skipped by separation and merge.
    - Slime: in `DamageSystem`, a slime killed above min size spawns 2 slimes of `size − 1` with spread velocity (capacity permitting).
    - Witch: holds `keepDist ± 40 px` and fires pooled enemy projectiles at the player's position on a cooldown.
    - _Requirements: 22.3, 22.4, 22.5, 22.6_

  - [x]* 14.5 Write property test for slime split
    - **Property 24: Slime split**
    - **Validates: Requirements 22.5**
    - File: `tests/property/slimeSplit.test.ts`

  - [x] 14.6 Implement Elites and Upgrade_Tokens
    - A per-spawn `eliteChance(t)` roll in `SpawnDirector` applies ×4 HP, `ELITE | NO_MERGE` and `dropsToken`. On death `DamageSystem` drops a token. Token pickup increments `pendingTokens` without touching energy or the threshold. `UpgradeScene` also loops on `pendingTokens`.
    - _Requirements: 22.7, 22.8, 21.4_

  - [x]* 14.7 Write unit tests for elites and tokens
    - An elite always drops a token. Token collection leaves `energy.value` and `T(n)` unchanged and opens the menu.
    - File: `tests/unit/elites.test.ts`
    - _Requirements: 22.7, 22.8_

  - [x] 14.8 Implement TelegraphRenderer, the elite glow and the behaviour banner
    - Pooled `Graphics` for bat lines (and later boss/ring telegraphs). Elite glow outline in `EntityRenderer`. HUD banner for 2 s on `behaviourIntroduced`. Token sprite.
    - _Requirements: 22.1, 22.3, 22.9_

- [x] 15. Add swarm events and the boss
  - [x] 15.1 Implement swarm events in SpawnDirector
    - A pure `buildRing(count, radius, playerRadius)` that skips consecutive slots so the gap arc is at least `2.5 × hitbox diameter`, with `RingInward` steering. Stampede places members along one off-screen edge with fixed velocity and despawns them at the opposite boundary. `swarmWarning` fires 2 s before. Swarm spawns don't spend credits. The HUD shows the warning.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5_

  - [x]* 15.2 Write property test for the closing ring gap
    - **Property 21: Closing ring has a passable gap**
    - **Validates: Requirements 23.3**
    - File: `tests/property/ringGap.test.ts`

  - [x] 15.3 Implement the boss
    - Spawn exactly once at `duration − bossLeadSec` (`bossSpawned` flag). State machine: approach → slam (0.8 s telegraph → shockwave) or summon (0.6 s telegraph → 8 chasers). On a kill before Dawn, drop a token and an orb burst. At Dawn with the boss alive it's a victory and the boss flees.
    - Add a HUD boss health bar, boss telegraphs in `TelegraphRenderer`, and a `bossSpawn` juice effect.
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5_

  - [x]* 15.4 Write unit tests for the boss
    - Spawns exactly once at `duration − 90`. Both telegraphs last 0.5 s or more. A kill drops a token and orbs. Dawn with the boss alive is a victory.
    - File: `tests/unit/boss.test.ts`
    - _Requirements: 24.1, 24.3, 24.4, 24.5_

- [x] 16. Add rerolls and bans
  - [x] 16.1 Implement reroll and ban in UpgradeSystem and UpgradeScene
    - Counters from config at run start. `reroll` redraws all slots and decrements. `ban(slot)` only works on `newPart` offers: it adds the part to `banned`, redraws that slot and decrements. Actions at 0 are no-ops. The UI shows remaining counts with disabled states.
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7_

  - [x]* 16.2 Write property test for rerolls and bans
    - **Property 20: Rerolls and bans counters**
    - **Validates: Requirements 25.2, 25.3, 25.4, 25.5, 25.6, 25.7**
    - File: `tests/property/rerollBan.test.ts`

- [x] 17. v2 polish and handoff
  - [x] 17.1 Polish the results screen, merge visuals and juice
    - The results screen lists the mutations obtained. Merge tiers 2–3 get distinct scale and tint. Add effects for the new mutations. Tune `balance.ts` with the debug overlay.
    - _Requirements: 20.6, 21.2, 21.5, 18.2_

  - [x] 17.2 Update PROJECT_CONTEXT.md for the v2 milestone
    - Summarize the shipped v2 features, the tuning notes and the deploy status. Update "Next steps" to v3.

- [x] 18. Checkpoint - v2 build, tests and update deploy
  - Run `npm run test`, `npm run build`, `npm run check:size` and `rundot preflight`. Ensure all tests pass, ask the user if questions arise. Ask the user before running `rundot deploy --bump patch` to push the update. Updates don't reset votes.

### v3 – Retention, social and monetization

- [x] 19. Map PlatformService onto the real SDK
  - [x] 19.1 Implement the v3 PlatformService methods from .rundot-docs
    - Read `.rundot-docs/` (re-run `rundot download-docs` if it's stale) for storage, leaderboards, sharing, launch/deep-link params, payments and accounts. Implement `load`, `save`, `submitScore`, `getLeaderboard`, `share`, `getLaunchParams`, `paymentsSupported` and `purchase` in `RundotPlatform`, and match their behaviour in `FakePlatform` (including injectable failures).
    - If an API differs from the interface, adjust the interface. Note the SDK method each one maps to in a doc comment. If an API doesn't exist, keep a graceful fallback and tell the user.
    - _Requirements: 26.2, 26.3, 27.3, 27.5, 28.2, 28.4, 29.1, 29.5_

  - [x]* 19.2 Write unit tests for the FakePlatform contract
    - Save/load round trip, injected failures reject, `paymentsSupported` toggles.
    - File: `tests/unit/platform.test.ts`
    - _Requirements: 26.4, 29.5_

- [x] 20. Implement meta progression
  - [x] 20.1 Implement the MetaProgression module
    - `src/meta/MetaProgression.ts`: schema `{ version, currency, unlocks, statBonuses, cosmetics, equipped }`, `validate`, `serialize`/`deserialize`, `rewardFor(survivalSec, kills, victory)`, unlock catalogue (limited to starting parts, pool parts, cosmetics and capped stat bonuses), and a save queue that keeps state in memory on failure and retries at the next run end. An invalid load falls back to the default state without overwriting stored data.
    - Extend the `tests/property/statCaps.test.ts` generator (Property 16) to include meta stat bonuses.
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.7, 12.1_

  - [x] 20.2 Integrate meta progression into the game
    - Load at boot through `PlatformService`. Award and save currency on `runEnded`, shown on ResultsScene. Add an unlock screen from TitleScene. Apply unlocks to the starting loadout and offer pool in `Sim`, with stat bonuses through `StatCaps`. Show a non-blocking toast on storage errors.
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5_

  - [x]* 20.3 Write unit tests for meta progression
    - Reward formula, failed save retried at the next run end, invalid stored data left untouched while defaults are used.
    - File: `tests/unit/meta.test.ts`
    - _Requirements: 26.1, 26.4, 26.7_

- [x] 21. Implement the daily challenge and leaderboard
  - [x] 21.1 Implement the DailyChallenge module
    - `src/meta/DailyChallenge.ts`: `dailySeed(date)` = `fnv1a32("mms-daily-" + UTC YYYY-MM-DD)`, `score(survivalSec, kills, victory)` = `floor(sec)·10 + kills + (victory ? 5000 : 0)`, a ranked-attempt flag per UTC date kept in storage, and `mode: 'daily'` which disables meta stat bonuses in `Sim`.
    - _Requirements: 27.1, 27.2, 27.4, 27.7_

  - [x]* 21.2 Write property test for the daily seed
    - **Property 23: Daily seed is deterministic per UTC date**
    - **Validates: Requirements 27.1**
    - File: `tests/property/dailySeed.test.ts`

  - [x] 21.3 Implement the leaderboard UI and submission
    - A daily button on TitleScene (ranked vs practice label). On a ranked daily run end, `submitScore` with a non-blocking error and retry button on failure, keeping the score until it's submitted. A leaderboard screen shows the top scores plus the player's own rank for today's UTC date.
    - _Requirements: 27.3, 27.5, 27.6, 27.7_

- [x] 22. Implement the monster card and friend challenges
  - [x] 22.1 Implement ChallengeLink encode/decode
    - `src/meta/ChallengeLink.ts`: payload `{ v: 1, seed, score, name? ≤ 16 }` → compact binary + CRC8 → base64url. `decode` returns `null` on any malformed input and never throws.
    - _Requirements: 28.3, 28.5, 28.6_

  - [x]* 22.2 Write property test for serialization round trips
    - **Property 22: Serialization round-trips (v3)**
    - **Validates: Requirements 26.6, 26.7, 28.5, 28.6**
    - File: `tests/property/serialization.test.ts` (MetaProgression round trip, challenge payload round trip, arbitrary strings never throw)

  - [x] 22.3 Implement the Monster_Card, share flow and challenge launch
    - Render a 720×960 `RenderTexture` (monster with parts and mutations, outcome, time, kills), `snapshot` it to a Blob, then call `PlatformService.share` with the challenge link. If share fails, show a toast and copy the link to the clipboard if available.
    - At boot, read `getLaunchParams()`. A valid payload starts a `challenge` run with the encoded seed and shows the target score in the HUD. An invalid one is ignored and the title screen opens.
    - _Requirements: 28.1, 28.2, 28.3, 28.4, 28.6_

- [x] 23. Implement the cosmetic shop
  - [x] 23.1 Implement the Shop module and UI
    - `src/meta/Shop.ts`: a SKU catalogue typed so that items can only reference cosmetic IDs (no gameplay fields). On purchase success, grant the item and save it. On failure or cancel, leave owned items unchanged and show a toast. Apply equipped cosmetics in `PlayerRenderer` only. Hide the shop entirely when `paymentsSupported()` is false, with cosmetics still unlockable via meta.
    - _Requirements: 29.1, 29.2, 29.3, 29.4, 29.5_

  - [x]* 23.2 Write unit tests for the shop
    - Failed or cancelled purchases leave ownership unchanged. Success grants and saves. Purchase controls are hidden when unsupported. Equipping a cosmetic leaves a sim snapshot unchanged for a fixed seed.
    - File: `tests/unit/shop.test.ts`
    - _Requirements: 29.2, 29.3, 29.4, 29.5_

- [x] 24. v3 handoff notes
  - [x] 24.1 Update PROJECT_CONTEXT.md for the v3 milestone
    - Record the SDK method mapping, storage keys, leaderboard IDs, SKUs, the shipped v3 features and the final deploy status.

- [x] 25. Final checkpoint - v3 build, tests and deploy
  - Run `npm run test`, `npm run build`, `npm run check:size` and `rundot preflight`. Ensure all tests pass, ask the user if questions arise. Ask the user before running `rundot deploy --bump patch`. Confirm the jam entry is still active in Creator Hub before the Nov 2, 2026 noon PT deadline.

## v4 — Engagement & Thrill (tasks 26–33)

Approved for implementation now: **26 (Frenzy), 27 (Blood Moon), 29 (Achievements)**. Tasks 28, 30, 31, 32 are optional placeholders — pick them up later if desired. Requirements for v4 (Req 30+) get added to `requirements.md` when each task starts; the sub-bullets below are the contract until then. Same rules as before: deterministic sim only (seeded RNG, no wall-clock), renderer reads sim state, deploy in playable batches after the user play-checks.

- [x] 26. Frenzy meter
  - [x] 26.1 Implement the Frenzy system and HUD
    - Sim: kills add meter charge, meter decays over time; at full charge Frenzy activates for a fixed window (+move speed, +damage, ×2 score), then drains. Tuning constants in one place (charge per kill, decay/s, window s, multipliers). Multipliers must compose with meta stat bonuses via the existing bonus path and stay capped (Req 26 caps still hold outside Frenzy). Emits sim events on activate/end for juice/analytics; HUD shows the meter and a screen-edge glow while active. Daily/challenge runs: Frenzy is part of the core sim for everyone (fair under the daily seed).
  - [x]* 26.2 Write unit tests for Frenzy
    - Meter fills on kills, decays without kills, activates exactly at full, multipliers apply only during the window, and a fixed-seed snapshot stays deterministic with Frenzy active.
    - File: `tests/unit/frenzy.test.ts`

- [x] 27. Blood Moon surges
  - [x] 27.1 Implement surge scheduling and presentation
    - Sim: 2–3 surge windows per night, start times derived from the run seed (daily fairness preserved). During a surge: spawn-rate multiplier up, kills pay bonus score and bonus Bones (tracked separately for Results). Render: red sky tint + "BLOOD MOON" banner at surge start/end via sim events; no render-side timers. Surges never overlap the boss spawn or the first 30 s of the night.
  - [x]* 27.2 Write unit tests for Blood Moon
    - Same seed → same surge schedule; spawn multiplier and bonus accounting only inside windows; no surge in the opening grace period.
    - File: `tests/unit/bloodMoon.test.ts`

- [ ]* 28. Last Gasp (optional — placeholder)
  - Low-HP heartbeat vignette/audio under 25% HP; once per run a lethal hit leaves the player at 1 HP with brief invulnerability and a slow-motion beat. Visual/audio + one sim flag; must not apply in ranked daily unless explicitly decided when picked up.

- [x] 29. Achievements
  - [x] 29.1 Implement the achievement catalogue and unlock flow
    - `src/meta/Achievements.ts`: typed catalogue (id, name, description, predicate over run-end stats + meta state). Starter set: First Dawn (win a night), Massacre (500 kills in a run), Untouchable (60 s without damage), Full Monster (3 mutations owned at once), Challenger (beat a friend-challenge target), Daily Devotee (finish 5 daily runs), Shopaholic (own 4 cosmetics). Unlocked ids persist in MetaProgression (`achievements[]`, same `mms_meta_v1` blob, same corrupt-blob safety). Evaluate at run end; Results lists newly unlocked badges; Title shows a badge row/count. Unlocks are idempotent and never un-grant.
  - [x]* 29.2 Write unit tests for achievements
    - Each predicate grants exactly once, persists across load, and a run that meets no predicate grants nothing; corrupt stored achievements fall back to none without losing other meta fields.
    - File: `tests/unit/achievements.test.ts`

- [ ]* 30. Daily streak (optional — placeholder)
  - Consecutive-day Daily participation counter persisted beside `mms_daily_v1`; streak shown on Title/Results; bonus Bones at 3- and 7-day milestones. Uses the same local-date rule as the existing daily seed.

- [ ]* 31. After Dawn endless mode (optional — placeholder)
  - After a victory, offer "Keep Going": endless escalating waves, survival time submitted to a second leaderboard board. Needs its own balancing pass — do not start before the jam deadline pressure is over.

- [ ]* 32. Cursed shrines (optional — placeholder)
  - Rare mid-run shrine spawn: trade current HP for a rare upgrade roll or a Bones payout. Deterministic placement from the run seed; decline = shrine fades. Needs drop-table design when picked up.

- [x] 33. v4 checkpoint — build, tests and deploy
  - Run `npm run test`, `npm run build`, `npm run check:size` and `rundot preflight` with tasks 26, 27, 29 in. Browser playthrough of each feature, user play-check locally, then ask before `rundot deploy --bump Patch`. Update `PROJECT_CONTEXT.md` with the v4 summary and new storage fields/constants. Confirm the jam entry is still active in Creator Hub before the Nov 2, 2026 noon PT deadline.

## v5 — Duel Night Multiplayer (tasks 34–38)

Duel Night is a two-player ghost race: the deterministic simulation stays local to each client, while a small room authority seats the players, issues one shared seed, relays progress and declares the result. It was built for the Handshake "Create a Multiplayer Game" mission and **submitted successfully through the standalone Vercel + PartyServer build**. RUN deployment remains private-only until task 38; the user runs `set-public` themselves after the final deployed two-account check.

- [x] 34. Shared duel protocol and RUN realtime room
  - [x] 34.1 Define the transport-agnostic `DuelProtocol`, progress/final payloads, lobby model and `DuelLike` client contract in `src/duel/protocol.ts`.
  - [x] 34.2 Implement the two-player RUN `GameRoom` in `src/rooms/DuelNight.ts`: 6-character room codes, ready gate, server-issued seed, progress relay, finish collection, draw handling, forfeit on leave, and room lock at two players.
  - [x] 34.3 Register `duel-night` in `rundot/realtime.config.json` and add `rundotMultiplayerPlugin()` so local development and RUN deploys produce the room bundle/config.
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5_

- [x] 35. RUN client, lobby and in-run integration
  - [x] 35.1 Implement `src/duel/DuelClient.ts` over `RundotGameAPI.realtime`, handling broadcast/private messages, connection errors, lobby state, match start, rival progress/finish, verdict and cleanup.
  - [x] 35.2 Add the Title **Duel Night** panel: create room, join by code through a sandbox-safe DOM input, show the code/players/ready states, and close or leave cleanly.
  - [x] 35.3 Start duels with `runMode: 'duel'` and fair conditions (owned starting parts retained; permanent stat multipliers disabled), stream progress every 500 ms from `GameScene`, send the final result once, show the rival score/HP in `HudScene`, and poll the verdict into the Results card.
  - [x] 35.4 Leave the room when leaving Results through **Another night** or **Title**, keeping single-player, Daily and friend-challenge flows unchanged.
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6_

- [x] 36. PartyServer standalone transport
  - [x] 36.1 Port the relay/referee to `party/worker.ts` using PartyServer Durable Objects and configure the `Main` binding in `wrangler.jsonc`, preserving the `/parties/main/<code>` route and anonymous `Monster-XXXX` names.
  - [x] 36.2 Implement `src/duel/WsDuelClient.ts` with the same `DuelLike` contract and select it only when `VITE_DUEL_WS_URL` is configured; otherwise keep RUN realtime as the default transport.
  - [x] 36.3 Remove the abandoned hosted-PartyKit path after its platform shutdown, retaining the PartyServer implementation and Wrangler deployment flow.
    - _Requirements: 33.6, 33.7_

- [x] 37. Multiplayer verification and Handshake release
  - [x] 37.1 Verify the RUN transport locally with two browser profiles: create/join by code, ready gate, identical seed on both clients, live rival HUD, finish relay and verdict on both Results screens.
  - [x] 37.2 Verify the PartyServer transport locally against `wrangler dev` with two browser profiles, including anonymous names, identical seed, live progress and verdict.
  - [x] 37.3 Run the repository gates required for the integrated build (`tsc`, tests, production build, size check and RUN preflight) and deploy Duel Night privately to RUN as v1.0.19 without changing the public jam build.
  - [x] 37.4 Deploy the standalone PartyServer/Vercel path, prepare the Handshake cover and submission pack, and submit the working project successfully.
    - _Requirements: 33.1–33.7_

- [ ] 38. RUN public multiplayer release checkpoint
  - [ ] 38.1 Confirm the exact private RUN release intended for publication contains the intended Duel Night build; if the merged source differs materially from that artifact, deploy and inspect a fresh private release first.
  - [ ] 38.2 On the deployed candidate, complete a two-signed-in-account/device check covering create, join by code, both-ready start, identical seed, live HUD sync, both finishes/verdict, a mid-run leave/forfeit, and return to Title/Another Night cleanup. Confirm ordinary single-player, Daily, challenge and shop flows still work.
  - [ ] 38.3 User runs `rundot game set-public --version <verified-version>` themselves, confirms the result with `rundot game list-releases`, and only then posts the Duel Night announcement.
    - _Requirements: 33.1–33.7_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. All 24 correctness properties have a dedicated property-test sub-task placed next to the code it verifies.
- v1 (tasks 1–13) is the priority: ship publicly as early as possible, because voting is already open and updates never reset votes.
- Deploy, `set-public` and jam-entry steps always need the user's explicit confirmation.
- Performance (16.1, 16.5), platform behaviour (1.3, 1.5–1.8) and visual readability (19.3) need manual device checks during the deploy checkpoints.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "2.3", "2.6", "3.1"] },
    { "id": 3, "tasks": ["2.2", "2.4", "2.5", "2.7", "3.2", "3.3", "3.4"] },
    { "id": 4, "tasks": ["3.5", "4.1", "4.2", "5.1", "6.1", "7.1", "7.8"] },
    { "id": 5, "tasks": ["3.6", "3.7", "4.3", "4.4", "4.5", "5.2", "5.3", "6.2", "6.3", "6.4", "6.5", "7.3", "7.4", "7.5", "7.6", "7.9"] },
    { "id": 6, "tasks": ["5.4", "7.2", "7.7", "8.1"] },
    { "id": 7, "tasks": ["8.2", "8.3", "10.1"] },
    { "id": 8, "tasks": ["10.2"] },
    { "id": 9, "tasks": ["10.3", "10.4", "10.5"] },
    { "id": 10, "tasks": ["10.6"] },
    { "id": 11, "tasks": ["10.7", "10.8"] },
    { "id": 12, "tasks": ["12.1"] },
    { "id": 13, "tasks": ["14.1"] },
    { "id": 14, "tasks": ["14.2", "14.3", "14.4", "15.1"] },
    { "id": 15, "tasks": ["14.5", "14.6", "14.8", "15.2"] },
    { "id": 16, "tasks": ["14.7", "15.3", "16.1"] },
    { "id": 17, "tasks": ["15.4", "16.2"] },
    { "id": 18, "tasks": ["17.1"] },
    { "id": 19, "tasks": ["17.2"] },
    { "id": 20, "tasks": ["19.1"] },
    { "id": 21, "tasks": ["19.2", "20.1", "21.1", "22.1"] },
    { "id": 22, "tasks": ["20.2", "20.3", "21.2", "22.2"] },
    { "id": 23, "tasks": ["21.3"] },
    { "id": 24, "tasks": ["22.3"] },
    { "id": 25, "tasks": ["23.1"] },
    { "id": 26, "tasks": ["23.2"] },
    { "id": 27, "tasks": ["24.1"] }
  ]
}
```
