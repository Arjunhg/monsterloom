"""Writes the end-to-end export fixtures for tests/mlee/unit/exportedModels.test.ts
(living-ecosystem-engine task 4.3).

Trains every example in `mlee.export.examples` (scikit-learn, XGBoost,
PyTorch, linear-ts priors on synthetic data) through `tracked_run`, then
promotes each artifact into this folder exactly as `mlee promote` would into
`public/models/`: `<modelId>/1.0.0/manifest.json` + `payload.json`, listed
under the set "examples" in `index.json`. Each model folder also gets its
`golden.json`, the outputs the TS evaluators must reproduce.

Run from ml/ with the lab environment (needs the `rl` extra for PyTorch):

    uv run python ../tests/fixtures/mlee/exported/make_exported.py

The MLflow run goes to a temporary store, so ml/mlruns is untouched.
Regenerating replaces every generated file in this folder.
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

from mlee.config import load_config
from mlee.export.artifact import GOLDEN_FILE
from mlee.export.examples import train_examples
from mlee.export.promote import index_bytes, promote
from mlee.paths import repo_paths
from mlee.tracking import TrackingStore, tracked_run

HERE = Path(__file__).resolve().parent
SET_ID = "examples"


def main() -> None:
    # Remove only what this script generates: index.json and the ex-* model folders.
    for p in HERE.glob("ex-*"):
        if p.is_dir():
            shutil.rmtree(p)
    (HERE / "index.json").write_bytes(index_bytes({"formatVersion": 1, "sets": {}}))

    cfg = load_config(repo_paths().ml / "configs" / "export-examples.yaml")
    # MLflow keeps its SQLite file open until the process exits, which Windows won't let us delete.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp_path = Path(tmp)
        with tracked_run(cfg, store=TrackingStore(tmp_path / "mlruns")) as run:
            artifacts = train_examples(run)
        for a in artifacts:
            folder = a.write(tmp_path / "artifacts" / a.model_id)
            result = promote(folder, SET_ID, models_root=HERE, cards_root=tmp_path / "cards")
            shutil.copyfile(folder / GOLDEN_FILE, HERE / a.model_id / a.version / GOLDEN_FILE)
            print(f"{a.model_id:18} {a.manifest['kind']:12} {a.manifest['costOps']:5} ops  sha256 {a.sha256[:12]}")
    print(f"wrote {len(artifacts)} models to {HERE} ({result.shipped_bytes} bytes of manifests and payloads)")


if __name__ == "__main__":
    main()
