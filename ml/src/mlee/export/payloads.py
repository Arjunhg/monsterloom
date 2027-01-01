"""Library model → payload dict, one function per model kind (living-ecosystem-engine task 4.3).

Each `*_payload` function reads a fitted library object and returns the
payload in the `schemas/artifact.v1.json` format. They don't validate; the
exporter (`artifact.build_artifact`) does that for every payload, and also
checks the payload reproduces the library's own predictions.

Optional input standardisation comes from a fitted scikit-learn
`StandardScaler` (`scaler=`), stored as `(x - mean) / scale`.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any

import numpy as np

from mlee.export.artifact import PAYLOAD_FORMAT_VERSION


class UnsupportedModelError(ValueError):
    """The model uses a feature the game's evaluator doesn't support."""


def _rows(a: Any) -> list[list[float]]:
    return np.asarray(a, dtype=np.float64).tolist()


def _vec(a: Any) -> list[float]:
    return np.asarray(a, dtype=np.float64).reshape(-1).tolist()


def scaler_dict(scaler: Any | None) -> dict[str, list[float]] | None:
    """`StandardScaler` → `{"mean", "scale"}`; None passes through. Needs `with_mean` and `with_std`."""
    if scaler is None:
        return None
    if not (getattr(scaler, "with_mean", True) and getattr(scaler, "with_std", True)):
        raise UnsupportedModelError("StandardScaler must use with_mean=True and with_std=True")
    return {"mean": _vec(scaler.mean_), "scale": _vec(scaler.scale_)}


def _with_scaler(payload: dict[str, Any], scaler: Any | None) -> dict[str, Any]:
    s = scaler_dict(scaler)
    if s is not None:
        payload["scaler"] = s
    return payload


def gmm_payload(model: Any, scaler: Any | None = None) -> dict[str, Any]:
    """scikit-learn `GaussianMixture`. 'spherical' is stored as 'diag' and 'tied' as 'full'."""
    k, d = model.means_.shape
    ctype = model.covariance_type
    pc = np.asarray(model.precisions_cholesky_, dtype=np.float64)
    if ctype == "full":
        prec = pc.reshape(k, d * d)
    elif ctype == "tied":
        prec, ctype = np.tile(pc.reshape(1, d * d), (k, 1)), "full"
    elif ctype == "diag":
        prec = pc
    elif ctype == "spherical":
        prec, ctype = np.repeat(pc.reshape(k, 1), d, axis=1), "diag"
    else:
        raise UnsupportedModelError(f"covariance_type {ctype!r}")
    payload = {
        "kind": "gmm",
        "formatVersion": PAYLOAD_FORMAT_VERSION,
        "covarianceType": ctype,
        "weights": _vec(model.weights_),
        "means": _rows(model.means_),
        "precisionsCholesky": _rows(prec),
    }
    return _with_scaler(payload, scaler)


def kmeans_payload(model: Any, temperature: float, scaler: Any | None = None) -> dict[str, Any]:
    """scikit-learn `KMeans` (or `MiniBatchKMeans`); outputs softmax(−‖x − c‖² / temperature)."""
    payload = {
        "kind": "kmeans",
        "formatVersion": PAYLOAD_FORMAT_VERSION,
        "centers": _rows(model.cluster_centers_),
        "temperature": float(temperature),
    }
    return _with_scaler(payload, scaler)


def isotonic_payload(model: Any) -> dict[str, Any]:
    """scikit-learn `IsotonicRegression` fitted with `out_of_bounds="clip"` (the game clamps)."""
    if getattr(model, "out_of_bounds", None) != "clip":
        raise UnsupportedModelError('IsotonicRegression must use out_of_bounds="clip", as the game clamps')
    x, y = _vec(model.X_thresholds_), _vec(model.y_thresholds_)
    if len(x) < 2:
        raise UnsupportedModelError("IsotonicRegression has fewer than 2 thresholds (constant output)")
    return {"kind": "calibration", "formatVersion": PAYLOAD_FORMAT_VERSION, "x": x, "y": y}


_XGB_OBJECTIVES = {
    "binary:logistic": "logistic",
    "reg:logistic": "logistic",
    "reg:squarederror": "identity",
    "reg:absoluteerror": "identity",
    "reg:pseudohubererror": "identity",
}


def _xgb_base_margin(learner: dict[str, Any], objective: str) -> float:
    raw = learner["learner_model_param"]["base_score"]
    values = json.loads(raw.lower()) if raw.startswith("[") else [float(raw)]
    if len(values) != 1:
        raise UnsupportedModelError("XGBoost model has more than one output")
    base = float(values[0])
    if objective == "logistic":
        # base_score is a probability for logistic objectives; the margin is its logit.
        if not 0 < base < 1:
            raise UnsupportedModelError(f"logistic base_score {base} is not a probability")
        return float(np.log(base / (1 - base)))
    return base


def xgboost_payload(booster: Any) -> dict[str, Any]:
    """XGBoost `Booster` (or the `.get_booster()` of an `XGBClassifier`/`XGBRegressor`).

    Supports one output, numeric splits and the gbtree booster. Leaf values in
    the JSON model already include the learning rate.
    """
    if hasattr(booster, "get_booster"):
        booster = booster.get_booster()
    model = json.loads(booster.save_raw("json"))
    learner = model["learner"]
    name = learner["objective"]["name"]
    if name not in _XGB_OBJECTIVES:
        raise UnsupportedModelError(f"XGBoost objective {name!r}; supported: {', '.join(_XGB_OBJECTIVES)}")
    objective = _XGB_OBJECTIVES[name]
    gb = learner["gradient_booster"]
    if gb["name"] != "gbtree":
        raise UnsupportedModelError(f"XGBoost booster {gb['name']!r}; only gbtree is supported")
    if int(learner["learner_model_param"].get("num_target", "1")) != 1 or int(learner["learner_model_param"].get("num_class", "0")) > 1:
        raise UnsupportedModelError("XGBoost model has more than one output")
    trees = []
    for i, t in enumerate(gb["model"]["trees"]):
        if any(t.get("split_type", [])) or t.get("categories"):
            raise UnsupportedModelError(f"tree {i} has categorical splits")
        left, right = t["left_children"], t["right_children"]
        leaf = [lc == -1 for lc in left]
        trees.append(
            {
                "feature": [-1 if is_leaf else int(f) for f, is_leaf in zip(t["split_indices"], leaf, strict=True)],
                "threshold": [0.0 if is_leaf else float(c) for c, is_leaf in zip(t["split_conditions"], leaf, strict=True)],
                "left": [int(c) for c in left],
                "right": [int(c) for c in right],
                "defaultLeft": [bool(v) and not is_leaf for v, is_leaf in zip(t["default_left"], leaf, strict=True)],
                # For a leaf, split_conditions holds the leaf value.
                "value": [float(c) if is_leaf else 0.0 for c, is_leaf in zip(t["split_conditions"], leaf, strict=True)],
            }
        )
    return {
        "kind": "trees",
        "formatVersion": PAYLOAD_FORMAT_VERSION,
        "nFeatures": int(booster.num_features()),
        "baseMargin": _xgb_base_margin(learner, objective),
        "objective": objective,
        "trees": trees,
    }


def mlp_payload(model: Any, scaler: Any | None = None) -> dict[str, Any]:
    """PyTorch `nn.Sequential` of `nn.Linear` layers, each optionally followed by `Tanh`, `ReLU` or `Identity`."""
    import torch
    import torch.nn as nn

    activation = {nn.Tanh: "tanh", nn.ReLU: "relu", nn.Identity: "linear"}
    layers: list[dict[str, Any]] = []
    for module in model:
        if isinstance(module, nn.Linear):
            w = module.weight.detach().to("cpu", dtype=torch.float64)
            b = module.bias.detach().to("cpu", dtype=torch.float64) if module.bias is not None else None
            layers.append(
                {
                    "inSize": module.in_features,
                    "outSize": module.out_features,
                    "weights": _vec(w.numpy()),  # row-major outSize × inSize, as nn.Linear stores it
                    "bias": _vec(b.numpy()) if b is not None else [0.0] * module.out_features,
                    "activation": "linear",
                }
            )
        elif type(module) in activation:
            if not layers or layers[-1]["activation"] != "linear":
                raise UnsupportedModelError(f"{type(module).__name__} must follow a Linear layer")
            layers[-1]["activation"] = activation[type(module)]
        elif isinstance(module, nn.Dropout):
            continue  # inactive at inference
        else:
            raise UnsupportedModelError(f"layer {type(module).__name__}; supported: Linear, Tanh, ReLU, Identity, Dropout")
    if not layers:
        raise UnsupportedModelError("the network has no Linear layers")
    return _with_scaler({"kind": "mlp", "formatVersion": PAYLOAD_FORMAT_VERSION, "layers": layers}, scaler)


def linear_ts_payload(
    arms: Sequence[str], means: Any, covariances: Any, noise_var: float
) -> dict[str, Any]:
    """Priors for contextual Thompson Sampling: one mean (dim) and covariance (dim × dim) per arm."""
    m = np.asarray(means, dtype=np.float64)
    c = np.asarray(covariances, dtype=np.float64)
    if m.ndim != 2 or m.shape[0] != len(arms) or c.shape != (len(arms), m.shape[1], m.shape[1]):
        raise UnsupportedModelError("means must be arms × dim and covariances arms × dim × dim")
    # Exact symmetry, so the game's symmetry check never trips on rounding.
    c = (c + np.transpose(c, (0, 2, 1))) / 2
    return {
        "kind": "linear-ts",
        "formatVersion": PAYLOAD_FORMAT_VERSION,
        "dim": int(m.shape[1]),
        "arms": list(arms),
        "priors": [{"mean": _vec(m[a]), "cov": _vec(c[a])} for a in range(len(arms))],
        "noiseVar": float(noise_var),
    }
