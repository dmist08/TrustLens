"""F-03 backend side: bulk (`entity_ids: null`) redaction of dense synthetic text with the real detector.

The explicit-ID limit (MAX_ENTITY_IDS = 500) is unchanged; these tests document the contract the
frontend now relies on. Local only: dense requests are never sent to the production deployments.
"""
from app import schemas as S
from app.offsets import OffsetMap

EMOJI = "\U0001F600"


def dense_text(n: int) -> str:
    body = "; ".join(f"u{i}@ex.io" for i in range(n))
    return f"{EMOJI} Directory export: {body}; End {EMOJI}."


def _emails(entities):
    return [e for e in entities if e["type"] == "EMAIL_ADDRESS" and e["redactable"]]


def test_bulk_null_redacts_all_501_with_utf16_offsets(make_client):
    c = make_client()
    text = dense_text(501)
    assert len(text) <= S.MAX_TEXT_CHARS
    ents = c.post("/api/analyze", json={"text": text}).json()["entities"]
    emails = _emails(ents)
    assert len(emails) == 501
    om = OffsetMap(text)
    for e in emails[:3] + emails[-3:]:                               # offsets are UTF-16 (emoji counts 2)
        assert text[om.to_codepoint(e["start"]):om.to_codepoint(e["end"])].endswith("@ex.io")
    assert emails[0]["start"] == len(f"{EMOJI} Directory export: ".encode("utf-16-le")) // 2

    r = c.post("/api/redact", json={"text": text, "entity_ids": None})
    assert r.status_code == 200
    body = r.json()
    assert len(body["applied"]) == len(_emails(ents)) + sum(1 for e in ents if e["redactable"] and e["type"] != "EMAIL_ADDRESS")
    out = body["redacted_text"]
    assert "@ex.io" not in out
    assert out.startswith(f"{EMOJI} Directory export: ") and out.endswith(f"; End {EMOJI}.")
    om_out = OffsetMap(out)
    for a in body["applied"][:3] + body["applied"][-3:]:
        assert out[om_out.to_codepoint(a["redacted_start"]):om_out.to_codepoint(a["redacted_end"])] == a["placeholder"]


def test_explicit_limit_unchanged_and_subsets_preserve_unselected_text(make_client):
    c = make_client()
    text = dense_text(501)
    emails = _emails(c.post("/api/analyze", json={"text": text}).json()["entities"])
    ids = [e["id"] for e in emails]
    assert c.post("/api/redact", json={"text": text, "entity_ids": ids}).status_code == 422          # 501 explicit: still rejected
    keep = emails[250]
    subset = ids[:250] + ids[251:]                                                                   # 500 explicit: accepted
    r = c.post("/api/redact", json={"text": text, "entity_ids": subset})
    assert r.status_code == 200
    out = r.json()["redacted_text"]
    assert "u250@ex.io" in out and out.count("@ex.io") == 1
    assert c.post("/api/redact", json={"text": text, "entity_ids": []}).json()["redacted_text"] == text
