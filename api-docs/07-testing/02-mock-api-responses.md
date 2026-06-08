# Mock API Responses & HTTP Interception

To unit-test a Tavily integration without spending credits or touching the network, intercept HTTP at the boundary and return recorded fixtures. This page gives you (1) realistic fixture JSON for every response you care about, and (2) how to wire those fixtures into Python (`responses`, `respx`) and JS (`nock`, `msw`).

All fixtures below are modeled on the documented Tavily response shapes (verified 2026-05-31). Store them under `tests/fixtures/`.

## Fixtures

### `search_success.json`

```json
{
  "query": "what is retrieval augmented generation",
  "follow_up_questions": null,
  "answer": "Retrieval-Augmented Generation (RAG) is a technique that combines a retrieval system with a generative model: relevant documents are fetched from an external source and supplied to the model as context so its output is grounded in up-to-date, verifiable information.",
  "images": [],
  "results": [
    {
      "title": "Retrieval-Augmented Generation (RAG) Explained",
      "url": "https://example.com/rag-explained",
      "content": "RAG augments a large language model with an external knowledge source. At query time, a retriever selects relevant passages which are concatenated with the prompt...",
      "score": 0.94,
      "raw_content": null
    },
    {
      "title": "A Practical Guide to RAG Pipelines",
      "url": "https://example.org/rag-guide",
      "content": "A typical RAG pipeline has three stages: ingestion (chunk + embed + index), retrieval (embed the query, search the vector store), and generation...",
      "score": 0.88,
      "raw_content": null
    }
  ],
  "response_time": 1.42,
  "request_id": "req_2c9f1b7a-4e3d-4f0a-9b21-7a3e6d8c1f55"
}
```

### `search_with_raw_content.json`

```json
{
  "query": "tavily api pricing",
  "follow_up_questions": null,
  "answer": null,
  "images": [],
  "results": [
    {
      "title": "Tavily Pricing",
      "url": "https://example.com/pricing",
      "content": "Plans are credit-based. The free tier includes a monthly credit allowance...",
      "score": 0.81,
      "raw_content": "# Tavily Pricing\n\nTavily uses a credit-based model. Each search consumes credits depending on depth...\n\n## Plans\n- Free\n- Pay-as-you-go\n- Enterprise"
    }
  ],
  "response_time": 2.07,
  "request_id": "req_8d4a2e10-1c33-4a99-b6f2-90aa3e1d77bc"
}
```

### `search_empty.json`

```json
{
  "query": "asdkjfhqwoeiruzxcvmnb nonexistent term 7f3a",
  "follow_up_questions": null,
  "answer": null,
  "images": [],
  "results": [],
  "response_time": 0.63,
  "request_id": "req_0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9"
}
```

### `extract_success.json`

```json
{
  "results": [
    {
      "url": "https://example.com/article",
      "title": "Example Article",
      "raw_content": "# Example Article\n\nThis is the full extracted body text of the page, cleaned of navigation and boilerplate.\n\nParagraph two continues here."
    }
  ],
  "failed_results": [],
  "response_time": 1.11,
  "request_id": "req_f0e1d2c3-b4a5-6978-8a9b-0c1d2e3f4a5b"
}
```

### `extract_partial_failure.json`

```json
{
  "results": [
    {
      "url": "https://example.com/ok",
      "title": "OK Page",
      "raw_content": "Successfully extracted content."
    }
  ],
  "failed_results": [
    {
      "url": "https://example.com/blocked",
      "error": "Failed to fetch the URL."
    }
  ],
  "response_time": 1.95,
  "request_id": "req_aabbccdd-1122-3344-5566-77889900aabb"
}
```

> Verification needed: confirm the exact key names inside `failed_results[]` (e.g. `error`) with https://docs.tavily.com.

### `error_401.json` (HTTP 401)

```json
{
  "detail": {
    "error": "Unauthorized: missing or invalid API key."
  }
}
```

### `error_422.json` (HTTP 422)

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "query"],
      "msg": "Field required",
      "input": {
        "search_depth": "basic"
      }
    }
  ]
}
```

### `error_429.json` (HTTP 429)

```json
{
  "detail": {
    "error": "Rate limit exceeded or out of credits."
  }
}
```

> Verification needed: confirm the exact `429` body shape with https://docs.tavily.com; some plans distinguish rate-limit from out-of-credits.

### `usage.json` (HTTP 200, `GET /usage`)

```json
{
  "key": {
    "usage": 1234,
    "limit": 100000,
    "search_usage": 1000,
    "crawl_usage": 50,
    "extract_usage": 150,
    "map_usage": 20,
    "research_usage": 14
  },
  "account": {
    "current_plan": "pay_as_you_go",
    "plan_usage": 1234,
    "plan_limit": 100000,
    "paygo_usage": 0,
    "paygo_limit": 50000
  }
}
```

## Python interception

### Option A — `responses` (for `requests`)

```python
# pip install responses
import json, pathlib
import responses
import requests

FIX = pathlib.Path(__file__).parent / "fixtures"

def load(name):
    return json.loads((FIX / name).read_text())

@responses.activate
def test_search_success_intercepted():
    responses.add(
        responses.POST,
        "https://api.tavily.com/search",
        json=load("search_success.json"),
        status=200,
    )
    r = requests.post(
        "https://api.tavily.com/search",
        headers={"Authorization": "Bearer test-key"},
        json={"query": "what is rag", "max_results": 2},
        timeout=10,
    )
    assert r.status_code == 200
    body = r.json()
    assert body["results"][0]["score"] == 0.94
    # Inspect the request that was actually sent:
    sent = responses.calls[0].request
    assert sent.headers["Authorization"] == "Bearer test-key"
    assert json.loads(sent.body)["query"] == "what is rag"

@responses.activate
def test_search_401_intercepted():
    responses.add(
        responses.POST, "https://api.tavily.com/search",
        json=load("error_401.json"), status=401,
    )
    r = requests.post("https://api.tavily.com/search",
                      headers={"Authorization": "Bearer bad"},
                      json={"query": "x"}, timeout=10)
    assert r.status_code == 401
    assert "Unauthorized" in r.json()["detail"]["error"]
```

### Option B — `respx` (for `httpx`, sync or async)

```python
# pip install respx httpx
import json, pathlib
import httpx, respx

FIX = pathlib.Path(__file__).parent / "fixtures"
load = lambda n: json.loads((FIX / n).read_text())

@respx.mock
def test_search_with_respx():
    route = respx.post("https://api.tavily.com/search").mock(
        return_value=httpx.Response(200, json=load("search_success.json"))
    )
    with httpx.Client() as client:
        r = client.post("https://api.tavily.com/search",
                        headers={"Authorization": "Bearer test-key"},
                        json={"query": "what is rag"})
    assert route.called
    assert r.json()["request_id"].startswith("req_")

@respx.mock
def test_search_429_with_respx():
    respx.post("https://api.tavily.com/search").mock(
        return_value=httpx.Response(429, json=load("error_429.json"))
    )
    with httpx.Client() as client:
        r = client.post("https://api.tavily.com/search",
                        headers={"Authorization": "Bearer k"},
                        json={"query": "x"})
    assert r.status_code == 429
```

## JavaScript / TypeScript interception

### Option A — `nock` (Node, intercepts `http`/`fetch` via Node)

```js
// npm i -D nock
import nock from "nock";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const load = (n) => JSON.parse(readFileSync(path.join(FIX, n), "utf8"));

test("search success via nock", async () => {
  nock("https://api.tavily.com")
    .post("/search")
    .reply(200, load("search_success.json"));

  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ query: "what is rag", max_results: 2 }),
  });
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body.results[0].score).toBe(0.94);
});

test("search 422 via nock", async () => {
  nock("https://api.tavily.com").post("/search").reply(422, load("error_422.json"));
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: "Bearer k", "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(res.status).toBe(422);
  const body = await res.json();
  expect(body.detail[0].loc).toEqual(["body", "query"]);
});
```

### Option B — `msw` (works in Node and the browser)

```js
// npm i -D msw
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import searchSuccess from "./fixtures/search_success.json" assert { type: "json" };
import error401 from "./fixtures/error_401.json" assert { type: "json" };

const server = setupServer(
  http.post("https://api.tavily.com/search", async ({ request }) => {
    const auth = request.headers.get("authorization");
    if (auth !== "Bearer good-key") {
      return HttpResponse.json(error401, { status: 401 });
    }
    return HttpResponse.json(searchSuccess, { status: 200 });
  })
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

test("msw returns 401 for bad key", async () => {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: "Bearer bad", "Content-Type": "application/json" },
    body: JSON.stringify({ query: "x" }),
  });
  expect(res.status).toBe(401);
});
```

## Tips

- **Keep fixtures real.** Generate them once from a live call (redact nothing sensitive — there are no secrets in responses, but scrub `request_id` if you prefer stable values), then commit them.
- **One fixture per scenario.** Don't reuse a success fixture to simulate errors; you'll forget which is which.
- **Assert the outbound request too** (`responses.calls`, `nock` matchers, `msw` `request`), so a refactor that drops the auth header or mangles the body is caught.
- **Set `onUnhandledRequest: "error"`** (msw) / use `nock.disableNetConnect()` so an accidental real network call fails loudly in unit tests.
