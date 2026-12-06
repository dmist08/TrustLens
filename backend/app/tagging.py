"""Nemotron-PII style tag markup: `[value]entity_type`.

The 55 canonical tag names were derived from all 4,500 Nemotron training samples
(training/prepare_data.py). Variants such as `countryian` are a canonical tag
immediately followed by ordinary letters ("[Brazil]country" + "ian"), so the regex
matches canonical names longest-first and leaves trailing letters as text.
"""
from __future__ import annotations

import re
from typing import List, NamedTuple

TAG_VOCAB = [
    "account_number", "age", "api_key", "bank_routing_number", "biometric_identifier", "blood_type",
    "certificate_license_number", "city", "company_name", "coordinate", "country", "county",
    "credit_debit_card", "customer_id", "cvv", "date", "date_of_birth", "date_time", "device_identifier",
    "education_level", "email", "employee_id", "employment_status", "fax_number", "first_name", "gender",
    "health_plan_beneficiary_number", "http_cookie", "ipv4", "ipv6", "language", "last_name",
    "license_plate", "mac_address", "medical_record_number", "national_id", "occupation", "password",
    "phone_number", "pin", "political_view", "postcode", "race_ethnicity", "religious_belief", "sexuality",
    "ssn", "state", "street_address", "swift_bic", "tax_id", "time", "unique_id", "url", "user_name",
    "vehicle_identifier",
]

_alt = "|".join(sorted((re.escape(t) for t in TAG_VOCAB), key=len, reverse=True))
TAG_RE = re.compile(r"\[([^\[\]\n]{1,300}?)\](" + _alt + r")")


class TagSpan(NamedTuple):
    tag: str
    value: str
    markup_start: int   # code-point offset of '['
    markup_end: int     # code-point offset after the tag name
    value_start: int    # code-point offset of value inside the original text
    value_end: int


def find_tags(text: str) -> List[TagSpan]:
    out = []
    for m in TAG_RE.finditer(text):
        out.append(TagSpan(m.group(2), m.group(1), m.start(), m.end(), m.start(1), m.end(1)))
    return out


def untag(text: str) -> str:
    """Remove markup, keep the PII value: '[Elijah]first_name' -> 'Elijah'."""
    return TAG_RE.sub(lambda m: m.group(1), text)
