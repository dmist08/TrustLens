"""Reproducible data preparation for TrustLens student training and evaluation.

Inputs (read-only) come from the original research repository, which TrustLens does not redistribute:
  https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge  (commit dd6a999)
Point --source-dir (or TRUSTLENS_RESEARCH_DIR) at a checkout of that commit; default: data/upstream.
Every input file's SHA-256 is recorded in the manifest.

  stage1_outputs/{nemotron,enron,wnut17}_selected_samples.csv   (sample_id, text)
  stage1_outputs/stage1_gptoss120b_{nemotron,enron,wnut17}.csv  (GPT-OSS-120B teacher labels)
  stage1_outputs/stage1_mistral_{nemotron,enron,wnut17}_final.csv (Mistral-7B teacher labels)
  survey_aggregated.csv, survey_distribution.csv               (250 human-annotated samples)
  survey_aggregated_with_labels_*edited.csv, survey_inference_results*.csv (historical predictions)

Outputs (training/data/):
  train_pool.csv     one row per sample with teacher labels, untagged text, group id, split
  human_eval.csv     250 human-evaluation samples (ISOLATED: never used for training/tuning)
  manifest.json      hashes, counts, exclusions, teacher agreement, split protocol

Usage:
  python training/fetch_upstream.py            # the 15 input files at the pinned commit, SHA-256 checked
  python training/prepare_data.py [--source-dir data/upstream] [--out training/data]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import StratifiedGroupKFold

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM_REPO = "https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge"
UPSTREAM_COMMIT = "dd6a999dd3471aeb6b3ebaed012779a5a0e79b66"
SRC = Path(os.environ.get("TRUSTLENS_RESEARCH_DIR", ROOT / "data" / "upstream"))
S1 = SRC / "stage1_outputs"
OUT = ROOT / "training" / "data"
SEED = 42
VAL_FOLDS = 7  # 1/7 ~= 14% of groups held out for validation
LABELS = ["LOW", "MEDIUM", "HIGH"]
SOURCES = ["nemotron", "enron", "wnut17"]

sys.path.insert(0, str(ROOT / "backend"))
from app.tagging import TAG_RE, untag  # noqa: E402


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def norm(t: str) -> str:
    return re.sub(r"\s+", " ", str(t).lower()).strip()


def norm_nodigits(t: str) -> str:
    return re.sub(r"\d+", "0", norm(t))


def tokens(t: str) -> set:
    return set(re.findall(r"[a-z0-9]+", t.lower()))


class UF:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[max(a, b)] = min(a, b)


def survey_label_from_majority(majority: str) -> str:
    """Paper mapping (1-2 LOW, 3 MEDIUM, 4-5 HIGH) on the majority-vote rating.
    Tie policy (verified to reproduce all 250 labels in survey_inference_results_final.csv):
    floor(mean of the tied modal ratings)."""
    vals = [int(x) for x in str(majority).split(",")]
    r = math.floor(sum(vals) / len(vals))
    return {1: "LOW", 2: "LOW", 3: "MEDIUM", 4: "HIGH", 5: "HIGH"}[r]


def survey_label_from_mean(mean_rating: float) -> str:
    """Mapping used in survey_inference.ipynb (kept only as a documented alternative)."""
    return "LOW" if mean_rating < 2 else ("MEDIUM" if mean_rating < 3 else "HIGH")


def main():
    global SRC, S1, OUT
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source-dir", type=Path, default=SRC, help="checkout of the upstream research repository")
    ap.add_argument("--out", type=Path, default=OUT)
    a = ap.parse_args()
    SRC, OUT = a.source_dir.resolve(), a.out.resolve()
    S1 = SRC / "stage1_outputs"
    if not S1.is_dir():
        raise SystemExit(f"research inputs not found in {SRC}; run training/fetch_upstream.py or pass --source-dir")
    OUT.mkdir(parents=True, exist_ok=True)
    inputs = {}
    frames = []
    align = {}
    for src in SOURCES:
        sel_p = S1 / f"{src}_selected_samples.csv"
        g_p = S1 / f"stage1_gptoss120b_{src}.csv"
        m_p = S1 / f"stage1_mistral_{src}_final.csv"
        for p in (sel_p, g_p, m_p):
            inputs[str(p.relative_to(SRC)).replace("\\", "/")] = sha256(p)
        sel = pd.read_csv(sel_p)
        g = pd.read_csv(g_p).rename(columns={"label": "gptoss_label"})
        m = pd.read_csv(m_p).rename(columns={"label": "mistral_label"})
        assert sel.text.is_unique and g.text.is_unique and m.text.is_unique, src
        df = sel.merge(g, on="text", how="left", validate="one_to_one").merge(m, on="text", how="left", validate="one_to_one")
        align[src] = dict(selected=len(sel), gptoss_rows=len(g), gptoss_matched=int(df.gptoss_label.notna().sum()),
                          mistral_rows=len(m), mistral_matched=int(df.mistral_label.notna().sum()))
        assert align[src]["gptoss_matched"] == len(g) and align[src]["mistral_matched"] == len(m), align[src]
        df["source"] = src
        frames.append(df[["sample_id", "source", "text", "gptoss_label", "mistral_label"]])
    pool = pd.concat(frames, ignore_index=True)

    raw_label_counts = {
        "gptoss": pool.gptoss_label.value_counts(dropna=False).to_dict(),
        "mistral": pool.mistral_label.value_counts(dropna=False).to_dict(),
    }
    pool.loc[~pool.gptoss_label.isin(LABELS), "gptoss_label"] = None
    pool.loc[~pool.mistral_label.isin(LABELS), "mistral_label"] = None

    # ---- tagged markup -> untagged text (PII values preserved, markup removed)
    pool["tagged"] = pool.text.map(lambda t: bool(TAG_RE.search(t)))
    pool["text_untagged"] = pool.text.map(untag)
    pool["n_tags"] = pool.text.map(lambda t: len(TAG_RE.findall(t)))

    # ---- survey isolation (exact + near-duplicate)
    sv_p = SRC / "survey_aggregated.csv"
    dist_p = SRC / "survey_distribution.csv"
    for p in (sv_p, dist_p):
        inputs[p.name] = sha256(p)
    survey = pd.read_csv(sv_p)
    dist = pd.read_csv(dist_p)
    assert (survey.text_id.values == dist.question_id.values).all()
    s_norm = [norm(t) for t in survey.text]
    s_tok = [tokens(t) for t in survey.text]
    p_norm = [norm(t) for t in pool.text_untagged]
    p_tok = [tokens(t) for t in pool.text_untagged]
    contaminated = {}
    for i, (sn, st) in enumerate(zip(s_norm, s_tok)):
        for j, (pn, pt) in enumerate(zip(p_norm, p_tok)):
            reason = None
            if sn == pn:
                reason = "exact"
            elif len(sn) >= 60 and (sn in pn or (len(pn) >= 60 and pn in sn)):
                reason = "containment"
            elif st and pt and len(st & pt) / len(st | pt) >= 0.8 and min(len(st), len(pt)) >= 8:
                reason = "jaccard>=0.8"
            if reason:
                contaminated.setdefault(j, []).append({"survey_text_id": int(survey.text_id[i]), "reason": reason})
    pool["excluded_reason"] = None
    for j, hits in contaminated.items():
        pool.at[j, "excluded_reason"] = "overlaps_human_eval:" + ",".join(f"{h['survey_text_id']}({h['reason']})" for h in hits)

    # ---- grouping duplicates / near-duplicates / tagged-untagged variants
    uf = UF(len(pool))
    for keyfn in (lambda r: norm(r.text_untagged), lambda r: norm_nodigits(r.text_untagged)):
        first = {}
        for idx, r in enumerate(pool.itertuples()):
            k = keyfn(r)
            if k in first:
                uf.union(first[k], idx)
            else:
                first[k] = idx
    pool["group_id"] = [f"g{uf.find(i):05d}" for i in range(len(pool))]
    dup_groups = pool.groupby("group_id").size()
    n_multi = int((dup_groups > 1).sum())

    # ---- split: grouped, stratified on source x GPT label (rows without GPT label stratify as NONE)
    usable = pool[pool.excluded_reason.isna()].copy()
    strat = usable.source + "|" + usable.gptoss_label.fillna("NONE")
    sgkf = StratifiedGroupKFold(n_splits=VAL_FOLDS, shuffle=True, random_state=SEED)
    _, val_idx = next(sgkf.split(usable, strat, groups=usable.group_id))
    pool["split"] = "excluded"
    pool.loc[usable.index, "split"] = "train"
    pool.loc[usable.index[val_idx], "split"] = "val"
    # group integrity check
    gs = pool[pool.split != "excluded"].groupby("group_id").split.nunique()
    assert (gs == 1).all(), "group leaked across splits"

    # ---- teacher agreement on the shared subset
    both = pool[pool.gptoss_label.notna() & pool.mistral_label.notna()]
    agree_ct = pd.crosstab(both.gptoss_label, both.mistral_label).reindex(index=LABELS, columns=LABELS, fill_value=0)

    # ---- human evaluation set (isolated)
    he = survey[["text_id", "text", "mean_rating", "median_rating", "std_rating", "num_ratings"]].copy()
    he["majority_vote"] = dist.majority.astype(str).values
    he["is_tie"] = he.majority_vote.str.contains(",")
    he["human_label"] = he.majority_vote.map(survey_label_from_majority)
    he["human_label_mean_mapping"] = he.mean_rating.map(survey_label_from_mean)
    paper_final = pd.read_csv(SRC / "survey_inference_results_final.csv")
    inputs["survey_inference_results_final.csv"] = sha256(SRC / "survey_inference_results_final.csv")
    assert (paper_final.text_id.values == he.text_id.values).all()
    mismatch = int((paper_final.human_label.str.upper().values != he.human_label.values).sum())
    assert mismatch == 0, f"tie policy does not reproduce paper labels ({mismatch} mismatches)"
    # historical predictions (teacher + student) aligned by text_id/text
    hist = {
        "hist_teacher_gptoss": ("survey_aggregated_with_labels_gptoss120b_edited.csv", "ll_judged_label"),
        "hist_teacher_mistral": ("survey_aggregated_with_labels_edited.csv", "ll_judged_label"),
        "hist_student_gptoss": ("survey_inference_results_gptoss120b (1).csv", "model_label"),
        "hist_student_mistral": ("survey_inference_results_final.csv", "model_label"),
    }
    for col, (fn, c) in hist.items():
        d = pd.read_csv(SRC / fn)
        inputs[fn] = sha256(SRC / fn)
        assert (d.text.values == he.text.values).all(), fn
        he[col] = d[c].str.upper().values
    he.to_csv(OUT / "human_eval.csv", index=False)

    cols = ["sample_id", "source", "group_id", "split", "excluded_reason", "gptoss_label", "mistral_label",
            "tagged", "n_tags", "text", "text_untagged"]
    pool[cols].to_csv(OUT / "train_pool.csv", index=False)

    def counts(df, col):
        d = df[df[col].notna()]
        return {s: {l: int(((d.source == s) & (d[col] == l)).sum()) for l in LABELS} for s in SOURCES} | {
            "total": {l: int((d[col] == l).sum()) for l in LABELS}, "n": int(len(d))}

    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "script": "training/prepare_data.py",
        "upstream": {"repository": UPSTREAM_REPO, "commit": UPSTREAM_COMMIT},
        "seed": SEED,
        "inputs_sha256": inputs,
        "outputs_sha256": {"training/data/train_pool.csv": sha256(OUT / "train_pool.csv"),
                           "training/data/human_eval.csv": sha256(OUT / "human_eval.csv")},
        "alignment": align,
        "raw_teacher_label_counts": raw_label_counts,
        "valid_labels": {"gptoss": int(pool.gptoss_label.notna().sum()), "mistral": int(pool.mistral_label.notna().sum())},
        "label_counts_all": {"gptoss": counts(pool, "gptoss_label"), "mistral": counts(pool, "mistral_label")},
        "label_counts_by_split": {sp: {"gptoss": counts(pool[pool.split == sp], "gptoss_label"),
                                       "mistral": counts(pool[pool.split == sp], "mistral_label")}
                                  for sp in ["train", "val", "excluded"]},
        "tagged_samples": int(pool.tagged.sum()),
        "tagged_by_source": pool.groupby("source").tagged.sum().astype(int).to_dict(),
        "duplicates": {"groups_with_multiple_members": n_multi,
                       "rows_in_multi_groups": int(dup_groups[dup_groups > 1].sum()),
                       "grouping_keys": ["normalized untagged text", "normalized untagged text with digit runs collapsed"]},
        "survey_contamination": {"excluded_rows": int(pool.excluded_reason.notna().sum()),
                                 "details": {pool.sample_id[j]: v for j, v in contaminated.items()},
                                 "checks": ["exact normalized match", "containment (>=60 chars)", "token Jaccard >= 0.8"]},
        "excluded_files": {
            "stage1_gptoss120b_dataset4.csv": "196 survey texts labelled by GPT-OSS (teacher evaluation) - never used for training",
            "stage1_outputs/stage1_mistral_survey_final.csv": "247 survey texts labelled by Mistral - never used for training",
            "stage1_outputs/dataset4_selected_samples.csv": "survey subset - never used for training",
            "stage1_outputs/survey_selected_samples.csv": "survey texts - never used for training",
        },
        "teacher_agreement_shared_subset": {"n": int(len(both)),
                                            "agreement_rate": float((both.gptoss_label == both.mistral_label).mean()),
                                            "crosstab_rows_gptoss_cols_mistral": agree_ct.values.tolist(),
                                            "labels": LABELS},
        "split_protocol": (f"StratifiedGroupKFold(n_splits={VAL_FOLDS}, shuffle=True, random_state={SEED}); fold 0 = validation. "
                           "Strata = source x GPT-OSS label. Groups = union of duplicate/near-duplicate keys, so tagged/untagged "
                           "variants and duplicates never cross splits. The same split is used for both students."),
        "human_eval": {"n": int(len(he)), "label_counts": he.human_label.value_counts().reindex(LABELS).astype(int).to_dict(),
                       "mean_mapping_counts": he.human_label_mean_mapping.value_counts().reindex(LABELS).astype(int).to_dict(),
                       "ties": int(he.is_tie.sum()),
                       "tie_policy": "floor(mean of tied modal ratings), then 1-2 LOW / 3 MEDIUM / 4-5 HIGH; reproduces all 250 paper labels",
                       "isolation": "never used for training, model selection, hyperparameters or thresholds"},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ["valid_labels", "tagged_samples", "duplicates", "teacher_agreement_shared_subset", "human_eval"]}, indent=1))
    print("survey contamination:", manifest["survey_contamination"]["excluded_rows"], manifest["survey_contamination"]["details"])
    print("split sizes:", pool.split.value_counts().to_dict())
    print("val gptoss:", manifest["label_counts_by_split"]["val"]["gptoss"]["total"], "val mistral:", manifest["label_counts_by_split"]["val"]["mistral"]["total"])


if __name__ == "__main__":
    main()
