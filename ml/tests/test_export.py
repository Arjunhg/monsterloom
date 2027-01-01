"""Artifact export (living-ecosystem-engine task 4.3, Req 2.2, 8.7, 8.8)."""

from __future__ import annotations

import hashlib
import json
import math
import re
import struct
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from mlee import cli
from mlee.config import load_config, parse_config
from mlee.export import artifact as artifact_mod
from mlee.export import promote as promote_mod
from mlee.export.artifact import (
    CARD_FILE,
    GOLDEN_FILE,
    MANIFEST_FILE,
    MAX_ARTIFACT_BYTES,
    PAYLOAD_FILE,
    ExportError,
    FeatureSchema,
    ModelCard,
    build_artifact,
    is_model_api_compatible,
    model_api_version,
    verify_artifact_dir,
)
from mlee.export.canonical import CanonicalJsonError, canonical_bytes, canonical_json, format_number
from mlee.export.cost import COST_BUDGETS, cost_ops
from mlee.export.payloads import (
    UnsupportedModelError,
    gmm_payload,
    isotonic_payload,
    linear_ts_payload,
    mlp_payload,
    scaler_dict,
    xgboost_payload,
)
from mlee.export.promote import index_bytes, promote
from mlee.export.reference import PayloadShapeError, build, evaluate_batch
from mlee.paths import repo_paths
from mlee.seeding import torch_available
from mlee.tracking import TrackingStore, tracked_run

ROOT = repo_paths().root
FIXTURES = ROOT / "tests" / "fixtures" / "mlee"
CARD = ModelCard(purpose="Test.", intended_use="Tests.", data="Synthetic.", limits=["Test only."])
needs_torch = pytest.mark.skipif(not torch_available(), reason="needs the 'rl' extra")


def calibration_payload(n: int = 3) -> dict:
    return {"kind": "calibration", "formatVersion": 1, "x": [float(i) for i in range(n)], "y": [i / max(1, n - 1) for i in range(n)]}


def artifact(payload: dict | None = None, **kw):
    payload = payload or calibration_payload()
    d = kw.pop("inputs", 1)
    args = {
        "model_id": "test-model",
        "version": "1.0.0",
        "feature_schema": FeatureSchema("test-model", 1, [f"f{i}" for i in range(d)]),
        "outputs": ["p"],
        "golden_inputs": [[0.5] * d, [1.5] * d],
        "card": CARD,
        "dataset": "synthetic",
        "commit": "abc",
    }
    args.update(kw)
    return build_artifact(payload, **args)


# --- canonical JSON ------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "text"),
    [
        (0.0, "0"),
        (-0.0, "0"),
        (1.0, "1"),
        (-1.5, "-1.5"),
        (100.0, "100"),
        (0.1 + 0.2, "0.30000000000000004"),
        (1e-6, "0.000001"),
        (1e-7, "1e-7"),
        (1.5e-7, "1.5e-7"),
        (1e20, "100000000000000000000"),
        (1e21, "1e+21"),
        (1.2345e21, "1.2345e+21"),
        (5e-324, "5e-324"),
        (1.7976931348623157e308, "1.7976931348623157e+308"),
        (2.0**53, "9007199254740992"),
        (123456789012345680000.0, "123456789012345680000"),
        (7, "7"),
        (-(2**53 - 1), "-9007199254740991"),
    ],
)
def test_numbers_are_written_like_javascript(value, text):
    assert format_number(value) == text


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf, 2**53 + 1, -(2**53 + 1), 10**400, True])
def test_numbers_javascript_cannot_hold_are_rejected(bad):
    with pytest.raises(CanonicalJsonError):
        format_number(bad)


def test_large_integers_are_fine_when_exact():
    assert format_number(2**53) == format_number(float(2**53)) == "9007199254740992"
    assert format_number(10**21) == "1e+21"
    # 31506313075203630 has no exact float64 (the nearest is ...632), so as a Python int it is rejected.
    with pytest.raises(CanonicalJsonError):
        format_number(31506313075203630)


def test_documents_are_sorted_and_compact():
    assert canonical_json({"b": [1, 2.0, None], "a": {"d": True, "c": "x"}}) == '{"a":{"c":"x","d":true},"b":[1,2,null]}'
    # UTF-16 order: U+1F600 starts with unit 0xD83D, which sorts before U+FB00 (0xFB00),
    # although its code point is larger.
    assert canonical_json({"\ufb00": 1, "\U0001f600": 2}) == '{"\U0001f600":2,"\ufb00":1}'
    assert canonical_json("a\"b\\c\n\u0001\u007f\ud800é") == '"a\\"b\\\\c\\n\\u0001\u007f\\ud800é"'
    assert canonical_json(np.array([np.float32(0.5), np.int64(3)])) == "[0.5,3]"
    assert canonical_json([np.float64(0.1), np.int32(-2), np.bool_(True)]) == "[0.1,-2,true]"
    assert canonical_json(np.float64(1e21)) == "1e+21"
    with pytest.raises(CanonicalJsonError, match="not a string"):
        canonical_json({1: 2})
    with pytest.raises(CanonicalJsonError, match=r"\$\.a\[1\]"):
        canonical_json({"a": [0, math.nan]})
    with pytest.raises(CanonicalJsonError):
        canonical_json({"a": object()})


@settings(max_examples=500)
@given(st.floats(allow_nan=False, allow_infinity=False))
def test_every_finite_float_round_trips(x):
    text = format_number(x)
    # JavaScript reads every JSON number as float64; float() does the same here.
    assert float(text) == x
    assert float(json.loads(text)) == x


json_values = st.recursive(
    st.none() | st.booleans() | st.integers(-(2**53 - 1), 2**53 - 1) | st.floats(allow_nan=False, allow_infinity=False) | st.text(),
    lambda inner: st.lists(inner, max_size=4) | st.dictionaries(st.text(), inner, max_size=4),
    max_leaves=20,
)


@settings(max_examples=300)
@given(json_values)
def test_canonical_json_is_valid_json_and_idempotent(value):
    text = canonical_json(value)
    text.encode("utf-8")  # lone surrogates are escaped, so the text always encodes
    # Read numbers the way JavaScript does: every one is a float64.
    back = json.loads(text, parse_int=float)
    assert canonical_json(back) == text


def test_shared_cases_match_python():
    """The cases TS checks (tests/mlee/unit/canonicalJson.test.ts) are what Python writes today."""
    cases = json.loads((FIXTURES / "canonical" / "cases.json").read_text("ascii"))
    for c in cases["numbers"]:
        x = struct.unpack(">d", bytes.fromhex(c["bits"]))[0]
        assert format_number(x) == c["text"]
    for doc in cases["documents"]:
        assert canonical_json(json.loads(doc["canonical"])) == doc["canonical"]
        assert hashlib.sha256(doc["canonical"].encode("utf-8")).hexdigest() == doc["sha256"]


# --- cost -----------------------------------------------------------------------


def test_cost_budgets_match_the_game():
    ts = (ROOT / "src" / "data" / "mlee.ts").read_text("utf-8")
    found = {k.strip("'"): int(v.replace("_", "")) for k, v in re.findall(r"('?[\w-]+'?): \{ costOps: ([\d_]+)", ts)}
    assert found == COST_BUDGETS


def test_costs_match_the_ts_fixtures():
    for kind in COST_BUDGETS:
        payload = json.loads((FIXTURES / "models" / kind / "payload.json").read_text("utf-8"))
        manifest = json.loads((FIXTURES / "models" / kind / "manifest.json").read_text("utf-8"))
        assert cost_ops(payload) == manifest["costOps"]


# --- payload exporters ----------------------------------------------------------


@pytest.mark.parametrize("ctype", ["full", "tied", "diag", "spherical"])
def test_gmm_payload_reproduces_predict_proba(ctype):
    from sklearn.mixture import GaussianMixture
    from sklearn.preprocessing import StandardScaler

    rng = np.random.default_rng(1)
    x = np.concatenate([rng.normal(0, 1, (100, 3)), rng.normal(4, 2, (100, 3))]) * [1, 10, 0.1]
    scaler = StandardScaler().fit(x)
    gm = GaussianMixture(2, covariance_type=ctype, random_state=0).fit(scaler.transform(x))
    payload = gmm_payload(gm, scaler)
    assert payload["covarianceType"] == ("full" if ctype in ("full", "tied") else "diag")
    x32 = x[:20].astype(np.float32).astype(np.float64)
    np.testing.assert_allclose(evaluate_batch(payload, x32), gm.predict_proba(scaler.transform(x32)), atol=1e-10)


def test_xgboost_regression_and_missing_values():
    import xgboost as xgb

    rng = np.random.default_rng(2)
    x = rng.normal(size=(300, 3)).astype(np.float32)
    x[rng.random((300, 3)) < 0.1] = np.nan
    y = np.nan_to_num(x[:, 0]) * 2 + 1
    booster = xgb.train({"objective": "reg:squarederror", "max_depth": 4, "nthread": 1, "seed": 0}, xgb.DMatrix(x, label=y), 15)
    payload = xgboost_payload(booster)
    assert payload["objective"] == "identity"
    np.testing.assert_allclose(evaluate_batch(payload, x[:50])[:, 0], booster.predict(xgb.DMatrix(x[:50])), atol=1e-5)


def test_xgboost_classifier_wrapper_and_multiclass_rejected():
    import xgboost as xgb

    rng = np.random.default_rng(3)
    x = rng.normal(size=(120, 2)).astype(np.float32)
    clf = xgb.XGBClassifier(n_estimators=3, max_depth=2, n_jobs=1).fit(x, (x[:, 0] > 0).astype(int))
    p = xgboost_payload(clf)
    np.testing.assert_allclose(evaluate_batch(p, x[:10])[:, 0], clf.predict_proba(x[:10])[:, 1], atol=1e-5)
    multi = xgb.XGBClassifier(n_estimators=2, max_depth=2, n_jobs=1).fit(x, (x[:, 0] > 0).astype(int) + (x[:, 1] > 0))
    with pytest.raises(UnsupportedModelError, match="objective|more than one output"):
        xgboost_payload(multi)


def test_isotonic_needs_clip():
    from sklearn.isotonic import IsotonicRegression

    x = np.linspace(0, 1, 50)
    y = (x > 0.5).astype(float)
    assert isotonic_payload(IsotonicRegression(out_of_bounds="clip").fit(x, y))["kind"] == "calibration"
    with pytest.raises(UnsupportedModelError, match="clip"):
        isotonic_payload(IsotonicRegression().fit(x, y))


def test_scaler_without_mean_is_rejected():
    from sklearn.preprocessing import StandardScaler

    with pytest.raises(UnsupportedModelError, match="with_mean"):
        scaler_dict(StandardScaler(with_mean=False).fit(np.ones((3, 2))))
    assert scaler_dict(None) is None


@needs_torch
def test_mlp_payload_layers_and_rejections():
    import torch
    from torch import nn

    torch.manual_seed(0)
    net = nn.Sequential(nn.Linear(3, 4), nn.ReLU(), nn.Dropout(0.1), nn.Linear(4, 2, bias=False), nn.Identity())
    net.eval()
    p = mlp_payload(net)
    assert [(L["inSize"], L["outSize"], L["activation"]) for L in p["layers"]] == [(3, 4, "relu"), (4, 2, "linear")]
    assert p["layers"][1]["bias"] == [0.0, 0.0]
    x = np.random.default_rng(0).normal(size=(5, 3)).astype(np.float32)
    with torch.no_grad():
        want = net(torch.tensor(x)).numpy()
    np.testing.assert_allclose(evaluate_batch(p, x), want, atol=1e-6)
    with pytest.raises(UnsupportedModelError, match="Sigmoid"):
        mlp_payload(nn.Sequential(nn.Linear(2, 2), nn.Sigmoid()))
    with pytest.raises(UnsupportedModelError, match="must follow a Linear"):
        mlp_payload(nn.Sequential(nn.Tanh(), nn.Linear(2, 2)))


def test_linear_ts_payload_symmetrises_and_checks_shapes():
    cov = np.array([[[2.0, 0.5 + 1e-15], [0.5, 1.0]]])
    p = linear_ts_payload(["a"], [[0.0, 1.0]], cov, 0.1)
    c = np.array(p["priors"][0]["cov"]).reshape(2, 2)
    assert c[0, 1] == c[1, 0]
    with pytest.raises(UnsupportedModelError):
        linear_ts_payload(["a", "b"], [[0.0, 1.0]], cov, 0.1)


def test_reference_rejects_bad_shapes():
    bad = calibration_payload()
    bad["x"] = [0.0, 0.0, 1.0]
    with pytest.raises(PayloadShapeError, match="strictly increasing"):
        build(bad)
    not_spd = linear_ts_payload(["a"], [[0.0, 0.0]], [[[1.0, 2.0], [2.0, 1.0]]], 1.0)
    with pytest.raises(PayloadShapeError, match="positive definite"):
        build(not_spd)


# --- build, write, verify ------------------------------------------------------


def test_build_artifact_manifest_and_golden():
    a = artifact(metrics={"brier": 0.1})
    m = a.manifest
    assert m["sha256"] == hashlib.sha256(a.payload_bytes).hexdigest()
    assert a.payload_bytes == canonical_bytes(a.payload)
    assert m["costOps"] == cost_ops(a.payload) == math.ceil(math.log2(3)) + 4
    assert m["trainedOn"] == {"dataset": "synthetic", "commit": "abc"}
    assert m["metrics"] == {"brier": 0.1}
    assert a.golden["payloadSha256"] == m["sha256"]
    assert a.golden["outputs"] == [[0.25], [0.75]]
    assert "## Limits" in a.card and "- Test only." in a.card


def test_golden_inputs_are_float32_and_nan_becomes_null():
    a = artifact(golden_inputs=[[0.1], [math.nan]])
    assert a.golden["inputs"] == [[float(np.float32(0.1))], [None]]
    assert a.golden["outputs"][1] == [None]


def test_default_commit():
    a = artifact(commit=None)
    assert re.fullmatch(r"([0-9a-f]{40}(-dirty)?|unknown)", a.manifest["trainedOn"]["commit"])


def test_model_api_defaults_to_the_game_value():
    # The schema publishes MODEL_API_VERSION from src/ai/contracts.ts (checked by tests/mlee/unit/schemas.test.ts).
    ts = (ROOT / "src" / "ai" / "contracts.ts").read_text("utf-8")
    game = re.search(r"export const MODEL_API_VERSION = '([0-9.]+)';", ts).group(1)
    assert model_api_version() == game
    assert artifact().manifest["modelApi"] == game
    assert "- **Model API:** " + game in artifact().card


@pytest.mark.parametrize(
    ("game", "artifact_api", "ok"),
    [("1.0.0", "1.0.0", True), ("1.4.2", "1.0.0", True), ("1.4.2", "1.5.0", False), ("2.0.0", "1.9.9", False), ("10.0.0", "9.0.0", False)],
)
def test_model_api_rule_matches_the_registry(game, artifact_api, ok):
    assert is_model_api_compatible(game, artifact_api) is ok


def test_incompatible_model_api_is_refused(tmp_path, monkeypatch):
    major, minor, patch = (int(p) for p in model_api_version().split("."))
    with pytest.raises(ExportError, match="not compatible"):
        artifact(model_api=f"{major}.{minor + 1}.{patch}")
    with pytest.raises(ExportError, match="not compatible"):
        artifact(model_api=f"{major + 1}.0.0")
    # An artifact built for this game fails verification once the game moves to a new major.
    folder = artifact().write(tmp_path / "a")
    monkeypatch.setattr(artifact_mod, "model_api_version", lambda: f"{major + 1}.0.0")
    with pytest.raises(ExportError, match="not compatible"):
        verify_artifact_dir(folder)


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"payload": {"kind": "calibration", "formatVersion": 2, "x": [0, 1], "y": [0, 1]}}, "schema"),
        ({"payload": {**calibration_payload(), "x": [1.0, 0.0, 2.0]}}, "strictly increasing"),
        ({"inputs": 2}, "1 inputs|2 inputs"),
        ({"outputs": ["a", "b"]}, "2 outputs"),
        ({"library_outputs": [[0.25], [0.8]]}, "differ from the library"),
        ({"model_id": "Bad Id"}, "manifest"),
        ({"version": "1.0"}, "manifest"),
        ({"golden_inputs": []}, "golden inputs"),
        ({"card": ModelCard(purpose=" ", intended_use="x", data="x", limits=["x"])}, "purpose"),
        ({"card": ModelCard(purpose="x", intended_use="x", data="x", limits=[])}, "limit"),
    ],
)
def test_build_artifact_rejects(kwargs, message):
    payload = kwargs.pop("payload", None)
    with pytest.raises(ExportError, match=message):
        artifact(payload, **kwargs)


def test_cost_and_size_limits():
    big_mlp = {
        "kind": "mlp",
        "formatVersion": 1,
        "layers": [{"inSize": 100, "outSize": 200, "weights": [0.0] * 20000, "bias": [0.0] * 200, "activation": "linear"}],
    }
    with pytest.raises(ExportError, match="exceeds the mlp budget"):
        artifact(big_mlp, inputs=100, outputs=[f"o{i}" for i in range(200)], golden_inputs=[[0.0] * 100])
    # 300 complete trees of depth 6: cheap to evaluate (2102 ops) but too many bytes.
    n, internal = 127, 63
    tree = {
        "feature": [i % 4 if i < internal else -1 for i in range(n)],
        "threshold": [0.123456789 if i < internal else 0.0 for i in range(n)],
        "left": [2 * i + 1 if i < internal else -1 for i in range(n)],
        "right": [2 * i + 2 if i < internal else -1 for i in range(n)],
        "defaultLeft": [True] * internal + [False] * (n - internal),
        "value": [0.0 if i < internal else 0.0123456789 for i in range(n)],
    }
    trees = {"kind": "trees", "formatVersion": 1, "nFeatures": 4, "baseMargin": 0.0, "objective": "logistic", "trees": [tree] * 300}
    assert cost_ops(trees) <= COST_BUDGETS["trees"]
    assert len(canonical_bytes(trees)) > MAX_ARTIFACT_BYTES
    with pytest.raises(ExportError, match="reads at most"):
        artifact(trees, inputs=4)


def test_linear_ts_outputs_must_be_the_arms():
    p = linear_ts_payload(["a", "b"], [[0.0], [1.0]], [[[1.0]], [[1.0]]], 0.5)
    assert artifact(p, outputs=["a", "b"]).manifest["outputs"] == ["a", "b"]
    with pytest.raises(ExportError, match="arm ids"):
        artifact(p, outputs=["b", "a"])


def test_write_and_verify(tmp_path):
    a = artifact()
    folder = a.write(tmp_path / "a")
    assert sorted(p.name for p in folder.iterdir()) == sorted([PAYLOAD_FILE, MANIFEST_FILE, GOLDEN_FILE, CARD_FILE])
    assert (folder / PAYLOAD_FILE).read_bytes() == a.payload_bytes
    assert verify_artifact_dir(folder) == a.manifest


@pytest.mark.parametrize(
    ("tamper", "message"),
    [
        (lambda f: (f / PAYLOAD_FILE).write_bytes((f / PAYLOAD_FILE).read_bytes().replace(b"0.5", b"0.6")), "SHA-256"),
        (lambda f: (f / PAYLOAD_FILE).write_text(json.dumps(json.loads((f / PAYLOAD_FILE).read_text()), indent=1)), "canonical"),
        (lambda f: _edit(f / MANIFEST_FILE, costOps=99), "costOps"),
        (lambda f: _edit(f / MANIFEST_FILE, outputs=["p", "q"]), "outputs"),
        (lambda f: _edit(f / GOLDEN_FILE, outputs=[[0.3], [0.75]]), "golden outputs"),
        (lambda f: _edit(f / GOLDEN_FILE, payloadSha256="0" * 64), "different model"),
        (lambda f: (f / CARD_FILE).unlink(), "missing MODEL_CARD.md"),
        (lambda f: (f / MANIFEST_FILE).write_text("{"), "unreadable"),
        (lambda f: _edit(f / MANIFEST_FILE, kind="mlp"), "kind"),
    ],
)
def test_verify_catches_tampering(tmp_path, tamper, message):
    folder = artifact().write(tmp_path / "a")
    tamper(folder)
    with pytest.raises(ExportError, match=message):
        verify_artifact_dir(folder)


def _edit(path: Path, **changes) -> None:
    data = json.loads(path.read_text("utf-8"))
    data.update(changes)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_committed_fixtures_verify():
    exported = FIXTURES / "exported"
    index = json.loads((exported / "index.json").read_text("utf-8"))
    for e in index["sets"]["examples"]["models"]:
        verify_artifact_dir((exported / e["manifest"]).parent, require_card=False)


# --- promote ---------------------------------------------------------------------


@pytest.fixture
def models_root(tmp_path) -> Path:
    root = tmp_path / "public-models"
    root.mkdir()
    (root / "index.json").write_bytes(index_bytes({"formatVersion": 1, "sets": {}}))
    return root


def test_promote_writes_files_index_and_card(tmp_path, models_root):
    folder = artifact().write(tmp_path / "a")
    cards = tmp_path / "cards"
    r = promote(folder, "default", models_root=models_root, cards_root=cards)
    assert (models_root / "test-model/1.0.0/payload.json").read_bytes() == (folder / PAYLOAD_FILE).read_bytes()
    assert (models_root / "test-model/1.0.0/manifest.json").is_file()
    assert not (models_root / "test-model/1.0.0" / CARD_FILE).exists()
    assert (cards / "test-model.md").read_text("utf-8").startswith("# Model card: test-model 1.0.0")
    index = json.loads((models_root / "index.json").read_text("utf-8"))
    assert index["sets"]["default"]["models"] == [
        {"modelId": "test-model", "manifest": "test-model/1.0.0/manifest.json", "payload": "test-model/1.0.0/payload.json"}
    ]
    assert r.previous is None and r.unreferenced == []

    again = promote(folder, "default", models_root=models_root, cards_root=cards)
    assert len(again.unchanged) == 2


def test_promoted_versions_are_immutable(tmp_path, models_root):
    promote(artifact().write(tmp_path / "a"), "default", models_root=models_root, cards_root=tmp_path / "c")
    changed = artifact(calibration_payload(4)).write(tmp_path / "b")
    with pytest.raises(ExportError, match="bump the version"):
        promote(changed, "default", models_root=models_root, cards_root=tmp_path / "c")
    newer = artifact(calibration_payload(4), version="1.1.0").write(tmp_path / "c2")
    r = promote(newer, "default", models_root=models_root, cards_root=tmp_path / "c")
    assert r.previous["manifest"] == "test-model/1.0.0/manifest.json"
    assert r.unreferenced == ["test-model/1.0.0/manifest.json", "test-model/1.0.0/payload.json"]
    assert (models_root / "test-model/1.0.0/payload.json").exists()  # never deleted automatically


def test_promote_dry_run_budget_and_set_id(tmp_path, models_root, monkeypatch):
    folder = artifact().write(tmp_path / "a")
    before = (models_root / "index.json").read_bytes()
    r = promote(folder, "default", models_root=models_root, cards_root=tmp_path / "c", dry_run=True)
    assert r.dry_run and not r.written
    assert (models_root / "index.json").read_bytes() == before
    assert not (models_root / "test-model").exists()
    with pytest.raises(ExportError, match="set id"):
        promote(folder, "Bad Set", models_root=models_root, cards_root=tmp_path / "c")
    monkeypatch.setattr(promote_mod, "SHIP_BUDGET_BYTES", 100)
    with pytest.raises(ExportError, match="budget"):
        promote(folder, "default", models_root=models_root, cards_root=tmp_path / "c")


def test_promote_cli_dry_run_on_the_real_models_folder(tmp_path, capsys):
    real_index = (repo_paths().public_models / "index.json").read_bytes()
    folder = artifact().write(tmp_path / "a")
    assert cli.main(["promote", str(folder), "--set", "default", "--dry-run"]) == 0
    assert "would promote test-model 1.0.0 into set 'default'" in capsys.readouterr().out
    assert (repo_paths().public_models / "index.json").read_bytes() == real_index


def test_cli_verify_and_errors(tmp_path, capsys):
    folder = artifact().write(tmp_path / "a")
    assert cli.main(["verify", str(folder)]) == 0
    assert "ok  test-model 1.0.0" in capsys.readouterr().out
    (folder / GOLDEN_FILE).unlink()
    assert cli.main(["verify", str(folder)]) == 1
    assert "missing golden.json" in capsys.readouterr().err


# --- runs and reproducibility -----------------------------------------------------


@pytest.fixture(scope="module")
def store(tmp_path_factory) -> TrackingStore:
    return TrackingStore(tmp_path_factory.mktemp("mlruns"))


def test_export_run(store, tmp_path, capsys):
    cfg = parse_config({"experiment": "export-run", "seed": 1})
    with tracked_run(cfg, store=store) as run:
        artifact(run=run).log_to(run)
    with tracked_run(cfg, store=store) as bare:
        pass
    out = tmp_path / "artifacts"
    args = ["export", run.run_id, "--store", str(store.root), "--out", str(out)]
    assert cli.main(args) == 0
    target = out / "test-model" / "1.0.0"
    assert verify_artifact_dir(target)["modelId"] == "test-model"
    assert f"MLflow run `{run.run_id}`" in (target / CARD_FILE).read_text("utf-8")
    assert cli.main(args) == 0  # same content again: fine
    (target / CARD_FILE).write_text("changed", encoding="utf-8")
    assert cli.main(args) == 1
    assert "--force" in capsys.readouterr().err
    assert cli.main([*args, "--force"]) == 0
    assert cli.main(["export", bare.run_id, "--store", str(store.root), "--out", str(out)]) == 1
    assert "no logged artifact" in capsys.readouterr().err
    assert cli.main(["export", "0" * 32, "--store", str(store.root), "--out", str(out)]) == 1
    assert "not found" in capsys.readouterr().err


@needs_torch
def test_examples_are_reproducible_and_match_the_committed_fixtures(store):
    from mlee.export.examples import train_examples

    cfg = load_config(repo_paths().ml / "configs" / "export-examples.yaml")
    hashes = []
    for _ in range(2):
        with tracked_run(cfg, store=store) as run:
            hashes.append({a.model_id: a.sha256 for a in train_examples(run)})
    assert hashes[0] == hashes[1], "same config and seed must give byte-identical artifacts"
    exported = FIXTURES / "exported"
    index = json.loads((exported / "index.json").read_text("utf-8"))
    committed = {
        e["modelId"]: json.loads((exported / e["manifest"]).read_text("utf-8"))["sha256"] for e in index["sets"]["examples"]["models"]
    }
    assert hashes[0] == committed, "fixtures are stale: run tests/fixtures/mlee/exported/make_exported.py"
