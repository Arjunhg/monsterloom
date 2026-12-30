# Design Document: Monster Mash Survivor

## Overview

Monster Mash Survivor is a portrait, top-down 2D survivor game built on the official RUN 2D Phaser template. The design separates the game into two layers:

1. **Simulation core (`src/sim/`)**: Plain TypeScript with no Phaser imports. It owns all gameplay state and rules: input vectors, movement, enemies, spawning, energy, upgrades, mutations, merging, the night clock and seeded randomness. It runs on a fixed timestep and is deterministic for a given seed and input sequence. This makes it unit- and property-testable in Node.
2. **Presentation layer (`src/scenes/`, `src/render/`, `src/juice/`)**: Phaser 3 scenes that read simulation state each frame and draw it with pooled sprites, particles, HUD and audio. Gameplay rules never live in this layer.

RUN platform features (lifecycle, storage, leaderboards, sharing, payments, analytics, CDN) are accessed only through a `PlatformService` adapter. Gameplay code never imports the SDK directly, so the SDK can be faked in tests and refined once `rundot download-docs` is available.

### Template baseline (verified from `series-ai/run-template-2d-phaser`)

| Item | Template value | Decision |
|---|---|---|
| Engine | `phaser@3.90.0` | Keep |
| SDK | `@series-inc/rundot-game-sdk@5.28.1` (`/api` default export `RundotGameAPI`) | Keep, wrap in `PlatformService` |
| Build | Vite 6 + TypeScript 5.9, `base: './'`, target `es2022`, `rundotGameLibrariesPlugin()` | Keep; output `./dist` |
| Canvas | 720 × 1560, `Scale.FIT`, `CENTER_BOTH` | Keep (portrait, letterboxed, Req 1.4–1.5) |
| Physics | Arcade | **Not used for gameplay**. A custom spatial hash is faster for 400 entities (Req 16.3) |
| SDK APIs seen in template | `lifecycles.onPause/onResume/onSleep/onQuit`, `analytics.recordCustomEvent/trackFunnelStep`, `cdn.fetchAsset`, `log` | Used through `PlatformService` |
| Assets | `public/` for small assets (<100 KB), `public/cdn-assets/` for large ones via `cdn.fetchAsset` | Sprite atlas in `public/`, music in `cdn-assets/` |

### Key design decisions

| Decision | Rationale |
|---|---|
| Fixed-timestep sim (60 Hz, accumulator, max 5 steps per frame) | Determinism for seeds and daily challenges (Req 17, 27). Stable behaviour on slow frames |
| Struct-of-arrays enemy storage (`Float32Array`) | Low memory churn, cache-friendly loops, no allocations during a run (Req 16.2) |
| Uniform-grid spatial hash rebuilt every tick | O(n) rebuild. Simple and verifiable against brute force (Req 16.4) |
| Pooled `Phaser.GameObjects.Image` per entity, one texture atlas | WebGL batches a single atlas into very few draw calls. 400 sprites is well within budget |
| Data-driven balance in `src/data/*.ts` | Req 12.3. Tuning doesn't touch logic |
| Upgrades are data plus small ability "behaviours" | New body parts become content work, not engine work |
| Credit-accumulator spawn director | Directly enforces the threat budget per window (Req 5.4) |
| Particle quality scaler instead of disabling effects | Req 16.7–16.8. Effects stay on, and only the particle count scales |

## Architecture

```mermaid
graph TD
  subgraph Phaser["Presentation (Phaser 3)"]
    Boot[BootScene] --> Title[TitleScene]
    Title --> Game[GameScene]
    Game --> HUD[HudScene overlay]
    Game --> Upg[UpgradeScene modal]
    Game --> Res[ResultsScene]
    Game --> R[Renderers: Entity, Body-part, Sky, Telegraph]
    Game --> J[JuiceSystem: particles, shake, flash, audio]
  end

  subgraph Sim["Simulation core (pure TS)"]
    RunState[RunState]
    Loop[FixedStepLoop]
    Loop --> Systems
    Systems[Systems: Input, Movement, Spawn, EnemyAI, Separation, Combat, Merge, Orbs, Energy, Clock]
    Systems --> RunState
    Upgrades[UpgradeSystem + MutationSystem]
    RNG[SeededRNG]
    Hash[SpatialHash]
    Events[EventBus]
  end

  subgraph Data["Data config"]
    Balance[balance.ts]
    Parts[bodyParts.ts]
    Enemies[enemies.ts]
    Muts[mutations.ts]
    Stages[stages.ts]
  end

  subgraph Platform["PlatformService (SDK adapter)"]
    Life[Lifecycle] 
    Store[Storage]
    LB[Leaderboard]
    Share[Share]
    Pay[Payments]
    An[Analytics]
    CDN[CDN]
  end

  Game -->|tick dt, input| Loop
  Game -->|read state| RunState
  Events -->|kill, hit, levelup, merge...| J
  Events --> HUD
  Systems --> Data
  Upgrades --> Data
  Game --> Platform
  Title --> Platform
  Res --> Platform
```

### Frame flow

```mermaid
sequenceDiagram
  participant P as Phaser update(time, delta)
  participant I as InputAdapter
  participant L as FixedStepLoop
  participant S as Sim systems
  participant E as EventBus
  participant R as Renderers / Juice / HUD

  P->>I: poll keyboard/touch → InputFrame
  P->>L: advance(delta, InputFrame)
  loop while accumulator ≥ 1/60 s (max 5)
    L->>S: step(1/60)
    S->>E: emit gameplay events
  end
  P->>R: sync sprites from RunState (interpolate α)
  E->>R: drain events → particles, shake, sounds, banners
```

The loop does nothing while `RunState.paused` is true (menu open, auto-pause, user pause), so all simulation freezes, including the Night_Clock (Req 9.7).

### Scene graph and modes

| Scene | Responsibility | Requirements |
|---|---|---|
| `BootScene` | Load atlas, fonts, SFX. Fetch music from CDN in the background. Build fallback textures on failure | 1.9, 16.5 |
| `TitleScene` | Start Run, settings, (v3) daily challenge, leaderboard, shop. First interaction unlocks audio | 1.9, 18.7 |
| `GameScene` | Owns the sim instance, input adapter, renderers, juice, camera | 3–8, 11–13, 16, 18 |
| `HudScene` | Runs in parallel above GameScene. Reads state and events | 14, 22.1, 23.2, 24.2 |
| `UpgradeScene` | Modal launched by GameScene when `RunState.pendingLevelUps > 0` or a token is collected | 9, 10, 20.2, 25 |
| `ResultsScene` | Outcome, stats, monster portrait, restart, (v3) share | 15, 20.6, 26.1, 28 |

### Project structure

```
src/
  main.ts                    // Phaser config (720×1560, FIT, pixelArt), registers scenes, PlatformService init
  platform/
    PlatformService.ts       // interface + RundotPlatform (SDK) + FakePlatform (tests/dev)
  sim/
    Sim.ts                   // creates RunState, wires systems, step(dt, input)
    FixedStepLoop.ts
    RunState.ts              // all mutable run data (see Data Models)
    EventBus.ts              // typed ring-buffer event queue, drained once per frame
    rng/SeededRNG.ts         // mulberry32 + helpers (range, pick, weighted, shuffle)
    spatial/SpatialHash.ts
    pool/IdPool.ts           // free-list for SoA slots
    input/InputManager.ts    // pure: mode switching + vector math
    systems/                 // one file per system (see Components)
    upgrades/UpgradeSystem.ts
    upgrades/MutationSystem.ts
    abilities/               // one behaviour per Ability kind
  data/
    balance.ts  bodyParts.ts  enemies.ts  mutations.ts  stages.ts  swarmEvents.ts
  scenes/  Boot, Title, Game, Hud, Upgrade, Results
  render/  EntityRenderer, PlayerRenderer (body-part anchors), SkyRenderer, TelegraphRenderer
  juice/   JuiceSystem, ParticlePool, AudioManager, QualityScaler
  meta/    (v3) MetaProgression, DailyChallenge, ChallengeLink, Shop
tests/
  unit/ …    property/ …     // Vitest + fast-check
```

## Components and Interfaces

### PlatformService (SDK adapter)

Every RUN SDK call goes through this interface. `RundotPlatform` implements it with `RundotGameAPI`. `FakePlatform` implements it in memory for tests and local dev. Methods marked *(v3, verify)* depend on SDK APIs that haven't been confirmed yet. They'll be mapped after `rundot download-docs`.

```ts
interface PlatformService {
  log(msg: string): void;
  onPause(cb: () => void): void;        // RundotGameAPI.lifecycles.onPause / onSleep
  onResume(cb: () => void): void;       // RundotGameAPI.lifecycles.onResume
  track(event: string, props?: Record<string, unknown>): void;  // analytics.recordCustomEvent
  funnel(step: number, name: string): void;                      // analytics.trackFunnelStep
  fetchCdnAsset(name: string): Promise<Blob>;                    // cdn.fetchAsset
  // v3, verify against .rundot-docs
  load<T>(key: string): Promise<T | null>;
  save<T>(key: string, value: T): Promise<void>;
  submitScore(board: string, score: number, meta?: object): Promise<void>;
  getLeaderboard(board: string): Promise<{ top: ScoreEntry[]; me?: ScoreEntry }>;
  share(payload: { image: Blob; text: string; url: string }): Promise<void>;
  getLaunchParams(): Record<string, string>;                     // challenge link payload
  paymentsSupported(): boolean;
  purchase(sku: string): Promise<'ok' | 'cancelled' | 'failed'>;
}
```

Pausing is double-wired. SDK lifecycle callbacks **and** `document.visibilitychange` / `window.blur` both call `GameScene.autoPause()`, which is idempotent. Auto-pause sets `pausedBy = 'auto'`, mutes audio and shows the pause overlay. Resuming always requires a player tap or key press (Req 1.7–1.8).

### FixedStepLoop

```ts
class FixedStepLoop {
  constructor(step = 1 / 60, maxSteps = 5)
  advance(realDeltaSec: number, onStep: (dt: number) => void): number // returns interpolation α
}
```

Real delta is clamped to 0.25 s. Leftover time after `maxSteps` is discarded, so a long frame doesn't make the simulation run in fast-forward.

### SeededRNG (Req 17)

`mulberry32(seed: uint32)` with helpers `next() ∈ [0,1)`, `int(min,max)`, `range(min,max)`, `pick(arr)`, `weighted(items, weightFn)`, `shuffle(arr)`. The run uses **separate streams** forked from the run seed (`spawn`, `drops`, `upgrades`, `ai`). Changing how often one system draws numbers then doesn't shift the outcomes of another system, which keeps daily seeds stable across minor balance patches. Cosmetic randomness (particle jitter, screen-shake direction) uses `Math.random` and never affects the simulation.

### InputManager (Req 2)

There are two parts. A Phaser-side `InputAdapter` collects raw events. A pure `InputManager` holds the mode and vector logic, so it can be tested.

```ts
type InputMode = 'keyboard' | 'touch';
interface RawInput { keys: { up; down; left; right: boolean }; touch?: { active: boolean; originX; originY; x; y } ; touchEvent: boolean; keyEvent: boolean }
class InputManager {
  constructor(hasTouch: boolean)                 // initial mode (2.9)
  mode: InputMode
  joystick: { visible: boolean; x: number; y: number; knobX: number; knobY: number }
  update(raw: RawInput): { x: number; y: number } // |v| ∈ [0,1]
}
```

- Keyboard: `x = right − left`, `y = down − up` (opposing keys cancel, 2.2), then normalized if its length is over 1 (2.3).
- Touch: a floating joystick appears where the first touch lands, anywhere in the lower 60% of the screen outside HUD rects (14.3). `v = offset / maxRadius (90 px)`, clamped to length 1 (2.4–2.6). A small dead zone (8 px) prevents drift.
- Switching: a touch event in keyboard mode switches to touch. A movement key press in touch mode switches to keyboard and hides the joystick (2.7–2.8).
- `lastMoveDir` is kept for Auto_Aim fallback (4.3).

### SpatialHash (Req 16.3–16.4)

```ts
class SpatialHash {
  constructor(cellSize: number, worldBoundsHint?)  // cellSize = 64 px (≈ 2× largest common enemy radius)
  clear(): void
  insert(id: number, x: number, y: number): void
  queryRadius(x, y, r, out: number[]): number      // ids whose point is within r, fills reusable array
  nearest(x, y, maxR, filter?): number             // ring-expanding search, −1 if none
}
```

It uses a hashed integer cell key (`(cx * 73856093) ^ (cy * 19349663)`) in a `Map<number, number[]>` with pooled bucket arrays, so the world can be unbounded. It's rebuilt once per tick after movement. `nearest` expands rings until the best distance found is no farther than the next ring's minimum distance, which makes it exact. A brute-force search is used as the reference oracle in property tests.

### Systems (executed in order each fixed step)

| # | System | Responsibility | Req |
|---|---|---|---|
| 1 | `ClockSystem` | `elapsed += dt`. Sky phase = `elapsed / duration`. Detects boss time and Dawn | 13, 24.1, 24.5 |
| 2 | `PlayerSystem` | `pos += v · speed · dt`. Invulnerability timer. Health clamp. Death check | 3 |
| 3 | `SpawnDirector` | Credits, stage pool, quadrant bag, swarm events, boss, elites. Despawns far enemies | 5, 22, 23, 24 |
| 4 | `EnemyAISystem` | Per-Behaviour steering (chaser, bat, ghost, slime, witch, boss) | 6.1, 22, 24 |
| 5 | `SpatialIndexSystem` | Rebuild enemy hash | 16.3 |
| 6 | `SeparationSystem` | Push overlapping enemies apart (ghosts skipped), max 6 neighbours each | 6.2, 22.4 |
| 7 | `MergeSystem` | Contact timers and fusion | 21 |
| 8 | `AbilitySystem` | Cooldowns, Auto_Aim, spawning projectiles, beams, orbitals, pulses | 4, 11, 20 |
| 9 | `ProjectileSystem` | Move projectiles, hit tests via hash, pierce, lifetime | 4.5, 22.6 |
| 10 | `DamageSystem` | Apply queued damage. Kill handling (drops, splits, kill count) | 4.5–4.6, 7.1, 22.5, 22.7 |
| 11 | `ContactSystem` | Enemy-to-player and enemy projectile-to-player damage | 3.2–3.3 |
| 12 | `OrbSystem` | Magnet inside Pickup_Radius. Collection. Cap merge | 7 |
| 13 | `EnergySystem` | Threshold checks → `pendingLevelUps` | 8 |

When `pendingLevelUps > 0` or `pendingTokens > 0` after a step, the sim sets `paused = 'menu'`, and `GameScene` launches `UpgradeScene`.

### SpawnDirector (Req 5, 22, 23, 24)

**Threat budget as a credit accumulator.** Each Enemy_Type has a `threatCost`.

```
creditRate(t) = base + linear·t + quad·t²          // non-decreasing for t ≥ 0 when all coefficients ≥ 0 (5.3)
each step:   credits += creditRate(t) · dt
             while credits ≥ cheapestCost(pool) and active < maxActive:
                 type = rng.spawn.weighted(pool(t), w)   // only types with cost ≤ credits
                 credits −= type.threatCost; spawn(type)
```

Over any window `[a, b]`, total spawned cost ≤ `∫ creditRate` over the window plus any carry-over, with carry-over capped at `maxCarry`. That integral **is** the window's Threat_Budget, which satisfies 5.4. Enemy health and count scale with time through `hpScale(t)` in `balance.ts` (12.2).

**Position.** Quadrants are drawn from a shuffled bag `[0,1,2,3]` that's refilled when empty, so each quadrant gets exactly 25% ± 1 spawn over any 4k spawns. That comfortably meets ≥15% per 60 s (5.2). Inside the chosen quadrant, the angle is random, and the spawn point is placed on the rectangle `camera bounds + margin (48–120 px)` (5.1).

**Stages.** `stages.ts` lists `{ atSec, addTypes[], newBehaviourBanner? }`. When elapsed time crosses a boundary, those types are added to the pool and a `behaviourIntroduced` event fires (5.5, 22.1). The v2 stage table guarantees a new Behaviour every ≤120 s (22.2), which a data-validation test checks.

**Despawn.** An enemy farther than `despawnDist` (1.6 × screen diagonal) goes back to the pool with no drop and no kill (5.7). Stampede enemies despawn when they cross the far boundary (23.5).

**Swarm events (v2).** `swarmEvents.ts` lists `{ atSec, kind: 'ring' | 'stampede', type, count }`. A `swarmWarning` event fires 2 s before the event (23.2). A ring places `count` enemies evenly spaced on a circle of radius `R`, skipping `gapSlots` consecutive slots so the gap's arc is at least `2.5 × player hitbox diameter` (23.3). Ring members use `RingInward` steering. A stampede places members along one off-screen edge with `Stampede` steering, which is a fixed velocity (23.4). Swarm spawns don't spend credits.

**Boss (v2).** At `duration − 90 s` the director spawns exactly one boss once (`bossSpawned` flag) (24.1).

**Elites (v2).** A random roll per spawn (`eliteChance(t)`) applies the elite modifier: ×4 HP, a glow outline and `dropsToken = true` (22.7, 22.9).

### Enemy behaviours

| Behaviour | Steering | Notes |
|---|---|---|
| `chaser` | `vel = normalize(player − pos) · speed` | v1 base (6.1) |
| `bat` (v2) | Spawn group → `telegraph` 0.75 s (line drawn by TelegraphRenderer) → `charge` straight at a locked direction, ×3 speed → exit and despawn | 22.3 |
| `ghost` (v2) | Chaser with sine wobble. `ignoresSeparation`, `canMerge = false` | 22.4 |
| `slime` (v2) | Chaser. On death, if `size > minSize`, emits 2 slimes of `size − 1` with spread velocities | 22.5 |
| `witch` (v2) | Keeps distance at `keepDist ± 40 px`. In range, fires a pooled enemy projectile at the player's position every `cd` | 22.6 |
| `boss` (v2) | State machine: `approach` → (`slam` telegraph 0.8 s → shockwave ring) or (`summon` telegraph 0.6 s → 8 chasers) → repeat. Flees off-screen at Dawn | 24.3, 24.5 |

Behaviours are `(state, i, dt, ctx) => void` functions keyed by `behaviourId`. Per-enemy behaviour scratch data lives in `aiTimer`, `aiState` and `aiDirX/Y`.

### MergeSystem (Req 21)

Each enemy has `mergePartner: int32` and `mergeTimer: float32`.

```
for each enemy i (canMerge, tier < maxTier):
    j = first neighbour from hash within (r_i + r_j) with same typeId, same tier, canMerge
    if j == mergePartner[i]: mergeTimer[i] += dt else { mergePartner[i] = j; mergeTimer[i] = 0 }
    if mergeTimer[i] ≥ 1.0 and i < j and mergePartner[j] == i:   // the lower id resolves the merge once
        k = j's slot is freed; i becomes the merged enemy:
          pos = midpoint, tier += 1, scale = baseScale · (1 + 0.35·tier)
          hp = (hp_i + hp_j) · mergeHpMult (≥ 1), maxHp likewise
          energyValue = energy_i + energy_j            // 21.3: drop ≥ the sources' sum
          emit merge event                              // 21.5
```

Freeing exactly one slot per merge guarantees `active' = active − 1` (21.6). Bosses and elites have `canMerge = false` (21.4). `maxTier` comes from `balance.ts`: 1 in v1, 3 in v2. To limit cost, at most `maxMergesPerStep = 8` merges are processed per step.

### Energy, Orbs and Thresholds (Req 7, 8)

- On a kill, an orb is drawn from the pool at the enemy's position with `value = enemy.energyValue` (7.1).
- Magnet: inside `pickupRadius`, the orb moves toward the player at `orbSpeed` with mild acceleration (7.2). Outside it, the orb stays put (7.4). Collection happens at `dist ≤ playerRadius + orbRadius` (7.3).
- Cap: orbs are kept in an age-ordered ring. When `count > maxOrbs (300)`, the oldest orb's value is added to its nearest orb (hash query, falling back to brute force), and the oldest is freed. Total uncollected energy is unchanged (7.5).
- Threshold curve: `T(n) = round(base + lin·n + pow·n^1.35)` with `base = 6, lin = 4, pow = 1.2`, where n = Level_Up_Count. It's strictly increasing for n ≥ 0 because each term is non-decreasing and `lin > 0` (8.3). Tuned in `balance.ts`.
- On collection: `energy += value`. While `energy ≥ T(n)`: `energy −= T(n)`, `n += 1`, `pendingLevelUps += 1` (8.1, 8.2, 8.4). The UpgradeScene loops until `pendingLevelUps == 0`, then the run resumes. Fill fraction = `clamp(energy / T(n), 0, 1)` (8.5).
- Upgrade_Tokens (v2) increment `pendingTokens`. They open the menu without touching `energy` or `n` (22.8).

### UpgradeSystem (Req 9, 10, 11, 25)

```ts
interface UpgradeOffer { kind: 'newPart' | 'levelUp' | 'mutation' | 'fallbackHeal'; partId?: string; mutationId?: string; rarity: Rarity; fromLevel?: number; toLevel?: number }
class UpgradeSystem {
  eligiblePool(state): Candidate[]                      // 9.3, 11.5–11.6, 25.7
  drawOffers(state, rng, count = 3): UpgradeOffer[]     // 9.1–9.2, 10.1–10.2
  apply(state, offer): void                             // 9.4
  reroll(state, rng): UpgradeOffer[]                    // 25.2, 25.4
  ban(state, slot, rng): UpgradeOffer[]                 // 25.3, 25.5, 25.6
}
```

**Eligible pool:**
- `newPart` for every unowned, unbanned Body_Part, only while `ownedParts < maxParts (6)`.
- `levelUp` for every owned part below its `maxLevel (5)`.
- `mutation` for every eligible, unowned Mutation (see below). These are always drawn as Epic.

**Draw:**
1. Mutations are forced into the first slots, so an eligible mutation always appears in the next menu (20.2).
2. The remaining slots draw Rarity with weights `Common 70 / Rare 24 / Epic 6` (10.2).
3. Each slot then draws a distinct candidate whose part supports that rarity. If none does, the slot downgrades to the next rarity.
4. If fewer than 3 candidates exist, the empty slots get `fallbackHeal` offers (9.2).

The candidate draw uses weighted sampling without replacement, so offers are always distinct (9.1).

**Rarity effect.** Rarity scales the *size* of that level's step, not raw damage. A Rare `levelUp` applies `+1` level and a bonus side-grade from the part's `rareBonus`, such as an extra projectile. An Epic `newPart` starts at level 2. All stat multipliers pass through `StatCaps.clamp()` (12.1).

**Ban** is only allowed on `newPart` offers, because owned parts can't be banned (25.6). The part goes into `bannedParts`, which `eligiblePool` filters out (25.7).

### MutationSystem (Req 20)

```ts
interface MutationRecipe { id: string; requires: { partId: string; minLevel: number }[]; consumes: string[]; abilityId: string; spriteKey: string }
isEligible(recipe, owned: Map<partId, level>, ownedMutations: Set<id>) =
   !ownedMutations.has(recipe.id) && recipe.requires.every(r => (owned.get(r.partId) ?? 0) >= r.minLevel)
```

When a mutation is applied, its ability is added, `consumes` parts are flagged `merged` (their abilities stay active and their sprites are hidden), the combined mutation sprite is attached at the recipe anchor, and a `mutation` event fires for the full-screen effect (20.3). `ownedMutations` prevents getting the same mutation twice (20.4). Mutations don't count toward `maxParts`.

### Abilities and v1 content

Each Ability is a behaviour module with `onEquip`, `onLevel(level)` and `tick(dt, ctx)`. Per-level parameters are defined in `bodyParts.ts`. Every level changes at least one non-damage parameter (11.3), and a data-validation test checks this.

| Body_Part | Ability kind | Behaviour | Level progression (non-damage) | Monster source |
|---|---|---|---|---|
| **Blob Spit** (starter, fixed) | projectile | Auto-aimed glob at the nearest enemy | cooldown ↓, +1 glob at L3/L5 | — (4.4) |
| **Extra Eye** | projectile | Homing eye-bolts. Each eye fires independently | +1 eye (bolt) per level | Watcher |
| **Fangs** | piercing | Fang darts in a narrow fan that pierce enemies | pierce +1, fan width ↑ | Werewolf |
| **Tentacle** | grab | Grabs the nearest enemy in range and hurls it, dealing AoE damage on impact | range ↑, grabs 2 at L4 | Kraken spawn |
| **Bat Wings** | dash | Every N s while moving: a short dash with i-frames that damages enemies along its path | cooldown ↓, distance ↑, a trail lingers at L5 | Bat |
| **Ribcage** | orbital | Bones orbit the player | +1 bone, orbit radius ↑ | Skeleton |
| **Swamp Gut** | area-of-effect | A periodic toxic burp pulse with a slow | radius ↑, slow ↑, leaves a puddle at L4 | Bog thing |

**v1 Mutation, Beholder Gaze:** requires Extra Eye ≥ 3 and Tentacle ≥ 1, and consumes both sprites. It's a rotating, sweeping eye beam (a ray-versus-circle test against the hash cells it passes through). It keeps both parts' original abilities.

**v1 enemies** (6.3): **Shambler** (zombie, slow, tanky, cost 1), **Imp** (fast, fragile, cost 1), **Skull Knight** (medium, high contact damage, cost 3, unlocks at 120 s). The v2 additions are listed in the behaviour table above.

### Rendering

- **EntityRenderer.** A pooled `Image` per active enemy, projectile and orb, all from one atlas (`atlas.png`, pixel art, `pixelArt: true` so filtering is nearest-neighbour, 19.1). Each frame it syncs position (interpolated), frame, scale (merge tier) and flip. Offscreen entities get `setVisible(false)`. Depth layers: ground decals < orbs < enemies < player < projectiles < effects < HUD.
- **PlayerRenderer.** A container holding the blob body plus attached part sprites. Each part has an anchor (`{x, y, rotation, depth}`), and several copies of the same part (eyes, bones) spread along defined anchor arcs. Parts attach on the same frame as the `partGained` event (11.2). A gentle idle squash and stretch plays, and parts wobble a little.
- **Readability (19.3).** Enemies have a 1 px dark outline baked into the sprite. The player has a bright rim. Orbs use saturated cyan with an additive glow. Enemy projectiles are magenta with a dark core. The palette is checked against both the night and dawn sky tints.
- **SkyRenderer (13.3).** A tiled ground `TileSprite` plus a full-screen gradient overlay whose colours are interpolated across keyframes (midnight indigo → violet → amber → pale dawn) by `phase = elapsed / duration`. The interpolation is monotonic in brightness. Fog and fireflies are ambient particles.
- **TelegraphRenderer.** Pooled `Graphics` draw bat charge lines, boss slam circles and ring warnings.

### JuiceSystem and audio (Req 18)

It drains `EventBus` events every frame.

| Event | Effect |
|---|---|
| `enemyHit` | `setTintFill(0xffffff)` for 80 ms (18.1), damage number (pooled `BitmapText`) |
| `enemyKilled` | A pooled particle burst coloured to the enemy type (18.2). Small hit-stop on elites |
| `playerHurt` | Camera shake 120 ms at 0.006 intensity (respects the shake setting), red vignette, `hurt` sound (18.3) |
| `levelUp` | Radial flash and the `levelup` sound (18.4) |
| `orbCollected` | The `pickup` sound, rate-limited to one per 50 ms with pitch stepping (18.5) |
| `merge` / `mutation` / `bossSpawn` | A dedicated effect and sound |

- **ParticlePool.** A handful of `ParticleEmitter`s, one per effect family, use `explode(count)` instead of creating emitters per event.
- **QualityScaler (16.7–16.8).** It tracks an exponential moving average of frame time. If the average stays under 45 fps for 5 s, it lowers the `particleScale` multiplier on all burst counts in steps (1.0 → 0.75 → 0.5 → 0.35). It recovers after 10 s above 55 fps. No other visual feature is changed.
- **AudioManager.** Music and SFX are muted separately, screen shake can be turned off, and these settings last for the session (18.6). Phaser's sound unlock fires on the first pointer or key event (18.7). Music is fetched from `cdn-assets/` through `PlatformService.fetchCdnAsset`. If that fails, the game runs without music.

### v3 modules (behavioural design, to be mapped to the SDK after `rundot download-docs`)

- **MetaProgression.** `{ version, currency, unlocks: string[], statBonuses: Record<stat, level>, cosmetics: string[], equipped }`. `validate()` checks the schema and value ranges. If loading fails validation, the game uses the default state and doesn't overwrite stored data (26.7). Saves are queued. If a save fails, the state stays in memory, and another save is attempted at the end of the next run (26.4). Currency reward: `floor(survivalSec/10 + kills/25) × (victory ? 1.5 : 1)` (26.1).
- **DailyChallenge.** `seed = fnv1a32("mms-daily-" + YYYY-MM-DD in UTC)` (27.1). Meta stat bonuses are disabled for these runs (27.2). Score = `floor(survivalSec)·10 + kills + (victory ? 5000 : 0)` (27.4). The first attempt per UTC date is ranked, and the attempt flag is saved in storage (27.7).
- **ChallengeLink.** The payload is `{ v: 1, seed: uint32, score: uint32, name?: string ≤ 16 chars }`. It's encoded as a compact binary layout plus a CRC8, then base64url, and passed as a launch parameter. `decode` returns `null` on any malformed payload (28.6).
- **Monster_Card.** Rendered off-screen to a `RenderTexture` (a 720×960 portrait of the monster plus stats), then exported with `snapshot` as a Blob → `PlatformService.share` (28.1–28.2).
- **Shop.** It's shown only if `paymentsSupported()` (29.5). The SKU catalogue maps only to cosmetic IDs, and the type system blocks cosmetics from referencing gameplay fields (29.2).

## Data Models

### RunState (simulation-owned, preallocated at boot)

```ts
interface RunState {
  seed: number; rng: { spawn: SeededRNG; drops: SeededRNG; upgrades: SeededRNG; ai: SeededRNG };
  mode: 'normal' | 'daily' | 'challenge';
  paused: false | 'menu' | 'user' | 'auto';
  clock: { elapsed: number; duration: number; bossSpawned: boolean };
  outcome: null | 'victory' | 'defeat';
  player: { x; y; vx; vy; radius; hp; maxHp; speed; invuln: number; lastDirX; lastDirY; pickupRadius;
            stats: StatMultipliers };                       // all clamped by StatCaps
  enemies: EnemyStore;                                     // SoA, capacity 400 (+ boss slot)
  projectiles: ProjectileStore;                            // SoA, capacity 600 (player + enemy, side flag)
  orbs: OrbStore;                                          // SoA, capacity 320, age ring
  pickups: TokenStore;                                     // Upgrade_Tokens
  energy: { value: number; levelUps: number; pendingLevelUps: number; pendingTokens: number };
  build: { parts: Map<string, { level: number; merged: boolean }>; mutations: Set<string>;
           banned: Set<string>; rerolls: number; bans: number };
  director: { credits: number; quadrantBag: number[]; stageIdx: number; introduced: Set<string>;
              swarmIdx: number };
  stats: { kills: number; damageDealt: number; dpsWindow: Float32Array };
  events: EventBus;
}

interface EnemyStore {        // index = slot id; alive[] marks active slots; free-list via IdPool
  count: number; alive: Uint8Array;
  typeId: Uint8Array; behaviour: Uint8Array; tier: Uint8Array; flags: Uint8Array; // ELITE|BOSS|NO_MERGE|NO_SEP
  x; y; vx; vy; radius; hp; maxHp; speed; contactDmg; energyValue; scale; hitFlash;
  aiTimer; aiDirX; aiDirY: Float32Array; aiState: Uint8Array;
  mergePartner: Int32Array; mergeTimer: Float32Array;
}
```

### Config data (`src/data/`)

```ts
interface EnemyType { id; sprite; behaviour: BehaviourId; hp; speed; contactDmg; radius; energy; threatCost;
                      canMerge: boolean; behaviourParams?: object }
interface BodyPartDef { id; name; icon; sprite; anchors: Anchor[]; ability: AbilityKind; maxLevel: 5;
                        rarities: Rarity[]; levels: AbilityParams[]; rareBonus?: Partial<AbilityParams> }
interface Stage { atSec: number; addTypes: string[]; banner?: string }
interface SwarmEventDef { atSec: number; kind: 'ring' | 'stampede'; typeId: string; count: number }
interface Balance {
  run: { durationSec: 540; minSec: 480; maxSec: 600; bossLeadSec: 90 };
  player: { hp: 100; speed: 220; radius: 18; invulnSec: 0.5; pickupRadius: 90 };
  caps: { damage: 3.0; attackSpeed: 2.0; moveSpeed: 1.5; pickupRadius: 2.5 };
  threshold: { base: 6; lin: 4; pow: 1.2; exp: 1.35 };
  credits: { base: 0.6; lin: 0.004; quad: 0.000012; maxCarry: 6 };
  hpScale: { perMinute: 0.18 };
  spawn: { maxActive: 400; marginMin: 48; marginMax: 120; despawnMul: 1.6 };
  orbs: { max: 300; magnetSpeed: 420 };
  rarityWeights: { common: 70; rare: 24; epic: 6 };
  merge: { maxTier: 1 /* v2: 3 */; contactSec: 1.0; hpMult: 1.1; maxPerStep: 8 };
  menu: { rerolls: 2; bans: 2 };
  maxParts: 6;
}
```

All numbers above are starting values for tuning. A `validateConfig()` function runs at boot in dev builds and in tests. It checks invariants: rarity weights are ordered, credit coefficients are ≥ 0, every level's params differ from the previous level's in at least one non-damage field, every mutation recipe references existing parts, and stage gaps are ≤ 120 s once v2 is enabled.

### Events (EventBus, typed union, ring buffer of 1024)

`enemyHit | enemyKilled | playerHurt | orbCollected | levelUp | partGained | partLevelled | mutation | merge | behaviourIntroduced | swarmWarning | bossSpawn | bossKilled | tokenCollected | runEnded`. Every event carries only numbers and ids, so pushing one doesn't allocate.

## Correctness Properties

*A property is a characteristic or behaviour that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Movement vectors are bounded and opposing keys cancel
*For any* combination of held keys, the keyboard movement vector has length ≤ 1. Each axis whose opposing keys are both held is 0. *For any* touch origin and current point, the touch vector has length ≤ 1, and it equals 1 when the offset is at least the joystick radius.
**Validates: Requirements 2.2, 2.3, 2.4, 2.5**

### Property 2: Input mode switching
*For any* sequence of raw input events, after each event the mode is `touch` if the event was a touch and `keyboard` if it was a movement key press. The joystick is hidden whenever the mode is `keyboard`.
**Validates: Requirements 2.7, 2.8**

### Property 3: Player health stays in bounds
*For any* sequence of damage and heal amounts, Player_Health always stays within `[0, maxHp]`. No damage is applied while the invulnerability timer is above 0.
**Validates: Requirements 3.2, 3.3, 3.4**

### Property 4: Auto-aim picks the nearest enemy in range
*For any* set of enemy positions, player position and ability range, the Auto_Aim target is an enemy at minimum distance among enemies within range, or no target when none are in range.
**Validates: Requirements 4.2, 4.3**

### Property 5: Spatial hash equals brute force
*For any* set of points, query point and radius, `queryRadius` returns exactly the same id set as a brute-force scan, and `nearest` returns a point at the same minimum distance as a brute-force scan.
**Validates: Requirements 16.3, 16.4**

### Property 6: Seeded RNG determinism
*For any* seed, two SeededRNG instances produce identical sequences of the first N outputs, and all `next()` values lie in `[0, 1)`.
**Validates: Requirements 17.2**

### Property 7: Whole-run determinism
*For any* seed and fixed scripted input sequence, two simulations stepped for the same number of ticks produce identical RunState snapshots (positions, hp, kills, energy, build).
**Validates: Requirements 17.1**

### Property 8: Threat budget and spawn constraints
*For any* seed and run time, the credit rate is non-decreasing in t. The total threat cost spawned in every window stays within that window's budget plus the carry cap. Active enemies never exceed `maxActive`. Every spawn position lies outside the camera rectangle and within the margin band.
**Validates: Requirements 5.1, 5.3, 5.4, 5.6**

### Property 9: Spawns cover all quadrants
*For any* seed, in every 60-second window of a simulated run with at least 20 spawns, each quadrant receives at least 15% of spawns.
**Validates: Requirements 5.2**

### Property 10: Energy threshold is strictly increasing
*For any* n ≥ 0 and any valid threshold config, `T(n+1) > T(n)`.
**Validates: Requirements 8.3**

### Property 11: Energy accounting is conserved
*For any* sequence of collected orb values starting from an empty bar, `totalCollected = energy.value + Σ_{k<n} T(k)`. Afterwards `0 ≤ energy.value < T(n)` once all pending level-ups are resolved, and `pendingLevelUps` equals the number of thresholds crossed.
**Validates: Requirements 8.1, 8.2, 8.4, 8.5**

### Property 12: Orb cap preserves energy
*For any* sequence of orb drops, the uncollected orb count never exceeds `maxOrbs`, and the total uncollected energy equals the sum of dropped values minus the sum of collected values.
**Validates: Requirements 7.5**

### Property 13: Upgrade offers are valid
*For any* reachable build state and seed, `drawOffers` returns exactly 3 offers. Non-fallback offers are pairwise distinct. No offer references a part at max level, a banned part, or a new part when `maxParts` is reached. Fallback heal offers appear only when fewer than 3 eligible candidates exist.
**Validates: Requirements 9.1, 9.2, 9.3, 11.5, 11.6, 25.7**

### Property 14: Rarity weights ordering and frequencies
*For any* valid config, the weights satisfy Common > Rare > Epic. Over a large sample from one seed, the observed frequencies follow that order.
**Validates: Requirements 10.1, 10.2**

### Property 15: Part levels stay capped
*For any* sequence of applied offers, every owned Part_Level stays within `[1, maxLevel]`, and the distinct owned part count is ≤ `maxParts`.
**Validates: Requirements 11.4, 11.5**

### Property 16: Stat multipliers stay capped
*For any* sequence of applied upgrades (and v3 meta bonuses), every stat multiplier is ≤ its configured cap.
**Validates: Requirements 12.1, 26.5**

### Property 17: Mutation eligibility
*For any* map of owned part levels and set of owned mutations, `isEligible(recipe)` is true exactly when every requirement is met and the mutation isn't already owned. If it's eligible, the next `drawOffers` includes it.
**Validates: Requirements 20.2, 20.4, 20.5**

### Property 18: Merge invariants
*For any* two eligible enemies merged, the resulting enemy count is the previous count minus 1. The merged tier is the source tier + 1 and ≤ maxTier. The merged hp ≥ the sum of source hp, and the merged energy ≥ the sum of source energy. No boss, elite or ghost is ever merged.
**Validates: Requirements 21.1, 21.2, 21.3, 21.4, 21.6, 22.4**

### Property 19: Night clock and sky are monotonic
*For any* sequence of step durations while unpaused, elapsed time is non-decreasing, sky brightness is non-decreasing, and the outcome becomes `victory` exactly when elapsed ≥ duration with hp > 0. While paused, elapsed time doesn't change.
**Validates: Requirements 9.7, 13.1, 13.3, 13.4**

### Property 20: Rerolls and bans counters
*For any* sequence of reroll and ban actions, the remaining counts never go below 0. Actions at 0 have no effect. A banned part never appears in later offers. Owned parts are never bannable.
**Validates: Requirements 25.2, 25.3, 25.4, 25.5, 25.6, 25.7**

### Property 21: Closing ring has a passable gap
*For any* ring count, radius and player hitbox, the generated ring contains a gap with an arc length of at least the player hitbox diameter.
**Validates: Requirements 23.3**

### Property 22: Serialization round-trips (v3)
*For any* valid MetaProgression state, `deserialize(serialize(s))` equals `s`. *For any* valid challenge payload, `decode(encode(p))` equals `p`. *For any* arbitrary string, `decode` returns either `null` or a valid payload and never throws.
**Validates: Requirements 26.6, 26.7, 28.5, 28.6**

### Property 23: Daily seed is deterministic per UTC date
*For any* two timestamps on the same UTC date, the daily seed is equal. Seeds on different dates differ across the tested date range.
**Validates: Requirements 27.1**

### Property 24: Slime split
*For any* slime killed above minimum size, exactly 2 slimes of size − 1 spawn, provided capacity allows it.
**Validates: Requirements 22.5**

## Error Handling

| Failure | Handling |
|---|---|
| Atlas or SFX load fails in BootScene | Generate placeholder textures (coloured circles via `Graphics.generateTexture`) and continue silently. Log through `PlatformService.log`. Track `asset_load_failed` |
| CDN music fetch fails or times out (8 s) | Play without music. Retry once on the next title screen |
| Pool exhausted (enemies, projectiles, particles) | Skip the spawn or effect, increment a debug counter. Never allocate during a run |
| Orb pool full | Cap-merge path (7.5). Total energy is preserved |
| NaN or Infinity in positions (e.g. normalizing a zero vector) | `safeNormalize` returns (0,0). A dev-build assert in `Sim.step` flags non-finite state |
| SDK lifecycle callbacks missing (local dev) | Visibility/blur fallback still auto-pauses |
| Storage load/save fails (v3) | Use in-memory state, show a non-blocking toast, retry at the next run end (26.4) |
| Invalid stored meta state (v3) | Use the default state, never overwrite the invalid data (26.7) |
| Leaderboard submit fails (v3) | Non-blocking error with a retry button. The score is kept until submitted or until the session ends (27.6) |
| Share flow fails or is unsupported (v3) | Toast. Fall back to copying the challenge link if clipboard is available |
| Purchase fails or is cancelled (v3) | No change to owned items, toast (29.4) |
| Malformed challenge link | Ignore it and open the title screen (28.6) |
| Uncaught error in a scene `update` | Caught at the GameScene boundary. Pause the run, show "Something broke, restart run" and log it. The game is never left frozen |

## Testing Strategy

### Tooling

- **Vitest** (pinned to an exact version at implementation time) runs the unit and property tests in Node against `src/sim`, `src/data` and `src/meta`. The sim has no Phaser dependency, so no browser is needed.
- **fast-check** (pinned to an exact version) runs the property-based tests. Each correctness property above is implemented as **one** property test with **at least 100 runs** (`numRuns: 100`). Heavier whole-run properties (7, 8, 9) use `numRuns: 100` over short runs (≤ 60 simulated seconds) to keep CI fast.
- Each property test is tagged with a comment in this format:
  `// Feature: monster-mash-survivor, Property N: <property title>`
- `npm run test` → `vitest --run`. `npm run build` stays `tsc && vite build`.

### Unit tests (specific examples and edge cases)

- InputManager: initial mode with and without touch (2.9), dead zone, joystick hidden on touch end (2.6).
- Player: death at exactly 0 hp ends the run as a defeat (3.5). Invulnerability lasts exactly 0.5 s.
- Despawn awards no kill and no orb (5.7). Stage boundary adds types once (5.5).
- Level-up overflow that triggers two menus in a row (8.4).
- Upgrade fallback when only 1 candidate remains (9.2). Number keys 1–3 map to slots (9.6).
- Starter loadout is exactly one Blob Spit (4.4). The v1 config has ≥ 6 parts covering all 6 ability kinds, including the eye and the tentacle (11.1).
- Beholder Gaze appears as the forced Epic once eligible, and can't be offered again (20.2, 20.4).
- Boss spawns exactly once at `duration − 90` (24.1). Dawn with the boss alive is a victory (24.5).
- Token collection doesn't change energy or threshold (22.8).
- Pickup sound rate limiter (18.5). QualityScaler step-down and recovery timings (16.8).
- `validateConfig()` passes for shipped data and fails for crafted bad configs.

### Manual and integration checks (can't be fully automated)

- **Performance (16.1, 16.7):** debug overlay (12.4) plus a `?stress=300` dev flag that spawns 300 enemies with all effects on. Measure on the reference device: average fps over 10 s ≥ 50.
- **Build and size (1.2, 16.6):** check that `npm run build` produces `./dist` with relative paths, and a CI script asserts `du dist ≤ 15 MB`.
- **Load time (16.5):** measure title-screen time on a throttled 10 Mbps profile.
- **Platform (1.3, 1.5–1.8):** deploy a private build with `rundot deploy` and test on iOS, Android and desktop web: rotation hint, auto-pause on app switch, audio unlock, safe areas.
- **Visual readability (19.3):** screenshot review at 300 enemies, at night and at dawn.
- Accessibility note: there's a shake toggle and audio toggles, the HUD uses colour plus icons and labels (not colour alone), and tap targets are ≥ 44 px. Full accessibility validation needs manual testing.

### Requirement coverage summary

| Area | Requirements | Verified by |
|---|---|---|
| Input | 2 | P1, P2 + unit |
| Player / combat | 3, 4 | P3, P4 + unit |
| Spawning | 5, 22, 23, 24 | P8, P9, P21, P24 + unit |
| Energy / orbs | 7, 8 | P10, P11, P12 + unit |
| Upgrades | 9, 10, 11, 12, 25 | P13–P16, P20 + unit |
| Mutations / merging | 20, 21 | P17, P18 + unit |
| Clock / dawn | 13 | P19 + unit |
| Determinism | 17 | P6, P7 |
| Performance / platform / art / juice | 1, 14–16, 18, 19 | Unit + manual |
| v3 meta / social / shop | 26–29 | P16, P22, P23 + unit + manual |
