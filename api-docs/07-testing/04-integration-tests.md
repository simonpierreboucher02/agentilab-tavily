# Integration Tests (Live API)

Integration tests hit the **real** Tavily API to confirm the endpoints accept your requests and return correctly-shaped data. They cost credits, so they are:

- **Gated** behind `TAVILY_API_KEY` — skipped entirely when the key is absent (so CI without secrets stays green).
- **Cheap** — `search_depth="basic"`, tiny `max_results`, no `/crawl` in the default run.
- **Shape-only** — they assert structure and invariants, never exact web content.

## Environment

```bash
export TAVILY_API_KEY="tvly-..."   # never commit this
```

In CI, store it as a secret. Pull requests from forks won't see the secret, so the suite auto-skips — which is the correct behavior.

---

## Python (pytest)

`test_integration.py`:

```python
import os
import httpx
import pytest

BASE = "https://api.tavily.com"
API_KEY = os.getenv("TAVILY_API_KEY")

# Skip the whole module if no key is configured.
pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not API_KEY, reason="TAVILY_API_KEY not set"),
]

HEADERS = {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def client():
    with httpx.Client(timeout=30.0, headers=HEADERS) as c:
        yield c


def is_url(s):
    return isinstance(s, str) and s.startswith(("http://", "https://"))


def test_search_shape(client):
    r = client.post(f"{BASE}/search", json={
        "query": "what is the tavily api",
        "search_depth": "basic",
        "max_results": 3,
    })
    assert r.status_code == 200
    body = r.json()
    # Required top-level keys.
    for key in ("query", "results", "response_time", "request_id"):
        assert key in body, f"missing {key}"
    assert isinstance(body["results"], list)
    assert len(body["results"]) >= 1            # well-known query → non-empty
    first = body["results"][0]
    for key in ("title", "url", "content", "score"):
        assert key in first
    assert is_url(first["url"])
    assert 0.0 <= float(first["score"]) <= 1.0
    assert float(body["response_time"]) > 0


def test_search_with_answer(client):
    r = client.post(f"{BASE}/search", json={
        "query": "what is retrieval augmented generation",
        "search_depth": "basic",
        "max_results": 2,
        "include_answer": True,
    })
    assert r.status_code == 200
    body = r.json()
    assert body.get("answer")                   # answer present and non-empty
    assert isinstance(body["answer"], str)


def test_extract_shape(client):
    r = client.post(f"{BASE}/extract", json={
        "urls": ["https://docs.tavily.com"],
        "extract_depth": "basic",
    })
    assert r.status_code == 200
    body = r.json()
    assert "results" in body and "failed_results" in body
    # Either it extracted or it failed gracefully — both are valid shapes.
    assert isinstance(body["results"], list)
    assert isinstance(body["failed_results"], list)
    if body["results"]:
        assert is_url(body["results"][0]["url"])


def test_usage_shape(client):
    r = client.get(f"{BASE}/usage")
    assert r.status_code == 200
    body = r.json()
    assert "key" in body and "account" in body
    assert "usage" in body["key"] and "limit" in body["key"]


def test_invalid_key_is_401():
    with httpx.Client(timeout=15.0) as c:
        r = c.post(f"{BASE}/search",
                   headers={"Authorization": "Bearer definitely-invalid-key"},
                   json={"query": "x", "max_results": 1})
    assert r.status_code == 401


def test_missing_query_is_422(client):
    r = client.post(f"{BASE}/search", json={"max_results": 1})  # no query
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert any(d["loc"][-1] == "query" for d in detail)
```

Register the marker in `pytest.ini` / `pyproject.toml`:

```ini
[pytest]
markers =
    integration: live API tests, requires TAVILY_API_KEY (costs credits)
```

Run:

```bash
pytest -m integration -v          # only when key is set; auto-skips otherwise
pytest -m "not integration"       # fast unit-only run for every PR
```

---

## JavaScript / TypeScript (Vitest)

`integration.test.js`:

```js
import { describe, it, expect } from "vitest";

const BASE = "https://api.tavily.com";
const API_KEY = process.env.TAVILY_API_KEY;
const headers = { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" };
const isUrl = (s) => typeof s === "string" && /^https?:\/\//.test(s);

// describe.skipIf skips the whole block when no key is present.
describe.skipIf(!API_KEY)("Tavily live integration", () => {
  it("search returns the documented shape", async () => {
    const res = await fetch(`${BASE}/search`, {
      method: "POST", headers,
      body: JSON.stringify({ query: "what is the tavily api", search_depth: "basic", max_results: 3 }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    for (const k of ["query", "results", "response_time", "request_id"]) expect(body).toHaveProperty(k);
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.results.length).toBeGreaterThanOrEqual(1);
    expect(isUrl(body.results[0].url)).toBe(true);
    expect(body.results[0].score).toBeGreaterThanOrEqual(0);
    expect(body.results[0].score).toBeLessThanOrEqual(1);
  });

  it("extract returns results + failed_results", async () => {
    const res = await fetch(`${BASE}/extract`, {
      method: "POST", headers,
      body: JSON.stringify({ urls: ["https://docs.tavily.com"], extract_depth: "basic" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("results");
    expect(body).toHaveProperty("failed_results");
  });

  it("usage returns key + account", async () => {
    const res = await fetch(`${BASE}/usage`, { headers });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("key.usage");
    expect(body).toHaveProperty("account.current_plan");
  });

  it("invalid key returns 401", async () => {
    const res = await fetch(`${BASE}/search`, {
      method: "POST",
      headers: { Authorization: "Bearer invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ query: "x", max_results: 1 }),
    });
    expect(res.status).toBe(401);
  });
});
```

---

## Smoke-test script (all endpoints)

A standalone script you can run locally or as a scheduled CI job to confirm every endpoint is reachable. It uses the cheapest possible parameters and prints a pass/fail line per endpoint. `/crawl` and `/map` are **beta** and consume more credits — they are off by default; pass `--beta` to include them.

`smoke_test.py`:

```python
#!/usr/bin/env python3
"""Tavily smoke test: hit every endpoint cheaply, assert shape, print PASS/FAIL."""
import os, sys, json
import httpx

BASE = "https://api.tavily.com"
KEY = os.getenv("TAVILY_API_KEY")
if not KEY:
    print("SKIP: TAVILY_API_KEY not set"); sys.exit(0)

H = {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"}
INCLUDE_BETA = "--beta" in sys.argv
failures = 0


def check(name, ok, info=""):
    global failures
    status = "PASS" if ok else "FAIL"
    if not ok:
        failures += 1
    print(f"[{status}] {name} {info}")


with httpx.Client(timeout=60.0, headers=H) as c:
    # /search
    r = c.post(f"{BASE}/search",
               json={"query": "tavily api", "search_depth": "basic", "max_results": 1})
    check("POST /search", r.status_code == 200 and r.json().get("results") is not None,
          f"(status={r.status_code})")

    # /extract
    r = c.post(f"{BASE}/extract",
               json={"urls": ["https://docs.tavily.com"], "extract_depth": "basic"})
    check("POST /extract",
          r.status_code == 200 and "failed_results" in r.json(),
          f"(status={r.status_code})")

    # /usage
    r = c.get(f"{BASE}/usage")
    check("GET /usage",
          r.status_code == 200 and "key" in r.json(),
          f"(status={r.status_code})")

    if INCLUDE_BETA:
        # /map (beta)
        r = c.post(f"{BASE}/map", json={"url": "https://docs.tavily.com"})
        check("POST /map (beta)",
              r.status_code == 200 and "results" in r.json(),
              f"(status={r.status_code})")

        # /crawl (beta) — most expensive; keep limits tiny
        r = c.post(f"{BASE}/crawl",
                   json={"url": "https://docs.tavily.com", "max_depth": 1, "limit": 1})
        check("POST /crawl (beta)",
              r.status_code == 200 and "results" in r.json(),
              f"(status={r.status_code})")

print(f"\n{'OK' if failures == 0 else 'FAILURES: ' + str(failures)}")
sys.exit(1 if failures else 0)
```

> Verification needed: confirm exact `/map` and `/crawl` request parameter names (`url`, `max_depth`, `limit`) with https://docs.tavily.com — these endpoints are in beta and their schema may change.

Run:

```bash
python smoke_test.py          # search + extract + usage
python smoke_test.py --beta   # also map + crawl (more credits)
```

---

## CI wiring (GitHub Actions example)

```yaml
name: tests
on: [push, pull_request]
jobs:
  unit:                       # always runs, no key, no credits
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: pip install -e .[test]
      - run: pytest -m "not integration" -v

  integration:                # nightly only, uses the secret
    if: github.event_name == 'schedule'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: pip install -e .[test]
      - env:
          TAVILY_API_KEY: ${{ secrets.TAVILY_API_KEY }}
        run: pytest -m integration -v
```

```yaml
on:
  schedule:
    - cron: "0 6 * * *"       # 06:00 UTC nightly
```

## Best-practice checklist

- [ ] Suite is skipped when `TAVILY_API_KEY` is unset.
- [ ] All searches use `basic` depth and `max_results` ≤ 3.
- [ ] Assertions check shape/invariants, never exact content.
- [ ] `/crawl` and `/map` are opt-in, not in the default run.
- [ ] Integration runs on a schedule, not on every PR push.
- [ ] A smoke-test script covers all endpoints and exits non-zero on failure.
