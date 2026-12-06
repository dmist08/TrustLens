"""Modal launcher for TrustLens DistilBERT student training.

Each workspace gets its own volumes (volumes are NOT shared across workspaces):
  trustlens-models    /vol   runs, checkpoints, final models, predictions
  trustlens-hf-cache  /hf    Hugging Face cache (base model download)

Example (run from the repository root):
  MODAL_PROFILE=<workspace> modal run --detach training/train_modal.py --teacher gptoss,mistral --modes val,repro,aug
Where each completed run was trained and is stored: docs/reproducibility.md section 4.

Cost controls: one L4 per run, 3 h hard timeout, at most 1 retry (resumes from the last epoch checkpoint).
"""
from __future__ import annotations

from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent

image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("torch==2.10.0", "transformers==5.17.0", "accelerate==1.15.0", "pandas==3.0.5",
                 "scikit-learn==1.9.0", "numpy<2.5", "safetensors")
    .env({"HF_HOME": "/hf", "TOKENIZERS_PARALLELISM": "false"})
    .add_local_file(HERE / "train_core.py", "/root/train_core.py")
    .add_local_dir(HERE / "data", "/data")
)

app = modal.App("trustlens-train", image=image)
models_vol = modal.Volume.from_name("trustlens-models", create_if_missing=True)
hf_vol = modal.Volume.from_name("trustlens-hf-cache", create_if_missing=True)


@app.function(gpu="L4", cpu=4, memory=16384, timeout=3 * 3600,
              volumes={"/vol": models_vol, "/hf": hf_vol}, retries=modal.Retries(max_retries=1, initial_delay=10.0))
def train(cfg: dict) -> dict:
    import sys
    sys.path.insert(0, "/root")
    from train_core import RunConfig, run

    models_vol.reload()
    rc = RunConfig(**cfg)
    res = run(rc, Path("/data"), Path("/vol/runs"), commit=models_vol.commit, human_eval_path=Path("/data/human_eval.csv"))
    models_vol.commit()
    hf_vol.commit()
    keep = ["run_name", "version", "train_rows", "train_seconds", "val_metrics", "human_eval_metrics", "latency_cpu", "latency_gpu"]
    return {k: res.get(k) for k in keep}


@app.local_entrypoint()
def main(teacher: str = "gptoss", modes: str = "val,repro"):
    import json
    cfgs = []
    for t in teacher.split(","):
        for m in modes.split(","):
            # repro keeps fp32 like the historical notebook (no fp16/bf16 flag); improved runs use bf16 autocast
            cfgs.append({"teacher": t, "mode": m, "precision": "fp32" if m == "repro" else "bf16"})
    print("launching", cfgs)
    for res in train.map(cfgs, return_exceptions=True):
        if isinstance(res, Exception):
            print("RUN FAILED:", repr(res))
            continue
        brief = {k: res.get(k) for k in ("run_name", "version", "train_rows", "train_seconds")}
        for k in ("val_metrics", "human_eval_metrics"):
            if res.get(k):
                brief[k] = {m: res[k][m] for m in ("accuracy", "macro_f1", "weighted_f1", "high_false_negatives")}
                brief[k]["HIGH_recall"] = res[k]["per_class"]["HIGH"]["recall"]
        print("RUN DONE:", json.dumps(brief))
