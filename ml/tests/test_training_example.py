"""The worked example in docs/mlee/TRAINING.md runs end to end (living-ecosystem-engine task 5).

train → mlee export → mlee verify → mlee promote --dry-run, with a temporary
tracking store and models folder, so ml/mlruns and public/models stay untouched.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

from mlee import cli
from mlee.export.promote import index_bytes, promote
from mlee.paths import repo_paths
from mlee.tracking import TrackingStore

EXAMPLE = repo_paths().ml / "examples" / "train_gmm.py"


def load_example():
    spec = importlib.util.spec_from_file_location("train_gmm", EXAMPLE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_worked_example_end_to_end(tmp_path: Path, capsys):
    store = TrackingStore(tmp_path / "mlruns")
    run_id = load_example().main([], store=store)
    assert f"next: uv run mlee export {run_id}" in capsys.readouterr().out

    out = tmp_path / "artifacts"
    assert cli.main(["export", run_id, "--store", str(store.root), "--out", str(out)]) == 0
    folder = out / "example-gmm" / "1.0.0"
    assert cli.main(["verify", str(folder)]) == 0

    manifest = json.loads((folder / "manifest.json").read_text("utf-8"))
    assert manifest["kind"] == "gmm"
    assert manifest["outputs"] == ["style_0", "style_1", "style_2"]
    assert set(manifest["metrics"]) == {"bic_test", "avg_loglik_test"}
    card = (folder / "MODEL_CARD.md").read_text("utf-8")
    assert f"MLflow run `{run_id}`" in card and "Synthetic data" in card

    models = tmp_path / "models"
    models.mkdir()
    (models / "index.json").write_bytes(index_bytes({"formatVersion": 1, "sets": {}}))
    result = promote(folder, "example", models_root=models, cards_root=tmp_path / "cards", dry_run=True)
    assert result.dry_run and not result.written
    assert result.shipped_bytes < 300 * 1024
