"""Build, write and verify game artifacts (living-ecosystem-engine task 4.3, Req 2.2, 8.7, 8.8).

An artifact folder holds:

- `payload.json`: the numbers, as canonical JSON (RFC 8785). Its bytes are
  what the manifest's SHA-256 covers.
- `manifest.json`: model id, version, kind, input field order, outputs,
  model API version, payload SHA-256, cost estimate, dataset, commit, metrics.
- `golden.json`: float32 inputs and the outputs the game must produce for
  them (computed by `mlee.export.reference`), used by parity tests.
- `MODEL_CARD.md`: purpose, data, metrics, limits, intended use.

`build_artifact` checks everything the game's registry checks (schemas,
shapes, sizes, cost budget) plus, when given the library's own predictions,
that the payload reproduces them. So an artifact that builds here also loads
in the game.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from mlee.export.canonical import canonical_bytes
from mlee.export.cost import COST_BUDGETS, cost_ops
from mlee.export.reference import PayloadShapeError, build, evaluate_batch, to_float32
from mlee.schemas import load_bundle, validate

if TYPE_CHECKING:
    from mlee.tracking import TrackedRun

PAYLOAD_FORMAT_VERSION = 1
SCHEMA_FILE = "artifact.v1.json"
# Same limit as MAX_ARTIFACT_BYTES in src/ai/registry/ModelRegistry.ts.
MAX_ARTIFACT_BYTES = 512 * 1024
GOLDEN_TOLERANCE = 1e-6

PAYLOAD_FILE = "payload.json"
MANIFEST_FILE = "manifest.json"
GOLDEN_FILE = "golden.json"
CARD_FILE = "MODEL_CARD.md"
ARTIFACT_FILES = (PAYLOAD_FILE, MANIFEST_FILE, GOLDEN_FILE, CARD_FILE)


class ExportError(ValueError):
    """The model can't be exported, or an artifact folder is invalid."""


@dataclass(frozen=True)
class FeatureSchema:
    """Must equal a feature descriptor the game computes (name, version, field order)."""

    name: str
    version: int
    fields: Sequence[str]

    def to_dict(self) -> dict[str, Any]:
        return {"name": self.name, "version": self.version, "fields": list(self.fields)}


@dataclass(frozen=True)
class ModelCard:
    """Human-written parts of the model card; the rest comes from the manifest and the run."""

    purpose: str
    intended_use: str
    data: str
    limits: Sequence[str]
    # Metrics per subgroup, e.g. {"kiter bots": {"pr_auc": 0.71}}.
    subgroup_metrics: Mapping[str, Mapping[str, float]] = field(default_factory=dict)
    notes: str = ""


@dataclass(frozen=True)
class Artifact:
    payload: dict[str, Any]
    payload_bytes: bytes
    manifest: dict[str, Any]
    golden: dict[str, Any]
    card: str

    @property
    def model_id(self) -> str:
        return self.manifest["modelId"]

    @property
    def version(self) -> str:
        return self.manifest["version"]

    @property
    def sha256(self) -> str:
        return self.manifest["sha256"]

    def files(self) -> dict[str, bytes]:
        return {
            PAYLOAD_FILE: self.payload_bytes,
            MANIFEST_FILE: manifest_bytes(self.manifest),
            GOLDEN_FILE: canonical_bytes(self.golden),
            CARD_FILE: self.card.encode("utf-8"),
        }

    def write(self, folder: str | Path) -> Path:
        """Writes the four files as bytes (no newline translation, so the hash holds on every OS)."""
        folder = Path(folder)
        folder.mkdir(parents=True, exist_ok=True)
        for name, data in self.files().items():
            (folder / name).write_bytes(data)
        return folder

    def log_to(self, run: TrackedRun) -> None:
        """Adds the artifact to an MLflow run under `artifact/`, where `mlee export` finds it."""
        import tempfile

        import mlflow

        with tempfile.TemporaryDirectory() as tmp:
            self.write(tmp)
            mlflow.log_artifacts(tmp, "artifact")
        mlflow.set_tags({"mlee.artifact.model_id": self.model_id, "mlee.artifact.version": self.version, "mlee.artifact.sha256": self.sha256})


def manifest_bytes(manifest: Mapping[str, Any]) -> bytes:
    """Manifests are for people too: sorted and indented. Their bytes are not hashed."""
    return (json.dumps(manifest, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def model_api_version() -> str:
    """The game's MODEL_API_VERSION (src/ai/contracts.ts), as published in the artifact schema's `modelApi` default."""
    return load_bundle(SCHEMA_FILE)["$defs"]["manifest"]["properties"]["modelApi"]["default"]


def is_model_api_compatible(game: str, artifact: str) -> bool:
    """Same rule as the game's registry: same major version, and the artifact's is not newer."""
    g = tuple(int(p) for p in game.split("."))
    a = tuple(int(p) for p in artifact.split("."))
    return g[0] == a[0] and g >= a


def _json_number(v: float) -> float | None:
    """Golden files store NaN (a missing input, or its output) as null."""
    return None if math.isnan(v) else float(v)


def _from_json_number(v: float | None) -> float:
    return math.nan if v is None else float(v)


def _golden(payload: Mapping[str, Any], inputs: Any) -> tuple[np.ndarray, np.ndarray]:
    x = to_float32(inputs)
    if x.ndim != 2 or len(x) == 0:
        raise ExportError("golden inputs must be a non-empty 2-D array (rows × features)")
    return x, evaluate_batch(payload, x)


def _check_payload(payload: Mapping[str, Any], n_inputs: int, outputs: Sequence[str]) -> None:
    errors = validate(SCHEMA_FILE, "payload", payload)
    if errors:
        raise ExportError("payload doesn't match the schema: " + "; ".join(errors[:5]))
    try:
        d_in, d_out, _ = build(payload)
    except PayloadShapeError as e:
        raise ExportError(f"payload shape: {e}") from None
    if d_in != n_inputs or d_out != len(outputs):
        raise ExportError(f"payload is {d_in}→{d_out}, but the manifest says {n_inputs} inputs and {len(outputs)} outputs")
    if payload["kind"] == "linear-ts" and list(payload["arms"]) != list(outputs):
        raise ExportError("linear-ts outputs must be the arm ids in order")


def build_artifact(
    payload: Mapping[str, Any],
    *,
    model_id: str,
    version: str,
    feature_schema: FeatureSchema,
    outputs: Sequence[str],
    golden_inputs: Any,
    card: ModelCard,
    metrics: Mapping[str, float] | None = None,
    library_outputs: Any | None = None,
    library_tolerance: float = 1e-6,
    run: TrackedRun | None = None,
    dataset: str | None = None,
    commit: str | None = None,
    model_api: str | None = None,
) -> Artifact:
    """Validates a payload and builds its manifest, golden vectors and model card.

    `library_outputs`: the source library's predictions for `golden_inputs`
    (e.g. `predict_proba`); the payload must reproduce them within
    `library_tolerance`. `run`: the tracked run that trained the model, which
    supplies the dataset and commit unless they are given. `model_api`
    defaults to the game's current MODEL_API_VERSION; an incompatible value is
    refused, since the game would not load it.
    """
    payload = dict(payload)
    outputs = list(outputs)
    _check_payload(payload, len(feature_schema.fields), outputs)

    kind = payload["kind"]
    cost = cost_ops(payload)
    if cost > COST_BUDGETS[kind]:
        raise ExportError(f"costOps {cost} exceeds the {kind} budget of {COST_BUDGETS[kind]}")
    data = canonical_bytes(payload)
    if len(data) > MAX_ARTIFACT_BYTES:
        raise ExportError(f"payload is {len(data)} bytes; the game reads at most {MAX_ARTIFACT_BYTES}")

    x, y = _golden(payload, golden_inputs)
    if library_outputs is not None:
        lib = np.asarray(library_outputs, dtype=np.float64).reshape(y.shape)
        both = ~(np.isnan(lib) & np.isnan(y))
        err = float(np.max(np.abs(lib - y)[both], initial=0.0))
        if not err <= library_tolerance:
            raise ExportError(f"payload outputs differ from the library's by {err:.3g} (> {library_tolerance:g})")

    if run is not None and dataset is None:
        # Datasets live in folders named by id, e.g. data/processed/ds-0007/manifest.json.
        dataset = run.config.dataset.parent.name if run.config.dataset else "none"
    if commit is None:
        from mlee.tracking import git_state

        g = git_state()
        commit = g.commit + ("-dirty" if g.dirty else "")

    manifest = {
        "modelId": model_id,
        "version": version,
        "kind": kind,
        "featureSchema": feature_schema.to_dict(),
        "outputs": outputs,
        "modelApi": model_api or model_api_version(),
        "sha256": sha256_hex(data),
        "costOps": cost,
        "trainedOn": {"dataset": dataset or "none", "commit": commit},
        "metrics": {k: float(v) for k, v in (metrics or {}).items()},
    }
    errors = validate(SCHEMA_FILE, "manifest", manifest)
    if errors:
        raise ExportError("manifest doesn't match the schema: " + "; ".join(errors[:5]))
    if not is_model_api_compatible(model_api_version(), manifest["modelApi"]):
        raise ExportError(f"model API {manifest['modelApi']} is not compatible with the game's {model_api_version()}")

    golden = {
        "modelId": model_id,
        "version": version,
        "payloadSha256": manifest["sha256"],
        "tolerance": GOLDEN_TOLERANCE,
        "inputs": [[_json_number(v) for v in row] for row in x],
        "outputs": [[_json_number(v) for v in row] for row in y],
    }
    run_info = {"runId": run.run_id, "experiment": run.config.experiment, "params": run.config.flat_params()} if run else None
    text = render_model_card(manifest, card, run_info, len(x))
    return Artifact(payload=payload, payload_bytes=data, manifest=manifest, golden=golden, card=text)


def render_model_card(manifest: Mapping[str, Any], card: ModelCard, run: Mapping[str, Any] | None, golden_rows: int) -> str:
    for name in ("purpose", "intended_use", "data"):
        if not getattr(card, name).strip():
            raise ExportError(f"model card '{name}' is empty")
    if not card.limits:
        raise ExportError("model card needs at least one limit")
    fs = manifest["featureSchema"]
    lines = [
        f"# Model card: {manifest['modelId']} {manifest['version']}",
        "",
        f"- **Kind:** `{manifest['kind']}`",
        f"- **Inputs:** feature set `{fs['name']}` v{fs['version']} ({len(fs['fields'])} fields): {', '.join(f'`{f}`' for f in fs['fields'])}",
        f"- **Outputs:** {', '.join(f'`{o}`' for o in manifest['outputs'])}",
        f"- **Payload SHA-256:** `{manifest['sha256']}`",
        f"- **Cost:** {manifest['costOps']} ops (budget {COST_BUDGETS[manifest['kind']]})",
        f"- **Model API:** {manifest['modelApi']} (loads on games with the same major version, not older)",
        "",
        "## Purpose",
        "",
        card.purpose.strip(),
        "",
        "## Intended use",
        "",
        card.intended_use.strip(),
        "",
        "## Data",
        "",
        card.data.strip(),
        "",
        f"Dataset: `{manifest['trainedOn']['dataset']}`. Code commit: `{manifest['trainedOn']['commit']}`.",
        "",
        "## Metrics",
        "",
    ]
    if manifest["metrics"]:
        lines += ["| Metric | Value |", "|---|---|"] + [f"| {k} | {v:.6g} |" for k, v in sorted(manifest["metrics"].items())]
    else:
        lines.append("None recorded.")
    if card.subgroup_metrics:
        names = sorted({m for group in card.subgroup_metrics.values() for m in group})
        lines += ["", "### By subgroup", "", "| Subgroup | " + " | ".join(names) + " |", "|---" * (len(names) + 1) + "|"]
        for group, values in sorted(card.subgroup_metrics.items()):
            lines.append(f"| {group} | " + " | ".join(f"{values[n]:.6g}" if n in values else "–" for n in names) + " |")
    lines += ["", "## Limits", ""] + [f"- {limit.strip()}" for limit in card.limits]
    if run:
        lines += ["", "## Training", "", f"MLflow run `{run['runId']}` in experiment `{run['experiment']}`."]
        if run["params"]:
            lines += ["", "| Param | Value |", "|---|---|"] + [f"| {k} | `{v}` |" for k, v in sorted(run["params"].items())]
    if card.notes.strip():
        lines += ["", "## Notes", "", card.notes.strip()]
    lines += [
        "",
        "## Verification",
        "",
        f"`golden.json` holds {golden_rows} float32 input rows and the outputs the game's evaluator must produce "
        f"(tolerance {GOLDEN_TOLERANCE:g}).",
        "",
    ]
    return "\n".join(lines)


def verify_artifact_dir(folder: str | Path, *, require_card: bool = True) -> dict[str, Any]:
    """Re-checks a written artifact folder; returns its manifest. Raises ExportError listing every problem.

    `require_card=False` accepts a folder without MODEL_CARD.md, like a promoted
    model folder (the card is kept in ml/model_cards/ instead).
    """
    folder = Path(folder)
    problems: list[str] = []
    needed = ARTIFACT_FILES if require_card else tuple(n for n in ARTIFACT_FILES if n != CARD_FILE)
    missing = [n for n in needed if not (folder / n).is_file()]
    if missing:
        raise ExportError(f"{folder}: missing {', '.join(missing)}")
    raw = (folder / PAYLOAD_FILE).read_bytes()
    try:
        manifest = json.loads((folder / MANIFEST_FILE).read_text(encoding="utf-8"))
        payload = json.loads(raw)
        golden = json.loads((folder / GOLDEN_FILE).read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        raise ExportError(f"{folder}: unreadable JSON: {e}") from None

    problems += [f"manifest {e}" for e in validate(SCHEMA_FILE, "manifest", manifest)]
    problems += [f"payload {e}" for e in validate(SCHEMA_FILE, "payload", payload)]
    if problems:
        raise ExportError(f"{folder}: " + "; ".join(problems[:8]))
    if sha256_hex(raw) != manifest["sha256"]:
        problems.append("payload SHA-256 doesn't match the manifest")
    if canonical_bytes(payload) != raw:
        problems.append("payload.json is not canonical JSON")
    if len(raw) > MAX_ARTIFACT_BYTES:
        problems.append(f"payload is {len(raw)} bytes (limit {MAX_ARTIFACT_BYTES})")
    if not is_model_api_compatible(model_api_version(), manifest["modelApi"]):
        problems.append(f"model API {manifest['modelApi']} is not compatible with the game's {model_api_version()}")
    if payload["kind"] != manifest["kind"]:
        problems.append(f"payload kind {payload['kind']} ≠ manifest kind {manifest['kind']}")
    else:
        cost = cost_ops(payload)
        if cost != manifest["costOps"]:
            problems.append(f"costOps {manifest['costOps']} in the manifest, {cost} computed")
        if cost > COST_BUDGETS[payload["kind"]]:
            problems.append(f"costOps {cost} exceeds the budget {COST_BUDGETS[payload['kind']]}")
        try:
            _check_payload(payload, len(manifest["featureSchema"]["fields"]), manifest["outputs"])
        except ExportError as e:
            problems.append(str(e))
    if not problems:
        if (golden.get("modelId"), golden.get("version"), golden.get("payloadSha256")) != (
            manifest["modelId"],
            manifest["version"],
            manifest["sha256"],
        ):
            problems.append("golden.json belongs to a different model or payload")
        else:
            x = np.array([[_from_json_number(v) for v in row] for row in golden["inputs"]])
            expected = np.array([[_from_json_number(v) for v in row] for row in golden["outputs"]])
            _, got = _golden(payload, x)
            both = ~(np.isnan(got) & np.isnan(expected))
            err = float(np.max(np.abs(got - expected)[both], initial=0.0)) if got.shape == expected.shape else math.inf
            if not err <= golden.get("tolerance", GOLDEN_TOLERANCE):
                problems.append(f"golden outputs differ from the payload's by {err:.3g}")
    if problems:
        raise ExportError(f"{folder}: " + "; ".join(problems))
    return manifest
