import json
from pathlib import Path

import pytest

from app.offsets import OffsetMap
from app.pii import Detector, luhn_ok, verhoeff_ok

ROOT = Path(__file__).resolve().parents[2]


def spans(det, text):
    om = OffsetMap(text)
    return [(e["type"], e["status"], text[om.to_codepoint(e["start"]):om.to_codepoint(e["end"])]) for e in det.analyze(text).entities]


def has(det, text, typ, value=None, status=None):
    for t, s, v in spans(det, text):
        if t == typ and (value is None or v == value) and (status is None or s == status):
            return True
    return False


def test_validators():
    assert luhn_ok("4111111111111111") and not luhn_ok("4111111111111112")
    assert verhoeff_ok("234567890124") and not verhoeff_ok("234567890123")


@pytest.mark.parametrize("text,typ,value", [
    ("Write to jane.doe@example.com today", "EMAIL_ADDRESS", "jane.doe@example.com"),
    ("Call me on mobile: +1 555-013-4421", "PHONE_NUMBER", "+1 555-013-4421"),
    ("Employee ID: EMP-204917 joined", "EMPLOYEE_ID", "EMP-204917"),
    ("Student ID: STU-2023-08817 enrolled", "STUDENT_ID", "STU-2023-08817"),
    ("Customer ID CU-88321 complained", "CUSTOMER_ID", "CU-88321"),
    ("MRN: 00482913 admitted", "MEDICAL_RECORD_NUMBER", "00482913"),
    ("DOB 1987-06-22 on file", "DATE_OF_BIRTH", "1987-06-22"),
    ("password: Summer2024!Blue", "PASSWORD", "Summer2024!Blue"),
    ("key sk_live_EXAMPLEKEY000000", "API_KEY", "sk_live_EXAMPLEKEY000000"),
    ("Card 4111 1111 1111 1111 exp", "CREDIT_CARD", "4111 1111 1111 1111"),
    ("PAN: ABCPS1234K", "IN_PAN", "ABCPS1234K"),
    ("Aadhaar 2345 6789 0124", "IN_AADHAAR", "2345 6789 0124"),
    ("passport number K1234567", "PASSPORT", "K1234567"),
    ("SSN 123-45-6789", "US_SSN", "123-45-6789"),
    ("Server at 192.168.10.24 down", "IP_ADDRESS", "192.168.10.24"),
    ("MAC 00:44:C5:12:34:56 seen", "MAC_ADDRESS", "00:44:C5:12:34:56"),
    ("Patient diagnosed with diabetes", "HEALTH_INFO", None),
    ("lives at 42 Lakeview Road, Springfield", "STREET_ADDRESS", None),
])
def test_category_coverage(detector, text, typ, value):
    assert has(detector, text, typ, value), spans(detector, text)


def test_person_names(detector):
    assert has(detector, "Yesterday Rahul Verma visited the office.", "PERSON", "Rahul Verma")


def test_invalid_aadhaar_is_uncertain_not_confirmed(detector):
    s = spans(detector, "Aadhaar 2345 6789 0123")
    assert ("IN_AADHAAR", "uncertain", "2345 6789 0123") in s


def test_luhn_invalid_card_not_confirmed(detector):
    assert not has(detector, "Card 4111 1111 1111 1112", "CREDIT_CARD", status="confirmed")


def test_masked_values(detector):
    s = spans(detector, "card ending ****4821, SSN XXX-XX-1234, email [REDACTED], name [NAME]")
    statuses = {v: st for t, st, v in s}
    assert statuses.get("****4821") == "masked"
    assert statuses.get("XXX-XX-1234") == "masked"
    assert statuses.get("[REDACTED]") == "masked"
    assert statuses.get("[NAME]") == "masked"
    assert not any(t == "US_SSN" for t, _, _ in s)


def test_references_without_values(detector):
    s = spans(detector, "Please bring your passport and never share your password or PIN.")
    assert {st for _, st, _ in s} == {"reference"}
    assert all(t == "FIELD_REFERENCE" for t, _, _ in s)


def test_reference_suppressed_when_value_present(detector):
    s = spans(detector, "passport number K1234567")
    assert not any(st == "reference" for _, st, _ in s)


def test_tagged_markup(detector):
    t = "Name [Elijah]first_name [Hoffman]last_name SSN [001-94-7966]ssn"
    d = detector.analyze(t)
    assert d.tagged
    assert {e["source"] for e in d.entities} == {"tag_markup"}
    assert has(detector, t, "US_SSN", "[001-94-7966]ssn")


def test_own_placeholders_are_masked(detector):
    s = spans(detector, "Contact [EMAIL_1] or [PHONE_2]")
    assert all(st == "masked" for _, st, _ in s) and len(s) == 2


def test_role_based_email_low_sensitivity(detector):
    d = detector.analyze("Contact press@northfield.example.org")
    e = d.entities[0]
    assert e["validation"] == "role_based_address" and e["sensitivity"] == "low"


def test_no_invented_values_and_valid_offsets(detector):
    ex = json.loads((ROOT / "shared" / "demo_examples.json").read_text(encoding="utf-8"))["examples"]
    for x in ex:
        t = "🎉 " + x["text"]  # shift by a surrogate pair
        om = OffsetMap(t)
        ents = detector.analyze(t).entities
        ids = [e["id"] for e in ents]
        assert len(ids) == len(set(ids))
        for e in ents:
            assert 0 <= e["start"] < e["end"] <= om.utf16_length
            om.to_codepoint(e["start"]), om.to_codepoint(e["end"])  # boundaries are valid
        # non-overlapping
        sp = sorted((e["start"], e["end"]) for e in ents)
        assert all(a[1] <= b[0] for a, b in zip(sp, sp[1:]))


def test_ids_stable(detector):
    t = "Email jane.doe@example.com, phone: +1 555-013-4421"
    assert [e["id"] for e in detector.analyze(t).entities] == [e["id"] for e in detector.analyze(t).entities]


def test_no_pii_text(detector):
    assert detector.analyze("The weather is lovely and the team shipped the release.").entities == []


def test_detector_failure_degrades_gracefully(detector, monkeypatch):
    class Boom:
        def analyze(self, **kw):
            raise RuntimeError("boom")
    d = Detector(use_presidio=False)
    d.analyzer = Boom()
    res = d.analyze("Email jane.doe@example.com password: hunter22x")
    assert any(w["code"] == "detector_degraded" for w in res.warnings)
    assert any(e["type"] == "PASSWORD" for e in res.entities)  # pattern recognizers still ran
