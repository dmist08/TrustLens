"""Static methodology description served at /api/methodology."""
from __future__ import annotations

from . import rules


def methodology() -> dict:
    return {
        "pipeline": [
            {"step": 1, "name": "Input validation", "detail": "Up to 10,000 characters; empty/NUL input rejected; text treated as untrusted data. Submitted text is processed in memory and is not intentionally persisted by the application. Hosting-provider retention has not been independently verified."},
            {"step": 2, "name": "GPT-OSS student", "detail": "DistilBERT (distilbert-base-uncased) fine-tuned on GPT-OSS-120B teacher labels (LOW/MEDIUM/HIGH)."},
            {"step": 3, "name": "Mistral student", "detail": "DistilBERT fine-tuned on Mistral-7B teacher labels."},
            {"step": 4, "name": "PII detection", "detail": "Microsoft Presidio + spaCy NER with additional checksum (Luhn, Verhoeff), context-keyword and format recognizers; Nemotron [value]tag markup parsed explicitly. Each item is confirmed, uncertain, masked or a reference."},
            {"step": 5, "name": "Contextual assessment", "detail": "Six factors informed by NIST SP 800-122 §3.2, using the user-declared audience, text type, purpose and data origin."},
            {"step": 6, "name": "Model agreement", "detail": "Agreement is reported. Disagreements are resolved by a policy selected on held-out validation data (mean of the two students' scores; retained after a pre-registered review of Mistral-primary and evidence-escalation alternatives) and every disagreement is flagged for manual review."},
            {"step": 7, "name": "Final assessment", "detail": "Model-only result, then evidence-based protective floors (they can only raise the level)."},
            {"step": 8, "name": "Explanation", "detail": "Deterministic templates citing detections, context, rules and model outputs. No external LLM is called."},
            {"step": 9, "name": "Recommendations", "detail": "Category-specific actions (remove/rotate credentials, minimize identifiers, narrow audience)."},
            {"step": 10, "name": "Redaction & reassessment", "detail": "Selected validated spans are replaced by placeholders; the redacted text can be edited and re-assessed with the same model versions and context."},
        ],
        "labels": {
            "LOW": "No strong risk indicators were found. LOW is not a guarantee of safety: detection can miss information, and audience and purpose matter.",
            "MEDIUM": "Limited harm; partial identifiers or contextual details that could identify someone.",
            "HIGH": "Significant harm; direct identifiers combined with financial, health, government-ID, credential or other sensitive data.",
        },
        "nist_factors": [
            {"id": "identifiability", "name": "Identifiability", "question": "Can the data identify a specific person directly or by linkage?"},
            {"id": "quantity", "name": "Quantity of PII", "question": "How many individuals and how many fields are exposed?"},
            {"id": "sensitivity", "name": "Data field sensitivity", "question": "How sensitive is each field on its own and in combination?"},
            {"id": "context_of_use", "name": "Context of use", "question": "Could disclosure in this context cause harm (e.g. vulnerable people)?"},
            {"id": "obligation", "name": "Obligation to protect confidentiality", "question": "Might legal, regulatory or contractual duties apply? (Not determined by this tool.)"},
            {"id": "access_location", "name": "Access and location", "question": "Who can access the data and where will it go?"},
        ],
        "rules": [
            {"id": "R-GOVID", "effect": "floor_high", "trigger": "Confirmed government-issued identifier"},
            {"id": "R-FIN", "effect": "floor_high", "trigger": "Confirmed card/bank/routing/CVV/salary data"},
            {"id": "R-CRED", "effect": "floor_high", "trigger": "Apparent password, PIN, API key or session token"},
            {"id": "R-BIO", "effect": "floor_high", "trigger": "Biometric identifier"},
            {"id": "R-HEALTH", "effect": "floor_high", "trigger": "Health information linked to an identifiable person, or a medical record / health plan ID"},
            {"id": "R-CTX-VULNERABLE", "effect": "floor_high", "trigger": "Context note indicates people at risk of serious harm (e.g. undercover, victim, minor) and identifiable people are present"},
            {"id": "R-ID-LINK", "effect": "floor_medium", "trigger": "Name together with a direct contact/ID value"},
            {"id": "R-MULTI-ID", "effect": "floor_medium", "trigger": "Two or more different linkable identifiers"},
            {"id": "R-SPECIAL-CAT", "effect": "floor_medium", "trigger": "Sensitive characteristics linked to an identifiable person"},
            {"id": "R-EDU", "effect": "review", "trigger": "Identifiable student's education record"},
            {"id": "R-QUANTITY", "effect": "review", "trigger": "Three or more distinct named individuals with identifiers"},
            {"id": "R-CTX-PUBLIC", "effect": "review", "trigger": "Identifiable data intended for public release"},
            {"id": "R-HEALTH-NOID / R-AI-PROC / R-SYNTHETIC / R-MASKED", "effect": "note", "trigger": "Informational notes; never change the level"},
        ],
        "decision_policy": {
            "model_combination": rules.POLICY,
            "floors": "Protective rules only raise the level and only count confirmed entities.",
            "context_note": "Free-text context notes are untrusted; they can only raise (never lower) the level via keyword cues.",
            "not_official": "These rules are informed by NIST SP 800-122 but are not an official NIST scoring algorithm and do not establish legal obligations.",
            "rules_version": rules.RULES_VERSION,
        },
        "limitations": [
            "Teacher labels are noisy: the two teachers agree on only about 35% of shared training samples, and the paper's best teacher reaches 66.4% accuracy against human ratings.",
            "Human evaluation set: 250 texts with a skewed distribution (149 LOW / 56 MEDIUM / 45 HIGH); results have wide uncertainty.",
            "Nemotron training samples contain [value]tag markup; real user text is usually untagged.",
            "Model scores are uncalibrated softmax outputs, not probabilities of correctness.",
            "English only. Non-English text, slang and code are handled poorly.",
            "PII detection can miss identifiers or flag false positives; custom recognizers cover common formats only.",
            "Inputs longer than 512 tokens are scored in overlapping windows, unlike training (truncated to 512).",
            "Redaction does not guarantee anonymity: remaining context can still identify people.",
        ],
        "privacy": [
            "Submitted text is processed in memory and is not intentionally persisted by the application; logs contain only request metadata (path, status, latency).",
            "No external LLM or third-party API receives user text.",
            "Hosting-provider (Modal) infrastructure retention has not been independently verified; do not submit real sensitive data to the demo.",
            "Demonstration examples are synthetic.",
        ],
    }
