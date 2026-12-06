"""Run the synthetic functional suite (cases.json, rubric RUBRIC.md) through the real TrustLens pipeline.

Measures: risk-label agreement with the rubric labels, PII span detection (sensitive-value recall,
type-correct recall, extra detections), redaction (missed sensitive values, preservation of
non-sensitive text), reassessment of the redacted text, and context safeguards.

Provenance: synthetic_functional. Not a human-annotated accuracy estimate.

Usage: TRUSTLENS_MODEL_DIR=models python evaluation/functional_suite/run_suite.py
       -> evaluation/results/functional_suite.json
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SUITE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))
LABELS = ["LOW", "MEDIUM", "HIGH"]
RANK = {l: i for i, l in enumerate(LABELS)}
NEUTRAL = {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "unknown", "context_note": None}


def spans_of(text: str, value: str):
    """All code-point spans of value in text."""
    out, i = [], text.find(value)
    while i >= 0:
        out.append((i, i + len(value)))
        i = text.find(value, i + 1)
    return out


def main():
    from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
    from app.models import ModelRegistry
    from app.offsets import OffsetMap
    from app.pii import Detector
    from app.pipeline import Pipeline
    from app.redaction import redact

    os.environ.setdefault("TRUSTLENS_MODEL_DIR", str(ROOT / "models"))
    reg = ModelRegistry()
    reg.load()
    health = reg.health()
    if not all(h["status"] == "loaded" for h in health.values()):
        raise SystemExit(f"both student models are required: {health}")
    pipe = Pipeline(reg, Detector())
    raw = (SUITE / "cases.json").read_bytes()
    suite = json.loads(raw)

    rows, per_cat = [], defaultdict(list)
    sens_total = sens_found = sens_typed = 0
    extra_total = 0
    missed_values, kept_total, kept_ok = [], 0, 0
    t0 = time.perf_counter()
    for c in suite["cases"]:
        text = c["text"]
        r = pipe.analyze(text, NEUTRAL)
        om = OffsetMap(text)
        ents = [e | {"cs": om.to_codepoint(e["start"]), "ce": om.to_codepoint(e["end"])} for e in r["entities"]]
        live = [e for e in ents if e["status"] != "masked"]
        # ---- span detection
        sens_res = []
        for s in c["sensitive"]:
            hit = [e for (a, b) in spans_of(text, s["value"]) for e in live if e["cs"] < b and e["ce"] > a]
            typed = [e for e in hit if e["type"] in s["types"]]
            sens_total += 1
            sens_found += bool(hit)
            sens_typed += bool(typed)
            sens_res.append({"value_type": s["types"][0], "detected": bool(hit), "type_correct": bool(typed),
                             "detected_as": sorted({e["type"] for e in hit})})
        allowed = [sp for v in [s["value"] for s in c["sensitive"]] + c["may_detect"] for sp in spans_of(text, v)]
        extra = [e for e in live if not any(e["cs"] < b and e["ce"] > a for a, b in allowed)]
        extra_total += len(extra)
        # ---- redaction (all redactable entities, as the UI's "redact all") and reassessment
        red, _ = redact(text, [e for e in r["entities"] if e["redactable"]])
        missed = [s["value"] for s in c["sensitive"] if s["value"] in red]
        missed_values += [{"case": c["id"], "type": s["types"][0]} for s in c["sensitive"] if s["value"] in red]
        kept = [k for k in c["must_keep"] if k in red]
        kept_total += len(c["must_keep"])
        kept_ok += len(kept)
        r2 = pipe.analyze(red, NEUTRAL)
        row = {"id": c["id"], "category": c["category"], "expected": c["expected"], "final_risk": r["final_risk"],
               "correct": r["final_risk"] == c["expected"],
               "models": {k: v["label"] for k, v in r["models"].items()}, "decision_source": r["decision_source"],
               "rules": [x["id"] for x in r["triggered_rules"]], "review_required": r["review_required"],
               "warnings": [w["code"] for w in r["warnings"]],
               "sensitive": sens_res, "extra_detections": [e["type"] for e in extra],
               "redaction": {"missed_sensitive": len(missed), "must_keep_preserved": f"{len(kept)}/{len(c['must_keep'])}"},
               "reassessed_risk": r2["final_risk"], "reassessed_not_higher": RANK[r2["final_risk"]] <= RANK[r["final_risk"]],
               "chunks": r["input_stats"]["chunks"]}
        rows.append(row)
        per_cat[c["category"]].append(row["correct"])

    y = [r["expected"] for r in rows]
    p = [r["final_risk"] for r in rows]
    cm = confusion_matrix(y, p, labels=LABELS)
    # ---- context safeguards
    by_id = {c["id"]: c for c in suite["cases"]}
    ctx_rows = []
    for x in suite.get("context_checks", []):
        r = pipe.analyze(by_id[x["base_case"]]["text"], x["context"])
        rid = [t["id"] for t in r["triggered_rules"]]
        ok = True
        if "final_risk" in x["expect"]:
            ok &= r["final_risk"] == x["expect"]["final_risk"]
        if "rule" in x["expect"]:
            ok &= x["expect"]["rule"] in rid
        if "review_required" in x["expect"]:
            ok &= r["review_required"] == x["expect"]["review_required"]
        if x["expect"].get("no_floor_without_identity"):
            ok &= not [t for t in r["triggered_rules"] if t["effect"].startswith("floor")]
        ctx_rows.append({"id": x["id"], "base_case": x["base_case"], "final_risk": r["final_risk"], "rules": rid,
                         "review_required": r["review_required"], "passed": bool(ok)})

    def model_acc(mid):
        return round(sum(r["models"][mid] == r["expected"] for r in rows) / len(rows), 4)

    out = {
        "generated_at": datetime.now(timezone.utc).isoformat(), "provenance": "synthetic_functional",
        "note": "Synthetic cases labelled from RUBRIC.md before running. Not an accuracy estimate on real text.",
        "cases_sha256": hashlib.sha256(raw).hexdigest(),
        "rubric_sha256": hashlib.sha256((SUITE / "RUBRIC.md").read_bytes()).hexdigest(),
        "model_versions": {k: v["version"] for k, v in health.items()}, "decision_policy": pipe.versions()["decision_policy"],
        "n_cases": len(rows), "label_distribution": dict(Counter(y)),
        "risk": {"accuracy": round(accuracy_score(y, p), 4),
                 "macro_f1": round(f1_score(y, p, labels=LABELS, average="macro", zero_division=0), 4),
                 "weighted_f1": round(f1_score(y, p, labels=LABELS, average="weighted", zero_division=0), 4),
                 "confusion_matrix": {"labels": LABELS, "rows": "expected", "cols": "final", "matrix": cm.tolist()},
                 "HIGH_recall": round(cm[2, 2] / max(cm[2].sum(), 1), 4),
                 "HIGH_precision": round(cm[2, 2] / max(cm[:, 2].sum(), 1), 4),
                 "HIGH_false_negatives": int(cm[2].sum() - cm[2, 2]), "HIGH_false_positives": int(cm[:, 2].sum() - cm[2, 2]),
                 "under_assessed": int(sum(RANK[a] < RANK[b] for a, b in zip(p, y))),
                 "over_assessed": int(sum(RANK[a] > RANK[b] for a, b in zip(p, y))),
                 "student_accuracy": {"gptoss_student": model_acc("gptoss_student"), "mistral_student": model_acc("mistral_student")},
                 "by_category": {k: f"{sum(v)}/{len(v)}" for k, v in sorted(per_cat.items())}},
        "pii": {"sensitive_values": sens_total, "detected": sens_found, "type_correct": sens_typed,
                "recall": round(sens_found / sens_total, 4), "type_correct_recall": round(sens_typed / sens_total, 4),
                "extra_detections": extra_total,
                "missed_values": [{"case": r["id"], **s} for r in rows for s in r["sensitive"] if not s["detected"]]},
        "redaction": {"sensitive_values_left_after_redaction": len(missed_values), "left": missed_values,
                      "must_keep_preserved": f"{kept_ok}/{kept_total}",
                      "reassessed_not_higher": f"{sum(r['reassessed_not_higher'] for r in rows)}/{len(rows)}",
                      "HIGH_cases_reassessed": dict(Counter(r["reassessed_risk"] for r in rows if r["expected"] == "HIGH"))},
        "context_checks": {"passed": f"{sum(r['passed'] for r in ctx_rows)}/{len(ctx_rows)}", "rows": ctx_rows},
        "runtime_s": round(time.perf_counter() - t0, 1),
        "cases": rows,
    }
    (ROOT / "evaluation" / "results" / "functional_suite.json").write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: out[k] for k in ("risk", "pii", "redaction", "context_checks", "runtime_s")}, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
