"""The `mlee` command.

Subcommands arrive with their tasks: `export` and `promote` in task 4.3,
`ingest`, `eval` and `bench` in P4 (task 14). `doctor` checks the setup.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Callable, Sequence

from mlee import __version__
from mlee.doctor import run_doctor


def _not_yet(task: str) -> Callable[[argparse.Namespace], int]:
    def handler(args: argparse.Namespace) -> int:
        print(f"mlee {args.command}: not implemented yet (arrives in task {task})", file=sys.stderr)
        return 2

    return handler


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="mlee", description="MLEE Python lab")
    parser.add_argument("--version", action="version", version=f"mlee {__version__}")
    sub = parser.add_subparsers(dest="command", metavar="<command>", required=True)

    doctor = sub.add_parser("doctor", help="check Python, packages, repository paths and the GPU")
    doctor.add_argument("--require-cuda", action="store_true", help="fail unless PyTorch can run on the GPU")
    doctor.set_defaults(handler=lambda a: run_doctor(require_cuda=a.require_cuda))

    export = sub.add_parser("export", help="export a trained model as a game artifact (task 4.3)")
    export.set_defaults(handler=_not_yet("4.3"))

    promote = sub.add_parser("promote", help="copy an approved artifact into public/models/ (task 4.3)")
    promote.set_defaults(handler=_not_yet("4.3"))

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.handler(args))
