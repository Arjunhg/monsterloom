"""Promote a verified artifact into the game (living-ecosystem-engine task 4.3).

Copies `manifest.json` and `payload.json` to
`public/models/<modelId>/<version>/`, points the model set's entry for that
model at them in `public/models/index.json`, and copies the model card to
`ml/model_cards/<modelId>.md` (committed, outside the shipped build).

Rules:
- The artifact is verified again first (`verify_artifact_dir`).
- A published version is immutable: promoting different bytes to an existing
  `<modelId>/<version>/` fails. Promoting the same bytes again is a no-op.
- Everything under `public/models/` ships with the game, so its total size
  must stay within 300 KB. Old versions are never deleted automatically;
  ones no set references are listed so they can be removed by hand.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from mlee.export.artifact import (
    CARD_FILE,
    MANIFEST_FILE,
    PAYLOAD_FILE,
    SCHEMA_FILE,
    ExportError,
    verify_artifact_dir,
)
from mlee.paths import repo_paths
from mlee.schemas import load_bundle, validate

# Whole shipped model folder (design: Performance budgets).
SHIP_BUDGET_BYTES = 300 * 1024
INDEX_FILE = "index.json"


@dataclass
class PromoteResult:
    model_id: str
    version: str
    set_id: str
    written: list[Path] = field(default_factory=list)
    unchanged: list[Path] = field(default_factory=list)
    previous: dict[str, Any] | None = None
    shipped_bytes: int = 0
    unreferenced: list[str] = field(default_factory=list)
    dry_run: bool = False


def _pattern(definition: str, prop: str) -> re.Pattern[str]:
    spec = load_bundle(SCHEMA_FILE)["$defs"][definition]["properties"][prop]
    return re.compile(spec["pattern"])


def index_bytes(index: dict[str, Any]) -> bytes:
    return (json.dumps(index, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")


def _shipped_files(models_root: Path) -> dict[str, int]:
    return {p.relative_to(models_root).as_posix(): p.stat().st_size for p in models_root.rglob("*") if p.is_file()}


def promote(
    artifact_dir: str | Path,
    set_id: str,
    *,
    models_root: Path | None = None,
    cards_root: Path | None = None,
    dry_run: bool = False,
) -> PromoteResult:
    paths = repo_paths()
    models_root = models_root or paths.public_models
    cards_root = cards_root or paths.ml / "model_cards"
    artifact_dir = Path(artifact_dir)

    manifest = verify_artifact_dir(artifact_dir)
    model_id, version = manifest["modelId"], manifest["version"]
    if not _pattern("indexEntry", "modelId").match(set_id):
        raise ExportError(f"set id {set_id!r} must be lowercase letters, digits, '-' or '_'")

    rel = {name: f"{model_id}/{version}/{name}" for name in (MANIFEST_FILE, PAYLOAD_FILE)}
    path_pattern = _pattern("indexEntry", "manifest")
    for r in rel.values():
        if not path_pattern.match(r):
            raise ExportError(f"artifact path {r!r} is not a path the game may read")

    index_path = models_root / INDEX_FILE
    index = json.loads(index_path.read_text(encoding="utf-8"))
    errors = validate(SCHEMA_FILE, "index", index)
    if errors:
        raise ExportError(f"{index_path} is invalid: " + "; ".join(errors[:5]))

    result = PromoteResult(model_id, version, set_id, dry_run=dry_run)
    sources = {MANIFEST_FILE: (artifact_dir / MANIFEST_FILE).read_bytes(), PAYLOAD_FILE: (artifact_dir / PAYLOAD_FILE).read_bytes()}
    for name, data in sources.items():
        target = models_root / rel[name]
        if target.exists():
            if target.read_bytes() != data:
                raise ExportError(f"{target} exists with different content; bump the version instead of overwriting")
            result.unchanged.append(target)

    models = index["sets"].setdefault(set_id, {"models": []})["models"]
    entry = {"modelId": model_id, "manifest": rel[MANIFEST_FILE], "payload": rel[PAYLOAD_FILE]}
    for i, existing in enumerate(models):
        if existing["modelId"] == model_id:
            result.previous = existing
            models[i] = entry
            break
    else:
        models.append(entry)
    models.sort(key=lambda e: e["modelId"])
    errors = validate(SCHEMA_FILE, "index", index)
    if errors:
        raise ExportError("updated index is invalid: " + "; ".join(errors[:5]))

    # Size of everything that will ship once written.
    shipped = _shipped_files(models_root)
    shipped[INDEX_FILE] = len(index_bytes(index))
    for name, data in sources.items():
        shipped[rel[name]] = len(data)
    result.shipped_bytes = sum(shipped.values())
    if result.shipped_bytes > SHIP_BUDGET_BYTES:
        raise ExportError(f"public/models would be {result.shipped_bytes} bytes; the budget is {SHIP_BUDGET_BYTES}")
    referenced = {INDEX_FILE} | {e[k] for s in index["sets"].values() for e in s["models"] for k in ("manifest", "payload")}
    result.unreferenced = sorted(p for p in shipped if p not in referenced)

    if dry_run:
        return result
    for name, data in sources.items():
        target = models_root / rel[name]
        if target not in result.unchanged:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            result.written.append(target)
    index_path.write_bytes(index_bytes(index))
    result.written.append(index_path)
    cards_root.mkdir(parents=True, exist_ok=True)
    card = cards_root / f"{model_id}.md"
    card.write_bytes((artifact_dir / CARD_FILE).read_bytes())
    result.written.append(card)
    return result
