"""DistilBERT student training for TrustLens (used locally and on Modal).

Modes
  repro        Historical reproduction of privacy_encoder_distilbert (1).ipynb: train on ALL valid teacher
               labels (no held-out split), 5 epochs, lr 1e-5, batch 8, max_len 512, seed 42, class-weighted CE,
               final-epoch model kept. Original texts (tagged Nemotron markup retained).
  val          Improved protocol: same hyperparameters, train split only, per-epoch validation on the held-out
               group-aware split, best checkpoint selected by validation macro-F1 (teacher labels).
  aug          As `val`, but every tagged training row is also included in untagged form (markup removed,
               PII values kept). Validation = tagged + untagged variants.

The human-evaluation set is scored only AFTER the model is final; it is never used for selection.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import random
import shutil
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import classification_report, confusion_matrix, f1_score, accuracy_score
from sklearn.utils.class_weight import compute_class_weight

LABELS = ["LOW", "MEDIUM", "HIGH"]
LABEL2ID = {l: i for i, l in enumerate(LABELS)}
ID2LABEL = {i: l for l, i in LABEL2ID.items()}
TEACHERS = {"gptoss": ("gptoss_label", "GPT-OSS-120B"), "mistral": ("mistral_label", "Mistral-7B")}


@dataclass
class RunConfig:
    teacher: str
    mode: str
    model_name: str = "distilbert-base-uncased"
    max_len: int = 512
    batch_size: int = 8
    epochs: int = 5
    lr: float = 1e-5
    seed: int = 42
    precision: str = "bf16"          # bf16 | fp16 | fp32
    limit_rows: Optional[int] = None  # smoke tests only
    run_name: str = ""
    extra: Dict = field(default_factory=dict)

    def __post_init__(self):
        assert self.teacher in TEACHERS and self.mode in ("repro", "val", "aug")
        if not self.run_name:
            self.run_name = f"{self.teacher}_{self.mode}"


def set_seed(seed: int):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def metrics_block(y_true: List[str], y_pred: List[str]) -> Dict:
    rep = classification_report(y_true, y_pred, labels=LABELS, output_dict=True, zero_division=0)
    cm = confusion_matrix(y_true, y_pred, labels=LABELS)
    hi = LABELS.index("HIGH")
    return {
        "n": int(len(y_true)),
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "macro_f1": float(f1_score(y_true, y_pred, labels=LABELS, average="macro", zero_division=0)),
        "weighted_f1": float(f1_score(y_true, y_pred, labels=LABELS, average="weighted", zero_division=0)),
        "per_class": {l: {k: float(rep[l][k]) for k in ("precision", "recall", "f1-score")} | {"support": int(rep[l]["support"])} for l in LABELS},
        "confusion_matrix": {"labels": LABELS, "rows": "true", "cols": "pred", "matrix": cm.tolist()},
        "high_false_negatives": int(cm[hi].sum() - cm[hi, hi]),
        "high_predicted_as_low": int(cm[hi, 0]),
    }


def build_frames(cfg: RunConfig, data_dir: Path):
    pool = pd.read_csv(data_dir / "train_pool.csv")
    col, _ = TEACHERS[cfg.teacher]
    lab = pool[pool[col].isin(LABELS)].copy()
    lab["label"] = lab[col]
    if cfg.mode == "repro":
        # historical: all valid labels incl. the 1 survey-overlapping row; no validation split
        train = lab[["sample_id", "source", "text", "label"]].assign(variant="original")
        val = None
    else:
        tr = lab[lab.split == "train"]
        va = lab[lab.split == "val"]
        train = tr[["sample_id", "source", "text", "label"]].assign(variant="original")
        val = va[["sample_id", "source", "text", "label"]].assign(variant="original")
        if cfg.mode == "aug":
            t_un = tr[tr.tagged][["sample_id", "source", "text_untagged", "label"]].rename(columns={"text_untagged": "text"}).assign(variant="untagged")
            v_un = va[va.tagged][["sample_id", "source", "text_untagged", "label"]].rename(columns={"text_untagged": "text"}).assign(variant="untagged")
            train = pd.concat([train, t_un], ignore_index=True)
            val = pd.concat([val, v_un], ignore_index=True)
    if cfg.limit_rows:
        train = train.sample(n=min(cfg.limit_rows, len(train)), random_state=cfg.seed)
        if val is not None:
            val = val.sample(n=min(max(cfg.limit_rows // 4, 12), len(val)), random_state=cfg.seed)
    # untagged view of val for tagged-vs-untagged analysis (all modes with a val split)
    val_untagged = None
    if cfg.mode != "repro":
        va_all = lab[lab.split == "val"]
        if cfg.limit_rows:
            va_all = va_all[va_all.sample_id.isin(val.sample_id)]
        val_untagged = va_all[["sample_id", "source", "text_untagged", "label", "tagged"]].rename(columns={"text_untagged": "text"})
    return train.reset_index(drop=True), (None if val is None else val.reset_index(drop=True)), val_untagged


class TextDS(torch.utils.data.Dataset):
    def __init__(self, enc, labels=None):
        self.enc, self.labels = enc, labels

    def __len__(self):
        return len(self.enc["input_ids"])

    def __getitem__(self, i):
        item = {k: self.enc[k][i] for k in self.enc}
        if self.labels is not None:
            item["labels"] = int(self.labels[i])
        return item


@torch.no_grad()
def predict(model, tok, texts: List[str], max_len: int, device: str, batch_size: int = 32):
    model.eval()
    probs = []
    for i in range(0, len(texts), batch_size):
        enc = tok(list(texts[i:i + batch_size]), truncation=True, max_length=max_len, padding=True, return_tensors="pt").to(device)
        with torch.autocast(device_type="cuda", dtype=torch.bfloat16, enabled=(device == "cuda")):
            logits = model(**enc).logits
        probs.append(torch.softmax(logits.float(), -1).cpu().numpy())
    p = np.concatenate(probs) if probs else np.zeros((0, 3))
    return p


def dir_sha(path: Path) -> str:
    h = hashlib.sha256()
    for f in sorted(path.rglob("*")):
        if f.is_file():
            h.update(f.name.encode())
            with open(f, "rb") as fh:
                for chunk in iter(lambda: fh.read(1 << 20), b""):
                    h.update(chunk)
    return h.hexdigest()


def measure_latency(model_dir: Path, device: str, n_threads: int = 2) -> Dict:
    from transformers import AutoModelForSequenceClassification, AutoTokenizer
    torch.set_num_threads(n_threads)
    tok = AutoTokenizer.from_pretrained(model_dir)
    model = AutoModelForSequenceClassification.from_pretrained(model_dir).to(device).eval()
    out = {"device": device, "torch_threads": n_threads if device == "cpu" else None}
    base = "Patient John Smith, DOB 1980-01-01, phone 555-0100, was seen for a follow-up visit regarding his treatment. "
    for n_tok in (64, 256, 512):
        text = (base * 40)
        enc = tok(text, truncation=True, max_length=n_tok, return_tensors="pt").to(device)
        with torch.no_grad():
            for _ in range(3):
                model(**enc)
            if device == "cuda":
                torch.cuda.synchronize()
            ts = []
            for _ in range(10):
                t0 = time.perf_counter()
                model(**enc)
                if device == "cuda":
                    torch.cuda.synchronize()
                ts.append((time.perf_counter() - t0) * 1000)
        out[f"tokens_{n_tok}_ms_median"] = float(np.median(ts))
        out[f"tokens_{n_tok}_ms_p90"] = float(np.percentile(ts, 90))
    return out


def run(cfg: RunConfig, data_dir: Path, out_root: Path, commit: Callable[[], None] = lambda: None,
        human_eval_path: Optional[Path] = None) -> Dict:
    from transformers import (AutoModelForSequenceClassification, AutoTokenizer, DataCollatorWithPadding,
                              Trainer, TrainerCallback, TrainingArguments)
    import transformers

    set_seed(cfg.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    run_dir = out_root / cfg.run_name
    ckpt_dir = run_dir / "checkpoints"
    final_dir = run_dir / "model"
    run_dir.mkdir(parents=True, exist_ok=True)
    status_path = run_dir / "status.json"

    def status(state, **kw):
        status_path.write_text(json.dumps({"state": state, "time": time.time(), **kw}, indent=2))
        commit()

    if (run_dir / "DONE").exists():
        print(f"[{cfg.run_name}] already complete; skipping")
        return json.loads((run_dir / "summary.json").read_text())

    status("preparing")
    train, val, val_untagged = build_frames(cfg, data_dir)
    print(f"[{cfg.run_name}] train={len(train)} val={0 if val is None else len(val)} device={device}")
    tok = AutoTokenizer.from_pretrained(cfg.model_name)
    enc_tr = tok(train.text.tolist(), truncation=True, max_length=cfg.max_len)
    ds_tr = TextDS(enc_tr, train.label.map(LABEL2ID).values)
    ds_va = None
    if val is not None:
        ds_va = TextDS(tok(val.text.tolist(), truncation=True, max_length=cfg.max_len), val.label.map(LABEL2ID).values)

    cw = compute_class_weight("balanced", classes=np.array([0, 1, 2]), y=train.label.map(LABEL2ID).values)
    class_weights = torch.tensor(cw, dtype=torch.float)

    class WeightedTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, **kwargs):
            labels = inputs.pop("labels")
            outputs = model(**inputs)
            loss = torch.nn.CrossEntropyLoss(weight=class_weights.to(outputs.logits.device))(outputs.logits.float(), labels)
            return (loss, outputs) if return_outputs else loss

    class CommitCallback(TrainerCallback):
        def on_save(self, args, state, control, **kw):
            status("training", epoch=state.epoch, global_step=state.global_step)

    def compute_metrics(ev):
        logits, labels = ev
        pred = np.argmax(logits, -1)
        return {"macro_f1": f1_score(labels, pred, average="macro", labels=[0, 1, 2], zero_division=0),
                "accuracy": accuracy_score(labels, pred),
                "high_recall": float(((pred == 2) & (labels == 2)).sum() / max((labels == 2).sum(), 1))}

    model = AutoModelForSequenceClassification.from_pretrained(cfg.model_name, num_labels=3, id2label=ID2LABEL, label2id=LABEL2ID)
    has_val = ds_va is not None
    args = TrainingArguments(
        output_dir=str(ckpt_dir),
        num_train_epochs=cfg.epochs,
        per_device_train_batch_size=cfg.batch_size,
        per_device_eval_batch_size=32,
        learning_rate=cfg.lr,
        seed=cfg.seed,
        data_seed=cfg.seed,
        logging_steps=50,
        save_strategy="epoch",
        eval_strategy="epoch" if has_val else "no",
        load_best_model_at_end=has_val,
        metric_for_best_model="macro_f1" if has_val else None,
        greater_is_better=True if has_val else None,
        save_total_limit=2 if has_val else 1,
        bf16=(cfg.precision == "bf16" and device == "cuda"),
        fp16=(cfg.precision == "fp16" and device == "cuda"),
        report_to="none",
        dataloader_num_workers=2 if (device == "cuda" and platform.system() == "Linux") else 0,
    )
    trainer = WeightedTrainer(model=model, args=args, train_dataset=ds_tr, eval_dataset=ds_va,
                              data_collator=DataCollatorWithPadding(tok),
                              compute_metrics=compute_metrics if has_val else None,
                              callbacks=[CommitCallback()])
    resume = None
    if ckpt_dir.exists() and any(p.name.startswith("checkpoint-") for p in ckpt_dir.iterdir()):
        resume = True
        print(f"[{cfg.run_name}] resuming from latest checkpoint in {ckpt_dir}")
    status("training", resumed=bool(resume))
    t0 = time.time()
    trainer.train(resume_from_checkpoint=resume)
    train_secs = time.time() - t0

    # ---- save final/best model with explicit label maps
    if final_dir.exists():
        shutil.rmtree(final_dir)
    trainer.save_model(str(final_dir))
    tok.save_pretrained(str(final_dir))
    best_ckpt = trainer.state.best_model_checkpoint
    log_history = trainer.state.log_history
    del trainer
    commit()

    # ---- reload from disk and verify genuine inference
    model2 = AutoModelForSequenceClassification.from_pretrained(final_dir).to(device).eval()
    tok2 = AutoTokenizer.from_pretrained(final_dir)
    assert model2.config.id2label in (ID2LABEL, {str(k): v for k, v in ID2LABEL.items()}), model2.config.id2label
    probe = ["Please find the meeting notes attached.", "Patient SSN 123-45-6789, diagnosis: HIV positive."]
    probe_p = predict(model2, tok2, probe, cfg.max_len, device)
    assert np.allclose(probe_p.sum(1), 1, atol=1e-3)

    result: Dict = {"run_name": cfg.run_name, "config": asdict(cfg), "train_rows": int(len(train)),
                    "train_label_counts": train.label.value_counts().reindex(LABELS).fillna(0).astype(int).to_dict(),
                    "class_weights": dict(zip(LABELS, map(float, cw))), "train_seconds": train_secs,
                    "best_checkpoint": best_ckpt, "probe": {t: dict(zip(LABELS, map(float, p))) for t, p in zip(probe, probe_p)}}
    preds_dir = run_dir / "predictions"
    preds_dir.mkdir(exist_ok=True)

    def score(df, name):
        p = predict(model2, tok2, df.text.tolist(), cfg.max_len, device)
        pred = [LABELS[i] for i in p.argmax(1)]
        out = df.drop(columns=["text"]).copy()
        out["pred"] = pred
        for i, l in enumerate(LABELS):
            out[f"p_{l}"] = p[:, i]
        out.to_csv(preds_dir / f"{name}.csv", index=False)
        return out

    if val is not None:
        v = score(val, "val")
        result["val_metrics"] = metrics_block(v.label.tolist(), v.pred.tolist())
        result["val_metrics_by_variant"] = {var: metrics_block(g.label.tolist(), g.pred.tolist()) for var, g in v.groupby("variant")}
        result["val_metrics_by_source"] = {s: metrics_block(g.label.tolist(), g.pred.tolist()) for s, g in v.groupby("source")}
    if val_untagged is not None:
        vu = score(val_untagged, "val_untagged_view")
        t = vu[vu.tagged]
        result["val_tagged_rows_as_untagged"] = metrics_block(t.label.tolist(), t.pred.tolist())

    # ---- human evaluation (isolated; scored only after the model is final)
    if human_eval_path is not None and human_eval_path.exists():
        he = pd.read_csv(human_eval_path)
        h = score(he[["text_id", "text", "human_label"]].rename(columns={"human_label": "label"}), "human_eval")
        result["human_eval_metrics"] = metrics_block(h.label.tolist(), h.pred.tolist())

    result["latency_cpu"] = measure_latency(final_dir, "cpu", n_threads=2)
    if device == "cuda":
        result["latency_gpu"] = measure_latency(final_dir, "cuda")
    version = f"{cfg.run_name}-{dir_sha(final_dir)[:12]}"
    result["version"] = version
    result["environment"] = {"torch": torch.__version__, "transformers": transformers.__version__, "python": platform.python_version(),
                             "gpu": torch.cuda.get_device_name(0) if device == "cuda" else None}
    result["log_history"] = log_history

    (final_dir / "trustlens_model.json").write_text(json.dumps({
        "version": version, "teacher": TEACHERS[cfg.teacher][1], "teacher_key": cfg.teacher, "mode": cfg.mode,
        "labels": LABELS, "label2id": LABEL2ID, "id2label": {str(k): v for k, v in ID2LABEL.items()},
        "max_len": cfg.max_len, "base_model": cfg.model_name, "training_config": asdict(cfg),
        "best_checkpoint": best_ckpt, "data_manifest_sha256": hashlib.sha256((data_dir / "manifest.json").read_bytes()).hexdigest(),
    }, indent=2))
    shutil.copy(data_dir / "manifest.json", run_dir / "dataset_manifest.json")
    (run_dir / "summary.json").write_text(json.dumps(result, indent=2, default=str))
    # keep volume lean: drop intermediate checkpoints after successful completion
    shutil.rmtree(ckpt_dir, ignore_errors=True)
    (run_dir / "DONE").write_text(version)
    status("done", version=version)
    print(f"[{cfg.run_name}] done version={version}")
    return result
