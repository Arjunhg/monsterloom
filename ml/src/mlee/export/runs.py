"""`mlee export <run-id>`: take the artifact a tracked run logged and put it in `ml/artifacts/`.

Training scripts call `Artifact.log_to(run)`, which stores the artifact under
`artifact/` in the MLflow run. Exporting downloads it, verifies it again and
writes it to `ml/artifacts/<modelId>/<version>/`, ready for `mlee promote`.
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

from mlee.export.artifact import ARTIFACT_FILES, ExportError, verify_artifact_dir
from mlee.paths import repo_paths
from mlee.tracking import TrackingStore


def export_run(run_id: str, *, store: TrackingStore | None = None, out_root: Path | None = None, force: bool = False) -> Path:
    import os

    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    from mlflow import MlflowClient
    from mlflow.exceptions import MlflowException

    store = store or TrackingStore.default()
    out_root = out_root or repo_paths().artifacts
    if not (store.root / "mlflow.db").is_file():
        raise ExportError(f"no tracking store at {store.root}")
    client = MlflowClient(tracking_uri=store.uri)
    try:
        client.get_run(run_id)
    except MlflowException as e:
        raise ExportError(f"run {run_id} not found in {store.root}") from e
    with tempfile.TemporaryDirectory() as tmp:
        try:
            local = Path(client.download_artifacts(run_id, "artifact", tmp))
        except (MlflowException, OSError) as e:
            raise ExportError(f"run {run_id} has no logged artifact (call Artifact.log_to(run) in the training script)") from e
        manifest = verify_artifact_dir(local)
        target = out_root / manifest["modelId"] / manifest["version"]
        if target.exists():
            same = all((target / n).is_file() and (target / n).read_bytes() == (local / n).read_bytes() for n in ARTIFACT_FILES)
            if same:
                return target
            if not force:
                raise ExportError(f"{target} already holds a different artifact; use --force to replace it")
            shutil.rmtree(target)
        target.mkdir(parents=True)
        for name in ARTIFACT_FILES:
            shutil.copyfile(local / name, target / name)
    return target
