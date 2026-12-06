"""TrustLens evaluation.

Provenance labels used throughout:
  historical_paper       numbers quoted from the paper PDF
  historical_recomputed  recomputed here from the repository's saved prediction CSVs
  measured               new models trained in this project (evaluation/results/runs/*)
  synthetic_functional   behaviour on synthetic demo examples

Protocol
  * Disagreement policy is selected on the held-out VALIDATION split only, using teacher-consensus
    rows (both teachers gave the same label) as pseudo-gold. Human-eval labels are never used for selection.
  * The 250 human-annotated samples are scored once per system for reporting.
  * PII detection + protective rules are applied with neutral context (audience/purpose/origin unknown,
    text_type general) because the survey provides no context.

Usage: python evaluation/evaluate.py [--deployed evaluation/deployed_models.json] [--refresh-review-sections]
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
RES = ROOT / "evaluation" / "results"
RUNS = RES / "runs"
DATA = ROOT / "training" / "data"
LABELS = ["LOW", "MEDIUM", "HIGH"]
RANK = {l: i for i, l in enumerate(LABELS)}
NEUTRAL = {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "unknown", "context_note": None}

PAPER = {  # quoted from "Privacy Risk Classification using LLM as-a-judge" (Tables V, VI and text)
    "teacher_gptoss": {"accuracy": 0.664, "macro_f1": 0.503, "weighted_f1": 0.612, "per_class_recall": {"LOW": 0.92, "MEDIUM": 0.12, "HIGH": 0.49}},
    "teacher_mistral": {"accuracy": 0.364, "macro_f1": 0.301, "weighted_f1": 0.381, "per_class_recall": {"LOW": 0.44, "MEDIUM": 0.36, "HIGH": 0.13}},
    "student_gptoss": {"accuracy": 0.616, "macro_f1": 0.345, "weighted_f1": 0.51, "per_class_recall": {"LOW": 0.98, "MEDIUM": 0.07, "HIGH": 0.09}},
    "student_mistral": {"accuracy": 0.564, "macro_f1": 0.475, "weighted_f1": 0.581, "per_class_recall": {"LOW": 0.68, "MEDIUM": 0.27, "HIGH": 0.53}},
}


def metrics(y_true, y_pred, ci=False, seed=42):
    y_true, y_pred = list(y_true), list(y_pred)
    rep = classification_report(y_true, y_pred, labels=LABELS, output_dict=True, zero_division=0)
    cm = confusion_matrix(y_true, y_pred, labels=LABELS)
    out = {
        "n": len(y_true),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, labels=LABELS, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_true, y_pred, labels=LABELS, average="weighted", zero_division=0)), 4),
        "per_class": {l: {"precision": round(rep[l]["precision"], 4), "recall": round(rep[l]["recall"], 4),
                          "f1": round(rep[l]["f1-score"], 4), "support": int(rep[l]["support"])} for l in LABELS},
        "confusion_matrix": {"labels": LABELS, "rows": "true", "cols": "pred", "matrix": cm.tolist()},
        "high_false_negatives": int(cm[2].sum() - cm[2, 2]),
        "high_predicted_low": int(cm[2, 0]),
        "pred_distribution": {l: int(sum(p == l for p in y_pred)) for l in LABELS},
    }
    if ci:
        rng = np.random.default_rng(seed)
        yt, yp = np.array(y_true), np.array(y_pred)
        accs, mf1s, hrs = [], [], []
        for _ in range(1000):
            idx = rng.integers(0, len(yt), len(yt))
            accs.append(accuracy_score(yt[idx], yp[idx]))
            mf1s.append(f1_score(yt[idx], yp[idx], labels=LABELS, average="macro", zero_division=0))
            h = yt[idx] == "HIGH"
            hrs.append((yp[idx][h] == "HIGH").mean() if h.any() else np.nan)
        q = lambda a: [round(float(np.nanpercentile(a, 2.5)), 4), round(float(np.nanpercentile(a, 97.5)), 4)]  # noqa: E731
        out["ci95_bootstrap"] = {"accuracy": q(accs), "macro_f1": q(mf1s), "high_recall": q(hrs), "resamples": 1000}
    return out


def brief(m):
    return {k: m[k] for k in ("accuracy", "macro_f1", "weighted_f1")} | {"HIGH_recall": m["per_class"]["HIGH"]["recall"],
                                                                        "high_false_negatives": m["high_false_negatives"]}


def combine(pg, pm, policy, w=0.5):
    lg, lm = pg.argmax(1), pm.argmax(1)
    if policy == "prefer_gptoss":
        return lg
    if policy == "prefer_mistral":
        return lm
    if policy == "max_severity":
        return np.maximum(lg, lm)
    if policy == "min_severity":
        return np.minimum(lg, lm)
    return (w * pg + (1 - w) * pm).argmax(1)


def probs(df):
    return df[[f"p_{l}" for l in LABELS]].to_numpy()


def models_dict(pg, pm):
    out = {}
    for mid, p in (("gptoss_student", pg), ("mistral_student", pm)):
        lab = LABELS[int(np.argmax(p))]
        out[mid] = {"model_id": mid, "display_name": mid, "teacher": "", "status": "available", "label": lab,
                    "scores": {l: float(p[i]) for i, l in enumerate(LABELS)}}
    return out


def review_sections() -> list:
    """Sections built from policy_review.json and functional_suite.json (if present), for /api/metrics."""
    out = []
    pr_p, fs_p = RES / "policy_review.json", RES / "functional_suite.json"
    if pr_p.exists():
        pr = json.loads(pr_p.read_text(encoding="utf-8"))
        prim = pr["validation"]["primary_teacher_consensus"]
        hum = pr["human_eval_reporting_only"]["systems"]
        keep = lambda m: {"accuracy": m["accuracy"], "macro_f1": m["macro_f1"], "weighted_f1": m["weighted_f1"], "HIGH_recall": m["HIGH_recall"],  # noqa: E731
                          "high_false_negatives": m["HIGH_false_negatives"], "n": m["n"]}
        out.append({"id": "policy_review", "provenance": "measured", "n": prim["n"],
                    "title": "Decision-policy review: full pipelines on validation teacher-consensus rows (pre-registered protocol)",
                    "selected": pr["selected"], "systems": {k: keep(m) for k, m in prim["systems"].items()},
                    "limitations": [
                        f"Selected: {pr['selected']} (current policy retained; no alternative met the pre-registered rule).",
                        "HIGH precision / false positives on this set: " + "; ".join(
                            f"{k}: {m['HIGH_precision']:.3f} / {m['HIGH_false_positives']}" for k, m in prim["systems"].items()),
                        "Human set (previously inspected, not independent): " + "; ".join(
                            f"{k}: macro-F1 {m['macro_f1']:.3f}, HIGH recall {m['HIGH_recall']:.3f}" for k, m in hum.items()),
                        "Every student disagreement is now flagged for review (model_disagreement warning)."]})
    if fs_p.exists():
        fs = json.loads(fs_p.read_text(encoding="utf-8"))
        r = fs["risk"]
        out.append({"id": "functional_suite", "provenance": "synthetic_functional", "n": fs["n_cases"],
                    "title": "Synthetic functional suite (45 rubric-labelled cases; not an accuracy estimate on real text)",
                    "systems": {"trustlens_final": {"accuracy": r["accuracy"], "macro_f1": r["macro_f1"], "weighted_f1": r["weighted_f1"], "HIGH_recall": r["HIGH_recall"],
                                                    "high_false_negatives": r["HIGH_false_negatives"], "n": fs["n_cases"],
                                                    "confusion_matrix": r["confusion_matrix"]},
                                "mistral_student": {"accuracy": r["student_accuracy"]["mistral_student"], "n": fs["n_cases"]},
                                "gptoss_student": {"accuracy": r["student_accuracy"]["gptoss_student"], "n": fs["n_cases"]}},
                    "limitations": [
                        f"Sensitive values detected: {fs['pii']['detected']}/{fs['pii']['sensitive_values']} "
                        f"(type-correct {fs['pii']['type_correct']}); {fs['redaction']['sensitive_values_left_after_redaction']} left after redact-all.",
                        f"Non-sensitive phrases preserved: {fs['redaction']['must_keep_preserved']}; reassessed risk never higher: {fs['redaction']['reassessed_not_higher']}.",
                        f"Context safeguards: {fs['context_checks']['passed']} checks passed."]})
    return out


def refresh_review_sections():
    path = RES / "metrics_summary.json"
    summary = json.loads(path.read_text(encoding="utf-8"))
    ids = {"policy_review", "functional_suite"}
    summary["sections"] = [s for s in summary["sections"] if s.get("id") not in ids] + review_sections()
    path.write_text(json.dumps(summary, indent=2), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--deployed", default=str(ROOT / "evaluation" / "deployed_models.json"))
    ap.add_argument("--skip-rules", action="store_true")
    ap.add_argument("--refresh-review-sections", action="store_true",
                    help="only update the policy_review/functional_suite sections of an existing metrics_summary.json")
    args = ap.parse_args()
    if args.refresh_review_sections:
        refresh_review_sections()
        return
    deployed = json.loads(Path(args.deployed).read_text())
    g_run, m_run = deployed["gptoss_student"]["run"], deployed["mistral_student"]["run"]

    he = pd.read_csv(DATA / "human_eval.csv")
    y = he.human_label.tolist()
    sections = []

    # ---------------- historical recomputed
    hist = {}
    for col, key in [("hist_teacher_gptoss", "teacher_gptoss"), ("hist_teacher_mistral", "teacher_mistral"),
                     ("hist_student_gptoss", "student_gptoss"), ("hist_student_mistral", "student_mistral")]:
        hist[key] = metrics(y, he[col], ci=True)
        hist[key]["paper_reported"] = PAPER[key]
        hist[key]["matches_paper_within_0.005"] = all(abs(hist[key][k] - PAPER[key][k]) <= 0.005 for k in ("accuracy", "macro_f1", "weighted_f1"))
    hist_old = {k: brief(metrics(he.human_label_mean_mapping, he[c])) for k, c in
                [("student_gptoss", "hist_student_gptoss"), ("student_mistral", "hist_student_mistral")]}
    fidelity = {"gptoss": brief(metrics(he.hist_teacher_gptoss, he.hist_student_gptoss)),
                "mistral": brief(metrics(he.hist_teacher_mistral, he.hist_student_mistral))}
    sections.append({"id": "historical_paper", "title": "Paper-reported results (human evaluation, n=250)", "provenance": "historical_paper",
                     "systems": PAPER})
    sections.append({"id": "historical_recomputed", "title": "Historical predictions recomputed from repository CSVs", "provenance": "historical_recomputed",
                     "label_mapping": "majority vote 1-2 LOW / 3 MEDIUM / 4-5 HIGH; ties = floor(mean of tied ratings)",
                     "systems": hist, "teacher_student_fidelity": fidelity,
                     "same_predictions_under_notebook_mean_mapping": hist_old,
                     "note": "survey_inference.ipynb used a different (mean-rating) mapping; numbers under that mapping are shown for transparency only."})

    # ---------------- measured: individual runs
    runs = {}
    for d in sorted(RUNS.iterdir()):
        s = json.loads((d / "summary.json").read_text())
        r = {"version": s["version"], "mode": s["config"]["mode"], "teacher": s["config"]["teacher"], "train_rows": s["train_rows"],
             "train_seconds": round(s["train_seconds"], 1), "gpu": s["environment"]["gpu"],
             "latency_cpu_ms": {k: round(v, 1) for k, v in s["latency_cpu"].items() if k.endswith("median")},
             "latency_gpu_ms": {k: round(v, 2) for k, v in (s.get("latency_gpu") or {}).items() if k.endswith("median")}}
        if (d / "human_eval.csv").exists():
            h = pd.read_csv(d / "human_eval.csv")
            assert (h.text_id.values == he.text_id.values).all()
            r["human_eval"] = metrics(y, h.pred, ci=True)
        if s.get("val_metrics"):
            r["val_teacher_labels"] = brief(s["val_metrics"])
            r["val_by_variant"] = {k: brief(v) for k, v in s.get("val_metrics_by_variant", {}).items()}
            r["val_by_source"] = {k: brief(v) for k, v in s.get("val_metrics_by_source", {}).items()}
        if (d / "val_untagged_view.csv").exists():
            vu = pd.read_csv(d / "val_untagged_view.csv")
            r["val_untagged_view"] = brief(metrics(vu.label, vu.pred))
            v = pd.read_csv(d / "val.csv")
            vo = v[v.variant == "original"].set_index("sample_id")
            tg = vu[vu.tagged].set_index("sample_id")
            common = tg.index.intersection(vo.index)
            r["tagged_vs_untagged_on_tagged_val_rows"] = {
                "n": int(len(common)),
                "tagged_input": brief(metrics(vo.loc[common, "label"], vo.loc[common, "pred"])),
                "untagged_input": brief(metrics(tg.loc[common, "label"], tg.loc[common, "pred"])),
                "prediction_agreement_tagged_vs_untagged": round(float((vo.loc[common, "pred"] == tg.loc[common, "pred"]).mean()), 4)}
        runs[d.name] = r
    sections.append({"id": "measured_students", "title": "Newly trained DistilBERT students", "provenance": "measured",
                     "deployed": deployed, "runs": runs,
                     "notes": ["repro = historical protocol (all labels, no validation split, final epoch, fp32)",
                               "val = same hyperparameters, group-aware held-out validation split, best epoch by validation macro-F1 (bf16)",
                               "aug = val + untagged copies of tagged Nemotron rows",
                               "val_* metrics are against TEACHER labels on the held-out split; human_eval is against human labels"]})

    # ---------------- combined policy selection on validation (teacher consensus)
    pool = pd.read_csv(DATA / "train_pool.csv")
    gv = pd.read_csv(RUNS / g_run / "val_untagged_view.csv").set_index("sample_id")
    mv = pd.read_csv(RUNS / m_run / "val_untagged_view.csv").set_index("sample_id")
    pv = pool.set_index("sample_id")
    ids = gv.index.intersection(mv.index)
    cons = pv.loc[ids]
    cons = cons[cons.gptoss_label.notna() & cons.mistral_label.notna() & (cons.gptoss_label == cons.mistral_label)]
    cid = cons.index
    pg, pm = probs(gv.loc[cid]), probs(mv.loc[cid])
    yc = cons.gptoss_label.tolist()
    cand = {"mean_probability": ("mean_probability", 0.5), "weighted_gptoss_0.75": ("weighted_probability", 0.75),
            "weighted_gptoss_0.25": ("weighted_probability", 0.25), "prefer_gptoss": ("prefer_gptoss", None),
            "prefer_mistral": ("prefer_mistral", None), "max_severity": ("max_severity", None), "min_severity": ("min_severity", None)}
    pol_res = {}
    for k, (name, w) in cand.items():
        pred = [LABELS[i] for i in combine(pg, pm, name, w if w is not None else 0.5)]
        pol_res[k] = brief(metrics(yc, pred))
    best = max(pol_res, key=lambda k: (pol_res[k]["macro_f1"], pol_res[k]["HIGH_recall"]))
    bname, bw = cand[best]
    policy = {"name": bname, "weights": {"gptoss_student": bw if bw is not None else 0.5, "mistral_student": 1 - (bw if bw is not None else 0.5)},
              "selected_on": f"validation split, teacher-consensus rows (n={len(cid)}), by macro-F1",
              "candidates": pol_res, "selected_key": best, "runs": {"gptoss_student": g_run, "mistral_student": m_run},
              "description": "Used only when the two students disagree."}
    (RES / "decision_policy.json").write_text(json.dumps(policy, indent=2))
    sections.append({"id": "policy_selection", "title": "Disagreement-policy selection (validation, teacher consensus)", "provenance": "measured",
                     "selected": best, "n": int(len(cid)), "candidates": pol_res})

    # ---------------- systems on human eval
    hg = pd.read_csv(RUNS / g_run / "human_eval.csv")
    hm = pd.read_csv(RUNS / m_run / "human_eval.csv")
    PG, PM = probs(hg), probs(hm)
    systems = {"gptoss_student": metrics(y, hg.pred, ci=True), "mistral_student": metrics(y, hm.pred, ci=True)}
    comb = [LABELS[i] for i in combine(PG, PM, bname, policy["weights"]["gptoss_student"])]
    systems["combined_policy"] = metrics(y, comb, ci=True)
    agree = (hg.pred == hm.pred).to_numpy()
    systems["combined_policy"]["model_agreement_rate"] = round(float(agree.mean()), 4)
    systems["combined_policy"]["accuracy_when_agree"] = round(float((np.array(comb)[agree] == np.array(y)[agree]).mean()), 4)
    systems["combined_policy"]["accuracy_when_disagree"] = round(float((np.array(comb)[~agree] == np.array(y)[~agree]).mean()), 4) if (~agree).any() else None
    # all-policies on human eval (REPORTING ONLY; selection already fixed above)
    pol_human = {k: brief(metrics(y, [LABELS[i] for i in combine(PG, PM, n, w if w is not None else 0.5)])) for k, (n, w) in cand.items()}

    if not args.skip_rules:
        from app import rules
        from app.pii import Detector
        from app.offsets import OffsetMap
        rules.POLICY.clear()
        rules.POLICY.update(policy)
        det = Detector()

        def run_rules(texts, PGx, PMx, with_models=True):
            finals, rule_only, n_raised, n_ent = [], [], 0, 0
            for t, a, b in zip(texts, PGx, PMx):
                ents = det.analyze(t).entities
                om = OffsetMap(t)
                info = {"likely_english": True, "chunks": 1, "text_for_rules": t,
                        "slice": lambda e, t=t, om=om: t[om.to_codepoint(e["start"]):om.to_codepoint(e["end"])]}
                md = models_dict(a, b)
                res = rules.assess(ents, NEUTRAL, md, info)
                finals.append(res["final_risk"])
                n_raised += bool(res["raised_by_rule"])
                n_ent += bool([e for e in ents if e["status"] == "confirmed"])
                none = {k: v | {"status": "unavailable", "label": None, "scores": None} for k, v in md.items()}
                rule_only.append(rules.assess(ents, NEUTRAL, none, info)["final_risk"])
            return finals, rule_only, n_raised, n_ent

        finals, ronly, n_raised, n_ent = run_rules(he.text.tolist(), PG, PM)
        systems["trustlens_final"] = metrics(y, finals, ci=True)
        systems["trustlens_final"]["rule_raised_count"] = n_raised
        systems["trustlens_final"]["texts_with_confirmed_pii"] = n_ent
        systems["rules_only_baseline"] = metrics(y, ronly, ci=True)
        # validation (teacher consensus) with rules, untagged view
        vtexts = pv.loc[cid, "text_untagged"].tolist()
        vf, vr, vn, _ = run_rules(vtexts, pg, pm)
        sections.append({"id": "validation_systems", "title": "Systems on validation teacher-consensus rows (untagged view)", "provenance": "measured",
                         "n": int(len(cid)),
                         "systems": {"gptoss_student": brief(metrics(yc, [LABELS[i] for i in pg.argmax(1)])),
                                     "mistral_student": brief(metrics(yc, [LABELS[i] for i in pm.argmax(1)])),
                                     "combined_policy": pol_res[best], "trustlens_final": brief(metrics(yc, vf)) | {"rule_raised_count": vn},
                                     "rules_only_baseline": brief(metrics(yc, vr))}})

    sections.append({"id": "human_eval_systems", "title": "Systems on the 250 human-annotated samples", "provenance": "measured",
                     "label_mapping": "paper mapping (149 LOW / 56 MEDIUM / 45 HIGH)", "context_used": NEUTRAL,
                     "systems": systems,
                     "all_policies_reporting_only": pol_human,
                     "caveat": "Policy and rules were fixed before this evaluation; all_policies_reporting_only is shown for transparency and was not used for selection."})

    sections += review_sections()
    out = {"generated_at": datetime.now(timezone.utc).isoformat(), "sections": sections}
    (RES / "metrics_summary.json").write_text(json.dumps(out, indent=2))
    # console summary
    print("historical recomputed:", {k: brief(v) | {"matches_paper": v["matches_paper_within_0.005"]} for k, v in hist.items()})
    print("policy:", best, pol_res[best])
    for k, v in systems.items():
        print(f"{k:<22}", brief(v), v.get("ci95_bootstrap", {}).get("macro_f1"))


if __name__ == "__main__":
    main()
