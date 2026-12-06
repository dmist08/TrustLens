"""Student model registry: loads both DistilBERT students once per worker.

Long inputs: DistilBERT's window is 512 tokens. Texts longer than that are scored in
overlapping windows (510 content tokens, stride 384 => 126-token overlap) and aggregated by
**maximum severity**: the document label is the most severe window label and the reported
scores are those of that window. Rationale: a single high-risk passage makes a document
high-risk; averaging would dilute it. Nothing is silently truncated: the number of windows
is reported (chunks_evaluated) and a `chunked_input` warning is added.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional

log = logging.getLogger("trustlens.models")

LABELS = ["LOW", "MEDIUM", "HIGH"]
MODEL_SPECS = {
    "gptoss_student": {"display_name": "DistilBERT student (GPT-OSS-120B labels)", "teacher": "GPT-OSS-120B"},
    "mistral_student": {"display_name": "DistilBERT student (Mistral-7B labels)", "teacher": "Mistral-7B"},
}
WINDOW = 510
STRIDE = 384


@dataclass
class LoadedModel:
    model_id: str
    model: object
    tokenizer: object
    version: str
    id2label: Dict[int, str]
    device: str
    meta: dict


class ModelRegistry:
    def __init__(self, model_root: Optional[str] = None, device: Optional[str] = None, threads: Optional[int] = None):
        self.model_root = Path(model_root or os.environ.get("TRUSTLENS_MODEL_DIR", "models"))
        self.device = device or os.environ.get("TRUSTLENS_DEVICE", "cpu")
        self.threads = threads or int(os.environ.get("TRUSTLENS_TORCH_THREADS", "2"))
        self.models: Dict[str, LoadedModel] = {}
        self.errors: Dict[str, str] = {}
        self._lock = threading.Lock()

    def load(self):
        try:
            import torch
            torch.set_num_threads(self.threads)
            from transformers import AutoModelForSequenceClassification, AutoTokenizer
            from transformers.utils import logging as hf_logging
            hf_logging.set_verbosity_error()  # long inputs are windowed manually; silence length warnings
        except Exception as e:
            for mid in MODEL_SPECS:
                self.errors[mid] = f"ML runtime unavailable ({type(e).__name__})"
            return
        for mid in MODEL_SPECS:
            path = self.model_root / mid
            try:
                if not (path / "config.json").exists():
                    raise FileNotFoundError("model directory not found")
                meta = json.loads((path / "trustlens_model.json").read_text()) if (path / "trustlens_model.json").exists() else {}
                tok = AutoTokenizer.from_pretrained(path)
                model = AutoModelForSequenceClassification.from_pretrained(path).to(self.device).eval()
                id2label = {int(k): v for k, v in model.config.id2label.items()}
                if sorted(id2label.values()) != sorted(LABELS):
                    raise ValueError(f"unexpected label mapping {id2label}")
                self.models[mid] = LoadedModel(mid, model, tok, meta.get("version", "unversioned"), id2label, self.device, meta)
                log.info("model_loaded id=%s version=%s", mid, self.models[mid].version)
            except Exception as e:
                self.errors[mid] = str(e) if isinstance(e, (FileNotFoundError, ValueError)) else type(e).__name__
                log.error("model_load_failed id=%s error=%s", mid, self.errors[mid])
        if self.models:
            # One synthetic forward pass during startup so the first user request does not pay
            # the one-off kernel/allocator initialisation cost (readiness = loaded AND exercised).
            try:
                self.predict("TrustLens warm-up: synthetic sentence with no personal data.")
            except Exception as e:  # a failed warm-up must not take the service down; predict() reports per-model errors
                log.error("model_warmup_failed error=%s", type(e).__name__)

    def health(self) -> Dict[str, dict]:
        out = {}
        for mid, spec in MODEL_SPECS.items():
            if mid in self.models:
                m = self.models[mid]
                out[mid] = {"status": "loaded", "version": m.version, "teacher": spec["teacher"], "device": m.device, "detail": None}
            else:
                out[mid] = {"status": "error" if mid in self.errors and "not found" not in self.errors[mid] else "not_loaded",
                            "version": None, "teacher": spec["teacher"], "device": None, "detail": self.errors.get(mid)}
        return out

    def count_tokens(self, text: str) -> Optional[int]:
        for m in self.models.values():
            return len(m.tokenizer(text, add_special_tokens=False, truncation=False)["input_ids"])
        return None

    def predict(self, text: str) -> Dict[str, dict]:
        import torch
        results = {}
        for mid, spec in MODEL_SPECS.items():
            base = {"model_id": mid, "display_name": spec["display_name"], "teacher": spec["teacher"],
                    "scores_calibrated": False, "chunks_evaluated": 0, "chunk_aggregation": None}
            lm = self.models.get(mid)
            if lm is None:
                results[mid] = base | {"status": "unavailable", "label": None, "scores": None, "version": None,
                                       "error": self.errors.get(mid, "model not loaded")}
                continue
            try:
                ids = lm.tokenizer(text, add_special_tokens=False, truncation=False)["input_ids"]
                windows: List[List[int]] = []
                if len(ids) <= WINDOW:
                    windows = [ids]
                else:
                    start = 0
                    while True:
                        windows.append(ids[start:start + WINDOW])
                        if start + WINDOW >= len(ids):
                            break
                        start += STRIDE
                cls, sep = lm.tokenizer.cls_token_id, lm.tokenizer.sep_token_id
                batch = [[cls] + w + [sep] for w in windows]
                maxlen = max(len(b) for b in batch)
                input_ids = torch.tensor([b + [lm.tokenizer.pad_token_id] * (maxlen - len(b)) for b in batch], device=lm.device)
                attn = torch.tensor([[1] * len(b) + [0] * (maxlen - len(b)) for b in batch], device=lm.device)
                with self._lock, torch.inference_mode():
                    probs = torch.softmax(lm.model(input_ids=input_ids, attention_mask=attn).logits.float(), -1).cpu().numpy()
                # map model class indices -> canonical label order
                order = [next(i for i, l in lm.id2label.items() if l == L) for L in LABELS]
                probs = probs[:, order]
                win_labels = probs.argmax(1)
                pick = int(max(range(len(windows)), key=lambda i: (win_labels[i], probs[i, win_labels[i]])))
                p = probs[pick]
                results[mid] = base | {"status": "available", "label": LABELS[int(win_labels[pick])],
                                       "scores": {L: round(float(p[i]), 4) for i, L in enumerate(LABELS)},
                                       "chunks_evaluated": len(windows),
                                       "chunk_aggregation": "single_window" if len(windows) == 1 else "max_severity_over_windows",
                                       "version": lm.version, "error": None}
            except Exception as e:
                log.error("model_inference_failed id=%s error=%s", mid, type(e).__name__)
                results[mid] = base | {"status": "error", "label": None, "scores": None, "version": lm.version,
                                       "error": f"inference failed ({type(e).__name__})"}
        return results
