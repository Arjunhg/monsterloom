"""Experiment configs and seeding (living-ecosystem-engine task 4.2, Req 8.4–8.5)."""

from __future__ import annotations

import random
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from mlee.config import ConfigError, ExperimentConfig, flatten_params, load_config, parse_config
from mlee.paths import repo_paths
from mlee.seeding import derive_seed, seed_everything, torch_available

CONFIGS = repo_paths().ml / "configs"


def write(tmp_path: Path, text: str) -> Path:
    p = tmp_path / "exp.yaml"
    p.write_text(text, encoding="utf-8")
    return p


def test_every_committed_config_loads():
    files = sorted(CONFIGS.glob("*.yaml"))
    assert files, "ml/configs/ has no configs"
    for f in files:
        cfg = load_config(f)
        assert cfg.source == f.resolve()


def test_smoke_config_contents():
    cfg = load_config(CONFIGS / "smoke.yaml")
    assert cfg.experiment == "smoke"
    assert cfg.seed == 20270101
    assert cfg.flat_params() == {
        "data.n_samples": "300",
        "data.n_features": "4",
        "data.centers": "3",
        "model.n_clusters": "3",
        "model.n_init": "4",
    }
    assert cfg.tags == {"purpose": "reproducibility-check"}


def test_dataset_path_is_relative_to_ml(tmp_path):
    cfg = load_config(write(tmp_path, "experiment: x\nseed: 1\ndataset: data/processed/ds-1/manifest.json\n"))
    assert cfg.dataset == (repo_paths().ml / "data/processed/ds-1/manifest.json").resolve()
    assert cfg.to_dict()["dataset"] == "data/processed/ds-1/manifest.json"


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("seed: 1\n", "'experiment'"),
        ("experiment: Profiler\nseed: 1\n", "'experiment'"),
        ("experiment: x\n", "'seed'"),
        ("experiment: x\nseed: true\n", "'seed'"),
        ("experiment: x\nseed: -1\n", "'seed'"),
        ("experiment: x\nseed: 4294967296\n", "'seed'"),
        ("experiment: x\nseed: 1.5\n", "'seed'"),
        ("experiment: x\nseed: 1\nparam: {a: 1}\n", "unknown key"),
        ("experiment: x\nseed: 1\nseed: 2\n", "duplicate key 'seed'"),
        ("experiment: x\nseed: 1\nparams: {a: 1, a: 2}\n", "duplicate key 'a'"),
        ("experiment: x\nseed: 1\nparams: [1, 2]\n", "'params' must be a mapping"),
        ("experiment: x\nseed: 1\nparams: {when: 2027-01-01}\n", "unsupported value"),
        ("experiment: x\nseed: 1\nparams: {lr: .nan}\n", "NaN"),
        ("experiment: x\nseed: 1\nparams: {a.b: 1}\n", "reserved for nesting"),
        ("experiment: x\nseed: 1\ntags: {mlee.seed: '1'}\n", "reserved"),
        ("experiment: x\nseed: 1\ntags: {a: 1}\n", "'tags'"),
        ("experiment: x\nseed: 1\nrun_name: ''\n", "'run_name'"),
        ("experiment: x\nseed: 1\ndataset: 3\n", "'dataset'"),
        ("- 1\n- 2\n", "top level must be a mapping"),
        ("experiment: [unclosed\n", "invalid YAML"),
        ("experiment: x\nseed: 1\nparams: !!python/object:os.system {}\n", "invalid YAML"),
    ],
)
def test_invalid_configs_are_rejected(tmp_path, text, message):
    with pytest.raises(ConfigError, match=message):
        load_config(write(tmp_path, text))


def test_missing_file_is_a_config_error(tmp_path):
    with pytest.raises(ConfigError, match="can't read config"):
        load_config(tmp_path / "nope.yaml")


def test_flatten_params_nests_and_stringifies():
    flat = flatten_params({"a": {"b": {"c": 1}, "d": [1, 2]}, "e": "x", "f": None, "g": True, "h": {}})
    assert flat == {"a.b.c": "1", "a.d": "[1, 2]", "e": "x", "f": "null", "g": "true", "h": "{}"}


def test_too_long_params_are_rejected():
    with pytest.raises(ConfigError, match="MLflow allows"):
        flatten_params({"weights": list(range(5000))})


def test_content_hash_ignores_key_order_and_comments(tmp_path):
    a = load_config(write(tmp_path, "experiment: x\nseed: 3\nparams: {a: 1, b: {c: 2}}\n"))
    b_path = tmp_path / "b.yaml"
    b_path.write_text("# comment\nparams:\n  b:\n    c: 2\n  a: 1\nseed: 3\nexperiment: x\n", encoding="utf-8")
    b = load_config(b_path)
    assert a.content_hash() == b.content_hash()
    c = parse_config({"experiment": "x", "seed": 3, "params": {"a": 1, "b": {"c": 3}}})
    assert c.content_hash() != a.content_hash()


@given(st.integers(0, 2**32 - 1), st.text(min_size=1, max_size=20))
def test_derive_seed_is_in_range_and_stable(seed, name):
    s = derive_seed(seed, name)
    assert 0 <= s <= 2**32 - 1
    assert s == derive_seed(seed, name)


def test_derive_seed_golden_values():
    # Fixed values: a change here would silently change every derived seed.
    assert derive_seed(0, "model") == 2942762450
    assert derive_seed(20270101, "split") == 3218665958
    assert derive_seed(1, "a") != derive_seed(1, "b")
    assert derive_seed(1, "a") != derive_seed(2, "a")


def draws() -> tuple[float, float, list[float] | None]:
    torch_draw = None
    if torch_available():
        import torch

        torch_draw = torch.rand(3).tolist()
    return random.random(), float(np.random.rand()), torch_draw


def test_seed_everything_reproduces_global_draws():
    seed_everything(42)
    first = draws()
    seed_everything(42)
    assert draws() == first
    seed_everything(43)
    assert draws() != first


def test_seed_state_generators_are_independent_and_stable():
    state = seed_everything(7)
    a = state.rng("split").random(4)
    b = state.rng("model").random(4)
    assert not np.array_equal(a, b)
    assert np.array_equal(seed_everything(7).rng("split").random(4), a)


@pytest.mark.parametrize("bad", [-1, 2**32, True, 1.0])
def test_seed_everything_rejects_bad_seeds(bad):
    with pytest.raises(ValueError):
        seed_everything(bad)


def test_config_built_in_code():
    cfg = ExperimentConfig(experiment="x", seed=1, params={"a": 1})
    assert cfg.to_dict() == {"experiment": "x", "run_name": None, "seed": 1, "dataset": None, "params": {"a": 1}, "tags": {}}
