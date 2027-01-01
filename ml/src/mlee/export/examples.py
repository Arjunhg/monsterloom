"""Small models trained on synthetic data and exported end to end (living-ecosystem-engine task 4.3).

One example per exporter, each trained with real library code and checked
against the library's own predictions. They prove the whole path:

    fit (scikit-learn / XGBoost / PyTorch) → payload → artifact → TS registry → same outputs.

Used by `tests/fixtures/mlee/exported/make_exported.py` (fixtures for the TS
test `tests/mlee/unit/exportedModels.test.ts`) and by the reproducibility
test in `ml/tests/test_export.py` (same seed → same artifact hashes).
Synthetic data only; these are not game models.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

import numpy as np

from mlee.export.artifact import Artifact, FeatureSchema, ModelCard, build_artifact
from mlee.export.payloads import gmm_payload, isotonic_payload, kmeans_payload, linear_ts_payload, mlp_payload, xgboost_payload
from mlee.export.reference import to_float32

if TYPE_CHECKING:
    from mlee.tracking import TrackedRun

VERSION = "1.0.0"
GOLDEN_ROWS = 16


def _card(what: str) -> ModelCard:
    return ModelCard(
        purpose=f"End-to-end export check: {what}.",
        intended_use="Tests only. Proves a library model exports to a payload the game evaluates identically.",
        data="Synthetic data generated from the run seed; no game or player data.",
        limits=["Not a game model and not shipped in any model set the game uses."],
    )


def _features(model_id: str, d: int) -> FeatureSchema:
    return FeatureSchema(name=model_id, version=1, fields=[f"x{i}" for i in range(d)])


def _common(run: TrackedRun, model_id: str, d: int) -> dict:
    # Fixed dataset/commit so the artifact bytes depend only on the seed and the libraries.
    return {
        "model_id": model_id,
        "version": VERSION,
        "feature_schema": _features(model_id, d),
        "run": run,
        "dataset": "synthetic",
        "commit": "example",
        "min_game_version": "1.0.0",
    }


def gmm_examples(run: TrackedRun) -> list[Artifact]:
    from sklearn.datasets import make_blobs
    from sklearn.mixture import GaussianMixture
    from sklearn.preprocessing import StandardScaler

    x, _ = make_blobs(n_samples=400, n_features=3, centers=3, cluster_std=[1.0, 2.0, 0.5], random_state=run.sub_seed("gmm.data"))
    x = x * np.array([0.2, 5.0, 1.0]) + np.array([0.4, 10.0, -2.0])  # unequal scales, so the scaler matters
    golden = to_float32(x[:GOLDEN_ROWS])
    out = []
    scaler = StandardScaler().fit(x)
    full = GaussianMixture(3, covariance_type="full", random_state=run.sub_seed("gmm.full")).fit(scaler.transform(x))
    out.append(
        build_artifact(
            gmm_payload(full, scaler),
            outputs=["c0", "c1", "c2"],
            golden_inputs=golden,
            library_outputs=full.predict_proba(scaler.transform(golden)),
            library_tolerance=1e-9,
            metrics={"bic": float(full.bic(scaler.transform(x)))},
            card=_card("scikit-learn GaussianMixture, full covariance, with StandardScaler"),
            **_common(run, "ex-gmm-full", 3),
        )
    )
    spherical = GaussianMixture(3, covariance_type="spherical", random_state=run.sub_seed("gmm.spherical")).fit(x)
    out.append(
        build_artifact(
            gmm_payload(spherical),
            outputs=["c0", "c1", "c2"],
            golden_inputs=golden,
            library_outputs=spherical.predict_proba(golden),
            library_tolerance=1e-9,
            metrics={"bic": float(spherical.bic(x))},
            card=_card("scikit-learn GaussianMixture, spherical covariance stored as diagonal"),
            **_common(run, "ex-gmm-spherical", 3),
        )
    )
    return out


def kmeans_example(run: TrackedRun) -> Artifact:
    from sklearn.cluster import KMeans
    from sklearn.datasets import make_blobs
    from sklearn.preprocessing import StandardScaler

    x, _ = make_blobs(n_samples=300, n_features=4, centers=4, random_state=run.sub_seed("kmeans.data"))
    scaler = StandardScaler().fit(x)
    km = KMeans(n_clusters=4, n_init=4, random_state=run.sub_seed("kmeans.model")).fit(scaler.transform(x))
    temperature = 0.5
    golden = to_float32(x[:GOLDEN_ROWS])
    d2 = km.transform(scaler.transform(golden)) ** 2
    logits = -d2 / temperature
    soft = np.exp(logits - logits.max(axis=1, keepdims=True))
    soft /= soft.sum(axis=1, keepdims=True)
    return build_artifact(
        kmeans_payload(km, temperature, scaler),
        outputs=[f"k{i}" for i in range(4)],
        golden_inputs=golden,
        library_outputs=soft,
        library_tolerance=1e-9,
        metrics={"inertia": float(km.inertia_)},
        card=_card("scikit-learn KMeans with StandardScaler, softmax membership"),
        **_common(run, "ex-kmeans", 4),
    )


def _classification_data(run: TrackedRun, name: str, n: int = 600) -> tuple[np.ndarray, np.ndarray]:
    rng = run.rng(name)
    x = rng.normal(size=(n, 4)).astype(np.float32)
    logit = 1.5 * x[:, 0] - x[:, 1] + 0.5 * x[:, 2] * x[:, 3]
    y = (rng.random(n) < 1 / (1 + np.exp(-logit))).astype(np.float32)
    x[rng.random((n, 4)) < 0.05] = np.nan  # missing values exercise the default branches
    return x, y


def trees_example(run: TrackedRun) -> Artifact:
    import xgboost as xgb

    x, y = _classification_data(run, "trees.data")
    params = {"objective": "binary:logistic", "max_depth": 3, "eta": 0.2, "nthread": 1, "seed": run.sub_seed("trees.model") % 2**31}
    booster = xgb.train(params, xgb.DMatrix(x, label=y), num_boost_round=20)
    golden = x[:GOLDEN_ROWS].copy()
    golden[0] = np.nan  # an all-missing row
    preds = booster.predict(xgb.DMatrix(golden))
    return build_artifact(
        xgboost_payload(booster),
        outputs=["p"],
        golden_inputs=golden,
        library_outputs=preds.reshape(-1, 1),
        # XGBoost sums leaves in float32; the game and the reference sum in float64.
        library_tolerance=1e-5,
        card=_card("XGBoost binary:logistic, 20 trees of depth 3, inputs with missing values"),
        **_common(run, "ex-trees", 4),
    )


def calibration_example(run: TrackedRun) -> Artifact:
    from sklearn.isotonic import IsotonicRegression

    rng = run.rng("calibration.data")
    score = rng.random(500)
    label = (rng.random(500) < score**2).astype(float)
    iso = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0).fit(score, label)
    golden = to_float32(np.concatenate([[-0.5, 0.0, 1.0, 1.5], score[: GOLDEN_ROWS - 4]]).reshape(-1, 1))
    return build_artifact(
        isotonic_payload(iso),
        outputs=["p"],
        golden_inputs=golden,
        library_outputs=iso.predict(golden[:, 0]).reshape(-1, 1),
        library_tolerance=1e-12,
        card=_card("scikit-learn IsotonicRegression (clip), including inputs outside the fitted range"),
        **_common(run, "ex-calibration", 1),
    )


def mlp_example(run: TrackedRun) -> Artifact:
    import torch
    from sklearn.preprocessing import StandardScaler
    from torch import nn

    rng = run.rng("mlp.data")
    x = rng.normal(size=(512, 5)) * np.array([1, 2, 40, 1, 0.5]) + np.array([0, 1, 100, 0, 2])
    scaler = StandardScaler().fit(x)
    xs = torch.tensor(scaler.transform(x), dtype=torch.float32)
    target = torch.stack([xs[:, 0] * xs[:, 1], torch.sin(xs[:, 2]), xs[:, 3] - xs[:, 4]], dim=1)
    torch.manual_seed(run.sub_seed("mlp.model"))
    model = nn.Sequential(nn.Linear(5, 16), nn.Tanh(), nn.Linear(16, 16), nn.ReLU(), nn.Linear(16, 3))
    opt = torch.optim.Adam(model.parameters(), lr=0.01)
    for _ in range(200):
        opt.zero_grad()
        loss = nn.functional.mse_loss(model(xs), target)
        loss.backward()
        opt.step()
    model.eval()
    golden = to_float32(x[:GOLDEN_ROWS])
    with torch.no_grad():
        preds = model(torch.tensor(scaler.transform(golden), dtype=torch.float32)).numpy()
    return build_artifact(
        mlp_payload(model, scaler),
        outputs=["a0", "a1", "a2"],
        golden_inputs=golden,
        library_outputs=preds,
        # PyTorch runs in float32; the game and the reference in float64.
        library_tolerance=1e-5,
        metrics={"train_mse": float(loss.item())},
        card=_card("PyTorch nn.Sequential 5-16-16-3 (tanh, relu) with StandardScaler"),
        **_common(run, "ex-mlp", 5),
    )


def bayes_linear_regression(x: np.ndarray, r: np.ndarray, prior_var: float, noise_var: float) -> tuple[np.ndarray, np.ndarray]:
    """Posterior N(μ, Σ) for r = θᵀx + ε, θ ~ N(0, prior_var·I), ε ~ N(0, noise_var)."""
    d = x.shape[1]
    precision = np.eye(d) / prior_var + x.T @ x / noise_var
    cov = np.linalg.inv(precision)
    return cov @ (x.T @ r) / noise_var, cov


def linear_ts_example(run: TrackedRun) -> Artifact:
    rng = run.rng("linear-ts.data")
    arms, d, noise = ["steady", "swarm", "breather"], 4, 0.2
    true_theta = rng.normal(size=(len(arms), d))
    means, covs = [], []
    for a in range(len(arms)):
        x = rng.uniform(-1, 1, size=(40, d))
        r = x @ true_theta[a] + rng.normal(0, np.sqrt(noise), size=40)
        mu, cov = bayes_linear_regression(x, r, prior_var=1.0, noise_var=noise)
        means.append(mu)
        covs.append(cov)
    golden = to_float32(rng.uniform(-1, 1, size=(GOLDEN_ROWS, d)))
    return build_artifact(
        linear_ts_payload(arms, means, covs, noise),
        outputs=arms,
        golden_inputs=golden,
        card=_card("Bayesian linear regression priors for contextual Thompson Sampling"),
        **_common(run, "ex-linear-ts", d),
    )


EXAMPLES: list[Callable[[TrackedRun], Artifact | list[Artifact]]] = [
    gmm_examples,
    kmeans_example,
    trees_example,
    calibration_example,
    mlp_example,
    linear_ts_example,
]


def train_examples(run: TrackedRun) -> list[Artifact]:
    out: list[Artifact] = []
    for make in EXAMPLES:
        made = make(run)
        out.extend(made if isinstance(made, list) else [made])
    for a in out:
        run.log_metrics({f"{a.model_id}.cost_ops": a.manifest["costOps"]})
    return out
