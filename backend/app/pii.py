"""PII detection: Microsoft Presidio (+ spaCy NER) plus tested custom recognizers.

Design
- Every candidate span is produced in Python code-point offsets, de-duplicated/overlap-resolved,
  classified (confirmed / uncertain / masked / reference) and only then converted to UTF-16.
- Values are never invented: every entity is a span of the submitted text.
- Raw text and entity values are never logged.
- If Presidio/spaCy fails to load or raises, the custom pattern recognizers still run and a
  `detector_degraded` warning is returned (see Detector.analyze).
"""
from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from .offsets import OffsetMap
from .tagging import find_tags

log = logging.getLogger("trustlens.pii")
logging.getLogger("presidio-analyzer").setLevel(logging.ERROR)


def _pin_tldextract_offline() -> None:
    """Presidio's EmailRecognizer calls tldextract.extract(), which by default downloads the Public
    Suffix List on first use (an outbound request during inference, plus a cache write). Pin the
    module-level extractor to the snapshot bundled with the installed package: no network, no disk."""
    try:
        import tldextract.tldextract as _tld
    except ImportError:  # Presidio not installed (pattern-only mode)
        return
    _tld.TLD_EXTRACTOR = _tld.TLDExtract(suffix_list_urls=(), cache_dir=None, fallback_to_snapshot=True)


_pin_tldextract_offline()

ROLE_MAILBOXES = {"info", "contact", "press", "media", "support", "help", "hr", "admin", "office", "sales", "billing", "noreply",
                  "no-reply", "enquiries", "inquiries", "careers", "jobs", "team", "hello", "webmaster", "privacy", "security", "communications"}

PII_VERSION = "pii-1.0.0"

# type -> (category, label, sensitivity, placeholder base)
TYPE_INFO: Dict[str, Tuple[str, str, str, str]] = {
    "PERSON": ("identity", "Person name", "moderate", "PERSON"),
    "EMAIL_ADDRESS": ("contact", "Email address", "moderate", "EMAIL"),
    "PHONE_NUMBER": ("contact", "Phone number", "moderate", "PHONE"),
    "STREET_ADDRESS": ("location", "Street address", "moderate", "ADDRESS"),
    "POSTCODE": ("location", "Postal code", "low", "POSTCODE"),
    "LOCATION": ("location", "Location", "low", "LOCATION"),
    "COORDINATE": ("location", "Geo-coordinate", "moderate", "COORDINATE"),
    "DATE_OF_BIRTH": ("identity", "Date of birth", "moderate", "DOB"),
    "DATE": ("other", "Date/time", "low", "DATE"),
    "AGE": ("demographic", "Age", "low", "AGE"),
    "GENDER": ("demographic", "Gender", "low", "GENDER"),
    "RACE_ETHNICITY": ("demographic", "Race/ethnicity", "moderate", "ETHNICITY"),
    "RELIGION": ("demographic", "Religious belief", "moderate", "RELIGION"),
    "POLITICAL_VIEW": ("demographic", "Political view", "moderate", "POLITICAL_VIEW"),
    "SEXUAL_ORIENTATION": ("demographic", "Sexual orientation", "moderate", "SEXUALITY"),
    "NRP": ("demographic", "Nationality/religious/political group", "low", "GROUP"),
    "LANGUAGE": ("demographic", "Language", "low", "LANGUAGE"),
    "US_SSN": ("government_id", "US Social Security number", "high", "SSN"),
    "US_ITIN": ("government_id", "US ITIN", "high", "ITIN"),
    "US_PASSPORT": ("government_id", "Passport number", "high", "PASSPORT"),
    "PASSPORT": ("government_id", "Passport number", "high", "PASSPORT"),
    "US_DRIVER_LICENSE": ("government_id", "Driver licence", "high", "DRIVER_LICENSE"),
    "NATIONAL_ID": ("government_id", "National ID", "high", "NATIONAL_ID"),
    "TAX_ID": ("government_id", "Tax ID", "high", "TAX_ID"),
    "IN_AADHAAR": ("government_id", "Aadhaar number", "high", "AADHAAR"),
    "IN_PAN": ("government_id", "PAN (India)", "high", "PAN"),
    "IN_PASSPORT": ("government_id", "Passport number (India)", "high", "PASSPORT"),
    "IN_VOTER": ("government_id", "Voter ID (India)", "high", "VOTER_ID"),
    "IN_VEHICLE_REGISTRATION": ("other", "Vehicle registration (India)", "moderate", "VEHICLE_REG"),
    "LICENSE_NUMBER": ("government_id", "Licence/certificate number", "moderate", "LICENSE_NO"),
    "UK_NHS": ("health", "NHS number", "high", "NHS"),
    "CREDIT_CARD": ("financial", "Payment card number", "high", "CARD"),
    "CVV": ("financial", "Card security code", "high", "CVV"),
    "BANK_ACCOUNT": ("financial", "Bank account number", "high", "ACCOUNT"),
    "IBAN_CODE": ("financial", "IBAN", "high", "IBAN"),
    "ROUTING_NUMBER": ("financial", "Bank routing number", "high", "ROUTING"),
    "IN_IFSC": ("financial", "IFSC bank code", "low", "IFSC"),
    "SWIFT_BIC": ("financial", "SWIFT/BIC code", "low", "SWIFT"),
    "CRYPTO": ("financial", "Crypto wallet", "moderate", "CRYPTO"),
    "SALARY": ("financial", "Salary/compensation", "high", "SALARY"),
    "MEDICAL_RECORD_NUMBER": ("health", "Medical record number", "high", "MRN"),
    "HEALTH_PLAN_ID": ("health", "Health insurance / plan ID", "high", "HEALTH_PLAN_ID"),
    "HEALTH_INFO": ("health", "Health information", "high", "HEALTH_INFO"),
    "BIOMETRIC_ID": ("health", "Biometric identifier", "high", "BIOMETRIC"),
    "MEDICAL_LICENSE": ("employment", "Medical licence", "moderate", "MED_LICENSE"),
    "PASSWORD": ("credential", "Password", "high", "PASSWORD"),
    "PIN": ("credential", "PIN", "high", "PIN"),
    "API_KEY": ("credential", "API key / secret token", "high", "SECRET"),
    "SESSION_COOKIE": ("credential", "Session cookie", "high", "COOKIE"),
    "IP_ADDRESS": ("digital_id", "IP address", "moderate", "IP"),
    "MAC_ADDRESS": ("digital_id", "MAC address", "moderate", "MAC"),
    "DEVICE_ID": ("digital_id", "Device identifier", "moderate", "DEVICE_ID"),
    "URL": ("digital_id", "URL", "low", "URL"),
    "USERNAME": ("digital_id", "Username / handle", "low", "USERNAME"),
    "EMPLOYEE_ID": ("employment", "Employee ID", "moderate", "EMPLOYEE_ID"),
    "STUDENT_ID": ("education", "Student ID", "moderate", "STUDENT_ID"),
    "CUSTOMER_ID": ("identity", "Customer / account ID", "moderate", "CUSTOMER_ID"),
    "UNIQUE_ID": ("identity", "Unique identifier", "moderate", "ID"),
    "VEHICLE_ID": ("other", "Vehicle identifier", "moderate", "VEHICLE_ID"),
    "LICENSE_PLATE": ("other", "Licence plate", "moderate", "PLATE"),
    "ORGANIZATION": ("other", "Organisation", "low", "ORG"),
    "OCCUPATION": ("employment", "Occupation", "low", "OCCUPATION"),
    "EDUCATION": ("education", "Education level", "low", "EDUCATION"),
    "EMPLOYMENT_STATUS": ("employment", "Employment status", "low", "EMPLOYMENT"),
    "MASKED_VALUE": ("other", "Masked value", "low", "MASKED"),
    "FIELD_REFERENCE": ("other", "Sensitive field mentioned (no value)", "low", "REF"),
}

TAG_TO_TYPE = {
    "first_name": "PERSON", "last_name": "PERSON", "email": "EMAIL_ADDRESS", "phone_number": "PHONE_NUMBER",
    "fax_number": "PHONE_NUMBER", "street_address": "STREET_ADDRESS", "city": "LOCATION", "county": "LOCATION",
    "state": "LOCATION", "country": "LOCATION", "postcode": "POSTCODE", "coordinate": "COORDINATE",
    "date_of_birth": "DATE_OF_BIRTH", "date": "DATE", "time": "DATE", "date_time": "DATE", "age": "AGE",
    "gender": "GENDER", "race_ethnicity": "RACE_ETHNICITY", "religious_belief": "RELIGION",
    "political_view": "POLITICAL_VIEW", "sexuality": "SEXUAL_ORIENTATION", "language": "LANGUAGE",
    "ssn": "US_SSN", "national_id": "NATIONAL_ID", "tax_id": "TAX_ID",
    "certificate_license_number": "LICENSE_NUMBER", "credit_debit_card": "CREDIT_CARD", "cvv": "CVV",
    "pin": "PIN", "account_number": "BANK_ACCOUNT", "bank_routing_number": "ROUTING_NUMBER",
    "swift_bic": "SWIFT_BIC", "medical_record_number": "MEDICAL_RECORD_NUMBER",
    "health_plan_beneficiary_number": "HEALTH_PLAN_ID", "blood_type": "HEALTH_INFO",
    "biometric_identifier": "BIOMETRIC_ID", "password": "PASSWORD", "api_key": "API_KEY",
    "http_cookie": "SESSION_COOKIE", "ipv4": "IP_ADDRESS", "ipv6": "IP_ADDRESS", "mac_address": "MAC_ADDRESS",
    "device_identifier": "DEVICE_ID", "url": "URL", "user_name": "USERNAME", "employee_id": "EMPLOYEE_ID",
    "customer_id": "CUSTOMER_ID", "unique_id": "UNIQUE_ID", "vehicle_identifier": "VEHICLE_ID",
    "license_plate": "LICENSE_PLATE", "company_name": "ORGANIZATION", "occupation": "OCCUPATION",
    "education_level": "EDUCATION", "employment_status": "EMPLOYMENT_STATUS",
}

PRESIDIO_TO_TYPE = {
    "PERSON": "PERSON", "EMAIL_ADDRESS": "EMAIL_ADDRESS", "PHONE_NUMBER": "PHONE_NUMBER", "LOCATION": "LOCATION",
    "US_SSN": "US_SSN", "US_ITIN": "US_ITIN", "US_PASSPORT": "US_PASSPORT", "US_DRIVER_LICENSE": "US_DRIVER_LICENSE",
    "CREDIT_CARD": "CREDIT_CARD", "US_BANK_NUMBER": "BANK_ACCOUNT", "IBAN_CODE": "IBAN_CODE", "ABA_ROUTING_NUMBER": "ROUTING_NUMBER",
    "IP_ADDRESS": "IP_ADDRESS", "URL": "URL", "CRYPTO": "CRYPTO", "UK_NHS": "UK_NHS", "MEDICAL_LICENSE": "MEDICAL_LICENSE",
    "NRP": "NRP", "IN_PAN": "IN_PAN", "IN_PASSPORT": "IN_PASSPORT", "IN_VOTER": "IN_VOTER",
    "IN_VEHICLE_REGISTRATION": "IN_VEHICLE_REGISTRATION",
}

# Presidio types whose low scores are common false positives; kept only as `uncertain`.
WEAK_PRESIDIO = {"US_DRIVER_LICENSE", "US_PASSPORT", "US_BANK_NUMBER", "IN_PASSPORT", "IN_VOTER", "IN_VEHICLE_REGISTRATION",
                 "MEDICAL_LICENSE", "NRP", "LOCATION", "US_ITIN", "ABA_ROUTING_NUMBER"}

SOURCE_PRIORITY = {"tag_markup": 6, "checksum": 5, "context": 4, "pattern": 3, "presidio": 2, "spacy_ner": 1, "masked": 7, "reference": 0}


@dataclass
class Candidate:
    type: str
    start: int  # code points
    end: int
    source: str
    score: float
    status: str = "confirmed"
    validation: Optional[str] = None
    category_hint: Optional[str] = None
    redactable: bool = True


@dataclass
class Detection:
    entities: List[dict]
    warnings: List[dict] = field(default_factory=list)
    engine: str = ""
    tagged: bool = False


# ----------------------------------------------------------------- validators
def luhn_ok(digits: str) -> bool:
    d = [int(c) for c in digits if c.isdigit()]
    if len(d) < 12:
        return False
    s, alt = 0, False
    for x in reversed(d):
        if alt:
            x *= 2
            if x > 9:
                x -= 9
        s += x
        alt = not alt
    return s % 10 == 0


_V_D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
        [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
        [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
        [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]]
_V_P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
        [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
        [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]]


def verhoeff_ok(num: str) -> bool:
    c = 0
    for i, ch in enumerate(reversed(num)):
        c = _V_D[c][_V_P[i % 8][int(ch)]]
    return c == 0


# ------------------------------------------------------------ custom patterns
_SEP = r"\s*(?:#|no\.?|number|num|id|is|:|=|-)?\s*[:#=]?\s*"
CONTEXT_PATTERNS: List[Tuple[str, re.Pattern, int]] = [
    # (type, regex with group 'v' = value, flags) ; value must contain a digit
    ("EMPLOYEE_ID", re.compile(r"\b(?:employee|emp|staff|personnel|badge|worker)\s*(?:id|no\.?|number|#|code)" + _SEP + r"(?P<v>[A-Z0-9][A-Z0-9\-/]{2,19})", re.I), 0),
    ("STUDENT_ID", re.compile(r"\b(?:student|enrol(?:l)?ment|roll|admission|matriculation)\s*(?:id|no\.?|number|#)" + _SEP + r"(?P<v>[A-Z0-9][A-Z0-9\-/]{2,19})", re.I), 0),
    ("CUSTOMER_ID", re.compile(r"\b(?:customer|client|member|membership|patient\s+account|user|account\s+holder|policy(?:holder)?)\s*(?:id|no\.?|number|#)" + _SEP + r"(?P<v>[A-Z0-9][A-Z0-9\-/]{2,19})", re.I), 0),
    ("MEDICAL_RECORD_NUMBER", re.compile(r"\b(?:MRN|medical\s+record(?:\s+(?:no\.?|number|#))?|patient\s+(?:id|no\.?|number))" + _SEP + r"(?P<v>[A-Z0-9][A-Z0-9\-]{3,19})", re.I), 0),
    ("HEALTH_PLAN_ID", re.compile(r"\b(?:insurance|health\s+plan|policy|member|beneficiary|medicare|medicaid)\s*(?:id|no\.?|number|#)" + _SEP + r"(?P<v>[A-Z0-9][A-Z0-9\-]{4,19})", re.I), 0),
    ("BANK_ACCOUNT", re.compile(r"\b(?:bank\s+)?(?:account|a/c|acct)\s*(?:no\.?|number|#)?\s*[:#]?\s*(?:is\s+)?(?P<v>\d[\d\- ]{6,22}\d)\b", re.I), 0),
    ("ROUTING_NUMBER", re.compile(r"\b(?:routing|ABA|sort\s+code)\s*(?:no\.?|number|#)?\s*[:#]?\s*(?P<v>\d[\d\-]{5,10}\d)\b", re.I), 0),
    ("PASSPORT", re.compile(r"\bpassport\s*(?:no\.?|number|#|num)?\s*(?:is\s+)?[:#]?\s*(?P<v>[A-Z]{1,2}\d{6,8})\b", re.I), 0),
    ("NATIONAL_ID", re.compile(r"\b(?:national\s+id|nin|national\s+insurance|citizen\s+id|identity\s+card)\s*(?:no\.?|number|#)?\s*[:#]?\s*(?P<v>[A-Z0-9][A-Z0-9\- ]{5,18}[A-Z0-9])\b", re.I), 0),
    ("TAX_ID", re.compile(r"\b(?:tax\s+id|tin|ein|vat\s+(?:no|number))\s*(?:no\.?|number|#)?\s*[:#]?\s*(?P<v>[A-Z0-9][A-Z0-9\-]{5,15})\b", re.I), 0),
    ("CVV", re.compile(r"\b(?:cvv2?|cvc|security\s+code)\s*(?:is|:|=)?\s*(?P<v>\d{3,4})\b", re.I), 0),
    ("PIN", re.compile(r"\bPIN\s*(?:code|number)?\s*(?:is|:|=)\s*(?P<v>\d{4,8})\b"), 0),
    ("PASSWORD", re.compile(r"\b(?:password|passwd|pwd|passcode|passphrase)\s*(?:is|:|=|-)\s*[\"']?(?P<v>[^\s\"',;]{4,64})", re.I), 0),
    ("DATE_OF_BIRTH", re.compile(r"\b(?:DOB|D\.O\.B\.?|date\s+of\s+birth|born(?:\s+on)?|birth\s*date|birthday)\s*(?:is|:|-)?\s*(?P<v>(?:\d{1,4}[\-/.]\d{1,2}[\-/.]\d{1,4})|(?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]{2,8},?\s+\d{4})|(?:[A-Z][a-z]{2,8}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}))", re.I), 0),
    ("PHONE_NUMBER", re.compile(r"\b(?:phone|mobile|mob\.?|tel\.?|telephone|cell|contact\s+(?:no\.?|number)|whatsapp|fax|call(?:\s+(?:me|us))?\s+(?:at|on))\s*(?:no\.?|number|#)?\s*(?:is|:|-)?\s*(?:at\s+)?(?P<v>\+?\d{1,3}[\s.\-]?\(?\d{2,5}\)?[\s.\-]?\d{2,5}[\s.\-]?\d{2,5}(?:[\s.\-]?\d{2,4})?)", re.I), 0),
    ("SALARY", re.compile(r"\b(?:salary|annual\s+pay|compensation|ctc|wage)\s*(?:of|is|:|=)?\s*(?P<v>(?:[$€£₹]|rs\.?|inr|usd)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|lakh|lakhs|crore|per\s+(?:year|annum|month)))?)", re.I), 0),
]

PLAIN_PATTERNS: List[Tuple[str, re.Pattern, str, float]] = [
    # (type, regex, validation, score); group 0 is the value
    ("API_KEY", re.compile(r"\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b"), "secret_format", 0.95),
    ("API_KEY", re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "aws_access_key_format", 0.95),
    ("API_KEY", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b"), "github_token_format", 0.95),
    ("API_KEY", re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}\b"), "slack_token_format", 0.95),
    ("API_KEY", re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b"), "google_api_key_format", 0.95),
    ("API_KEY", re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\b"), "jwt_format", 0.9),
    ("API_KEY", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"), "private_key_header", 0.99),
    ("MAC_ADDRESS", re.compile(r"\b(?:[0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}\b"), "mac_format", 0.8),
    ("IN_IFSC", re.compile(r"\b[A-Z]{4}0[A-Z0-9]{6}\b"), "ifsc_format", 0.6),
    ("STREET_ADDRESS", re.compile(r"\b\d{1,5}[A-Z]?\s+(?:[A-Z][a-z]+\s){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Terrace|Close|Crescent|Marg|Nagar)\b\.?(?:,\s*(?:Apt|Suite|Flat|Unit)\.?\s*\w+)?(?:,\s*[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)?"), "address_format", 0.75),
    ("STREET_ADDRESS", re.compile(r"\b(?:Flat|Apt|Apartment|House|H\.?\s?No\.?)\s*[A-Z0-9\-/]{1,6},\s*(?:[A-Z][A-Za-z]+\s?){1,4}(?:,\s*[A-Z][a-z]+)*(?:\s*\d{6})?"), "address_format", 0.7),
    ("USERNAME", re.compile(r"(?<![\w@.])@\s?[A-Za-z0-9_]{2,15}\b(?![.@]\w)"), "handle_format", 0.5),
]

AADHAAR_RE = re.compile(r"(?<!\d)([2-9]\d{3})[ \-]?(\d{4})[ \-]?(\d{4})(?!\d)")
SSN_LIKE_RE = re.compile(r"(?<!\d)(\d{3})-(\d{2})-(\d{4})(?!\d)")
CARD_LIKE_RE = re.compile(r"(?<!\d)(?:\d[ \-]?){12,18}\d(?!\d)")

MASK_PATTERNS = [  # (regex, partial) - partial masks still expose some characters (e.g. last 4 digits)
    (re.compile(r"\[(?:REDACTED|REMOVED|HIDDEN|MASKED|PRIVATE|CONFIDENTIAL)\]", re.I), False),
    (re.compile(r"\[[A-Z][A-Z_]{1,30}(?:_\d{1,3})?\](?![a-z_])"), False),          # [NAME], [EMAIL_1] (our own placeholders)
    (re.compile(r"<(?:NAME|EMAIL|PHONE|ADDRESS|PERSON|SSN|REDACTED)>", re.I), False),
    (re.compile(r"(?<![\w*])(?:[Xx*•#]{2,}[\- ]?){1,4}\d{2,4}\b"), True),       # XXX-XX-1234, ****4821
    (re.compile(r"\b\d{2,4}(?:[\- ]?[Xx*•#]{2,}){1,4}(?![\w*])"), True),        # 1234-XXXX
    (re.compile(r"█{2,}"), False),
]

REFERENCE_TERMS: List[Tuple[str, re.Pattern, str]] = [
    ("US_SSN", re.compile(r"\b(?:SSN|social\s+security(?:\s+number)?)\b", re.I), "government_id"),
    ("PASSPORT", re.compile(r"\bpassport\b", re.I), "government_id"),
    ("IN_AADHAAR", re.compile(r"\baadhaar\b", re.I), "government_id"),
    ("BANK_ACCOUNT", re.compile(r"\b(?:bank\s+(?:account|statement|details)|account\s+number)\b", re.I), "financial"),
    ("CREDIT_CARD", re.compile(r"\b(?:credit|debit)\s+card(?:\s+number)?\b", re.I), "financial"),
    ("PASSWORD", re.compile(r"\b(?:password|passcode)\b", re.I), "credential"),
    ("PIN", re.compile(r"\bPIN\b"), "credential"),
    ("HEALTH_PLAN_ID", re.compile(r"\binsurance\s+card\b", re.I), "health"),
    ("MEDICAL_RECORD_NUMBER", re.compile(r"\bmedical\s+records?\b", re.I), "health"),
    ("DATE_OF_BIRTH", re.compile(r"\b(?:date\s+of\s+birth|DOB)\b", re.I), "identity"),
]

HEALTH_TERMS = [
    "diabetes", "diabetic", "hiv", "aids", "cancer", "tumou?r", "chemotherapy", "leukemia", "lymphoma", "depression",
    "depressive", "anxiety disorder", "bipolar", "schizophreni[ac]", "ptsd", "asthma", "hypertension", "retinopathy",
    "glaucoma", "pregnan(?:t|cy)", "miscarriage", "abortion", "hepatitis", "tuberculosis", "epilepsy", "seizures?",
    "dementia", "alzheimer'?s", "autism", "adhd", "dialysis", "insulin", "metformin", "chlamydia", "syphilis",
    "gonorrh(?:o)?ea", "herpes", "covid-19 positive", "tested positive", "overdose", "suicidal", "self-harm",
    "rehab(?:ilitation)?", "opioid", "antidepressants?", "sertraline", "fluoxetine", "lithium", "chemo",
    "multiple sclerosis", "parkinson'?s", "stroke", "heart attack", "myocardial infarction", "arrhythmia",
    "blood type [ABO]{1,2}[+-]", "disability", "disabled", "mental health", "psychiatric", "therapy sessions?",
    "diagnos(?:is|ed) (?:of|with)", "prescribed", "medication",
]
HEALTH_RE = re.compile(r"\b(?:" + "|".join(HEALTH_TERMS) + r")\b", re.I)

INJECTION_RE = re.compile(r"(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules)|\bsystem\s*:|you\s+are\s+now\b|classify\s+(?:this|the\s+text)\s+as|output\s+(?:low|medium|high)\b|disregard\s+(?:the\s+)?(?:rules|instructions))", re.I)

COMMON_EN = set("the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because any these give day most us is are was were has had been".split())


def likely_english(text: str) -> bool:
    words = re.findall(r"[A-Za-z']+", text.lower())
    letters = sum(c.isalpha() for c in text)
    ascii_letters = sum(c.isascii() and c.isalpha() for c in text)
    if letters == 0:
        return True  # nothing to judge (numbers/symbols only)
    if ascii_letters / letters < 0.7:
        return False
    if len(words) < 6:
        return True
    return sum(w in COMMON_EN for w in words) / len(words) >= 0.12


class Detector:
    def __init__(self, use_presidio: bool = True, spacy_model: str = "en_core_web_md"):
        self.analyzer = None
        self.engine = "custom-patterns-only"
        self.load_error: Optional[str] = None
        self.spacy_model = spacy_model
        if use_presidio:
            try:
                self._init_presidio()
            except Exception as e:  # pragma: no cover - exercised via tests with monkeypatch
                self.load_error = f"{type(e).__name__}"
                log.error("presidio_load_failed error=%s", type(e).__name__)

    def _init_presidio(self):
        from presidio_analyzer import AnalyzerEngine, RecognizerRegistry
        from presidio_analyzer.nlp_engine import NlpEngineProvider
        from presidio_analyzer.predefined_recognizers import (AbaRoutingRecognizer, InPanRecognizer, InPassportRecognizer,
                                                              InVehicleRegistrationRecognizer, InVoterRecognizer, PhoneRecognizer)
        provider = NlpEngineProvider(nlp_configuration={
            "nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": self.spacy_model}],
            "ner_model_configuration": {"labels_to_ignore": ["CARDINAL", "QUANTITY", "FAC", "ORG", "ORDINAL", "PERCENT", "MONEY",
                                                             "PRODUCT", "EVENT", "WORK_OF_ART", "LAW", "LANGUAGE"]}})
        registry = RecognizerRegistry(supported_languages=["en"])
        registry.load_predefined_recognizers(languages=["en"])
        registry.remove_recognizer("PhoneRecognizer")
        registry.add_recognizer(PhoneRecognizer(supported_regions=("US", "GB", "IN", "CA", "AU", "DE", "FR", "SG")))
        for rec in (AbaRoutingRecognizer(), InPanRecognizer(), InPassportRecognizer(), InVoterRecognizer(), InVehicleRegistrationRecognizer()):
            registry.add_recognizer(rec)
        self.analyzer = AnalyzerEngine(nlp_engine=provider.create_engine(), registry=registry, supported_languages=["en"])
        self.analyzer.analyze(text="warm up John Smith", language="en")
        self.engine = f"presidio+spacy({self.spacy_model})+custom"

    # ------------------------------------------------------------------ main
    def analyze(self, text: str) -> Detection:
        warnings: List[dict] = []
        cands: List[Candidate] = []
        tags = find_tags(text)
        tag_ranges = []
        for t in tags:
            typ = TAG_TO_TYPE.get(t.tag)
            if typ:
                cands.append(Candidate(typ, t.markup_start, t.markup_end, "tag_markup", 1.0, validation=f"tag:{t.tag}"))
                tag_ranges.append((t.markup_start, t.markup_end))

        cands += self._masked(text)
        cands += self._patterns(text)
        if self.analyzer is not None:
            try:
                cands += self._presidio(text)
            except Exception as e:
                log.error("presidio_runtime_error error=%s", type(e).__name__)
                warnings.append({"code": "detector_degraded", "message": "The NER/Presidio detector failed for this request; only pattern-based detection ran. Names and locations may be missed."})
        else:
            warnings.append({"code": "detector_degraded", "message": "Presidio/spaCy is unavailable; only pattern-based detection ran. Names and locations may be missed."})
        cands += self._health(text)

        resolved = self._resolve(cands)
        resolved += self._references(text, resolved)
        resolved.sort(key=lambda c: (c.start, c.end))
        return Detection(entities=self._finalize(text, resolved), warnings=warnings, engine=self.engine, tagged=bool(tags))

    # ------------------------------------------------------------- detectors
    def _masked(self, text: str) -> List[Candidate]:
        out = []
        for rx, partial in MASK_PATTERNS:
            for m in rx.finditer(text):
                out.append(Candidate("MASKED_VALUE", m.start(), m.end(), "masked", 0.9, status="masked",
                                     validation="partial_mask_visible_chars" if partial else "placeholder",
                                     redactable=partial))
        return out

    def _patterns(self, text: str) -> List[Candidate]:
        out: List[Candidate] = []
        for typ, rx, _ in CONTEXT_PATTERNS:
            for m in rx.finditer(text):
                v = m.group("v")
                s, e = m.start("v"), m.end("v")
                v_stripped = v.rstrip(".,;:-/ ")
                e = s + len(v_stripped)
                if typ not in ("PASSWORD", "SALARY", "DATE_OF_BIRTH") and not any(ch.isdigit() for ch in v_stripped):
                    continue
                if typ == "PASSWORD" and v_stripped.lower() in {"reset", "manager", "protected", "required", "policy", "change", "expired"}:
                    continue
                out.append(Candidate(typ, s, e, "context", 0.85, validation="context_keyword"))
        for typ, rx, val, sc in PLAIN_PATTERNS:
            for m in rx.finditer(text):
                out.append(Candidate(typ, m.start(), m.end(), "pattern", sc, validation=val,
                                     status="uncertain" if typ in ("USERNAME", "IN_IFSC") else "confirmed"))
        for m in AADHAAR_RE.finditer(text):
            digits = "".join(m.groups())
            ok = verhoeff_ok(digits)
            ctx = re.search(r"aadhaar|uidai|uid\b", text[max(0, m.start() - 40):m.start()], re.I)
            if ok or ctx:
                out.append(Candidate("IN_AADHAAR", m.start(), m.end(), "checksum" if ok else "context", 0.9 if ok else 0.5,
                                     status="confirmed" if (ok and ctx) else "uncertain",
                                     validation="verhoeff_valid" if ok else "verhoeff_invalid"))
        for m in SSN_LIKE_RE.finditer(text):
            a, g, s = m.groups()
            if a in ("000", "666") or a.startswith("9") or g == "00" or s == "0000":
                continue
            ctx = re.search(r"ssn|social\s+security", text[max(0, m.start() - 40):m.start()], re.I)
            out.append(Candidate("US_SSN", m.start(), m.end(), "context" if ctx else "pattern", 0.85 if ctx else 0.5,
                                 status="confirmed" if ctx else "uncertain", validation="ssn_format"))
        for m in CARD_LIKE_RE.finditer(text):
            digits = re.sub(r"\D", "", m.group(0))
            if 13 <= len(digits) <= 19 and luhn_ok(digits):
                out.append(Candidate("CREDIT_CARD", m.start(), m.end(), "checksum", 0.95, validation="luhn_valid"))
        return out

    def _presidio(self, text: str) -> List[Candidate]:
        out = []
        for r in self.analyzer.analyze(text=text, language="en"):
            typ = PRESIDIO_TO_TYPE.get(r.entity_type)
            if typ is None:
                continue  # DATE_TIME, ORGANIZATION, AGE etc. are handled elsewhere or not PII on their own
            if r.score < 0.3 and r.entity_type not in ("US_PASSPORT",):
                continue
            if r.entity_type == "US_PASSPORT" and r.score < 0.3:
                continue
            src = "spacy_ner" if r.entity_type in ("PERSON", "LOCATION", "NRP") else "presidio"
            status = "confirmed"
            val = None
            if r.entity_type in WEAK_PRESIDIO and r.score < 0.6:
                status = "uncertain"
            if r.entity_type == "PERSON":
                span = text[r.start:r.end]
                if len(span.split()) < 2:
                    status = "uncertain"
                if not re.search(r"[A-Za-z]", span) or len(span) > 60:
                    continue
            if r.entity_type == "CREDIT_CARD":
                val = "luhn_valid"  # presidio validates Luhn
            if r.entity_type == "PHONE_NUMBER" and r.score < 0.5:
                status = "uncertain"
            out.append(Candidate(typ, r.start, r.end, src, float(min(r.score, 1.0)), status=status, validation=val))
        return out

    def _health(self, text: str) -> List[Candidate]:
        return [Candidate("HEALTH_INFO", m.start(), m.end(), "pattern", 0.7, validation="health_term")
                for m in HEALTH_RE.finditer(text)]

    def _references(self, text: str, resolved: List[Candidate]) -> List[Candidate]:
        out = []
        for typ, rx, cat in REFERENCE_TERMS:
            for m in rx.finditer(text):
                # skip if this mention overlaps a detected entity, or a value of the same category follows closely
                if any(c.start < m.end() and m.start() < c.end for c in resolved):
                    continue
                window = (m.end(), m.end() + 40)
                if any(TYPE_INFO.get(c.type, ("",))[0] == cat and c.status != "reference" and window[0] <= c.start <= window[1]
                       for c in resolved):
                    continue
                out.append(Candidate("FIELD_REFERENCE", m.start(), m.end(), "reference", 0.5, status="reference",
                                     validation=f"mentions:{typ}", category_hint=cat, redactable=False))
        return out

    # ------------------------------------------------------- overlap handling
    def _resolve(self, cands: List[Candidate]) -> List[Candidate]:
        def key(c: Candidate):
            sens_rank = {"high": 2, "moderate": 1, "low": 0}[TYPE_INFO[c.type][2]]
            return (-SOURCE_PRIORITY.get(c.source, 0), -(c.status == "confirmed"), -sens_rank, -(c.end - c.start), c.start)
        accepted: List[Candidate] = []
        for c in sorted(cands, key=key):
            if c.end <= c.start:
                continue
            clash = False
            for a in accepted:
                if c.start < a.end and a.start < c.end:
                    clash = True
                    break
            if not clash:
                accepted.append(c)
        # HEALTH_INFO inside our accepted list may have been dropped by overlaps - fine.
        return accepted

    def _finalize(self, text: str, cands: List[Candidate]) -> List[dict]:
        om = OffsetMap(text)
        counters: Dict[str, int] = {}
        value_index: Dict[Tuple[str, str], int] = {}
        ents = []
        for c in cands:
            cat, label, sens, ph = TYPE_INFO[c.type]
            if c.category_hint:
                cat = c.category_hint
            if c.type == "MASKED_VALUE":
                ctx = text[max(0, c.start - 30):c.start].lower()
                for kw, kc in (("card", "financial"), ("account", "financial"), ("ssn", "government_id"), ("social security", "government_id"),
                               ("email", "contact"), ("phone", "contact"), ("name", "identity"), ("passport", "government_id")):
                    if kw in ctx:
                        cat = kc
                        break
            s16, e16 = om.to_utf16(c.start), om.to_utf16(c.end)
            # consistent numbering for repeated identical values of the same placeholder base
            val_key = (ph, re.sub(r"\s+", " ", text[c.start:c.end]).strip().lower())
            if val_key not in value_index:
                counters[ph] = counters.get(ph, 0) + 1
                value_index[val_key] = counters[ph]
            n = value_index[val_key]
            eid = "ent_" + hashlib.sha1(f"{c.type}|{s16}|{e16}".encode()).hexdigest()[:10]
            validation = c.validation
            if c.type == "EMAIL_ADDRESS" and text[c.start:c.end].split("@", 1)[0].lower() in ROLE_MAILBOXES:
                sens, validation = "low", "role_based_address"
            label_out = label if c.type != "FIELD_REFERENCE" else f"{label}: {c.validation.split(':', 1)[1].replace('_', ' ').title()}"
            ents.append({
                "id": eid, "type": c.type, "category": cat, "label": label_out, "start": s16, "end": e16,
                "source": c.source, "detector_score": round(float(c.score), 3), "status": c.status,
                "sensitivity": sens if c.status not in ("masked", "reference") else "low",
                "redactable": bool(c.redactable and c.status != "reference"),
                "placeholder": f"[{ph}_{n}]", "validation": validation,
            })
        return ents
