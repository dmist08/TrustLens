import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("TRUSTLENS_FRONTEND_DIST", str(ROOT / "__no_dist_for_tests__"))
os.environ.setdefault("TRUSTLENS_RATE_LIMIT", "1000")

from app.models import MODEL_SPECS, ModelRegistry  # noqa: E402
from app.pii import Detector  # noqa: E402
from app.pipeline import Pipeline  # noqa: E402


class FakeRegistry(ModelRegistry):
    """Configurable stand-in for the student models (tests only)."""

    def __init__(self, labels=None, unavailable=(), error=()):
        super().__init__(model_root="__none__")
        self.labels = labels or {"gptoss_student": "LOW", "mistral_student": "LOW"}
        self.unavailable, self.error_ids = set(unavailable), set(error)

    def load(self):
        pass

    def health(self):
        return {mid: ({"status": "not_loaded", "version": None, "teacher": s["teacher"], "device": None, "detail": "test"}
                      if mid in self.unavailable else
                      {"status": "loaded", "version": f"{mid}-test", "teacher": s["teacher"], "device": "cpu", "detail": None})
                for mid, s in MODEL_SPECS.items()}

    def count_tokens(self, text):
        return len(text.split())

    def predict(self, text):
        out = {}
        for mid, s in MODEL_SPECS.items():
            base = {"model_id": mid, "display_name": s["display_name"], "teacher": s["teacher"], "scores_calibrated": False,
                    "chunks_evaluated": 0, "chunk_aggregation": None}
            if mid in self.unavailable:
                out[mid] = base | {"status": "unavailable", "label": None, "scores": None, "version": None, "error": "model not loaded"}
            elif mid in self.error_ids:
                out[mid] = base | {"status": "error", "label": None, "scores": None, "version": f"{mid}-test", "error": "inference failed"}
            else:
                lab = self.labels[mid]
                sc = {"LOW": 0.1, "MEDIUM": 0.1, "HIGH": 0.1}
                sc[lab] = 0.8
                out[mid] = base | {"status": "available", "label": lab, "scores": sc, "chunks_evaluated": 1,
                                   "chunk_aggregation": "single_window", "version": f"{mid}-test", "error": None}
        return out


@pytest.fixture(scope="session")
def detector():
    return Detector(use_presidio=True)


@pytest.fixture
def make_client(detector):
    from fastapi.testclient import TestClient
    from app import main

    clients = []

    def _make(registry=None, det=None):
        main.app.state.pipeline = Pipeline(registry or FakeRegistry(), det or detector)
        main.app.state.limiter = main.RateLimiter(1000)
        c = TestClient(main.app)
        c.__enter__()
        clients.append(c)
        return c

    yield _make
    for c in clients:
        c.__exit__(None, None, None)
    main.app.state.pipeline = None
