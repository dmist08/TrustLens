"""Diagnose the `likely_english()` language-warning heuristic (read-only, no behaviour change).

`backend/app/pii.py::likely_english` flags text as possibly non-English when, among texts with
>= 6 ASCII word tokens, fewer than 12% of tokens are in a small common-English stop-word list
(COMMON_EN). Identifier-heavy or placeholder-heavy English (log lines, key/value records,
redacted drafts full of [EMAIL_1]-style tokens) can fall below that threshold even though it is
English. This script reproduces the effect on synthetic inputs and the shipped synthetic demo
examples, and records the per-input ratio so the limitation is documented with evidence.

Usage:  python evaluation/language_warning_diagnosis.py
Output: evaluation/results/language_warning_diagnosis.json
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.pii import COMMON_EN, likely_english  # noqa: E402  (heuristic under study, unchanged)

THRESHOLD = 0.12  # mirrors backend/app/pii.py; reported, not modified

# Synthetic inputs only (no real personal data).
CASES = [
    ("plain_english_prose", True,
     "I wanted to let you know that the team will meet on Friday to review the new plan and "
     "decide what we should do next."),
    ("identifier_heavy_record", True,
     "Name: Jordan Example\nEmail: jordan.example@example.org\nPhone: +1 555 0100\n"
     "Account: ACCT-000123\nRouting: 000000000\nBranch: Springfield Central"),
    ("placeholder_heavy_redaction", True,
     "Patient [PERSON_1], DOB [DATE_1], MRN [ID_1], phone [PHONE_1], email [EMAIL_1], "
     "address [ADDRESS_1], insurer [ORG_1]."),
    ("log_line_english", True,
     "2026-01-01T10:00:00Z INFO auth.login user=jordan.example ip=192.0.2.10 "
     "session=abc123 status=success latency_ms=42"),
    ("terse_ticket_english", True,
     "Customer Jordan Example reports billing issue, card ending 4242, invoice INV-0042, "
     "refund requested, priority high"),
    ("spanish_prose", False,
     "Hola, quisiera saber si la reunión del viernes sigue en pie y si debemos preparar "
     "algún documento antes de la cita."),
    ("hindi_devanagari", False,
     "नमस्ते, कृपया शुक्रवार की बैठक के बारे में जानकारी भेजें और दस्तावेज़ तैयार रखें।"),
]


def ratio(text: str) -> tuple[int, float | None]:
    words = re.findall(r"[A-Za-z']+", text.lower())
    if not words:
        return 0, None
    return len(words), round(sum(w in COMMON_EN for w in words) / len(words), 4)


def row(case_id: str, text: str, is_english: bool | None) -> dict:
    n, r = ratio(text)
    flagged = not likely_english(text)
    return {
        "id": case_id,
        "actually_english": is_english,
        "word_tokens": n,
        "common_word_ratio": r,
        "likely_english": not flagged,
        "language_warning_shown": flagged,
        "false_warning": bool(is_english) and flagged,
    }


def main() -> None:
    rows = [row(cid, text, eng) for cid, eng, text in CASES]

    demo_path = ROOT / "shared" / "demo_examples.json"
    demo = json.loads(demo_path.read_text(encoding="utf-8"))
    demo_list = demo["examples"] if isinstance(demo, dict) else demo
    # All shipped synthetic demo examples are written in English.
    demo_rows = [row(ex["id"], ex["text"], True) for ex in demo_list]

    out = {
        "heuristic": "backend/app/pii.py::likely_english (unchanged)",
        "rule": "non-English if ASCII-letter share < 0.70, or (>= 6 word tokens and "
                f"common-English-word ratio < {THRESHOLD})",
        "synthetic_cases": rows,
        "demo_examples": demo_rows,
        "summary": {
            "synthetic_false_warnings": [r["id"] for r in rows if r["false_warning"]],
            "synthetic_true_non_english_flagged": [r["id"] for r in rows
                                                   if r["actually_english"] is False and r["language_warning_shown"]],
            "demo_examples_total": len(demo_rows),
            "demo_examples_false_warnings": [r["id"] for r in demo_rows if r["false_warning"]],
        },
        "effect": "When flagged, the response gains the 'non_english' warning and a review reason "
                  "(review_required=true). final_risk, model predictions, entities and redaction "
                  "are not changed by this flag.",
    }
    dest = ROOT / "evaluation" / "results" / "language_warning_diagnosis.json"
    dest.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    for r in rows + demo_rows:
        print(f"{r['id']:<34} words={r['word_tokens']:>3} ratio={r['common_word_ratio']} "
              f"warning={r['language_warning_shown']} false_warning={r['false_warning']}")
    print(json.dumps(out["summary"], indent=2))


if __name__ == "__main__":
    main()
