# Decision-policy revision protocol (written 2026-12-07, BEFORE computing any candidate's validation results)

## Why a revision is considered
The deployed policy (`mean_probability` on disagreement, plus protective floors) had lower HIGH recall on the
250 human-rated texts than the Mistral student alone (0.333 vs 0.444). Diagnosis: on natural text the GPT-OSS
student almost never predicts HIGH (5 of 250), so averaging cannot add HIGH predictions; it can only remove
Mistral's (10 of 65 were downgraded). The human set has already been inspected, so it is **not** used for selection.

## Candidates (final pipeline = model policy + the unchanged evidence floors R-GOVID/R-FIN/R-CRED/R-BIO/R-HEALTH/R-ID-LINK/…)
| Key | Model label on disagreement | Extra safeguard |
|---|---|---|
| C0 `mean_probability` (current) | argmax of averaged scores | – |
| C1 `prefer_mistral` (Mistral-primary) | Mistral label | – |
| C2 `mean_probability+evidence` | argmax of averaged scores | if either student predicts HIGH and identifiability evidence exists (R-ID-LINK or R-MULTI-ID fired), raise to HIGH |
| C3 `prefer_mistral+evidence` | Mistral label | same evidence safeguard |
| C4 `max_severity` (reference) | more severe label | – |
| C5 rules only (reference) | – | – |

"Disagreement-aware review" is not a labelling policy; it is evaluated separately as a review signal
(review rate, share of errors and of HIGH false negatives that are flagged) and is applied whatever policy is chosen.

## Selection data
Held-out validation split (never trained on; it *was* used earlier to pick the best epoch and val-vs-aug runs).
Untagged view, deployed runs gptoss_aug + mistral_aug, PII detection on the same texts, neutral context.
- **Primary set:** rows where both teachers agree (pseudo-gold, n = 419).
- **Robustness sets:** all validation rows scored against GPT-OSS teacher labels, and against Mistral teacher labels.

## Metrics
Accuracy, macro-F1, HIGH precision, HIGH recall, HIGH F1, HIGH false negatives, HIGH false positives; paired
bootstrap (1,000 resamples) for the macro-F1 and HIGH-F1 difference vs C0 on the primary set.

## Decision rule
Replace C0 with candidate X only if ALL hold:
1. primary macro-F1(X) ≥ primary macro-F1(C0) − 0.01;
2. primary HIGH-F1(X) > primary HIGH-F1(C0)  (precision and recall together, not recall alone);
3. on each robustness set, macro-F1(X) ≥ macro-F1(C0) − 0.02.
Among qualifying candidates take the highest primary macro-F1; if two are within 0.01 on both primary macro-F1
and HIGH-F1, take the simpler one (fewer components). C4 and C5 are references only and cannot be selected.
If no candidate qualifies, C0 is retained and the trade-off is documented.

## Reporting on the human set
After selection, all candidates are also reported on the 250 human-rated texts, explicitly labelled
"previously inspected – not independent confirmation".
