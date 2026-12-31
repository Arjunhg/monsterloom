"""Allows `python -m mlee`, same as the `mlee` command."""

import sys

from mlee.cli import main

sys.exit(main())
