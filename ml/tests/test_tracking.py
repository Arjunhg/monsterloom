"""Experiment tracking (living-ecosystem-engine task 4.2, Req 8.4–8.5).

Uses one temporary MLflow store for the whole module, because creating a
SQLite store costs several seconds.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path

import pytest

from mlee.config import load_config, parse_config
from mlee.paths import repo_paths
from mlee.seeding import torch_available
from mlee.tracking import TrackedRun, TrackingStore, git_state, tracked_run

SMOKE = repo_paths().ml / "configs" / "smoke.yaml"


@pytest.fixture(scope="module")
def store(tmp_path_factory) -> TrackingStore:
    return TrackingStore(tmp_path_factory.mktemp("mlruns"))


@pytest.fixture(scope="module")
def client(store):
    from mlflow import MlflowClient

    return MlflowClient(tracking_uri=store.uri)


def artifact_paths(client, run_id: str, path: str | None = None) -> list[str]:
    out = []
    for item in client.list_artifacts(run_id, path):
        out.extend(artifact_paths(client, run_id, item.path) if item.is_dir else [item.path])
    return out


def train_smoke(run: TrackedRun) -> dict[str, float]:
    """K-Means on synthetic blobs, every random step seeded from the run."""
    from sklearn.cluster import KMeans
    from sklearn.datasets import make_blobs
    from sklearn.metrics import silhouette_score

    data = run.config.params["data"]
    model = run.config.params["model"]
    x, _ = make_blobs(
        n_samples=data["n_samples"],
        n_features=data["n_features"],
        centers=data["centers"],
        random_state=run.sub_seed("data"),
    )
    km = KMeans(n_clusters=model["n_clusters"], n_init=model["n_init"], random_state=run.sub_seed("model")).fit(x)
    metrics = {"inertia": float(km.inertia_), "silhouette": float(silhouette_score(x, km.labels_))}
    run.log_metrics(metrics)
    return metrics


def test_smoke_run_is_tracked_and_reproducible(store, client):
    cfg = load_config(SMOKE)
    with tracked_run(cfg, store=store) as first:
        m1 = train_smoke(first)
    with tracked_run(cfg, store=store) as second:
        m2 = train_smoke(second)
    assert first.run_id != second.run_id
    for k in m1:
        assert m2[k] == pytest.approx(m1[k], rel=1e-6, abs=1e-12)

    run = client.get_run(first.run_id)
    assert run.info.status == "FINISHED"
    assert run.info.run_name == "kmeans-blobs"
    assert client.get_experiment(run.info.experiment_id).name == "smoke"
    assert run.data.params == cfg.flat_params()
    assert run.data.metrics["inertia"] == pytest.approx(m1["inertia"])

    tags = run.data.tags
    assert tags["purpose"] == "reproducibility-check"
    assert tags["mlee.seed"] == "20270101"
    assert tags["mlee.config.sha256"] == cfg.content_hash()
    assert tags["mlee.config.file"] == "smoke.yaml"
    assert tags["mlee.python"].startswith("3.12.")
    assert tags["mlee.deterministic"] == "true"
    for pkg in ("numpy", "scikit-learn", "mlflow"):
        assert tags[f"mlee.pkg.{pkg}"]
    head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo_paths().root, capture_output=True, text=True, check=True)
    assert tags["mlee.git.commit"] == head.stdout.strip()
    assert tags["mlee.git.dirty"] in ("true", "false")

    files = artifact_paths(client, first.run_id)
    assert {"config/smoke.yaml", "config/config.resolved.json"} <= set(files)
    resolved = json.loads(Path(client.download_artifacts(first.run_id, "config/config.resolved.json")).read_text("utf-8"))
    assert resolved == cfg.to_dict()
    # Artifacts land in the store's artifact folder, per experiment.
    assert run.info.artifact_uri.startswith((store.artifacts / "smoke").resolve().as_uri())


def test_dataset_manifest_is_hashed_and_kept(store, client, tmp_path):
    manifest = tmp_path / "manifest.json"
    manifest.write_bytes(b'{"id": "ds-test", "rows": 3}\n')
    cfg = parse_config({"experiment": "dataset-check", "seed": 1, "dataset": str(manifest)})
    with tracked_run(cfg, store=store) as run:
        run.log_json("summary.json", {"b": 2, "a": 1})
    tags = client.get_run(run.run_id).data.tags
    assert tags["mlee.dataset.sha256"] == hashlib.sha256(manifest.read_bytes()).hexdigest()
    assert tags["mlee.dataset.path"] == str(manifest.resolve())
    assert {"dataset/manifest.json", "summary.json"} <= set(artifact_paths(client, run.run_id))
    summary = Path(client.download_artifacts(run.run_id, "summary.json")).read_text("utf-8")
    assert summary == '{\n  "a": 1,\n  "b": 2\n}\n'


def test_missing_dataset_fails_before_a_run_starts(store, client, tmp_path):
    cfg = parse_config({"experiment": "missing-dataset", "seed": 1, "dataset": str(tmp_path / "nope.json")})
    with pytest.raises(FileNotFoundError):
        with tracked_run(cfg, store=store):
            pass
    assert client.get_experiment_by_name("missing-dataset") is None


def test_a_run_that_raises_is_marked_failed(store, client):
    cfg = parse_config({"experiment": "failing", "seed": 1})
    holder = {}
    with pytest.raises(RuntimeError, match="boom"):
        with tracked_run(cfg, store=store) as run:
            holder["id"] = run.run_id
            raise RuntimeError("boom")
    assert client.get_run(holder["id"]).info.status == "FAILED"


@pytest.mark.skipif(not torch_available(), reason="needs the 'rl' extra")
def test_tensorboard_logs_are_kept_with_the_run(store, client):
    cfg = parse_config({"experiment": "tb-check", "seed": 1})
    with tracked_run(cfg, store=store) as run:
        writer = run.tensorboard_writer()
        for step in range(3):
            writer.add_scalar("loss", 1.0 / (step + 1), step)
        tb_dir = run.tensorboard_dir()
    assert tb_dir == store.tensorboard / "tb-check" / run.run_id
    events = [p for p in artifact_paths(client, run.run_id) if p.startswith("tensorboard/")]
    assert events and all("events.out.tfevents" in p for p in events)


def test_git_state_outside_a_repository(tmp_path):
    assert git_state(tmp_path).commit == "unknown"
