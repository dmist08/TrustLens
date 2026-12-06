"""CPU benchmark + functional run of the full TrustLens pipeline with the real deployed models.
Usage: TRUSTLENS_MODEL_DIR=models python evaluation/benchmark_pipeline.py"""
import json, os, statistics, sys, time
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.models import ModelRegistry
from app.pii import Detector
from app.pipeline import Pipeline

reg = ModelRegistry(os.environ.get("TRUSTLENS_MODEL_DIR", str(ROOT / "models")), device="cpu", threads=int(os.environ.get("TRUSTLENS_TORCH_THREADS", "2")))
t = time.perf_counter(); reg.load(); load_s = time.perf_counter() - t
t = time.perf_counter(); det = Detector(); det_s = time.perf_counter() - t
p = Pipeline(reg, det)
ex = json.loads((ROOT / "shared" / "demo_examples.json").read_text(encoding="utf-8"))["examples"]
rows, lat = [], []
for e in ex:
    r = p.analyze(e["text"], e["context"] | {"context_note": e["context"].get("context_note")})
    lat.append(r["latency_ms"]["total"])
    rows.append({"id": e["id"], "final_risk": r["final_risk"], "gptoss": r["models"]["gptoss_student"]["label"],
                 "mistral": r["models"]["mistral_student"]["label"], "decision_source": r["decision_source"],
                 "rules": [x["id"] for x in r["triggered_rules"] if x["effect"] != "note"], "review": r["review_required"],
                 "entities": len([x for x in r["entities"] if x["status"] == "confirmed"]), "expected_behavior": e["expected_behavior"]})
long_text = " ".join(["Please review the attached quarterly operations summary and share comments with the team."] * 120)
t = time.perf_counter(); lr = p.analyze(long_text[:10000], {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "synthetic", "context_note": None}); long_ms = (time.perf_counter() - t) * 1000
for _ in range(10):
    lat.append(p.analyze(ex[2]["text"], ex[2]["context"])["latency_ms"]["total"])
out = {"provenance": "synthetic_functional", "device": "cpu", "torch_threads": reg.threads, "model_load_s": round(load_s, 2), "detector_load_s": round(det_s, 2),
       "versions": p.versions(), "latency_ms_median": round(statistics.median(lat), 1), "latency_ms_max": round(max(lat), 1),
       "long_input_10k_chars": {"ms": round(long_ms, 1), "chunks": lr["input_stats"]["chunks"], "tokens": lr["input_stats"]["model_tokens"]},
       "demo_examples": rows}
(ROOT / "evaluation" / "results" / "demo_functional.json").write_text(json.dumps(out, indent=2))
for r in rows: print(f"{r['id']:<32}{r['final_risk']:<7} g={r['gptoss']:<7}m={r['mistral']:<7}{r['decision_source']:<20}{r['rules']} review={r['review']}")
print({k: v for k, v in out.items() if k not in ("demo_examples", "versions")})
