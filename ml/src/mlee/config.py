"""Experiment configs (living-ecosystem-engine task 4.2, Req 8.4–8.5).

Every training script takes one YAML file:

```yaml
experiment: profiler          # MLflow experiment name
run_name: gmm-k4              # optional, shown in the MLflow UI
seed: 1234                    # master seed; sub-seeds come from mlee.seeding.derive_seed
dataset: data/processed/ds-0007/manifest.json   # optional, relative to ml/
params:                       # free-form model settings, logged as MLflow params
  n_components: 4
  covariance_type: full
tags:                         # optional extra MLflow tags
  purpose: baseline
```

Unknown top-level keys and duplicate keys are errors, so a typo can't
silently fall back to a default.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from mlee.paths import repo_paths

NAME_PATTERN = re.compile(r"^[a-z][a-z0-9_-]*$")
MAX_SEED = 2**32 - 1
# MLflow rejects longer parameter values.
MAX_PARAM_LENGTH = 6000
_KEYS = {"experiment", "run_name", "seed", "dataset", "params", "tags"}


class ConfigError(ValueError):
    """The config file is missing, malformed or has invalid values."""


class _UniqueKeyLoader(yaml.SafeLoader):
    """Safe YAML loader that rejects duplicate mapping keys."""


def _construct_mapping(loader: _UniqueKeyLoader, node: yaml.MappingNode, deep: bool = False) -> dict[Any, Any]:
    seen: set[Any] = set()
    for key_node, _ in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in seen:
            raise ConfigError(f"duplicate key '{key}' at line {key_node.start_mark.line + 1}")
        seen.add(key)
    return loader.construct_mapping(node, deep=deep)


_UniqueKeyLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _construct_mapping)


@dataclass(frozen=True)
class ExperimentConfig:
    experiment: str
    seed: int
    params: Mapping[str, Any] = field(default_factory=dict)
    run_name: str | None = None
    # Absolute path to a dataset manifest, or None.
    dataset: Path | None = None
    tags: Mapping[str, str] = field(default_factory=dict)
    # File the config was read from, or None when built in code.
    source: Path | None = None

    def to_dict(self) -> dict[str, Any]:
        """Plain data for logging; `dataset` is relative to ml/ when possible."""
        dataset = None
        if self.dataset is not None:
            ml = repo_paths().ml
            dataset = self.dataset.relative_to(ml).as_posix() if self.dataset.is_relative_to(ml) else str(self.dataset)
        return {
            "experiment": self.experiment,
            "run_name": self.run_name,
            "seed": self.seed,
            "dataset": dataset,
            "params": dict(self.params),
            "tags": dict(self.tags),
        }

    def content_hash(self) -> str:
        """SHA-256 of the config content: same settings → same hash, whatever the key order or file layout."""
        return hashlib.sha256(canonical_json(self.to_dict()).encode("utf-8")).hexdigest()

    def flat_params(self) -> dict[str, str]:
        return flatten_params(self.params)


def canonical_json(value: Any) -> str:
    """Compact JSON with sorted keys (enough for hashing configs; artifact JSON gets its own writer in 4.3)."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def flatten_params(params: Mapping[str, Any], prefix: str = "") -> dict[str, str]:
    """Nested mappings become dotted keys; lists and scalars become strings, as MLflow params require."""
    out: dict[str, str] = {}
    for key, value in params.items():
        name = f"{prefix}{key}"
        if isinstance(value, Mapping):
            if not value:
                out[name] = "{}"
            out.update(flatten_params(value, f"{name}."))
            continue
        text = value if isinstance(value, str) else json.dumps(value, sort_keys=True, ensure_ascii=False)
        if len(text) > MAX_PARAM_LENGTH:
            raise ConfigError(f"param '{name}' is {len(text)} characters; MLflow allows {MAX_PARAM_LENGTH}")
        out[name] = text
    return out


def _check_tree(value: Any, where: str) -> None:
    """Params must be plain YAML data with string keys (no dates, no binary)."""
    if isinstance(value, Mapping):
        for k, v in value.items():
            if not isinstance(k, str) or not k:
                raise ConfigError(f"{where} has a non-string or empty key: {k!r}")
            if "." in k:
                raise ConfigError(f"{where} key '{k}' contains '.', which is reserved for nesting")
            _check_tree(v, f"{where}.{k}")
    elif isinstance(value, list):
        for i, v in enumerate(value):
            _check_tree(v, f"{where}[{i}]")
    elif value is not None and not isinstance(value, str | int | float | bool):
        raise ConfigError(f"{where} has unsupported value {value!r} ({type(value).__name__})")
    if isinstance(value, float) and value != value:
        raise ConfigError(f"{where} is NaN")


def parse_config(raw: Any, source: Path | None = None) -> ExperimentConfig:
    where = str(source) if source else "config"
    if not isinstance(raw, Mapping):
        raise ConfigError(f"{where}: top level must be a mapping")
    unknown = set(raw) - _KEYS
    if unknown:
        raise ConfigError(f"{where}: unknown key(s) {', '.join(sorted(map(str, unknown)))}; allowed: {', '.join(sorted(_KEYS))}")

    experiment = raw.get("experiment")
    if not isinstance(experiment, str) or not NAME_PATTERN.match(experiment):
        raise ConfigError(f"{where}: 'experiment' must match {NAME_PATTERN.pattern}, got {experiment!r}")

    seed = raw.get("seed")
    # bool is a subclass of int in Python; `seed: true` must not become 1.
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= MAX_SEED:
        raise ConfigError(f"{where}: 'seed' must be an integer in 0..{MAX_SEED}, got {seed!r}")

    run_name = raw.get("run_name")
    if run_name is not None and (not isinstance(run_name, str) or not run_name.strip()):
        raise ConfigError(f"{where}: 'run_name' must be a non-empty string")

    params = raw.get("params") or {}
    if not isinstance(params, Mapping):
        raise ConfigError(f"{where}: 'params' must be a mapping")
    _check_tree(params, "params")

    tags = raw.get("tags") or {}
    if not isinstance(tags, Mapping) or not all(isinstance(k, str) and isinstance(v, str) for k, v in tags.items()):
        raise ConfigError(f"{where}: 'tags' must map strings to strings")
    if any(k.startswith("mlee.") or k.startswith("mlflow.") for k in tags):
        raise ConfigError(f"{where}: tag names starting with 'mlee.' or 'mlflow.' are reserved")

    dataset = raw.get("dataset")
    dataset_path = None
    if dataset is not None:
        if not isinstance(dataset, str) or not dataset:
            raise ConfigError(f"{where}: 'dataset' must be a path string")
        p = Path(dataset)
        dataset_path = (p if p.is_absolute() else repo_paths().ml / p).resolve()

    return ExperimentConfig(
        experiment=experiment,
        seed=seed,
        params=params,
        run_name=run_name,
        dataset=dataset_path,
        tags=dict(tags),
        source=source,
    )


def load_config(path: str | Path) -> ExperimentConfig:
    path = Path(path).resolve()
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as e:
        raise ConfigError(f"can't read config {path}: {e}") from e
    try:
        raw = yaml.load(text, Loader=_UniqueKeyLoader)  # noqa: S506 - a SafeLoader subclass
    except yaml.YAMLError as e:
        raise ConfigError(f"{path}: invalid YAML: {e}") from e
    return parse_config(raw, path)
