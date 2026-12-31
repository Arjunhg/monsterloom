"""Static evaluation cost per payload (living-ecosystem-engine task 4.3, Req 2.4).

Same formulas as the TS evaluators (`src/ai/registry/evaluators/*.ts`), which
re-estimate the cost from the payload at load. The manifest's `costOps` must
equal what the game computes, and both must stay within `MLEE.budgets` in
`src/data/mlee.ts`. The TS fixture tests check the two sides agree.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

# Copy of MLEE.budgets[kind].costOps in src/data/mlee.ts (checked by tests/test_export.py).
COST_BUDGETS = {
    "gmm": 5_000,
    "kmeans": 2_000,
    "trees": 6_000,
    "calibration": 256,
    "mlp": 12_000,
    "linear-ts": 4_000,
}


def _scaler_cost(p: Mapping[str, Any], d: int) -> int:
    return 2 * d if p.get("scaler") is not None else 0


def _tree_depth(t: Mapping[str, Any]) -> int:
    depth = [0] * len(t["feature"])
    for i, f in enumerate(t["feature"]):
        if f != -1:
            for c in (t["left"][i], t["right"][i]):
                depth[c] = max(depth[c], depth[i] + 1)
    return max(depth)


def cost_ops(p: Mapping[str, Any]) -> int:
    kind = p["kind"]
    if kind == "gmm":
        k, d = len(p["weights"]), len(p["means"][0])
        per = d * d + 2 * d if p["covarianceType"] == "full" else 3 * d
        return k * per + 3 * k + _scaler_cost(p, d)
    if kind == "kmeans":
        k, d = len(p["centers"]), len(p["centers"][0])
        return k * (2 * d + 3) + _scaler_cost(p, d)
    if kind == "trees":
        return 2 + sum(_tree_depth(t) + 1 for t in p["trees"])
    if kind == "calibration":
        return math.ceil(math.log2(len(p["x"]))) + 4
    if kind == "mlp":
        layers = p["layers"]
        return sum(L["inSize"] * L["outSize"] + 2 * L["outSize"] for L in layers) + _scaler_cost(p, layers[0]["inSize"])
    if kind == "linear-ts":
        a, d = len(p["arms"]), p["dim"]
        return a * (d * d + 2 * d + 12) + (3 * d * d + 4 * d)
    raise ValueError(f"unknown kind {kind!r}")
