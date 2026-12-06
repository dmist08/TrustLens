"""Strict production check of a running TrustLens deployment (synthetic inputs only, standard library only).

Fails unless BOTH student models are loaded with the versions in evaluation/deployed_models.json and
mock mode is off; a rules-only fallback never counts as a pass. Also checks every API endpoint, the
four SPA routes, security/cache headers, redaction + reassessment, comparison, size limits and latency.

Usage:
  python deploy/verify_live.py https://<deployment-origin> [--out result.json] [--compare other_result.json]
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NEUTRAL = {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "synthetic", "context_note": None}
PROBES = {  # synthetic texts, fixed so two deployments can be compared
    "plain": "The library will close early on Friday for staff training.",
    "contact": "Hi, I'm Priya Raman. You can reach me at priya.raman84@gmail.com or 415-555-0134 after 6 pm.",
    "medical": "Patient Robert Chen (MRN 00719356) was diagnosed with type 2 diabetes and started on metformin.",
    "financial": "Please charge Daniel Moore's Visa 4000 0566 5566 5556, expiry 09/28.",
    "unicode": "Grüße von Jürgen Müller 👋 – mein Handy: +49 151 2345 6789",
}


def req(base, path, body=None, timeout=120):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(base + path, data=data, method="POST" if body is not None else "GET",
                               headers={"Content-Type": "application/json"} if body is not None else {})
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw, status, headers = resp.read(), resp.status, dict(resp.headers)
    except urllib.error.HTTPError as e:
        raw, status, headers = e.read(), e.code, dict(e.headers)
    dt = time.perf_counter() - t
    ctype = headers.get("content-type", headers.get("Content-Type", ""))
    payload = json.loads(raw) if "json" in ctype else raw.decode("utf-8", "replace")
    return status, {k.lower(): v for k, v in headers.items()}, payload, dt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("--out")
    ap.add_argument("--compare")
    a = ap.parse_args()
    base = a.base.rstrip("/")
    expected = json.loads((ROOT / "evaluation" / "deployed_models.json").read_text())
    checks, fails = {}, []

    def check(name, ok, detail=None):
        checks[name] = {"ok": bool(ok), **({"detail": detail} if detail is not None else {})}
        if not ok:
            fails.append(name)

    # ---- health (first request also measures cold start if the app was scaled to zero)
    s, h, health, dt = req(base, "/api/health", timeout=180)
    first_health_s = round(dt, 2)
    check("health_200", s == 200, s)
    check("health_ready_both_models", health.get("status") == "ready" and all(
        health["models"][m]["status"] == "loaded" for m in ("gptoss_student", "mistral_student")), health.get("status"))
    check("mock_mode_false", health.get("mock_mode") is False)
    check("model_versions_match_manifest", all(health["models"][m]["version"] == expected[m]["version"] for m in ("gptoss_student", "mistral_student")),
          {m: health["models"][m]["version"] for m in ("gptoss_student", "mistral_student")})
    check("cpu_inference", all(health["models"][m]["device"] == "cpu" for m in ("gptoss_student", "mistral_student")))
    check("api_no_store", "no-store" in h.get("cache-control", ""), h.get("cache-control"))
    check("csp_self_only", "default-src 'self'" in h.get("content-security-policy", ""), h.get("content-security-policy"))
    check("nosniff", h.get("x-content-type-options") == "nosniff")
    check("hsts", "max-age" in h.get("strict-transport-security", "") or not base.startswith("https"), h.get("strict-transport-security"))

    # ---- SPA routes and JSON 404
    for route in ("/", "/redact", "/evaluation", "/methodology"):
        s, h, body, _ = req(base, route)
        check(f"spa{route}", s == 200 and "text/html" in h.get("content-type", "") and '<div id="root">' in body, s)
    s, h, body, _ = req(base, "/api/does-not-exist")
    check("api_unknown_json_404", s == 404 and isinstance(body, dict) and "error" in body, s)

    # ---- static endpoints
    s, _, ex, _ = req(base, "/api/examples")
    check("examples", s == 200 and len(ex.get("examples", [])) == 14, len(ex.get("examples", [])))
    s, _, met, _ = req(base, "/api/metrics")
    provs = sorted({x.get("provenance") for x in met.get("sections", [])}) if s == 200 else []
    check("metrics_provenance", s == 200 and {"historical_paper", "historical_recomputed", "measured"} <= set(provs), provs)
    s, _, meth, _ = req(base, "/api/methodology")
    check("methodology", s == 200 and meth.get("decision_policy", {}).get("model_combination", {}).get("name") == "mean_probability",
          meth.get("decision_policy", {}).get("model_combination", {}).get("name") if s == 200 else s)

    # ---- analyze probes (genuine predictions from both students)
    results, warm = {}, []
    for k, text in PROBES.items():
        s, _, r, dt = req(base, "/api/analyze", {"text": text, **NEUTRAL})
        both = s == 200 and all(r["models"][m]["status"] == "available" and r["models"][m]["label"] for m in ("gptoss_student", "mistral_student"))
        check(f"analyze_{k}", both and r.get("mock") is False, s)
        if s == 200:
            warm.append(r["latency_ms"]["total"])
            results[k] = {"final_risk": r["final_risk"], "decision_source": r["decision_source"],
                          "models": {m: {"label": r["models"][m]["label"], "scores": r["models"][m]["scores"]} for m in r["models"]},
                          "entities": sorted([e["type"], e["start"], e["end"], e["status"]] for e in r["entities"]),
                          "rules": [x["id"] for x in r["triggered_rules"]], "warnings": sorted(w["code"] for w in r["warnings"]),
                          "review_required": r["review_required"]}
    if "contact" in results:
        check("pii_detected_contact", {"EMAIL_ADDRESS", "PHONE_NUMBER"} <= {e[0] for e in results["contact"]["entities"]})
    if "financial" in results:
        check("protective_floor_financial", results["financial"]["final_risk"] == "HIGH" and "R-FIN" in results["financial"]["rules"])

    # ---- redaction + reassessment, comparison
    s, _, red, _ = req(base, "/api/redact", {"text": PROBES["financial"], "entity_ids": None, "style": "placeholder", "reassess": True, **NEUTRAL})
    ok = s == 200 and "4000 0566" not in red["redacted_text"] and red.get("reassessment") and red["reassessment"]["final_risk"] in ("LOW", "MEDIUM")
    check("redact_and_reassess", ok, {"redacted_text": red.get("redacted_text"), "reassessed": (red.get("reassessment") or {}).get("final_risk")} if s == 200 else s)
    if s == 200:
        s, _, cmp_, _ = req(base, "/api/compare", {"original_text": PROBES["financial"], "edited_text": red["redacted_text"], **NEUTRAL})
        check("compare", s == 200 and cmp_["delta"]["change"] == "decreased" and cmp_["delta"]["same_model_versions"], cmp_.get("delta") if s == 200 else s)

    # ---- limits
    s, _, body, dt10k = req(base, "/api/analyze", {"text": ("Synthetic filler sentence about gardening and weather. " * 200)[:10000], **NEUTRAL})
    check("max_length_10000_ok", s == 200, {"status": s, "seconds": round(dt10k, 2)})
    s, _, body, _ = req(base, "/api/analyze", {"text": "x" * 10001, **NEUTRAL})
    check("over_limit_413", s == 413 and body["error"]["code"] == "text_too_long", s)

    out = {"base": base, "checked_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "passed": not fails, "failed": fails,
           "first_health_seconds": first_health_s, "warm_analyze_server_ms_median": round(statistics.median(warm), 1) if warm else None,
           "max_length_request_seconds": round(dt10k, 2), "health": health, "checks": checks, "probes": results}
    if a.compare:
        other = json.loads(Path(a.compare).read_text())
        diff = {}
        for k, r in results.items():
            o = other["probes"].get(k)
            same_labels = o and o["final_risk"] == r["final_risk"] and all(o["models"][m]["label"] == r["models"][m]["label"] for m in r["models"])
            max_score_diff = max(abs(o["models"][m]["scores"][L] - r["models"][m]["scores"][L]) for m in r["models"] for L in r["models"][m]["scores"]) if o else None
            diff[k] = {"same_labels": bool(same_labels), "same_entities": bool(o and o["entities"] == r["entities"]),
                       "same_rules": bool(o and o["rules"] == r["rules"]), "max_score_diff": max_score_diff}
        out["parity_vs"] = {"other": other["base"], "probes": diff,
                            "identical": all(d["same_labels"] and d["same_entities"] and d["same_rules"] for d in diff.values())}
    if a.out:
        Path(a.out).write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({k: out[k] for k in ("base", "passed", "failed", "first_health_seconds", "warm_analyze_server_ms_median", "max_length_request_seconds")}
                     | ({"parity": out["parity_vs"]} if "parity_vs" in out else {}), indent=1))
    sys.exit(0 if not fails else 1)


if __name__ == "__main__":
    main()
