"""Decision-policy review (protocol: evaluation/POLICY_PROTOCOL.md, written before any result below was computed).

Every candidate is evaluated as a FULL pipeline (student combination + the unchanged PII/NIST evidence
floors), neutral context, untagged view, deployed runs. Selection uses the held-out validation split only.
The 250 human-rated texts are reported afterwards, labelled as previously inspected (not independent).

Usage: python evaluation/policy_review.py      -> evaluation/results/policy_review.json
"""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_recall_fscore_support

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "evaluation"))
from evaluate import LABELS, NEUTRAL, RANK, RUNS, DATA, RES, models_dict, probs  # noqa: E402

CANDIDATES = {  # key: (model policy, evidence safeguard, selectable, components)
    "C0_mean_probability": ("mean_probability", False, True, 1),
    "C1_prefer_mistral": ("prefer_mistral", False, True, 1),
    "C2_mean_probability+evidence": ("mean_probability", True, True, 2),
    "C3_prefer_mistral+evidence": ("prefer_mistral", True, True, 2),
    "C4_max_severity(reference)": ("max_severity", False, False, 1),
    "C5_rules_only(reference)": (None, False, False, 0),
}
EVIDENCE_RULES = {"R-ID-LINK", "R-MULTI-ID"}


def score(y, p):
    y, p = np.asarray(y), np.asarray(p)
    pr, rc, f, _ = precision_recall_fscore_support(y, p, labels=["HIGH"], zero_division=0)
    cm = confusion_matrix(y, p, labels=LABELS)
    return {"n": int(len(y)), "accuracy": round(float(accuracy_score(y, p)), 4),
            "macro_f1": round(float(f1_score(y, p, labels=LABELS, average="macro", zero_division=0)), 4),
            "weighted_f1": round(float(f1_score(y, p, labels=LABELS, average="weighted", zero_division=0)), 4),
            "HIGH_precision": round(float(pr[0]), 4), "HIGH_recall": round(float(rc[0]), 4), "HIGH_f1": round(float(f[0]), 4),
            "HIGH_false_negatives": int(cm[2].sum() - cm[2, 2]), "HIGH_false_positives": int(cm[:, 2].sum() - cm[2, 2]),
            "HIGH_predicted_LOW": int(cm[2, 0]),
            "pred_distribution": {l: int((p == l).sum()) for l in LABELS}}


def paired_bootstrap(y, a, b, n=1000, seed=42):
    """95% CI of metric(b) - metric(a) (macro-F1 and HIGH-F1), same resamples for both systems."""
    y, a, b = map(np.asarray, (y, a, b))
    rng = np.random.default_rng(seed)
    dm, dh = [], []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        dm.append(f1_score(y[i], b[i], labels=LABELS, average="macro", zero_division=0) - f1_score(y[i], a[i], labels=LABELS, average="macro", zero_division=0))
        dh.append(f1_score(y[i], b[i], labels=["HIGH"], average="macro", zero_division=0) - f1_score(y[i], a[i], labels=["HIGH"], average="macro", zero_division=0))
    q = lambda d: [round(float(np.percentile(d, 2.5)), 4), round(float(np.percentile(d, 97.5)), 4)]  # noqa: E731
    return {"macro_f1_diff_ci95": q(dm), "HIGH_f1_diff_ci95": q(dh), "resamples": n}


def run_pipelines(texts, PG, PM, det, rules, OffsetMap):
    """Returns {candidate: [final labels]}, plus per-text model labels and review flags under C0."""
    out = {k: [] for k in CANDIDATES}
    lg, lm, flags_now, flags_disagree = [], [], [], []
    for t, a, b in zip(texts, PG, PM):
        ents = det.analyze(t).entities
        om = OffsetMap(t)
        info = {"likely_english": True, "chunks": 1, "text_for_rules": t,
                "slice": lambda e, t=t, om=om: t[om.to_codepoint(e["start"]):om.to_codepoint(e["end"])]}
        md = models_dict(a, b)
        g, m = md["gptoss_student"]["label"], md["mistral_student"]["label"]
        lg.append(g), lm.append(m)
        for k, (pol, evidence, _, _) in CANDIDATES.items():
            if pol is None:
                none = {x: v | {"status": "unavailable", "label": None, "scores": None} for x, v in md.items()}
                out[k].append(rules.assess(ents, NEUTRAL, none, info)["final_risk"])
                continue
            rules.POLICY.clear()
            rules.POLICY.update({"name": pol, "weights": {"gptoss_student": 0.5, "mistral_student": 0.5}})
            res = rules.assess(ents, NEUTRAL, md, info)
            level = res["final_risk"]
            if evidence and "HIGH" in (g, m) and EVIDENCE_RULES & {r["id"] for r in res["triggered_rules"]}:
                level = "HIGH"
            out[k].append(level)
            if k == "C0_mean_probability":
                # review rule used BEFORE this review (flag only LOW-vs-HIGH, or the more severe label not adopted)
                flags_now.append(g != m and (abs(RANK[g] - RANK[m]) == 2 or
                                             (not res["raised_by_rule"] and max(RANK[g], RANK[m]) > RANK[res["final_risk"]])))
                flags_disagree.append(g != m)
    return out, np.array(lg), np.array(lm), np.array(flags_now), np.array(flags_disagree)


def review_signal(y, pred, flags):
    y, pred, flags = map(np.asarray, (y, pred, flags))
    err = pred != y
    hfn = (y == "HIGH") & (pred != "HIGH")
    return {"review_rate": round(float(flags.mean()), 4),
            "errors_flagged": f"{int((err & flags).sum())}/{int(err.sum())}",
            "share_of_errors_flagged": round(float((err & flags).sum() / max(err.sum(), 1)), 4),
            "HIGH_false_negatives_flagged": f"{int((hfn & flags).sum())}/{int(hfn.sum())}",
            "accuracy_when_flagged": round(float((~err[flags]).mean()), 4) if flags.any() else None,
            "accuracy_when_not_flagged": round(float((~err[~flags]).mean()), 4) if (~flags).any() else None}


def main():
    from app import rules
    from app.offsets import OffsetMap
    from app.pii import Detector
    saved_policy = dict(rules.POLICY)
    deployed = json.loads((ROOT / "evaluation" / "deployed_models.json").read_text())
    g_run, m_run = deployed["gptoss_student"]["run"], deployed["mistral_student"]["run"]
    protocol = (ROOT / "evaluation" / "POLICY_PROTOCOL.md").read_bytes()

    pool = pd.read_csv(DATA / "train_pool.csv").set_index("sample_id")
    gv = pd.read_csv(RUNS / g_run / "val_untagged_view.csv").set_index("sample_id")
    mv = pd.read_csv(RUNS / m_run / "val_untagged_view.csv").set_index("sample_id")
    ids = gv.index.intersection(mv.index)
    v = pool.loc[ids]
    v = v[v.gptoss_label.notna() & v.mistral_label.notna()]
    ids = v.index
    det = Detector()

    print(f"validation rows with both teacher labels: {len(ids)}; running detector + pipelines ...")
    finals, lg, lm, f_now, f_dis = run_pipelines(v.text_untagged.tolist(), probs(gv.loc[ids]), probs(mv.loc[ids]), det, rules, OffsetMap)
    cons = (v.gptoss_label == v.mistral_label).to_numpy()
    sets = {"primary_teacher_consensus": (cons, v.gptoss_label.to_numpy()),
            "robustness_gptoss_teacher_labels": (np.ones(len(v), bool), v.gptoss_label.to_numpy()),
            "robustness_mistral_teacher_labels": (np.ones(len(v), bool), v.mistral_label.to_numpy())}
    val = {}
    for sname, (mask, y) in sets.items():
        val[sname] = {"n": int(mask.sum()), "systems": {k: score(y[mask], np.array(p)[mask]) for k, p in finals.items()},
                      "students_alone": {"gptoss_student": score(y[mask], lg[mask]), "mistral_student": score(y[mask], lm[mask])}}
    mask, y = sets["primary_teacher_consensus"]
    c0 = np.array(finals["C0_mean_probability"])[mask]
    for k, p in finals.items():
        if k != "C0_mean_probability":
            val["primary_teacher_consensus"]["systems"][k]["paired_vs_C0"] = paired_bootstrap(y[mask], c0, np.array(p)[mask])

    # ---- pre-registered decision rule
    P = val["primary_teacher_consensus"]["systems"]
    base = P["C0_mean_probability"]
    checks = {}
    for k, (_, _, selectable, comp) in CANDIDATES.items():
        if not selectable or k == "C0_mean_probability":
            continue
        c1 = P[k]["macro_f1"] >= base["macro_f1"] - 0.01
        c2 = P[k]["HIGH_f1"] > base["HIGH_f1"]
        c3 = all(val[s]["systems"][k]["macro_f1"] >= val[s]["systems"]["C0_mean_probability"]["macro_f1"] - 0.02
                 for s in ("robustness_gptoss_teacher_labels", "robustness_mistral_teacher_labels"))
        checks[k] = {"macro_f1_within_0.01": c1, "HIGH_f1_improves": c2, "robustness_within_0.02": c3, "qualifies": c1 and c2 and c3}
    qual = [k for k, c in checks.items() if c["qualifies"]]
    if qual:
        best = max(qual, key=lambda k: P[k]["macro_f1"])
        close = [k for k in qual if abs(P[k]["macro_f1"] - P[best]["macro_f1"]) <= 0.01 and abs(P[k]["HIGH_f1"] - P[best]["HIGH_f1"]) <= 0.01]
        selected = min(close, key=lambda k: (CANDIDATES[k][3], -P[k]["macro_f1"]))
    else:
        selected = "C0_mean_probability"

    # ---- disagreement-aware review as a signal (validation, all rows with both teacher labels, C0 output)
    c0_all = np.array(finals["C0_mean_probability"])
    review = {"previous_flags(two-level or severe-not-adopted)": {s: review_signal(yy, c0_all, f_now) for s, (_, yy) in
                                                                 [(n, sets[n]) for n in ("robustness_gptoss_teacher_labels", "robustness_mistral_teacher_labels")]},
              "flag_every_disagreement": {s: review_signal(yy, c0_all, f_dis) for s, (_, yy) in
                                          [(n, sets[n]) for n in ("robustness_gptoss_teacher_labels", "robustness_mistral_teacher_labels")]}}

    # ---- human set: REPORTING ONLY (previously inspected)
    he = pd.read_csv(DATA / "human_eval.csv")
    hg, hm = pd.read_csv(RUNS / g_run / "human_eval.csv"), pd.read_csv(RUNS / m_run / "human_eval.csv")
    hf, hlg, hlm, hf_now, hf_dis = run_pipelines(he.text.tolist(), probs(hg), probs(hm), det, rules, OffsetMap)
    yh = he.human_label.to_numpy()
    human = {"label": "previously inspected - NOT independent confirmation; not used for selection",
             "n": int(len(yh)), "systems": {k: score(yh, p) for k, p in hf.items()},
             "students_alone": {"gptoss_student": score(yh, hlg), "mistral_student": score(yh, hlm)},
             "review_signal": {"previous_flags": review_signal(yh, np.array(hf["C0_mean_probability"]), hf_now),
                               "flag_every_disagreement": review_signal(yh, np.array(hf["C0_mean_probability"]), hf_dis)}}
    rules.POLICY.clear()
    rules.POLICY.update(saved_policy)

    out = {"generated_at": datetime.now(timezone.utc).isoformat(), "provenance": "measured",
           "protocol_file": "evaluation/POLICY_PROTOCOL.md", "protocol_sha256": hashlib.sha256(protocol).hexdigest(),
           "runs": {"gptoss_student": g_run, "mistral_student": m_run}, "context": NEUTRAL, "view": "untagged",
           "candidates": {k: {"model_policy": c[0], "evidence_safeguard": c[1], "selectable": c[2]} for k, c in CANDIDATES.items()},
           "evidence_safeguard_definition": "if either student predicts HIGH and R-ID-LINK or R-MULTI-ID fired, raise to HIGH",
           "validation": val, "decision_rule_checks": checks, "selected": selected,
           "retained_current_policy": selected == "C0_mean_probability",
           "disagreement_review_signal_validation": review, "human_eval_reporting_only": human}
    (RES / "policy_review.json").write_text(json.dumps(out, indent=2))
    print(json.dumps({"selected": selected, "checks": checks}, indent=2))
    for s in val:
        print(f"\n== {s} (n={val[s]['n']})")
        for k, m in val[s]["systems"].items():
            print(f"  {k:32s} acc {m['accuracy']:.3f} mF1 {m['macro_f1']:.3f} HIGH P {m['HIGH_precision']:.3f} R {m['HIGH_recall']:.3f} F1 {m['HIGH_f1']:.3f} FN {m['HIGH_false_negatives']} FP {m['HIGH_false_positives']}")
    print("\n== human (previously inspected)")
    for k, m in human["systems"].items():
        print(f"  {k:32s} acc {m['accuracy']:.3f} mF1 {m['macro_f1']:.3f} HIGH P {m['HIGH_precision']:.3f} R {m['HIGH_recall']:.3f} F1 {m['HIGH_f1']:.3f} FN {m['HIGH_false_negatives']} FP {m['HIGH_false_positives']}")
    print(json.dumps(review, indent=1))
    print(json.dumps(human["review_signal"], indent=1))


if __name__ == "__main__":
    main()
