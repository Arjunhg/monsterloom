# MLEE training guide

How models for MLEE (Monsterloom Living Ecosystem Engine) are trained, tracked and shipped to the game. The Python lab lives in `ml/`; `ml/README.md` is the quick reference, and this guide explains the workflow and the reasons behind it. For how the game side fits together, see `ARCHITECTURE.md`.

**Status:** the lab's foundations are in place (task 4): the environment, experiment tracking, and export to the game. Datasets from game telemetry, the Python–simulation bridge and the evaluation harness come in task 14 (P4), once telemetry (P2) and the headless runner and bots (P3) exist. Until then the lab trains on synthetic data only.

## The idea in one picture

```mermaid
flowchart LR
  CFG["configs/*.yaml"] --> RUN["tracked_run<br/>(seeded, logged to MLflow)"]
  DATA["dataset<br/>(task 14)"] --> RUN
  RUN --> FIT["fit<br/>scikit-learn / XGBoost / PyTorch"]
  FIT --> ART["build_artifact<br/>payload + manifest + golden + card"]
  ART -->|"Artifact.log_to(run)"| MLF[("ml/mlruns")]
  MLF -->|"mlee export"| LOCAL["ml/artifacts/&lt;id&gt;/&lt;version&gt;"]
  LOCAL -->|"mlee promote"| GAME["public/models/<br/>(ships with the game)"]
  GAME --> REG["ModelRegistry (TS)<br/>same checks, same outputs"]
```

Python trains and TypeScript runs. The game runs in the browser and in headless Node, where Python can't, so a trained model becomes a small JSON artifact that the game's TypeScript evaluators compute from (`src/ai/registry/evaluators/`). Each step is checked against the next: the exporter refuses anything the game's registry would reject, and the game's tests load models exported by Python and require the same outputs.

## 1. Setup

```powershell
cd ml
uv sync --all-extras          # ml/.venv from uv.lock; Python 3.12
uv run mlee doctor --require-cuda
uv run pytest
```

- **Python 3.12**, pinned in `.python-version` and `requires-python`. Several ML libraries publish wheels for new Python versions late.
- **`uv.lock` pins every package.** Change dependencies in `pyproject.toml`, run `uv lock`, and commit both files. `uv lock --check` tells you whether the lock matches.
- **Extras:**
  - `rl`: PyTorch, Gymnasium, Stable-Baselines3, TensorBoard;
  - `evo`: pyribs, cma;
  - `lore`: transformers, peft and friends.

  The base install covers scikit-learn, XGBoost, MLflow and the data tools. `uv sync` without extras removes extras that were installed before.
- **GPU:** PyTorch is pinned to `>=2.14,<2.15` from the CUDA 12.6 wheel index. Those are the last prebuilt builds with kernels for Pascal GPUs such as the GTX 1050 (compute capability 6.1); newer builds install but fail with "no kernel image is available". `mlee doctor` runs a small matmul on the GPU to catch exactly that. Keep the upper bound unless the GPU changes.
- **Expect a slow first run.** The first import of a library after install can take tens of seconds on Windows, while files are scanned and cached. After that, a tracked training run of a small model takes about 15 s, mostly importing PyTorch and MLflow.

## 2. Experiments

### One YAML file per run

```yaml
# ml/configs/example-gmm.yaml
experiment: example-gmm        # MLflow experiment (lowercase, '-', '_')
run_name: gmm-k3               # optional
seed: 7                        # master seed, 0..2^32-1
dataset: data/processed/ds-0007/manifest.json   # optional, relative to ml/
params:                        # anything the model needs; logged as MLflow params
  model:
    n_components: 3
    covariance_type: full
tags:
  purpose: docs-example
```

`mlee.config.load_config` is strict. Unknown keys, duplicate keys, a boolean or out-of-range seed, dates, NaN and dotted param names are errors, so a typo can't silently fall back to a default. Nested params are logged as dotted names (`model.n_components`). Each config has a content hash that ignores key order and comments.

### `tracked_run`

```python
from mlee.config import load_config
from mlee.tracking import tracked_run

cfg = load_config("configs/example-gmm.yaml")
with tracked_run(cfg) as run:
    rng = run.rng("split")                               # numpy Generator for one purpose
    model = GaussianMixture(..., random_state=run.sub_seed("model")).fit(x)
    run.log_metrics({"bic_test": model.bic(x_test)})
    run.log_json("cluster_sizes.json", sizes)
```

On entry, `tracked_run`:
- seeds Python's `random`, NumPy's global generator and PyTorch (CPU and CUDA);
- turns on PyTorch's deterministic algorithms;
- starts an MLflow run.

It records with the run:

| What | Where in MLflow |
|---|---|
| Params (flattened) | params |
| Seed, config hash and file name, git commit and whether the tree had uncommitted changes, Python and library versions | tags `mlee.*` |
| The config as written, and as resolved | artifacts `config/` |
| Dataset manifest and its SHA-256 | artifact `dataset/manifest.json`, tag `mlee.dataset.sha256` |

A missing dataset manifest fails before a run is created, and an exception marks the run `FAILED`.

**Seeds.** Use `run.sub_seed(name)` and `run.rng(name)` for every random step instead of the global generators. Each name gets an independent, stable seed derived from the master seed, so adding a new random step later doesn't shift the others.

**Git state.** The commit tag says whether tracked files had uncommitted changes (`mlee.git.dirty`). Untracked files don't count, so commit a new training script before the run you want to keep.

### Where runs are stored

`ml/mlruns/` (git-ignored) holds the SQLite database `mlflow.db`, `artifacts/` and `tensorboard/`. MLflow 3 refuses its old folder-based store by default, and SQLite needs no server.

```powershell
uv run mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db     # from ml/
uv run tensorboard --logdir mlruns/tensorboard
```

For reinforcement learning, pass `run.tensorboard_dir()` to Stable-Baselines3 (`tensorboard_log=`), or use `run.tensorboard_writer()`. The event files are copied into the run's artifacts when it ends.

### Reproducibility

The same config and seed give the same metrics and, for the example models, byte-identical artifacts; `ml/tests/test_export.py` checks this. What can still differ:

- **Library versions:** pinned by `uv.lock`; a lock update can change numbers.
- **CPU and BLAS:** scikit-learn and PyTorch results can differ in the last bits between processors.
- **GPU kernels:** some are non-deterministic by design. PyTorch warns about them, because deterministic mode is set to warn only.

State a tolerance when comparing runs instead of expecting bit equality across machines.

## 3. Export to the game

### What an artifact is

| File | Content | Why |
|---|---|---|
| `payload.json` | The numbers in the format for their kind, as canonical JSON (RFC 8785) | Its SHA-256 depends only on the values, and the game parses back exactly the same float64 numbers |
| `manifest.json` | Model id and version, kind, input field order, outputs, model API version, payload SHA-256, cost estimate, dataset, commit, metrics | What the registry checks before using the model |
| `golden.json` | float32 inputs and the outputs the game must produce for them | Parity tests between Python and TypeScript |
| `MODEL_CARD.md` | Purpose, intended use, data, metrics (also by subgroup), limits, training run | Req 8.8; the human record of what the model is for |

### Building one

```python
from mlee.export import FeatureSchema, ModelCard, build_artifact
from mlee.export.payloads import gmm_payload

artifact = build_artifact(
    gmm_payload(gmm, scaler),
    model_id="profiler", version="1.0.0",
    feature_schema=FeatureSchema("profile-window", 1, FIELDS),   # must equal the game's descriptor
    outputs=["kiter", "tank", "collector", "diver"],
    golden_inputs=x_test[:32],
    library_outputs=gmm.predict_proba(scaler.transform(x_test[:32])),
    library_tolerance=1e-9,
    metrics=metrics,
    card=ModelCard(purpose=..., intended_use=..., data=..., limits=[...]),
    run=run,
)
artifact.log_to(run)          # stored under artifact/ in the MLflow run
```

| Payload builder | From | Game evaluator |
|---|---|---|
| `gmm_payload(model, scaler=None)` | scikit-learn `GaussianMixture`, any covariance type | soft membership (`predict_proba`) |
| `kmeans_payload(model, temperature, scaler=None)` | scikit-learn `KMeans` | softmax of −distance² / T |
| `xgboost_payload(booster)` | XGBoost `Booster`, `XGBClassifier`, `XGBRegressor` (one output, numeric splits) | tree walk in float32, sum, sigmoid or identity |
| `isotonic_payload(model)` | `IsotonicRegression(out_of_bounds="clip")` | piecewise-linear, clamped |
| `mlp_payload(model, scaler=None)` | PyTorch `nn.Sequential` of `Linear` with `Tanh`/`ReLU`/`Identity` | dense layers |
| `linear_ts_payload(arms, means, covariances, noise_var)` | Bayesian linear regression priors | Thompson Sampling with online updates |

`build_artifact` refuses an artifact in each of these cases:
- the payload or manifest doesn't match `schemas/artifact.v1.json`;
- a shape rule is broken (array lengths, sorted points, positive definite covariances, tree node order);
- the input/output sizes don't match the feature descriptor and outputs;
- the cost estimate is over its budget in `src/data/mlee.ts`;
- the payload is over 512 KB;
- with `library_outputs`, the payload doesn't reproduce the library's predictions.

It evaluates the payload with `mlee.export.reference`: float64 Python versions of the game's evaluators, with the same rules (XGBoost thresholds in float32, NaN taking the default branch, calibration clamping). Golden inputs are rounded to float32 first, because the game passes `Float32Array` inputs.

**Tolerances for `library_tolerance`:** scikit-learn models in float64 agree to about 1e-12, so use 1e-9. XGBoost and PyTorch compute in float32, while the game and the reference use float64, so use 1e-5. The game's golden check uses 1e-6, measured against outputs that are themselves rounded to float32.

### Model API version

The manifest's `modelApi` is the game's `MODEL_API_VERSION` (`src/ai/contracts.ts`). It versions the contract between models and the game, independent of `package.json` and RUN release numbers, and the exporter reads it from the schema. The game loads a model when the major version matches and the model's version isn't newer. So when the game changes what existing models mean, it bumps the major version, and every model has to be re-exported. Feature schema changes need no bump, because the registry already requires the exact descriptor.

## 4. Ship

```powershell
uv run mlee export <run-id>                          # → ml/artifacts/<id>/<version>/ (git-ignored)
uv run mlee verify artifacts/<id>/<version>          # the game's checks, again
uv run mlee promote artifacts/<id>/<version> --set default --dry-run
uv run mlee promote artifacts/<id>/<version> --set default
```

`mlee promote`:
1. verifies the artifact again;
2. copies `manifest.json` and `payload.json` to `public/models/<id>/<version>/`;
3. replaces that model's entry in the set in `public/models/index.json`;
4. copies the card to `ml/model_cards/<id>.md`.

Rules:
- A published version is immutable: different bytes for an existing version are refused, so bump the version.
- Everything under `public/models/` ships with the game and must stay within 300 KB.
- Versions no set uses are listed but never deleted automatically.

Then commit `public/models/` and the card, play-check with `?aiDebug=1` (dev builds) to see which models loaded, and deploy only after the user's OK. The registry isn't wired into the game yet; that happens with the first shipped model in P5.

## 5. Worked example

`ml/examples/train_gmm.py` with `ml/configs/example-gmm.yaml` does all of the above on synthetic data: three made-up play styles and four features.

```powershell
cd ml
uv run python examples/train_gmm.py          # prints the run id and held-out BIC / log-likelihood
uv run mlee export <run-id>
uv run mlee verify artifacts/example-gmm/1.0.0
uv run mlee promote artifacts/example-gmm/1.0.0 --set example --dry-run
```

It shows the pattern every real training script follows:
- a seeded split;
- a sub-seed for the model;
- held-out metrics;
- an export that must reproduce `predict_proba`;
- a model card that says what the data really is.

`ml/tests/test_training_example.py` runs the whole sequence on every `uv run pytest`, so this section can't go stale. Don't promote the example without `--dry-run`: its feature descriptor is a stand-in the game doesn't compute.

## 6. How Python and TypeScript are kept in agreement

| Check | Where |
|---|---|
| Canonical JSON: 740 numbers and 7 documents written and hashed identically by Python and JavaScript | `tests/fixtures/mlee/canonical/`, `tests/mlee/unit/canonicalJson.test.ts` |
| Seven models trained in Python (scikit-learn, XGBoost, PyTorch, linear-ts priors) load through `ModelRegistry` and match their golden outputs | `tests/fixtures/mlee/exported/`, `tests/mlee/unit/exportedModels.test.ts` |
| Evaluators against references computed independently in numpy and torch | `tests/fixtures/mlee/models/`, `tests/mlee/unit/evaluators.test.ts` |
| Cost formulas and budgets equal on both sides | `ml/tests/test_export.py` |
| The model API version the exporter writes equals the game's | `ml/tests/test_export.py`, `tests/mlee/unit/schemas.test.ts` |

Regenerate the fixtures after changing the exporter, the payload format or the locked libraries (from `ml/`):

```powershell
uv run python ../tests/fixtures/mlee/models/make_fixtures.py
uv run python ../tests/fixtures/mlee/exported/make_exported.py
uv run python ../tests/fixtures/mlee/canonical/make_cases.py
```

Then run `npm run test` and `uv run pytest`. If a fixture hash test fails only because of a lock update or another machine, regenerate. If the TS parity test then fails, the two sides really disagree.

## 7. Coming next

- **Task 14 (P4):**
  - datasets: `mlee ingest` validates telemetry JSONL and quarantines bad lines, writes Parquet and a dataset manifest, and splits by run or player id so train and test never share one;
  - the bridge to the headless simulation, with Gymnasium environments;
  - `mlee eval compare`, with bootstrap confidence intervals;
  - the first bot dataset.
- **P5 onwards:** the player profiler (GMM / K-Means), the threat predictor (XGBoost with calibration), evolution research, bandit priors for the encounter director, PPO for elite tactics, and language-model lore. Each phase adds a report in `ml/reports/` and model cards for what ships.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `no kernel image is available` on the GPU | PyTorch ≥ 2.15 (or a CUDA 12.8+/13 build) on a Pascal GPU. Keep `torch>=2.14,<2.15` from the cu126 index. |
| uv picks numba 0.53 and fails to build `llvmlite` | Keep `numba>=0.61` in the `evo` extra; without it the resolver trades numba down to keep a newer numpy. |
| `The filesystem tracking backend ... is in maintenance mode` | Something set a folder tracking URI. Use `TrackingStore` (SQLite); don't set `MLFLOW_TRACKING_URI` to a folder. |
| Can't delete a temporary MLflow folder on Windows | MLflow keeps `mlflow.db` open until the process exits. Use `TemporaryDirectory(ignore_cleanup_errors=True)`. |
| `mlee export` says the target holds a different artifact | You re-trained the same version. Bump the version, or use `--force` for local artifacts that were never promoted. |
| `mlee promote` refuses with "bump the version" | That version is already published with different bytes. Published versions never change. |
| Vite dev server slow or using many handles | Check `vite.config.ts` still ignores `**/ml/**`; `ml/.venv` has about 42,000 files. |
