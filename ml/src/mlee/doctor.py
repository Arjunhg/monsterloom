"""`mlee doctor`: reports whether the lab is set up correctly.

Checks the Python version, the installed packages, that the game repository
and its schemas are found, and (when the `rl` or `lore` extra is installed)
that PyTorch can run on the GPU. Prints one line per check.
"""

from __future__ import annotations

import platform
import sys
from dataclasses import dataclass
from importlib import metadata

from mlee.paths import RepoNotFoundError, repo_paths

BASE_PACKAGES = (
    "numpy",
    "pandas",
    "pyarrow",
    "scikit-learn",
    "xgboost",
    "jsonschema",
    "pyyaml",
    "mlflow",
    "matplotlib",
)
EXTRA_PACKAGES = {
    "rl": ("torch", "gymnasium", "stable-baselines3", "sb3-contrib", "tensorboard"),
    "evo": ("ribs", "cma"),
    "lore": ("transformers", "peft", "datasets", "sentence-transformers", "fastapi", "uvicorn"),
}


@dataclass
class Check:
    name: str
    ok: bool
    detail: str
    # A failed optional check is reported but doesn't fail the command.
    required: bool = True


def _version(package: str) -> str | None:
    try:
        return metadata.version(package)
    except metadata.PackageNotFoundError:
        return None


def check_python() -> Check:
    v = sys.version_info
    return Check("python", (v.major, v.minor) == (3, 12), f"{platform.python_version()} at {sys.executable}")


def check_base_packages() -> Check:
    missing = [p for p in BASE_PACKAGES if _version(p) is None]
    if missing:
        return Check("base packages", False, "missing: " + ", ".join(missing))
    return Check("base packages", True, ", ".join(f"{p} {_version(p)}" for p in BASE_PACKAGES))


def check_extras() -> list[Check]:
    checks = []
    for extra, packages in EXTRA_PACKAGES.items():
        found = {p: _version(p) for p in packages}
        installed = [p for p, v in found.items() if v]
        if not installed:
            checks.append(Check(f"extra '{extra}'", False, "not installed", required=False))
        elif len(installed) < len(packages):
            missing = [p for p, v in found.items() if not v]
            checks.append(Check(f"extra '{extra}'", False, "partly installed, missing: " + ", ".join(missing)))
        else:
            checks.append(Check(f"extra '{extra}'", True, ", ".join(f"{p} {v}" for p, v in found.items())))
    return checks


def check_repo() -> Check:
    try:
        paths = repo_paths()
    except RepoNotFoundError as e:
        return Check("repository", False, str(e))
    schemas = sorted(p.name for p in paths.schemas.glob("*.json"))
    index = paths.public_models / "index.json"
    detail = f"{paths.root}; schemas: {', '.join(schemas)}; models index: {'found' if index.is_file() else 'missing'}"
    return Check("repository", index.is_file() and bool(schemas), detail)


def check_cuda(required: bool) -> Check:
    """Runs a small matrix product on the GPU and compares it with the CPU result.

    A GPU the wheel has no kernels for fails here with "no kernel image is
    available", which `torch.cuda.is_available()` alone doesn't catch.
    """
    if _version("torch") is None:
        return Check("cuda", False, "PyTorch not installed (needs the 'rl' or 'lore' extra)", required=required)
    import torch

    build = torch.version.cuda or "none (CPU-only build)"
    if not torch.cuda.is_available():
        return Check("cuda", False, f"torch {torch.__version__}, CUDA build {build}, no usable GPU", required=required)
    name = torch.cuda.get_device_name(0)
    major, minor = torch.cuda.get_device_capability(0)
    try:
        gen = torch.Generator().manual_seed(0)
        a = torch.randn(256, 256, generator=gen)
        b = torch.randn(256, 256, generator=gen)
        gpu = (a.cuda() @ b.cuda()).cpu()
        err = float((gpu - a @ b).abs().max())
    except RuntimeError as e:
        return Check("cuda", False, f"{name} (sm_{major}{minor}) failed a GPU matmul: {e}", required=required)
    ok = err < 1e-3
    detail = (
        f"torch {torch.__version__}, CUDA build {build}, {name} (sm_{major}{minor}), "
        f"GPU vs CPU matmul max error {err:.1e}"
    )
    return Check("cuda", ok, detail, required=required)


def run_doctor(require_cuda: bool = False) -> int:
    checks = [check_python(), check_base_packages(), *check_extras(), check_repo(), check_cuda(require_cuda)]
    for c in checks:
        mark = "ok  " if c.ok else ("FAIL" if c.required else "--  ")
        print(f"[{mark}] {c.name}: {c.detail}")
    failed = [c for c in checks if c.required and not c.ok]
    print("all required checks passed" if not failed else f"{len(failed)} required check(s) failed")
    return 1 if failed else 0
