"""Experiment tracking (living-ecosystem-engine task 4.2, Req 8.4–8.5).

`tracked_run(config)` wraps one training run:

    cfg = load_config("configs/profiler-gmm.yaml")
    with tracked_run(cfg) as run:
        rng = run.rng("split")                    # seeded, independent per purpose
        model = fit(..., random_state=run.sub_seed("model"))
        run.log_metrics({"bic": 1234.5})
        run.log_json("cluster_sizes.json", sizes)

On entry it seeds everything, then logs to MLflow: the flattened params, the
seed, the config file and its content hash, the git commit (and whether the
tree had uncommitted changes), the dataset manifest's SHA-256, and the
versions of the main libraries. A run that raises is marked FAILED.

Storage: MLflow's SQLite backend in `ml/mlruns/mlflow.db`, artifacts in
`ml/mlruns/artifacts/`, TensorBoard logs in `ml/mlruns/tensorboard/` (all
git-ignored). MLflow 3 refuses the old `./mlruns` file backend by default, so
the lab uses SQLite, which needs no server. Browse with:

    uv run mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db
"""

from __future__ import annotations

import hashlib
import os
import platform
import shutil
import subprocess
import tempfile
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path
from typing import TYPE_CHECKING, Any

from mlee import __version__
from mlee.config import ExperimentConfig, canonical_json
from mlee.paths import repo_paths
from mlee.seeding import SeedState, derive_seed, seed_everything

if TYPE_CHECKING:
    import numpy as np
    from torch.utils.tensorboard import SummaryWriter

# Versions recorded with every run, when installed.
TRACKED_PACKAGES = (
    "numpy",
    "pandas",
    "scikit-learn",
    "xgboost",
    "torch",
    "stable-baselines3",
    "ribs",
    "transformers",
    "mlflow",
)

TAG_PREFIX = "mlee."


@dataclass(frozen=True)
class TrackingStore:
    """Where runs are stored. Default: `ml/mlruns/`; tests pass a temporary folder."""

    root: Path

    @classmethod
    def default(cls) -> TrackingStore:
        return cls(repo_paths().mlruns)

    @property
    def uri(self) -> str:
        return f"sqlite:///{(self.root / 'mlflow.db').as_posix()}"

    @property
    def artifacts(self) -> Path:
        return self.root / "artifacts"

    @property
    def tensorboard(self) -> Path:
        return self.root / "tensorboard"


@dataclass(frozen=True)
class GitState:
    commit: str
    dirty: bool | None


def git_state(cwd: Path | None = None) -> GitState:
    """Current commit and whether the working tree has uncommitted changes ("unknown" without git)."""
    cwd = cwd or repo_paths().root

    def git(*args: str) -> str | None:
        try:
            out = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=30, check=True)
        except (OSError, subprocess.SubprocessError):
            return None
        return out.stdout.strip()

    commit = git("rev-parse", "HEAD")
    if not commit:
        return GitState("unknown", None)
    status = git("status", "--porcelain", "--untracked-files=no")
    return GitState(commit, None if status is None else bool(status))


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def package_versions() -> dict[str, str]:
    out = {}
    for p in TRACKED_PACKAGES:
        try:
            out[p] = metadata.version(p)
        except metadata.PackageNotFoundError:
            pass
    return out


class TrackedRun:
    """Handle for the active run. Create it with `tracked_run`, not directly."""

    def __init__(self, config: ExperimentConfig, run_id: str, store: TrackingStore, seeds: SeedState) -> None:
        self.config = config
        self.run_id = run_id
        self.store = store
        self.seeds = seeds
        self._writer: SummaryWriter | None = None

    @property
    def seed(self) -> int:
        return self.config.seed

    def sub_seed(self, name: str) -> int:
        """Stable seed for one purpose, e.g. `random_state=run.sub_seed("model")`."""
        return derive_seed(self.config.seed, name)

    def rng(self, name: str) -> np.random.Generator:
        return self.seeds.rng(name)

    def log_metrics(self, metrics: Mapping[str, float], step: int | None = None) -> None:
        import mlflow

        mlflow.log_metrics({k: float(v) for k, v in metrics.items()}, step=step)

    def log_artifact(self, path: str | Path, artifact_path: str | None = None) -> None:
        import mlflow

        mlflow.log_artifact(str(path), artifact_path=artifact_path)

    def log_json(self, name: str, value: Any) -> None:
        """Writes `value` as sorted, indented JSON into the run's artifacts."""
        import json

        import mlflow

        mlflow.log_text(json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + "\n", name)

    def tensorboard_dir(self) -> Path:
        """Log folder for this run, e.g. `PPO(..., tensorboard_log=str(run.tensorboard_dir()))`."""
        d = self.store.tensorboard / self.config.experiment / self.run_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def tensorboard_writer(self) -> SummaryWriter:
        """A PyTorch `SummaryWriter` on `tensorboard_dir()` (needs the `rl` extra). Closed with the run."""
        if self._writer is None:
            from torch.utils.tensorboard import SummaryWriter

            self._writer = SummaryWriter(log_dir=str(self.tensorboard_dir()))
        return self._writer

    def _finish(self) -> None:
        """Closes the TensorBoard writer and copies its event files into the run artifacts."""
        if self._writer is not None:
            self._writer.close()
            self._writer = None
        tb = self.store.tensorboard / self.config.experiment / self.run_id
        if tb.is_dir() and any(tb.iterdir()):
            self.log_artifact(tb, "tensorboard")


def _experiment_id(name: str, store: TrackingStore) -> str:
    import mlflow

    existing = mlflow.get_experiment_by_name(name)
    if existing is not None:
        return existing.experiment_id
    location = (store.artifacts / name).resolve().as_uri()
    return mlflow.create_experiment(name, artifact_location=location)


@contextmanager
def tracked_run(
    config: ExperimentConfig,
    *,
    store: TrackingStore | None = None,
    deterministic: bool = True,
) -> Iterator[TrackedRun]:
    """Seeds, starts an MLflow run, logs provenance, yields the run, and ends it (FAILED on error)."""
    store = store or TrackingStore.default()
    dataset_hash = None
    if config.dataset is not None:
        if not config.dataset.is_file():
            raise FileNotFoundError(f"dataset manifest {config.dataset} does not exist")
        dataset_hash = file_sha256(config.dataset)

    seeds = seed_everything(config.seed, deterministic=deterministic)
    git = git_state()
    store.root.mkdir(parents=True, exist_ok=True)

    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    import mlflow

    mlflow.set_tracking_uri(store.uri)
    experiment_id = _experiment_id(config.experiment, store)

    tags = {
        **config.tags,
        f"{TAG_PREFIX}seed": str(config.seed),
        f"{TAG_PREFIX}config.sha256": config.content_hash(),
        f"{TAG_PREFIX}git.commit": git.commit,
        f"{TAG_PREFIX}git.dirty": "unknown" if git.dirty is None else str(git.dirty).lower(),
        f"{TAG_PREFIX}deterministic": str(deterministic).lower(),
        f"{TAG_PREFIX}version": __version__,
        f"{TAG_PREFIX}python": platform.python_version(),
        **{f"{TAG_PREFIX}pkg.{name}": v for name, v in package_versions().items()},
    }
    if config.dataset is not None:
        tags[f"{TAG_PREFIX}dataset.path"] = config.to_dict()["dataset"]
        tags[f"{TAG_PREFIX}dataset.sha256"] = dataset_hash
    if config.source is not None:
        tags[f"{TAG_PREFIX}config.file"] = config.source.name

    with mlflow.start_run(experiment_id=experiment_id, run_name=config.run_name, tags=tags) as active:
        run = TrackedRun(config, active.info.run_id, store, seeds)
        params = config.flat_params()
        if params:
            mlflow.log_params(params)
        # The config as written (comments included) and as resolved.
        with tempfile.TemporaryDirectory() as tmp:
            resolved = Path(tmp) / "config.resolved.json"
            resolved.write_text(canonical_json(config.to_dict()) + "\n", encoding="utf-8")
            mlflow.log_artifact(str(resolved), "config")
            if config.source is not None:
                original = Path(tmp) / config.source.name
                shutil.copyfile(config.source, original)
                mlflow.log_artifact(str(original), "config")
            if config.dataset is not None:
                mlflow.log_artifact(str(config.dataset), "dataset")
        try:
            yield run
        finally:
            run._finish()
