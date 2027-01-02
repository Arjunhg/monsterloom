# Implementation Plan: Monsterloom Living Ecosystem Engine (MLEE)

## Overview

v6 adds the MLEE intelligence layer to the shipped game, in phases P0–P10 from `requirements.md`, following `design.md`. The order builds the foundations first (contracts, parity checks, damage families, telemetry, headless runner, bots, Python lab). The Python lab's setup, tracking and export start right after P0 (P0b); its data and environment parts follow P3. The models come after that, because each one depends on data, the bridge and the evaluation harness.

Conventions:
- Terminal is PowerShell on Windows. Chain commands with `;`, not `&&`. Never edit files with `Get-Content`/`Set-Content`.
- Each TS property test is tagged `// Feature: living-ecosystem-engine, Property N: <title>` and uses `numRuns: 100` or more. Python property tests use Hypothesis with the same tag in a comment.
- `src/sim/**` and `src/ai/**` never import Phaser, scenes or DOM APIs. Gameplay code never imports the RUN SDK directly.
- MLEE code consumes randomness only from `state.rng.ai` (or its own seeded RNG for bots and evolution), never from `spawn`, `drops` or `upgrades`.
- The user commits and pushes, on a branch per change. Agents never commit, push or deploy. A deploy happens only after the user's OK, as a private deploy first.
- Snowmageddon (winter jam) is built in parallel by another agent in a separate worktree. MLEE tasks don't modify `src/winter/`, `tests/winter/`, winter assets, `.kiro/specs/winter-jam-snowmageddon/` or `PROJECT_CONTEXT_SNOW.md`, and keep winter integrations intact when editing shared files. Tasks that change shared files (scenes, `Session.ts`, `Sim.ts`, `RunState.ts`, `src/data/*`, `package.json`, `.gitignore`) get flagged to the user before they start.
- Tasks marked `*` are optional tests. Every checkpoint updates `PROJECT_CONTEXT_MLEE.md` (what shipped, how to run it, test URLs, next steps).

## Tasks

### P0 – Foundation

- [ ] 1. Record the parity baseline and add the AI contracts
  - [x] 1.1 Record golden parity fixtures from the current code
    - Add `tests/mlee/helpers/scripted.ts`: a deterministic input script generator (seeded heading changes) and an auto-picker that resolves menus with `drawOffers` → `applyOffer` → `resolveLevelUp`/`resolveToken`, picking offer 0.
    - Add `scripts/record-goldens.mjs` (`npm run goldens:record`, runs `tests/mlee/record` through Vitest) that plays 12 scripted runs and writes one golden per seed to `tests/fixtures/mlee/golden/p0/`, plus `manifest.json` with the git commit.
    - Runs (`GOLDEN_SPECS`): 4 mortal runs of 60 s (they die at 37–48 s, covering defeat), 6 god-mode runs of 200 s (elites, merges, first swarm, Frenzy, Blood Moon, a mutation), 2 god-mode full nights of 545 s (boss, 2–3 mutations, dawn victory). Each golden holds a compact checkpoint every 20 s, the final snapshot, the upgrade pick log, Frenzy/Blood Moon state and the next value of each RNG stream.
    - Add `tests/mlee/unit/parity.test.ts` that replays every run in reverse order and compares exactly, plus a coverage check that the set still reaches defeat, victory, boss, mutations, merges, swarms, Frenzy, Blood Moon and tokens.
    - _Requirements: 1.4_

  - [x] 1.2 Implement contracts and run configuration
    - `src/ai/contracts.ts`: `AiMode`, `RunConfig`, `Tactic`, `IntentId`, `TacticDecision`, `IntentDecision`, `GenomeApplication`, `PhenotypeMods`, `ArtifactManifest`, `ModelKind`.
    - `src/ai/runConfig.ts`: `deriveRunConfig(runMode, flags)`. Competitive modes (`daily-ranked`, `daily-practice`, `challenge`, `duel`) turn off every gameplay-affecting flag and freeze the world. Normal runs default to `adaptive` once later phases exist; until then `disabled`.
    - `src/data/mlee.ts`: rates, intervals and budgets from the design (2 Hz samples, 1 Hz threat, 30 s windows, 0.5 s tactic interval, cost budgets).
    - `RunState.ai: RunAiState` created in `createRunState` and reset in `resetRunState`. `Sim.setRunConfig()` next to `setBonuses()`.
    - `Session.mlee: MleeRuntime` (holds config, later models, profile and world). Call `prepareRun(deriveRunConfig(...))` before every `sim.restart()` in Title, Results and Duel flows.
    - _Requirements: 1.1, 1.2, 1.3, 1.5_

  - [x] 1.3 Add the AI hook systems and dev flags
    - `src/ai/hooks.ts`: `SimAiHooks` on `SimContext` (`ctx.ai`), a null object when disabled.
    - `src/sim/systems/AiObserveSystem.ts`, `EncounterSystem.ts`, `TacticSystem.ts` as no-ops that return early when their flag is off. Insert them in the order from the design (after player, before blood moon/spawn director, before enemy AI).
    - `?ai=disabled|observe|adaptive` and `?aiDebug=1` dev flags (dev builds only). `?aiDebug=1` shows an AI overlay in `HudScene` with mode, run config flags and model load report.
    - _Requirements: 1.6, 1.7_

  - [x] 1.4 Add the import boundary test
    - `tests/mlee/unit/boundaries.test.ts` (checker in `tests/mlee/helpers/boundaries.ts`) parses every file in `src/sim`, `src/ai` and `src/data` with the TypeScript compiler. It fails on any package import or import leaving those three folders (Phaser, the RUN SDK, scenes, render, game, platform, …), browser globals (`window`, `document`, `fetch`, timers, …), `import.meta` and wall-clock or unseeded randomness (`Math.random`, `Date.now`, `performance.now`, `new Date`). Comments, strings and property names don't count. One documented allowlist entry pair: `newSeed()` in `SeededRNG.ts`.
    - _Requirements: 2.6, 23.4_

  - [ ]* 1.5 Write property tests for the foundation
    - **Property 1: AI-off parity**, **Property 2: Competitive runs are never adapted**, **Property 4: Restart resets run state only**
    - **Validates: Requirements 1.3, 1.4, 1.5, 12.7, 14.7**
    - Files: `tests/mlee/property/parity.test.ts`, `tests/mlee/property/runConfig.test.ts`, `tests/mlee/property/restart.test.ts`

- [ ] 2. Implement the model registry and evaluators
  - [x] 2.1 Add schema generation and SHA-256
    - `src/ai/schemaGen.ts`: a small descriptor format that emits JSON Schema (draft 2020-12) and also validates values in TS with the same rules. `npm run schema:gen` writes `schemas/*.json` (bundles listed in `src/ai/schemas.ts`); a test regenerates in memory and fails if a committed file differs.
    - `src/ai/registry/sha256.ts`: pure TS SHA-256 over UTF-8 strings and bytes, tested against NIST vectors and Node `crypto` (to be cross-checked with Python `hashlib` in 4.3).
    - `schemas/artifact.v1.json` from the manifest and payload descriptors (`src/ai/registry/artifactSchema.ts`): manifest plus one payload format per model kind (gmm, kmeans, trees, calibration, mlp, linear-ts). One-off check: Python `jsonschema` 4.26 agreed with the TS validator on 24 valid and invalid cases.
    - _Requirements: 2.2_

  - [x] 2.2 Implement ModelRegistry
    - Done as: pure registry in `src/ai/registry/ModelRegistry.ts` (no fetch/fs/clock; sources and clock are injected), `BrowserArtifactSource` in `src/game/mlee/`, `FsArtifactSource` in `headless/`, `MemoryArtifactSource` for tests, index format added to `schemas/artifact.v1.json`. Not wired into `Session.ts` yet (shared file); wiring happens when the first model ships (P5) or at the task 3 checkpoint if the user prefers.
    - `ArtifactSource` with a browser implementation (`fetch` of `public/models/` through `PlatformService.fetchCdnAsset` when available) and a Node implementation (fs).
    - `load(modelSet)` validation order: manifest schema → `modelApi` (was `minGameVersion` before the model API change) → feature descriptor name/version/fields → checksum → cost estimate ≤ budget → evaluator construction. Each failure logs one line and leaves the model unset.
    - Browser-only watchdog: average evaluation time per run; a model over budget is skipped from the next run, never mid-run.
    - `public/models/index.json` (empty model set for now).
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 2.3 Implement the evaluators
    - Done as: six factories plus `DEFAULT_FACTORIES` in `src/ai/registry/evaluators/`. linear-ts gives each run its own posterior (`createPosterior()`) with Sherman–Morrison updates; `sampleScores` draws θᵀx from N(μᵀx, xᵀΣx) directly (same distribution, one normal per arm), `sampleTheta` uses the Cholesky factor. Fixtures and numpy/torch reference outputs come from `tests/fixtures/mlee/models/make_fixtures.py`. The registry's timed wrapper now inherits from the evaluator so kind-specific methods stay reachable.
    - `src/ai/registry/evaluators/`: `gmm.ts` (log-likelihoods + softmax, full or diagonal), `kmeans.ts` (softmax over negative distances), `trees.ts` (compact array trees, sum + sigmoid), `calibration.ts` (piecewise-linear), `mlp.ts` (dense layers, tanh/relu, masked argmax), `linearTS.ts` (posterior mean/covariance, Cholesky, sampling from a passed RNG).
    - All take `Float32Array` inputs and preallocated scratch buffers; no allocation per call, no async. Each exposes `costOps`.
    - Hand-built fixture artifacts in `tests/fixtures/mlee/models/` for each kind.
    - _Requirements: 2.4, 2.6_

  - [ ]* 2.4 Write registry tests
    - **Property 5: Invalid artifacts never load**, plus unit tests for each rejection reason and each evaluator on hand-computed inputs.
    - **Validates: Requirements 2.2, 2.3, 2.5**
    - File: `tests/mlee/property/registry.test.ts`

- [x] 3. Checkpoint – P0 foundation
  - Run `npm run test`, `npm run build`, `npm run check:size`. The game must play exactly as before. Start `docs/mlee/ARCHITECTURE.md` (layers, contracts, run config, parity). Update `PROJECT_CONTEXT_MLEE.md`. Ask the user to play-check a normal, daily and duel run for regressions.
  - _Requirements: 24.1, 24.2, 24.3_

### P0b – ML lab foundations (moved forward from P4)

These parts of the ML lab only need the artifact schemas and the registry from P0, so they start here. The data pipeline, bridge, environments and evaluation harness stay in P4 (task 14).

- [ ] 4. Start the ML lab
  - [x] 4.1 Project setup
    - Done as: `ml/` uv project (`mlee` package, src layout, `uv_build`), Python `==3.12.*`, `uv.lock` (170 packages). PyTorch pinned `>=2.14,<2.15` from the cu126 index: the last prebuilt builds with Pascal (sm_61) kernels; verified on the GTX 1050 with `mlee doctor --require-cuda`. `numba>=0.61` added to `evo` so the resolver doesn't fall back to numba 0.53 (no Python 3.12 build). pytest and Hypothesis are in the `dev` dependency group. CLI: `doctor` (setup check), `export`/`promote` placeholders until 4.3.
    - `ml/` with `uv`, `.python-version` 3.12, `pyproject.toml`, `uv.lock`, base dependencies and extras `rl`, `evo`, `lore` as in the design. Install PyTorch from a CUDA wheel index that supports the GTX 1050 and record the verified command in `ml/README.md`. Add `ml/data/`, `ml/artifacts/`, `ml/mlruns/` to `.gitignore` (shared file: flag to the user before editing).
    - CLI entry point `mlee` with `export` and `promote` now; `ingest`, `eval` and `bench` are added with their tasks in P4.
    - _Requirements: 8.1_

  - [x] 4.2 Experiment tracking and reproducibility
    - Done as: `mlee.config` (strict YAML loader: unknown or duplicate keys, bad seeds and non-plain values are errors; content hash; dotted params), `mlee.seeding` (`seed_everything`, `derive_seed` sub-seeds), `mlee.tracking` (`tracked_run` context manager). MLflow 3 refuses the folder-based file store by default, so tracking uses MLflow's SQLite backend in `ml/mlruns/mlflow.db` (no server) with artifacts in `ml/mlruns/artifacts/`. TensorBoard logs per run in `ml/mlruns/tensorboard/`, copied into the run artifacts at the end. `configs/smoke.yaml` + test show the same seed gives the same metrics.
    - YAML config loader, global seeding (`random`, `numpy`, `torch`), MLflow file-store helper logging parameters, dataset manifest hash, commit, metrics and artifacts. TensorBoard logging for RL.
    - _Requirements: 8.4, 8.5_

  - [x] 4.3 Artifact export
    - Done as: `ml/src/mlee/export/`.
      - `canonical.py`: RFC 8785, identical to JavaScript's sorted-key `JSON.stringify`.
      - `payloads.py`: one builder per library model.
      - `reference.py`: float64 Python evaluators that mirror the TS ones.
      - `cost.py`: same formulas as TS.
      - `artifact.py`: `build_artifact`, `verify_artifact_dir`, model card.
      - `promote.py`, `runs.py` (`mlee export <run-id>`), `examples.py`.
    - CLI: `export`, `verify`, `promote`.
    - TS cross-checks: `tests/mlee/unit/canonicalJson.test.ts` (740 numbers, 7 documents with SHA-256) and `tests/mlee/unit/exportedModels.test.ts` (7 models trained in Python, promoted to `tests/fixtures/mlee/exported/`, loaded by `ModelRegistry`, golden outputs within 1e-6; measured ≤ 1.1e-7, the float32 output rounding).
    - `make_fixtures.py` now writes through the exporter; payload values and `expected.json` are unchanged.
    - Canonical JSON writer, SHA-256, cost estimate per kind, manifest, `MODEL_CARD.md` template, golden input/output vectors. `mlee promote` copies an approved artifact to `public/models/` and updates `index.json`.
    - One exporter per model kind, from the fitted library object (scikit-learn `GaussianMixture`, `KMeans`, `IsotonicRegression`; XGBoost booster; `torch.nn.Sequential` of `Linear` layers; linear-ts priors) to the `schemas/artifact.v1.json` payload. Validate every export against the schema.
    - Cross-check SHA-256 and canonical JSON against the TS implementation using shared fixtures.
    - Move `tests/fixtures/mlee/models/make_fixtures.py` onto the exporter, so the TS fixtures come from the same code path as real models.
    - End-to-end check: fit small models on synthetic data, export them, and load them through `ModelRegistry` + `FsArtifactSource` in a TS test whose outputs match Python's to 1e-6.
    - pytest: manifest content, schema validity of each exporter's output, and reproducibility of a tiny training config (same seed, same artifact hash).
    - _Requirements: 2.2, 8.7, 8.8_

- [x] 5. Checkpoint – ML lab foundations
  - Done as:
    - All gates passed.
    - `docs/mlee/TRAINING.md` written: setup, experiments, export, shipping, a worked example, the cross-checks and troubleshooting.
    - Worked example `ml/examples/train_gmm.py` + `ml/configs/example-gmm.yaml`, run end to end by `ml/tests/test_training_example.py` (train → export → verify → promote dry run).
  - Run `uv run pytest`, `npm run test`, `npm run build`, `npm run check:size`. Start `docs/mlee/TRAINING.md` (setup, tracking, export). Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 24.1, 24.2, 24.3_

### P1 – Damage families

- [ ] 6. Add damage families, resistances and new content
  - [x] 6.1 Define families and the ability table
    - Done as: `src/data/damageFamilies.ts` (ids, `FAMILY` codes = index, `MAX_RESIST`, colours), `src/data/abilities.ts` (`abilityTable(config)`: parts keep their config index, mutations follow, `NO_SOURCE = 255`), `family` on every part and mutation, optional `EnemyType.resist`, validator checks. No Sim change yet (6.2), so parity is unchanged. Contract documented in `docs/mlee/ARCHITECTURE.md` "Damage families" as the winter agent asked.
    - `src/data/damageFamilies.ts`: `physical`, `venom`, `flame`, `frost`, `shock`, `MAX_RESIST = 0.6`, family colours.
    - One ability table with a unique index per body part and mutation (replaces the shared source 255). Each part and mutation declares its family as in the design table.
    - `validateConfig`: unknown family, base enemy resistance over `MAX_RESIST`, missing family.
    - _Requirements: 3.1, 3.2, 3.7_

  - [x] 6.2 Carry family and source through damage resolution
    - Done as:
      - `DamageQueue.family` plus `push(enemyId, amount, source, family)` at every push site; mutations use their own sources (Bone Storm shards too).
      - `SimContext.abilities`.
      - `EnemyStore.resist`, `variant` and `spawnedAt`, with base resistances copied in `spawnEnemy`.
      - `DamageSystem` applies resistance and emits `enemyHit(id, amount, family, source)`.
      - `damagePlayer(state, amount, sourceType, sourceVariant)`; enemy projectiles carry the shooter's type in `ability` and a new `variant` field.
      - `PressureAccumulator` in `state.ai.pressure`, recording only when the AI mode isn't `disabled`.
    - Parity goldens unchanged.
    - `DamageQueue.push(enemyId, amount, source, family)` with a `family` array; update all 9 push sites.
    - `EnemyStore`: `resist` (capacity × 5) and `variant`, zeroed in `alloc()`.
    - `DamageSystem`: apply `1 − min(resist, MAX_RESIST)` before `viewBoost`; emit `enemyHit(id, amount, family, source)`.
    - `damagePlayer(state, amount, sourceType = -1)`: `ContactSystem` passes the enemy type, enemy projectiles pass the shooter type.
    - `src/ai/evolution/pressure.ts`: `PressureAccumulator` (typed arrays per type and variant: spawns, deaths, lifetime, damage taken per family, damage to player), updated from DamageSystem, damagePlayer and kills.
    - _Requirements: 3.4, 3.5, 3.8, 12.1_

  - [x] 6.3 Add the flame content
    - Done as:
      - **Ember Lung** (`src/sim/abilities/emberLung.ts`, aoe): a cone along Auto_Aim; `range`, `spread`, `cooldown` and burn `duration` per level; burn dps = damage × 0.5.
      - **Burn** (`src/sim/systems/BurnSystem.ts`): one per enemy, longer time and stronger dps kept, 0.5 s ticks as ordinary flame hits. New `EnemyStore` and `ProjectileStore` burn fields.
      - **Hellmaw** (`src/sim/abilities/hellmaw.ts`): consumes Fangs' sprite; marks fang darts fired while owned with a burn that has Hellmaw's source; the dart hit stays Fangs' physical.
      - **Art:** placeholder art until 6.5.
      - **Parity:** the `p0` goldens replay with the P1 content removed from the config (`goldenConfig('p0')` in `tests/mlee/helpers/scripted.ts`). Since 6.6 the active set is `p1`, and `p0` still replays as a legacy set.
    - Body part **Ember Lung**: fire cone on a cooldown, applies burn (damage over time; refreshes, doesn't stack past 1). Five levels, each changing a non-damage field.
    - Mutation **Hellmaw** (Ember Lung 3 + Fangs 2): the fang fan ignites targets.
    - Ability modules in `src/sim/abilities/`, registered in the ability registry.
    - _Requirements: 3.2, 3.3_

  - [x] 6.4 Add the frost content
    - Done as:
      - **Rime Gland** (`src/sim/abilities/rimeGland.ts`, aoe): a nova around the player that damages and chills through `slowAmt`/`slowTimer` (stronger slow and longer time win; shared `chill` helper).
      - **Glacier Ribs** (`src/sim/abilities/glacierRibs.ts`): every 0.8 s a shard at each Ribcage bone; shards last 2.4 s and pulse every 0.5 s for frost damage and a chill; at most 32; consumes Ribcage's sprite.
      - **Validator:** every family must be reachable (v2 check).
      - **Art:** placeholder until 6.5.
    - Body part **Rime Gland**: frost nova around the player, applies chill through the existing `slowAmt/slowTimer`. Five levels.
    - Mutation **Glacier Ribs** (Rime Gland 3 + Ribcage 2): orbiting bones leave frost shards.
    - _Requirements: 3.2, 3.3_

  - [x] 6.5 Add family visuals
    - Done as:
      - Hit flashes in the family colour: `EnemyStore.hitFamily`, presentation only.
      - Burning enemies: orange tint plus an additive flame. Chilled enemies: slowed and last hit by frost, so a cyan tint.
      - Rune rings for resistances (≥ 0.05, dominant family).
      - Fire cone, frost nova and ice shards in `AbilityVisuals`; Hellmaw darts tinted orange.
      - Pixel art for the 2 parts and 2 mutations; `sfx_flame`/`sfx_frost` via a new `abilityFired` event.
      - A family tag on upgrade cards; "s burn" / "s chill" card text.
      - Dev URLs: the existing `?parts=`/`?mutation=` plus a new `?resist=`.
      - The game has no damage numbers, so none were added.
    - Hit flashes and damage numbers in the family colour. Rune ring on enemies with resistance, read from `resist`.
    - Procedural sprites and icons for the two parts and two mutations in `textures.ts`; synthesised SFX; `describe.ts` text showing the family on upgrade cards.
    - Dev test URLs for the new content (`?parts=ember_lung:5`, `?mutation=hellmaw`, …) added to `PROJECT_CONTEXT_MLEE.md` with what to look for.
    - _Requirements: 3.6_

  - [x] 6.6 Re-record the parity baseline
    - Run `scripts/record-goldens.mjs` into `tests/fixtures/mlee/golden/p1/` and point the parity test at it. Tell the user this is a deliberate baseline change so it goes into its own commit.
    - _Requirements: 1.4, 3.8_

  - [ ]* 6.7 Write damage family tests
    - **Property 7: Resistance bounds**, **Property 8: Damage attribution is complete**, plus unit tests for each ability's family, burn and chill, and the validator.
    - **Validates: Requirements 3.4, 3.5, 3.7, 12.1**
    - File: `tests/mlee/property/damage.test.ts`

- [ ] 7. Checkpoint – P1 damage families
  - Run `npm run test`, `npm run build`, `npm run check:size`. Ask the user to play-check the new parts and mutations with the dev URLs and a normal night. Ask before any private deploy. Update `PROJECT_CONTEXT_MLEE.md`.
  - **Status (MLEE paused for the Winter Jam):** gates, lab tests and an automated god-mode night pass on `b124983`. The dev URLs were play-checked after 6.5. Only the user's normal-night play-check is open. Resume here, then 8.1. Don't start task 8 until the user lifts the pause.
  - _Requirements: 24.2, 24.3_

### P2 – Telemetry

- [ ] 8. Implement gameplay telemetry
  - [ ] 8.1 Define the telemetry schema
    - `src/ai/telemetry/schema.ts`: descriptors for `run_start`, `sample`, `window`, `threat`, `hit_bucket`, `hit`, `kill`, `player_hurt`, `offer`, `choice`, `mutation`, `merge`, `swarm`, `boss`, `frenzy`, `blood_moon`, `intent`, `tactic_switch`, `run_summary`. Generate `schemas/telemetry.v1.json`.
    - Feature vector descriptors (`{ name, version, fields }`) live next to their feature code and are referenced from the schema.
    - _Requirements: 4.1, 4.5_

  - [ ] 8.2 Implement TelemetryRecorder
    - Fed only by `onEvent(type, a, b, c, d)` and `sample(state)`. Sim-time sampling at 2 Hz; 1 s hit buckets keyed by (family, source, species); per-hit records behind `fullHits`.
    - Fixed-capacity ring of preallocated records, batched JSONL serialisation, `dropped_records` counter. Never writes `RunState`, never uses an RNG.
    - `run_summary` with outcome, build, damage by family, kills by species, exposure and pressure totals, `eventbus_overflow`, damage queue drops, view size and `viewBoost`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7_

  - [ ] 8.3 Wire telemetry into the game
    - `GameScene`: one EventBus drain that fans out to juice/HUD and the recorder; call `sample(state)` after each `advance()`.
    - `src/ai/telemetry/upgradeFlow.ts` wrapping draw/reroll/ban/apply/resolve and emitting `offer`/`choice`. Switch `UpgradeScene` to it.
    - `?aiDebug=1`: "Export telemetry" button on Results downloads `<run_id>.jsonl`.
    - Settings toggle "Share play data for research" (off by default); human runs are only kept for training when it's on. No personal data in any record.
    - _Requirements: 4.1, 4.8, 4.9_

  - [ ]* 8.4 Write telemetry tests
    - **Property 3: Observe mode has no gameplay effect**, **Property 9: Telemetry round trip**, **Property 10: Sampling follows sim time**, plus a unit test of the records for a short scripted run and of offer/choice records from the UI flow.
    - **Validates: Requirements 1.6, 4.2, 4.5, 4.6, 4.7**
    - Files: `tests/mlee/property/telemetry.test.ts`, `tests/mlee/property/observe.test.ts`

- [ ] 9. Checkpoint – P2 telemetry
  - Run the gates. Play a dev run with `?ai=observe&aiDebug=1`, export the JSONL and check it validates against the schema. Confirm the frame rate is unchanged at `?stress=300`. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 23.3, 24.2, 24.3_

### P3 – Headless runner, bots and bridge

- [ ] 10. Build the headless runner
  - [ ] 10.1 Bundle and batch CLI
    - `headless/build.mjs` (esbuild) → `headless/dist/runner.mjs`, `server.mjs`, `bench.mjs`. npm scripts `headless:build`, `headless:run`, `bench:headless`.
    - `runner.ts`: `--seeds`, `--bot`, `--skill`, `--ai`, `--world`, `--generations`, `--duration`, `--start-at`, `--workers`, `--out`. Forks worker processes; writes per-run JSONL, `summaries.jsonl` and `batch_manifest.json` (commit, game version, config hash, arguments).
    - _Requirements: 5.1, 5.2, 5.4_

  - [ ] 10.2 Benchmark
    - `bench.ts`: fixed seeds with the god-bot, reports full-night and 300+ enemy throughput with `--ai disabled` and `--ai adaptive`, and MLEE cost per step. Targets: ≥ 30× real time per process over a full night, ≥ 15× in the 300+ band, MLEE ≤ 10% of step time.
    - Record the baseline numbers in `docs/mlee/ARCHITECTURE.md`.
    - _Requirements: 5.5, 23.1_

  - [ ] 10.3 Browser parity
    - Test: the same seeded scripted run through the esbuild bundle and through the Vitest source gives identical Run_Summaries.
    - `?replay=<file>` dev flag that replays a recorded input script in the browser build; `scripts/cdp-replay-parity.mjs` (CDP, port 9481+) compares its Run_Summary with the headless one.
    - _Requirements: 5.3, 5.6_

- [ ] 11. Implement the bots
  - [ ] 11.1 Bot framework
    - `src/ai/bots/types.ts`: `Bot`, `BotView` (delayed view built from a short history buffer), `MenuView`, `MenuAction`. Own seeded RNG from (run seed, bot name).
    - `skill ∈ [0, 1]`: reaction delay 0–400 ms, steering noise, random upgrade chance. Bots produce only a movement vector and menu actions through `upgradeFlow`.
    - _Requirements: 6.2, 6.3_

  - [ ] 11.2 Bot styles
    - `kiter`, `tank`, `collector`, `diver`, `random`, and `elemental-<family>` × 5, each with its upgrade policy (`upgradePolicies.ts`). Bot name and skill recorded in `run_start`.
    - _Requirements: 6.1, 6.4_

  - [ ]* 11.3 Write bot tests
    - **Property 11: Bot runs are reproducible**, plus unit tests for each bot in hand-built situations and for reaction delay at skill 0 vs 1.
    - **Validates: Requirements 5.3, 6.2, 6.3**
    - File: `tests/mlee/property/bots.test.ts`

- [ ] 12. Implement the bridge server and environment logic (TS side)
  - [ ] 12.1 Protocol and multi-sim worker
    - `headless/protocol.ts` → `schemas/bridge.v1.json`. `server.ts` handles `hello`, `create`, `reset`, `step` (with `ticks`), `evolve`, `close` over newline-delimited JSON on stdio, hosting several Sims per process.
    - Scenario resets reuse the dev-loadout logic (start time, parts, mutations, world state, opponent bot); move the shared part of `devLoadout.ts` into `src/ai/scenario.ts` so it isn't dev-only.
    - _Requirements: 7.1_

  - [ ] 12.2 Observation, action and reward builders
    - `src/ai/features/playerObs.ts` and `tacticObs.ts` with versioned descriptors; action decoding for the player env (`Discrete(17)`, play vs menu phase) and the elite env (`Discrete(7)` tactics); masks from Sim state.
    - Reward components computed in TS and returned in `info` per term (player: alive, kills, damage taken, victory/death; elite terms are added in 30.1).
    - _Requirements: 7.2, 7.3, 7.4_

  - [ ]* 12.3 Write bridge tests (TS side)
    - **Property 12: Frame skip equivalence**, **Property 13: Action masks are sound**, plus protocol handshake tests.
    - **Validates: Requirements 7.1, 7.4**
    - File: `tests/mlee/property/bridge.test.ts`

- [ ] 13. Checkpoint – P3 runner, bots and bridge
  - Run the gates and `npm run bench:headless`. Generate a smoke batch (50 nights, all bots) and check it validates. Update `PROJECT_CONTEXT_MLEE.md` with the runner commands and measured throughput.
  - _Requirements: 5.5, 24.2, 24.3_

### P4 – Python ML lab

- [ ] 14. Set up the ML lab
  - Project setup, experiment tracking and artifact export moved forward to task 4 (P0b), because they only need the P0 schemas and registry. The parts below need telemetry (P2) or the headless runner and bots (P3).

  - [ ] 14.1 Data pipeline
    - `mlee.schema`: load `schemas/*.json`. `mlee ingest`: validate JSONL, quarantine bad lines with a report, write Parquet per record type, write `manifest.json` (source, bot mix, seeds, game version, schema version, row counts, file hashes, commit).
    - Group split helpers by run id (bots) and profile id (humans).
    - _Requirements: 8.2, 8.3, 8.6_

  - [ ] 14.2 Bridge and environments (Python side)
    - `SimWorker` (spawns `headless/dist/server.mjs`, timeouts, crash restart with `truncated=True`), `MonsterloomPlayerEnv`, `MonsterloomEliteEnv` (Gymnasium, spaces built from `hello`), `NodeVecEnv` (SB3 VecEnv over W workers × K sims).
    - `mlee bench bridge`: decisions per second including IPC.
    - _Requirements: 7.1, 7.2, 7.3, 7.5, 7.6, 7.7_

  - [ ] 14.3 Evaluation harness skeleton
    - `mlee eval compare --configs … --seeds … --bots …`: runs configurations through the headless runner, writes a markdown report with plots and bootstrap confidence intervals to `ml/reports/<phase>/`. Starts with survival rate, death-time distribution and build diversity; later phases add metrics.
    - _Requirements: 22.1, 22.2, 22.3_

  - [ ]* 14.4 Write lab tests
    - pytest + Hypothesis: schema round trip, ingest quarantine, group splits disjoint (**Property 24**, split part), `check_env` on both envs, worker crash restart. (Manifest content and reproducibility of a tiny training config are tested in P0b.)
    - **Validates: Requirements 7.6, 7.7, 8.2, 8.5, 8.6**
    - Files: `ml/tests/`

  - [ ] 14.5 Generate the first bot dataset
    - About 2,000 nights across all bots and three skill levels in `observe` mode. Ingest it and write a dataset report (row counts, feature ranges, outcome rates per bot).
    - _Requirements: 6.1, 8.3_

- [ ] 15. Checkpoint – P4 ML lab
  - Run `npm run test`, `uv run pytest`, `npm run build`, `npm run check:size`, `mlee bench bridge`. Extend `docs/mlee/TRAINING.md` (started in P0b) with datasets and the bridge. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 24.1, 24.2, 24.3_

### P5 – Intelligence

- [ ] 16. Build the player profiler
  - [ ] 16.1 Window features in TS
    - `src/ai/features/windowFeatures.ts`: the features from the design table, computed over 30 s windows from sim state and events, emitted as `window` records. Regenerate a dataset with the new records.
    - _Requirements: 9.1_

  - [ ] 16.2 Train and evaluate profilers
    - `mlee.models.profiler`: standardise; K-Means and GMM for K = 2–10; choose K by silhouette, BIC and bootstrap stability; describe each style from its centroid. Report ARI, NMI and a confusion table against bot labels.
    - _Requirements: 9.2, 9.3_

  - [ ] 16.3 Ship the profiler
    - Export the GMM; load it through the registry; `PlayerProfile` with EMA (α = 0.15, minimum 4 windows); live scores in the AI overlay.
    - _Requirements: 9.4, 9.5, 9.6_

  - [ ]* 16.4 Write profiler tests
    - **Property 6: Evaluator parity** (GMM golden vectors), **Property 14: Profile changes slowly**.
    - **Validates: Requirements 9.4, 9.5**
    - File: `tests/mlee/property/profile.test.ts`

  - [ ] 16.5 Bot-human gap tooling
    - `mlee.models.gap`: per-feature Wasserstein and KS, classifier two-sample test, report of the most different features. A short playtest guide in `docs/mlee/TRAINING.md` for collecting opted-in human runs.
    - _Requirements: 6.5, 22.4_

- [ ] 17. Build the threat predictor
  - [ ] 17.1 Threat features and rule baseline in TS
    - `src/ai/features/threatFeatures.ts` (1 Hz, past data only) emitted as `threat` records; `ruleThreatScore` as the fallback.
    - _Requirements: 10.1_

  - [ ] 17.2 Train and calibrate
    - `mlee.models.threat`: look-ahead labels (`critical_next_10s`), grouped CV tuning of XGBoost, isotonic calibration on a held-out group split. Report PR-AUC, ROC-AUC, Brier and reliability overall and per bot, skill band and play style, vs the rule baseline.
    - _Requirements: 10.2, 10.3_

  - [ ] 17.3 Ship in shadow mode
    - Export trees + calibration; evaluate at 1 Hz with `threatModel: 'shadow'`; log shadow and rule scores; `mlee eval shadow` report comparing them on bot and human runs.
    - _Requirements: 10.4, 10.5, 10.6_

  - [ ]* 17.4 Write threat tests
    - **Property 6: Evaluator parity** (trees + calibration), **Property 24: No leakage in training data** (feature timing part).
    - **Validates: Requirements 10.1, 10.4**
    - Files: `tests/mlee/property/threat.test.ts`, `ml/tests/test_leakage.py`

- [ ] 18. Checkpoint – P5 intelligence
  - Run all gates. Write the P5 report (profiler and threat model cards, bot-human gap if human data exists). Ask the user to play with `?aiDebug=1` and check that the style and threat readouts make sense. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 22.3, 24.2, 24.3, 24.4_

### P6 – Evolution

- [ ] 19. Add genomes and the trait catalogue
  - [ ] 19.1 Catalogue and world model
    - `src/data/traits.ts` (traits, bounds, per-generation limits, total budget, 2-family rule), `Genome.ts`, `WorldState.ts` (K = 4 variants per species, weights, lineage, bounded history), `schemas/world.v1.json`. `validateConfig` checks the catalogue and any genome.
    - _Requirements: 11.1, 11.2, 11.5, 11.6_

  - [ ] 19.2 Apply genomes at spawn
    - `phenotype.ts` builds the frozen `genomeTable` and `variantWeights` at run start. `spawnEnemy` picks a variant with `rng.ai` and applies modifiers (resistances, hp, speed, size, aggression, cohesion). Bosses and swarm members excluded. Base `EnemyType` objects never written.
    - Visuals: dominant-resistance tint and rune, size scale.
    - _Requirements: 11.3, 11.4_

  - [ ]* 19.3 Write genome application tests
    - **Property 17: Base definitions are never written**, plus unit tests for each trait's effect at spawn.
    - **Validates: Requirement 11.3**
    - File: `tests/mlee/property/phenotype.test.ts`

- [ ] 20. Implement the evolution step
  - [ ] 20.1 Seeded GA
    - `src/ai/evolution/evolve.ts`: fitness per variant (with `minSpawns`), selection with niche crowding, uniform crossover, directed mutation with pressure thresholds, repair (bounds, limits, budget, 2-family rule), spawn-weight softmax with floor, change log. RNG from (world seed, generation).
    - _Requirements: 12.2, 12.3_

  - [ ] 20.2 Run-end integration and persistence
    - After a normal run: evolve, then save. `WorldStore` (`mms_world_v1`) with MetaProgression-style fallback and retry. Competitive runs skip both. Minimal "Reset world" button on Title (the full Journal comes in 27.2).
    - _Requirements: 12.4, 12.5, 12.6, 12.7_

  - [ ] 20.3 Headless and bridge support
    - `--generations N` in the runner and the `evolve` bridge command, both calling `evolve.ts`.
    - _Requirements: 13.1, 13.4_

  - [ ]* 20.4 Write evolution tests
    - **Property 15: Evolution respects the catalogue**, **Property 16: Evolution is deterministic**, **Property 18: Stored state round trip and safe fallback** (world part), plus a unit test that directed mutation targets the family that dealt the most damage.
    - **Validates: Requirements 11.2, 11.5, 11.6, 12.2, 12.3, 12.5**
    - File: `tests/mlee/property/evolution.test.ts`

- [ ] 21. Run offline evolution research
  - [ ] 21.1 MAP-Elites search
    - `mlee.evolution`: descriptors (resistance spread, speed/hp trade-off after 10 generations), objective (win-rate band, diversity, penalties from the design), pyribs MAP-Elites over evolution hyper-parameters and catalogue limits, using shortened nights and elemental bots.
    - _Requirements: 13.1, 13.3_

  - [ ] 21.2 Baselines on the same budget
    - CMA-ES (`cma`) and a simple GA; report best quality, archive coverage and QD-score for all three.
    - _Requirements: 13.2_

  - [ ] 21.3 Multi-generation simulation report
    - 30 consecutive nights per (bot, seed) with the current and the proposed settings; plots of species diversity, win rate and trait dominance per generation.
    - _Requirements: 13.4_

  - [ ] 21.4 Adopt reviewed settings
    - Propose the `traits.ts` / `mlee.ts` changes with the report. Apply them only after the user reviews the report.
    - _Requirements: 13.5_

- [ ] 22. Checkpoint – P6 evolution
  - Run all gates and `mlee eval compare --configs baseline,evolution`. Ask the user to play 3–4 normal nights with one damage family and check that species adapt visibly and stay beatable. Ask before any private deploy. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 22.1, 24.2, 24.3_

### P7 – Encounter

- [ ] 23. Build the encounter director
  - [ ] 23.1 Intents and spawn weights
    - `src/data/intents.ts` (the six intents, multiplier clamps, durations). `SpawnDirector` passes `state.ai.spawnWeights` into its existing `rng.weighted` call; weights are 1 when the director is off.
    - _Requirements: 14.1, 14.3_

  - [ ] 23.2 Contextual Thompson Sampling
    - `thompson.ts` (per-intent Bayesian linear regression, Cholesky sampling with `rng.ai`), `challenge.ts` (challenge measure and reward, 0 on death), no-repeat limit, exploration floor, online updates from a fresh copy of the prior each run. `encounterSystem` makes the decisions and emits `intent` events.
    - _Requirements: 14.2, 14.4, 14.5, 14.6_

  - [ ] 23.3 Fit priors offline
    - Bot runs with intents chosen at random; `mlee.models.bandit` fits per-intent posteriors and exports a `linear-ts` artifact.
    - _Requirements: 14.6_

  - [ ] 23.4 Switch the threat model live
    - After the user reviews the P5 shadow report, set `threatModel: 'live'` for normal runs so the director uses it. Rule score remains the fallback.
    - _Requirements: 10.5, 14.2_

  - [ ]* 23.5 Write director tests
    - **Property 20: Director stays inside spawn rules**, **Property 21: Intent variety rules**, plus reward formula tests.
    - **Validates: Requirements 14.1, 14.3, 14.4, 14.5**
    - File: `tests/mlee/property/director.test.ts`

- [ ] 24. Build tactics for elites, witches and the boss
  - [ ] 24.1 Tactic state and steering
    - New `EnemyStore` arrays (`tactic`, `tacticSince`, `tacticScore`, `tacticTargetX/Y`). `src/ai/tactics/steering.ts` implements the seven tactics; `enemyAISystem` applies them before the existing behaviour for eligible enemies only.
    - _Requirements: 15.1, 15.2_

  - [ ] 24.2 Utility selector with hysteresis
    - `src/data/tactics.ts` (considerations, curves, weights), `utility.ts`, `TacticSelector.ts`, `tacticSystem` every 0.5 s, switch margin 0.15, minimum hold 1.5 s, `tactic_switch` telemetry.
    - _Requirements: 15.3, 15.4_

  - [ ] 24.3 Boss attack choice
    - The boss state machine asks the selector to choose among the attacks it already allows; telegraphs and cooldowns come from config only.
    - _Requirements: 15.5_

  - [ ] 24.4 Tactic visuals
    - Flank arc, coordinate line, retreat lean, feint flash, drawn by `EntityRenderer` from the `tactic` array.
    - _Requirements: 15.6_

  - [ ]* 24.5 Write tactic tests
    - **Property 22: Tactic hysteresis and telegraphs**, plus utility score unit tests on hand-built cases.
    - **Validates: Requirements 15.2, 15.4, 15.5**
    - File: `tests/mlee/property/tactics.test.ts`

- [ ] 25. Checkpoint – P7 encounter
  - Run all gates, `npm run bench:headless --ai adaptive` (MLEE cost within budget) and `mlee eval compare --configs baseline,rules`. Ask the user to play normal nights and judge pacing and tactic readability. Ask before any private deploy. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 22.1, 22.2, 23.1, 23.3, 24.2, 24.3_

### P8 – Memory and narrative

- [ ] 26. Finish persistent memory
  - [ ] 26.1 Profile store, migrations and bounded history
    - `ProfileStore` (`mms_profile_v1`) with the same fallback and retry rules; `migrations.ts` for both stores; history folding (20 full generations, 10 lineage entries per species, < 32 KB); `docs/mlee/STORAGE.md` with both formats and schemas.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5_

  - [ ]* 26.2 Write memory tests
    - **Property 18** (profile part), **Property 19: History stays bounded**.
    - **Validates: Requirements 16.1, 16.2, 16.3**
    - File: `tests/mlee/property/memory.test.ts`

- [ ] 27. Build the species journal and templated lore
  - [ ] 27.1 Facts, templates and fact checker
    - `facts.ts` (typed facts from change logs and World_State), `templates.ts` (several phrasings per fact kind, seeded choice), `LoreGenerator.ts`, `validate.ts` (every number and name in the text must be in the facts).
    - _Requirements: 17.3, 17.4, 17.5_

  - [ ] 27.2 Journal screen and results summary
    - Journal from Title: one card per species (variants, generation, resistance runes with percentages, top pressure, last three change lines) and "Reset world" with confirm. Results shows up to three lines when the generation changed.
    - _Requirements: 17.1, 17.2, 12.6_

  - [ ]* 27.3 Write lore tests
    - **Property 23: Lore states only facts** (templates), plus template coverage tests for every fact kind.
    - **Validates: Requirements 17.3, 17.4**
    - File: `tests/mlee/property/lore.test.ts`

- [ ] 28. Build language-model lore
  - [ ] 28.1 Lore dataset
    - Facts from simulated multi-generation histories, paired with template outputs and about 200 hand-written examples (format and style guide in `docs/mlee/TRAINING.md`; the user or agent writes them, reviewed by the user).
    - _Requirements: 18.1_

  - [ ] 28.2 Retrieval and LoRA fine-tuning
    - `mlee.lore`: embeddings with `all-MiniLM-L6-v2` over history entries; LoRA (rank 16) on Qwen2.5-0.5B-Instruct on the GTX 1050; JSON-constrained output `{ text, fact_ids }`.
    - _Requirements: 18.2, 18.3_

  - [ ] 28.3 Evaluate against templates
    - Factual accuracy (fact checker pass rate), distinct-2, self-BLEU, and a small blind human rating; report vs the template baseline.
    - _Requirements: 18.2, 22.3_

  - [ ] 28.4 Serve and integrate
    - `mlee lore serve` (FastAPI, localhost). `LoreClient` used only when `VITE_LORE_URL` is set, 2 s timeout, called from Results and Journal only, template fallback on any failure or failed fact check.
    - _Requirements: 18.4, 18.5, 18.6, 18.7_

  - [ ]* 28.5 Write cross-language lore tests
    - Python port of the fact checker passes the shared TS fixtures; **Property 23** (model output part) with Hypothesis on generated facts.
    - **Validates: Requirement 18.4**
    - Files: `ml/tests/test_lore.py`

- [ ] 29. Checkpoint – P8 memory and narrative
  - Run all gates. Ask the user to read the Journal after a few nights, with and without the local lore service. Ask before any private deploy. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 24.2, 24.3_

### P9 – Reinforcement learning

- [ ] 30. Train the elite tactic policy
  - [ ] 30.1 Reward terms
    - Elite reward terms in TS (avoidable damage, unavoidable damage via 8-direction escape check, pressure term, tactic entropy, switch guard), returned per term in `info`; Python `rewards.py` combines them with configurable weights.
    - _Requirements: 19.2_

  - [ ]* 30.2 Write reward tests
    - Each term on hand-built situations, in TS and Python.
    - **Validates: Requirement 19.2**
    - Files: `tests/mlee/unit/eliteReward.test.ts`, `ml/tests/test_rewards.py`

  - [ ] 30.3 Train MaskablePPO
    - `mlee.rl.ppo_elite` on `NodeVecEnv` with sampled bots and skills; 5 training seeds; TensorBoard and MLflow logging.
    - _Requirements: 19.1_

  - [ ] 30.4 Evaluate
    - PPO vs utility selector vs pursue-only on fixed seeds × all bots × 5 training seeds: avoidable and unavoidable damage, player survival, tactic diversity, with confidence intervals.
    - _Requirements: 19.3, 22.5_

  - [ ] 30.5 Export and integrate
    - Export the actor as an `mlp` artifact; `PolicySelector` evaluates it every 0.5 s with masks and falls back to the utility selector when missing, slow or invalid. Enabled only if 30.4 shows it improves on the utility selector without lowering diversity or fairness.
    - _Requirements: 19.5, 19.6, 19.7_

  - [ ]* 30.6 Write policy parity tests
    - **Property 6: Evaluator parity** (MLP golden vectors), **Property 13** with the policy in the loop.
    - **Validates: Requirements 19.5, 19.6**
    - File: `tests/mlee/property/policy.test.ts`

- [ ] 31. Run the MAPPO pack experiment
  - Pack env (3–5 elites) in the bridge; `mlee.rl.mappo` (CleanRL-style, shared actor, centralised critic) vs independent PPO on the same budget; research report. Not shipped unless the user decides otherwise after the report.
  - _Requirements: 19.4_

- [ ] 32. Train the RL player agent
  - MaskablePPO on `MonsterloomPlayerEnv` (frame stack if needed); report survival rate, survival time and build diversity vs scripted bots; add the agent as a balance-report player (win rate by build, mutation and world generation). Lab only, never in `public/models/`.
  - _Requirements: 20.1, 20.2, 20.3, 20.4_

- [ ] 33. Checkpoint – P9 reinforcement learning
  - Run all gates and `mlee eval compare --configs baseline,rules,trained`. Write the P9 report. Ask before any private deploy. Update `PROJECT_CONTEXT_MLEE.md`.
  - _Requirements: 22.1, 22.2, 22.3, 22.5, 24.2, 24.3_

### P10 – Shared world (later, starts only after the per-player world is reviewed)

- [ ] 34. Build the shared-world service
  - [ ] 34.1 Ingestion with validation
    - Python service accepting Run_Summaries (same schema) with per-build API keys, rate limits and plausibility checks from the design.
    - _Requirements: 21.1_

  - [ ] 34.2 Scheduled generations with rollback
    - Scheduled job aggregating accepted pressure and running the TS evolution step through the headless runner; versioned generations and a rollback command.
    - _Requirements: 21.2, 21.3_

  - [ ] 34.3 Game integration with fallback
    - Boot fetch of the current shared generation with a short timeout, per-player world on failure, opt-in setting.
    - _Requirements: 21.4, 21.5_

### Cross-cutting

- [ ] 35. Final documentation and portfolio
  - Complete `docs/mlee/ARCHITECTURE.md`, `TRAINING.md`, `STORAGE.md` and `PORTFOLIO.md` (each model: problem, data, method, baseline, results, what was learned, with plots from `ml/reports/`). Final `PROJECT_CONTEXT_MLEE.md` update.
  - _Requirements: 24.1, 24.2, 24.4_

## Notes

- Tasks marked `*` are optional tests. All 24 correctness properties in `design.md` have a test sub-task placed next to the code they verify.
- The 24 properties of the original spec keep running; MLEE tasks must not weaken them.
- P1 and P6 change gameplay on purpose. P0, P2, P3, P4 and P5 must not change gameplay (checked by the parity and observe tests).
- Deploys to RUN are optional at every checkpoint and always need the user's OK. The browser build never depends on Python, the lore service or the shared world.
- Phase reports in `ml/reports/` and model cards are part of each phase's definition of done, because they are the portfolio evidence.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.4"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "2.3"] },
    { "id": 3, "tasks": ["1.5", "2.4"] },
    { "id": 4, "tasks": ["4.1"] },
    { "id": 5, "tasks": ["4.2", "4.3"] },
    { "id": 6, "tasks": ["6.1"] },
    { "id": 7, "tasks": ["6.2"] },
    { "id": 8, "tasks": ["6.3", "6.4", "8.1"] },
    { "id": 9, "tasks": ["6.5", "8.2"] },
    { "id": 10, "tasks": ["6.6", "6.7", "8.3"] },
    { "id": 11, "tasks": ["8.4", "10.1", "11.1"] },
    { "id": 12, "tasks": ["10.2", "10.3", "11.2", "12.1"] },
    { "id": 13, "tasks": ["11.3", "12.2"] },
    { "id": 14, "tasks": ["12.3", "14.1"] },
    { "id": 15, "tasks": ["14.2", "14.3", "16.1", "17.1"] },
    { "id": 16, "tasks": ["14.4", "14.5"] },
    { "id": 17, "tasks": ["16.2", "17.2", "19.1"] },
    { "id": 18, "tasks": ["16.3", "16.5", "17.3", "19.2"] },
    { "id": 19, "tasks": ["16.4", "17.4", "19.3", "20.1"] },
    { "id": 20, "tasks": ["20.2", "20.3"] },
    { "id": 21, "tasks": ["20.4", "21.1", "23.1", "24.1"] },
    { "id": 22, "tasks": ["21.2", "21.3", "23.2", "24.2"] },
    { "id": 23, "tasks": ["21.4", "23.3", "24.3", "24.4"] },
    { "id": 24, "tasks": ["23.4", "23.5", "24.5", "26.1", "27.1"] },
    { "id": 25, "tasks": ["26.2", "27.2", "27.3", "28.1", "30.1"] },
    { "id": 26, "tasks": ["28.2", "30.2", "30.3"] },
    { "id": 27, "tasks": ["28.3", "28.4", "30.4", "31", "32"] },
    { "id": 28, "tasks": ["28.5", "30.5"] },
    { "id": 29, "tasks": ["30.6", "35"] },
    { "id": 30, "tasks": ["34.1"] },
    { "id": 31, "tasks": ["34.2"] },
    { "id": 32, "tasks": ["34.3"] }
  ]
}
```
