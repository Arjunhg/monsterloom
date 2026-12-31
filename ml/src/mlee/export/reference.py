"""Python reference evaluators for exported payloads (living-ecosystem-engine task 4.3).

Each function reads a payload dict (the schema format in `schemas/artifact.v1.json`)
and computes the same outputs as the game's TypeScript evaluator in
`src/ai/registry/evaluators/`, in float64. The exporter uses them to:

1. check that a payload reproduces the library model it came from
   (e.g. `GaussianMixture.predict_proba`, `Booster.predict`);
2. compute the golden input/output vectors that the TS tests compare against.

They also check the shape rules JSON Schema can't express, with the same
messages in spirit as the TS factories, so a payload that passes here also
builds in the game. Speed doesn't matter here; clarity does.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from typing import Any

import numpy as np

Payload = Mapping[str, Any]
Evaluate = Callable[[np.ndarray], np.ndarray]


class PayloadShapeError(ValueError):
    """A schema-valid payload is still inconsistent (array lengths, ordering, definiteness)."""


def _f64(values: Any, what: str) -> np.ndarray:
    a = np.asarray(values, dtype=np.float64)
    if not np.all(np.isfinite(a)):
        raise PayloadShapeError(f"{what} has non-finite values")
    return a


def _scaler(p: Payload, d: int) -> Callable[[np.ndarray], np.ndarray]:
    s = p.get("scaler")
    if s is None:
        return lambda x: x
    mean, scale = _f64(s["mean"], "scaler.mean"), _f64(s["scale"], "scaler.scale")
    if mean.shape != (d,) or scale.shape != (d,):
        raise PayloadShapeError(f"scaler needs {d} values")
    if np.any(scale == 0):
        raise PayloadShapeError("scaler.scale has a zero")
    return lambda x: (x - mean) / scale


def _softmax(z: np.ndarray) -> np.ndarray:
    e = np.exp(z - z.max())
    return e / e.sum()


def gmm(p: Payload) -> tuple[int, int, Evaluate]:
    weights = _f64(p["weights"], "gmm weights")
    means = _f64(p["means"], "gmm means")
    k = len(weights)
    if means.ndim != 2 or means.shape[0] != k:
        raise PayloadShapeError("gmm means must be n_components × n_features")
    d = means.shape[1]
    if np.any(weights <= 0) or abs(weights.sum() - 1) > 1e-6:
        raise PayloadShapeError("gmm weights must be > 0 and sum to 1")
    full = p["covarianceType"] == "full"
    prec = _f64(p["precisionsCholesky"], "gmm precisionsCholesky")
    if prec.shape != ((k, d * d) if full else (k, d)):
        raise PayloadShapeError("gmm precisionsCholesky has the wrong shape")
    prec = prec.reshape(k, d, d) if full else prec
    diag = np.stack([np.diag(m) for m in prec]) if full else prec
    if np.any(diag <= 0):
        raise PayloadShapeError("gmm precision Cholesky diagonal must be > 0")
    if full and any(np.any(np.abs(np.tril(m, -1)) > 1e-12) for m in prec):
        raise PayloadShapeError("gmm precision Cholesky must be upper triangular")
    scale = _scaler(p, d)
    const = np.log(weights) - 0.5 * d * math.log(2 * math.pi) + np.log(diag).sum(axis=1)

    def evaluate(x: np.ndarray) -> np.ndarray:
        z = scale(x)
        if full:
            y = np.stack([(z - means[c]) @ prec[c] for c in range(k)])
        else:
            y = (z - means) * prec
        return _softmax(const - 0.5 * (y * y).sum(axis=1))

    return d, k, evaluate


def kmeans(p: Payload) -> tuple[int, int, Evaluate]:
    centers = _f64(p["centers"], "kmeans centers")
    if centers.ndim != 2:
        raise PayloadShapeError("kmeans centers must be n_clusters × n_features")
    t = float(p["temperature"])
    if not t > 0:
        raise PayloadShapeError("kmeans temperature must be > 0")
    scale = _scaler(p, centers.shape[1])
    return centers.shape[1], centers.shape[0], lambda x: _softmax(-((scale(x) - centers) ** 2).sum(axis=1) / t)


def trees(p: Payload) -> tuple[int, int, Evaluate]:
    n_features = int(p["nFeatures"])
    built = []
    for ti, t in enumerate(p["trees"]):
        n = len(t["feature"])
        for name in ("threshold", "left", "right", "defaultLeft", "value"):
            if len(t[name]) != n:
                raise PayloadShapeError(f"tree {ti} {name} has {len(t[name])} values, expected {n}")
        for i in range(n):
            f, left, right = t["feature"][i], t["left"][i], t["right"][i]
            if f == -1:
                if left != -1 or right != -1:
                    raise PayloadShapeError(f"tree {ti} leaf {i} has children")
            elif not 0 <= f < n_features:
                raise PayloadShapeError(f"tree {ti} node {i} splits on feature {f}")
            elif not all(i < c < n for c in (left, right)):
                raise PayloadShapeError(f"tree {ti} node {i} has children {left}, {right}; they must follow it")
        # Thresholds compared in float32, like XGBoost and the game.
        built.append((t, np.asarray(t["threshold"], dtype=np.float32)))
    base = float(p["baseMargin"])
    logistic = p["objective"] == "logistic"

    def evaluate(x: np.ndarray) -> np.ndarray:
        x32 = np.asarray(x, dtype=np.float32)
        margin = base
        for t, thr in built:
            node = 0
            while t["feature"][node] != -1:
                v = x32[t["feature"][node]]
                if np.isnan(v):
                    node = t["left"][node] if t["defaultLeft"][node] else t["right"][node]
                else:
                    node = t["left"][node] if v < thr[node] else t["right"][node]
            margin += t["value"][node]
        return np.array([1 / (1 + math.exp(-margin)) if logistic else margin])

    return n_features, 1, evaluate


def calibration(p: Payload) -> tuple[int, int, Evaluate]:
    xs, ys = _f64(p["x"], "calibration x"), _f64(p["y"], "calibration y")
    if len(xs) < 2 or len(xs) != len(ys):
        raise PayloadShapeError("calibration needs at least 2 points and as many y as x")
    if np.any(np.diff(xs) <= 0):
        raise PayloadShapeError("calibration x must be strictly increasing")

    def evaluate(x: np.ndarray) -> np.ndarray:
        v = float(x[0])
        return np.array([math.nan if math.isnan(v) else float(np.interp(v, xs, ys))])

    return 1, 1, evaluate


_ACTIVATIONS: dict[str, Callable[[np.ndarray], np.ndarray]] = {
    "linear": lambda h: h,
    "tanh": np.tanh,
    "relu": lambda h: np.maximum(h, 0),
}


def mlp(p: Payload) -> tuple[int, int, Evaluate]:
    layers = []
    for i, layer in enumerate(p["layers"]):
        n_in, n_out = int(layer["inSize"]), int(layer["outSize"])
        if i and n_in != layers[-1][0].shape[0]:
            raise PayloadShapeError(f"mlp layer {i} takes {n_in} inputs but layer {i - 1} gives {layers[-1][0].shape[0]}")
        w = _f64(layer["weights"], f"mlp layer {i} weights")
        b = _f64(layer["bias"], f"mlp layer {i} bias")
        if w.shape != (n_in * n_out,) or b.shape != (n_out,):
            raise PayloadShapeError(f"mlp layer {i} weights/bias don't match {n_in}→{n_out}")
        layers.append((w.reshape(n_out, n_in), b, _ACTIVATIONS[layer["activation"]]))
    d = layers[0][0].shape[1]
    scale = _scaler(p, d)

    def evaluate(x: np.ndarray) -> np.ndarray:
        h = scale(x)
        for w, b, act in layers:
            h = act(w @ h + b)
        return h

    return d, layers[-1][0].shape[0], evaluate


def linear_ts(p: Payload) -> tuple[int, int, Evaluate]:
    d, arms = int(p["dim"]), p["arms"]
    if len(set(arms)) != len(arms):
        raise PayloadShapeError("linear-ts arm ids must be unique")
    if len(p["priors"]) != len(arms):
        raise PayloadShapeError("linear-ts needs one prior per arm")
    if not float(p["noiseVar"]) > 0:
        raise PayloadShapeError("linear-ts noiseVar must be > 0")
    means = []
    for a, prior in enumerate(p["priors"]):
        mean = _f64(prior["mean"], f"linear-ts prior {a} mean")
        cov = _f64(prior["cov"], f"linear-ts prior {a} cov")
        if mean.shape != (d,) or cov.shape != (d * d,):
            raise PayloadShapeError(f"linear-ts prior {a} has the wrong size")
        cov = cov.reshape(d, d)
        if not np.allclose(cov, cov.T, rtol=1e-9, atol=1e-9):
            raise PayloadShapeError(f"linear-ts prior {a} cov is not symmetric")
        try:
            np.linalg.cholesky(cov)
        except np.linalg.LinAlgError:
            raise PayloadShapeError(f"linear-ts prior {a} cov is not positive definite") from None
        means.append(mean)
    m = np.stack(means)
    # `evaluate` is the prior mean score per arm; sampling and updates happen in the game.
    return d, len(arms), lambda x: m @ x


EVALUATORS: dict[str, Callable[[Payload], tuple[int, int, Evaluate]]] = {
    "gmm": gmm,
    "kmeans": kmeans,
    "trees": trees,
    "calibration": calibration,
    "mlp": mlp,
    "linear-ts": linear_ts,
}


def build(payload: Payload) -> tuple[int, int, Evaluate]:
    """(input size, output size, evaluate) for any payload kind."""
    return EVALUATORS[payload["kind"]](payload)


def to_float32(x: Any) -> np.ndarray:
    """Inputs as the game sees them: rounded to float32 (Float32Array), then widened."""
    return np.asarray(x, dtype=np.float32).astype(np.float64)


def evaluate_batch(payload: Payload, inputs: Any) -> np.ndarray:
    """Outputs for each row of `inputs`, after rounding the inputs to float32."""
    _, _, evaluate = build(payload)
    return np.stack([evaluate(row) for row in to_float32(inputs)])
