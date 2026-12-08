"""NIST SP 800-122-informed contextual assessment and final decision policy.

These are TrustLens's own documented, testable rules. They are *informed by* the six
impact-level factors of NIST SP 800-122 §3.2 (identifiability, quantity of PII, data-field
sensitivity, context of use, obligation to protect confidentiality, access and location).
They are NOT an official NIST scoring algorithm, and they do not establish legal obligations.

Decision procedure
  1. Model combination (model-only label):
       both available & agree   -> that label                        (models_agree)
       both available & disagree-> DISAGREEMENT_POLICY (selected on validation data, see
                                   evaluation/results/decision_policy.json)  (disagreement_policy)
       one available            -> that model's label                (single_model)
       none available           -> LOW baseline, rules decide        (rules_only)
  2. Protective floors: evidence-backed rules can only RAISE the level (never lower it).
     A floor counts only `confirmed` entities (uncertain/masked/reference never trigger floors).
  3. Review flags: disagreement two levels apart, uncertain high-sensitivity candidates,
     context indicating vulnerable people, rules-only mode, chunked/non-English input, etc.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

RULES_VERSION = "rules-1.0.0"
LABELS = ["LOW", "MEDIUM", "HIGH"]
RANK = {l: i for i, l in enumerate(LABELS)}

_DEFAULT_POLICY = {"name": "mean_probability", "description": "Average the two students' softmax vectors and take the argmax.",
                   "selected_on": "default (not yet validated)", "weights": {"gptoss_student": 0.5, "mistral_student": 0.5}}


def load_policy() -> dict:
    p = os.environ.get("TRUSTLENS_POLICY_FILE")
    cands = [Path(p)] if p else []
    cands += [Path(__file__).resolve().parents[2] / "evaluation" / "results" / "decision_policy.json",
              Path(__file__).resolve().parent / "decision_policy.json"]
    for c in cands:
        if c.exists():
            try:
                return json.loads(c.read_text(encoding="utf-8"))
            except Exception:
                pass
    return dict(_DEFAULT_POLICY)


POLICY = load_policy()

GOV_ID = {"US_SSN", "US_ITIN", "US_PASSPORT", "PASSPORT", "NATIONAL_ID", "TAX_ID", "IN_AADHAAR", "IN_PAN", "IN_PASSPORT",
          "IN_VOTER", "US_DRIVER_LICENSE"}
FINANCIAL = {"CREDIT_CARD", "CVV", "BANK_ACCOUNT", "IBAN_CODE", "ROUTING_NUMBER", "SALARY"}
CREDENTIAL = {"PASSWORD", "PIN", "API_KEY", "SESSION_COOKIE"}
HEALTH_ID = {"MEDICAL_RECORD_NUMBER", "HEALTH_PLAN_ID", "UK_NHS"}
DIRECT_LINK = {"PHONE_NUMBER", "STREET_ADDRESS", "DATE_OF_BIRTH", "EMPLOYEE_ID", "STUDENT_ID", "CUSTOMER_ID",
               "UNIQUE_ID", "IP_ADDRESS", "MAC_ADDRESS", "DEVICE_ID", "LICENSE_PLATE", "VEHICLE_ID", "COORDINATE", "USERNAME",
               "LICENSE_NUMBER", "IN_VEHICLE_REGISTRATION"} | GOV_ID | HEALTH_ID
SENSITIVE_DEMOGRAPHIC = {"RACE_ETHNICITY", "RELIGION", "POLITICAL_VIEW", "SEXUAL_ORIENTATION"}

VULNERABLE_RE = re.compile(r"\b(?:undercover|informant|witness|victim|survivor|minor|minors|child|children|juvenile|asylum|refugee|"
                           r"domestic\s+violence|abuse|protected\s+person|whistle-?blower|patient|inmate|prisoner)\b", re.I)
EDU_RECORD_RE = re.compile(r"\b(?:grades?|gpa|transcript|probation|disciplinary|expelled|suspension|marks|exam\s+results?)\b", re.I)


class Assessment(dict):
    pass


def _ents(entities: List[dict], status=("confirmed",)) -> List[dict]:
    return [e for e in entities if e["status"] in status]


def combine_models(models: Dict[str, dict], policy: Optional[dict] = None) -> Tuple[Optional[str], str, dict]:
    """Returns (combined_label | None, decision_source, agreement dict)."""
    policy = policy or POLICY
    avail = {k: v for k, v in models.items() if v["status"] == "available"}
    labels = {k: v.get("label") for k, v in models.items()}
    if len(avail) == 2:
        g, m = avail["gptoss_student"], avail["mistral_student"]
        if g["label"] == m["label"]:
            return g["label"], "models_agree", {"status": "agree", "labels": labels, "combined_label": g["label"],
                                                "description": f"Both student models predict {g['label']}."}
        name = policy.get("name", "mean_probability")
        w = policy.get("weights", {"gptoss_student": 0.5, "mistral_student": 0.5})
        if name in ("mean_probability", "weighted_probability"):
            avg = [w["gptoss_student"] * g["scores"][L] + w["mistral_student"] * m["scores"][L] for L in LABELS]
            comb = LABELS[max(range(3), key=lambda i: avg[i])]
            how = ("averaging" if name == "mean_probability" else "a validation-weighted average of") + " the two students' uncalibrated scores"
        elif name == "prefer_gptoss":
            comb, how = g["label"], "preferring the GPT-OSS student"
        elif name == "prefer_mistral":
            comb, how = m["label"], "preferring the Mistral student"
        elif name == "max_severity":
            comb, how = max(g["label"], m["label"], key=RANK.get), "taking the more severe prediction"
        else:
            comb, how = min(g["label"], m["label"], key=RANK.get), "taking the less severe prediction"
        return comb, "disagreement_policy", {
            "status": "disagree", "labels": labels, "combined_label": comb,
            "description": (f"The students disagree (GPT-OSS student: {g['label']}, Mistral student: {m['label']}). "
                            f"Model-only result {comb}, obtained by {how} (policy '{name}'; {policy.get('selected_on', 'selection basis not recorded')}).")}
    if len(avail) == 1:
        k, v = next(iter(avail.items()))
        other = "mistral_student" if k == "gptoss_student" else "gptoss_student"
        return v["label"], "single_model", {"status": "single_model", "labels": labels, "combined_label": v["label"],
                                            "description": f"Only the {v['display_name']} is available; the {other.replace('_', ' ')} produced no prediction."}
    return None, "rules_only", {"status": "no_models", "labels": labels, "combined_label": None,
                                "description": "No student model is available. The result is based on detected entities and context rules only."}


def assess(entities: List[dict], context: dict, models: Dict[str, dict], input_info: dict) -> Assessment:
    conf = _ents(entities)
    unc = _ents(entities, ("uncertain",))
    types = {e["type"] for e in conf}
    ids = lambda pred: [e["id"] for e in conf if pred(e)]  # noqa: E731
    persons = [e for e in conf if e["type"] == "PERSON"]
    has_person = bool(persons)
    direct = [e for e in conf if e["type"] in DIRECT_LINK or (e["type"] == "EMAIL_ADDRESS" and e.get("validation") != "role_based_address")]
    health_terms = [e for e in conf if e["type"] == "HEALTH_INFO"]
    note = context.get("context_note") or ""
    audience, purpose, ttype, origin = context["audience"], context["purpose"], context["text_type"], context["data_origin"]

    combined, source, agreement = combine_models(models)
    level = combined or "LOW"
    rules: List[dict] = []
    review: List[str] = []
    # IDs of the floor rules that actually increased the running level, in firing order (internal: used for
    # causal explanations only; every applicable rule stays in `rules`).
    raising_ids: List[str] = []

    def fire(rid, name, effect, desc, eids, floor=None):
        nonlocal level
        rules.append({"id": rid, "name": name, "effect": effect, "description": desc, "entity_ids": eids})
        if floor and RANK[floor] > RANK[level]:
            level = floor
            raising_ids.append(rid)
            return True
        return False

    raised = False
    if types & GOV_ID:
        raised |= fire("R-GOVID", "Government-issued identifier", "floor_high",
                       "A confirmed government-issued identifier (e.g. SSN, passport, Aadhaar, PAN) is present; disclosure enables identity theft.",
                       ids(lambda e: e["type"] in GOV_ID), "HIGH")
    if types & FINANCIAL:
        raised |= fire("R-FIN", "Financial account data", "floor_high",
                       "Confirmed financial account data (card, bank account, routing number, CVV or salary) is present.",
                       ids(lambda e: e["type"] in FINANCIAL), "HIGH")
    if types & CREDENTIAL:
        raised |= fire("R-CRED", "Authentication credential", "floor_high",
                       "An apparent password, PIN, API key or session token is present; it could grant account access.",
                       ids(lambda e: e["type"] in CREDENTIAL), "HIGH")
    if "BIOMETRIC_ID" in types:
        raised |= fire("R-BIO", "Biometric identifier", "floor_high", "A biometric identifier is present.",
                       ids(lambda e: e["type"] == "BIOMETRIC_ID"), "HIGH")
    health_identifiable = bool(types & HEALTH_ID) or (health_terms and (has_person or "DATE_OF_BIRTH" in types or bool(direct)))
    if health_identifiable:
        raised |= fire("R-HEALTH", "Identifiable health information", "floor_high",
                       "Health information appears together with information that identifies a person (name, record number, date of birth or other direct identifier).",
                       ids(lambda e: e["type"] in HEALTH_ID or e["type"] == "HEALTH_INFO" or e["type"] == "PERSON" or e["type"] == "DATE_OF_BIRTH"), "HIGH")
    elif health_terms:
        rules.append({"id": "R-HEALTH-NOID", "name": "Health terms without identity", "effect": "note",
                      "description": "Health-related terms were found but no identifying information; the health floor was not applied.",
                      "entity_ids": [e["id"] for e in health_terms]})
    if has_person and direct:
        raised |= fire("R-ID-LINK", "Name linked to direct identifiers", "floor_medium",
                       "A person's name appears together with direct contact or ID information, making the individual identifiable and reachable.",
                       [e["id"] for e in persons + direct], "MEDIUM")
    elif len({e["type"] for e in direct}) >= 2:  # email counts via `direct` (personal mailboxes only)
        raised |= fire("R-MULTI-ID", "Multiple linkable identifiers", "floor_medium",
                       "Two or more different linkable identifiers occur together, which can identify a person even without a name.",
                       [e["id"] for e in direct], "MEDIUM")
    if types & SENSITIVE_DEMOGRAPHIC and (has_person or direct):
        raised |= fire("R-SPECIAL-CAT", "Sensitive personal characteristics", "floor_medium",
                       "Sensitive characteristics (e.g. ethnicity, religion, political view, sexuality) are linked to an identifiable person.",
                       ids(lambda e: e["type"] in SENSITIVE_DEMOGRAPHIC), "MEDIUM")
    edu = "STUDENT_ID" in types or (has_person and EDU_RECORD_RE.search(input_info.get("text_for_rules", "")))
    if edu and (has_person or "STUDENT_ID" in types):
        fire("R-EDU", "Education record", "review",
             "The text appears to contain an identifiable student's education record; such records are commonly subject to confidentiality duties.",
             ids(lambda e: e["type"] in ("STUDENT_ID", "PERSON")))
        review.append("Possible education record of an identifiable student")
    vulnerable = VULNERABLE_RE.search(note) if note else None
    if vulnerable and (has_person or direct):
        raised |= fire("R-CTX-VULNERABLE", "Context indicates heightened harm", "floor_high",
                       f"The supplied context note mentions '{vulnerable.group(0)}'. NIST SP 800-122 notes identical fields can have higher impact when disclosure could cause physical or other serious harm. Context notes can only raise, never lower, the assessment.",
                       [e["id"] for e in persons + direct], "HIGH")
        review.append("Context note indicates people who may face serious harm if identified")
    n_people = len({re.sub(r"\s+", " ", input_info["slice"](e)).lower() for e in persons}) if persons else 0
    if n_people >= 3 and direct:
        fire("R-QUANTITY", "Several individuals", "review",
             f"Identifiable information about {n_people} distinct named people appears; the impact of a breach grows with the number of individuals.",
             [e["id"] for e in persons])
        review.append(f"Information about {n_people} distinct people")
    if (audience == "public" or purpose == "publication") and (has_person and direct or types & (GOV_ID | FINANCIAL | CREDENTIAL | HEALTH_ID)):
        fire("R-CTX-PUBLIC", "Wide disclosure", "review",
             "The text is intended for public release/publication while containing identifiable personal data.",
             [e["id"] for e in direct] + [e["id"] for e in persons])
        review.append("Identifiable data intended for public release")
    if purpose == "ai_processing" and conf and RANK[level] >= 1:
        rules.append({"id": "R-AI-PROC", "name": "AI processing", "effect": "note",
                      "description": "Personal data sent for AI processing or model training may be retained or memorized; minimize before use.",
                      "entity_ids": []})
    if origin == "synthetic":
        rules.append({"id": "R-SYNTHETIC", "name": "Declared synthetic", "effect": "note",
                      "description": "The user declared the data synthetic. The assessment is computed as if it were real; the declaration does not lower the risk level.",
                      "entity_ids": []})
    masked = [e for e in entities if e["status"] == "masked"]
    if masked:
        rules.append({"id": "R-MASKED", "name": "Already-masked values", "effect": "note",
                      "description": "Some values are already masked or replaced by placeholders and are not counted as disclosed PII. Partially masked values may still reveal some characters.",
                      "entity_ids": [e["id"] for e in masked]})

    # ---- review flags
    if agreement["status"] == "disagree":
        g, m = agreement["labels"]["gptoss_student"], agreement["labels"]["mistral_student"]
        # Every disagreement is flagged: on the validation split and the human set, accuracy is markedly
        # lower when the students disagree (evaluation/results/policy_review.json).
        if abs(RANK[g] - RANK[m]) == 2:
            review.append("Student models disagree by two levels (LOW vs HIGH)")
        elif not raised and RANK[max(g, m, key=RANK.get)] > RANK[level]:
            review.append("Student models disagree and the more severe prediction was not adopted")
        else:
            review.append(f"Student models disagree (GPT-OSS student: {g}, Mistral student: {m})")
    if source == "rules_only":
        review.append("No student model available - rules-only assessment")
    unc_high = [e for e in unc if e["sensitivity"] == "high"]
    if unc_high:
        review.append("Uncertain candidate(s) of a high-sensitivity type need manual confirmation")
    if not input_info.get("likely_english", True):
        review.append("Input does not appear to be English; models and NER were trained on English")
    if input_info.get("chunks", 1) > 1:
        review.append("Long input assessed in overlapping windows")

    final_source = source
    if raised:
        final_source = "protective_rule"

    factors = build_factors(entities, context, input_info, health_identifiable, n_people, vulnerable)
    return Assessment(final_risk=level, model_combined=combined, decision_source=final_source, model_agreement=agreement,
                      triggered_rules=rules, review_reasons=list(dict.fromkeys(review)), factors=factors, raised_by_rule=raised,
                      raising_rule_ids=raising_ids)


def build_factors(entities, context, input_info, health_identifiable, n_people, vulnerable) -> List[dict]:
    conf = _ents(entities)
    types = {e["type"] for e in conf}
    persons = [e for e in conf if e["type"] == "PERSON"]
    direct = [e for e in conf if e["type"] in DIRECT_LINK or (e["type"] == "EMAIL_ADDRESS" and e.get("validation") != "role_based_address")]
    f = []
    # 1 identifiability
    if (persons and direct) or types & (GOV_ID | HEALTH_ID):
        lvl, ev = "high", ["Direct identifiers present: " + ", ".join(sorted({e["label"] for e in direct + persons}))]
    elif persons or direct:
        lvl, ev = "moderate", ["Some linkable information: " + ", ".join(sorted({e["label"] for e in direct + persons}))]
    else:
        lvl, ev = "low", ["No direct identifiers detected"]
    f.append({"id": "identifiability", "name": "Identifiability", "level": lvl, "evidence": ev, "rule_ids": ["R-ID-LINK", "R-MULTI-ID", "R-GOVID"]})
    # 2 quantity
    n_vals = len(conf)
    lvl = "high" if (n_people >= 3 or n_vals >= 8) else ("moderate" if n_vals >= 3 else "low")
    f.append({"id": "quantity", "name": "Quantity of PII", "level": lvl,
              "evidence": [f"{n_vals} confirmed PII value(s); {n_people} distinct named individual(s)"], "rule_ids": ["R-QUANTITY"]})
    # 3 sensitivity
    high = sorted({e["label"] for e in conf if e["sensitivity"] == "high"})
    mod = sorted({e["label"] for e in conf if e["sensitivity"] == "moderate"})
    if high:
        lvl, ev = "high", ["High-sensitivity fields: " + ", ".join(high)]
    elif mod:
        lvl, ev = "moderate", ["Moderate-sensitivity fields: " + ", ".join(mod)]
    else:
        lvl, ev = "low", ["No sensitive fields detected"]
    if any(e["type"] == "HEALTH_INFO" for e in conf) and not health_identifiable:
        ev.append("Health terms present but not linked to an identifiable person")
    f.append({"id": "sensitivity", "name": "Data field sensitivity", "level": lvl, "evidence": ev,
              "rule_ids": ["R-GOVID", "R-FIN", "R-CRED", "R-HEALTH", "R-BIO"]})
    # 4 context of use
    ev = [f"Text type: {context['text_type']}; purpose: {context['purpose']}"]
    if vulnerable:
        lvl = "high"
        ev.append(f"Context note mentions '{vulnerable.group(0)}'")
    elif context["purpose"] in ("publication",) or context["text_type"] in ("medical", "financial"):
        lvl = "high" if conf else "moderate"
    elif context["purpose"] == "ai_processing":
        lvl = "moderate"
        ev.append("AI processing: data may be retained or memorized by downstream models")
    elif context["purpose"] == "unknown" and context["text_type"] == "general":
        lvl = "unknown"
    else:
        lvl = "low" if not conf else "moderate"
    if context.get("context_note"):
        ev.append("A context note was supplied (used only for keyword cues; it cannot lower the assessment)")
    f.append({"id": "context_of_use", "name": "Context of use", "level": lvl, "evidence": ev, "rule_ids": ["R-CTX-VULNERABLE", "R-AI-PROC"]})
    # 5 obligation
    duties = []
    if health_identifiable:
        duties.append("identifiable health information (often covered by health-privacy rules such as HIPAA)")
    if types & FINANCIAL:
        duties.append("financial account data (often covered by payment-card/financial privacy rules)")
    if "STUDENT_ID" in types:
        duties.append("education records (often covered by education-privacy rules such as FERPA)")
    if types & GOV_ID:
        duties.append("government identifiers (often subject to data-protection duties)")
    if duties:
        lvl = "high" if context["data_origin"] == "real" else "moderate"
        ev = ["Potential confidentiality obligations may apply to: " + "; ".join(duties),
              "Whether an obligation actually applies depends on jurisdiction and the data holder; this tool does not determine it."]
    else:
        lvl, ev = "unknown", ["No information establishes a specific legal or contractual obligation"]
    f.append({"id": "obligation", "name": "Obligation to protect confidentiality", "level": lvl, "evidence": ev, "rule_ids": ["R-EDU", "R-HEALTH"]})
    # 6 access & location
    amap = {"private": ("low", "Shared privately"), "internal_team": ("low", "Shared within a team"),
            "organization": ("moderate", "Shared organization-wide"), "public": ("high", "Publicly accessible"),
            "unknown": ("unknown", "Audience not specified")}
    lvl, desc = amap[context["audience"]]
    ev = [desc]
    if context["purpose"] == "ai_processing":
        ev.append("Sent to an AI system: data may leave the original environment")
        if lvl in ("low", "unknown"):
            lvl = "moderate"
    f.append({"id": "access_location", "name": "Access and location", "level": lvl, "evidence": ev, "rule_ids": ["R-CTX-PUBLIC"]})
    return f
