"""The `mlee` command.

`doctor` checks the setup; `export`, `verify` and `promote` move a trained
model into the game. `ingest`, `eval` and `bench` arrive with task 14 (P4).
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from mlee import __version__
from mlee.doctor import run_doctor


def _export(args: argparse.Namespace) -> int:
    from mlee.export.runs import export_run
    from mlee.tracking import TrackingStore

    store = TrackingStore(Path(args.store).resolve()) if args.store else None
    out = Path(args.out).resolve() if args.out else None
    target = export_run(args.run_id, store=store, out_root=out, force=args.force)
    print(f"exported run {args.run_id} to {target}")
    return 0


def _verify(args: argparse.Namespace) -> int:
    from mlee.export.artifact import verify_artifact_dir

    for folder in args.folders:
        m = verify_artifact_dir(folder)
        print(f"ok  {m['modelId']} {m['version']} ({m['kind']}, {m['costOps']} ops, sha256 {m['sha256'][:12]}…)  {folder}")
    return 0


def _promote(args: argparse.Namespace) -> int:
    from mlee.export.promote import SHIP_BUDGET_BYTES, promote

    r = promote(args.folder, args.set, dry_run=args.dry_run)
    action = "would promote" if r.dry_run else "promoted"
    replaced = f", replacing {r.previous['manifest']}" if r.previous and r.previous["manifest"] != f"{r.model_id}/{r.version}/manifest.json" else ""
    print(f"{action} {r.model_id} {r.version} into set '{r.set_id}'{replaced}")
    for p in r.written:
        print(f"  wrote {p}")
    for p in r.unchanged:
        print(f"  unchanged {p}")
    print(f"  public/models: {r.shipped_bytes} of {SHIP_BUDGET_BYTES} bytes")
    if r.unreferenced:
        print("  not referenced by any set (still shipped; delete by hand if no longer needed):")
        for p in r.unreferenced:
            print(f"    {p}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="mlee", description="MLEE Python lab")
    parser.add_argument("--version", action="version", version=f"mlee {__version__}")
    sub = parser.add_subparsers(dest="command", metavar="<command>", required=True)

    doctor = sub.add_parser("doctor", help="check Python, packages, repository paths and the GPU")
    doctor.add_argument("--require-cuda", action="store_true", help="fail unless PyTorch can run on the GPU")
    doctor.set_defaults(handler=lambda a: run_doctor(require_cuda=a.require_cuda))

    export = sub.add_parser("export", help="copy the artifact a tracked run logged into ml/artifacts/")
    export.add_argument("run_id", help="MLflow run id")
    export.add_argument("--store", help="tracking store folder (default ml/mlruns)")
    export.add_argument("--out", help="output root (default ml/artifacts)")
    export.add_argument("--force", action="store_true", help="replace a different artifact with the same id and version")
    export.set_defaults(handler=_export)

    verify = sub.add_parser("verify", help="check artifact folders the way the game will")
    verify.add_argument("folders", nargs="+", help="artifact folders (with manifest.json, payload.json, golden.json, MODEL_CARD.md)")
    verify.set_defaults(handler=_verify)

    promote = sub.add_parser("promote", help="copy an approved artifact into public/models/ and add it to a model set")
    promote.add_argument("folder", help="artifact folder, e.g. ml/artifacts/profiler/1.0.0")
    promote.add_argument("--set", required=True, help="model set id in public/models/index.json")
    promote.add_argument("--dry-run", action="store_true", help="check and report without writing")
    promote.set_defaults(handler=_promote)

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    from mlee.export.artifact import ExportError

    args = build_parser().parse_args(argv)
    try:
        return int(args.handler(args))
    except ExportError as e:
        print(f"mlee {args.command}: {e}", file=sys.stderr)
        return 1
