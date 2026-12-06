# Reproducibility: data, training and evaluation

Run all commands from the repository root. Git Bash syntax is shown. On Windows, set `PYTHONUTF8=1` for the Modal CLI.

## 1. Environment

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r backend/requirements-dev.txt     # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m spacy download en_core_web_md
```

Versions:
- Python 3.13 was used locally; the Modal images use Python 3.12.
- The pinned versions are in `backend/requirements.txt`.

## 2. Research inputs (not redistributed)

TrustLens builds on the original LLM-as-a-Judge implementation:

- Repository: https://github.com/RushitSoni/Privacy-Risk-Classification-using-LLM-as-a-Judge
- Commit used: `dd6a999dd3471aeb6b3ebaed012779a5a0e79b66` (2026-08-17, the only commit)
- The repository has **no licence file**. TrustLens therefore does not copy its notebooks or CSVs. Fetch them from the source instead:

```bash
python training/fetch_upstream.py          # downloads the 15 input files at that commit into data/upstream and checks their SHA-256
```

The script downloads only the input files, which are listed with their hashes in `training/data/manifest.json`. A full `git clone` at the same commit works too.
- `data/` is git-ignored.
- `training/prepare_data.py --source-dir <path>` (or `TRUSTLENS_RESEARCH_DIR`) can read the inputs from any other location.

> Security note: upstream `datasets_loader.ipynb` contains a hard-coded Kaggle API key. Do not run that notebook as is, and do not copy it. The key must be revoked by its owner. TrustLens does not need it: the selected samples and teacher labels are already in `stage1_outputs/`. This is why `fetch_upstream.py` skips the notebooks.

Files used, with their roles:

| File (upstream) | Role |
|---|---|
| `stage1_outputs/{nemotron,enron,wnut17}_selected_samples.csv` | 10,000 selected texts: 4,500 Nemotron-PII, 4,000 Enron, 1,500 WNUT-17 |
| `stage1_outputs/stage1_gptoss120b_{…}.csv` | GPT-OSS-120B teacher labels (9,917 valid + 83 `UNKNOWN`) |
| `stage1_outputs/stage1_mistral_{…}_final.csv` | Mistral-7B teacher labels (8,342) |
| `survey_aggregated.csv`, `survey_distribution.csv` | 250 human-rated texts (ratings 1–5) |
| `survey_aggregated_with_labels_*edited.csv`, `survey_inference_results*.csv` | Historical teacher and student predictions on the survey texts |

Dataset licences are set by the original providers (NVIDIA Nemotron-PII, the Enron email corpus, WNUT-17). Check them before any reuse. Raw texts and survey data are never committed to this repository.

## 3. Data preparation (about 2 min, CPU)

```bash
python training/prepare_data.py --source-dir data/upstream
```

Verified on 2026-12-07: running `fetch_upstream.py` and then `prepare_data.py` from a clean directory reproduces `train_pool.csv` and `human_eval.csv` bit-for-bit (SHA-256 equal to the manifest).

Outputs (git-ignored, because they contain raw text):
- `training/data/train_pool.csv`
- `training/data/human_eval.csv`

`training/data/manifest.json` is committed. It records:
- **Input and output SHA-256.** Re-running from the commit above reproduces both output files bit-for-bit (verified 2026-12-07).
- **Alignment.** Selected samples are joined to teacher labels by exact text; every label row matches.
- **Valid labels.** 9,917 GPT-OSS and 8,342 Mistral. The Mistral texts are a strict subset of the GPT-OSS texts.
- **Teacher agreement.** 34.5% on the 8,275 texts that both teachers labelled.
- **Tagging.** All 4,500 Nemotron texts use `[value]entity_type` markup (55 tags). `text_untagged` keeps the value and removes the markup.
- **Duplicates.** Duplicate and near-duplicate groups (normalised text, and the same with digit runs collapsed). Groups never cross splits.
- **Survey contamination.** Checked by exact match, containment and token Jaccard ≥ 0.8. One Enron text (`enron_02493`) is contained in survey item 49 and is excluded.
- **Excluded files.** `stage1_gptoss120b_dataset4.csv` (196 survey texts labelled by GPT-OSS) and the Mistral survey labels are never used for training.
- **Split.** `StratifiedGroupKFold(7)`, seed 42, fold 0 = validation: 8,570 train and 1,429 validation rows, the same split for both students.
- **Human labels.** Majority vote of the 1–5 ratings mapped 1–2 LOW / 3 MEDIUM / 4–5 HIGH. The 12 ties take floor(mean of the tied ratings). This gives 149 LOW / 56 MEDIUM / 45 HIGH and reproduces all 250 labels used in the paper. The original `survey_inference.ipynb` used a mean-rating mapping instead (96/81/73). The human set is never used for training, model selection or thresholds.

## 4. Training (Modal, one L4 GPU per run)

Shared hyperparameters, as in the original notebook:
- model `distilbert-base-uncased`
- max_len 512, batch 8, 5 epochs, learning rate 1e-5, seed 42
- class-weighted cross-entropy

| Mode | Protocol | Runs |
|---|---|---|
| `repro` | historical: all valid labels, no split, final epoch, fp32 | `gptoss_repro`, `mistral_repro` |
| `val` | held-out group split, best epoch by validation macro-F1, bf16 | `gptoss_val`, `mistral_val` |
| `aug` | `val` plus untagged copies of tagged training rows | `gptoss_aug`, `mistral_aug` (deployed) |

```bash
MODAL_PROFILE=<workspace> modal run --detach training/train_modal.py --teacher gptoss,mistral --modes val,repro,aug
```

Each run writes `/vol/runs/<run>/` on that workspace's `trustlens-models` volume:
- `model/`: weights, tokenizer, `trustlens_model.json` with the version and label map
- `summary.json`, `predictions/`, `dataset_manifest.json`

Before a model is saved it is reloaded from disk and probed with genuine inference. A finished run is a no-op (`DONE` marker). An interrupted run resumes from its last epoch checkpoint.

Local smoke test with a tiny model:

```bash
python -c "import sys;sys.path.insert(0,'training');from pathlib import Path;from train_core import RunConfig,run;run(RunConfig(teacher='mistral',mode='val',model_name='hf-internal-testing/tiny-random-DistilBertModel',epochs=1,limit_rows=48,max_len=64,precision='fp32'),Path('training/data'),Path('smoke_out'),human_eval_path=Path('training/data/human_eval.csv'))"
```

Where the checkpoints are (all verified with SHA-256 computed inside Modal):

| Runs | Workspace / volume path |
|---|---|
| `gptoss_aug`, `mistral_aug` (deployed) | `hari-work036:trustlens-models/runs/<run>/model` (trained there); copies in `dkmist08:trustlens-models/deploy/{gptoss_student,mistral_student}` |
| `mistral_val`, `mistral_repro` | `dkmist08:trustlens-models/runs/<run>` (trained there) |
| `gptoss_val`, `gptoss_repro` | `dkmist08:trustlens-models/runs/<run>` (trained on ednilfire, moved 2026-12-07) |

Per-run summaries and predictions (ids, labels and probabilities; no text) are committed under `evaluation/results/runs/`.

## 5. Model selection

The criterion was pre-registered before the `aug` results existed: for each teacher, take the run with the higher validation macro-F1 on the untagged view of the held-out split. Human-set results were not used.
- GPT-OSS: `aug` 0.554 vs `val` 0.398
- Mistral: `aug` 0.564 vs `val` 0.549

The deployed versions are `gptoss_aug-8aa43135a475` and `mistral_aug-5e91a1ec1855`. Per-file SHA-256 hashes are in `evaluation/deployed_models.json`.

### Getting the trained models

Weights are not stored in Git. Authorised project members can download them from the hosting workspace:

```bash
MODAL_PROFILE=dkmist08 modal volume get trustlens-models deploy/gptoss_student models/
MODAL_PROFILE=dkmist08 modal volume get trustlens-models deploy/mistral_student models/
python -c "import json,hashlib,pathlib;m=json.load(open('evaluation/deployed_models.json'));print({k:all(hashlib.sha256((pathlib.Path('models')/k/f).read_bytes()).hexdigest()==h for f,h in m[k]['sha256'].items()) for k in ('gptoss_student','mistral_student')})"
```

`deploy/transfer_models.py` does the same between workspaces: it downloads, checks hashes, loads, probes and uploads.

## 6. Evaluation

```bash
python evaluation/evaluate.py                     # results/metrics_summary.json (served at /api/metrics), decision_policy.json
python evaluation/policy_review.py                # results/policy_review.json (protocol: evaluation/POLICY_PROTOCOL.md)
TRUSTLENS_MODEL_DIR=models python evaluation/functional_suite/run_suite.py   # results/functional_suite.json
TRUSTLENS_MODEL_DIR=models python evaluation/benchmark_pipeline.py           # results/demo_functional.json
```

- `evaluate.py` and `policy_review.py` need `training/data/` (step 3).
- The functional suite and benchmark need the two models in `models/` (step 5).

The results are described in [`evaluation/EVALUATION_REPORT.md`](../evaluation/EVALUATION_REPORT.md).

## 7. Tests

```bash
python -m pytest tests/backend -q                 # no model weights or datasets needed (stub models)
npm --prefix frontend ci && npm --prefix frontend run typecheck && npm --prefix frontend run lint && npm --prefix frontend test
npm --prefix tests/frontend ci && npx --prefix tests/frontend playwright install chromium
npm --prefix tests/frontend run test:e2e          # browser tests against the built SPA with intercepted API
TRUSTLENS_LIVE_BACKEND_URL=http://127.0.0.1:8000 npm --prefix tests/frontend run test:live   # unmocked, needs a running backend
python deploy/verify_live.py http://127.0.0.1:8000   # strict check: fails unless both models are loaded
```
