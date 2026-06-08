# Unit Tests for a Tavily Client Wrapper

These are complete, runnable unit tests for a Tavily client wrapper. They use mocked HTTP (no network, no credits) and cover: successful parsing, `401`, `422`, `429` retry behavior, timeout, and empty results.

We first define a small wrapper to test, then test it. Fixtures referenced here are the ones from `02-mock-api-responses.md`.

---

## Python (pytest)

### The wrapper under test — `tavily_client.py`

```python
import time
import httpx

BASE_URL = "https://api.tavily.com"


class TavilyError(Exception): ...
class TavilyAuthError(TavilyError): ...
class TavilyValidationError(TavilyError):
    def __init__(self, message, detail):
        super().__init__(message)
        self.detail = detail
class TavilyRateLimitError(TavilyError): ...
class TavilyTimeoutError(TavilyError): ...


class SearchResult:
    __slots__ = ("title", "url", "content", "score", "raw_content")
    def __init__(self, d):
        self.title = d["title"]
        self.url = d["url"]
        self.content = d["content"]
        self.score = d["score"]
        self.raw_content = d.get("raw_content")


class SearchResponse:
    def __init__(self, d):
        self.query = d["query"]
        self.answer = d.get("answer")
        self.images = d.get("images", [])
        self.results = [SearchResult(r) for r in d.get("results", [])]
        self.response_time = d["response_time"]
        self.request_id = d["request_id"]


class TavilyClient:
    def __init__(self, api_key, *, timeout=10.0, max_retries=2, backoff=0.01,
                 client=None):
        if not api_key:
            raise ValueError("api_key is required")
        self.api_key = api_key
        self.timeout = timeout
        self.max_retries = max_retries
        self.backoff = backoff
        self._client = client or httpx.Client(timeout=timeout)

    def _headers(self):
        return {"Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json"}

    def search(self, query, *, search_depth="basic", max_results=5,
               topic="general", include_answer=False):
        body = {
            "query": query,
            "search_depth": search_depth,
            "max_results": max_results,
            "topic": topic,
            "include_answer": include_answer,
        }
        attempt = 0
        while True:
            try:
                resp = self._client.post(
                    f"{BASE_URL}/search", headers=self._headers(), json=body,
                )
            except httpx.TimeoutException as e:
                raise TavilyTimeoutError(str(e)) from e

            if resp.status_code == 200:
                return SearchResponse(resp.json())
            if resp.status_code == 401:
                raise TavilyAuthError(
                    resp.json().get("detail", {}).get("error", "Unauthorized"))
            if resp.status_code == 422:
                detail = resp.json().get("detail")
                raise TavilyValidationError("Validation failed", detail)
            if resp.status_code == 429:
                if attempt < self.max_retries:
                    time.sleep(self.backoff * (2 ** attempt))
                    attempt += 1
                    continue
                raise TavilyRateLimitError("Rate limit / out of credits")
            raise TavilyError(f"Unexpected status {resp.status_code}")
```

### Tests — `test_tavily_client.py`

```python
import json, pathlib
import httpx, respx, pytest

from tavily_client import (
    TavilyClient, TavilyAuthError, TavilyValidationError,
    TavilyRateLimitError, TavilyTimeoutError,
)

FIX = pathlib.Path(__file__).parent / "fixtures"
load = lambda n: json.loads((FIX / n).read_text())

SEARCH_URL = "https://api.tavily.com/search"


@pytest.fixture
def client():
    return TavilyClient("test-key", backoff=0.0, max_retries=2)


@respx.mock
def test_search_success_parses(client):
    respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(200, json=load("search_success.json")))
    res = client.search("what is rag", max_results=2)
    assert res.query == "what is retrieval augmented generation"
    assert len(res.results) == 2
    assert res.results[0].score == 0.94
    assert res.results[0].raw_content is None
    assert res.request_id.startswith("req_")


@respx.mock
def test_search_sends_correct_request(client):
    route = respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(200, json=load("search_success.json")))
    client.search("hello", search_depth="advanced", max_results=3,
                  include_answer=True)
    sent = route.calls.last.request
    assert sent.headers["authorization"] == "Bearer test-key"
    body = json.loads(sent.content)
    assert body == {
        "query": "hello", "search_depth": "advanced", "max_results": 3,
        "topic": "general", "include_answer": True,
    }


@respx.mock
def test_search_empty_results(client):
    respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(200, json=load("search_empty.json")))
    res = client.search("nonexistent")
    assert res.results == []
    assert res.answer is None


@respx.mock
def test_401_raises_auth_error(client):
    respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(401, json=load("error_401.json")))
    with pytest.raises(TavilyAuthError) as exc:
        client.search("x")
    assert "Unauthorized" in str(exc.value)


@respx.mock
def test_422_raises_validation_error(client):
    respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(422, json=load("error_422.json")))
    with pytest.raises(TavilyValidationError) as exc:
        client.search("")
    assert exc.value.detail[0]["loc"] == ["body", "query"]
    assert exc.value.detail[0]["msg"] == "Field required"


@respx.mock
def test_429_retries_then_succeeds(client):
    route = respx.post(SEARCH_URL).mock(side_effect=[
        httpx.Response(429, json=load("error_429.json")),
        httpx.Response(429, json=load("error_429.json")),
        httpx.Response(200, json=load("search_success.json")),
    ])
    res = client.search("x")          # max_retries=2 → 3rd call wins
    assert route.call_count == 3
    assert len(res.results) == 2


@respx.mock
def test_429_exhausts_retries_then_raises(client):
    respx.post(SEARCH_URL).mock(
        return_value=httpx.Response(429, json=load("error_429.json")))
    with pytest.raises(TavilyRateLimitError):
        client.search("x")            # 1 initial + 2 retries = 3 attempts


@respx.mock
def test_timeout_is_wrapped(client):
    respx.post(SEARCH_URL).mock(side_effect=httpx.ConnectTimeout("slow"))
    with pytest.raises(TavilyTimeoutError):
        client.search("x")


def test_missing_key_rejected():
    with pytest.raises(ValueError):
        TavilyClient("")
```

Run:

```bash
pip install httpx respx pytest
pytest -v
```

---

## JavaScript / TypeScript (Vitest; Jest-compatible)

### The wrapper under test — `tavilyClient.js`

```js
const BASE_URL = "https://api.tavily.com";

export class TavilyError extends Error {}
export class TavilyAuthError extends TavilyError {}
export class TavilyValidationError extends TavilyError {
  constructor(message, detail) { super(message); this.detail = detail; }
}
export class TavilyRateLimitError extends TavilyError {}
export class TavilyTimeoutError extends TavilyError {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class TavilyClient {
  constructor(apiKey, { timeout = 10000, maxRetries = 2, backoff = 1, fetchImpl = fetch } = {}) {
    if (!apiKey) throw new Error("apiKey is required");
    this.apiKey = apiKey;
    this.timeout = timeout;
    this.maxRetries = maxRetries;
    this.backoff = backoff;
    this.fetch = fetchImpl;
  }

  headers() {
    return { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" };
  }

  async search(query, { searchDepth = "basic", maxResults = 5, topic = "general", includeAnswer = false } = {}) {
    const body = JSON.stringify({
      query, search_depth: searchDepth, max_results: maxResults,
      topic, include_answer: includeAnswer,
    });

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), this.timeout);
      let resp;
      try {
        resp = await this.fetch(`${BASE_URL}/search`, {
          method: "POST", headers: this.headers(), body, signal: ctrl.signal,
        });
      } catch (e) {
        if (e.name === "AbortError") throw new TavilyTimeoutError("request timed out");
        throw e;
      } finally {
        clearTimeout(t);
      }

      if (resp.status === 200) return await resp.json();
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 401) throw new TavilyAuthError(data?.detail?.error ?? "Unauthorized");
      if (resp.status === 422) throw new TavilyValidationError("Validation failed", data.detail);
      if (resp.status === 429) {
        if (attempt < this.maxRetries) { await sleep(this.backoff * 2 ** attempt); continue; }
        throw new TavilyRateLimitError("Rate limit / out of credits");
      }
      throw new TavilyError(`Unexpected status ${resp.status}`);
    }
  }
}
```

### Tests — `tavilyClient.test.js`

```js
import { describe, it, expect, vi } from "vitest";
import {
  TavilyClient, TavilyAuthError, TavilyValidationError,
  TavilyRateLimitError, TavilyTimeoutError,
} from "./tavilyClient.js";

import searchSuccess from "./fixtures/search_success.json";
import searchEmpty from "./fixtures/search_empty.json";
import error401 from "./fixtures/error_401.json";
import error422 from "./fixtures/error_422.json";
import error429 from "./fixtures/error_429.json";

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const makeClient = (fetchImpl) =>
  new TavilyClient("test-key", { fetchImpl, backoff: 0, maxRetries: 2 });

describe("TavilyClient.search", () => {
  it("parses a successful response", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, searchSuccess));
    const res = await makeClient(fetchImpl).search("what is rag", { maxResults: 2 });
    expect(res.results).toHaveLength(2);
    expect(res.results[0].score).toBe(0.94);
    expect(res.request_id).toMatch(/^req_/);
  });

  it("sends the correct request", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, searchSuccess));
    await makeClient(fetchImpl).search("hello", { searchDepth: "advanced", maxResults: 3, includeAnswer: true });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.tavily.com/search");
    expect(opts.headers.Authorization).toBe("Bearer test-key");
    expect(JSON.parse(opts.body)).toEqual({
      query: "hello", search_depth: "advanced", max_results: 3,
      topic: "general", include_answer: true,
    });
  });

  it("handles empty results", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(200, searchEmpty));
    const res = await makeClient(fetchImpl).search("nonexistent");
    expect(res.results).toEqual([]);
  });

  it("throws TavilyAuthError on 401", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(401, error401));
    await expect(makeClient(fetchImpl).search("x")).rejects.toBeInstanceOf(TavilyAuthError);
  });

  it("throws TavilyValidationError on 422 with detail", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(422, error422));
    await expect(makeClient(fetchImpl).search("")).rejects.toMatchObject({
      detail: [{ loc: ["body", "query"], msg: "Field required" }],
    });
  });

  it("retries on 429 then succeeds", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(429, error429))
      .mockResolvedValueOnce(jsonResponse(429, error429))
      .mockResolvedValueOnce(jsonResponse(200, searchSuccess));
    const res = await makeClient(fetchImpl).search("x");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(res.results).toHaveLength(2);
  });

  it("throws TavilyRateLimitError after exhausting retries", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(429, error429));
    await expect(makeClient(fetchImpl).search("x")).rejects.toBeInstanceOf(TavilyRateLimitError);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 1 + 2 retries
  });

  it("wraps timeouts", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    await expect(makeClient(fetchImpl).search("x")).rejects.toBeInstanceOf(TavilyTimeoutError);
  });

  it("rejects missing key", () => {
    expect(() => new TavilyClient("")).toThrow();
  });
});
```

Run:

```bash
npm i -D vitest
npx vitest run
# Jest works too: rename imports and use jest.fn() instead of vi.fn()
```

---

## Coverage checklist

- [x] Success parsing into typed objects
- [x] Outbound request shape (URL, auth header, body)
- [x] Empty `results: []`
- [x] `401` → auth error
- [x] `422` → validation error, surfacing `detail`
- [x] `429` → retry with backoff, success after transient failures
- [x] `429` → exhausts retries, raises rate-limit error
- [x] Timeout → wrapped timeout error
- [x] Constructor rejects empty key
