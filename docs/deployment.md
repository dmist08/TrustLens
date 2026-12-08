# Deployment and operations

TrustLens runs as one ASGI service on [Modal](https://modal.com). It serves the React SPA (`frontend/dist`) and the FastAPI backend from the same HTTPS origin.

| Workspace | Role | URL |
|---|---|---|
| `dkmist08` | primary | https://dkmist08--trustlens.us-east.modal.run |
| `hari-work036` | backup (independent; scales to zero) | https://hari-work036--trustlens.us-east.modal.run |

Both deployments are built from the same source, frontend build, policy and evaluation files, and serve the same checkpoints. Each reads them from its own `trustlens-models` volume, so either one works if the other is unavailable. There is no automatic failover. The app was first hosted on `ednilfire` (2026-12-06), which no longer runs TrustLens.

## Configuration

`deploy/modal_app.py` is the only deployment definition.
- The target workspace is chosen by `MODAL_PROFILE`, which must be set explicitly.
- Only workspaces listed in `deploy/targets.json` are accepted. Any other profile is refused.
- `targets.json` gives each workspace's model paths inside its volume.

Runtime settings:
- **Compute:** CPU only (4 vCPU, 6 GB), `min_containers=0`, at most 3 containers, 10-minute scale-down, 120 s function timeout, 30 s processing limit per request. Extremely token-dense input (for example 10,000 characters of one-letter words) can exceed the 30 s limit and return `504 timeout`; ordinary prose of the maximum length does not.
- **Environment:** `TRUSTLENS_ENV=production` (mock mode is refused), `HF_HUB_OFFLINE=1`.
- **No outbound calls during inference:** the Public Suffix List used by Presidio's email recognizer is pinned to the bundled snapshot.
- **Startup:** loads spaCy, Presidio and both students, then runs one warm-up inference.

## Commands

```bash
npm --prefix frontend ci && npm --prefix frontend run build           # build the SPA first
PYTHONUTF8=1 MODAL_PROFILE=dkmist08     modal run deploy/modal_app.py      # in-Modal SHA-256 + load + probe
PYTHONUTF8=1 MODAL_PROFILE=dkmist08     modal deploy deploy/modal_app.py   # primary
PYTHONUTF8=1 MODAL_PROFILE=hari-work036 modal deploy deploy/modal_app.py   # backup
python deploy/verify_live.py https://dkmist08--trustlens.us-east.modal.run --out primary.json
python deploy/verify_live.py https://hari-work036--trustlens.us-east.modal.run --compare primary.json
TRUSTLENS_LIVE_BACKEND_URL=https://dkmist08--trustlens.us-east.modal.run npm --prefix tests/frontend run test:live:strict
```

`test:live` also accepts a partially loaded or rules-only backend, so it can be run against a local server without models. `test:live:strict` is the release gate: it fails unless health is `ready`, both students are loaded on CPU with the checkpoint IDs in `evaluation/deployed_models.json`, mock mode is off, and a real analysis returns available predictions from both models.

For a live presentation, keep one warm container on the primary to avoid the cold start. This costs CPU time while idle, so redeploy without the variable afterwards:

```bash
TRUSTLENS_MIN_CONTAINERS=1 MODAL_PROFILE=dkmist08 modal deploy deploy/modal_app.py
```

To release a change:
1. Build `frontend/dist` once and deploy the same build to both targets, backup first.
2. Verify the backup with `verify_live.py` and `test:live:strict`. Do not deploy the primary if either fails.
3. Deploy and verify the primary, comparing it with the backup using `--compare`.

Containers from the previous version can keep answering for about a minute after `modal deploy`. Before verifying, check that the served `index.html` and assets match the local build (SHA-256).

Each deploy is a numbered version in `modal app history trustlens`. To return to the previous release, run `MODAL_PROFILE=<target> modal app rollback trustlens <version>`.

## Verification

`deploy/verify_live.py` fails unless:
- both students are loaded with the manifest versions, on CPU, and mock mode is off;
- the four SPA routes and all seven API endpoints work;
- security and cache headers are present;
- redaction with reassessment, comparison, the 10,000-character limit (413 above it) and genuine predictions on synthetic probes all work.

### Corrections release (Modal v4, 2026-12-08)

Results are stored in `evaluation/results/live_verification_corrections.json`.

| | dkmist08 | hari-work036 |
|---|---|---|
| Strict checks | 28/28 | 28/28 |
| Unmocked browser suite, strict production mode | 6/6 | 6/6 |
| Targeted checks of the six corrections | 14/14 | 14/14 |
| Served frontend bundle identical to the release build (SHA-256) | yes | yes |
| Probe predictions identical to the backup and to the previous release | yes | yes |
| Warm `/api/analyze`, server time, median of 5 | 66 ms | 65 ms |
| 10,000-character request (4 windows), round trip | 3.4 s | 3.4 s |

Cold start was not re-measured for this release; model loading is unchanged.

### Previous release (Modal v3, 2026-12-08)

Results are stored in `evaluation/results/live_verification.json`.

| | dkmist08 | hari-work036 |
|---|---|---|
| Strict checks | 28/28 | 28/28 |
| Unmocked browser suite, strict production mode | 5/5 | 5/5 |
| Served frontend bundle identical to the release build (SHA-256) | yes | yes |
| Probe predictions identical to the backup and to the previous release | yes | yes |
| Warm `/api/analyze`, server time, median of 5 | 62 ms | 98 ms |
| 10,000-character request (4 windows), round trip | 3.2 s | 3.9 s |

The cold start, measured on a fresh backup container and including model load, was 22.5 s. The release before that measured 20.3 s on dkmist08 and 15.6 s on hari-work036.

The probe outputs (labels, scores, entities, rules, warnings) are identical on both. An earlier run of the same checks gave cold starts of 16–17 s and warm medians of 57–61 ms. Compared with the previous ednilfire deployment, labels, scores, entities and rules were also identical. The only differences were the new review warnings.

## Resource use and cost

- **Idle:** no containers run when idle, so there is no compute cost.
- **Active:** each active container uses 4 vCPU and 6 GB, and stays up 10 minutes after the last request.
- **Storage:** about 0.5 GB of checkpoints per hosting workspace, plus the training runs kept for provenance.
- **Billing check:** `modal billing summary` on 2026-12-07 showed no billed cost on either workspace; usage was covered by included credits and free storage.

## Security and privacy controls

- **Request limits:** a 256 KB body limit and a 10,000-character text limit, counted in Unicode code points. The rate limit is 30 POST/min per IP, in memory and per container.
- **Headers:** CSP `default-src 'self'` with no external origins, `nosniff`, `frame-ancestors 'none'` and HSTS. `/api/*` responses are `no-store`.
- **Logging:** logs contain request metadata only, never submitted text or detected values. The application does not intentionally persist inputs.
- **Retention:** Modal's own infrastructure retention has not been verified independently. Use synthetic data in demonstrations.
- **Secrets:** no secrets are required at runtime. Modal credentials stay in each user's local Modal profile and are never committed.

## Frontend build notes

- **Toolchain:** Node.js ≥ 20 and npm ≥ 10. Build with `npm --prefix frontend ci && npm --prefix frontend run build`, which produces `frontend/dist/` (git-ignored).
- **API paths:** production uses relative `/api/*` paths. Mock data is compiled in only for `vite dev` with `VITE_USE_MOCKS=true` (see `frontend/.env.example`).
- **SPA routes:** `/`, `/redact`, `/evaluation` and `/methodology` fall back to `index.html`. Unknown `/api/*` paths return a JSON 404; a wrong method on a known API path returns a JSON 405 with an `Allow` header.
- **Caching:** `/assets/*` is immutable; `index.html` is `no-cache`.
- **Bundling:** Tabler and Chart.js are bundled locally, so no CDN is used. Licence notices are in `frontend/THIRD_PARTY_NOTICES.md`.

## Local offline demo (fallback)

```bash
# models/gptoss_student and models/mistral_student, see docs/reproducibility.md §5
npm --prefix frontend ci && npm --prefix frontend run build
TRUSTLENS_MODEL_DIR=models python -m uvicorn app.main:app --app-dir backend --port 8000
# open http://127.0.0.1:8000
```

Without checkpoints, the API reports the models as `not_loaded` and returns rules-only assessments with a `model_unavailable` warning. It never substitutes predictions. Development mock mode (`TRUSTLENS_MOCK=1`, flagged `mock: true`) is refused when `TRUSTLENS_ENV=production`.
