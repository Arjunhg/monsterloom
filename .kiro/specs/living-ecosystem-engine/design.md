# Design Document: Monsterloom Living Ecosystem Engine (MLEE)

## Overview

MLEE adds an intelligence layer around the existing deterministic TypeScript simulation, plus a Python ML lab that trains the models this layer runs. It covers the five MLEE layers (Perception, Intelligence, Evolution, Encounter, Memory and narrative) and delivers them in phases P0–P10 as set out in `requirements.md`.

The design rests on three rules:

1. **The Sim stays the authority.** AI code reads Sim state and returns bounded choices (spawn weights, tactics, genome modifiers from a catalogue). The Sim validates and applies them.
2. **One implementation of every game rule and every feature.** Python never re-implements combat, features or the evolution step. It drives the real TypeScript code through a headless Node runner and trains on the feature vectors TypeScript emits.
3. **Every AI feature can be switched off, and off means the old game.** With AI disabled, a seeded run produces the same state as before MLEE.

### Verified starting point

These facts were checked against the code before writing this design.

| Fact | Where | Consequence |
|---|---|---|
| `src/sim` and `src/data` use no browser API, no `Math.random` for gameplay and no wall clock | grep of `src/sim/**`, `src/data/**` | The Sim can run in Node unchanged. Only `newSeed()` uses crypto/`Math.random`, and it is only called when no seed is given. |
| A separate `ai` RNG stream already exists | `createRunStreams` in `src/sim/rng/SeededRNG.ts` | AI randomness can't shift spawns, drops or upgrade offers. |
| Spawn type picking is `rng.weighted(pool.types, () => 1)` | `SpawnDirector.ts` line 284 | Passing per-type weights through the same call keeps RNG use and results identical when every weight is 1. |
| `DamageQueue` already has a `source` field, but every mutation uses source 255 and `enemyHit` only carries id and amount | `SimContext.ts`, `DamageSystem.ts`, `beholderGaze.ts` | Damage attribution needs unique ability indices and a family field. |
| `EventBus` events carry a type and 4 numeric slots | `EventBus.ts` | `enemyHit` can carry `(id, amount, family, source)` without changing the bus. |
| `ContactSystem` knows which enemy touched the player, `damagePlayer` doesn't | `ContactSystem.ts`, `entities.ts` | Species attribution of player damage needs an optional source argument. |
| `RunState.mode` is `'normal' \| 'daily' \| 'challenge'`; `Session.runMode` adds `'daily-ranked'`, `'daily-practice'` and `'duel'` | `RunState.ts`, `Session.ts` | Run_Config is derived from `Session.runMode`, the richer of the two. |
| A dev loadout can start a run at a given time with given parts and mutations | `src/game/devLoadout.ts` | RL and evolution episodes can reset straight into mid-night scenarios without simulating the first minutes. |
| Upgrade menus are resolved outside the Sim with `drawOffers` → `applyOffer` → `resolveLevelUp`/`resolveToken` | `UpgradeSystem.ts`, `EnergySystem.ts` | Bots and the UI need one shared menu flow so both are logged the same way. |

**Measured headless speed (this machine: 8 logical cores, 16 GB RAM, GTX 1050 4 GB).** A probe ran the real Sim in Node through Vitest with an invincible bot circling the map and auto-picking the first upgrade offer:

| Seed | Full night (540 s) wall time | Speed vs real time | Average enemies | Last 2 minutes |
|---|---|---|---|---|
| 11 | 13.5 s | 40× | 169 | 17× at 375 enemies |
| 22 | 9.5 s | 57× | 132 | 21× at 332 enemies |
| 33 | 12.3 s | 44× | 157 | 17× at 369 enemies |

A non-invincible circling bot dies at 70–100 s, where the Sim runs at 370–550×. These numbers set the throughput targets and RL budgets below.

**Python:** 3.14.3 is installed. Several ML libraries publish wheels for new Python versions late, so the lab pins Python 3.12 through `uv` (see "Python ML lab"). This is checked at the start of P4.

### Key design decisions

| Decision | Choice | Main alternative | Why |
|---|---|---|---|
| Where the game rules live for training | Real TS Sim in Node, driven from Python | Python copy of combat | One set of rules; models can't learn tricks that fail in the real game. Measured speed is enough (see budgets). |
| Where features are computed | TypeScript only, emitted in telemetry | Recompute in Python from raw events | Removes a whole class of train/serve skew. Python trains on exactly what the game computes live. |
| Where bots live | TypeScript (`src/ai/bots/`) | Python | Bots run inside the Node process with no IPC per tick. Python only drives RL agents. |
| Process layout | One Node worker per core, each hosting several Sims, stepped in batches | One Node process per environment | Fewer processes and fewer IPC round trips. |
| Bridge transport | Newline-delimited JSON over stdio, batched | Sockets, shared memory, msgpack | Simple, debuggable, cross-platform. Measure first; swap the codec behind the same interface if it becomes the bottleneck. |
| Model format in the game | Small JSON artifacts evaluated by pure TS code | ONNX Runtime Web | Fits the 15 MB budget, runs in Node and browser, easy parity tests. ONNX stays optional (Req 23.5). |
| Telemetry schema source of truth | TS schema descriptor that generates JSON Schema files | Hand-written schemas on both sides | One definition; generated files are committed and a test fails if they drift. |
| Hit telemetry | Aggregated into 1 s buckets by (family, source, species); per-hit records behind a flag | Every hit as a record | Late-night runs produce about 200 hits per second. Buckets keep bot datasets small while keeping the information models use. |
| Evolution step | Seeded GA over a small population of variants per species, written in TS | Evolve in Python | The game needs it offline, between nights, in the browser. Python tunes its settings and calls the same code through the runner. |
| Time budgets | Static cost bound checked at load, plus a browser-only watchdog that disables a model for later runs | Abort a model mid-run when it is slow | Wall-clock checks inside a run would break determinism. |
| Experiment tracking | MLflow with a local file store | Weights & Biases | No account, works offline, artifacts stay in the repo's ignored folders. TensorBoard for RL curves. |
| Lore model | Fine-tuned Qwen2.5-0.5B-Instruct with LoRA, served by a local FastAPI service | Hosted LLM API | Fits a 4 GB Pascal GPU, open licence, no keys in the browser. A bigger model can be trained on a free cloud GPU later. |

## Architecture

### Layers and data flow

```mermaid
flowchart LR
  subgraph Browser["Browser game (Phaser + TS)"]
    UI[Scenes / renderers]
    SIM[Sim: src/sim]
    AI[MLEE runtime: src/ai]
    REG[Model registry + evaluators]
    STORE[(Per-player storage:<br/>mms_world_v1, mms_profile_v1)]
  end
  subgraph Node["Headless runner (Node)"]
    HSIM[Same Sim + MLEE runtime]
    BOTS[Scripted bots]
  end
  subgraph Lab["Python ML lab (ml/)"]
    BR[Sim bridge + Gymnasium envs]
    DATA[(Datasets: Parquet + manifests)]
    TRAIN[Training: sklearn, XGBoost, PyTorch, SB3, pyribs]
    EXP[Exporter: JSON artifacts + manifests]
    LORE[Lore service: FastAPI + LoRA model]
  end
  SIM <--> AI
  AI --> REG
  AI <--> STORE
  UI --> SIM
  HSIM --- BOTS
  BR <-->|stdio JSON| HSIM
  HSIM -->|telemetry JSONL| DATA
  DATA --> TRAIN --> EXP
  EXP -->|public/models/| REG
  EXP --> HSIM
  UI -.->|optional, local only| LORE
```

### Where each MLEE layer lives

| Layer | In the game (TS) | In the lab (Python) |
|---|---|---|
| Perception | `src/ai/telemetry`, `src/ai/features`, `headless/`, `src/ai/bots` | `mlee.bridge`, `mlee.data` |
| Intelligence | `src/ai/profile`, threat evaluator in `src/ai/registry` | `mlee.models.profiler`, `mlee.models.threat` |
| Evolution | `src/ai/evolution`, `src/data/traits.ts`, pressure in the Sim | `mlee.evolution` (MAP-Elites, CMA-ES, GA, multi-generation sims) |
| Encounter | `src/ai/encounter`, `src/ai/tactics`, `src/data/intents.ts` | `mlee.models.bandit`, `mlee.rl` (PPO, MAPPO) |
| Memory and narrative | `src/ai/memory`, `src/ai/lore` | `mlee.lore` (dataset, LoRA training, retrieval, service) |

### Frame flow with MLEE

```mermaid
sequenceDiagram
  participant GS as GameScene / headless runner
  participant SIM as Sim.step (60 Hz)
  participant AI as ctx.ai (MLEE hooks)
  participant TEL as TelemetryRecorder
  GS->>SIM: setInput, advance(dt)
  SIM->>SIM: clock, player
  SIM->>AI: aiObserveSystem (features at 2 Hz, threat at 1 Hz)
  SIM->>AI: encounterSystem (intent at decision points → spawnWeights)
  SIM->>SIM: bloodMoon, spawnDirector (reads spawnWeights), boss spawn
  SIM->>AI: tacticSystem (elites/witches/boss, every 0.5 s with hysteresis)
  SIM->>SIM: enemyAI (applies tactic steering), …, damage (family, resist, pressure), contact, orbs, energy
  GS->>TEL: drain EventBus once, fan out to juice and telemetry
  GS->>TEL: sample(state) at sim-time 2 Hz
  Note over GS,TEL: Run end: Run_Summary, then evolution step, then saves
```

New systems are always in the system list. Each one returns immediately when its Run_Config flag is off, and none of them touches the `spawn`, `drops` or `upgrades` RNG streams.

New system order (new entries in bold):

1. clockSystem
2. playerSystem
3. **aiObserveSystem**
4. bloodMoonSystem
5. **encounterSystem**
6. spawnDirector
7. bossSpawnSystem
8. **tacticSystem**
9. enemyAISystem
10. spatialIndexSystem … energySystem (unchanged order)

### Project structure (additions)

```
schemas/                         generated JSON Schemas (committed)
  telemetry.v1.json  bridge.v1.json  world.v1.json  profile.v1.json  artifact.v1.json
src/ai/
  contracts.ts                   AI_Mode, RunConfig, decisions, manifests (Req 1.1)
  runConfig.ts                   deriveRunConfig(runMode, flags)
  MleeRuntime.ts                 per-session object: models, profile, world; builds ctx.ai each run
  hooks.ts                       SimAiHooks attached to SimContext (null object when disabled)
  registry/                      ModelRegistry, ArtifactSource, sha256, cost estimator
    evaluators/                  gmm.ts kmeans.ts trees.ts mlp.ts linearTS.ts calibration.ts
  telemetry/                     schema.ts (descriptor), TelemetryRecorder.ts, upgradeFlow.ts, jsonl.ts
  features/                      windowFeatures.ts (profiler), threatFeatures.ts, tacticObs.ts
  profile/                       PlayerProfile.ts (EMA soft membership)
  evolution/                     Genome.ts, WorldState.ts, pressure.ts, evolve.ts, phenotype.ts
  encounter/                     EncounterDirector.ts, thompson.ts, challenge.ts
  tactics/                       utility.ts, TacticSelector.ts, PolicySelector.ts, steering.ts
  memory/                        WorldStore.ts, ProfileStore.ts, migrations.ts
  lore/                          facts.ts, templates.ts, LoreGenerator.ts, LoreClient.ts, validate.ts
  bots/                          types.ts, kiter.ts, tank.ts, collector.ts, diver.ts, random.ts, upgradePolicies.ts
src/data/
  damageFamilies.ts  traits.ts  intents.ts  tactics.ts  mlee.ts (budgets, rates, thresholds)
src/sim/systems/
  AiObserveSystem.ts  EncounterSystem.ts  TacticSystem.ts
headless/
  runner.ts                      CLI: batch nights → JSONL + summaries
  server.ts                      stdio protocol for Python (multi-sim worker)
  bench.ts                       throughput benchmark (Req 5.5, 23.1)
  build.mjs                      esbuild bundle → headless/dist/*.mjs
public/models/                   shipped artifacts (small JSON) + index.json
ml/                              Python lab (see "Python ML lab")
docs/mlee/                       ARCHITECTURE.md, TRAINING.md, PORTFOLIO.md, STORAGE.md
tests/mlee/                      TS unit + property tests for MLEE
tests/fixtures/mlee/             golden snapshots, golden model vectors, sample JSONL
```

A test scans `src/ai/**` and `src/sim/**` imports and fails on any import of `phaser`, scene files, `window` or `document` (Req 2.6, 23.4).

## Components and Interfaces

### P0: Contracts and run configuration (Req 1)

```ts
// src/ai/contracts.ts
export type AiMode = 'disabled' | 'observe' | 'adaptive';

export interface RunConfig {
  mode: AiMode;
  competitive: boolean;               // daily-ranked, daily-practice, challenge, duel
  telemetry: boolean;                 // record this run
  playerAdaptation: boolean;          // profile updates + profile-aware decisions
  evolutionApply: boolean;            // spawn with species genomes
  evolutionUpdate: boolean;           // run the evolution step at run end
  encounterDirector: boolean;
  learnedTactics: boolean;            // utility or policy tactics for elites/witches/boss
  threatModel: 'off' | 'shadow' | 'live';
  modelSet: string | null;            // artifact index id, e.g. "mlee-2026.11"
}

export type Tactic = 'pursue' | 'strafe' | 'flank' | 'retreat' | 'spread' | 'feint' | 'coordinate';
export type IntentId = string;        // defined in src/data/intents.ts

export interface TacticDecision { tactic: Tactic; score: number; holdUntil: number; reason: number }
export interface IntentDecision { intent: IntentId; until: number; weights: Float32Array }
export interface GenomeApplication { typeIndex: number; variant: number; mods: PhenotypeMods }
```

```ts
// src/ai/runConfig.ts
export function deriveRunConfig(runMode: Session['runMode'], flags: { ai?: AiMode }): RunConfig;
```

- Competitive modes get `mode: 'disabled'` for everything that affects gameplay and `evolutionApply/Update: false` (Req 1.3, 12.7, 14.7). Telemetry may still be on, since it has no gameplay effect.
- Normal runs default to `adaptive`. The `?ai=disabled|observe|adaptive` dev flag overrides it (Req 1.7). `?aiDebug=1` shows the AI overlay.
- `Session` gains `mlee: MleeRuntime` and calls `mlee.prepareRun(deriveRunConfig(...))` before every `sim.restart()` in Title, Results ("Another Night") and Duel flows (Req 1.2). `Sim` gains `setRunConfig()` alongside `setBonuses()`.

**Run-scoped vs persistent state (Req 1.5).** Run-scoped AI state lives in a new `state.ai: RunAiState` and in new `EnemyStore` typed arrays; `resetRunState` resets both. The Player_Profile and World_State live in `MleeRuntime`, outside `RunState`, so `restart()` can't reach them.

```ts
interface RunAiState {
  config: RunConfig;
  spawnWeights: Float32Array;          // per enemy type, 1 = neutral
  intent: { id: number; until: number; history: Uint8Array; historyLen: number };
  threat: { score: number; shadow: number; lastEval: number };
  profileLive: Float32Array;           // current-run style scores (debug + decisions)
  pressure: PressureAccumulator;       // Req 12.1
  window: WindowAccumulator;           // profiler features
  genomeTable: Float32Array | null;    // frozen per run: phenotype mods per (type, variant)
  variantWeights: Float32Array | null;
}
```

**Parity mechanism (Req 1.4, 1.6).** `tests/fixtures/mlee/golden/` holds snapshots of seeded, scripted runs recorded from the pre-MLEE code at the start of P0. A test replays the same seeds and input scripts with `mode: 'disabled'` and compares `sim.snapshot()` exactly. P1 changes content on purpose, so P1 re-records the goldens once in a separate commit with the reason in the commit message, and parity is then defined against the P1 baseline. A second test checks that `observe` gives the same snapshot as `disabled` (Property 3).

### P0: Model registry and evaluators (Req 2)

```ts
// src/ai/registry/ModelRegistry.ts
export interface ArtifactSource {             // browser: fetch/CDN; Node: fs
  readIndex(): Promise<ArtifactIndex>;
  readFile(path: string): Promise<string>;
}

export type ModelKind = 'gmm' | 'kmeans' | 'trees' | 'mlp' | 'linear-ts' | 'calibration';

export interface ArtifactManifest {
  modelId: string;                // 'profiler', 'threat', 'director', 'elite-policy', …
  version: string;                // semver
  kind: ModelKind;
  featureSchema: { name: string; version: number; fields: string[] };  // exact input order
  outputs: string[];
  modelApi: string;        // MODEL_API_VERSION it was exported for (same major, not newer)
  sha256: string;                 // of the canonical payload file
  costOps: number;                // static estimate, checked against budget
  trainedOn: { dataset: string; commit: string };
  metrics: Record<string, number>;
}

export class ModelRegistry {
  constructor(source: ArtifactSource, budgets: CostBudgets, modelApi = MODEL_API_VERSION);
  load(modelSet: string): Promise<LoadReport>;          // async, before a run (Req 2.1)
  get<T extends Evaluator>(modelId: string): T | null;  // null → caller uses fallback (Req 2.3)
  readonly report: LoadReport;                          // per model: ok | missing | bad-checksum | …
}
```

- **Validation order:** manifest schema → `modelApi` compatible with `MODEL_API_VERSION` → feature schema name, version and field list against the TS feature descriptor → SHA-256 of the payload → `costOps ≤ budget` → evaluator constructs without throwing. Any failure logs one line through `PlatformService.log` and leaves that model unset (Req 2.2–2.3).
- **SHA-256** is a small pure-TS implementation (no Web Crypto, which is async and browser-only), tested against Python `hashlib` vectors.
- **Evaluators** are pure functions over `Float32Array` inputs with preallocated scratch buffers. They never allocate per call and never await (Req 2.4).
- **Time budget (Req 2.4, 19.7).** `costOps` is computed by the exporter (tree node visits, MLP multiply-adds, GMM terms) and re-estimated by the registry from the payload. A model whose cost exceeds `MLEE.budgets[kind]` is rejected at load. In the browser only, a watchdog measures the average evaluation time per run; if it exceeds the budget the model is marked slow and skipped from the *next* run, never mid-run, so a run stays deterministic.
- **Fallbacks** are always compiled in: rule-based threat score, neutral spawn weights, utility tactics, and "no profile adaptation" (Req 2.5).

### P1: Damage families and resistances (Req 3)

```ts
// src/data/damageFamilies.ts
export const DAMAGE_FAMILIES = ['physical', 'venom', 'flame', 'frost', 'shock'] as const;
export type DamageFamily = (typeof DAMAGE_FAMILIES)[number];
export const MAX_RESIST = 0.6;      // Req 3.5: hard cap below 1
```

**Family assignment.** Every ability gets a unique index in one ability table (body parts first, then mutations), replacing the shared source 255.

| Ability | Family | Change |
|---|---|---|
| Blob Spit | venom | existing |
| Extra Eye | shock | existing |
| Fangs, Tentacle, Bat Wings, Ribcage | physical | existing |
| Swamp Gut | venom | existing |
| Beholder Gaze | shock | existing mutation |
| Werewolf Frenzy, Bone Storm | physical | existing mutations |
| Bog Kraken | venom | existing mutation |
| **Ember Lung** | flame | new part: short cone of fire every cooldown, applies a burn (damage over time, refreshes, does not stack past 1) |
| **Rime Gland** | frost | new part: frost nova around the player, applies chill (movement slow, uses the existing `slowAmt/slowTimer` fields) |
| **Hellmaw** | flame | new mutation: Ember Lung 3 + Fangs 2, the bite cone ignites |
| **Glacier Ribs** | frost | new mutation: Rime Gland 3 + Ribcage 2, orbiting bones leave frost shards |

This makes all five families reachable in a normal run (Req 3.3). Physical stays common on purpose: it gives a broad baseline that evolution can pressure.

**Sim changes.**
- `DamageQueue.push(enemyId, amount, source, family)` with a new `family: Uint8Array`. Abilities read their family from the ability table.
- `EnemyStore` gains `resist: Float32Array(capacity × 5)`, zeroed in `alloc()`, and `variant: Uint8Array`.
- `DamageSystem`: `amount *= 1 - min(resist[id×5+family], MAX_RESIST)`, then the existing `viewBoost` scaling. It emits `enemyHit(id, amount, family, source)` and adds the amount to `state.ai.pressure` (Req 3.4, 12.1).
- `damagePlayer(state, amount, sourceType = -1)`: `ContactSystem` passes the touching enemy's type, enemy projectiles pass the witch type. This feeds pressure "damage dealt to the player".
- With no resistances, the arithmetic is `amount × 1 × viewBoost`, the same as today (Req 3.8).

**Visuals (Req 3.6).** Hit flashes and damage numbers take the family colour (venom green, flame orange, frost cyan, shock yellow, physical white). Resisted families show a small rune ring on the enemy sprite in that family's colour, drawn by `EntityRenderer` from the `resist` array.

**Validation (Req 3.7).** `validateConfig` checks that every part and mutation has a known family, that every enemy resistance references a known family, and that base enemy resistances are ≤ `MAX_RESIST`.

### P2: Telemetry (Req 4)

**Schema descriptor.** `src/ai/telemetry/schema.ts` defines every record type once as a typed descriptor. `npm run schema:gen` writes `schemas/telemetry.v1.json`; a test regenerates it in memory and fails if the committed file differs. Python validates with `jsonschema` against the same file.

**Record types** (each has `v`, `type`, `run_id`, `t` in sim seconds):

| Type | When | Main fields |
|---|---|---|
| `run_start` | restart | seed, run_mode, ai_mode, model_set, game_version, bot (name, skill) or `human`, loadout, world generation |
| `sample` | 2 Hz sim time | x, y, vx, vy, hp_ratio, density_r200/r400, nearest_dist, dash_active, level, frenzy, blood_moon |
| `window` | every 30 s | the profiler feature vector (see P5), with its feature schema version |
| `threat` | 1 Hz | threat feature vector, rule score, model score (shadow or live) |
| `hit_bucket` | 1 s | counts and damage per (family, source, species); per-hit `hit` records only with `fullHits` |
| `kill` | each kill | species, variant, tier, elite, lifetime, killing family and source |
| `player_hurt` | each damage | amount, hp_after, source species |
| `offer` | menu opened, reroll, ban | offered options, rarities, reason (level-up, token), rerolls and bans left |
| `choice` | menu resolved | chosen index, option, time spent in menu (UI only; bots record 0) |
| `mutation`, `merge`, `swarm`, `boss`, `frenzy`, `blood_moon`, `intent`, `tactic_switch` | on the event | ids and positions |
| `run_summary` | run end | outcome, survival, kills, score, build, damage by family, kills by species, exposure counters, pressure, eventbus_overflow, dropped_damage |

**TelemetryRecorder.** It is fed in two ways only: `onEvent(type, a, b, c, d)` from the single EventBus drain, and `sample(state)` called by the host after each `advance()`. It decides what to emit by comparing sim time with its next sample time, so frame rate doesn't change the data. Records go into a fixed-capacity ring of preallocated objects and are serialized to JSONL lines in batches (Req 4.7). It never writes to `RunState` and never touches an RNG (Req 4.6).

**One EventBus drain.** `GameScene` currently drains events into `onSimEvent`. That handler becomes a fan-out to juice/HUD and to the recorder, so each event is seen exactly once by both.

**Upgrade flow (Req 4.1).** `src/ai/telemetry/upgradeFlow.ts` wraps `drawOffers`, `rerollOffers`, `banOffer`, `applyOffer` and `resolveLevelUp/resolveToken`, emitting `offer` and `choice` records. `UpgradeScene` and the bots both use it, so human and bot menus are logged the same way.

**Output.** In the browser, `?aiDebug=1` adds an "Export telemetry" button on Results that downloads `<run_id>.jsonl` (Req 4.8). The headless runner writes one JSONL file per run plus a summaries file per batch.

**Privacy (Req 4.9).** Records contain no names, account ids or IP data; `run_id` is random. Human telemetry is only kept when the player has turned on "Share play data for research" in settings, which is off by default and stored in the profile record.

### P3: Headless runner (Req 5)

`headless/build.mjs` bundles `headless/runner.ts`, `server.ts` and `bench.ts` with esbuild (already a Vite dependency) into `headless/dist/*.mjs`. They import `src/sim`, `src/data` and `src/ai` and nothing from `src/scenes`.

**Batch CLI.**

```
node headless/dist/runner.mjs --seeds 0-499 --bot kiter,tank --skill 0.3,0.7 \
  --ai observe --world fresh|path.json --generations 1 --workers 7 --out ml/data/raw/ds-0007
```

- `--workers` forks Node child processes, each handling a share of the seeds (Req 5.4).
- `--generations N` plays N consecutive nights per (bot, seed), running the evolution step between nights and carrying the World_State forward (used by Req 13.4).
- Each run writes `run_<id>.jsonl`; the batch writes `summaries.jsonl` and `batch_manifest.json` (git commit, game version, config hash, arguments).

**Throughput target (Req 5.5).** Measured by `npm run bench:headless`, which replays fixed seeds with the god-bot:

- ≥ 30× real time averaged over a full night per process (measured today: 40–57×).
- ≥ 15× real time in the 300+ enemy band (measured: 17–21×).
- MLEE in `adaptive` mode may cost at most 10% of that (see "Performance budgets").

At 7 worker processes this is roughly 2,000–2,800 simulated nights per hour.

**Browser parity (Req 5.6).** Two checks:
1. Automated: the same seeded, scripted run executed through the esbuild bundle and through the Vitest (Vite-transformed) source must give identical Run_Summaries.
2. Dev check: a `?replay=<file>` dev flag replays a recorded input script in the real browser build; a CDP script compares its Run_Summary with the headless one. It runs at the end of P3 and before each deploy that touches the Sim.

### P3: Bots (Req 6)

```ts
// src/ai/bots/types.ts
export interface Bot {
  readonly name: BotName;                         // 'kiter' | 'tank' | 'collector' | 'diver' | 'random' | …
  reset(seed: number, skill: number): void;       // own RNG, separate from the Sim's streams
  move(view: BotView): { x: number; y: number };  // same input as InputManager produces (Req 6.2)
  chooseUpgrade(menu: MenuView): MenuAction;      // pick i, reroll, ban i
}
```

| Bot | Movement | Upgrade policy |
|---|---|---|
| kiter | Keeps a target distance from the nearest cluster, circles, uses open space | Prefers projectiles and range |
| tank | Holds ground, moves only when hp is low or density is extreme | Prefers orbitals, aura, healing |
| collector | Paths to orb clusters, accepts risk for energy | Prefers pickup and level-ups of owned parts |
| diver | Moves toward the densest group | Prefers melee and area damage |
| random | Random direction held for random intervals | Random valid choice |
| elemental-<family> (5) | Kiter movement | Always takes parts of one damage family when offered |

Elemental bots exist to create clear evolution pressure in tests and research.

**Skill (Req 6.3).** `skill ∈ [0, 1]` sets reaction delay (bot sees the world 0–400 ms late through a short history buffer), steering noise, and a chance to pick a random upgrade. The bot's own RNG is seeded from the run seed and bot name, so bot runs are reproducible without touching the Sim's streams.

**Labels (Req 6.4).** `run_start.bot` records the name and skill; every `window` record carries the run id, so Python can join labels.

**Bot-human gap (Req 6.5).** Computed in Python on `window` features: per-feature Wasserstein distance and KS statistic, plus a classifier two-sample test (a gradient-boosted classifier trained to tell bots from humans; ROC-AUC near 0.5 means bots look human). The report lists the features where bots differ most, which guides bot tuning.

### P3: Sim bridge and Gymnasium environments (Req 7)

**Protocol (`schemas/bridge.v1.json`).** `headless/dist/server.mjs` reads one JSON request per line on stdin and writes one response per line on stdout. A worker hosts several Sims.

| Request | Fields | Response |
|---|---|---|
| `hello` | protocol version | game version, feature schemas, action spaces |
| `create` | env ids, env type (`player` \| `elite` \| `pack` \| `bot-night`), options | ok |
| `reset` | env ids, seeds, scenario (start time, loadout, world state, bot for the player side) | observations, masks, info |
| `step` | env ids, actions, `ticks` (frame skip) | observations, rewards, terminated, truncated, masks, info |
| `evolve` | world state, pressure, seed | next world state, change log |
| `close` | env ids | ok |

Observations are flat number arrays in the order given by the feature descriptor, so Python builds `Box` spaces directly from `hello` (Req 7.4).

**Python side.**

```python
class SimWorker:            # owns one Node process; restarts it on crash or timeout (Req 7.7)
    def request(self, msg: dict, timeout_s: float) -> dict: ...

class NodeVecEnv(VecEnv):   # SB3 VecEnv over W workers × K sims each (Req 7.5)
    def step_async(self, actions): ...   # one batched 'step' per worker
    def step_wait(self): ...
```

- If a worker dies or misses its timeout, `SimWorker` starts a new process, recreates its environments, and returns `truncated=True` with `info["bridge_restart"]=True` for the affected episodes (Req 7.7).
- Single-env Gymnasium classes (`MonsterloomPlayerEnv`, `MonsterloomEliteEnv`) wrap one Sim on a dedicated worker. They are what `gymnasium.utils.env_checker.check_env` runs against (Req 7.6). `NodeVecEnv` is used for training.
- **Scenario resets** reuse the dev-loadout mechanism: start at time `t`, with a sampled build, so episodes can begin mid-night without simulating from 0.

**Player environment (Req 7.2, 20).**
- Observation: player state (hp ratio, velocity, level, frenzy, owned parts as levels), 16 nearest enemies relative to the player (dx, dy, vx, vy, hp ratio, type embedding index, elite flag), 8 nearest orbs (dx, dy), density in 8 sectors, time of night.
- Action: one `Discrete(17)`. During play, 0–15 are compass directions at full speed and 16 is "stand still". During an upgrade menu, 0–2 pick an offer, 3 rerolls, 4–6 ban offer 0–2, and the rest are masked. Masks come from the Sim each step, so MaskablePPO from `sb3-contrib` handles both phases with one policy.
- Dash is automatic in the current game (Bat Wings dash while moving), so it is not a separate action. If a manual dash is added later, it becomes a second action branch.
- Frame skip: one decision every 6 ticks (10 Hz).
- Reward: +0.01 per second alive, +0.002 per kill, −0.5 × hp fraction lost, +5 on victory, −1 on death.

**Elite tactic environment (Req 7.3, 19).** One designated elite (or the boss) is controlled by the agent; the player is driven by a sampled bot with a sampled skill. Observation: elite state, player state and recent velocity history, profile scores of the bot's run, nearest allies, current tactic and its age. Action: `Discrete(7)` tactics, masked by the tactic validity rules. Decision every 30 ticks (0.5 s). Reward in "P9: Reinforcement learning".

**Budget check.** At about 40× real time, one worker produces ~2,400 ticks per second, which is ~400 player-env decisions per second. Seven workers give ~2,800 decisions per second before IPC overhead, so 1M steps takes roughly 6–10 minutes. Training runs of 5–20M steps are practical overnight on this machine. The P3 benchmark measures the real figure including IPC.

### P4: Python ML lab (Req 8)

```
ml/
  pyproject.toml  uv.lock  .python-version (3.12)  README.md
  src/mlee/
    schema/        load and validate against schemas/*.json
    bridge/        SimWorker, NodeVecEnv, Gymnasium envs
    data/          ingest (JSONL → Parquet), validate + quarantine, manifests, group splits
    features/      joins, labels (threat look-ahead), feature reports
    models/        profiler.py, threat.py, bandit.py, gap.py
    evolution/     map_elites.py, cmaes_search.py, ga_search.py, generations.py, descriptors.py
    rl/            ppo_player.py, ppo_elite.py, mappo.py, rewards.py, policies.py
    export/        artifacts.py (manifest, canonical JSON, sha256, costOps), golden vectors
    eval/          compare.py (baseline vs rules vs trained), plots, report templates
    lore/          dataset.py, retrieval.py, train_lora.py, service.py, eval_lore.py
  configs/         one YAML per experiment
  tests/           pytest + hypothesis
  data/            (git-ignored) raw/, processed/, quarantine/
  artifacts/       (git-ignored) training outputs before promotion
  reports/         markdown + plots per phase (committed; small)
  mlruns/          (git-ignored) MLflow file store
```

**Dependencies** (pinned in `uv.lock`; extras keep the base install light): numpy, pandas, pyarrow, scikit-learn, xgboost, jsonschema, pyyaml, mlflow, matplotlib, pytest, hypothesis; extra `rl`: torch, gymnasium, stable-baselines3, sb3-contrib, tensorboard; extra `evo`: ribs (pyribs), cma; extra `lore`: transformers, peft, datasets, sentence-transformers, fastapi, uvicorn. PyTorch is installed from the CUDA wheel index that supports the GTX 1050 (compute capability 6.1); the README records the exact command after it is verified in P4.

**Data pipeline (Req 8.2–8.3, 8.6).**
1. `mlee ingest <raw dir>` validates every line against the JSON Schema. Bad lines go to `data/quarantine/` with a report (line, record type, error). A run with a bad `run_start` or `run_summary` is quarantined whole.
2. Valid records become Parquet tables per record type, partitioned by dataset id.
3. `manifest.json` per dataset: source (bots or humans), bot mix and skills, seed ranges, game version, schema version, row counts per table, content hashes of the Parquet files, creation commit.
4. Splits are by `run_id` for bot data and by player profile id for human data, using `GroupKFold` / `GroupShuffleSplit`. A test asserts that train and test groups are disjoint (Property 24).

**Reproducibility (Req 8.4–8.5).** Every training script takes a YAML config, sets `random`, `numpy` and `torch` seeds, logs parameters, dataset manifest hash, git commit, metrics and artifacts to MLflow. A CI-style test re-runs the small profiler and threat configs on a fixture dataset and checks metrics match within 1e-6 (tree and clustering models) or a stated tolerance for GPU training.

**Export (Req 8.7–8.8).** `mlee export <mlflow run>` writes the payload as canonical JSON (sorted keys, fixed float formatting), the manifest with `sha256` and `costOps`, a model card (`MODEL_CARD.md`: purpose, data, metrics, subgroup metrics, limits, intended use) and golden input/output vectors for parity tests. `mlee promote` copies an approved artifact into `public/models/` and updates `public/models/index.json`.

### P5: Player profiler (Req 9)

**Window features (TS, `src/ai/features/windowFeatures.ts`).** Computed over each 30 s Play_Window from sim state at 2 Hz plus events, normalised to roughly [0, 1]:

| Feature | Definition |
|---|---|
| mobility | mean speed / max speed |
| stationary_ratio | share of samples with speed < 10% of max |
| turn_rate | mean absolute heading change per second, normalised |
| mean_enemy_dist | mean distance to nearest enemy / 400 px |
| density_exposure | mean enemies within 200 px / 20 |
| orb_greed | share of orbs collected while density_exposure > 0.5 |
| damage_share_<family> × 5 | share of damage dealt by family |
| dash_rate | dashes per second / max rate (0 without Bat Wings) |
| hp_risk | mean of (1 − hp_ratio) while density is high |
| kill_rate | kills per second / stage-normalised expectation |

The same function runs live in the game and in the headless runner, and the result is written to the `window` record. Python never recomputes these.

**Training (Python).** Standardise, then fit K-Means and a Gaussian Mixture Model (full or diagonal covariance, chosen by BIC) for K = 2–10. Choose K with silhouette, BIC and stability across bootstrap resamples, and check that each cluster can be described in words from its centroid. Agreement with bot labels is reported as adjusted Rand index, normalised mutual information and a confusion table (Req 9.3). Humans may form styles that bots don't, so labels are used for evaluation only, not to pick K.

**Shipped model.** The GMM (soft membership). The artifact holds means, Cholesky factors or diagonal variances, log weights and the scaler. The TS evaluator computes log-likelihoods and a softmax; golden vectors check TS against scikit-learn's `predict_proba` within 1e-5 (Req 9.4).

**Profile smoothing (Req 9.5).** `PlayerProfile` keeps an exponential moving average of membership vectors: `p ← (1 − α)p + α·m`, α = 0.15 per window, with a minimum of 4 windows before the profile is used for decisions. One window can move each score by at most α (Property 14).

### P5: Threat predictor (Req 10)

- **Target:** `critical_next_10s = 1` if within the next 10 s the player's hp ratio drops below 0.25 or the player dies. Labels are computed in Python by looking ahead within the same run.
- **Features (TS, 1 Hz):** hp ratio and its 5 s slope, density in rings (100/200/400 px), nearest-enemy distance and closing speed, enemies by kind nearby (ranged, charger, elite, boss), active telegraphs nearby, incoming enemy projectiles, regen and pickup state, dash readiness, Blood Moon and swarm flags, time of night, current DPS against the alive horde's hp. Only data at or before time t (Property 24).
- **Model:** XGBoost binary classifier, tuned with grouped cross-validation, then calibrated with isotonic regression on a held-out group split. Export: trees in a compact array format plus a piecewise-linear calibration table.
- **Baseline:** the rule score that ships as the fallback (weighted hp ratio, density and closing speed, hand-tuned).
- **Metrics (Req 10.2–10.3):** PR-AUC, ROC-AUC, Brier score, reliability curve, reported overall and per bot, per skill band and per play style. The report also checks calibration at the director's decision thresholds.
- **Rollout (Req 10.5):** `threatModel: 'shadow'` first. The shadow score is logged next to the rule score; the shadow report compares them on bot and human runs. Switching to `'live'` is a config change made after that report is reviewed.
- **Use (Req 10.6):** only the Encounter_Director reads the Threat_Score.

### P6: Species genomes, trait catalogue and evolution (Req 11–13)

**Trait catalogue (`src/data/traits.ts`).**

| Trait | Range | Max change per generation | Effect at spawn |
|---|---|---|---|
| resist_<family> × 5 | 0 – 0.6 | 0.10 | `resist[id, family]` |
| hp_mult | 0.8 – 1.4 | 0.10 | `hp, maxHp ×` |
| speed_mult | 0.85 – 1.25 | 0.05 | `speed ×` |
| size_mult | 0.9 – 1.25 | 0.05 | `radius ×`, sprite scale |
| aggression | 0 – 1 | 0.15 | steering weight toward the player vs. grouping (chasers); tactic utility bias (elites) |
| cohesion | 0 – 1 | 0.15 | separation strength vs. clumping |

Budgets: each genome has a total trait budget (sum of normalised deviations from neutral ≤ 1.2), and at most 2 of the 5 families may have resistance > 0.05. That guarantees a counterplay for every resistance (Req 11.5–11.6). Bosses and swarm members don't use genomes.

**World_State.**

```ts
interface WorldState {
  v: 1;
  generation: number;
  seed: number;                     // evolves deterministically from (seed, generation)
  species: Record<string, {         // keyed by enemy type id
    variants: Genome[];             // K = 4 per species
    weights: number[];              // spawn share per variant, sums to 1
    lineage: LineageEntry[];        // bounded history (Req 16.3)
  }>;
  history: GenerationSummary[];     // last 20 in full, older folded into totals
}
```

**Applying genomes (Req 11.3).** At run start, `phenotype.ts` turns the World_State into a frozen `genomeTable` (modifiers per type and variant) and `variantWeights` in `RunAiState`. `spawnEnemy` picks a variant with `rng.ai` and multiplies the spawned values. The base `EnemyType` objects in config are never written (Property 17). Swarm, merge and boss spawns follow the same path, except bosses.

**Pressure (Req 12.1).** `PressureAccumulator` is typed arrays indexed by (type, variant): spawns, deaths, summed lifetime, damage taken per family, damage dealt to the player. `DamageSystem` and `damagePlayer` update it; kills record lifetime.

**Evolution step (Req 12.2–12.4).** `evolve(world, pressure, rngSeed): { next: WorldState; log: ChangeLog }`, a pure function run after the run ends and never inside a Sim step:

1. **Fitness per variant:** `f = w1·norm(mean lifetime) + w2·norm(damage to player per spawn) − w3·norm(deaths per spawn)`. Variants with fewer than `minSpawns` (20) keep their fitness from the previous generation.
2. **Selection:** keep the top 2 variants by fitness, with a diversity bonus: fitness is reduced for variants whose genome is within distance `d_min` of a better one (niche crowding).
3. **Reproduction:** fill back to K = 4 with crossover of the survivors (uniform per trait) and mutation.
4. **Directed mutation:** the share of damage a species took from each family is compared with an even split. Only families above the pressure threshold (share ≥ 0.35 and ≥ 500 damage) can gain resistance; others drift toward 0. Each trait moves by at most its per-generation limit.
5. **Repair:** clamp to bounds, enforce the total budget and the 2-family rule by scaling the weakest deviations down.
6. **Spawn weights:** a softmax of fitness with a floor of 0.1 per variant, so new variants get tested.
7. **Log:** which traits changed, by how much and why, for the journal and lore.

All randomness comes from a seeded RNG built from `(world.seed, world.generation)`, so the same inputs give the same next generation (Property 16).

**Visibility (Req 11.4).** Each species keeps its sprite and behaviour. The dominant resistance tints the sprite slightly and shows the family rune; hp and size traits show as scale; the Species_Journal shows the numbers.

**Reset and competitive modes (Req 12.6–12.7).** "Reset world" in the Journal replaces the World_State with generation 0 after a confirm. Competitive runs build no genome table and skip the evolution step.

**Offline research (Req 13).** All of it calls the TS evolution code and the headless runner.
- **What is searched:** evolution hyper-parameters and catalogue limits (mutation sizes, pressure thresholds, budget, `d_min`, fitness weights, max resistance), not single genomes.
- **MAP-Elites (pyribs):** behaviour descriptors are (resistance spread, mean speed/hp trade-off) of the species after 10 simulated generations; quality is the objective below.
- **Baselines on the same evaluation budget:** CMA-ES (`cma`) and a simple GA. The report compares best quality, archive coverage and QD-score.
- **Objective:** reward win rates in a target band (35–65% across the bot mix), reward species diversity (mean pairwise genome distance), penalise any species whose resistances cover more than 2 families, any generation where no bot build can win, and any single trait value held by more than 80% of variants.
- **Multi-generation simulation (Req 13.4):** 30 consecutive nights per (bot, seed) with `--generations 30`, plotting diversity, win rate and trait dominance per generation.
- **Adoption (Req 13.5):** the search outputs a proposed `traits.ts` / `mlee.ts` diff and a report. Changes go in as reviewed commits.

Evaluation cost: a full night takes ~10–13 s per process, so 7 workers give ~0.6 nights per second. Searches use shortened 240 s nights and the elemental bots to stay within a few hours.

### P7: Encounter director (Req 14)

**Intents (`src/data/intents.ts`).**

| Intent | Spawn weight multipliers (only for eligible types) | Duration |
|---|---|---|
| steady | all 1 | 30 s |
| swarm_pressure | fast chasers ×1.8, slow ×0.7 | 20 s |
| ranged_harass | witches ×2.0, others ×0.9 | 20 s |
| charger_wave | bats ×2.0 | 15 s |
| heavy_line | skull knights and slimes ×1.8, fast ×0.6 | 25 s |
| breather | shamblers ×1.6, fast and ranged ×0.5 | 15 s |

Multipliers are clamped to [0.4, 2.5]. They only change the weights passed to the existing `rng.weighted` call in `SpawnDirector`; credits, carry caps, active caps, stage pools, elite rolls and swarm events are untouched (Req 14.3). With every weight at 1 the pick is identical to today.

**Decision.** `encounterSystem` runs at each intent's end (and at most every 15 s). Context vector x (8 dims): threat score, hp ratio, top two profile scores, time of night, kill rate vs expected, Blood Moon flag, bias 1.

**Contextual Thompson Sampling.** One Bayesian linear regression per intent: posterior mean μ_a and covariance Σ_a. At each decision: sample θ_a ~ N(μ_a, Σ_a) with `rng.ai` (Cholesky, 8×8), score x·θ_a, remove intents that hit the no-repeat limit (no intent more than 2 times in a row), apply an exploration floor (with probability 0.05 pick uniformly from the allowed set), and take the best (Req 14.4).

**Reward (Req 14.5).** Measured over the intent's duration:
`challenge = clip(0.5·mean(threat) + 0.3·hp_lost_fraction + 0.2·near_miss_rate, 0, 1)`
`reward = 1 − |challenge − 0.5| / 0.5`, and `reward = 0` if the player died during the intent. The reward never grows with death or with run length.

**Learning (Req 14.6).** The priors (μ_a, Σ_a) are fitted offline in Python on bot runs where intents were chosen at random, then exported as a `linear-ts` artifact. During a normal run, posteriors are updated online from a fresh copy of the prior; nothing carries over to the next run except through re-training. Competitive runs keep all weights at 1.

### P7: Tactics for elites, witches and the boss (Req 15)

**Storage (Req 15.1).** New `EnemyStore` arrays: `tactic: Uint8Array`, `tacticSince: Float32Array`, `tacticScore: Float32Array`, `tacticTargetX/Y: Float32Array`. The existing `aiState`, `aiTimer` and `aiDir*` fields stay owned by the behaviours.

**Who gets tactics (Req 15.2).** Enemies with `ELITE`, witches and the boss. Everyone else keeps their current behaviour code path.

**Execution.** `tacticSystem` chooses; `enemyAISystem` applies the tactic as a steering target before calling the existing behaviour:

| Tactic | Steering |
|---|---|
| pursue | current behaviour unchanged |
| strafe | orbit the player at the current distance, direction kept for the tactic |
| flank | aim at a point ahead of the player's velocity, offset 90° |
| retreat | keep a distance band (witch default) |
| spread | move away from same-tactic allies within 150 px |
| feint | approach to 1.3× contact range, then back off for 0.6 s |
| coordinate | take an angle slot around the player shared with other coordinating elites |

**Utility selector (Req 15.3).** Each tactic's score is a product of response curves over considerations: distance to the player, own hp ratio, player speed and turn rate (last 3 s), the profile's top style (for example, kiters raise flank and coordinate, tanks raise spread and retreat), nearby ally count, and the species `aggression` trait. Curves and weights live in `src/data/tactics.ts`.

**Hysteresis (Req 15.4).** Re-evaluate every 0.5 s; switch only if the best score exceeds the current one by 0.15 and the current tactic has been held for at least 1.5 s.

**Boss (Req 15.5).** The boss state machine stays. When it reaches an attack decision, the selector chooses among the attacks the state machine already allows (slam when within 420 px, summon within 900 px, reposition). Telegraph durations and cooldowns are read from config and can't be changed by a tactic (Property 22).

**Readability (Req 15.6).** Each tactic has a visual: flank shows a short dashed arc, coordinate a faint line to the shared ring, retreat a backward lean, feint a quick flash before turning. `EntityRenderer` reads the `tactic` array.

### P8: Persistent memory (Req 16)

- Keys: `mms_world_v1` (World_State) and `mms_profile_v1` (Player_Profile, research opt-in flag, bot-human comparison is never stored here). Separate from `mms_meta_v1` (Req 16.1).
- Load and save follow the MetaProgression rules already in the code: invalid data → defaults in memory, saves blocked for the session so the stored blob is untouched; transport errors → keep state in memory and retry at the next run end (Req 16.2, 16.4).
- `migrations.ts` upgrades older versions step by step; unknown future versions are treated as invalid (kept untouched).
- Size: World_State history keeps the last 20 generations in full and folds older ones into totals; lineage keeps 10 entries per species. Target size under 32 KB (Req 16.3).
- `docs/mlee/STORAGE.md` documents both formats with their JSON Schemas, for the shared-world service (Req 16.5).

### P8: Species journal and templated lore (Req 17)

- **Journal screen** from the Title menu: one card per species with current variants, generation, resistances as family runes with percentages, the top pressure that shaped it, and the last three change-log lines. Includes "Reset world" (Req 17.1, 12.6).
- **Results summary** after a normal run with a generation change: up to three lines (Req 17.2).
- **Facts first.** `facts.ts` turns the change log and World_State into typed facts, for example `{ kind: 'resist_gained', species: 'slime', family: 'venom', from: 0.1, to: 0.2, cause_share: 0.62, generation: 7 }`.
- **Templates.** Several phrasings per fact kind, chosen with a seeded RNG, filled only from fact fields (Req 17.3). Example: "Generation 7: Bog Slimes grew a thicker gel coat. Venom now does 20% less to them, after it caused 62% of their deaths."
- **Fact check (Req 17.4).** `validate.ts` extracts every number and every species, family and trait name from a text and checks each against the facts it was generated from. Tests run it on every template with generated facts (Property 23).

### P8: Language-model lore (Req 18)

- **Dataset:** facts from thousands of simulated World_State histories (headless runner with `--generations`), paired with outputs from (a) the templates and (b) about 200 hand-written, higher-quality examples. The hand-written set is the target style; templates provide coverage.
- **Retrieval:** for a request, the service embeds the species' history entries with `all-MiniLM-L6-v2` and retrieves the top entries plus the current facts. The prompt contains only these facts.
- **Model and training:** Qwen2.5-0.5B-Instruct with LoRA (rank 16) on the GTX 1050, fp32 or fp16 with gradient checkpointing and small batches. A 1.5B model can be trained on a free cloud GPU later if quality needs it.
- **Output:** JSON `{ text, fact_ids }`, constrained by a JSON grammar during decoding.
- **Validation (Req 18.4):** the same TS fact checker logic, ported to Python and cross-tested on shared fixtures, runs on every output. Any mismatch → the game uses the template text.
- **Evaluation (Req 18.2):** factual accuracy (share of outputs passing the checker), variety (distinct-2, self-BLEU) and a small blind human rating, all compared with the template baseline.
- **Serving (Req 18.5–18.7):** `mlee lore serve` (FastAPI on localhost). The game's `LoreClient` calls it only when `VITE_LORE_URL` is set, with a 2 s timeout, from the Results and Journal screens, never from GameScene. The model only returns text.

### P9: Reinforcement learning (Req 19–20)

**Elite PPO (Req 19.1–19.3).**
- MaskablePPO (`sb3-contrib`) on `MonsterloomEliteEnv` through `NodeVecEnv`, with bots and skills sampled per episode.
- Reward per decision, each term logged separately:
  - `+1.0 × avoidable damage dealt` (contact or projectile damage when the player had at least 3 of 8 escape directions open at the time of the hit),
  - `−1.0 × unavoidable damage` (hits when fewer than 3 directions were open; this discourages pinning the player with no way out),
  - `+0.2 × pressure term` (1 − |player threat − 0.5| / 0.5),
  - `+0.05 × entropy of the last 10 tactics` (variety),
  - `−0.1` per tactic switch inside the hold time (should not happen with masks; kept as a guard).
- Unit tests check each reward term on hand-built situations (Req 19.2).
- Evaluation: fixed seeds × all bots × 5 training seeds, comparing PPO, utility selector and "pursue only" on avoidable damage dealt, unavoidable damage, player survival and tactic diversity, with confidence intervals.

**MAPPO packs (Req 19.4).** A research experiment: 3–5 elites share one actor; a centralised critic sees all of them. Implemented in PyTorch in a single CleanRL-style file (`rl/mappo.py`) so the algorithm is visible and documented. Compared with independent PPO on the same budget.

**Export (Req 19.5–19.7).** Actor MLP (e.g. 2 × 64, tanh) exported as an `mlp` artifact. TS evaluates it every 0.5 s per controlled enemy, applies the action mask, and takes the masked argmax. Golden vectors check TS against PyTorch within 1e-5. If the artifact is missing, slow or invalid, `PolicySelector` returns the utility selector's choice.

**RL player agent (Req 20).** MaskablePPO on `MonsterloomPlayerEnv`, later with a small recurrent or frame-stacked observation if needed. Reports survival rate, mean survival time and build diversity (entropy of chosen parts and mutations) vs the scripted bots. It is then used as one more "bot" in balance reports: win rate by build, by mutation and by world generation. It ships only in the lab, never in `public/models/` (Req 20.4).

### P10: Shared world (Req 21, later)

Only planned at the interface level, because it starts after the per-player world is reviewed.

- A small Python service receives Run_Summaries (same schema) with an API key per client build, rate limits and plausibility checks: survival ≤ duration, kills ≤ spawns, damage per second ≤ the best value seen in bot runs × 1.5, consistent pressure totals.
- A scheduled job aggregates pressure across accepted summaries and runs the same TS evolution step through the headless runner (Node in the job container).
- Every generation is stored with a version; a rollback sets the "current" pointer back.
- The game asks for the current shared generation at boot with a short timeout and falls back to the per-player world when the call fails.

## Data Models

### Shared schemas

| File | Contents | Generated from |
|---|---|---|
| `schemas/telemetry.v1.json` | All telemetry record types | `src/ai/telemetry/schema.ts` |
| `schemas/bridge.v1.json` | Bridge requests and responses | `headless/protocol.ts` |
| `schemas/world.v1.json` | World_State | `src/ai/evolution/WorldState.ts` descriptor |
| `schemas/profile.v1.json` | Player_Profile | `src/ai/profile/PlayerProfile.ts` descriptor |
| `schemas/artifact.v1.json` | Artifact manifest and payloads per kind | `src/ai/registry/manifest.ts` descriptor |

Feature vectors (window, threat, tactic observations) are each described by a named, versioned descriptor `{ name, version, fields[] }`. The descriptor is written into `run_start`, into the bridge `hello` response and into every artifact manifest, and the registry refuses a model whose descriptor doesn't match.

### Player_Profile

```ts
interface PlayerProfile {
  v: 1;
  profileId: string;          // random, local; not an account id
  styles: string[];           // names from the profiler artifact
  scores: number[];           // EMA soft membership
  windows: number;            // windows observed
  skill: number;              // EMA of a normalised survival/score measure
  researchOptIn: boolean;
  modelVersion: string | null;
}
```

### Additions to RunState and EnemyStore

| Location | Field | Type | Reset |
|---|---|---|---|
| RunState | `ai` | `RunAiState` | per run |
| EnemyStore | `variant` | `Uint8Array` | per alloc |
| EnemyStore | `resist` | `Float32Array(cap × 5)` | per alloc |
| EnemyStore | `tactic`, `tacticSince`, `tacticScore`, `tacticTargetX/Y` | typed arrays | per alloc |
| DamageQueue | `family` | `Uint8Array` | per push |

## Performance budgets (Req 23)

| Budget | Value | Measured by |
|---|---|---|
| Baseline Sim step at ~375 enemies | about 0.8–1.0 ms in Node (17–21× real time) | `bench:headless` |
| MLEE average cost per step, adaptive, 300+ enemies | ≤ 10% of the baseline step (≈ 0.1 ms) | `bench:headless --ai adaptive` vs `--ai disabled` |
| Threat model evaluation | ≤ 50 µs, once per second | registry cost estimate + bench |
| Profiler evaluation | ≤ 20 µs, once per 30 s | same |
| Tactic policy evaluation | ≤ 15 µs per enemy, every 0.5 s, max 12 controlled enemies | same |
| Director decision | ≤ 100 µs, at most every 15 s | same |
| Telemetry recorder | ≤ 3% of step time; no per-frame allocation | bench + allocation check |
| Shipped models (all) | ≤ 300 KB total in `public/models/` | `check:size` extended |
| Browser build | ≤ 15 MB (existing) | `check:size` |
| Browser frame rate | existing targets (50 fps at 300 enemies on the reference phone) with `adaptive` | manual device check per phase |

ONNX Runtime Web is not part of the plan. If a later model can't be expressed in the JSON evaluator formats, its size and speed cost are measured first (Req 23.5).

## Correctness Properties

Properties are tested with fast-check (TS, `tests/mlee/property/`, ≥ 100 runs each) or Hypothesis (Python, `ml/tests/`). Each test is tagged `// Feature: living-ecosystem-engine, Property N: <title>`. The 24 properties of the original spec keep running unchanged.

### Property 1: AI-off parity
For any seed and scripted input sequence (≤ 60 simulated seconds), a Sim with `mode: 'disabled'` produces a snapshot equal to the golden baseline for that seed and script.
**Validates: Requirements 1.4, 3.8**

### Property 2: Competitive runs are never adapted
For every competitive run mode and any dev flags except an explicit test override, `deriveRunConfig` returns all gameplay-affecting flags false, and a run with that config never calls the evolution step or changes World_State or Player_Profile.
**Validates: Requirements 1.3, 12.7, 14.7**

### Property 3: Observe mode has no gameplay effect
For any seed and script, a run in `observe` mode (telemetry on, shadow models running) gives the same snapshot as `disabled`.
**Validates: Requirements 1.6, 4.6, 10.5**

### Property 4: Restart resets run state only
For any sequence of runs, after `restart()` the run-scoped AI state equals a fresh one, and the Player_Profile and World_State equal their values before the restart.
**Validates: Requirement 1.5**

### Property 5: Invalid artifacts never load
For any valid artifact with any single change (a payload byte, the checksum, a feature field name or order, the schema version, an incompatible `modelApi`, `costOps` above budget), the registry returns null for that model, records the reason, and doesn't throw.
**Validates: Requirements 2.2, 2.3, 2.5**

### Property 6: Evaluator parity
For every exported model kind and the golden vectors produced by the Python exporter (plus random vectors within the feature ranges evaluated by both sides), the TS evaluator output matches Python within 1e-5.
**Validates: Requirements 9.4, 10.4, 19.5**

### Property 7: Resistance bounds
For any amount > 0, any family and any resistance values, the applied damage is in `[amount × (1 − MAX_RESIST) × viewBoost, amount × viewBoost]`.
**Validates: Requirements 3.5, 11.5**

### Property 8: Damage attribution is complete
For any seeded run, every applied damage instance has a valid family and source, and the per-family totals in the pressure accumulator sum to `stats.damageDealt` (within float tolerance).
**Validates: Requirements 3.4, 12.1**

### Property 9: Telemetry round trip
For any generated record of any type, it validates against `schemas/telemetry.v1.json`, and serialising then parsing gives an equal record. The committed schema equals the regenerated one.
**Validates: Requirement 4.5**

### Property 10: Sampling follows sim time
For any run length L and any sequence of frame deltas, the number of `sample` records is `floor(L × rate)` ± 1 and independent of the frame deltas.
**Validates: Requirements 4.2, 4.7**

### Property 11: Bot runs are reproducible
For any seed, bot and skill, two headless runs give identical Run_Summaries, and the esbuild bundle gives the same Run_Summary as the Vitest-run source.
**Validates: Requirements 5.3, 5.6, 6.2**

### Property 12: Frame skip equivalence
For any env, seed and action sequence, stepping k ticks per bridge call gives the same final state as stepping 1 tick per call k times with the same action held.
**Validates: Requirement 7.1**

### Property 13: Action masks are sound
For any env state, every unmasked action is applied without error, and choosing a masked action is rejected by the server and counted, never applied.
**Validates: Requirements 7.4, 19.6**

### Property 14: Profile changes slowly
For any profile and any window membership vector, each style score moves by at most α, scores still sum to 1, and the profile is not used for decisions before 4 windows.
**Validates: Requirement 9.5**

### Property 15: Evolution respects the catalogue
For any World_State and any pressure, `evolve` returns genomes within every trait's bounds, within the per-generation change limit, within the total budget, and with resistance above 0.05 in at most 2 families.
**Validates: Requirements 11.2, 11.5, 11.6, 12.3**

### Property 16: Evolution is deterministic
For any World_State, pressure and seed, `evolve` returns the same next World_State and change log every time.
**Validates: Requirement 12.2**

### Property 17: Base definitions are never written
For any World_State and any run, the config's enemy definitions are deep-equal before and after the run.
**Validates: Requirement 11.3**

### Property 18: Stored state round trip and safe fallback
For any valid World_State or Player_Profile, save then load gives an equal value. For any invalid stored blob, load returns defaults and no save happens that session.
**Validates: Requirements 12.5, 16.1, 16.2**

### Property 19: History stays bounded
For any number of generations, the serialised World_State stays under the size cap and keeps at most 20 full generation entries and 10 lineage entries per species.
**Validates: Requirement 16.3**

### Property 20: Director stays inside spawn rules
For any context, posterior and stage, the director's weights are within [0.4, 2.5] and non-zero only for eligible types, and the original spawn budget property (old Property 8) still holds with the director on.
**Validates: Requirements 14.1, 14.3**

### Property 21: Intent variety rules
For any decision sequence, no intent is chosen more than 2 times in a row, and over many decisions with any posterior each allowed intent is chosen at least at the exploration-floor rate.
**Validates: Requirement 14.4**

### Property 22: Tactic hysteresis and telegraphs
For any run, no enemy switches tactic within 1.5 s of its last switch, only elites, witches and the boss ever have a non-pursue tactic, and every boss attack is preceded by its full configured telegraph.
**Validates: Requirements 15.2, 15.4, 15.5**

### Property 23: Lore states only facts
For any facts and any template (and, in Python, any model output that passes validation), every number and every species, family and trait name in the text appears in the facts used.
**Validates: Requirements 17.3, 17.4, 18.4**

### Property 24: No leakage in training data
For any dataset, threat features at time t depend only on records at or before t, and train and test splits share no run id (bots) or profile id (humans).
**Validates: Requirements 8.6, 10.1**

## Error Handling

| Failure | Behaviour |
|---|---|
| Model artifact missing, bad checksum, wrong schema, too costly | Model not loaded; feature uses its rule-based fallback; one log line; AI overlay shows the reason |
| Model slow in the browser | Disabled from the next run; the current run continues unchanged |
| World or profile blob invalid | Defaults in memory; stored blob untouched; saves blocked for the session; non-blocking toast |
| Save fails | State kept in memory; retried at the next run end |
| Telemetry ring full | Oldest batch dropped; `dropped_records` counted in the Run_Summary |
| EventBus overflow | Counted in the Run_Summary (`eventbus_overflow`) |
| Headless worker crash or stall | Restarted by `SimWorker`; affected episodes reported as truncated; restart counted in MLflow |
| Invalid telemetry line in ingest | Quarantined with a report; the batch continues |
| Lore service down or slow | 2 s timeout; template text used |
| Language-model output fails fact check | Template text used; failure logged by the service for evaluation |
| Evolution step throws (bug) | World_State unchanged; error logged; the next run uses the previous generation |
| Shared world service unavailable (P10) | Per-player world used |

## Testing Strategy

### Tooling

- **TypeScript:** Vitest 5.0.3 + fast-check 4.10.2 (existing pins). New tests under `tests/mlee/unit/` and `tests/mlee/property/`.
- **Python:** pytest + Hypothesis under `ml/tests/`, run with `uv run pytest`.
- **Cross-language fixtures** in `tests/fixtures/mlee/`: sample JSONL, golden model vectors, golden snapshots, lore fact cases. Both test suites read them.
- **Benchmarks:** `npm run bench:headless` (throughput and MLEE cost), `uv run mlee bench bridge` (decisions per second including IPC).

### Unit tests (examples)

- `deriveRunConfig` for every run mode and dev flag.
- Registry: each rejection reason; SHA-256 vectors vs `hashlib`.
- Damage families: each ability's family; burn and chill behaviour for the new parts; validator rejections.
- Telemetry: record content for a short scripted run; offer/choice records from both the UI flow and a bot.
- Bots: each bot's movement in a hand-built situation; skill 0 vs 1 reaction delay.
- Bridge: protocol handshake, crash restart, timeout.
- Evolution: directed mutation picks the family that dealt most damage; thresholds; repair rules; reset.
- Director: reward formula, no-repeat rule, weights reach `rng.weighted`.
- Tactics: utility scores for hand-built cases; boss attack choice limited to eligible attacks.
- RL rewards: each reward term on hand-built situations (Req 19.2).
- Lore: every template with sample facts; fact checker catches a wrong number or name.

### Phase checkpoints (Req 24.3)

Each phase ends with: `npm run test`, `uv run pytest`, `npm run build`, `npm run check:size`, the headless benchmark, and the phase report in `ml/reports/<phase>/`. `PROJECT_CONTEXT_MLEE.md` gets the phase summary, how to run it, test URLs and next steps (Req 24.2).

### Evaluation harness (Req 22)

`uv run mlee eval compare --configs baseline,rules,trained --seeds 0-199 --bots all` runs each configuration through the headless runner on the same seeds and bots, and writes a markdown report with plots: survival rate, death-time distribution, build diversity, encounter diversity, species diversity, tactic distribution and threat calibration, with bootstrap confidence intervals. Human results and the Bot_Human_Gap are added when human data exists. A trained model is enabled only if it improves on the rule-based configuration without lowering diversity or fairness metrics beyond the stated tolerances (Req 22.5).

### Manual checks

- Device frame rate with `adaptive` mode at 300 enemies (reference phone and desktop).
- Readability: can a player tell resistances, variants and tactics apart without the overlay?
- Lore quality: short blind comparison of template vs model text.

## Phase deliverables

| Phase | Player-visible result | ML/portfolio result |
|---|---|---|
| P0 | None (game identical) | Contracts, registry, parity goldens |
| P1 | Five damage families, two new parts, two new mutations | Attributed damage data |
| P2 | Telemetry export in dev builds | Versioned telemetry schema |
| P3 | None | Headless runner, 10 bots, Gymnasium envs, benchmark |
| P4 | None | Reproducible lab, datasets, MLflow |
| P5 | AI overlay shows play style and threat | GMM profiler, calibrated XGBoost threat model, bot-human gap report |
| P6 | Species evolve between nights | In-game GA, MAP-Elites vs CMA-ES vs GA report |
| P7 | Night pacing adapts; elites and boss use tactics | Contextual Thompson Sampling, utility AI |
| P8 | Species journal, evolution summaries, lore | Templated lore, then RAG + LoRA language model |
| P9 | Optional learned elite policy | PPO, MAPPO, RL player agent for balance |
| P10 | Shared world (later) | Online learning service with validation and rollback |

## Risks and open questions

| Risk | Mitigation |
|---|---|
| Python 3.14 lacks wheels for some libraries | Lab pinned to 3.12 via `uv`; verified at the start of P4 |
| GTX 1050 (4 GB, Pascal) limits deep learning | Small policy nets train fine on CPU or GPU; LoRA on a 0.5B model fits; larger models on a free cloud GPU |
| Bridge IPC overhead lowers RL throughput | Batched steps with frame skip; codec swappable; measured in P3 |
| Too little human data | Bots are the main source; human data is used for validation and the gap report only |
| Evolution makes the game unfun or unfair | Catalogue bounds, 2-family rule, offline research gates, journal visibility, world reset |
| Desktop vs landscape density differences affect data | `run_start` records view size and `viewBoost`; datasets can be filtered or stratified |
| Float results differ across JS engines | Parity is checked between Node and Chrome (both V8); other browsers are not used for data or goldens |
