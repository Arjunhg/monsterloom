# MLEE architecture

MLEE (Monsterloom Living Ecosystem Engine) is the machine-learning layer of Monster Mash Survivor (v6). It watches how a player plays, learns from bot and player runs in a Python lab, and feeds small trained models back into the game: a player profiler, a threat predictor, evolving monster species, an encounter director, learned enemy tactics and generated lore.

This document describes the parts that exist. It grows with each phase of the spec in `.kiro/specs/living-ecosystem-engine/`.

**Status: P0 (foundation) and P0b (the Python lab's setup, tracking and export) done.** `TRAINING.md` covers the lab workflow. The contracts, run configuration, hook systems, engine boundary, artifact schemas, model registry and evaluators are in place. Nothing changes gameplay yet: normal runs default to `disabled`, no model set ships, and the parity tests show the Sim reproduces the pre-MLEE game exactly.

## Layers

```mermaid
flowchart LR
  subgraph Engine["Engine (pure TS, deterministic)"]
    SIM["src/sim<br/>simulation"]
    AI["src/ai<br/>MLEE"]
    DATA["src/data<br/>tuning"]
  end
  subgraph Hosts
    GAME["src/game + src/scenes<br/>Phaser, browser"]
    HEAD["headless/<br/>Node"]
  end
  LAB["ml/<br/>Python lab (task 4)"]
  GAME --> Engine
  HEAD --> Engine
  LAB -->|"artifacts (JSON)"| GAME
  LAB -->|"artifacts (JSON)"| HEAD
  LAB -.->|"drives bot runs (P3)"| HEAD
```

| Folder | Role | May import |
|---|---|---|
| `src/sim` | Fixed-step simulation (60 Hz), RNG streams, systems | `src/ai`, `src/data` |
| `src/ai` | MLEE contracts, run config, hooks, schemas, model registry, evaluators | `src/sim`, `src/data` |
| `src/data` | Tuning data, including `mlee.ts` (rates, budgets, default AI mode) | `src/sim`, `src/ai` |
| `src/game`, `src/scenes` | Browser host: Session, scenes, HUD, `BrowserArtifactSource` | anything |
| `headless/` | Node host: `FsArtifactSource` now; batch runner and Python bridge in P3 | the engine, Node APIs |
| `ml/` | Python lab: training, export, evaluation (starts in task 4) | reads `schemas/`, writes artifacts |

Python trains models and TypeScript runs them. The game runs in the browser and in headless Node, where Python can't run, and ONNX Runtime Web was rejected because it would add about 15 MB. A trained model is exported as a small JSON artifact, and a TS evaluator computes its outputs from the stored numbers.

### Engine boundary

`src/sim`, `src/ai` and `src/data` only import each other. They use no packages, no browser or Vite globals (`window`, `document`, `fetch`, timers, `import.meta`), no wall clock (`Date.now`, `performance.now`, `new Date`) and no unseeded randomness (`Math.random`). This keeps every run reproducible from its seed in the browser, in Node and in Python-driven bot runs.

`tests/mlee/unit/boundaries.test.ts` enforces the rule on every test run with the TypeScript compiler API and reports file, line and rule. The allowlist in `tests/mlee/helpers/boundaries.ts` has two entries: `newSeed()` may use `globalThis.crypto`, and `SeededRNG.ts` may fall back to `Math.random` when it is missing. Both only pick a seed, before a run starts.

Host-only concerns stay in the hosts: fetching artifacts (`src/game/mlee/BrowserArtifactSource.ts`), reading files (`headless/FsArtifactSource.ts`), and the clock for the model watchdog.

## Contracts

`src/ai/contracts.ts` holds every type the layers share, so the Sim, the hosts, the registry and the lab agree on one definition:

- `GameRunMode`: `normal`, `daily-ranked`, `daily-practice`, `challenge`, `duel`. The last four are competitive (`isCompetitive`).
- `AiMode`: `disabled` (baseline game, no MLEE work), `observe` (telemetry and shadow models, no gameplay effect), `adaptive` (decisions affect gameplay).
- `RunConfig`: the frozen per-run settings (below).
- Decision types the AI returns and the Sim validates: `TacticDecision`, `IntentDecision`, `GenomeApplication`.
- Model artifact types: `ModelKind`, `FeatureSchemaRef`, `ArtifactManifest`.

## Run configuration

`deriveRunConfig(runMode, flags)` in `src/ai/runConfig.ts` is the only place a `RunConfig` is built.

| Run mode | No override | `?ai=observe` | `?ai=adaptive` |
|---|---|---|---|
| normal | `MLEE.defaultNormalMode` (now `disabled`) | observe | adaptive |
| daily, challenge, duel | disabled | observe | observe (lowered) |

Competitive runs are never adaptive. Every gameplay flag (`playerAdaptation`, `evolutionApply`, `evolutionUpdate`, `encounterDirector`, `learnedTactics`) is off, so the World_State stays frozen and the run stays fair. `threatModel` is `shadow` whenever MLEE is on; it goes `live` only after its shadow report is reviewed (task 23.4).

**When it applies.** The game calls `prepareMleeRun(session)` (`src/game/Session.ts`) right before every `sim.restart()`: Title (normal, daily, duel), Results (play again) and GameScene (restart). It derives the config, hands it to the session's `MleeRuntime`, and gives the Sim the config and hooks with `setRunConfig` and `setAiHooks`. Both take effect at the next `restart()` only, so a run never changes settings mid-way.

**Dev flags** (dev builds only, ignored in production): `?ai=disabled|observe|adaptive` overrides the mode, and `?aiDebug=1` shows a bottom-right HUD panel with the mode, run mode, layer switches, world state, loaded models and hook call counts.

## Hooks and frame flow

The Sim always contains three MLEE systems. Each checks its `RunConfig` flag and, when on, calls the matching hook on `ctx.ai` (`SimAiHooks` in `src/ai/hooks.ts`):

| Order | System | Hook | Runs when | Later use |
|---|---|---|---|---|
| after the player moves | `aiObserveSystem` | `observe` | mode is not `disabled` | telemetry features, profiler window, threat score (P2, P5) |
| before the spawn director | `encounterSystem` | `encounter` | `encounterDirector` | intent choice and spawn weights (P7) |
| before enemy AI | `tacticSystem` | `tactics` | `learnedTactics` | tactics for elites, witches and the boss (P7, P9) |

Full order: clock, player, **aiObserve**, bloodMoon, **encounter**, spawnDirector, bossSpawn, **tactic**, enemyAI, then the unchanged remainder (spatial index through energy). Until a layer lands, its hook is the no-op from `NULL_AI_HOOKS`, so a disabled system costs one flag check per step.

Hooks may read Sim state but only write MLEE-owned state. Their randomness comes from `state.rng.ai`. The `spawn`, `drops` and `upgrades` streams are off limits, because drawing from them would change the baseline game.

**Where state lives.**

- Run-scoped: `RunState.ai` (`src/ai/runAiState.ts`): the frozen config, spawn weights (all 1 = baseline spawning), current intent and its history, threat score and shadow score, and hook counters. `Sim.restart()` resets it in place.
- Session-scoped: `MleeRuntime` (`src/ai/MleeRuntime.ts`), one per game session or headless worker. It holds the current config and hooks and the optional model registry. The Player_Profile and World_State join it later, outside `RunState`, so a restart can't touch them.

## Parity

The parity tests are the proof that MLEE work hasn't changed the game by accident.

- **Goldens.** Each set under `tests/fixtures/mlee/golden/<set>/` holds the same 12 scripted runs: 4 mortal runs of 60 s (death path), 6 god-mode runs of 200 s (elites, swarm events, Frenzy, Blood Moon, merges, mutations) and 2 full nights of 545 s (boss and dawn victory). Each run is defined by a Sim seed, a script seed and a length. The input script has its own PRNG, so it never touches the Sim's RNG.
- **What is compared.** A snapshot every 20 simulated seconds and at the end: elapsed time, outcome, player position and hp, kills, energy and level-ups, build, mutations, every enemy (id, type, position, hp), projectile and orb counts.
- **Sets.**
  - `p1` (active, `ACTIVE_GOLDEN_SET`): recorded in task 6.6 from commit `7b36b0f` with the full config, including the P1 damage-family content. Across the 12 runs the scripted picks take Ember Lung, Rime Gland, Hellmaw and Glacier Ribs.
  - `p0` (legacy, `LEGACY_GOLDEN_SETS`): recorded from the pre-MLEE game (commit `da75f5d`). It replays with the P1 content removed from the config (`goldenConfig('p0')` and `P1_CONTENT` in `tests/mlee/helpers/scripted.ts`), which proves the pre-P1 content still plays exactly as before.
- **Tests.** `tests/mlee/unit/parity.test.ts` replays every run of every set in `PARITY_GOLDEN_SETS` with MLEE disabled, each with the config it was recorded with. Its coverage check also requires the P1 content to be picked in `p1` and absent from `p0`. `tests/mlee/unit/hooks.test.ts` replays active-set runs with `observe` and `adaptive` plus no-op hooks, proving the hook systems themselves change nothing.
- **Sensitivity.** Changing the burn tick from 0.5 s to 0.51 s fails exactly the 3 `p1` runs that pick Ember Lung and none of the `p0` runs.
- **Intentional changes.** A change that alters gameplay on purpose records a new set (`npm run goldens:record -- <set>`), switches `ACTIVE_GOLDEN_SET`, and goes into its own commit so the diff shows exactly what changed. An older set stays in `LEGACY_GOLDEN_SETS` while it still replays with its own config; drop it (and its folder) once a change alters the content it covers.

## Damage families (P1)

Every ability deals exactly one damage family, and enemies can resist families. P1 adds them to the game; evolution (P6) later gives species resistances in response to how players fight them.

### Identifiers and codes

`src/data/damageFamilies.ts`. The identifiers and their order are a stable contract, shared with telemetry, datasets and the Snowmageddon mode. New families may only be appended; existing ones are never reordered or renamed. A test pins the order.

| Code | Id | Colour | Shipped abilities |
|---|---|---|---|
| 0 | `physical` | white `0xffffff` | Fangs, Tentacle, Bat Wings, Ribcage; Werewolf Frenzy, Bone Storm |
| 1 | `venom` | green `0x7dd66b` | Blob Spit, Swamp Gut; Bog Kraken |
| 2 | `flame` | orange `0xff8a3d` | Ember Lung; Hellmaw |
| 3 | `frost` | cyan `0x7fe3ff` | Rime Gland; Glacier Ribs |
| 4 | `shock` | yellow `0xffe14d` | Extra Eye; Beholder Gaze |

The numeric code is the index in `DAMAGE_FAMILIES` (`FAMILY.venom === 1`). Code carries it wherever a number is needed: the damage queue, `enemyHit` events, the per-enemy `resist` array and telemetry. Anything that leaves the game (telemetry, datasets, docs) should also carry the id string.

### Source attribution

`src/data/abilities.ts` builds one ability table per config (`abilityTable(config)`), and each entry's index is the `source` the damage queue carries:

| Source | Meaning |
|---|---|
| `0 … P−1` | body part at that index in `config.bodyParts` (unchanged from before P1) |
| `P … P+M−1` | mutation at index `source − P` in `config.mutations` (before P1 every mutation used 255) |
| `255` (`NO_SOURCE`) | not an ability |

Here P is the number of body parts and M the number of mutations.

Where attribution is carried:
- **Damage to enemies:** `DamageQueue.push(enemyId, amount, source, family)` holds the source and family per entry. Abilities pass `ctx.abilities.familyOf(source)`, where `ctx.abilities` is the table of the Sim's config. Player projectiles keep their source in `ProjectileStore.ability`. Mutations use their own source, and that includes projectiles a mutation fires: Bone Storm's shards carry Bone Storm's source, not Ribcage's.
- **The `enemyHit` event** is `(enemy id, damage after resistance and view boost, family code, source)`.
- **Damage to the player:** `damagePlayer(state, amount, sourceType = -1, sourceVariant = 0)` names the enemy type and genome variant that dealt it:
  - contact damage names the hardest-hitting enemy touching the player;
  - the boss slam names the boss;
  - an enemy projectile names its shooter. On the enemy side, `ProjectileStore.ability` holds the shooter's type index and `ProjectileStore.variant` its variant. Sources fit in a byte, so the table holds at most 255 abilities, which `validateConfig` checks. An index is only meaningful for the config it came from: adding a body part shifts every mutation's index. So records that outlive a run also store the ability id (`table.entries[source].id`), which is stable. `table.familyOf(source)` gives the family code.

### Resistance

- **In config:** `EnemyType.resist` is an optional `{ family: value }` map, each value in `[0, MAX_RESIST]` with `MAX_RESIST = 0.6`, so a hit always keeps at least 40% of its damage. No shipped enemy has one. With every resistance at 0, damage is exactly what it was before P1 (Req 3.8).
- **At run time:** `EnemyStore.resist` is a `Float32Array` of `capacity × 5` entries; enemy `id`'s resistance to family `f` is `resist[id * 5 + f]`. `spawnEnemy` copies the type's base resistances, `alloc()` zeroes them, and genomes will add to them in P6. The damage system multiplies each hit by `1 − min(resist, MAX_RESIST)` and then by the wide-view boost. With no resistance the factor is exactly 1, so the arithmetic is bit-identical to the pre-P1 game. `EnemyStore.variant` is the genome variant (0 until P6), and `EnemyStore.spawnedAt` is the spawn time.

### Selection pressure

`state.ai.pressure` (`src/ai/evolution/pressure.ts`, `PressureAccumulator`) records, per enemy (type, variant), with 4 variants per type:
- spawns;
- deaths (kills by the player);
- summed lifetime of the killed enemies;
- damage taken per family, after resistance and the view boost;
- damage dealt to the player, plus a separate total for damage with no enemy source.

`spawnEnemy`, `DamageSystem` and `damagePlayer` feed it. It records only when the run's AI mode isn't `disabled`, and nothing in the Sim reads it. Evolution (P6) and telemetry (P2) will use it after the run.

### Burn (flame damage over time)

`src/sim/systems/BurnSystem.ts`, in the Sim after the mutation abilities and before projectiles.
- **One burn per enemy.** It is stored in `EnemyStore.burnTimer`, `burnDps`, `burnTick` and `burnSource`, all zeroed in `alloc()`.
- **Refresh rule.** `applyBurn(state, id, dps, seconds, source)` on a burning enemy keeps the longer time left, and the stronger damage per second together with that burn's source, so burns never stack.
- **Ticks.** Every 0.5 s the system queues `dps × 0.5` as an ordinary hit, with the burn's source and that source's family. So burns go through resistance, the view boost, kill handling and pressure like any other damage.
- **Projectiles can carry a burn** (`ProjectileStore.burnDps`, `burnSec`, `burnSource`). `ProjectileSystem` applies it on hit. The hit keeps the projectile's own source, and the burn keeps its own.

Sources of burns: Ember Lung's cone (the part's source) and Hellmaw's darts (the mutation's source).

### Chill (frost slow)

Frost abilities chill through the existing movement slow (`EnemyStore.slowAmt`, `slowTimer`), with the same rule as Swamp Gut's slow: the stronger slow and the longer time win. `EnemyAISystem` counts it down. The helper is `chill()` in `src/sim/abilities/rimeGland.ts`.
- Rime Gland's nova damages and chills every enemy within its radius.
- Glacier Ribs drops frost shards at the Ribcage bones. Each shard pulses damage and a chill for 2.4 s, with at most 32 shards at once.

### Presentation

The renderer reads sim state and never writes it:
- **Hit flash** in the colour of the last hit's family. `EnemyStore.hitFamily` is set by `DamageSystem` for presentation only; physical stays white.
- **Burning** enemies (`burnTimer > 0`) get an orange tint and a flickering additive flame.
- **Chilled** enemies (slowed, and last hit by frost) get a cyan tint. Swamp Gut's venom slow keeps its own look.
- **Resistance** of at least 0.05 shows as a rune ring in the dominant resisted family's colour. It gets thicker and brighter with strength.
- **Ability effects** (`AbilityVisuals`): Ember Lung's fire cone, Rime Gland's frost nova, Glacier Ribs' ice shards. Hellmaw's burning darts are tinted orange.
- **Sound:** Ember Lung and Rime Gland emit `abilityFired(source, family)`, and `JuiceSystem` plays `sfx_flame` or `sfx_frost`, rate-limited.
- **Upgrade cards** show the family as a coloured tag (`NEW · FLAME`). Flame parts' duration reads "s burn" and frost parts' "s chill".

### Validation

`validateConfig` rejects:
- with `v2`, a config where some family can't be dealt by any part or reachable mutation (Req 3.3);
- a part or mutation without a family, or with an unknown one;
- a mutation id equal to a body part id (they share the table);
- more than 255 abilities;
- an enemy resistance for an unknown family, or outside `[0, MAX_RESIST]`.

## Models

### Shared schemas

Every data format shared with Python is described once in TypeScript with the builders in `src/ai/schemaGen.ts`. One descriptor yields both a committed JSON Schema in `schemas/` (for Python) and a TS validator (`validate(bundle, def, value)`). `npm run schema:gen` writes the files, and `tests/mlee/unit/schemas.test.ts` fails when a committed file is stale. P0 has `schemas/artifact.v1.json`; telemetry (8.1), bridge (12.1), world (19.1) and profile (26.1) bundles follow.

### Artifacts

An artifact is two files:

- `<model>.manifest.json`: model id and semver version, kind, the exact input field order (`featureSchema`), output names, model API version, SHA-256 of the payload file, cost estimate, dataset and commit it was trained on, metrics.
- `<model>.json`: the numbers, in the payload format for its kind.

`public/models/index.json` lists which artifacts make up each model set. A `RunConfig` names one set, or none.

**Model API version.** `MODEL_API_VERSION` in `src/ai/contracts.ts` versions the contract between exported models and the game: how evaluators compute and how the game uses model inputs and outputs. It is independent of `package.json` and of RUN release numbers, which `rundot deploy` assigns after the build, so deploys and content updates never change it. Each manifest records the `modelApi` it was exported for. A model loads when the major versions match and its version is not newer than the game's.

Bump it by hand, in the same commit as the change:
- major: the meaning of existing models changes, so all of them must be re-exported;
- minor: something new that models may rely on;
- patch: no change in results.

The Python exporter reads the current value from the `default` of `manifest.modelApi` in `schemas/artifact.v1.json`.

### Model registry

`src/ai/registry/ModelRegistry.ts` loads a set and checks each model in this order:

1. Manifest schema.
2. Model API: the manifest's `modelApi` must have the same major version as the game's `MODEL_API_VERSION` and must not be newer.
3. Feature schema: name, version and exact field order must equal what the game computes.
4. SHA-256 of the payload bytes (pure synchronous TS in `sha256.ts`).
5. Manifest cost ≤ the budget for its kind (`MLEE.budgets`).
6. Payload schema, and payload kind = manifest kind.
7. Evaluator construction, matching input and output sizes, and the evaluator's own cost estimate ≤ budget.

A failure logs one line and leaves that model out. The rest of the set still loads, and every feature has a rule-based fallback, so a missing or bad model never breaks a run. `load` never rejects. `get(id)` returns an evaluator or `null`, and callers fetch it once at run start.

**Watchdog (browser only).** When the host passes a clock, `get` returns timed evaluators. At the next run start, a model whose average evaluation time exceeded `MLEE.budgets[kind].micros` over at least 20 calls is disabled from that run on, never mid-run. Headless hosts pass no clock and stay deterministic.

### Evaluators

`src/ai/registry/evaluators/`, one factory per kind, collected in `DEFAULT_FACTORIES`. A factory runs once at load and checks what JSON Schema can't (matching array lengths, sorted calibration points, a positive definite covariance, child node order). `evaluate(input, out)` is synchronous, reads a `Float32Array`, writes into the caller's buffer and allocates nothing.

| Kind | Trained in Python with | Game-side computation | Planned use |
|---|---|---|---|
| `gmm` | scikit-learn `GaussianMixture` | log-densities per component, softmax | player profiler |
| `kmeans` | scikit-learn `KMeans` | softmax of negative squared distances | profiler alternative |
| `trees` | XGBoost | walk each tree (XGBoost split rule, float32), sum, sigmoid | threat predictor |
| `calibration` | isotonic regression | piecewise-linear interpolation | threat calibration |
| `mlp` | PyTorch | dense layers, `maskedArgmax` over allowed actions | learned tactics |
| `linear-ts` | Bayesian linear regression priors | per-run posterior, Thompson sampling, online updates | encounter director |

`tests/fixtures/mlee/models/` holds one fixture artifact per kind, written by `make_fixtures.py`, with reference outputs computed independently in numpy and torch. `tests/mlee/unit/evaluators.test.ts` checks the TS evaluators against them.

### From Python to the game

The Python lab (`ml/`, see `ml/README.md`) turns a trained model into an artifact with `mlee.export`:

1. A payload builder reads the fitted library object, for example `gmm_payload(GaussianMixture)`, `xgboost_payload(Booster)` or `mlp_payload(nn.Sequential)`.
2. `build_artifact` validates the payload and manifest against `schemas/artifact.v1.json`. It applies the same shape rules, cost formulas and 512 KB limit as the registry. It evaluates the payload with float64 Python versions of the TS evaluators (`mlee.export.reference`) and requires them to match the library's own predictions. It also records golden input/output vectors.
3. The payload is written as canonical JSON (RFC 8785), which equals JavaScript's sorted-key `JSON.stringify`. So its SHA-256 depends only on the values, and the game parses back the exact same float64 numbers.
4. `mlee export <run-id>` takes the artifact a tracked run logged. `mlee promote` copies it to `public/models/<modelId>/<version>/` and updates `index.json`. Versions are immutable, and the folder has a 300 KB budget.

Two TS tests hold the two sides together:
- `tests/mlee/unit/canonicalJson.test.ts`: JavaScript writes 740 Python-generated numbers identically, and canonicalises and hashes 7 documents identically.
- `tests/mlee/unit/exportedModels.test.ts`: seven models trained in Python (scikit-learn GMM, K-Means and isotonic regression, XGBoost, a PyTorch MLP, linear-ts priors) load through `ModelRegistry` and reproduce Python's golden outputs within 1e-6.

## Open items

- **Registry not wired into the game yet.** `Session.mlee` is a `MleeRuntime` without a registry, so the debug panel shows `none loaded (rule fallbacks)`. Wiring needs a `ModelRegistry` with `BrowserArtifactSource`, `PlatformService.log` and `performance.now` as the clock. `Session.ts` is shared with the winter work, so this waits for the first shipped model (P5).

## Tests

| File | Covers |
|---|---|
| `tests/mlee/unit/parity.test.ts` | Pre-MLEE goldens reproduce exactly with MLEE disabled |
| `tests/mlee/unit/runConfig.test.ts` | Run config derivation, competitive fairness, apply-at-restart |
| `tests/mlee/unit/hooks.test.ts` | Hook systems, order, dev flags, debug panel, observe/adaptive parity |
| `tests/mlee/unit/boundaries.test.ts` | Engine boundary |
| `tests/mlee/unit/schemas.test.ts`, `sha256.test.ts` | Schema generator and validator, SHA-256 |
| `tests/mlee/unit/registry.test.ts`, `registryHosts.test.ts` | Every rejection reason, check order, watchdog, artifact sources |
| `tests/mlee/unit/evaluators.test.ts` | All six evaluators against numpy/torch references, shape checks, budgets |
| `tests/mlee/unit/canonicalJson.test.ts` | Canonical JSON and SHA-256 agree with the Python lab |
| `tests/mlee/unit/exportedModels.test.ts` | Models trained and exported in Python load and match their golden outputs |
| `ml/tests/` (`uv run pytest`) | Lab setup, configs, seeding, tracking, payload builders, export, verify, promote, reproducibility |

Run them with `npm run test`. Recorders (`npm run goldens:record`, `npm run schema:gen`) are vitest files under `tests/mlee/record/` that only run when their script sets the environment flag.
