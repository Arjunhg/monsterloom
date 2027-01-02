# Project Context: MLEE (v6 ML upgrade)

Handoff notes for the Monsterloom Living Ecosystem Engine. Read [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) first for the codebase map, run and test commands, Windows gotchas and release history. Keep this file updated after every MLEE task.

## Overview

Version names: v4 = the thrill pack (Frenzy, Blood Moon, Achievements; Req 30–32, tasks 26–33, shipped) and v5 = Duel Night (Req 33, tasks 34–38) in the original spec. The ML upgrade is v6 and has its own spec.

- **Goal:** in-depth ML learning plus a portfolio project. The jam is over, so theme and content can change, but the game must stay playable.
- **Spec:** `.kiro/specs/living-ecosystem-engine/`. `requirements.md` and `design.md` approved (24 requirements, phases P0–P10). `tasks.md` written: 35 top-level tasks, one checkpoint per phase, optional `*` test tasks. The P1 re-record of goldens (task 6.6) should be its own commit. Tasks were renumbered when the ML lab setup, tracking and export moved forward to task 4 (P0b): old tasks 4–33 are now 6–35, and old 12.2/12.5–12.8 are now 14.1–14.5.
- **Background:** the user's AI conversations are in `upgrade_to_ml/conversation_with_gpt/` (the source of the MLEE idea) and `upgrade_to_ml/conversation_with_gemini/`.

## Status: paused for the Winter Jam

- **MLEE development is paused** (since 2027-01-02) after P1 damage families, so the team can finish the Snowmageddon Winter Jam submission. It resumes after the winter submission is done and the release is stable.
- **Pause point:** master `b124983` (PR #42, the `p1` parity fixtures). Snowmageddon's Phase 4 branch `feat/snow-p04-immediate-combat` is based on `b124983` and has confirmed that the active golden set is `p1`.
- **During the pause, MLEE makes no changes** to gameplay, balance, shared scenes (TitleScene, GameScene, UpgradeScene, ResultsScene, HudScene), the Sim, `src/data` config, `package.json` or `vite.config`. The exception is a critical issue, and only after coordinating with the user and the winter agent. If such a fix changes gameplay, it records a new golden set and the winter agent is told before it merges, because it moves their Classic opening audit.
- **Do not start P2 telemetry (task 8) or anything after it** until the user says so.
- Snowmageddon continues independently. It uses the damage-family terminology below and keeps its gameplay deterministic.

### Implementation status at the pause

| Phase | Tasks | State |
|---|---|---|
| P0 foundation | 1.1–1.4, 2.1–2.3, checkpoint 3 | Done |
| P0b ML lab | 4.1–4.3, checkpoint 5 | Done |
| P1 damage families | 6.1–6.6 | Done |
| P1 checkpoint | 7 | Verification done (see "7 Checkpoint – P1 damage families"). Only the user's sign-off after a normal-night play-check is open. |
| P2 onwards | 8–35 | Not started |

- **Pending optional tasks** (`*` in `tasks.md`, skippable):
  - 1.5: foundation property tests.
  - 2.4: registry tests.
  - 6.7: damage-family property tests (Property 7 resistance bounds, Property 8 damage attribution complete, `tests/mlee/property/damage.test.ts`). These are tests only and change no gameplay, but they are still implementation work, so they wait for the resume.
- **Active parity fixtures:**
  - `tests/fixtures/mlee/golden/p1/` is active (`ACTIVE_GOLDEN_SET = 'p1'`). It holds 12 runs recorded from `7b36b0f` with the full config.
  - `golden/p0/` is legacy (`LEGACY_GOLDEN_SETS`). It replays with the P1 content stripped.
  - `tests/mlee/unit/parity.test.ts` replays both sets, and `hooks.test.ts` uses `p1`. Details are in "6.6 Parity baseline p1".

### Damage-family contracts (agreed with Snowmageddon)

The full reference is `docs/mlee/ARCHITECTURE.md`, "Damage families".

- **Ids and codes:** `physical` 0, `venom` 1, `flame` 2, `frost` 3, `shock` 4. The code is the index in `DAMAGE_FAMILIES` (`src/data/damageFamilies.ts`). The list is append only: never reorder or rename it. A test pins the order. Anything that leaves the game also carries the id string.
- **Sources:**
  - Body part `i` has source `i`, and mutation `j` has `bodyParts.length + j`. `NO_SOURCE = 255` means not an ability.
  - The table holds at most 255 abilities.
  - Indices are per config, so records that outlive a run store the ability id.
- **Resistance:** `EnemyType.resist` is an optional `{ family: value }` map, each value in `[0, 0.6]` (`MAX_RESIST`). At run time it lives in `EnemyStore.resist[id * 5 + f]`, and a hit is multiplied by `1 − min(resist, 0.6)`. With no resistance the factor is exactly 1, so damage is bit-identical to the pre-P1 game. No shipped enemy resists anything.
- **Signatures:**
  - `DamageQueue.push(enemyId, amount, source = NO_SOURCE, family = physical)`
  - `damagePlayer(state, amount, sourceType = -1, sourceVariant = 0)`
  - `enemyHit(id, damage, family, source)`
  - `EventType.abilityFired = 20` (source, family)
- **Assets:** no existing texture key changed. `winter`-prefixed asset ids are reserved for Snowmageddon.
- **P1 content:**
  - Ember Lung (flame, burn)
  - Rime Gland (frost, chill)
  - Hellmaw (Ember Lung 3 + Fangs 2)
  - Glacier Ribs (Rime Gland 3 + Ribcage 2)

### Outstanding issues and known limitations

- **Ember Lung balance:** the cone is short range (150–215), so an idle player hits few enemies, and early enemies die before burns finish. It wasn't tuned because any change alters gameplay and needs a new golden set. Revisit after the pause.
- **No damage numbers:** the game has none, although the design assumed it did. Adding them would be a new feature, and the user hasn't decided.
- **Upgrade cards** list at most 3 changes, so the "s burn" / "s chill" line shows only when it is among the first 3.
- **Pressure data is recorded but not yet used.** `state.ai.pressure` fills in when AI mode isn't `disabled`, but nothing reads it until telemetry (P2) and evolution (P6). Genome variants are always 0 until P6.
- **Session registry wiring** is deferred to P5. The model registry and evaluators exist but no run loads a model.
- **Winter's Classic opening audit** (`SNOW_BASELINE=1`, 6 skipped tests) measures offers and kills, and P1 changed those numbers. The winter agent reruns it itself.
- **Lab environment:**
  - PyTorch is pinned to `>=2.14,<2.15` (cu126), the last builds with kernels for the GTX 1050 (sm_61). Moving to a newer PyTorch needs a newer GPU or CPU-only training.
  - MLflow uses SQLite (`ml/mlruns/mlflow.db`).
- **Legacy `p0` goldens** are dropped (with their folder) once a deliberate change alters the pre-P1 content they cover.
- `.kiro/specs/monster-mash-survivor/.config.kiro` is untracked. It isn't MLEE's, so leave it alone.

### Resuming

1. **Sync:**
   - Pull master and read `PROJECT_CONTEXT_SNOW.md`'s latest status.
   - Check whether the winter merges touched shared files: TitleScene, Session, Sim, `src/data`, `package.json`, `.gitignore`, `vite.config`, and the ports.
2. **Re-verify:**
   - `npx tsc --noEmit` plus the MLEE type-check (the temp tsconfig in "7 Checkpoint").
   - `npm run test`, which must include the parity tests: both sets pass unless winter deliberately changed Classic.
   - `npm run build`, `npm run check:size`, and `cd ml; uv run pytest`.
3. **Resume at task 7**, the P1 checkpoint. Only the user's sign-off is left: they play a normal night (the dev URLs were already play-checked after 6.5). Then tick 7. Ask before any private deploy.
4. **Then task 8.1** (telemetry schema), optionally after 6.7 if the user wants the property tests first. Task 8.3 edits GameScene, UpgradeScene, ResultsScene and Settings, so flag it to the user and the winter agent before starting.

## Progress

- **Progress:** tasks 1.1–1.4 and 2.1–2.3 done (1.5 skipped by the user: optional property tests). Task 3 checkpoint done (P0 complete; the user play-checked normal, daily and duel runs). Task 4 (lab setup, tracking, export) and the task 5 checkpoint done: P0b complete. P1 done: 6.1 (families and ability table), 6.2 (family and source through damage, resistance, pressure), 6.3 (Ember Lung, burn, Hellmaw), 6.4 (Rime Gland, chill, Glacier Ribs), 6.5 (family visuals, art, sound, card tags, dev URLs; play-tested by the user) and 6.6 (parity goldens re-recorded as `p1`, PR #42; the winter agent was notified). Task 7 checkpoint verification done; the user's normal-night sign-off is open. **Paused for the Winter Jam** (see "Status: paused for the Winter Jam").

## Working alongside Snowmageddon (winter jam)

A separate agent builds the winter jam mode in its own git worktree (`game-snow/`, branches `feat/snow-*`, context file `PROJECT_CONTEXT_SNOW.md`, spec `.kiro/specs/winter-jam-snowmageddon/`). MLEE work must not modify `src/winter/`, `tests/winter/`, winter assets, the winter spec or `PROJECT_CONTEXT_SNOW.md`, and must keep any winter integrations when editing shared files (TitleScene, Session, Sim, data, package.json, .gitignore, …).

- **Winter coordination points** (flag to the user before the task starts):
  - `.gitignore` has a `*.md` rule with exceptions for the `PROJECT_CONTEXT*.md` files and `**/specs/**/*.md`, so those can be committed (a worktree only contains committed files). The user has added `!docs/**/*.md` and `!ml/**/*.md`, so `docs/mlee/*.md`, `ml/README.md`, model cards and `ml/reports/*.md` can be committed too.
  - P1 notice sent after task 5; the winter agent approved (base `cd6e414`; winter Phase 4 branch `feat/snow-p04-immediate-combat` develops concurrently). Their conditions: keep the five family ids stable (`physical, venom, flame, frost, shock`); preserve existing texture keys and leave `winter`-prefixed asset ids to winter; document ids, numeric codes, source conventions and the resistance representation (in `docs/mlee/ARCHITECTURE.md` "Damage families"); prefer merging P1 before winter Phase 4; tell them when the `p1` parity fixtures are merged. Winter does not use `DamageQueue`, `damagePlayer`, `EnemyStore` or `enemyHit`, and is not editing bodyParts, mutations, validateConfig, textures, describe, UpgradeScene, SimContext or RunState. On master, winter imports only `SeededRNG` (src) and `Sim`, `spawnEnemy`, `EnergySystem`, `UpgradeSystem` (tests). Its isolation property compares Classic against a control Sim, so it is unaffected. Its `SNOW_BASELINE=1` opening audit measures Classic offers and kills, so its numbers change after P1.
  - P1 (task 6) changes shared Sim code: `DamageQueue.push` gains a family argument (9 call sites), `damagePlayer` gains a source argument, `EnemyStore` gains `resist`/`variant`, `BodyPartDef`/mutations gain a family, `enemyHit` events carry family/source, two new parts and two mutations are added, and the goldens are re-recorded as set `p1`. Winter code that reuses these through adapters must adapt after P1 merges.
  - Classic `Sim`/`RunState`/`SimContext` import `src/ai` (inert disabled config and no-op hooks since 1.2/1.3). Winter reusing them pulls `src/ai` in transitively.
  - Title screen: MLEE adds a research-data toggle (8.3), "Reset world" (20.2) and a Species Journal entry (27.2); winter adds its route there. Agree on layout.
  - Other shared scene edits: GameScene event fan-out (8.3), UpgradeScene menu logging (8.3), ResultsScene export/evolution summary (8.3, 27.2), HudScene AI overlay (1.3, done).
  - Dev ports: MLEE uses Vite 5191, CDP 9481 for probes and the default RUN multiplayer helper 9001 (plain `npx vite --port 5191`, no custom config). Winter uses Vite 5192 and helper 9003.
  - Deploys: both share the RUN game id. Whatever is deployed replaces the private release, so deploy only from merged `master` and say which features it contains.

## Agreed decisions

- Python trains and TypeScript runs the game; the browser never calls Python.
- The world is per-player first, with a shared server-run world in a later phase.
- Training data comes from bots in the real TS sim, driven from Python through a Node process. Human telemetry validates the bots.
- Lore uses templates first, then a LoRA fine-tuned small language model with retrieval, run locally or on desktop.
- Competitive modes keep the baseline AI.
- The browser build stays deployable to RUN.
- New damage families (e.g. venom, flame, frost, shock) give the Evolution layer real pressures.

## Measurements

- **Measured headless speed (for budgets):** real Sim in Node, invincible circling bot, full 540 s night in 9.5–13.5 s (40–57× real time, 132–169 avg enemies); last 2 minutes 17–21× at 330–375 enemies. Machine: 8 logical cores, 16 GB RAM, GTX 1050 4 GB. Python 3.14.3 installed; the lab plans to pin 3.12 via `uv` for library wheels.

## Task notes

### 1.1 Parity baseline

- **Parity baseline:** `tests/fixtures/mlee/golden/p0/` (12 goldens + `manifest.json`, recorded from commit `da75f5d`, about 140 KB). Since 6.6 the active set is `p1` and `p0` is a legacy set (see "6.6 Parity baseline p1"). `tests/mlee/unit/parity.test.ts` replays them on every `npm run test` (~10 s per set). If it fails, gameplay changed. That's a bug unless the change is deliberate, in which case re-record into a new set (`npm run goldens:record -- p1`) and switch `ACTIVE_GOLDEN_SET` in `tests/mlee/helpers/scripted.ts`.
- Verified: a 1-point change to player speed makes all 12 replays fail; reverting makes them pass. Full suite 301 passed + 1 skipped (the recorder, which only runs via `npm run goldens:record`).

### 1.2 Run configuration

- **Run config (1.2):** `src/ai/contracts.ts` (AI modes, `RunConfig`, decision and artifact types, `GameRunMode`, which `Session.RunMode` now re-exports), `src/ai/runConfig.ts` (`deriveRunConfig`), `src/data/mlee.ts` (rates, intervals, budgets; `defaultNormalMode: 'disabled'`, so the shipped game is still the baseline), `src/ai/runAiState.ts` (`RunState.ai`, reset every run), `src/ai/MleeRuntime.ts` (`Session.mlee`, outlives runs). Competitive runs are never adaptive: an `adaptive` override becomes `observe`.
- **Run starts:** every `sim.restart()` in TitleScene (normal, daily, challenge, duel), ResultsScene (Another Night) and GameScene (error-boundary restart) is preceded by `prepareMleeRun(session)`. `Sim.setRunConfig()` takes effect at the next restart only. A test fails if a scene adds a `sim.restart()` without the call.
- Tests: `tests/mlee/unit/runConfig.test.ts` (11). Full suite 312 passed + 1 skipped; parity unchanged; build and size check pass (0.65 MB). Not browser-checked yet; the task 3 checkpoint includes a play-check.

### 1.3 Hook systems and dev URLs

- **Hooks (1.3):** `src/ai/hooks.ts` (`SimAiHooks`: observe, encounter, tactics; `NULL_AI_HOOKS`). Three always-present systems in `src/sim/systems/` (`AiObserveSystem` after the player, `EncounterSystem` before the SpawnDirector, `TacticSystem` before enemy AI) each check one RunConfig flag and call `ctx.ai`. `MleeRuntime.prepareRun` builds the hooks (no-ops for now); `Sim.setAiHooks` applies at restart like the config. `state.ai.hookCalls` counts calls per run.
- **MLEE dev URLs** (dev builds only; production ignores them):

  | URL | Look for |
  |---|---|
  | http://localhost:5173/?ai=observe&aiDebug=1 | Bottom-right purple overlay: `MLEE observe · normal`, telemetry on, threat shadow, every gameplay layer off, `world frozen`, the `obs` hook count rising (~60/s), `enc 0 · tac 0`. Play is identical to a normal run |
  | http://localhost:5173/?ai=adaptive&aiDebug=1 | `MLEE adaptive`, all layers on, `world evolves at run end`, all three hook counts rising together. Play is still identical, because the hooks are no-ops until later phases |
  | http://localhost:5173/?aiDebug=1, then a Daily or Duel run | `(competitive)` in the first line and every gameplay layer off; with `&ai=adaptive` added, the mode shows `observe` |
- Verified in headless Edge (dev server): the overlay text and hook counts match the table for observe, adaptive and a plain URL (no overlay), with no console errors. Tests: `tests/mlee/unit/hooks.test.ts` (18), including observe and adaptive reproducing the golden runs exactly. Full suite 330 passed + 1 skipped; build and size check pass.

### 1.4 Engine boundary

- **Engine boundary (1.4):** `src/sim`, `src/ai` and `src/data` may only import each other. No packages, no browser or Vite globals (`window`, `document`, `fetch`, timers, `import.meta`), no wall clock or unseeded randomness. `tests/mlee/unit/boundaries.test.ts` enforces it on every test run, listing file, line and rule. The only exceptions are `globalThis.crypto` and `Math.random` in `newSeed()` (`SeededRNG.ts`), listed with reasons in `ALLOWLIST` in `tests/mlee/helpers/boundaries.ts`. Code that needs a browser API (e.g. the model registry's browser fetch and watchdog) must live outside these folders and be passed in.

### 2.1 Schemas and SHA-256

- **Schemas (2.1):** shared data formats are described once in TS with the builders in `src/ai/schemaGen.ts`. One descriptor gives a committed JSON Schema in `schemas/` (for Python) and a TS validator (`validate(bundle, defName, value)`). After changing a descriptor run `npm run schema:gen`; `tests/mlee/unit/schemas.test.ts` fails while a committed file is stale. Validate against `#/$defs/<name>` (for example `artifact.v1.json#/$defs/manifest`). Only the JSON Schema subset the TS validator implements can be expressed, so they agree; array-length rules are checked by the evaluators (2.3).
- **Artifact format:** `schemas/artifact.v1.json` = `manifest` (model id, semver version, kind, exact input field order, outputs, model API version, payload SHA-256, cost estimate, dataset/commit, metrics) and a `payload` union with one format per model kind. Python `jsonschema` 4.26 is already installed globally and agreed with the TS validator on 24 cases (one-off check, files deleted).
- **SHA-256:** `src/ai/registry/sha256.ts`, synchronous pure TS (Web Crypto is async and not everywhere). Matches NIST vectors and Node `crypto`, including non-ASCII and lone surrogates.

### 2.2 Model registry

- **Registry:** `src/ai/registry/ModelRegistry.ts`. `load(modelSet)` reads `index.json`, then checks each model in order: manifest schema → `modelApi` → feature schema (name, version, exact field order) → payload SHA-256 → manifest `costOps` ≤ budget → payload schema and kind → evaluator builds, sizes match, its own cost ≤ budget. A failure logs one line, leaves that model out and the rest of the set still loads. `load` never rejects; a newer `load` supersedes an older one in flight. `get(id)` returns the evaluator or `null` (caller uses its fallback); call it once at run start. Statuses and reasons: `report`, `summary()` (shown in the `?aiDebug=1` panel).
- **Watchdog:** only when the host passes a `clock` (browser). `get()` then returns timed evaluators; `endRun()` (called by `MleeRuntime.prepareRun` from the second run on) disables any model averaging over its `MLEE.budgets[kind].micros` with ≥ 20 calls, from the next run on, for the rest of the session. A held reference keeps working, so a run never changes mid-way. Headless runs pass no clock and stay deterministic.
- **Sources:** `src/game/mlee/BrowserArtifactSource.ts` (fetch of `models/` next to the build, 5 s timeout, `no-cache`), `headless/FsArtifactSource.ts` (folder, never reads outside the root), `src/ai/registry/MemoryArtifactSource.ts` (tests). All refuse paths other than `index.json` or safe lowercase relative `*.json` paths (`isSafeArtifactPath`).
- **Index:** `public/models/index.json` (empty set list, copied to `dist/models/`). Format `schemas/artifact.v1.json#/$defs/index`: `{ formatVersion: 1, sets: { <setId>: { models: [{ modelId, manifest, payload }] } } }`.
- **Not wired into the game yet** (deliberate: `Session.ts` is shared with the winter work). `Session.mlee` is still `new MleeRuntime()` with no registry, so the panel shows `none loaded (rule fallbacks)`. Wiring needs: a `ModelRegistry` with `BrowserArtifactSource`, `PlatformService.log`, `performance.now` as clock. The model API version defaults to `MODEL_API_VERSION`, so no game version is needed.
- Tests: `tests/mlee/unit/registry.test.ts` and `registryHosts.test.ts` (34), helpers in `tests/mlee/helpers/artifacts.ts`. Covered: every rejection reason with the rest of the set still loading, check order (version and feature failures never read the payload), superseded loads, Property 5 (any one-character payload change is caught; invalid manifest fields never load), watchdog, both sources, runtime wiring. Full suite 389 passed + 2 skipped; `src`, `headless` and `tests/mlee` type-check clean; build and size check pass (`dist/models/index.json` 39 B).

### 2.3 Evaluators

- **Where:** `src/ai/registry/evaluators/`, one factory per kind, gathered in `DEFAULT_FACTORIES` (`index.ts`); pass it to `ModelRegistry` as `factories`. A factory runs once at load, checks what JSON Schema can't (array lengths, sorted points, symmetric positive definite covariance, child order) and throws `PayloadShapeError` (registry status `evaluator-error`). `evaluate` uses only buffers allocated by the factory; maths in float64, output to the caller's `Float32Array`. `costOps` is recomputed from the payload.
- **Formats followed:** gmm = scikit-learn `GaussianMixture` (`precisions_cholesky_`, diag or full upper-triangular), output `predict_proba`. kmeans = softmax(−‖x − c‖² / T). trees = XGBoost rule (`x < threshold` goes left, NaN takes `defaultLeft`, thresholds rounded to float32; children must come after their parent). calibration = piecewise-linear, clamped, NaN passes through. mlp = PyTorch `nn.Linear` layout (row-major out × in), linear/tanh/relu; `maskedArgmax` (ties go to the lowest index, −1 when all are masked).
- **linear-ts:** `createPosterior()` per run (allocates; call at run start). `sampleScores(x, rng, out)` draws θᵀx directly from N(μᵀx, xᵀΣx), which is exactly the score distribution when θ ~ N(μ, Σ), so it costs one normal per arm and no Cholesky per decision. `sampleTheta` (Cholesky) is there for debugging and tests. `update(arm, x, r)` is the Sherman–Morrison covariance update; non-finite rewards are ignored. Normals are Box–Muller with 2 uniforms each and no cached spare, so the draws per call are fixed (2 per arm). `isLinearTs(ev)` narrows a registry evaluator. The registry's timed wrapper now inherits from the evaluator so these extras stay reachable (only `evaluate` is timed).
- **Fixtures:** `tests/fixtures/mlee/models/` holds one artifact per kind, `index.json` (set `fixtures`) and `expected.json`. All are written by `make_fixtures.py` (numpy, torch; deterministic), which computes the reference outputs independently of the TS code: GMM from explicit densities (inverse covariance, slogdet), MLP with `torch.nn.Linear`, the linear-ts posterior in precision form. Re-run it after changing a fixture. Files are written as bytes, so the SHA-256 holds on any OS.
- **Tests:** `tests/mlee/unit/evaluators.test.ts` (33): reference outputs for all six kinds, registry end to end through `FsArtifactSource`, hand-computed cases, every shape rejection, NaN and float32 split behaviour, posterior vs numpy (1e-9), sample mean and covariance of `sampleTheta` and `sampleScores`, fixed draw counts, stability over 5000 updates, no allocation syntax in per-call code, and `costOps` within budget at realistic sizes (GMM 16 features × 6 full components 1778, trees 200 × depth 6 = 1402, MLP 24-64-64-8 = 6464, linear-ts 8 × 8 = 960). Full suite 423 passed + 8 skipped (6 of the skips are winter's opening audit); type-check, build and size check (0.65 MB) pass.

### 3 Checkpoint – P0 foundation

- **Gates (on master with winter P0/P1 merged):** `npx tsc --noEmit` and the `src` + `headless` + `tests/mlee` type-check clean; `npm run test` 452 passed + 8 skipped; parity (12 goldens) and boundary tests pass; `npm run build` OK; `npm run check:size` 0.65 MB. 2.4 (optional registry property tests) was not done.
- **Browser smoke test (headless Edge over CDP, dev build):** each case started through the real TitleScene method and played about 4 s with no console errors. Default normal run: `disabled`, no hook calls. `?ai=observe` normal: only the observe hook runs. `?ai=adaptive` normal: all three hooks run and all gameplay flags are on. `?ai=adaptive` daily and duel: lowered to `observe (competitive)`, no gameplay flags, no encounter or tactic calls. The `?aiDebug=1` panel showed the right first line each time.
- **Dev server ports:** the RUN SDK multiplayer plugin opens a helper on port 9001. During this checkpoint winter's dev server held it, so the smoke test used a temporary Vite config on 9002. Resolved since: winter moved its helper to 9003 (Vite 5192), so MLEE uses plain `npx vite --port 5191` with the default 9001 and needs no custom config.
- **Docs:** `docs/mlee/ARCHITECTURE.md` started (layers and boundary, contracts, run config, hooks and frame flow, parity, schemas, registry, evaluators, open items, test map). Later phases extend it.
- **TitleScene encoding (found here, fixed by winter):** `src/scenes/TitleScene.ts` had a UTF-8 BOM and 18 double-encoded characters since commit `60ad4e7` (feat(duel): PartyServer WebSocket transport), visible as text like `Waiting for a rivalâ€¦`. The winter agent fixes it in its own branch (PR #30). MLEE leaves TitleScene encoding to that PR.
- **Play-check:** the user played normal, daily and duel runs; everything worked as before.
- **Still open:** registry wiring in `Session.ts` (deferred to P5). The game-version question was settled by the model API version (see "Model API version").

### 4.1 ML lab setup

- **Project:** `ml/` is a uv project: `pyproject.toml`, `uv.lock`, `.python-version` (3.12), `README.md`, package `ml/src/mlee/` (`cli.py`, `doctor.py`, `paths.py`), tests in `ml/tests/`. `requires-python = "==3.12.*"`; uv uses the installed `D:\Python\Installation\Python10\python.exe` (3.12.2). Setup: `cd ml; uv sync --all-extras; uv run mlee doctor --require-cuda; uv run pytest`.
- **Dependencies:** base = numpy, pandas, pyarrow, scikit-learn, xgboost, jsonschema, pyyaml, mlflow, matplotlib; extras `rl`, `evo`, `lore` as in the design; `dev` group = pytest, Hypothesis. Locked (2027-01-01): numpy 2.5.5, pandas 3.1.2, scikit-learn 1.10.0, xgboost 3.5.0, mlflow 3.19.0, torch 2.14.1+cu126, gymnasium 1.4.0, SB3 2.9.2, ribs 0.12.2, transformers 5.27.1, peft 0.22.0. All extras installed take 4.8 GB in `ml/.venv` (42k files).
- **PyTorch on the GTX 1050:** only the CUDA 12.6 builds have Pascal (sm_61) kernels, and PyTorch 2.14 is the last release that publishes them (2.15+ is CUDA 13 only). So torch is pinned `>=2.14,<2.15` from `https://download.pytorch.org/whl/cu126` via `[tool.uv.sources]` (Windows and Linux; macOS takes PyPI). Verified: arch list includes `sm_61`, 4096² matmul 276 ms on the GPU vs 727 ms on the CPU, max relative error 2.8e-6. Never raise the bound without a new plan for the GPU (build from source, or CPU-only).
- **Resolver gotcha:** `ribs` needs numba; old numba releases declare no numpy upper bound, so the resolver picked numba 0.53 (sdist, Python < 3.10) to keep numpy 2.6. Fixed with `numba>=0.61` in `evo` (numpy resolves to 2.5.5).
- **CLI:** `mlee doctor [--require-cuda]` reports Python, base packages, each extra, the repository paths (root found by walking up to `package.json` + `schemas/artifact.v1.json`, override `MLEE_REPO_ROOT`) and a GPU-vs-CPU matmul, which catches "no kernel image" errors that `torch.cuda.is_available()` misses. `mlee export` and `mlee promote` exit 2 with "arrives in task 4.3". `python -m mlee` also works.
- **`.gitignore` (shared, user-approved):** added `ml/.venv/`, `ml/data/`, `ml/artifacts/`, `ml/mlruns/`, `__pycache__/`, `.pytest_cache/`, `.hypothesis/`. Note the existing global `*.txt` rule also ignores any `requirements.txt`; the lab uses `uv.lock` instead.
- **Vite excludes `ml/` (shared `vite.config.ts`, approved by the user and the winter agent):** a dev server started before the venv existed reached 47k handles and 550 MB once `ml/.venv` (42k files, 4.7k folders, 32 `.html` files) appeared. Added `server.watch.ignored: ['**/ml/**']` and `optimizeDeps.entries: ['index.html']` (the only HTML entry in the repo). The winter worktree detection (Vite 5192 strict, helper 9003) and the default 9001 helper are unchanged; resolving the config from a folder named `game-snow` still gives port 5192 strict. Fresh dev server on 5191/9001: 789 handles, 138 MB, ready in 1.5 s, a normal run starts with no console errors.
- **Tests:** `ml/tests/test_setup.py` (11): repo root and override, CLI help and required command, placeholder commands, doctor pass and fail paths, `python -m mlee`. TS side unchanged: 465 passed + 8 skipped, build and size check pass.

### 4.2 Experiment tracking

- **Configs (`ml/src/mlee/config.py`):** one YAML per run in `ml/configs/`.
  - Keys: `experiment`, `seed`, and optionally `run_name`, `dataset` (manifest path, relative to `ml/`), `params` and `tags`.
  - Strict: unknown or duplicate keys, `seed: true` or a seed outside 0..2^32-1, dates, NaN, dotted param keys and reserved tag prefixes (`mlee.`, `mlflow.`) are `ConfigError`s. Only safe YAML is accepted.
  - `content_hash()` is the SHA-256 of sorted compact JSON, so key order and comments don't change it.
  - Params are flattened to dotted names for MLflow, with a 6000-character limit per value.
- **Seeding (`seeding.py`):** `seed_everything(seed)` seeds `random`, NumPy's global generator and PyTorch (CPU and CUDA). It also sets `CUBLAS_WORKSPACE_CONFIG`, deterministic algorithms (warn only) and cuDNN deterministic. These settings are process-wide and stay on after the run. `derive_seed(seed, name)` is the first 4 bytes of SHA-256(`"{seed}:{name}"`), little-endian; golden values are in the tests. Prefer `run.sub_seed("model")` and `run.rng("split")` over global state.
- **Tracking (`tracking.py`):** `with tracked_run(cfg) as run:` seeds, starts an MLflow run and records:
  - the params, plus tags `mlee.seed`, `mlee.config.sha256`, `mlee.config.file`, `mlee.git.commit`, `mlee.git.dirty`, `mlee.deterministic`, `mlee.python` and `mlee.pkg.*`;
  - `mlee.dataset.path` and `mlee.dataset.sha256` (of the manifest file bytes) when a dataset is set;
  - the artifacts `config/<file>.yaml`, `config/config.resolved.json` and `dataset/manifest.json`.

  A missing manifest fails before any run is created, and an exception marks the run `FAILED`. The run offers `log_metrics`, `log_artifact` and `log_json` (sorted, indented). `run.tensorboard_dir()` and `tensorboard_writer()` log under `ml/mlruns/tensorboard/<experiment>/<run_id>/`, and the event files are copied into the run artifacts at the end. MLflow is imported lazily, so `mlee --help` stays fast.
- **Storage decision:** MLflow 3.19 raises an error on the folder-based file store (`./mlruns`) unless `MLFLOW_ALLOW_FILE_STORE=true`, and its default is now `sqlite:///mlflow.db`. So the lab uses SQLite at `ml/mlruns/mlflow.db`, with experiment artifact locations `ml/mlruns/artifacts/<experiment>`, and needs no server.
  - UI: `cd ml; uv run mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db`. Checked once: the smoke run showed up through the UI's REST API, then the store was deleted.
  - Creating a new store takes about 10 s (schema migrations).
- **Tests:**
  - `ml/tests/test_config.py` (37): every committed config loads, 21 invalid-config cases, flattening, hash invariance, `derive_seed` golden values and a Hypothesis property, reproducible global draws for random/NumPy/torch.
  - `test_tracking.py` (6): the smoke K-Means run done twice with the same seed gives equal metrics, plus all tags and artifacts, the dataset hash, a missing dataset, `FAILED` status, TensorBoard events kept, and git outside a repo.
  - Lab total: 54 passed in about 70 s, mostly MLflow store creation and imports.

### 4.3 Artifact export

- **Package `ml/src/mlee/export/`:**
  - `canonical.py`: RFC 8785. Keys are sorted by UTF-16 code units, and numbers use the ECMAScript `Number::toString` form built from Python's shortest `repr`. Strings are escaped like `JSON.stringify`, including lone surrogates as `\udxxx`. NaN and infinities are rejected, and so are integers with no exact float64 value. numpy scalars are handled (`np.float64` subclasses float, but its repr is `np.float64(...)`; that was a real bug, caught by a test).
  - `payloads.py`: `gmm_payload` (all four covariance types: spherical stored as diag, tied as full), `kmeans_payload(model, temperature)`, `xgboost_payload` (JSON model: leaf values in `split_conditions`, `base_score` like `"[5E-1]"` turned into a logit for logistic objectives, numeric splits and one output only), `isotonic_payload` (requires `out_of_bounds="clip"`), `mlp_payload` (`nn.Sequential` of Linear plus Tanh/ReLU/Identity, Dropout skipped), `linear_ts_payload` (symmetrises the covariances exactly). Optional `StandardScaler`.
  - `reference.py`: numpy float64 evaluators that mirror the TS ones, including the same shape checks.
  - `cost.py`: the TS cost formulas and a copy of the budgets; a test parses `src/data/mlee.ts` to keep them equal.
  - `artifact.py`: `build_artifact`, `Artifact.write` / `log_to(run)`, `verify_artifact_dir`, `render_model_card`.
  - `promote.py`, `runs.py`, `examples.py`. Also `mlee/schemas.py` (jsonschema 2020-12 validation of `schemas/*.json#/$defs/<def>`).
- **Artifact folder:**
  - `payload.json` is canonical bytes with no trailing newline; the SHA-256 covers exactly these bytes.
  - `manifest.json` is sorted, indented JSON (not hashed).
  - `golden.json` (canonical) holds float32 inputs and the reference outputs, with NaN stored as null, plus `payloadSha256` and a tolerance of 1e-6.
  - `MODEL_CARD.md` covers purpose, intended use, data, metrics (also by subgroup), limits, the training run and params, and a verification note.
- **`build_artifact` checks:** payload schema, then shape rules, input/output sizes and linear-ts outputs equal to the arms. Then cost ≤ budget, payload ≤ 512 KB, the library predictions reproduced within `library_tolerance`, and the manifest schema. Defaults: `commit` from git (with `-dirty` when the tree has changes), `modelApi` from the schema default (the game's `MODEL_API_VERSION`), `dataset` from the run's manifest folder name.
- **CLI:**
  - `mlee export <run-id>` downloads the run's `artifact/` folder, verifies it and writes it to `ml/artifacts/<id>/<version>/`. The same content is accepted again; different content needs `--force`.
  - `mlee verify <folders>`.
  - `mlee promote <folder> --set <id> [--dry-run]`:
    - verifies the artifact, then writes `public/models/<id>/<version>/{manifest,payload}.json`;
    - replaces the set's entry for that model, writes `index.json` (sorted, indented) and copies the card to `ml/model_cards/<id>.md`;
    - published versions are immutable (different bytes for the same version are refused);
    - `public/models/` total must stay ≤ 300 KB;
    - files no set references are listed, never deleted.
- **Fixtures:**
  - `tests/fixtures/mlee/models/make_fixtures.py` now writes through `build_artifact`. It checks the hand cost formulas and the independent numpy/torch references against the exporter. Payload values and `expected.json` are unchanged; the files are now canonical payloads and indented manifests.
  - `tests/fixtures/mlee/exported/make_exported.py` trains the examples (configs/export-examples.yaml, seed 4300) and promotes them into that folder (set `examples`, 7 models, 42 KB of manifests and payloads, plus a `golden.json` per model).
  - `tests/fixtures/mlee/canonical/make_cases.py` writes `cases.json` (740 numbers as float64 bit patterns plus text; 7 documents with SHA-256).
  - All are run from `ml/` with `uv run python ../tests/fixtures/...`.
- **Windows gotcha:** MLflow keeps the SQLite file open until the process exits, so `TemporaryDirectory()` cleanup fails. `make_exported.py` uses `ignore_cleanup_errors=True`.
- **Tests:**
  - TS: `canonicalJson.test.ts` (10) and `exportedModels.test.ts` (2). Worst golden error is 1.1e-7, from rounding the outputs to float32; the cost the game computes equals the manifest's for every model.
  - Python: `ml/tests/test_export.py` (76), covering:
    - canonical JSON (JS-form cases, rejections, two Hypothesis properties, the shared cases);
    - budgets equal to `mlee.ts`;
    - each payload builder against the library's predictions, plus the unsupported cases;
    - every `build_artifact` rejection, the cost and size limits, write/verify and 9 kinds of tampering;
    - promote (files, index, card, idempotence, immutability, unreferenced files, dry run, budget, set id), the CLI;
    - `mlee export` via a tracked run;
    - the examples are byte-identical across two runs and equal to the committed fixtures.
  - Lab total 128 passed (about 30 s); TS 487 passed + 8 skipped; type-check, build and size check (0.65 MB) pass.
- **Fixture hash test:** comparing fresh examples with the committed fixture hashes depends on the exact library versions and possibly the CPU (BLAS, PyTorch kernels). If it fails after a lock update or on another machine, regenerate with `make_exported.py` and check the TS test still passes.

### Model API version (replaces minGameVersion)

- **Why:** the manifest's `minGameVersion` had no usable number to compare against. `package.json` stays at 1.0.0. RUN release numbers are assigned by `rundot deploy` after the build, so the build and the headless runner can't know them.
- **What:** `MODEL_API_VERSION` in `src/ai/contracts.ts` (now `'1.0.0'`) is the version of the contract between exported models and the game. It is independent of `package.json` and RUN releases.
  - The manifest field is now `modelApi`: the value the artifact was exported for.
  - The registry loads a model when the major versions are equal and the artifact's is not newer (`isModelApiCompatible`).
  - The problem code `game-version` is now `model-api`.
  - The `ModelRegistry` option `gameVersion` is gone; `modelApi` is optional and defaults to `MODEL_API_VERSION`, for tests.
- **Bump rules** (by hand, in the same commit as the change):
  - major: the game changes what existing models mean; every older model is rejected and must be re-exported;
  - minor: the game adds something new models may use; older models still load;
  - patch: no change in results.

  Feature schema changes need no bump, because the registry already requires the exact descriptor.
- **Python gets the same value:** `schemas/artifact.v1.json` publishes it as the `default` of `manifest.modelApi`. `schemaGen` gained a `default` annotation on string schemas; the TS validator ignores it. `mlee.export.artifact.model_api_version()` reads it, and `build_artifact` writes it. `build_artifact` and `verify_artifact_dir` refuse incompatible values, so `mlee promote` can't ship a model the game would reject. A pytest checks the schema default equals the constant in `contracts.ts`, and `schemas.test.ts` checks the committed schema is current.
- **Changed (PR #35):** contracts, `artifactSchema.ts`, `schemaGen.ts`, `ModelRegistry.ts`, `types.ts`, the regenerated schema and every fixture manifest (the field rename only; payloads and hashes are unchanged). Also the TS and Python tests, the specs (requirements 2.2, design, tasks) and the docs. TS 492 passed + 8 skipped; lab 135 passed; build and size check pass.

### 5 Checkpoint – ML lab foundations

- **Gates (master at `c261da2`, with winter's work merged):**
  - `uv lock --check` is clean and `uv sync --all-extras --locked` installs;
  - `uv run pytest` 136 passed;
  - `npx tsc --noEmit` and the `src` + `headless` + `tests/mlee` type-check are clean;
  - `npm run test` 492 passed + 8 skipped;
  - `npm run build` OK; `npm run check:size` 0.65 MB.
- **Docs:** `docs/mlee/TRAINING.md`: the workflow picture, setup (Python 3.12, lock, extras, GPU pin), experiments (config, `tracked_run`, what is logged, seeds, git state, storage, reproducibility limits), export (artifact files, payload builders, checks, tolerances, model API), shipping, a worked example, the Python/TS cross-checks with regeneration commands, what comes next, and troubleshooting. `ml/README.md` points to it.
- **Worked example:** `ml/examples/train_gmm.py` with `ml/configs/example-gmm.yaml`: a GMM on 600 synthetic players (3 made-up styles, 4 features), a seeded split, held-out BIC and log-likelihood, and an export that must reproduce `predict_proba` (tolerance 1e-9).
  - `ml/tests/test_training_example.py` runs train → `mlee export` → `mlee verify` → promote dry run with a temporary store and models folder.
  - Also run by hand with the literal doc commands against the default store: all worked and `public/models/index.json` was unchanged. The store and artifacts were deleted afterwards.
- **Timings (Windows, GTX 1050 machine):** the first import of scikit-learn after install took 25 s, which is a cold-cache or virus-scan effect; warm it takes 2.9 s. Warm timings: training run 16.5 s (mostly PyTorch import via `seed_everything` and MLflow), `mlee export` 5.5 s, `mlee verify` 0.7 s, `mlee doctor` 7.3 s. The full lab suite takes 30–150 s depending on cache state.
- **Known limit (task 5):** `mlee.git.dirty` ignores untracked files (otherwise `.config.kiro` would mark every run dirty). Commit a new training script before the run you want to keep; TRAINING.md says so.

### 6.1 Damage families and the ability table

- **Families (`src/data/damageFamilies.ts`):** `DAMAGE_FAMILIES = [physical, venom, flame, frost, shock]`; `FAMILY.<id>` is the numeric code (the index); `FAMILY_COUNT` 5; `MAX_RESIST` 0.6; `FAMILY_COLOURS` (white, green `0x7dd66b`, orange `0xff8a3d`, cyan `0x7fe3ff`, yellow `0xffe14d`); `isDamageFamily`, `familyName`. Append only, never reorder (winter contract, pinned by a test).
- **Families of existing content:** blob_spit venom, extra_eye shock, fangs / tentacle / bat_wings / ribcage physical, swamp_gut venom; mutations beholder_gaze shock, werewolf_frenzy physical, bone_storm physical, bog_kraken venom. `BodyPartDef.family` and `MutationRecipe.family` are required fields.
- **Ability table (`src/data/abilities.ts`):** `abilityTable(config)` (cached per config object, so configs must not be mutated after load). Part sources stay at their `config.bodyParts` index, as the queue already used; mutation sources are `bodyParts.length + mutation index`, replacing the shared 255; `NO_SOURCE = 255`; at most 255 abilities. `partSource`, `mutationSource`, `byId`, `familyOf(source)` (physical for unknown). Indices shift when content is added, so persisted records must also store the ability id.
- **Resistance in config:** optional `EnemyType.resist: Partial<Record<DamageFamily, number>>`; no shipped enemy has one.
- **Validator:** missing or unknown family on parts and mutations, a mutation id equal to a part id, more than 255 abilities, an enemy resistance with an unknown family or outside [0, 0.6] (NaN and strings too). The "every family reachable" check (Req 3.3) comes with the flame and frost content in 6.3 and 6.4.
- **No Sim change in 6.1:** the queue, `DamageSystem` and abilities still use the old `push(enemyId, amount, source)` (6.2 changes them). Nothing in `src` reads `damage.source` yet, so changing mutation sources in 6.2 is parity-safe.
- **Docs:** `docs/mlee/ARCHITECTURE.md` "Damage families": ids and codes, colours, source conventions, resistance in config and at run time, validation.
- **Tests:** `tests/mlee/unit/damageFamilies.test.ts` (14). Full suite 506 passed + 8 skipped, parity unchanged; type-check, build and size check (0.65 MB) pass.

### 6.2 Family and source through damage resolution

- **Damage queue:** `DamageQueue.family` (Uint8Array), `push(enemyId, amount, source = NO_SOURCE, family = physical)`.
  - Parts push `partIndex` with `ctx.abilities.familyOf(partIndex)`: Bat Wings, Ribcage, Swamp Gut, Tentacle ×2.
  - `ProjectileSystem` derives the family from the projectile's source.
  - Mutations compute their source once per tick through `beholderSource`, `werewolfSource` and `bogKrakenSource` (`ctx.abilities.sourceOf(ABILITY_ID)`). These replace the removed `*_DAMAGE_SOURCE = 255` constants.
  - Bone Storm shards now carry Bone Storm's source instead of Ribcage's part index; the dead `ribIdx` was removed.
- **Context and stores:**
  - `SimContext.abilities = abilityTable(state.config)`.
  - `AbilityTable.sourceOf(id)`; `byId` also finds mutations by `abilityId`.
  - `EnemyStore`: `resist` (cap × 5), `variant`, `spawnedAt`, all zeroed in `alloc()`. `spawnEnemy` copies `type.resist`, sets `spawnedAt` and records the spawn.
  - `ProjectileStore`: `variant`. For enemy projectiles, `ability` now holds the shooter's type; the witch sets both.
- **DamageSystem:** `amount = q.amount × (resist > 0 ? 1 − min(resist, 0.6) : 1) × viewBoost`. The `: 1` branch keeps the float arithmetic bit-identical, so parity holds. It emits `enemyHit(id, amount, family, source)` and records damage taken and deaths (lifetime = elapsed − spawnedAt). Nothing in `src` consumes `enemyHit`.
- **`damagePlayer(state, amount, sourceType = -1, sourceVariant = 0)`:** records the amount after the view boost.
  - `ContactSystem` passes the hardest-hitting touching enemy, the boss slam passes the boss, and enemy projectiles pass the shooter.
  - Two-argument calls still compile, as the winter agent needed.
- **Pressure (`src/ai/evolution/pressure.ts`):** `MAX_VARIANTS = 4`; per slot (type × 4 + variant): `spawns`, `deaths`, `lifetime`, `damageTaken[slot × 5 + family]`, `damageToPlayer`, plus `otherDamageToPlayer`. `reset(enabled)` runs in `resetRunAiState` with `enabled = mode !== 'disabled'`. Out-of-range slots are ignored and nothing allocates.
- **Classic tests updated (MLEE-owned expectations only):**
  - `tests/unit/mutations.test.ts` and `mutationsV2.test.ts`: per-mutation sources and families; Bone Storm's shard source.
  - `tests/unit/combat.test.ts`: the `enemyHit` payload now includes family and source.
- **Tests:** `tests/mlee/unit/damageAttribution.test.ts` (10):
  - queue defaults; resistance per family, the cap, the order with the view boost; exact no-resistance arithmetic; the `enemyHit` payload;
  - `spawnEnemy` resistances, slot reuse, spawn time; the `PressureAccumulator` rules; disabled vs observe;
  - player-damage attribution (direct, witch projectile, none);
  - a 40 s observe run with every part at level 5 and every mutation. All 11 abilities hit, every hit's family matches its source, deaths equal `stats.kills`, damage taken equals `stats.damageDealt`, and player damage equals the `playerHurt` total.
  - Full suite 516 passed + 8 skipped; parity goldens unchanged (set `p0`); type-checks, build and size check (0.65 MB) pass.

### 6.3 Flame content: Ember Lung, burn, Hellmaw

- **Ember Lung** (`ember_lung`, aoe, flame, not a starter, all rarities, anchor x −11 y 4):
  - Every `cooldown` s it breathes a cone along Auto_Aim. `inCone` counts a body when its edge is within `range + radius` and the centre angle, widened by the body's angular size, is within half of `spread`.
  - It hits for `damage` and burns for `duration` s at `damage × EMBER_BURN_DPS_PER_DAMAGE` (0.5) per second.
  - Levels (damage / cd / range / spread° / burn s): 8/2.2/150/50/2.0 → 9/2.2/165/56/2.0 → 10/2.0/180/62/2.5 → 11/2.0/195/68/2.5 → 12/1.8/215/75/3.0; rare bonus +15 range.
  - Cone view for rendering: `emberLungCone(ctx, partIndex)`, in data slots 0–3.
- **Burn (`src/sim/systems/BurnSystem.ts`):**
  - `applyBurn(state, id, dps, sec, source)`: one burn per enemy; keeps the longer time and the stronger dps with its source. A fresh burn ticks first after 0.5 s.
  - `burnSystem` sits in Sim between `mutationAbilitySystem` and `projectileSystem` ("8c"). It queues `dps × 0.5` with the burn's source and family, and does nothing after the run ends.
  - New stores: `EnemyStore.burnTimer`, `burnDps`, `burnTick`, `burnSource`; `ProjectileStore.burnDps`, `burnSec`, `burnSource`. All are zeroed in `alloc()`.
- **Hellmaw** (`hellmaw`, flame; Ember Lung 3 + Fangs 2; consumes Fangs' sprite; `spriteKey: mutation_hellmaw`):
  - Its runtime runs after AbilitySystem in the same step and marks fang darts that aren't burning yet with `HELLMAW_BURN_DPS` 6 × damage stat for `HELLMAW_BURN_SEC` 2.5, with Hellmaw's source.
  - `ProjectileSystem` applies the burn on hit; the dart's own hit stays Fangs' physical.
  - Fangs' code is unchanged (the same pattern as Werewolf Frenzy reading Bat Wings). `hellmawIgnitedCount` and `resetHellmaw` are registered in MutationAbilitySystem.
- **Art:** placeholder until 6.5. The textures code falls back to the generic blob for the unknown part and mutation keys, and the cone and burn have no visuals yet. `describe.ts` text is generic (e.g. "+0.5 s duration").
- **Parity until 6.6** (still how `p0` replays): `tests/mlee/helpers/scripted.ts` has `P1_CONTENT` (ember_lung, rime_gland, hellmaw, glacier_ribs) and `goldenConfig(set)`. `p0` = GAME_CONFIG without P1 content; other sets = the full config. `runScripted` defaults to `goldenConfig()`, and the recorder passes `goldenConfig(set)`. All `p0` goldens (disabled, observe, adaptive) still match, which also proves the burn system and the new fields don't change old content.
- **Browser check** (headless Edge, dev build, observe, Ember Lung 5 + Fangs 2 + Hellmaw granted over CDP, 61 s): no console errors; damage by family physical 370, venom 420, flame 183; burning enemies seen.
- **Balance note:** the cone is short range (150–215). With an idle player few enemies are in range, and early enemies die before burns finish. Revisit at the P1 play-check if it feels weak.
- **Tests:** `tests/mlee/unit/flameContent.test.ts` (13): data and five distinct levels; `inCone` geometry; the breath (only the cone, flame, Ember Lung source, burn values, damage stat, cooldown); burn refresh rules, ticks, end and slot reuse; Hellmaw eligibility, dart marking (once), a hit burning with Hellmaw's source while the dart stays physical, no burn without Hellmaw. `damageFamilies.test.ts` gained the two new families. Full suite 529 passed + 8 skipped; type-checks, build and size check (0.66 MB) pass.
- **User play-check (after 6.3):** the Ember Lung card shows the generic purple blob icon, and there's no visible cone or burn while enemies visibly lose hp. Both are as planned: the art and effects are task 6.5. The user chose to wait for 6.5 to test the visuals.

### 6.4 Frost content: Rime Gland, chill, Glacier Ribs

- **Rime Gland** (`rime_gland`, aoe, frost, not a starter, all rarities, anchor x 11 y 4, mirroring Ember Lung):
  - Every `cooldown` s a nova around the player hits every enemy whose body is within `radius` for `damage` and chills it (`slow` for `duration` s).
  - Levels (damage / cd / radius / slow / chill s): 6/3.2/110/0.30/1.5 → 7/3.2/125/0.35/1.5 → 8/3.0/140/0.40/1.8 → 9/3.0/155/0.45/1.8 → 10/2.8/175/0.50/2.2; rare bonus +15 radius.
  - View for rendering: `rimeGlandNova(ctx, partIndex)`.
- **Chill:** `chill(ctx, id, slow, sec)` in `rimeGland.ts` uses the existing `slowAmt`/`slowTimer` (stronger slow, longer time), so every behaviour already honours it. There is no separate frost marker yet; 6.5 may add one if the chill needs its own look apart from Swamp Gut's slow.
- **Glacier Ribs** (`glacier_ribs`, frost; Rime Gland 3 + Ribcage 2; consumes Ribcage's sprite; `spriteKey: mutation_glacier_ribs`):
  - Every 0.8 s it drops a shard at each Ribcage bone (`ribcageBonePositions`; Ribcage's code is unchanged).
  - A shard lasts 2.4 s. Every 0.5 s each live shard hits enemies touching it (radius 20) for 4 × damage stat, as frost with Glacier Ribs' source, and chills them (0.35 for 0.6 s).
  - It keeps a fixed ring of 32 shards, the oldest replaced first. `glacierShards(ctx, out)` is for rendering; `glacierDroppedCount`; `resetGlacierRibs` is registered.
- **Validator (Req 3.3, v2):** every family must be dealt by a starter or offered part, or by a mutation whose parts exist. The shipped config passes; removing the frost content reports "no body part or mutation deals damage family 'frost'".
- **Parity:** `P1_CONTENT` already listed the frost ids, so the `p0` goldens still replay unchanged with the P1 content removed.
- **Browser check** (headless Edge, dev build, observe, Rime Gland 5 + Ribcage 3 + Glacier Ribs plus the flame set, enemies moved next to the player over CDP, 45 s): no console errors; damage by family physical 308, venom 330, flame 302, frost 72; up to 5 enemies chilled at once.
- **Tests:** `tests/mlee/unit/frostContent.test.ts` (9): data and distinct levels; what the nova hits, for how much and with which family and source; the chill rule and it wearing off; Glacier Ribs eligibility; shard drops per bone, expiry and the cap; shard hits and chill; nothing without Ribcage. `damageFamilies.test.ts` covers the new families and the reachability check. The attribution test now sees all 15 abilities. Full suite 538 passed + 8 skipped; type-checks, build and size check (0.66 MB) pass.

### 6.5 Family visuals

- **Art (`src/render/textures.ts`):**
  - `ember_lung`: an 8×8 ember in yellow, orange and dark red.
  - `rime_gland`: an 8×8 ice crystal in white, cyan and deep blue.
  - `mutation_hellmaw`: a 12×12 burning maw with fangs.
  - `mutation_glacier_ribs`: a 12×12 frosted ribcage with crystals.

  Icons are baked from the same grids. No existing texture key changed, and no `winter`-prefixed keys were used.
- **Enemies (`src/render/EntityRenderer.ts`):**
  - The hit flash uses `FAMILY_COLOURS` by `EnemyStore.hitFamily`, which DamageSystem sets for presentation only.
  - Burning: tint `0xffa070` plus an additive flickering flame (new `statusGlow` pool).
  - Chilled (`slowTimer > 0` and last hit frost): tint `0xa8ecff`.
  - Rune ring (a `runes` Graphics object): the dominant family with resistance ≥ 0.05, thickness and alpha scaled by resist / 0.6, 6 spinning ticks.
  - Player projectiles with a burn (Hellmaw) are tinted `0xff9a3d`.
- **Effects (`src/render/AbilityVisuals.ts`):**
  - Ember cone: 3 additive wedge layers (orange, amber, yellow) that grow over the first 30% of the 0.3 s visual and wobble, plus drifting embers.
  - Rime nova: a cyan fill, an expanding double ring and 10 crystal spikes.
  - Glacier shards: cyan and blue diamonds with a white outline that fade in and out.
- **Sound:**
  - New `EventType.abilityFired = 20` (a = source, b = family), emitted by Ember Lung and Rime Gland when they fire.
  - `JuiceSystem` plays `SFX.flame` (a low filtered-noise whoosh plus a falling sawtooth) or `SFX.frost` (two rising triangle notes plus a thin hiss), limited to one per 120 ms.
- **Upgrade cards (`src/scenes/UpgradeScene.ts`):** a `· FLAME`-style tag after the level line in the family colour, for parts and mutations.
  - `describe.ts`: `duration` reads "s burn" for flame and "s chill" for frost; `familyLabel()`.
  - Cards list at most 3 changes, so the burn line shows only when it is among the first 3.
- **Not done:** damage numbers. The game has none (the design assumed it did). Adding them for hundreds of hits per second would be a new feature; ask the user if wanted.
- **Dev URLs** (dev builds only; `src/game/devLoadout.ts`, applied in GameScene):

  | URL | What to look for |
  |---|---|
  | `?parts=ember_lung:5` | Fire icon; every ~1.8 s an orange fire cone toward the nearest enemy; hit enemies flash orange, stay orange-tinted with a flame for ~3 s and keep losing hp; whoosh sound |
  | `?parts=rime_gland:5` | Ice-crystal icon; every ~2.8 s an expanding cyan ring with spikes; enemies inside flash cyan, turn icy blue and move slower for ~2 s; glassy sound |
  | `?mutation=hellmaw` | Grants Ember Lung 3 + Fangs 2 (Fangs' sprite hidden, maw sprite shown); fang darts look orange and set what they hit burning |
  | `?mutation=glacier_ribs` | Grants Rime Gland 3 + Ribcage 2; a trail of small ice diamonds behind the orbiting bones that chills and hurts enemies stepping on them |
  | `?resist=venom:0.4,frost:0.2` | Every enemy gets a spinning rune ring in the dominant resisted family's colour (green here); venom and frost hits do less damage |
  | `?parts=ember_lung:5,rime_gland:5&mutation=hellmaw,glacier_ribs&god=1&t=200` | Everything at once in a busier part of the night, player invulnerable |

  Level-up cards show the family tag (e.g. `NEW · SHOCK`, `Lv 2 → 3 · PHYSICAL`).
- **Browser check** (headless Edge, the combined URL with `&resist=venom:0.4&t=120`): no console errors. Screenshots showed the fire cone, the frost nova ring with spikes, burning (orange) and chilled (icy) enemies, green venom rune rings, the new HUD icons (fire ember, ice crystal, maw, frosted ribs), and the level-up cards with `· SHOCK` / `· PHYSICAL` tags.
- **Tests:** `tests/mlee/unit/familyPresentation.test.ts` (6): card wording (burn, chill, unchanged for others), `familyLabel`, `hitFamily` set and cleared, `abilityFired` from both parts with the right family, `?resist=` parsing, capping and application. Rendering itself is checked by the screenshots (Phaser isn't loaded in unit tests). Full suite 544 passed + 8 skipped; type-checks, build and size check (0.67 MB) pass.
- **User play-check (after 6.5):** the dev URLs worked as described.

### 6.6 Parity baseline p1

- **Recorded:** `npm run goldens:record -- p1` wrote `tests/fixtures/mlee/golden/p1/` (12 runs + `manifest.json`, about 135 KB) from clean master `7b36b0f` (`srcChanges` empty). The recorder plays each run twice and requires identical results.
- **Sets (`tests/mlee/helpers/scripted.ts`):** `ACTIVE_GOLDEN_SET = 'p1'`; new `LEGACY_GOLDEN_SETS = ['p0']` and `PARITY_GOLDEN_SETS` (active first). `goldenConfig` is unchanged: `p0` strips `P1_CONTENT`, other sets use `GAME_CONFIG`.
- **Parity test:** replays every set with its own config (28 tests, ~25 s). It checks `manifest.set`, and its coverage check requires each P1 id (ember_lung, rime_gland, hellmaw, glacier_ribs) to be picked somewhere in `p1` and nowhere in `p0`. `hooks.test.ts` follows the active set, so it now checks `p1`.
- **What changed from p0 to p1** (same seeds and input script; picks always take offer 0):
  - Seed 1 is identical (it dies before any pick). In the other 11 runs the first pick differs at pick 0 (pick 1 for seed 777777), because the P1 parts change the offer pool.
  - P1 picks: Rime Gland in 7 runs, Ember Lung in 3 runs; Glacier Ribs (seed 777777) and Hellmaw (seed 4294967295) in the two full nights.
  - Outcomes are unchanged: the same 4 mortal runs die, both full nights reach the dawn victory and the boss. Kills change by −34 to +84 per 200 s run; full nights 1219 → 1348 (777777) and 1458 → 1067 (4294967295).
- **Sensitivity check:** a temporary burn tick of 0.51 s failed exactly the 3 `p1` runs that pick Ember Lung (seeds 3, 31337, 4294967295) and no `p0` run; reverted.
- **Gates:** full suite 558 passed + 8 skipped (+14 from the second parity set); both type-checks, build and size check (0.67 MB) pass. No `src/` changes.
- **Winter:** merged as PR #42 (`b124983`), and the winter agent has been notified. They confirmed their Phase 4 branch is based on `b124983` and that the active set is `p1`, and they will rerun their Classic opening audit themselves.

### 7 Checkpoint – P1 damage families

Run on master `b124983` with no code changes.

- **Gates:**
  - `npx tsc --noEmit` and the MLEE type-check pass. The MLEE check uses a temp `tsconfig.mleecheck.json`, deleted after: `{"extends":"./tsconfig.json","compilerOptions":{"noEmit":true,"types":["node"],"lib":["es2022","dom"]},"include":["src","headless","tests/mlee"]}`.
  - `npm run test`: 558 passed + 8 skipped, with parity `p1` and `p0` included. The skips are winter's 6 `SNOW_BASELINE` audit tests and the 2 recorders.
  - `npm run build` and `npm run check:size` (0.67 MB) pass.
  - `cd ml; uv run pytest`: 136 passed (about 4 min).
- **Automated normal night:**
  - Setup: dev build at `?god=1` in headless Edge (Vite 5191, CDP 9481), started from the title with `startRun()`, with every level-up and token menu answered by key `1`.
  - Result: it reached the 540 s dawn victory in 569 s of wall time (real-time pacing) with 50 picks and 0 console errors or exceptions.
  - Content: the run picked Ember Lung at about 2:00 and levelled it to 5, and it gained the Hellmaw, Bone Storm and Werewolf Frenzy mutations.
  - This checks stability, not feel.
- **User play-checks:** the 6.5 dev URLs were checked ("it worked fine"). A normal night played by the user is still open, and it is the only item left before task 7 is ticked.
- **Deploy:** none. There's no private deploy during the pause; ask first when resuming.
