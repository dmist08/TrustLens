"""TrustLens assessment pipeline (stateless)."""
from __future__ import annotations

import time
import uuid
from typing import Dict, List, Optional

from . import explain, rules
from .offsets import OffsetMap
from .pii import PII_VERSION, Detector, INJECTION_RE, likely_english
from .models import ModelRegistry
from .redaction import redact

DISCLAIMER = ("TrustLens is an assessment aid, not legal advice. Model outputs are statistical estimates that can be wrong, "
              "and detection can miss or mislabel information. Redaction reduces exposure but does not guarantee anonymity.")


def assessment_warnings(final: str, a: dict, entities: List[dict]) -> List[dict]:
    """Uncertainty warnings (additive codes): disagreement, weak evidence, and LOW != safe."""
    out: List[dict] = []
    agr = a["model_agreement"]
    if agr["status"] == "disagree":
        g, m = agr["labels"]["gptoss_student"], agr["labels"]["mistral_student"]
        out.append({"code": "model_disagreement",
                    "message": f"The two student models disagree (GPT-OSS student: {g}, Mistral student: {m}). "
                               "Results are less reliable when the models disagree; review the text manually."})
    confirmed = [e for e in entities if e["status"] == "confirmed"]
    uncertain = [e for e in entities if e["status"] == "uncertain"]
    if final != "LOW" and not confirmed and not a["raised_by_rule"]:
        out.append({"code": "weak_evidence",
                    "message": f"The {final} assessment comes from the student models alone; no confirmed sensitive value was detected to support it."})
    elif uncertain and not confirmed:
        out.append({"code": "weak_evidence",
                    "message": "Only uncertain candidates were detected. Confirm or dismiss them manually before relying on the assessment."})
    if final == "LOW":
        out.append({"code": "low_not_guaranteed_safe",
                    "message": "LOW means no strong privacy-risk indicators were found. It does not guarantee the text is safe to share: "
                               "detection can miss information, and the intended audience and purpose also matter."})
    return out


class Pipeline:
    def __init__(self, registry: ModelRegistry, detector: Detector):
        self.registry = registry
        self.detector = detector

    def versions(self) -> Dict[str, Optional[str]]:
        h = self.registry.health()
        return {"gptoss_student": h["gptoss_student"]["version"], "mistral_student": h["mistral_student"]["version"],
                "pii_detector": f"{PII_VERSION} ({self.detector.engine})", "rules": rules.RULES_VERSION,
                "decision_policy": rules.POLICY.get("name")}

    def detect(self, text: str):
        return self.detector.analyze(text)

    def analyze(self, text: str, context: dict, request_id: Optional[str] = None) -> dict:
        rid = request_id or uuid.uuid4().hex[:16]
        t0 = time.perf_counter()
        om = OffsetMap(text)
        warnings: List[dict] = []

        t = time.perf_counter()
        det = self.detector.analyze(text)
        t_pii = (time.perf_counter() - t) * 1000
        warnings += det.warnings
        entities = det.entities

        t = time.perf_counter()
        models = self.registry.predict(text)
        t_models = (time.perf_counter() - t) * 1000
        chunks = max((m["chunks_evaluated"] for m in models.values()), default=0)
        n_tokens = self.registry.count_tokens(text)

        eng = likely_english(text)
        if det.tagged:
            warnings.append({"code": "tagged_markup", "message": "The input uses [value]entity_type markup like the Nemotron-PII training data. Tagged values are treated as real PII. Real-world text is usually untagged, and the students saw tagged text during training."})
        if not eng:
            warnings.append({"code": "non_english", "message": "The text does not appear to be English. The students and the NER model were trained on English text; results may be unreliable."})
        if chunks > 1:
            warnings.append({"code": "chunked_input", "message": f"The text exceeds the 512-token model window and was assessed in {chunks} overlapping windows; the most severe window determines each model's label."})
        if INJECTION_RE.search(text) or INJECTION_RE.search(context.get("context_note") or ""):
            warnings.append({"code": "instruction_like_content", "message": "The input contains instruction-like phrases. TrustLens treats all submitted text as data; such phrases do not change the assessment."})
        for mid, r in models.items():
            if r["status"] != "available":
                warnings.append({"code": "model_unavailable", "message": f"{r['display_name']} produced no prediction ({r['status']}). No prediction was substituted."})

        t = time.perf_counter()
        info = {"likely_english": eng, "chunks": chunks, "text_for_rules": text,
                "slice": lambda e: text[om.to_codepoint(e["start"]):om.to_codepoint(e["end"])]}
        a = rules.assess(entities, context, models, info)
        final = a["final_risk"]
        warnings += assessment_warnings(final, a, entities)
        expl = explain.build(final, a, models, entities, context, warnings)
        recs = explain.recommendations(final, a, entities, context)
        red_text, _ = redact(text, [e for e in entities if e["redactable"]])
        t_rules = (time.perf_counter() - t) * 1000

        partial = any(r["status"] != "available" for r in models.values())
        return {
            "status": "partial" if partial else "ok",
            "request_id": rid,
            "final_risk": final,
            "models": models,
            "model_agreement": a["model_agreement"],
            "entities": entities,
            "factors": a["factors"],
            "decision_source": a["decision_source"],
            "triggered_rules": a["triggered_rules"],
            "explanation": expl,
            "recommendations": recs,
            "redacted_text": red_text,
            "review_required": bool(a["review_reasons"]),
            "review_reasons": a["review_reasons"],
            "warnings": warnings,
            "model_versions": self.versions(),
            "latency_ms": {"total": round((time.perf_counter() - t0) * 1000, 1), "models": round(t_models, 1),
                           "pii": round(t_pii, 1), "rules": round(t_rules, 1)},
            "input_stats": {"characters": len(text), "utf16_length": om.utf16_length, "model_tokens": n_tokens, "chunks": chunks,
                            "tagged_markup_detected": det.tagged, "likely_english": eng},
            "context": context,
            "offset_encoding": "utf-16",
            "mock": False,
            "disclaimer": DISCLAIMER,
        }
