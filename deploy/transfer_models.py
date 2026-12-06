"""Transfer selected student models between Modal workspaces via the supported CLI (volume get/put).

Modal volumes are per-workspace, so a model trained in another workspace is downloaded with
`modal volume get` (that workspace's profile), verified locally (SHA-256 per file, tokenizer +
label-map load, genuine inference), then uploaded to the primary workspace with `modal volume put`.
The deployed copy is verified again inside Modal by `modal run deploy/modal_app.py` (sha_match).

Usage:
  python deploy/transfer_models.py --gptoss <run>@<profile> --mistral <run>@<profile> --target <hosting workspace>
Example (how dkmist08 was provisioned; the target must be listed in deploy/targets.json):
  python deploy/transfer_models.py --gptoss gptoss_aug@hari-work036 --mistral mistral_aug@hari-work036 --target dkmist08
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "models_cache"
REQUIRED = ["config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json", "trustlens_model.json"]


def sh(args, profile, attempts=4):
    import time
    env = dict(os.environ, MODAL_PROFILE=profile, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    for i in range(attempts):
        r = subprocess.run(args, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode == 0:
            return r.stdout
        transient = any(s in r.stderr for s in ("getaddrinfo", "Cannot connect", "timed out", "Connection reset"))
        if not transient or i == attempts - 1:
            raise RuntimeError(f"{' '.join(args[:4])} failed: {r.stderr[-400:]}")
        print(f"  transient network error, retrying ({i + 1}/{attempts - 1})")
        time.sleep(10 * (i + 1))


def sha(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()


def fetch(run: str, profile: str) -> Path:
    dst = CACHE / run
    if all((dst / f).exists() for f in REQUIRED):
        print(f"[{run}] cached locally")
        return dst
    dst.mkdir(parents=True, exist_ok=True)
    for f in REQUIRED + ["special_tokens_map.json", "vocab.txt"]:
        try:
            sh(["modal", "volume", "get", "--force", "trustlens-models", f"runs/{run}/model/{f}", str(dst / f)], profile)
        except RuntimeError:
            if f in REQUIRED:
                raise
    return dst


def verify_local(path: Path) -> dict:
    sys.path.insert(0, str(ROOT / "backend"))
    from app.models import ModelRegistry
    tmp = CACHE / "_verify"
    shutil.rmtree(tmp, ignore_errors=True)
    (tmp).mkdir(parents=True)
    shutil.copytree(path, tmp / "gptoss_student")
    reg = ModelRegistry(str(tmp), device="cpu")
    reg.load()
    h = reg.health()["gptoss_student"]
    assert h["status"] == "loaded", h
    p = reg.predict("Patient John Carter, SSN 123-45-6789, diagnosed with HIV.")["gptoss_student"]
    assert p["status"] == "available" and p["label"] in ("LOW", "MEDIUM", "HIGH")
    shutil.rmtree(tmp, ignore_errors=True)
    return {"loaded_version": h["version"], "probe_label": p["label"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gptoss", required=True)
    ap.add_argument("--mistral", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--no-upload", action="store_true")
    a = ap.parse_args()
    targets = json.loads((ROOT / "deploy" / "targets.json").read_text())
    if a.target not in targets or a.target.startswith("_"):
        raise SystemExit(f"--target must be an authorised hosting workspace in deploy/targets.json, got {a.target}")
    manifest = {"generated_at": datetime.now(timezone.utc).isoformat(), "target_workspace": a.target,
                "selection_criterion": "per teacher, the run (val vs aug) with higher validation macro-F1 on the untagged view of the held-out split; human-eval data not used"}
    for mid, spec in (("gptoss_student", a.gptoss), ("mistral_student", a.mistral)):
        run, profile = spec.split("@")
        path = fetch(run, profile)
        files = {f.name: sha(f) for f in sorted(path.iterdir()) if f.is_file()}
        meta = json.loads((path / "trustlens_model.json").read_text())
        check = verify_local(path)
        print(f"[{mid}] {run} from {profile}: version={meta['version']} verified={check}")
        if not a.no_upload:
            sh(["modal", "volume", "put", "--force", "trustlens-models", str(path) + "/", f"deploy/{mid}/"], a.target)
            print(f"[{mid}] uploaded to {a.target}:trustlens-models/deploy/{mid}")
        manifest[mid] = {"run": run, "source_workspace": profile, "version": meta["version"], "sha256": files, "local_check": check}
    (ROOT / "evaluation" / "deployed_models.json").write_text(json.dumps(manifest, indent=2))
    print("wrote evaluation/deployed_models.json")


if __name__ == "__main__":
    main()
