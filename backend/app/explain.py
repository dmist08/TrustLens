"""Deterministic, evidence-grounded explanations and recommendations.

Every sentence is generated from: actual detections, supplied context fields, triggered
rules and model outputs. No external LLM is called and no percentages of "trust" are
invented. DistilBERT outputs are described as statistical predictions, separately from
rule-based adjustments.
"""
from __future__ import annotations

from collections import Counter
from typing import Dict, List

MODEL_NOTE = ("The two DistilBERT students are statistical classifiers trained on labels produced by teacher LLMs "
              "(GPT-OSS-120B and Mistral-7B). They output a label and uncalibrated scores but no reasons; TrustLens "
              "does not claim to know why a student predicted a label.")

AUDIENCE_TXT = {"private": "shared privately", "internal_team": "shared within a team", "organization": "shared organization-wide",
                "public": "made public", "unknown": "shared with an unspecified audience"}
PURPOSE_TXT = {"review": "for review", "ai_processing": "for AI processing", "publication": "for publication", "other": "for another purpose",
               "unknown": "for an unspecified purpose"}

REC_BY_TYPE = [
    ({"PASSWORD", "API_KEY", "SESSION_COOKIE", "PIN"}, "high",
     "Remove the credential(s) and rotate/revoke them now: anything already shared should be treated as compromised.", "rec-credentials"),
    ({"US_SSN", "US_ITIN", "PASSPORT", "US_PASSPORT", "NATIONAL_ID", "TAX_ID", "IN_AADHAAR", "IN_PAN", "IN_PASSPORT", "IN_VOTER", "US_DRIVER_LICENSE"}, "high",
     "Remove government-issued identifiers; if a reference is needed, use only a masked form (e.g. last 4 characters) where policy allows.", "rec-govid"),
    ({"CREDIT_CARD", "CVV", "BANK_ACCOUNT", "IBAN_CODE", "ROUTING_NUMBER"}, "high",
     "Remove payment card and bank account details; never share card security codes.", "rec-financial"),
    ({"MEDICAL_RECORD_NUMBER", "HEALTH_PLAN_ID", "UK_NHS", "HEALTH_INFO", "BIOMETRIC_ID"}, "high",
     "Separate health information from identity: remove names, record numbers and dates of birth, or share only with authorized recipients.", "rec-health"),
    ({"EMAIL_ADDRESS", "PHONE_NUMBER", "STREET_ADDRESS"}, "medium",
     "Remove or replace personal contact details (email, phone, home address) unless recipients need them.", "rec-contact"),
    ({"EMPLOYEE_ID", "STUDENT_ID", "CUSTOMER_ID", "UNIQUE_ID", "DATE_OF_BIRTH"}, "medium",
     "Replace internal identifiers and dates of birth with pseudonymous references where possible.", "rec-ids"),
    ({"IP_ADDRESS", "MAC_ADDRESS", "DEVICE_ID", "USERNAME"}, "low",
     "Consider removing digital identifiers (IP/MAC/device IDs, handles) that can link activity to a person.", "rec-digital"),
    ({"RACE_ETHNICITY", "RELIGION", "POLITICAL_VIEW", "SEXUAL_ORIENTATION"}, "medium",
     "Remove sensitive personal characteristics unless strictly necessary.", "rec-special"),
]


def _join(items: List[str]) -> str:
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def build(final_risk: str, a: dict, models: Dict[str, dict], entities: List[dict], context: dict, warnings: List[dict]) -> dict:
    conf = [e for e in entities if e["status"] == "confirmed"]
    unc = [e for e in entities if e["status"] == "uncertain"]
    masked = [e for e in entities if e["status"] == "masked"]
    refs = [e for e in entities if e["status"] == "reference"]
    counts = Counter(e["label"] for e in conf)
    points = []

    # model outputs
    parts = []
    for mid, r in models.items():
        name = "GPT-OSS student" if mid == "gptoss_student" else "Mistral student"
        if r["status"] == "available":
            sc = r["scores"][r["label"]]
            parts.append(f"{name}: {r['label']} (uncalibrated score {sc:.2f})")
        else:
            parts.append(f"{name}: no prediction ({r['status']})")
    points.append({"kind": "model", "text": "; ".join(parts) + "."})
    agr = a["model_agreement"]
    if agr["status"] in ("disagree", "single_model", "no_models"):
        points.append({"kind": "disagreement", "text": agr["description"]})

    # entities
    if conf:
        points.append({"kind": "entity", "text": f"{len(conf)} confirmed item(s) detected: " + _join([f"{lbl} ×{n}" if n > 1 else lbl for lbl, n in counts.items()]) + "."})
    else:
        points.append({"kind": "entity", "text": "No confirmed personal identifiers were detected."})
    if unc:
        points.append({"kind": "entity", "text": f"{len(unc)} uncertain candidate(s) need human judgement: " + _join(sorted({e['label'] for e in unc})) + "."})
    if masked:
        points.append({"kind": "entity", "text": f"{len(masked)} value(s) already masked or replaced by placeholders; not counted as disclosed."})
    if refs:
        points.append({"kind": "entity", "text": "Sensitive fields are mentioned without values (" + _join(sorted({e['label'].split(': ', 1)[-1] for e in refs})) + "); no values were inferred."})

    # context
    points.append({"kind": "context", "text": f"Context: text type '{context['text_type']}', {AUDIENCE_TXT[context['audience']]} {PURPOSE_TXT[context['purpose']]}, data origin '{context['data_origin']}'."})

    # rules
    # Causal attribution: only the floor rules that actually raised the running level (in firing order).
    # Floors that applied but did not change the level are named separately, never as causes.
    raising_ids = a.get("raising_rule_ids", [])
    raising = [r for r in a["triggered_rules"] if r["id"] in raising_ids]
    other_floors = [r for r in a["triggered_rules"]
                    if r["effect"] in ("floor_high", "floor_medium") and r["id"] not in raising_ids]
    for r in a["triggered_rules"]:
        points.append({"kind": "rule", "text": f"{r['id']} – {r['name']}: {r['description']}"})

    for w in warnings:
        if w["code"] in ("tagged_markup", "non_english", "chunked_input", "detector_degraded", "instruction_like_content", "model_unavailable"):
            points.append({"kind": "limitation", "text": w["message"]})

    combined = a["model_combined"]
    rule_note = None
    if a["raised_by_rule"]:
        names = _join([f"{r['id']} ({r['name']})" for r in raising])
        rule_note = (f"The model-only result was {combined or 'not available'}; protective rule(s) {names} raised the final assessment to {final_risk}. "
                     "This adjustment comes from TrustLens's documented rules applied to detected evidence, not from the DistilBERT models.")
        if other_floors:
            also = _join([f"{r['id']} ({r['name']}, {'HIGH' if r['effect'] == 'floor_high' else 'MEDIUM'} floor)" for r in other_floors])
            rule_note += f" Also applicable but not raising the level further: {also}."
    # summary
    if a["decision_source"] == "protective_rule":
        why = f"protective rules based on detected evidence raised it from the model-only result ({combined or 'none'})"
    elif a["decision_source"] == "models_agree":
        why = "both student models agree and no protective rule required a higher level"
    elif a["decision_source"] == "disagreement_policy":
        why = "the student models disagree; the documented disagreement policy was applied"
    elif a["decision_source"] == "single_model":
        why = "only one student model was available"
    else:
        why = "no student model was available, so only rules were applied"
    top = ", ".join(f"{lbl}" for lbl, _ in counts.most_common(4))
    summary = f"Assessed {final_risk}: {why}." + (f" Key detections: {top}." if top else "")
    if a["review_reasons"]:
        summary += " Human review recommended."
    return {"summary": summary, "model_note": MODEL_NOTE, "rule_note": rule_note, "points": points}


def recommendations(final_risk: str, a: dict, entities: List[dict], context: dict) -> List[dict]:
    conf = [e for e in entities if e["status"] in ("confirmed", "uncertain")]
    recs = []
    for types, prio, text, rid in REC_BY_TYPE:
        hit = [e["id"] for e in conf if e["type"] in types]
        if hit:
            recs.append({"id": rid, "priority": prio, "text": text, "entity_ids": hit})
    if any(e["status"] == "masked" and e["redactable"] for e in entities):
        recs.append({"id": "rec-partial-mask", "priority": "low", "text": "Partially masked values still reveal some characters; mask them fully if they are not needed.",
                     "entity_ids": [e["id"] for e in entities if e["status"] == "masked" and e["redactable"]]})
    persons = [e["id"] for e in conf if e["type"] == "PERSON"]
    if persons and final_risk != "LOW":
        recs.append({"id": "rec-pseudonymize", "priority": "medium", "text": "Replace names with role descriptions or pseudonyms if identity is not essential.", "entity_ids": persons})
    if context["purpose"] == "ai_processing" and final_risk != "LOW":
        recs.append({"id": "rec-ai", "priority": "medium", "text": "Minimize or redact personal data before sending it to an AI system or using it for training; check the provider's retention terms.", "entity_ids": []})
    if context["audience"] in ("public", "organization") and final_risk != "LOW":
        recs.append({"id": "rec-audience", "priority": "medium", "text": "Narrow the audience to people who need this information, or share a redacted version.", "entity_ids": []})
    if a["review_reasons"]:
        recs.append({"id": "rec-review", "priority": "medium", "text": "Have a person review this assessment before sharing: " + "; ".join(a["review_reasons"]) + ".", "entity_ids": []})
    if not recs:
        recs.append({"id": "rec-none", "priority": "low", "text": "No specific action identified. Re-check if the text or the intended audience changes.", "entity_ids": []})
    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(recs, key=lambda r: order[r["priority"]])
