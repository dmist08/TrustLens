"""Span-based redaction on validated detections.

- Works in code points internally; inputs/outputs use UTF-16 offsets.
- Overlapping/adjacent selected spans are merged; the merged span uses the placeholder of
  the highest-sensitivity member.
- Repeated identical values share the same numbered placeholder (assigned in pii._finalize).
- Never reconstructs hidden information; masked placeholders are left untouched.
"""
from __future__ import annotations

from typing import Dict, List, Tuple

from .offsets import OffsetMap

SENS_RANK = {"high": 2, "moderate": 1, "low": 0}


def render(entity: dict, style: str) -> str:
    if style == "category":
        return "[" + entity["placeholder"].strip("[]").rsplit("_", 1)[0] + "]"
    if style == "mask":
        return "█" * 6
    return entity["placeholder"]


def redact(text: str, entities: List[dict], style: str = "placeholder") -> Tuple[str, List[dict]]:
    om = OffsetMap(text)
    spans = []
    for e in entities:
        s, t = om.to_codepoint(e["start"]), om.to_codepoint(e["end"])
        spans.append([s, t, e])
    spans.sort(key=lambda x: (x[0], -x[1]))
    merged: List[list] = []
    for s, t, e in spans:
        if merged and s <= merged[-1][1]:
            m = merged[-1]
            m[1] = max(m[1], t)
            m[3].append(e)
        else:
            merged.append([s, t, None, [e]])
    out_parts, applied, cursor, out_len16 = [], [], 0, 0
    for s, t, _, members in merged:
        head = text[cursor:s]
        out_parts.append(head)
        out_len16 += OffsetMap(head).utf16_length
        rep_ent = max(members, key=lambda e: (SENS_RANK.get(e["sensitivity"], 0), e["end"] - e["start"]))
        rep = render(rep_ent, style)
        r_start = out_len16
        out_parts.append(rep)
        out_len16 += OffsetMap(rep).utf16_length
        for e in members:
            applied.append({"entity_id": e["id"], "type": e["type"], "placeholder": rep,
                            "original_start": e["start"], "original_end": e["end"],
                            "redacted_start": r_start, "redacted_end": out_len16})
        cursor = t
    out_parts.append(text[cursor:])
    return "".join(out_parts), applied
