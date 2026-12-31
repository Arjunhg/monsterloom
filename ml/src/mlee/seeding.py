"""Global seeding (living-ecosystem-engine task 4.2, Req 8.5).

`seed_everything(seed)` seeds Python's `random`, NumPy's global generator and,
when installed, PyTorch (CPU and CUDA), and switches PyTorch to deterministic
algorithms. Prefer passing explicit seeds over relying on global state:
`derive_seed(seed, "split")`, `derive_seed(seed, "model")` give independent,
stable sub-seeds, so adding a new random step doesn't shift the others.

Not covered: `PYTHONHASHSEED` (set and frozen when the interpreter starts; it
only matters if code iterates over sets of strings), and GPU kernels that are
non-deterministic by design (PyTorch warns about those).
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
import random
from dataclasses import dataclass

import numpy as np

MAX_SEED = 2**32 - 1


def derive_seed(seed: int, name: str) -> int:
    """Stable sub-seed in 0..2³²−1 for one named purpose (e.g. "split", "model", "data")."""
    digest = hashlib.sha256(f"{seed}:{name}".encode()).digest()
    return int.from_bytes(digest[:4], "little")


@dataclass(frozen=True)
class SeedState:
    seed: int
    torch: bool
    deterministic: bool

    def rng(self, name: str) -> np.random.Generator:
        """A NumPy generator for one named purpose, independent of the global state."""
        return np.random.default_rng(derive_seed(self.seed, name))


def torch_available() -> bool:
    return importlib.util.find_spec("torch") is not None


def seed_everything(seed: int, *, deterministic: bool = True) -> SeedState:
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= MAX_SEED:
        raise ValueError(f"seed must be an integer in 0..{MAX_SEED}, got {seed!r}")
    random.seed(seed)
    np.random.seed(seed)  # legacy global generator, still used by some libraries
    has_torch = torch_available()
    if has_torch:
        if deterministic:
            # cuBLAS needs this before its first use to make matmuls reproducible.
            os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
        import torch

        torch.manual_seed(seed)  # also seeds every CUDA device
        if deterministic:
            torch.use_deterministic_algorithms(True, warn_only=True)
            torch.backends.cudnn.deterministic = True
            torch.backends.cudnn.benchmark = False
    return SeedState(seed=seed, torch=has_torch, deterministic=deterministic)
