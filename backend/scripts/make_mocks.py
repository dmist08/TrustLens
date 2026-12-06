"""Generate shared/mock_responses.json (DEVELOPMENT ONLY).

Mock payloads are hand-constructed to exercise every field of the contract.
Model labels/scores in mocks are illustrative placeholders, flagged with mock=true.
Every payload is validated against the Pydantic schemas so mocks cannot drift
from the contract.

Usage: python backend/scripts/make_mocks.py
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app import schemas as S  # noqa: E402
from app.offsets import OffsetMap  # noqa: E402

DISCLAIMER = ("TrustLens is an assessment aid, not legal advice. Model outputs are statistical estimates "
              "and may be wrong. Redaction reduces exposure but does not guarantee anonymity.")

TEXT = ("New starter details: Rahul Verma, employee ID EMP-204917, personal mobile +1 555-013-4421, "
        "home address 42 Lakeview Road, Springfield. Personal email rahul.verma.home@example.com.")

SPANS = [  # (substring, type, category, label, source, score, sensitivity, validation)
    ("Rahul Verma", "PERSON", "identity", "Person name", "presidio", 0.85, "moderate", None),
    ("EMP-204917", "EMPLOYEE_ID", "employment", "Employee ID", "pattern", 0.9, "moderate", "context_keyword"),
    ("+1 555-013-4421", "PHONE_NUMBER", "contact", "Phone number", "presidio", 0.75, "moderate", None),
    ("42 Lakeview Road, Springfield", "STREET_ADDRESS", "location", "Street address", "pattern", 0.7, "moderate", None),
    ("rahul.verma.home@example.com", "EMAIL_ADDRESS", "contact", "Email address", "presidio", 1.0, "moderate", None),
]

PH = {"PERSON": "PERSON", "EMPLOYEE_ID": "EMPLOYEE_ID", "PHONE_NUMBER": "PHONE",
      "STREET_ADDRESS": "ADDRESS", "EMAIL_ADDRESS": "EMAIL"}


def eid(t, s, e):
    return "ent_" + hashlib.sha1(f"{t}|{s}|{e}".encode()).hexdigest()[:10]


def build_entities(text):
    om = OffsetMap(text)
    ents = []
    for sub, t, cat, lab, src, sc, sens, val in SPANS:
        i = text.find(sub)
        if i < 0:
            continue
        s, e = om.to_utf16(i), om.to_utf16(i + len(sub))
        ents.append(dict(id=eid(t, s, e), type=t, category=cat, label=lab, start=s, end=e, source=src,
                         detector_score=sc, status="confirmed", sensitivity=sens, redactable=True,
                         placeholder=f"[{PH[t]}_1]", validation=val))
    return ents


def redact(text, ents):
    out, applied, shift = text, [], 0
    for en in sorted(ents, key=lambda x: x["start"]):
        s, e = en["start"] + shift, en["end"] + shift
        out = out[:s] + en["placeholder"] + out[e:]
        applied.append(dict(entity_id=en["id"], type=en["type"], placeholder=en["placeholder"],
                            original_start=en["start"], original_end=en["end"],
                            redacted_start=s, redacted_end=s + len(en["placeholder"])))
        shift += len(en["placeholder"]) - (e - s)
    return out, applied


def analyze_payload(text, ents, final="MEDIUM", g="MEDIUM", m="HIGH"):
    red, _ = redact(text, ents)
    ctx = dict(audience="organization", text_type="email", purpose="review", data_origin="synthetic", context_note=None)
    ids = [e["id"] for e in ents]
    agree = "agree" if g == m else "disagree"
    return dict(
        status="ok", request_id="mock-0001", final_risk=final,
        models={
            "gptoss_student": dict(model_id="gptoss_student", display_name="DistilBERT (GPT-OSS-120B labels)",
                                   teacher="GPT-OSS-120B", status="available", label=g,
                                   scores=dict(LOW=0.12, MEDIUM=0.61, HIGH=0.27), scores_calibrated=False,
                                   chunks_evaluated=1, chunk_aggregation="max_severity", version="mock", error=None),
            "mistral_student": dict(model_id="mistral_student", display_name="DistilBERT (Mistral-7B labels)",
                                    teacher="Mistral-7B", status="available", label=m,
                                    scores=dict(LOW=0.08, MEDIUM=0.40, HIGH=0.52), scores_calibrated=False,
                                    chunks_evaluated=1, chunk_aggregation="max_severity", version="mock", error=None),
        },
        model_agreement=dict(status=agree, labels={"gptoss_student": g, "mistral_student": m}, combined_label=final,
                             description="MOCK: the two student models disagree (MEDIUM vs HIGH); see decision policy."),
        entities=ents,
        factors=[
            dict(id="identifiability", name="Identifiability", level="high",
                 evidence=["Full name together with direct contact identifiers"], rule_ids=["R-ID-LINK"]),
            dict(id="quantity", name="Quantity of PII", level="moderate", evidence=["5 identifiers, 1 apparent individual"], rule_ids=[]),
            dict(id="sensitivity", name="Data field sensitivity", level="moderate", evidence=["Contact and employment identifiers; no high-sensitivity fields"], rule_ids=[]),
            dict(id="context_of_use", name="Context of use", level="moderate", evidence=["Text type: email; purpose: review"], rule_ids=[]),
            dict(id="obligation", name="Obligation to protect confidentiality", level="unknown", evidence=["No information establishes a specific legal obligation"], rule_ids=[]),
            dict(id="access_location", name="Access and location", level="moderate", evidence=["Audience: organization-wide"], rule_ids=[]),
        ],
        decision_source="disagreement_policy",
        triggered_rules=[dict(id="R-ID-LINK", name="Multiple linkable identifiers", effect="floor_medium",
                              description="A name appears together with 2+ direct contact/ID values.", entity_ids=ids)],
        explanation=dict(
            summary="MOCK: Assessed MEDIUM. A person is identifiable from a name combined with an employee ID, phone number, home address and email.",
            model_note="DistilBERT student outputs are statistical predictions learned from teacher-LLM labels; they do not provide rule-based reasons.",
            rule_note="Protective rule R-ID-LINK sets a minimum of MEDIUM because several linkable identifiers occur together.",
            points=[dict(kind="model", text="GPT-OSS student: MEDIUM; Mistral student: HIGH (uncalibrated scores)."),
                    dict(kind="disagreement", text="Models disagree; no high-sensitivity field supports HIGH, so the policy keeps MEDIUM and flags review."),
                    dict(kind="entity", text="5 identifiers detected: person name, employee ID, phone, address, email."),
                    dict(kind="context", text="Audience is organization-wide."),
                    dict(kind="limitation", text="This is a mock response for frontend development.")]),
        recommendations=[
            dict(id="rec-remove-contact", priority="high", text="Remove or replace personal contact details (phone, personal email, home address) before sharing organization-wide.", entity_ids=ids[2:]),
            dict(id="rec-minimize", priority="medium", text="Share only the fields the recipients need (data minimization).", entity_ids=[]),
        ],
        redacted_text=red, review_required=True,
        review_reasons=["Student models disagree"],
        warnings=[dict(code="mock_response", message="This is a development mock, not a real assessment.")],
        model_versions={"gptoss_student": "mock", "mistral_student": "mock", "pii_detector": "mock", "rules": "mock"},
        latency_ms=dict(total=120.0, models=80.0, pii=35.0, rules=5.0),
        input_stats=dict(characters=len(text), utf16_length=OffsetMap(text).utf16_length, model_tokens=48, chunks=1,
                         tagged_markup_detected=False, likely_english=True),
        context=ctx, offset_encoding="utf-16", mock=True, disclaimer=DISCLAIMER)


def main():
    ents = build_entities(TEXT)
    analyze = S.AnalyzeResponse.model_validate(analyze_payload(TEXT, ents)).model_dump(mode="json")
    sel = [ents[2], ents[4]]
    red, applied = redact(TEXT, sel)
    redact_resp = S.RedactResponse.model_validate(dict(
        request_id="mock-0002", redacted_text=red, applied=applied, skipped_entity_ids=[], reassessment=None,
        warnings=[dict(code="mock_response", message="Development mock.")], disclaimer=DISCLAIMER)).model_dump(mode="json")
    full_red, _ = redact(TEXT, ents)
    edited = analyze_payload(full_red, [], final="LOW", g="LOW", m="LOW")
    edited.update(decision_source="models_agree", triggered_rules=[], review_required=False, review_reasons=[], recommendations=[])
    edited["model_agreement"]["description"] = "MOCK: both student models predict LOW."
    edited["explanation"]["summary"] = "MOCK: Assessed LOW. No identifiers remain after redaction (placeholders only)."
    edited["explanation"]["rule_note"] = None
    edited_v = S.AnalyzeResponse.model_validate(edited).model_dump(mode="json")
    compare = S.CompareResponse.model_validate(dict(
        request_id="mock-0003", original=analyze, edited=edited_v,
        delta=dict(original_risk="MEDIUM", edited_risk="LOW", change="decreased", original_entity_count=len(ents),
                   edited_entity_count=0, remaining_high_sensitivity=0, same_model_versions=True),
        disclaimer=DISCLAIMER)).model_dump(mode="json")
    health = S.HealthResponse.model_validate(dict(
        status="ready",
        models={"gptoss_student": dict(status="loaded", version="mock", teacher="GPT-OSS-120B", device="cpu"),
                "mistral_student": dict(status="loaded", version="mock", teacher="Mistral-7B", device="cpu")},
        pii_detector={"status": "ready", "engine": "mock"}, mock_mode=True, api_version=S.API_VERSION,
        limits={"max_text_chars": S.MAX_TEXT_CHARS, "max_context_note_chars": S.MAX_CONTEXT_NOTE_CHARS,
                "max_entity_ids": S.MAX_ENTITY_IDS, "rate_limit_per_minute": 30})).model_dump(mode="json")
    health_partial = json.loads(json.dumps(health))
    health_partial["status"] = "partial"
    health_partial["models"]["mistral_student"] = dict(status="not_loaded", version=None, teacher="Mistral-7B",
                                                       device=None, detail="Model directory not found")
    errors = {
        "validation_error": S.ErrorResponse.model_validate({"error": dict(code="validation_error", message="Request validation failed",
                                                                          details=[dict(field="audience", message="Input should be 'private', 'internal_team', 'organization', 'public' or 'unknown'")],
                                                                          request_id="mock-err-1")}).model_dump(mode="json"),
        "text_too_long": S.ErrorResponse.model_validate({"error": dict(code="text_too_long", message="Text exceeds 10000 characters", details=[], request_id="mock-err-2")}).model_dump(mode="json"),
        "unknown_entity_ids": S.ErrorResponse.model_validate({"error": dict(code="unknown_entity_ids", message="Some entity IDs do not match detections for this text",
                                                                            details=[dict(field="entity_ids", message="ent_deadbeef00")], request_id="mock-err-3")}).model_dump(mode="json"),
        "rate_limited": S.ErrorResponse.model_validate({"error": dict(code="rate_limited", message="Too many requests; try again shortly", details=[], request_id="mock-err-4")}).model_dump(mode="json"),
    }
    out = {
        "_note": "DEVELOPMENT MOCKS ONLY. Labels/scores here are illustrative placeholders (mock=true), not model outputs. Generated by backend/scripts/make_mocks.py and validated against backend/app/schemas.py.",
        "health_ready": health, "health_partial": health_partial,
        "analyze_request": dict(text=TEXT, audience="organization", text_type="email", purpose="review", data_origin="synthetic", context_note=None),
        "analyze_response": analyze,
        "redact_request": dict(text=TEXT, entity_ids=[e["id"] for e in sel], style="placeholder", reassess=False,
                               audience="organization", text_type="email", purpose="review", data_origin="synthetic"),
        "redact_response": redact_resp,
        "compare_request": dict(original_text=TEXT, edited_text=full_red, audience="organization", text_type="email",
                                purpose="review", data_origin="synthetic"),
        "compare_response": compare,
        "errors": errors,
    }
    p = ROOT / "shared" / "mock_responses.json"
    p.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print("wrote", p)


if __name__ == "__main__":
    main()
