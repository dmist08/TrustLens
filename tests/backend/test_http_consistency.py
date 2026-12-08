"""F-05 / F-06 regression: HTTP method handling, early-error header consistency and methodology privacy wording."""
from app import main

SECURITY_HEADERS = ("x-request-id", "x-content-type-options", "x-frame-options", "referrer-policy",
                    "permissions-policy", "content-security-policy")


def _assert_envelope(r, status, code):
    assert r.status_code == status
    body = r.json()["error"]
    assert body["code"] == code and body["request_id"] == r.headers["x-request-id"]
    assert r.headers["cache-control"] == "no-store"
    for h in SECURITY_HEADERS:
        assert h in r.headers, h


def test_wrong_method_on_known_endpoint_is_405_with_allow(make_client):
    c = make_client()
    r = c.get("/api/analyze")
    _assert_envelope(r, 405, "method_not_allowed")
    assert r.headers["allow"] == "POST"
    for path in ("/api/redact", "/api/compare"):
        r = c.get(path)
        assert r.status_code == 405 and r.headers["allow"] == "POST"
    r = c.post("/api/health")
    _assert_envelope(r, 405, "method_not_allowed")
    assert "GET" in r.headers["allow"]


def test_options_on_known_endpoint_is_405_with_allow(make_client):
    r = make_client().options("/api/health")
    _assert_envelope(r, 405, "method_not_allowed")
    assert "GET" in r.headers["allow"] and "POST" not in r.headers["allow"]


def test_unknown_api_paths_stay_404_for_every_method(make_client):
    c = make_client()
    for method in ("get", "post", "put", "delete", "patch", "options"):
        r = getattr(c, method)("/api/nope")
        _assert_envelope(r, 404, "not_found")
        assert "allow" not in r.headers


def test_known_endpoints_still_work(make_client):
    c = make_client()
    assert c.get("/api/health").status_code == 200
    assert c.post("/api/analyze", json={"text": "The meeting moved to Thursday."}).status_code == 200
    assert c.get("/api/methodology").status_code == 200


def test_early_413_body_limit_has_common_headers(make_client):
    c = make_client()
    big = b'{"text": "' + b"a" * (main.MAX_BODY_BYTES + 10) + b'"}'
    r = c.post("/api/analyze", content=big, headers={"Content-Type": "application/json"})
    _assert_envelope(r, 413, "text_too_long")


def test_early_429_rate_limit_has_common_headers(make_client):
    c = make_client()
    main.app.state.limiter = main.RateLimiter(1)
    assert c.post("/api/analyze", json={"text": "hello there"}).status_code == 200
    r = c.post("/api/analyze", json={"text": "hello there"})
    _assert_envelope(r, 429, "rate_limited")


def test_methodology_privacy_wording_is_application_scoped(make_client):
    m = make_client().get("/api/methodology").json()
    step1 = next(s for s in m["pipeline"] if s["name"] == "Input validation")
    assert "Nothing is stored" not in step1["detail"]
    assert "not intentionally persisted by the application" in step1["detail"]
    assert "Hosting-provider retention has not been independently verified" in step1["detail"]
    text = " ".join(m["privacy"])
    assert "not intentionally persisted" in text and "not been independently verified" in text
