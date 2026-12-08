"""TrustLens FastAPI application.

Environment variables
  TRUSTLENS_ENV               development | production (production forbids mock mode)
  TRUSTLENS_MOCK              1 = fake student outputs (development only; responses carry mock=true)
  TRUSTLENS_MODEL_DIR         directory containing gptoss_student/ and mistral_student/
  TRUSTLENS_FRONTEND_DIST     built SPA directory (served same-origin if present)
  TRUSTLENS_SHARED_DIR        directory with demo_examples.json (default: <repo>/shared)
  TRUSTLENS_RESULTS_DIR       directory with metrics_summary.json (default: <repo>/evaluation/results)
  TRUSTLENS_CORS_ORIGINS      comma-separated dev origins (default: none -> same-origin only)
  TRUSTLENS_RATE_LIMIT        POST requests per minute per client IP (default 30)
  TRUSTLENS_TIMEOUT_S         per-request processing timeout (default 30)
  TRUSTLENS_REQUIRE_MODELS    1 = return 503 instead of a rules-only assessment when no model is loaded
  TRUSTLENS_DISABLE_PRESIDIO  1 = pattern-only PII detection (tests / constrained environments)
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import threading
import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import schemas as S
from .methodology import methodology
from .models import MODEL_SPECS, ModelRegistry
from .pii import Detector
from .pipeline import DISCLAIMER, Pipeline
from .redaction import redact

ROOT = Path(__file__).resolve().parents[2]
log = logging.getLogger("trustlens.api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

ENV = os.environ.get("TRUSTLENS_ENV", "development")
MOCK = os.environ.get("TRUSTLENS_MOCK", "0") == "1"
if ENV == "production" and MOCK:
    raise RuntimeError("Mock mode is forbidden in production")
RATE = int(os.environ.get("TRUSTLENS_RATE_LIMIT", "30"))
TIMEOUT_S = float(os.environ.get("TRUSTLENS_TIMEOUT_S", "30"))
REQUIRE_MODELS = os.environ.get("TRUSTLENS_REQUIRE_MODELS", "0") == "1"
MAX_BODY_BYTES = 256 * 1024
SHARED_DIR = Path(os.environ.get("TRUSTLENS_SHARED_DIR", ROOT / "shared"))
RESULTS_DIR = Path(os.environ.get("TRUSTLENS_RESULTS_DIR", ROOT / "evaluation" / "results"))
DIST = Path(os.environ.get("TRUSTLENS_FRONTEND_DIST", ROOT / "frontend" / "dist"))


class MockRegistry(ModelRegistry):
    """Development-only stand-in: deterministic pseudo-labels from a text hash. Never used in production."""

    def load(self):
        pass

    def health(self):
        return {mid: {"status": "loaded", "version": "mock", "teacher": spec["teacher"], "device": "mock", "detail": "MOCK MODE"}
                for mid, spec in MODEL_SPECS.items()}

    def count_tokens(self, text):
        return len(text.split())

    def predict(self, text):
        out = {}
        for i, (mid, spec) in enumerate(MODEL_SPECS.items()):
            h = int(hashlib.sha256((mid + text).encode()).hexdigest(), 16)
            lab = ["LOW", "MEDIUM", "HIGH"][h % 3]
            sc = {"LOW": 0.2, "MEDIUM": 0.2, "HIGH": 0.2}
            sc[lab] = 0.6
            out[mid] = {"model_id": mid, "display_name": spec["display_name"], "teacher": spec["teacher"], "status": "available",
                        "label": lab, "scores": sc, "scores_calibrated": False, "chunks_evaluated": 1,
                        "chunk_aggregation": "single_window", "version": "mock", "error": None}
        return out


class RateLimiter:
    def __init__(self, per_minute: int):
        self.per_minute = per_minute
        self.hits = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self.lock:
            q = self.hits[key]
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= self.per_minute:
                return False
            q.append(now)
            if len(self.hits) > 10000:  # bound memory
                for k in list(self.hits)[:5000]:
                    if not self.hits[k]:
                        del self.hits[k]
            return True


def build_pipeline() -> Pipeline:
    registry = MockRegistry() if MOCK else ModelRegistry()
    registry.load()
    detector = Detector(use_presidio=os.environ.get("TRUSTLENS_DISABLE_PRESIDIO", "0") != "1")
    return Pipeline(registry, detector)


@asynccontextmanager
async def lifespan(app: FastAPI):
    if getattr(app.state, "pipeline", None) is None:
        app.state.pipeline = await run_in_threadpool(build_pipeline)
    h = app.state.pipeline.registry.health()
    log.info("startup env=%s mock=%s models=%s detector=%s", ENV, MOCK,
             {k: v["status"] for k, v in h.items()}, app.state.pipeline.detector.engine)
    yield


app = FastAPI(title="TrustLens API", version=S.API_VERSION, lifespan=lifespan,
              description="Interactive privacy-risk assessment. Offsets are UTF-16 code units, end-exclusive.",
              docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
app.state.pipeline = None
app.state.limiter = RateLimiter(RATE)

_origins = [o.strip() for o in os.environ.get("TRUSTLENS_CORS_ORIGINS", "").split(",") if o.strip()]
if _origins:
    app.add_middleware(CORSMiddleware, allow_origins=_origins, allow_methods=["GET", "POST"], allow_headers=["Content-Type"], max_age=600)


def err(status: int, code: str, message: str, request_id: Optional[str], details=None, headers=None) -> JSONResponse:
    body = {"error": {"code": code, "message": message, "details": details or [], "request_id": request_id}}
    return JSONResponse(status_code=status, content=body, headers={**(headers or {}), "Cache-Control": "no-store"})


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; "
       "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'")


@app.middleware("http")
async def guard(request: Request, call_next):
    rid = uuid.uuid4().hex[:16]
    request.state.request_id = rid
    t0 = time.perf_counter()
    path = request.url.path
    if request.method == "POST" and path.startswith("/api/"):
        cl = request.headers.get("content-length")
        if cl and cl.isdigit() and int(cl) > MAX_BODY_BYTES:
            return _finalize(err(413, "text_too_long", f"Request body exceeds {MAX_BODY_BYTES} bytes", rid), request, rid, t0)
        if not app.state.limiter.allow(client_ip(request)):
            return _finalize(err(429, "rate_limited", "Too many requests; try again in a minute", rid), request, rid, t0)
    try:
        response = await call_next(request)
    except Exception as e:  # pragma: no cover
        log.error("unhandled_error path=%s error=%s rid=%s", path, type(e).__name__, rid)
        response = err(500, "internal_error", "Internal server error", rid)
    return _finalize(response, request, rid, t0)


def _finalize(response, request: Request, rid: str, t0: float):
    """Common response decoration (also for early 413/429 returns): request ID, security and cache headers, metadata log."""
    path = request.url.path
    response.headers["X-Request-ID"] = rid
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = CSP
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif path.startswith("/assets/") and response.status_code == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    if ENV == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    # privacy: log only metadata, never text or entity values
    log.info("request method=%s path=%s status=%s ms=%.1f rid=%s", request.method, path, response.status_code,
             (time.perf_counter() - t0) * 1000, rid)
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    rid = getattr(request.state, "request_id", None)
    details = []
    too_long = False
    for e in exc.errors():
        loc = [str(x) for x in e.get("loc", []) if x != "body"]
        field = ".".join(loc) or None
        if e.get("type") == "string_too_long" and loc and loc[-1] in ("text", "original_text", "edited_text"):
            too_long = True
        details.append({"field": field, "message": e.get("msg", "invalid")})  # msg never echoes input values
    if too_long:
        return err(413, "text_too_long", f"Text exceeds {S.MAX_TEXT_CHARS} characters. Split it into smaller parts; TrustLens does not truncate input silently.", rid, details)
    return err(422, "validation_error", "Request validation failed", rid, details)


@app.exception_handler(StarletteHTTPException)
async def http_handler(request: Request, exc: StarletteHTTPException):
    rid = getattr(request.state, "request_id", None)
    code = {404: "not_found", 405: "method_not_allowed", 400: "bad_request"}.get(exc.status_code, "error")
    return err(exc.status_code, code, str(exc.detail), rid, headers=getattr(exc, "headers", None))  # keeps e.g. Allow on 405


def _ctx(req: S.AssessmentContext) -> dict:
    return {"audience": req.audience.value, "text_type": req.text_type.value, "purpose": req.purpose.value,
            "data_origin": req.data_origin.value, "context_note": req.context_note}


def _check_text(text: str, rid: str, field: str = "text") -> Optional[JSONResponse]:
    if not text.strip():
        return err(422, "validation_error", "Text is empty or whitespace only", rid, [{"field": field, "message": "must contain non-whitespace characters"}])
    if "\x00" in text:
        return err(422, "validation_error", "Text contains NUL characters", rid, [{"field": field, "message": "NUL characters are not allowed"}])
    return None


def _models_gate(rid) -> Optional[JSONResponse]:
    if REQUIRE_MODELS and not any(v["status"] == "loaded" for v in app.state.pipeline.registry.health().values()):
        return err(503, "models_unavailable", "No student model is loaded", rid)
    return None


async def _run(fn, rid, *args):
    try:
        return await asyncio.wait_for(run_in_threadpool(fn, *args), timeout=TIMEOUT_S)
    except asyncio.TimeoutError:
        return err(504, "timeout", f"Processing exceeded {TIMEOUT_S:.0f} s", rid)


def _analyze(text: str, ctx: dict, rid: str) -> dict:
    out = app.state.pipeline.analyze(text, ctx, rid)
    if MOCK:
        out["mock"] = True
        out["warnings"].insert(0, {"code": "mock_response", "message": "MOCK MODE: student model outputs are fake (development only)."})
    return out


ERR_RESPONSES = {413: {"model": S.ErrorResponse}, 422: {"model": S.ErrorResponse}, 429: {"model": S.ErrorResponse},
                 500: {"model": S.ErrorResponse}, 503: {"model": S.ErrorResponse}, 504: {"model": S.ErrorResponse}}


@app.get("/api/health", response_model=S.HealthResponse)
async def health():
    p = app.state.pipeline
    h = p.registry.health()
    n = sum(v["status"] == "loaded" for v in h.values())
    status = "ready" if n == 2 else ("partial" if n == 1 else "unavailable")
    return {"status": status, "models": h,
            "pii_detector": {"status": "degraded" if p.detector.analyzer is None else "ready", "engine": p.detector.engine},
            "mock_mode": MOCK, "api_version": S.API_VERSION,
            "limits": {"max_text_chars": S.MAX_TEXT_CHARS, "max_context_note_chars": S.MAX_CONTEXT_NOTE_CHARS,
                       "max_entity_ids": S.MAX_ENTITY_IDS, "rate_limit_per_minute": RATE}}


@app.post("/api/analyze", response_model=S.AnalyzeResponse, responses=ERR_RESPONSES)
async def analyze(req: S.AnalyzeRequest, request: Request):
    rid = request.state.request_id
    if (e := _check_text(req.text, rid)) or (e := _models_gate(rid)):
        return e
    return await _run(_analyze, rid, req.text, _ctx(req), rid)


def _redact(req: S.RedactRequest, rid: str):
    p = app.state.pipeline
    det = p.detect(req.text)
    by_id = {e["id"]: e for e in det.entities}
    if req.entity_ids is None:
        selected = [e for e in det.entities if e["redactable"]]
        skipped = []
    else:
        unknown = [i for i in req.entity_ids if i not in by_id]
        if unknown:
            return err(422, "unknown_entity_ids", "Some entity IDs do not match the server-side detections for this text. Re-analyze the current text and try again.",
                       rid, [{"field": "entity_ids", "message": i[:40]} for i in unknown[:50]])
        selected = [by_id[i] for i in dict.fromkeys(req.entity_ids) if by_id[i]["redactable"]]
        skipped = [i for i in dict.fromkeys(req.entity_ids) if not by_id[i]["redactable"]]
    text_out, applied = redact(req.text, selected, req.style.value)
    out = {"request_id": rid, "redacted_text": text_out, "applied": applied, "skipped_entity_ids": skipped,
           "reassessment": None, "warnings": [], "disclaimer": DISCLAIMER, "offset_encoding": "utf-16"}
    if skipped:
        out["warnings"].append({"code": "not_redactable", "message": "Some selected items are references or full placeholders and were left unchanged."})
    if req.reassess:
        out["reassessment"] = _analyze(text_out, _ctx(req), rid)
    return out


@app.post("/api/redact", response_model=S.RedactResponse, responses=ERR_RESPONSES)
async def redact_ep(req: S.RedactRequest, request: Request):
    rid = request.state.request_id
    if e := _check_text(req.text, rid):
        return e
    return await _run(_redact, rid, req, rid)


def _compare(req: S.CompareRequest, rid: str):
    ctx = _ctx(req)
    a = _analyze(req.original_text, ctx, rid)
    b = _analyze(req.edited_text, ctx, rid)
    rank = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}
    d = rank[b["final_risk"]] - rank[a["final_risk"]]
    conf = lambda r: [e for e in r["entities"] if e["status"] in ("confirmed", "uncertain")]  # noqa: E731
    return {"request_id": rid, "original": a, "edited": b,
            "delta": {"original_risk": a["final_risk"], "edited_risk": b["final_risk"],
                      "change": "decreased" if d < 0 else ("increased" if d > 0 else "unchanged"),
                      "original_entity_count": len(conf(a)), "edited_entity_count": len(conf(b)),
                      "remaining_high_sensitivity": sum(e["sensitivity"] == "high" for e in conf(b)),
                      "same_model_versions": a["model_versions"] == b["model_versions"]},
            "disclaimer": DISCLAIMER}


@app.post("/api/compare", response_model=S.CompareResponse, responses=ERR_RESPONSES)
async def compare(req: S.CompareRequest, request: Request):
    rid = request.state.request_id
    if (e := _check_text(req.original_text, rid, "original_text")) or (e := _check_text(req.edited_text, rid, "edited_text")) or (e := _models_gate(rid)):
        return e
    return await _run(_compare, rid, req, rid)


@app.get("/api/metrics", response_model=S.MetricsResponse)
async def metrics():
    p = RESULTS_DIR / "metrics_summary.json"
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return {"generated_at": None, "sections": [{"id": "status", "title": "Evaluation not yet available", "provenance": "incomplete"}]}


@app.get("/api/examples", response_model=S.ExamplesResponse)
async def examples():
    return json.loads((SHARED_DIR / "demo_examples.json").read_text(encoding="utf-8"))


@app.get("/api/methodology", response_model=S.MethodologyResponse)
async def methodology_ep():
    return methodology()


def _known_api_methods(path: str) -> set:
    """Methods served by the explicit /api/* routes for this exact path (all API paths are static)."""
    methods = set()
    for r in app.routes:
        if getattr(r, "path", None) == path and r.path != "/api/{rest:path}" and getattr(r, "methods", None):
            methods |= set(r.methods)
    return methods


@app.api_route("/api/{rest:path}", methods=["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"], include_in_schema=False)
async def api_not_found(rest: str, request: Request):
    allowed = _known_api_methods(request.url.path)
    if allowed:  # known endpoint, unsupported method
        return err(405, "method_not_allowed", "Method Not Allowed", request.state.request_id,
                   headers={"Allow": ", ".join(sorted(allowed))})
    return err(404, "not_found", "Unknown API route", request.state.request_id)


# ------------------------------------------------------------------ SPA serving
if DIST.exists() and (DIST / "index.html").exists():
    if (DIST / "assets").exists():
        app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa(full_path: str):
        candidate = (DIST / full_path).resolve()
        if full_path and candidate.is_file() and DIST.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})
