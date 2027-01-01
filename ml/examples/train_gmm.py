"""Worked example from docs/mlee/TRAINING.md (living-ecosystem-engine task 5).

Trains a Gaussian mixture on synthetic play-style features, the way the
player profiler will be trained in P5, and exports it as a game artifact:

    cd ml
    uv run python examples/train_gmm.py            # prints the MLflow run id
    uv run mlee export <run-id>                    # -> ml/artifacts/example-gmm/1.0.0/
    uv run mlee verify artifacts/example-gmm/1.0.0
    uv run mlee promote artifacts/example-gmm/1.0.0 --set example --dry-run

The data is synthetic (three made-up play styles), so the model means
nothing for the game. ml/tests/test_training_example.py runs this script to
keep the document honest.
"""

from __future__ import annotations

import argparse
from collections.abc import Sequence

import numpy as np

from mlee.config import load_config
from mlee.export import FeatureSchema, ModelCard, build_artifact
from mlee.export.payloads import gmm_payload
from mlee.paths import repo_paths
from mlee.tracking import TrackingStore, tracked_run

# Stand-in for a game feature descriptor; real models must use the game's exact one.
FEATURES = FeatureSchema(name="example-play-style", version=1, fields=["move_speed", "dist_to_enemies", "pickup_rate", "hp_ratio"])
# Three synthetic styles: mean feature values per style.
STYLES = {
    "kiter": [0.9, 0.8, 0.3, 0.7],
    "tank": [0.3, 0.2, 0.4, 0.5],
    "collector": [0.6, 0.5, 0.9, 0.6],
}


def synthetic_players(rng: np.random.Generator, n: int) -> np.ndarray:
    style = rng.integers(0, len(STYLES), size=n)
    centres = np.array(list(STYLES.values()))
    return np.clip(centres[style] + rng.normal(0, 0.08, size=(n, len(FEATURES.fields))), 0, 1)


def main(argv: Sequence[str] | None = None, store: TrackingStore | None = None) -> str:
    """Trains, exports into the run, and returns the MLflow run id."""
    from sklearn.mixture import GaussianMixture
    from sklearn.preprocessing import StandardScaler

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=str(repo_paths().ml / "configs" / "example-gmm.yaml"))
    args = parser.parse_args(argv)
    cfg = load_config(args.config)
    data, model = cfg.params["data"], cfg.params["model"]

    with tracked_run(cfg, store=store) as run:
        # 1. Data, with a seeded split (real data is split by run or player id, never by row; task 14).
        x = synthetic_players(run.rng("data"), data["n_players"])
        order = run.rng("split").permutation(len(x))
        n_test = int(len(x) * data["test_fraction"])
        x_test, x_train = x[order[:n_test]], x[order[n_test:]]

        # 2. Fit. Every random step gets its own seed from the run.
        scaler = StandardScaler().fit(x_train)
        gmm = GaussianMixture(
            n_components=model["n_components"],
            covariance_type=model["covariance_type"],
            n_init=model["n_init"],
            random_state=run.sub_seed("model"),
        ).fit(scaler.transform(x_train))

        # 3. Metrics on held-out data.
        metrics = {
            "bic_test": float(gmm.bic(scaler.transform(x_test))),
            "avg_loglik_test": float(gmm.score(scaler.transform(x_test))),
        }
        run.log_metrics(metrics)

        # 4. Export. The payload must reproduce predict_proba on the golden inputs.
        golden = x_test[:32]
        artifact = build_artifact(
            gmm_payload(gmm, scaler),
            model_id="example-gmm",
            version="1.0.0",
            feature_schema=FEATURES,
            outputs=[f"style_{k}" for k in range(model["n_components"])],
            golden_inputs=golden,
            library_outputs=gmm.predict_proba(scaler.transform(golden.astype(np.float32).astype(np.float64))),
            library_tolerance=1e-9,
            metrics=metrics,
            card=ModelCard(
                purpose="Worked example: soft play-style membership from four window features.",
                intended_use="Documentation and tests only (docs/mlee/TRAINING.md).",
                data=f"{data['n_players']} synthetic players from three made-up styles; {n_test} held out.",
                limits=["Synthetic data; says nothing about real players.", "Feature descriptor is a stand-in, not one the game computes."],
            ),
            run=run,
        )
        artifact.log_to(run)

    print(f"run {run.run_id}: {metrics}")
    print(f"next: uv run mlee export {run.run_id}")
    return run.run_id


if __name__ == "__main__":
    main()
