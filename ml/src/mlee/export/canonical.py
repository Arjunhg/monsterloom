"""Canonical JSON (living-ecosystem-engine task 4.3, Req 2.2, 8.7).

Implements the JSON Canonicalization Scheme (RFC 8785), which is what
JavaScript produces with sorted keys and `JSON.stringify`:

- object keys sorted by UTF-16 code units (JavaScript's default string order);
- no whitespace;
- numbers in ECMAScript `Number.prototype.toString` form: the shortest digits
  that round-trip, `1` rather than `1.0`, `1e-7` rather than `1e-07`,
  exponent form only below 1e-6 or from 1e21;
- strings escaped like `JSON.stringify`: `"`, `\\`, `\\b \\f \\n \\r \\t`,
  other control characters and lone surrogates as lowercase `\\u00xx`;
  everything else as UTF-8.

So a payload's bytes, and therefore its SHA-256, depend only on its values,
and the game parses back exactly the same float64 numbers. NaN, infinities
and integers a float64 can't hold exactly (e.g. 2^53 + 1) are rejected
because JavaScript can't represent them in JSON.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

MAX_SAFE_INTEGER = 2**53 - 1

_ESCAPES = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t"}


class CanonicalJsonError(ValueError):
    """A value can't be written as canonical JSON."""


def format_number(value: int | float) -> str:
    """ECMAScript Number::toString for a finite number (RFC 8785 section 3.2.2.3)."""
    if isinstance(value, bool | np.bool_):
        raise CanonicalJsonError("booleans are not numbers")
    # numpy scalars (np.float64 subclasses float, but its repr is "np.float64(...)").
    if isinstance(value, np.integer):
        value = int(value)
    elif isinstance(value, np.floating | float):
        value = float(value)
    if isinstance(value, int):
        # JavaScript numbers are float64: an integer is fine only if a float64 holds it exactly.
        if abs(value) > MAX_SAFE_INTEGER:
            try:
                exact = int(float(value)) == value
            except OverflowError:
                exact = False
            if not exact:
                raise CanonicalJsonError(f"integer {value} has no exact float64 value")
            return format_number(float(value))
        return str(value)
    if not math.isfinite(value):
        raise CanonicalJsonError(f"{value!r} is not allowed in JSON")
    if value == 0:
        return "0"  # also for -0.0, like JavaScript
    sign = "-" if value < 0 else ""
    # repr gives the shortest digits that round-trip (same as JavaScript's).
    mantissa, _, exp = repr(abs(value)).partition("e")
    int_part, _, frac_part = mantissa.partition(".")
    all_digits = int_part + frac_part
    stripped = all_digits.lstrip("0")
    leading_zeros = len(all_digits) - len(stripped)
    digits = stripped.rstrip("0")
    k = len(digits)
    # value = 0.digits × 10^n
    n = len(int_part) - leading_zeros + (int(exp) if exp else 0)
    if k <= n <= 21:
        text = digits + "0" * (n - k)
    elif 0 < n <= 21:
        text = digits[:n] + "." + digits[n:]
    elif -6 < n <= 0:
        text = "0." + "0" * (-n) + digits
    else:
        e = n - 1
        exp_text = ("+" if e >= 0 else "-") + str(abs(e))
        text = (digits if k == 1 else digits[0] + "." + digits[1:]) + "e" + exp_text
    return sign + text


def format_string(value: str) -> str:
    out = ['"']
    for ch in value:
        code = ord(ch)
        if ch in _ESCAPES:
            out.append(_ESCAPES[ch])
        elif code < 0x20 or 0xD800 <= code <= 0xDFFF:
            # A Python str holds code points, so any surrogate here is unpaired.
            out.append(f"\\u{code:04x}")
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _sort_key(key: str) -> bytes:
    # Big-endian UTF-16 bytes compare like UTF-16 code units.
    return key.encode("utf-16-be", errors="surrogatepass")


def _write(value: Any, out: list[str], path: str) -> None:
    if value is None:
        out.append("null")
    elif value is True:
        out.append("true")
    elif value is False:
        out.append("false")
    elif isinstance(value, str):
        out.append(format_string(value))
    elif isinstance(value, np.bool_):
        out.append("true" if value else "false")
    elif isinstance(value, int | float | np.integer | np.floating):
        try:
            out.append(format_number(value))
        except CanonicalJsonError as e:
            raise CanonicalJsonError(f"{path}: {e}") from None
    elif isinstance(value, Mapping):
        for k in value:
            if not isinstance(k, str):
                raise CanonicalJsonError(f"{path}: object key {k!r} is not a string")
        out.append("{")
        for i, k in enumerate(sorted(value, key=_sort_key)):
            if i:
                out.append(",")
            out.append(format_string(k))
            out.append(":")
            _write(value[k], out, f"{path}.{k}")
        out.append("}")
    elif isinstance(value, Sequence | np.ndarray) and not isinstance(value, bytes | bytearray):
        out.append("[")
        for i, item in enumerate(value):
            if i:
                out.append(",")
            _write(item, out, f"{path}[{i}]")
        out.append("]")
    else:
        raise CanonicalJsonError(f"{path}: {type(value).__name__} can't be written as JSON")


def canonical_json(value: Any) -> str:
    out: list[str] = []
    _write(value, out, "$")
    return "".join(out)


def canonical_bytes(value: Any) -> bytes:
    """Canonical JSON as UTF-8 bytes: exactly what goes into a payload file and its SHA-256."""
    return canonical_json(value).encode("utf-8")
