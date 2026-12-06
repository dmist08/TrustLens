"""Download only the research input files that training/prepare_data.py needs, from the pinned upstream commit.

Each file is checked against the SHA-256 recorded in training/data/manifest.json. The upstream notebooks
are not downloaded; one of them contains an exposed credential.

Usage: python training/fetch_upstream.py [--dest data/upstream]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = "https://raw.githubusercontent.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dest", type=Path, default=ROOT / "data" / "upstream")
    a = ap.parse_args()
    manifest = json.loads((ROOT / "training" / "data" / "manifest.json").read_text(encoding="utf-8"))
    commit = manifest["upstream"]["commit"]
    bad = []
    for rel, expected in manifest["inputs_sha256"].items():
        dst = a.dest / rel
        if not (dst.exists() and hashlib.sha256(dst.read_bytes()).hexdigest() == expected):
            dst.parent.mkdir(parents=True, exist_ok=True)
            url = f"{RAW}/{commit}/{urllib.parse.quote(rel)}"
            with urllib.request.urlopen(url, timeout=120) as r:
                dst.write_bytes(r.read())
        ok = hashlib.sha256(dst.read_bytes()).hexdigest() == expected
        print(f"{'ok ' if ok else 'BAD'} {rel}")
        if not ok:
            bad.append(rel)
    if bad:
        raise SystemExit(f"{len(bad)} file(s) failed SHA-256 verification")
    print(f"{len(manifest['inputs_sha256'])} files verified in {a.dest}")


if __name__ == "__main__":
    main()
