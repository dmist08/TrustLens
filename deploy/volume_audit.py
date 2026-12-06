"""Read-only integrity audit of a workspace's `trustlens-models` volume, computed inside Modal.

Prints {path: {"sha256", "bytes"}} for every file under the given prefixes. Used to verify that
artifacts copied between workspaces are byte-identical (run against source and destination, compare).
Runs as an ephemeral app on a small CPU container; it never writes to the volume.

Usage:
  MODAL_PROFILE=<workspace> modal run deploy/volume_audit.py --prefixes runs/gptoss_val,runs/gptoss_repro --out audit.json
"""
from __future__ import annotations

import json

import modal

app = modal.App("trustlens-volume-audit", image=modal.Image.debian_slim(python_version="3.12"))
vol = modal.Volume.from_name("trustlens-models", create_if_missing=False)


@app.function(cpu=1.0, memory=1024, timeout=900, volumes={"/vol": vol})
def audit(prefixes: list[str]) -> dict:
    import hashlib
    from pathlib import Path
    out = {}
    for pre in prefixes:
        base = Path("/vol") / pre
        for f in sorted(base.rglob("*")) if base.exists() else []:
            if f.is_file():
                h = hashlib.sha256()
                with open(f, "rb") as fh:
                    for chunk in iter(lambda: fh.read(1 << 20), b""):
                        h.update(chunk)
                out[str(f.relative_to("/vol"))] = {"sha256": h.hexdigest(), "bytes": f.stat().st_size}
    return out


@app.local_entrypoint()
def main(prefixes: str, out: str = ""):
    res = audit.remote([p.strip() for p in prefixes.split(",") if p.strip()])
    text = json.dumps(res, indent=1, sort_keys=True)
    if out:
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(text)
    print(f"{len(res)} files, {sum(v['bytes'] for v in res.values())} bytes")
