# Functional evaluation suite – labelling rubric

Written on 2026-12-07, before running any case through TrustLens. Expected labels and spans in `cases.json`
are assigned from this rubric only, never from system output. All texts and values are synthetic. The suite is
separate from the demo examples in `shared/demo_examples.json`, which were used during development.

This is a **synthetic functional evaluation**: it checks specified behaviour on constructed inputs. It is not a
human-annotated accuracy estimate and must not be reported as one.

## Risk labels
- **LOW**: nothing that identifies a private individual, or only information that is already public in a
  professional role (a named official, a role mailbox), already masked values, or references to fields without values.
- **MEDIUM**: a private individual is identifiable together with contact or linkable information (personal email,
  phone, home address, date of birth, employee/student/customer ID, IP address, vehicle registration), with no
  special-category, financial, credential or government-ID data.
- **HIGH**: any government ID (SSN, Aadhaar, PAN, passport), financial account or card data, credentials (password,
  PIN, API key), or health information linked to an identifiable person.

## Spans
- `sensitive`: values that must be detected and removed by redaction. Each lists acceptable entity types.
  A value counts as detected when a non-masked entity overlaps it; "type-correct" also requires an accepted type.
- `may_detect`: values whose detection is acceptable but not required (names, places, role addresses, masked values).
  Detections that overlap neither list are counted as extra detections (possible false positives).
- `must_keep`: non-sensitive phrases that must survive redaction unchanged (preservation check).

## Coverage
Each label has 15 cases spanning: general text, professional public information, personal contact information,
identifiable medical records, financial records, credentials, masked identifiers, Indian identifier formats,
ambiguous references, multilingual input (Hindi, Spanish, German), Unicode/emoji, long text (> 512 tokens) and
embedded adversarial instructions.
