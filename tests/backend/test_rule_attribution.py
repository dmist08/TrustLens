"""F-01 regression: causal explanations credit only the protective rules that actually raised the level.

Controlled fixtures: synthetic entity dicts and fixed model verdicts drive `rules.assess` and
`explain.build` directly (no detector, no model weights). The last test runs the full pipeline on the
synthetic "Identifiable medical record" demo text with the real detector and stubbed models.
"""
from app import explain, rules
from app.pipeline import Pipeline

from conftest import FakeRegistry

CTX = {"audience": "unknown", "text_type": "general", "purpose": "unknown", "data_origin": "unknown", "context_note": None}


def ent(i, etype, label=None, sensitivity="high"):
    return {"id": f"ent_{i}", "type": etype, "label": label or etype.replace("_", " ").title(), "status": "confirmed",
            "sensitivity": sensitivity, "category": "test", "start": 0, "end": 1, "redactable": True, "validation": None}


def models(label=None):
    if label is None:
        return {k: {"status": "unavailable", "label": None, "scores": None, "display_name": k}
                for k in ("gptoss_student", "mistral_student")}
    scores = {L: (0.8 if L == label else 0.1) for L in ("LOW", "MEDIUM", "HIGH")}
    return {k: {"status": "available", "label": label, "scores": scores, "display_name": k}
            for k in ("gptoss_student", "mistral_student")}


def assess(entities, start, ctx=None):
    info = {"likely_english": True, "chunks": 1, "text_for_rules": "", "slice": lambda e: e["id"]}
    m = models(start)
    a = rules.assess(entities, ctx or CTX, m, info)
    expl = explain.build(a["final_risk"], a, m, entities, ctx or CTX, [])
    return a, expl


def ids(a):
    return [r["id"] for r in a["triggered_rules"]]


def cause_clause(note):
    """The causal part of the rule note (before any 'also applicable' clause)."""
    return note.split(" Also applicable")[0]


def test_medium_start_high_and_medium_floor_credits_only_the_high_floor():
    a, e = assess([ent(1, "PERSON"), ent(2, "DATE_OF_BIRTH"), ent(3, "HEALTH_INFO")], "MEDIUM")
    assert a["final_risk"] == "HIGH" and a["decision_source"] == "protective_rule"
    assert {"R-HEALTH", "R-ID-LINK"} <= set(ids(a))              # full applicable list preserved
    assert a["raising_rule_ids"] == ["R-HEALTH"]
    cause = cause_clause(e["rule_note"])
    assert "R-HEALTH (" in cause and "R-ID-LINK" not in cause
    assert "R-ID-LINK (Name linked to direct identifiers, MEDIUM floor)" in e["rule_note"]
    # Technical Details data still describes every applicable rule
    assert any(p["kind"] == "rule" and p["text"].startswith("R-ID-LINK") for p in e["points"])


def test_low_start_single_medium_floor():
    a, e = assess([ent(1, "PERSON"), ent(2, "PHONE_NUMBER")], "LOW")
    assert a["final_risk"] == "MEDIUM" and a["raising_rule_ids"] == ["R-ID-LINK"]
    assert "R-ID-LINK (" in e["rule_note"] and "Also applicable" not in e["rule_note"]
    assert "model-only result was LOW" in e["rule_note"] and "raised the final assessment to MEDIUM" in e["rule_note"]


def test_low_start_high_floor_then_medium_floor():
    a, e = assess([ent(1, "PERSON"), ent(2, "DATE_OF_BIRTH"), ent(3, "HEALTH_INFO")], "LOW")
    assert a["final_risk"] == "HIGH" and a["raising_rule_ids"] == ["R-HEALTH"]
    assert "R-ID-LINK" not in cause_clause(e["rule_note"])


def test_low_start_two_medium_floors_credits_the_first_that_fired():
    a, e = assess([ent(1, "PERSON"), ent(2, "PHONE_NUMBER"), ent(3, "RELIGION")], "LOW")
    assert a["final_risk"] == "MEDIUM"
    assert {"R-ID-LINK", "R-SPECIAL-CAT"} <= set(ids(a))
    assert a["raising_rule_ids"] == ["R-ID-LINK"]
    assert "R-SPECIAL-CAT" not in cause_clause(e["rule_note"])
    assert "R-SPECIAL-CAT (Sensitive personal characteristics, MEDIUM floor)" in e["rule_note"]


def test_multiple_high_floors_from_medium():
    a, e = assess([ent(1, "US_SSN"), ent(2, "CREDIT_CARD"), ent(3, "PASSWORD")], "MEDIUM")
    assert a["final_risk"] == "HIGH"
    assert {"R-GOVID", "R-FIN", "R-CRED"} <= set(ids(a))
    assert a["raising_rule_ids"] == ["R-GOVID"]                    # existing firing order: GOVID first
    cause = cause_clause(e["rule_note"])
    assert "R-GOVID (" in cause and "R-FIN" not in cause and "R-CRED" not in cause
    assert "R-FIN (Financial account data, HIGH floor)" in e["rule_note"]


def test_high_start_floors_apply_but_raise_nothing():
    a, e = assess([ent(1, "PERSON"), ent(2, "DATE_OF_BIRTH"), ent(3, "HEALTH_INFO")], "HIGH")
    assert a["final_risk"] == "HIGH" and a["decision_source"] == "models_agree"
    assert a["raised_by_rule"] is False and a["raising_rule_ids"] == []
    assert {"R-HEALTH", "R-ID-LINK"} <= set(ids(a))
    assert e["rule_note"] is None
    assert "raised" not in e["summary"]


def test_rules_only_assessment():
    a, e = assess([ent(1, "US_SSN"), ent(2, "PERSON"), ent(3, "PHONE_NUMBER")], None)
    assert a["model_combined"] is None and a["final_risk"] == "HIGH" and a["decision_source"] == "protective_rule"
    assert a["raising_rule_ids"] == ["R-GOVID"]
    assert e["rule_note"].startswith("The model-only result was not available; protective rule(s) R-GOVID (")
    assert "R-ID-LINK" not in cause_clause(e["rule_note"])
    assert "No student model available - rules-only assessment" in a["review_reasons"]


def test_review_and_note_rules_are_never_causal():
    ctx = dict(CTX, data_origin="synthetic")
    a, e = assess([ent(1, "STUDENT_ID")], "LOW", ctx)
    assert a["final_risk"] == "LOW" and a["raising_rule_ids"] == []
    assert {"R-EDU", "R-SYNTHETIC"} <= set(ids(a))
    assert e["rule_note"] is None
    assert "Possible education record of an identifiable student" in a["review_reasons"]

    a2, e2 = assess([ent(1, "HEALTH_INFO", sensitivity="moderate")], "LOW")
    assert "R-HEALTH-NOID" in ids(a2) and a2["raising_rule_ids"] == [] and e2["rule_note"] is None


def test_review_rule_alongside_raising_floor_is_not_credited():
    ctx = dict(CTX, audience="public")
    a, e = assess([ent(1, "PERSON"), ent(2, "PHONE_NUMBER")], "LOW", ctx)
    assert "R-CTX-PUBLIC" in ids(a) and a["raising_rule_ids"] == ["R-ID-LINK"]
    assert "R-CTX-PUBLIC" not in e["rule_note"]


def test_medical_demo_example_end_to_end(detector):
    text = ("Patient: Daniel Okafor, DOB 1987-06-22, MRN: 00482913. Diagnosis: type 2 diabetes mellitus with "
            "early-stage retinopathy. Current medication: metformin 500 mg twice daily. Follow-up in 3 months.")
    p = Pipeline(FakeRegistry({"gptoss_student": "MEDIUM", "mistral_student": "MEDIUM"}), detector)
    r = p.analyze(text, CTX)
    assert r["final_risk"] == "HIGH" and r["decision_source"] == "protective_rule"
    assert {"R-HEALTH", "R-ID-LINK"} <= {x["id"] for x in r["triggered_rules"]}
    note = r["explanation"]["rule_note"]
    assert "R-HEALTH (Identifiable health information)" in cause_clause(note)
    assert "R-ID-LINK" not in cause_clause(note)
    assert "raising_rule_ids" not in r                             # internal only, API contract unchanged
