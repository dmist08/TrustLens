# TrustLens: Interactive Privacy-Risk Assessment for Trustworthy AI

TrustLens is a web application for assessing privacy-sensitive information in text. It classifies a passage as low, medium or high privacy risk, highlights the details that make it sensitive, and lets you redact selected details and reassess the edited text.

The project extends the LLM-as-a-Judge privacy classification approach of the original research ([paper and code](#original-research)). It combines two fine-tuned DistilBERT models with personal-information detection and assessment rules based on NIST SP 800-122.

**Live site:** https://dkmist08--trustlens.us-east.modal.run. The first request after a period of inactivity takes about 15–20 seconds while the models load. Please use synthetic text only.

![The TrustLens page on the live site with both student models loaded: a synthetic medical record assessed HIGH by a protective rule, a model-disagreement notice and highlighted sensitive details](docs/screenshots/analyzer.png)

## What it does

- **Two independent predictions.** Two DistilBERT classifiers are distilled from different teacher LLMs: GPT-OSS-120B and Mistral-7B. Both predictions are shown, and disagreement between them is flagged for manual review.
- **Sensitive-information detection.** Presidio and spaCy are extended with custom recognizers: checksummed card and Aadhaar numbers, Indian identifier formats, credentials, masked values, and references to fields that contain no value.
- **Evidence rules.** The rules can raise, but never lower, the model result when there is clear evidence such as a government ID, financial data, credentials, or health information linked to a person.
- **Explanations.** Every decision is explained deterministically: which model said what, which rule fired, and on which evidence.
- **Redaction and reassessment.** You can redact selected details and compare the risk before and after.
- **One page.** Analysis, redaction and reassessment happen on a single page. Technical details, the evaluation results and the methodology are collapsed sections at the bottom. In the evaluation section, results from the original paper are kept separate from the results measured in this project. The old `/redact`, `/evaluation` and `/methodology` links still open the matching section.

TrustLens is an assessment aid. It can miss information or mislabel it, and redaction does not guarantee anonymity. A LOW result means that no strong risk indicators were found; it does not mean the text is safe to share.

## How it works

Text goes through PII detection and both classifiers. The two predictions are combined: when they disagree, their scores are averaged, a policy selected on held-out validation data. Evidence rules can then raise the level, and the response reports review flags and the reasons behind the result. The application keeps no record of submitted text: it does not write inputs to a database or to files, and it does not log raw text or detected values. In the browser, state stays in memory and is cleared on reload or Clear. Submitted text is still sent to the hosted backend, and the hosting provider's own retention has not been verified independently.

See [docs/architecture.md](docs/architecture.md) for details.

## Results

The full report, with confidence intervals and provenance labels, is in [evaluation/EVALUATION_REPORT.md](evaluation/EVALUATION_REPORT.md). The scores below are measured on the 250 human-rated survey texts (149 LOW / 56 MEDIUM / 45 HIGH).

| System | Accuracy | Macro-F1 | HIGH recall | HIGH missed |
|---|---|---|---|---|
| GPT-OSS student, paper (reported) | 0.616 | 0.345 | 0.09 | – |
| Mistral student, paper (reported) | 0.564 | 0.475 | 0.53 | – |
| GPT-OSS student, retrained here | 0.512 | 0.369 | 0.044 | 43 |
| Mistral student, retrained here | 0.588 | 0.490 | 0.444 | 25 |
| TrustLens (both students + rules) | 0.600 | 0.484 | 0.333 | 30 |

- **Training variants.** For each teacher we trained three variants: a historical reproduction, a version with a proper held-out validation split, and a version that also trains on untagged copies of the tagged Nemotron data. The third was selected on validation data for both teachers.
- **Markup dependence.** Removing the `[value]tag` markup changed 87.5% of one student's predictions, which shows how much it relied on the markup.
- **Combined system vs. Mistral student.** The combined system is not significantly better than the Mistral student alone; the confidence intervals overlap. Its HIGH recall is lower, because the GPT-OSS student rarely predicts HIGH on natural text. A pre-registered review on validation data compared Mistral-primary and evidence-escalation alternatives. None justified a switch: each added false positives or lost macro-F1. We kept the averaging policy and now flag every disagreement for review instead.
- **Functional suite.** On a separate synthetic suite of 45 cases (15 per level), the final system agreed with the rubric labels on 80% of cases. It detected 33 of 37 sensitive values; the misses were mainly credentials phrased without a colon.

## Running locally

Requirements: Python 3.12+ and Node.js 20+.

```bash
python -m venv .venv && .venv/Scripts/python -m pip install -r backend/requirements-dev.txt   # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m spacy download en_core_web_md
npm --prefix frontend ci && npm --prefix frontend run build
TRUSTLENS_MODEL_DIR=models .venv/Scripts/python -m uvicorn app.main:app --app-dir backend --port 8000
```

Open http://127.0.0.1:8000.
- **Trained models.** The weights are not in the repository. Without them in `models/`, the app reports the models as unavailable and gives rules-only results. [docs/reproducibility.md](docs/reproducibility.md#getting-the-trained-models) explains how to obtain and verify them.
- **Tests.** `python -m pytest tests/backend -q` needs no models or datasets.

Further documentation:
- [docs/reproducibility.md](docs/reproducibility.md): data preparation, training, model selection and evaluation.
- [docs/deployment.md](docs/deployment.md): Modal deployment (primary and backup), verification and operations.
- [shared/API_CONTRACT.md](shared/API_CONTRACT.md): the HTTP API.

## Limitations

- **Noisy teacher labels.** The two teacher LLMs agree on only 34.5% of the texts they both labelled.
- **Weak HIGH detection by the GPT-OSS student.** It learned from tagged synthetic data and rarely predicts HIGH on natural text.
- **Small, inspected human set.** The human evaluation set is small (250 texts, few HIGH) and has been inspected during development, so the confidence intervals are wide.
- **Detector coverage.** The PII detector misses some credential phrasings and non-English addresses.
- **False non-English warnings.** Identifier- or placeholder-heavy English, such as key/value records, log lines and redacted drafts, can trigger a "does not appear to be English" warning. This affects 4 of the 14 demo examples. The warning only adds a review flag and does not change the risk level ([details](evaluation/EVALUATION_REPORT.md#6-limitations)).
- **Uncalibrated, English-focused models.** Model scores are uncalibrated, and the models were trained on English text.
- **Timeout on extremely token-dense text.** Each request has a 30-second processing limit. A valid 10,000-character text made of about 5,000 one-letter words exceeded it in a local test on 2 CPU threads and returned `504 timeout`. Ordinary prose of the same length took about 10 s locally and 3–4 s on the hosted service. The limit and the decision policy are unchanged.
- **Hosting retention.** The retention behaviour of the hosting provider's infrastructure has not been verified independently.

## Authors

- Dharmikkumar Mistry (202511039)
- Dhairya Patel (202511054)

## Original research

This project builds on the paper *Privacy Risk Classification using LLM as-a-judge* and its implementation at https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge (commit `dd6a999`). Credit for the original research belongs to its authors:
- the teacher-labelled corpus, built with GPT-OSS-120B and Mistral-7B over Nemotron-PII, Enron and WNUT-17;
- the survey of 250 human-rated texts;
- the original DistilBERT experiments.

That repository has no licence, so none of its notebooks or data are copied here. The data-preparation script reads them from a checkout of the original repository.

The TrustLens contributions are:
- the reproduction and re-evaluation of the experiments;
- the tagged/untagged augmentation experiments;
- the assessment engine, the web application, and the redaction workflow.

## License

No licence has been chosen yet, so all rights are reserved by the authors. Third-party frontend libraries keep their own licences (see [frontend/THIRD_PARTY_NOTICES.md](frontend/THIRD_PARTY_NOTICES.md)).
