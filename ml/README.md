# MLEE Python lab

The Python side of MLEE (Monsterloom Living Ecosystem Engine), the machine-learning layer of Monster Mash Survivor. The lab trains, evaluates and exports models. The game runs the exported models itself in TypeScript (`src/ai/registry/evaluators/`), so the browser build never depends on Python. This file is the quick reference. `docs/mlee/TRAINING.md` explains the workflow, with a worked example (`examples/train_gmm.py`). `docs/mlee/ARCHITECTURE.md` covers how the pieces fit.

Plan and status: `.kiro/specs/living-ecosystem-engine/tasks.md`. Task 4 sets up the lab, tracking and export. The data pipeline, simulation bridge and evaluation harness follow in task 14, after the headless runner exists.

## Setup

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12. uv uses an installed 3.12 or downloads one.

```powershell
cd ml
uv sync --all-extras     # or pick extras: uv sync --extra rl
uv run mlee doctor       # add --require-cuda to fail without a working GPU
uv run pytest
```

`uv sync` creates `ml/.venv` from `uv.lock`, including the `dev` group (pytest, Hypothesis). Without `--extra`/`--all-extras` it installs the base packages only and removes any extras installed before.

| Install | Packages | Used in |
|---|---|---|
| base | numpy, pandas, pyarrow, scikit-learn, xgboost, jsonschema, pyyaml, mlflow, matplotlib | data, profiler, threat model, tracking, export |
| `rl` | torch, gymnasium, stable-baselines3, sb3-contrib, tensorboard | reinforcement learning (P9) |
| `evo` | ribs (pyribs), cma, numba | evolution research (P6) |
| `lore` | torch, transformers, peft, datasets, sentence-transformers, fastapi, uvicorn | language-model lore (P8) |

All extras together take about 4.8 GB in `.venv`, mostly PyTorch with CUDA.

### PyTorch and the GPU

PyTorch is pinned to `>=2.14,<2.15` from the CUDA 12.6 index (`https://download.pytorch.org/whl/cu126`), set in `pyproject.toml` under `[tool.uv.sources]`. This is the only way to get prebuilt GPU support for a Pascal card such as the GTX 1050 (compute capability 6.1):

- PyTorch's CUDA 12.8/12.9 and 13.x builds have no kernels for Pascal.
- 2.14 is the last release with CUDA 12.6 wheels ([PyTorch notice](https://dev-discuss.pytorch.org/t/notice-cuda-12-6-wheels-will-no-longer-be-published-from-pytorch-2-15-drops-maxwell-pascal-volta/3432)).

macOS takes the normal PyPI wheel (no CUDA).

Verified on 2027-01-01 on Windows 10, GTX 1050 4 GB, NVIDIA driver 576.02 (CUDA 12.9 runtime), Python 3.12.2, uv 0.10.6:

```powershell
cd ml
uv sync --all-extras
uv run mlee doctor --require-cuda
```

Result: torch `2.14.1+cu126`, arch list includes `sm_61`, `NVIDIA GeForce GTX 1050 (sm_61)`, GPU matmul matches the CPU (4096 × 4096 in 276 ms on the GPU vs 727 ms on the CPU, max relative error 2.8e-6).

The equivalent plain pip command is:

```powershell
pip install "torch==2.14.1" --index-url https://download.pytorch.org/whl/cu126
```

Keep the `<2.15` bound. A newer PyTorch would install fine but fail on this GPU with "no kernel image is available". `mlee doctor` runs a small GPU matmul to catch that.

## Commands

| Command | What it does |
|---|---|
| `mlee doctor [--require-cuda]` | Checks Python, packages, extras, the repository paths and the GPU |
| `mlee export <run-id> [--store DIR] [--out DIR] [--force]` | Copies the artifact a tracked run logged into `ml/artifacts/<modelId>/<version>/`, verifying it again |
| `mlee verify <folder>...` | Checks artifact folders the way the game will |
| `mlee promote <folder> --set <set-id> [--dry-run]` | Copies an approved artifact into `public/models/` and adds it to a model set in `index.json` |
| `mlee ingest`, `mlee eval`, `mlee bench` | Added in task 14 |

`python -m mlee` works the same as `mlee`.

## Experiments

Every training run takes one YAML file from `configs/`:

```yaml
experiment: profiler          # MLflow experiment name (lowercase, -, _)
run_name: gmm-k4              # optional
seed: 1234                    # master seed, 0..2^32-1
dataset: data/processed/ds-0007/manifest.json   # optional, relative to ml/
params:                       # model settings, logged as MLflow params
  n_components: 4
tags:                         # optional
  purpose: baseline
```

Unknown keys, duplicate keys, a boolean or out-of-range seed, and non-plain values (dates, NaN) are errors. Nested params are logged as dotted names (`model.n_init`).

A script wraps its work in `tracked_run`:

```python
from mlee.config import load_config
from mlee.tracking import tracked_run

cfg = load_config("configs/smoke.yaml")
with tracked_run(cfg) as run:
    model = KMeans(..., random_state=run.sub_seed("model")).fit(x)
    run.log_metrics({"inertia": model.inertia_})
    run.log_json("cluster_sizes.json", sizes)
```

On entry `tracked_run` seeds `random`, NumPy and PyTorch (with deterministic algorithms on). It then records the following with the run:
- the params;
- the seed;
- the config file, plus its resolved form and content hash;
- the git commit, and whether the tree had uncommitted changes;
- the dataset manifest and its SHA-256;
- the Python and library versions.

A run that raises is marked `FAILED`. Use `run.sub_seed(name)` or `run.rng(name)` for each random step. They give independent, stable seeds, so adding a step doesn't change the others.

For RL, `run.tensorboard_dir()` is the log folder to pass to Stable-Baselines3 (`tensorboard_log=`). `run.tensorboard_writer()` gives a PyTorch `SummaryWriter`. The event files are copied into the run's artifacts when it ends.

Runs are stored in `ml/mlruns/`: SQLite database `mlflow.db`, `artifacts/`, `tensorboard/`. MLflow 3 refuses its old folder-based store by default, so the lab uses SQLite, which needs no server. To browse:

```powershell
cd ml
uv run mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db
uv run tensorboard --logdir mlruns/tensorboard
```

`configs/smoke.yaml` is a tiny K-Means run that the tests use to check reproducibility. The same seed gives the same metrics.

## Exporting a model to the game

The game can't run Python, so a trained model is exported as JSON files that its TypeScript evaluators read (`src/ai/registry/evaluators/`). An artifact folder holds:

| File | Content |
|---|---|
| `payload.json` | The numbers, as canonical JSON (RFC 8785: sorted keys, no whitespace, JavaScript number format). The manifest's SHA-256 covers exactly these bytes. |
| `manifest.json` | Model id, version, kind, input field order, outputs, model API version, payload SHA-256, cost estimate, dataset, commit, metrics |
| `golden.json` | float32 inputs and the outputs the game must produce for them (NaN stored as `null`) |
| `MODEL_CARD.md` | Purpose, intended use, data, metrics (also by subgroup), limits, training run |

In a training script:

```python
from mlee.export import FeatureSchema, ModelCard, build_artifact
from mlee.export.payloads import gmm_payload

with tracked_run(cfg) as run:
    model = GaussianMixture(...).fit(scaler.transform(x))
    artifact = build_artifact(
        gmm_payload(model, scaler),
        model_id="profiler", version="1.0.0",
        feature_schema=FeatureSchema("profile-window", 1, FIELDS),   # must equal the game's descriptor
        outputs=["kiter", "tank", "collector", "diver"],
        golden_inputs=x_test[:32],
        library_outputs=model.predict_proba(scaler.transform(x_test[:32])),   # payload must reproduce these
        metrics={"bic": model.bic(...)},
        card=ModelCard(purpose=..., intended_use=..., data=..., limits=[...]),
        run=run,
    )
    artifact.log_to(run)
```

Then:

```powershell
uv run mlee export <run-id>                                   # → ml/artifacts/profiler/1.0.0/
uv run mlee promote artifacts/profiler/1.0.0 --set default --dry-run
uv run mlee promote artifacts/profiler/1.0.0 --set default
```

Payload builders in `mlee.export.payloads`:

| Function | From |
|---|---|
| `gmm_payload(model, scaler=None)` | scikit-learn `GaussianMixture` (all four covariance types) |
| `kmeans_payload(model, temperature, scaler=None)` | scikit-learn `KMeans` |
| `xgboost_payload(booster)` | XGBoost `Booster` or `XGBClassifier`/`XGBRegressor`, one output, numeric splits |
| `isotonic_payload(model)` | scikit-learn `IsotonicRegression(out_of_bounds="clip")` |
| `mlp_payload(model, scaler=None)` | PyTorch `nn.Sequential` of `Linear` with `Tanh`/`ReLU`/`Identity` (`Dropout` skipped) |
| `linear_ts_payload(arms, means, covariances, noise_var)` | Thompson Sampling priors |

`build_artifact` refuses a model the game would reject or evaluate differently. It checks:
- the payload and manifest schemas;
- the shape rules;
- that the cost estimate is within its budget in `src/data/mlee.ts`;
- the 512 KB file limit;
- with `library_outputs`, that the payload reproduces the library's predictions.

The manifest's `modelApi` is the game's `MODEL_API_VERSION` (from `src/ai/contracts.ts`, published as the `default` of `manifest.modelApi` in `schemas/artifact.v1.json`). The game loads a model only with the same major version and a version not newer than its own, so a major bump means re-exporting every model.

`mlee promote` verifies the artifact again and refuses to overwrite a published version with different bytes, so bump the version instead. It keeps the whole `public/models/` folder within 300 KB and copies the card to `ml/model_cards/<modelId>.md`. Old versions no set uses are listed, never deleted automatically.

The TypeScript side checks the Python side against shared fixtures. Regenerate them after changing the exporter:

```powershell
uv run python ../tests/fixtures/mlee/models/make_fixtures.py      # evaluator fixtures (task 2.3)
uv run python ../tests/fixtures/mlee/exported/make_exported.py    # trained models, end to end
uv run python ../tests/fixtures/mlee/canonical/make_cases.py      # canonical JSON and SHA-256 cases
```

## Layout

```
ml/
  pyproject.toml  uv.lock  .python-version   project, pinned dependencies, Python 3.12
  src/mlee/                                  the package (cli, doctor, paths, config, seeding, tracking, schemas, export/)
  configs/                                   one YAML per experiment
  examples/                                  worked example (train_gmm.py), run by the tests
  tests/                                     pytest + Hypothesis
  data/        (git-ignored)                 datasets
  artifacts/   (git-ignored)                 training outputs before promotion
  mlruns/      (git-ignored)                 experiment tracking store (MLflow SQLite, artifacts, TensorBoard)
  model_cards/                               cards of promoted models (committed; created by mlee promote)
  reports/                                   phase reports and plots (committed)
```

The lab finds the game repository by walking up to the folder with `package.json` and `schemas/artifact.v1.json`. Set `MLEE_REPO_ROOT` to override. Shared formats are read from `schemas/`, which the TypeScript side generates (`npm run schema:gen`). They are never edited by hand.

## Troubleshooting

- **uv says "Failed to hardlink files" or is slow on Windows:** the uv cache (on `C:`) and the repository are on different drives. Set `UV_LINK_MODE=copy`, or move the cache with `UV_CACHE_DIR`.
- **`uv run` picks the wrong Python:** check `uv python find 3.12`. `.python-version` asks for 3.12, and `requires-python` rejects anything else.
