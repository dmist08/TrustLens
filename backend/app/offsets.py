"""Conversion between Python code-point offsets and UTF-16 code-unit offsets.

Python `str` indexes by code point; JavaScript strings index by UTF-16 code unit.
Characters outside the Basic Multilingual Plane (most emoji, some CJK) take two
UTF-16 units. All offsets in API responses are UTF-16, end-exclusive.
"""
from __future__ import annotations

from typing import List


class OffsetMap:
    """Precomputed prefix table: utf16[i] = number of UTF-16 units before code point i."""

    def __init__(self, text: str):
        self.text = text
        prefix: List[int] = [0] * (len(text) + 1)
        acc = 0
        for i, ch in enumerate(text):
            prefix[i] = acc
            acc += 2 if ord(ch) > 0xFFFF else 1
        prefix[len(text)] = acc
        self._prefix = prefix
        self.utf16_length = acc
        # Reverse map: only valid on code-point boundaries.
        self._reverse = {u: i for i, u in enumerate(prefix)}

    def to_utf16(self, cp_offset: int) -> int:
        if cp_offset < 0 or cp_offset > len(self.text):
            raise ValueError(f"code-point offset {cp_offset} out of range")
        return self._prefix[cp_offset]

    def to_codepoint(self, u16_offset: int) -> int:
        try:
            return self._reverse[u16_offset]
        except KeyError:
            raise ValueError(f"UTF-16 offset {u16_offset} is out of range or splits a surrogate pair") from None


def utf16_len(text: str) -> int:
    return sum(2 if ord(c) > 0xFFFF else 1 for c in text)
