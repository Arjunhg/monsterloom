"""Builds the evaluator fixture artifacts and their reference outputs
(living-ecosystem-engine task 2.3).

For each model kind this writes `<kind>/payload.json` and `<kind>/manifest.json`
the way the ML lab will export them, an `index.json` with the set "fixtures",
and `expected.json` with reference outputs computed here with numpy and torch,
independently of the TypeScript evaluators:

- gmm: predict_proba from explicit multivariate normal densities (inverse
  covariance and log-determinant), while the payload stores scikit-learn's
  `precisions_cholesky_`;
- kmeans: softmax of negative squared distances over the temperature;
- trees: XGBoost's rule (x < threshold goes left, NaN takes the default
  branch) compared in float32;
- calibration: numpy.interp, which clamps outside the points;
- mlp: torch.nn.Linear layers in float64;
- linear-ts: prior mean scores, and the posterior after a fixed sequence of
  updates computed in precision form, Λ = Σ0⁻¹ + XᵀX/σ², μ = Λ⁻¹(Σ0⁻¹μ0 + Xᵀr/σ²),
  which the TS code reaches through rank-1 updates on the covariance.

Inputs go through float32 first, as the game passes Float32Array inputs.

Since task 4.3 the payload and manifest files come from the lab's exporter
(`mlee.export.build_artifact`), the same code path as real models: canonical
JSON payloads, computed `costOps`, schema validation. The hand-written cost
formulas below and the independent reference outputs are checked against the
exporter's before anything is written.

Run from ml/ with the lab environment (needs the `rl` extra for torch):

    uv run python ../tests/fixtures/mlee/models/make_fixtures.py

Re-running rewrites every file; the output is deterministic.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import torch

from mlee.export.artifact import FeatureSchema, ModelCard, build_artifact, manifest_bytes

ROOT = Path(__file__).resolve().parent
RNG = np.random.default_rng(20251031)


def f32(x) -> np.ndarray:
    return np.asarray(x, dtype=np.float32).astype(np.float64)


def lst(a) -> list:
    return np.asarray(a, dtype=np.float64).tolist()


def write(path: Path, data) -> bytes:
    text = json.dumps(data, indent=1) + "\n"
    raw = text.encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)  # bytes, so the hash matches on every OS
    return raw


CARD = ModelCard(
    purpose="Hand-built evaluator fixture.",
    intended_use="TS evaluator tests only (tests/mlee/unit/evaluators.test.ts).",
    data="Hand-picked parameters; no training data.",
    limits=["Not a trained model."],
)


def export(model_id: str, payload: dict, flds: list[str], outputs: list[str], inputs: list, hand_cost: int, ref) -> bytes:
    """Builds the artifact with the lab's exporter and writes payload.json and manifest.json."""
    artifact = build_artifact(
        payload,
        model_id=model_id,
        version="1.0.0",
        # One feature descriptor per fixture (named like the model), since the game matches descriptors by name.
        feature_schema=FeatureSchema(name=model_id, version=1, fields=flds),
        outputs=outputs,
        golden_inputs=inputs,
        # The independent reference must agree with the exporter's reference evaluator.
        library_outputs=[ref(x) for x in inputs],
        library_tolerance=1e-9,
        card=CARD,
        dataset="hand-built-fixture",
        commit="fixture",
        min_game_version="1.0.0",
    )
    if artifact.manifest["costOps"] != hand_cost:
        raise SystemExit(f"{model_id}: exporter cost {artifact.manifest['costOps']} != hand formula {hand_cost}")
    kind = payload["kind"]
    (ROOT / kind).mkdir(parents=True, exist_ok=True)
    (ROOT / kind / "payload.json").write_bytes(artifact.payload_bytes)
    (ROOT / kind / "manifest.json").write_bytes(manifest_bytes(artifact.manifest))
    return artifact.payload_bytes


def fields(d: int) -> list[str]:
    return [f"f{i}" for i in range(d)]


def scale(x, scaler):
    return (x - np.asarray(scaler["mean"])) / np.asarray(scaler["scale"])


def softmax(z):
    z = z - z.max()
    e = np.exp(z)
    return e / e.sum()


# --- gmm (full covariance, with scaler) -------------------------------------


def make_gmm():
    d, K = 3, 3
    means = RNG.normal(0, 1.2, size=(K, d))
    covs = []
    for _ in range(K):
        a = RNG.normal(0, 0.6, size=(d, d))
        covs.append(a @ a.T + 0.3 * np.eye(d))
    weights = np.array([0.5, 0.3, 0.2])
    # scikit-learn: cov = L Lᵀ (lower), precisions_cholesky_ = (L⁻¹)ᵀ (upper).
    prec_chol = [np.linalg.inv(np.linalg.cholesky(c)).T for c in covs]
    scaler = {"mean": [0.4, 10.0, -2.0], "scale": [0.2, 5.0, 1.5]}
    payload = {
        "kind": "gmm",
        "formatVersion": 1,
        "covarianceType": "full",
        "weights": lst(weights),
        "means": lst(means),
        "precisionsCholesky": [lst(p.reshape(-1)) for p in prec_chol],
        "scaler": scaler,
    }

    def ref(x):
        z = scale(f32(x), scaler)
        logp = []
        for k in range(K):
            diff = z - means[k]
            _, logdet = np.linalg.slogdet(covs[k])
            q = diff @ np.linalg.inv(covs[k]) @ diff
            logp.append(math.log(weights[k]) - 0.5 * (d * math.log(2 * math.pi) + logdet + q))
        return lst(softmax(np.array(logp)))

    inputs = [[0.4, 10.0, -2.0], [0.7, 4.0, -1.0], [0.1, 18.0, -4.5], [0.55, 12.5, 0.0]]
    cost = K * (d * d + 2 * d) + 3 * K + 2 * d
    outputs = [f"c{k}" for k in range(K)]
    return payload, ref, inputs, cost, fields(d), outputs


# --- kmeans (with scaler) ---------------------------------------------------


def make_kmeans():
    d, K, T = 3, 4, 0.5
    centers = RNG.normal(0, 1, size=(K, d))
    scaler = {"mean": [1.0, 0.0, 3.0], "scale": [2.0, 0.5, 1.0]}
    payload = {"kind": "kmeans", "formatVersion": 1, "centers": lst(centers), "temperature": T, "scaler": scaler}

    def ref(x):
        z = scale(f32(x), scaler)
        dist2 = ((centers - z) ** 2).sum(axis=1)
        return lst(softmax(-dist2 / T))

    inputs = [[1.0, 0.0, 3.0], [2.5, -0.3, 2.0], [-1.0, 0.8, 4.2]]
    cost = K * (2 * d + 3) + 2 * d
    return payload, ref, inputs, cost, fields(d), [f"k{k}" for k in range(K)]


# --- trees (hand-built, logistic) -------------------------------------------


def make_trees():
    trees = [
        {  # depth 2
            "feature": [0, 1, -1, -1, -1],
            "threshold": [0.5, 0.3, 0, 0, 0],
            "left": [1, 3, -1, -1, -1],
            "right": [2, 4, -1, -1, -1],
            "defaultLeft": [True, False, False, False, False],
            "value": [0, 0, 0.8, 0.4, -0.1],
        },
        {  # float32(0.100000002) == float32(0.1): input 0.1 goes right in float32, left in float64
            "feature": [2, -1, -1],
            "threshold": [0.100000002, 0, 0],
            "left": [1, -1, -1],
            "right": [2, -1, -1],
            "defaultLeft": [False, False, False],
            "value": [0, -0.3, 0.25],
        },
        {  # a single leaf
            "feature": [-1],
            "threshold": [0],
            "left": [-1],
            "right": [-1],
            "defaultLeft": [False],
            "value": [0.05],
        },
    ]
    base = -0.2
    payload = {"kind": "trees", "formatVersion": 1, "nFeatures": 4, "baseMargin": base, "objective": "logistic", "trees": trees}

    def ref(x):
        xv = np.asarray(x, dtype=np.float32)
        margin = base
        for t in trees:
            node = 0
            while t["feature"][node] != -1:
                v = xv[t["feature"][node]]
                if np.isnan(v):
                    node = t["left"][node] if t["defaultLeft"][node] else t["right"][node]
                else:
                    node = t["left"][node] if v < np.float32(t["threshold"][node]) else t["right"][node]
            margin += t["value"][node]
        return [1 / (1 + math.exp(-margin))]

    inputs = [[0.2, 0.1, 0.0, 9.0], [0.2, 0.3, 0.1, 0.0], [0.5, 0.0, 0.2, 0.0], [0.9, 1.0, -1.0, 0.0], [0.49, 0.31, 0.0999, 0.0]]
    cost = 2 + 3 + 2 + 1
    return payload, ref, inputs, cost, fields(4), ["p"]


# --- calibration --------------------------------------------------------------


def make_calibration():
    xs = [0.0, 0.2, 0.5, 0.8, 1.0]
    ys = [0.0, 0.05, 0.3, 0.7, 0.95]
    payload = {"kind": "calibration", "formatVersion": 1, "x": xs, "y": ys}

    def ref(x):
        return [float(np.interp(f32(x)[0], xs, ys))]

    inputs = [[-0.5], [0.0], [0.1], [0.2], [0.65], [0.99], [1.0], [3.0]]
    cost = math.ceil(math.log2(len(xs))) + 4
    return payload, ref, inputs, cost, ["raw_score"], ["p"]


# --- mlp (torch nn.Linear layout) --------------------------------------------


def make_mlp():
    torch.manual_seed(5)
    sizes = [(5, 8, "tanh"), (8, 8, "relu"), (8, 4, "linear")]
    layers = [torch.nn.Linear(i, o, dtype=torch.float64) for i, o, _ in sizes]
    scaler = {"mean": [0.5, 0.5, 100.0, 0.0, 1.0], "scale": [0.25, 0.5, 40.0, 1.0, 2.0]}
    payload = {
        "kind": "mlp",
        "formatVersion": 1,
        "layers": [
            {
                "inSize": i,
                "outSize": o,
                "weights": lst(lin.weight.detach().numpy().reshape(-1)),  # row-major outSize × inSize
                "bias": lst(lin.bias.detach().numpy()),
                "activation": act,
            }
            for (i, o, act), lin in zip(sizes, layers)
        ],
        "scaler": scaler,
    }
    acts = {"tanh": torch.tanh, "relu": torch.relu, "linear": lambda t: t}

    def ref(x):
        h = torch.tensor(scale(f32(x), scaler), dtype=torch.float64)
        with torch.no_grad():
            for (_, _, act), lin in zip(sizes, layers):
                h = acts[act](lin(h))
        return lst(h.numpy())

    inputs = [[0.5, 0.5, 100.0, 0.0, 1.0], [0.9, 0.1, 160.0, 1.0, -1.0], [0.0, 1.0, 20.0, -2.0, 4.0]]
    cost = sum(i * o + 2 * o for i, o, _ in sizes) + 2 * 5
    return payload, ref, inputs, cost, fields(5), ["chase", "flank", "retreat", "charge"]


# --- linear-ts ----------------------------------------------------------------


def make_linear_ts():
    d, arms, noise = 4, ["breather", "swarm", "pincer", "elite", "siege"], 0.25
    means = RNG.normal(0, 0.5, size=(len(arms), d))
    covs = []
    for _ in arms:
        b = RNG.normal(0, 0.5, size=(d, d))
        c = b @ b.T / d + 0.5 * np.eye(d)
        covs.append((c + c.T) / 2)
    payload = {
        "kind": "linear-ts",
        "formatVersion": 1,
        "dim": d,
        "arms": arms,
        "priors": [{"mean": lst(m), "cov": lst(c.reshape(-1))} for m, c in zip(means, covs)],
        "noiseVar": noise,
    }
    # Exported values are what TS reads; use the JSON round trip for the reference.
    means = np.asarray([p["mean"] for p in payload["priors"]])
    covs = [np.asarray(p["cov"]).reshape(d, d) for p in payload["priors"]]

    def ref(x):
        return lst(means @ f32(x))

    updates = []
    for i in range(12):
        arm = int(RNG.integers(0, len(arms)))
        x = lst(f32(RNG.uniform(-1, 1, size=d)))
        r = float(RNG.normal(0.3 * sum(x), 0.4))
        updates.append({"arm": arm, "x": x, "reward": r})
    posterior = []
    for a in range(len(arms)):
        prec0 = np.linalg.inv(covs[a])
        lam = prec0.copy()
        b = prec0 @ means[a]
        for u in updates:
            if u["arm"] == a:
                x = np.asarray(u["x"])
                lam += np.outer(x, x) / noise
                b += x * u["reward"] / noise
        cov = np.linalg.inv(lam)
        posterior.append({"mean": lst(cov @ b), "cov": lst(cov.reshape(-1))})

    inputs = [[1.0, 0.0, 0.0, 0.0], [0.5, -0.25, 1.0, 0.75], [-1.0, 1.0, 0.3, 0.0]]
    cost = len(arms) * (d * d + 2 * d + 12) + 3 * d * d + 4 * d
    extra = {"updates": updates, "posterior": posterior}
    return payload, ref, inputs, cost, fields(d), arms, extra


def main():
    builders = {
        "gmm": make_gmm,
        "kmeans": make_kmeans,
        "trees": make_trees,
        "calibration": make_calibration,
        "mlp": make_mlp,
        "linear-ts": make_linear_ts,
    }
    expected = {
        "note": "Reference outputs from make_fixtures.py (numpy %s, torch %s). Regenerate with that script." % (np.__version__, torch.__version__.split("+")[0]),
        "models": {},
    }
    index_models = []
    for kind, build in builders.items():
        built = build()
        payload, ref, inputs, cost, flds, outputs = built[:6]
        model_id = f"fx-{kind}"
        export(model_id, payload, flds, outputs, inputs, cost, ref)
        index_models.append({"modelId": model_id, "manifest": f"{kind}/manifest.json", "payload": f"{kind}/payload.json"})
        entry = {"modelId": model_id, "costOps": cost, "cases": [{"input": x, "output": ref(x)} for x in inputs]}
        if len(built) > 6:
            entry.update(built[6])
        expected["models"][kind] = entry
    write(ROOT / "index.json", {"formatVersion": 1, "sets": {"fixtures": {"models": index_models}}})
    write(ROOT / "expected.json", expected)
    print("wrote", len(builders), "fixtures to", ROOT)


if __name__ == "__main__":
    main()
