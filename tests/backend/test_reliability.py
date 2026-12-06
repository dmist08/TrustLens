"""Reliability safeguards: uncertainty warnings, offline operation, model warm-up."""
import socket

from conftest import FakeRegistry
from app import rules
from app.models import ModelRegistry
from app.pipeline import Pipeline

CTX = {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "unknown", "context_note": None}


def run(detector, text, g="LOW", m="LOW"):
    rules.POLICY.update({"name": "mean_probability", "weights": {"gptoss_student": 0.5, "mistral_student": 0.5}, "selected_on": "test"})
    return Pipeline(FakeRegistry({"gptoss_student": g, "mistral_student": m}), detector).analyze(text, CTX)


def codes(r):
    return [w["code"] for w in r["warnings"]]


def test_low_result_never_implies_safety(detector):
    r = run(detector, "The meeting moved to Thursday.")
    assert r["final_risk"] == "LOW"
    assert "low_not_guaranteed_safe" in codes(r)
    assert "model_disagreement" not in codes(r)


def test_every_disagreement_is_flagged_for_review(detector):
    r = run(detector, "The quarterly report is attached.", "LOW", "MEDIUM")
    assert r["model_agreement"]["status"] == "disagree"
    assert r["review_required"]
    assert any(x.startswith("Student models disagree") for x in r["review_reasons"])
    assert "model_disagreement" in codes(r)


def test_model_only_result_is_marked_weak_evidence(detector):
    r = run(detector, "I have been feeling anxious about the move lately.", "HIGH", "HIGH")
    assert r["final_risk"] == "HIGH" and not [e for e in r["entities"] if e["status"] == "confirmed"]
    assert "weak_evidence" in codes(r)


def test_evidence_backed_result_is_not_weak(detector):
    r = run(detector, "Customer SSN 123-45-6789, card 4111 1111 1111 1111.", "LOW", "LOW")
    assert r["final_risk"] == "HIGH" and r["decision_source"] == "protective_rule"
    assert "weak_evidence" not in codes(r)


def test_email_detection_makes_no_network_calls(detector, monkeypatch):
    attempts = []

    def blocked(*a, **k):
        attempts.append(a[0] if a else None)
        raise OSError("network disabled in test")
    monkeypatch.setattr(socket, "create_connection", blocked)
    ents = detector.analyze("Write to jane.doe@example.co.uk or support@example.org.").entities
    assert [e for e in ents if e["type"] == "EMAIL_ADDRESS"]
    assert attempts == []


def test_tldextract_pinned_to_bundled_snapshot():
    import tldextract.tldextract as tld
    assert tld.TLD_EXTRACTOR.suffix_list_urls == () and tld.TLD_EXTRACTOR.fallback_to_snapshot


def test_warmup_runs_once_after_load():
    calls = []

    class R(ModelRegistry):
        def predict(self, text):
            calls.append(text)
            return {}
    r = R(model_root="__none__")
    r.models = {"x": object()}  # pretend one model loaded
    # exercise only the warm-up tail of load(): no model files exist, so loading fails cleanly
    r.load()
    assert len(calls) == 1 and "warm-up" in calls[0]
