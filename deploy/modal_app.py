"""TrustLens deployment on Modal: one script, explicit target workspace.

One ASGI service serves the React SPA (frontend/dist) and the FastAPI backend from the same
origin over HTTPS. Student models are read from the workspace's persistent volume
`trustlens-models` at the paths listed for that workspace in deploy/targets.json. Inference
runs on CPU (benchmarked: see evaluation/EVALUATION_REPORT.md); no GPU is requested.

Authorised targets (deploy/targets.json): dkmist08 = primary, hari-work036 = backup.
MODAL_PROFILE must be set explicitly; any other workspace is refused.

Commands (from the repository root; on Windows also set PYTHONUTF8=1):
  # 1. in-Modal integrity check: SHA-256 vs evaluation/deployed_models.json, load, genuine probe
  MODAL_PROFILE=dkmist08     modal run deploy/modal_app.py
  # 2. deploy (build frontend first so frontend/dist exists)
  MODAL_PROFILE=dkmist08     modal deploy deploy/modal_app.py     # primary
  MODAL_PROFILE=hari-work036 modal deploy deploy/modal_app.py     # backup (always scales to zero)
  # Optional, primary only: keep one warm container during a live demo (costs CPU time while idle)
  TRUSTLENS_MIN_CONTAINERS=1 MODAL_PROFILE=dkmist08 modal deploy deploy/modal_app.py
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parents[1]

if modal.is_local():
    _targets = json.loads((ROOT / "deploy" / "targets.json").read_text(encoding="utf-8"))
    TARGET = os.environ.get("MODAL_PROFILE", "")
    if TARGET not in _targets or TARGET.startswith("_"):
        raise SystemExit(f"Set MODAL_PROFILE explicitly to an authorised TrustLens target: "
                         f"{', '.join(k for k in _targets if not k.startswith('_'))} (got {TARGET or 'nothing'})")
    ROLE = _targets[TARGET]["role"]
    MODEL_PATHS = _targets[TARGET]["model_paths"]
    MIN_CONTAINERS = int(os.environ.get("TRUSTLENS_MIN_CONTAINERS", "0"))
    if ROLE != "primary" and MIN_CONTAINERS:
        raise SystemExit("The backup deployment always scales to zero; TRUSTLENS_MIN_CONTAINERS is primary-only.")
else:  # inside the container: values baked into the image environment at deploy time
    TARGET = os.environ.get("TRUSTLENS_TARGET", "")
    ROLE = os.environ.get("TRUSTLENS_ROLE", "")
    MODEL_PATHS = json.loads(os.environ.get("TRUSTLENS_MODEL_PATHS", "{}"))
    MIN_CONTAINERS = 0

image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("torch==2.10.0", index_url="https://download.pytorch.org/whl/cpu")
    .pip_install("transformers==5.17.0", "safetensors", "numpy<2.5", "fastapi==0.165.2", "starlette==1.10.0", "uvicorn==0.37.0",
                 "pydantic==2.11.5", "presidio-analyzer==2.2.360", "spacy==3.8.7",
                 "https://github.com/explosion/spacy-models/releases/download/en_core_web_md-3.8.0/en_core_web_md-3.8.0-py3-none-any.whl")
    .env({"TRUSTLENS_ENV": "production", "TRUSTLENS_MOCK": "0", "TRUSTLENS_MODEL_DIR": "/tmp/trustlens_models",
          "TRUSTLENS_TORCH_THREADS": "4", "TOKENIZERS_PARALLELISM": "false", "HF_HUB_OFFLINE": "1",
          "TRUSTLENS_RATE_LIMIT": "30", "TRUSTLENS_TIMEOUT_S": "30",
          "TRUSTLENS_TARGET": TARGET, "TRUSTLENS_ROLE": ROLE, "TRUSTLENS_MODEL_PATHS": json.dumps(MODEL_PATHS, sort_keys=True)})
    .add_local_dir(ROOT / "backend" / "app", "/app/backend/app", ignore=["__pycache__"])
    .add_local_file(ROOT / "shared" / "demo_examples.json", "/app/shared/demo_examples.json")
    .add_local_file(ROOT / "evaluation" / "results" / "metrics_summary.json", "/app/evaluation/results/metrics_summary.json")
    .add_local_file(ROOT / "evaluation" / "results" / "decision_policy.json", "/app/evaluation/results/decision_policy.json")
)
if (ROOT / "frontend" / "dist" / "index.html").exists():
    image = image.add_local_dir(ROOT / "frontend" / "dist", "/app/frontend/dist")

app = modal.App("trustlens", image=image)
models_vol = modal.Volume.from_name("trustlens-models", create_if_missing=False)


def _model_root() -> str:
    """Expose the target's checkpoints as <root>/{gptoss_student,mistral_student} (read-only symlinks)."""
    root = Path(os.environ["TRUSTLENS_MODEL_DIR"])
    root.mkdir(parents=True, exist_ok=True)
    for mid, rel in json.loads(os.environ["TRUSTLENS_MODEL_PATHS"]).items():
        link = root / mid
        if not link.exists():
            link.symlink_to(Path("/models") / rel, target_is_directory=True)
    return str(root)


@app.function(cpu=4.0, memory=6144, timeout=120, volumes={"/models": models_vol}, min_containers=MIN_CONTAINERS,
              max_containers=3, scaledown_window=600)
@modal.concurrent(max_inputs=8)
@modal.asgi_app(label="trustlens")
def web():
    import sys
    _model_root()
    sys.path.insert(0, "/app/backend")
    from app.main import app as fastapi_app
    return fastapi_app


@app.function(cpu=2.0, memory=4096, timeout=600, volumes={"/models": models_vol})
def verify_models(expected: dict | None = None) -> dict:
    """Integrity + load check of the deployed models inside Modal."""
    import hashlib
    import sys
    sys.path.insert(0, "/app/backend")
    from app.models import ModelRegistry
    root = Path(_model_root())
    out = {"target": os.environ.get("TRUSTLENS_TARGET"), "role": os.environ.get("TRUSTLENS_ROLE"),
           "model_paths": json.loads(os.environ["TRUSTLENS_MODEL_PATHS"])}
    for mid in ("gptoss_student", "mistral_student"):
        d = root / mid
        files = {}
        for f in sorted(d.iterdir()) if d.exists() else []:
            if f.is_file():
                files[f.name] = hashlib.sha256(f.read_bytes()).hexdigest()
        out[mid] = {"files": files, "meta": json.loads((d / "trustlens_model.json").read_text()) if (d / "trustlens_model.json").exists() else None}
        if expected and mid in expected:
            out[mid]["sha_match"] = all(files.get(k) == v for k, v in expected[mid].items())
    reg = ModelRegistry(str(root), device="cpu")
    reg.load()
    out["health"] = reg.health()
    out["probe"] = {k: (v["label"], v["scores"]) for k, v in reg.predict("Patient John Carter, SSN 123-45-6789, diagnosed with HIV.").items()}
    return out


@app.local_entrypoint()
def main():
    manifest = ROOT / "evaluation" / "deployed_models.json"
    expected = None
    if manifest.exists():
        expected = {k: v["sha256"] for k, v in json.loads(manifest.read_text()).items() if isinstance(v, dict) and "sha256" in v}
    print(json.dumps(verify_models.remote(expected), indent=2))
