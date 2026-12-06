import pytest

from app.offsets import OffsetMap, utf16_len
from app.redaction import redact


def js_slice(text, s, e):
    """Emulate JavaScript String.prototype.slice on UTF-16 code units."""
    u = text.encode("utf-16-le")
    return u[2 * s:2 * e].decode("utf-16-le")


def test_utf16_offsets_with_emoji_and_cjk():
    t = "😀 你好 Ana 👩‍💻 mail ana@example.com"
    om = OffsetMap(t)
    assert om.utf16_length == utf16_len(t) == len(t.encode("utf-16-le")) // 2
    i = t.index("ana@example.com")
    s, e = om.to_utf16(i), om.to_utf16(i + len("ana@example.com"))
    assert js_slice(t, s, e) == "ana@example.com"
    assert om.to_codepoint(s) == i


def test_offset_inside_surrogate_pair_rejected():
    om = OffsetMap("😀x")
    with pytest.raises(ValueError):
        om.to_codepoint(1)
    with pytest.raises(ValueError):
        om.to_utf16(5)


def _ent(t, sub, typ="EMAIL_ADDRESS", ph="[EMAIL_1]", sens="moderate", occurrence=0, eid=None):
    om = OffsetMap(t)
    i = -1
    for _ in range(occurrence + 1):
        i = t.index(sub, i + 1)
    return {"id": eid or f"{typ}{i}", "type": typ, "start": om.to_utf16(i), "end": om.to_utf16(i + len(sub)),
            "placeholder": ph, "sensitivity": sens}


def test_redaction_repeated_values_and_unicode():
    t = "🙂 a@x.com wrote; reply to a@x.com — café"
    e1, e2 = _ent(t, "a@x.com"), _ent(t, "a@x.com", occurrence=1)
    out, applied = redact(t, [e1, e2])
    assert out == "🙂 [EMAIL_1] wrote; reply to [EMAIL_1] — café"
    for a in applied:
        assert js_slice(out, a["redacted_start"], a["redacted_end"]) == "[EMAIL_1]"


def test_redaction_overlapping_spans_merge_to_highest_sensitivity():
    t = "Card 4111 1111 1111 1111 end"
    card = _ent(t, "4111 1111 1111 1111", "CREDIT_CARD", "[CARD_1]", "high")
    part = _ent(t, "1111 1111", "UNIQUE_ID", "[ID_1]", "moderate")
    out, applied = redact(t, [part, card])
    assert out == "Card [CARD_1] end"
    assert {a["entity_id"] for a in applied} == {card["id"], part["id"]}


def test_redaction_styles():
    t = "mail a@x.com"
    e = _ent(t, "a@x.com")
    assert redact(t, [e], "category")[0] == "mail [EMAIL]"
    assert redact(t, [e], "mask")[0] == "mail ██████"
    assert redact(t, [], "placeholder")[0] == t
