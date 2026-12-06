"""Export the FastAPI OpenAPI schema to shared/openapi.json (no model loading)."""
import json, os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("TRUSTLENS_FRONTEND_DIST", str(ROOT / "__no_dist__"))
from app.main import app  # noqa: E402
spec = app.openapi()
(ROOT / "shared" / "openapi.json").write_text(json.dumps(spec, indent=2), encoding="utf-8")
print("paths:", list(spec["paths"]))
