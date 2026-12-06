import json
import logging
from pathlib import Path

import pytest

from app import schemas as S
from conftest import FakeRegistry

ROOT = Path(__file__).resolve().parents[2]
SECRET_TEXT = "Patient Zebulon Quixote, password: Xq9!zzTop, MRN: 99887766"


def test_health_states(make_client):
    assert make_client().get("/api/health").json()["status"] == "ready"
    assert make_client(FakeRegistry(unavailable={"mistral_student"})).get("/api/health").json()["status"] == "partial"
    h = make_client(FakeRegistry(unavailable={"gptoss_student", "mistral_student"})).get("/api/health").json()
    assert h["status"] == "unavailable" and h["mock_mode"] is False


def test_analyze_contract(make_client):
    c = make_client(FakeRegistry({"gptoss_student": "MEDIUM", "mistral_student": "HIGH"}))
    r = c.post("/api/analyze", json={"text": "Rahul Verma, employee ID EMP-204917, mobile +1 555-013-4421", "audience": "organization"})
    assert r.status_code == 200
    body = S.AnalyzeResponse.model_validate(r.json())
    assert body.mock is False and body.offset_encoding == "utf-16"
    for k in ["status", "final_risk", "models", "model_agreement", "entities", "factors", "decision_source", "triggered_rules",
              "explanation", "recommendations", "redacted_text", "review_required", "warnings", "model_versions", "latency_ms"]:
        assert k in r.json()
    assert set(r.json()["models"]) == {"gptoss_student", "mistral_student"}
    assert r.headers["cache-control"] == "no-store" and r.headers["x-content-type-options"] == "nosniff"


def test_all_demo_examples_produce_valid_responses(make_client):
    c = make_client()
    ex = c.get("/api/examples").json()["examples"]
    assert len(ex) >= 12
    for e in ex:
        r = c.post("/api/analyze", json={"text": e["text"], **e["context"]})
        assert r.status_code == 200, e["id"]
        S.AnalyzeResponse.model_validate(r.json())


@pytest.mark.parametrize("payload,status,code", [
    ({"text": ""}, 422, "validation_error"),
    ({"text": "   \n "}, 422, "validation_error"),
    ({"text": "x" * (S.MAX_TEXT_CHARS + 1)}, 413, "text_too_long"),
    ({"text": "ok", "audience": "everyone"}, 422, "validation_error"),
    ({"text": "ok", "unexpected": 1}, 422, "validation_error"),
    ({"text": "ok", "context_note": "n" * 301}, 422, "validation_error"),
    ({"text": "a\x00b"}, 422, "validation_error"),
])
def test_input_validation(make_client, payload, status, code):
    r = make_client().post("/api/analyze", json=payload)
    assert r.status_code == status and r.json()["error"]["code"] == code
    assert "x" * 50 not in r.text  # errors never echo input


def test_max_length_text_accepted(make_client):
    r = make_client().post("/api/analyze", json={"text": ("word " * 2000)[:S.MAX_TEXT_CHARS]})
    assert r.status_code == 200


def test_malformed_json(make_client):
    r = make_client().post("/api/analyze", content=b"{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


def test_redact_selected_and_reassess(make_client):
    c = make_client(FakeRegistry({"gptoss_student": "HIGH", "mistral_student": "HIGH"}))
    t = "Email jane.doe@example.com or call +1 555-013-4421 😀, again jane.doe@example.com"
    a = c.post("/api/analyze", json={"text": t}).json()
    emails = [e["id"] for e in a["entities"] if e["type"] == "EMAIL_ADDRESS"]
    r = c.post("/api/redact", json={"text": t, "entity_ids": emails, "reassess": True}).json()
    assert r["redacted_text"].count("[EMAIL_1]") == 2 and "jane.doe" not in r["redacted_text"]
    assert "+1 555-013-4421" in r["redacted_text"]
    assert r["reassessment"]["model_versions"] == a["model_versions"]
    masked = [e for e in r["reassessment"]["entities"] if e["status"] == "masked"]
    assert len(masked) == 2


def test_redact_all_by_default(make_client):
    c = make_client()
    t = "Email jane.doe@example.com, password: Summer2024!Blue"
    r = c.post("/api/redact", json={"text": t, "entity_ids": None}).json()
    assert "jane.doe" not in r["redacted_text"] and "Summer2024" not in r["redacted_text"]


def test_redact_unknown_or_stale_ids_rejected(make_client):
    c = make_client()
    t = "Email jane.doe@example.com"
    ids = [e["id"] for e in c.post("/api/analyze", json={"text": t}).json()["entities"]]
    r = c.post("/api/redact", json={"text": "Edited " + t, "entity_ids": ids})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_entity_ids"
    r2 = c.post("/api/redact", json={"text": t, "entity_ids": ["ent_deadbeef00"]})
    assert r2.status_code == 422


def test_redact_reference_is_skipped(make_client):
    c = make_client()
    t = "Please bring your passport."
    ids = [e["id"] for e in c.post("/api/analyze", json={"text": t}).json()["entities"]]
    r = c.post("/api/redact", json={"text": t, "entity_ids": ids}).json()
    assert r["redacted_text"] == t and r["skipped_entity_ids"] == ids


def test_compare(make_client):
    c = make_client(FakeRegistry({"gptoss_student": "LOW", "mistral_student": "LOW"}))
    t = "password: Summer2024!Blue for Rahul Verma"
    red = c.post("/api/redact", json={"text": t}).json()["redacted_text"]
    r = c.post("/api/compare", json={"original_text": t, "edited_text": red, "audience": "public"})
    assert r.status_code == 200
    d = r.json()["delta"]
    assert d["original_risk"] == "HIGH" and d["edited_risk"] == "LOW" and d["change"] == "decreased"
    assert d["same_model_versions"] is True
    assert r.json()["edited"]["context"]["audience"] == "public"


def test_metrics_methodology_examples(make_client):
    c = make_client()
    m = c.get("/api/metrics").json()
    assert "sections" in m
    for s in m["sections"]:
        assert s["provenance"] in ("historical_paper", "historical_recomputed", "measured", "synthetic_functional", "incomplete")
    meth = c.get("/api/methodology").json()
    assert "not an official NIST" in meth["decision_policy"]["not_official"]


def test_unknown_api_route_json_404(make_client):
    r = make_client().get("/api/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


def test_rate_limit(make_client):
    from app import main
    c = make_client()
    main.app.state.limiter = main.RateLimiter(3)
    codes = [c.post("/api/analyze", json={"text": "hello there"}).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]


def test_timeout(make_client, monkeypatch):
    import time
    from app import main
    c = make_client()
    monkeypatch.setattr(main, "TIMEOUT_S", 0.2)
    monkeypatch.setattr(main.app.state.pipeline, "analyze", lambda *a, **k: time.sleep(1))
    r = c.post("/api/analyze", json={"text": "hello"})
    assert r.status_code == 504 and r.json()["error"]["code"] == "timeout"


def test_no_raw_text_in_logs(make_client, caplog):
    c = make_client()
    with caplog.at_level(logging.DEBUG):
        c.post("/api/analyze", json={"text": SECRET_TEXT})
        c.post("/api/redact", json={"text": SECRET_TEXT})
    logs = "\n".join(r.getMessage() for r in caplog.records)
    for secret in ("Zebulon", "Xq9!zzTop", "99887766"):
        assert secret not in logs


def test_failed_model_loading_reports_not_loaded(tmp_path):
    from app.models import ModelRegistry
    reg = ModelRegistry(model_root=str(tmp_path))
    reg.load()
    h = reg.health()
    assert all(v["status"] == "not_loaded" for v in h.values())
    preds = reg.predict("hello")
    assert all(p["status"] == "unavailable" and p["label"] is None for p in preds.values())


def test_corrupt_model_directory_reports_error(tmp_path):
    from app.models import ModelRegistry
    d = tmp_path / "gptoss_student"
    d.mkdir()
    (d / "config.json").write_text("{not valid json")
    reg = ModelRegistry(model_root=str(tmp_path))
    reg.load()
    assert reg.health()["gptoss_student"]["status"] == "error"


def test_spa_fallback_and_api_not_intercepted(tmp_path, monkeypatch, detector):
    import importlib
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>SPA</html>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setenv("TRUSTLENS_FRONTEND_DIST", str(dist))
    from app import main
    m = importlib.reload(main)
    try:
        from fastapi.testclient import TestClient
        from app.pipeline import Pipeline
        m.app.state.pipeline = Pipeline(FakeRegistry(), detector)
        with TestClient(m.app) as c:
            assert c.get("/some/deep/link").text == "<html>SPA</html>"
            assert c.get("/assets/app.js").text == "console.log(1)"
            assert c.get("/api/unknown").status_code == 404
            assert c.get("/api/health").json()["status"] == "ready"
            assert c.get("/../../etc/passwd").text == "<html>SPA</html>"
    finally:
        monkeypatch.setenv("TRUSTLENS_FRONTEND_DIST", str(ROOT / "__no_dist_for_tests__"))
        importlib.reload(main)
