# API Design Philosophy

Tavily's API is deliberately small and opinionated. Understanding the design principles behind it makes it easier to use correctly, predict its behavior, and integrate it cleanly into an AI application. This page explains the *why* behind the API shape.

---

## 1. Single-call simplicity

The defining principle: **one request should do the whole job.** A traditional "search the web and read the pages" workflow requires a SERP API plus a scraper plus a cleaner plus a ranker. Tavily folds all of that behind one endpoint.

```mermaid
flowchart LR
    subgraph DIY[DIY pipeline]
      direction LR
      A1[SERP API] --> A2[Fetch URLs] --> A3[Strip HTML] --> A4[De-boilerplate] --> A5[Rank/trim]
    end
    subgraph TAV[Tavily]
      B1[POST /search]
    end
    DIY -. replaced by .-> TAV
```

You send a query; you get back ranked, cleaned, LLM-ready content. Fewer moving parts means fewer failure modes and less code to maintain.

---

## 2. JSON-in, JSON-out

Every endpoint speaks plain JSON.

- All endpoints are **`POST`** with a JSON body, except **`GET /usage`**.
- Request: `Content-Type: application/json`.
- Response: a flat, predictable JSON object.

This makes Tavily trivial to call from any language and easy to map onto LLM tool/function-calling schemas. There's no XML, no multipart, no SDK lock-in (the SDKs are convenience wrappers, not requirements).

**Canonical request shape:**

```bash
curl -s https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query": "example"}'
```

---

## 3. LLM-optimized output

Tavily's output is shaped for *machines that read text*, not humans scanning a results page.

- Results carry extracted **main content**, not raw HTML.
- Each result has a numeric **`score`** so a model (or your code) can rank/filter.
- An optional synthesized **`answer`** string can be returned directly.
- Fields are stable and named for direct prompt insertion.

**Search response (key fields):**

```json
{
  "query": "...",
  "follow_up_questions": null,
  "answer": "string or null",
  "images": [],
  "results": [
    {
      "title": "...",
      "url": "https://...",
      "content": "cleaned main text",
      "score": 0.97,
      "raw_content": "full text or null"
    }
  ],
  "response_time": 1.23,
  "request_id": "..."
}
```

The presence of `response_time` and `request_id` reflects an operational mindset: every response is observable and supportable.

---

## 4. Basic vs advanced depth (the core tradeoff)

Tavily lets you trade **cost/latency** against **thoroughness** via search depth:

| Depth | Optimized for | Relative cost | Use when |
|---|---|---|---|
| `basic` | Speed, low cost | ~1 credit | Simple lookups, high volume, latency-sensitive |
| `advanced` | Thoroughness, deeper content | ~2 credits | Hard questions, research, best answer quality |

> Verification needed: exact credit cost of `basic` vs `advanced`, and what `advanced` changes internally — confirm with https://docs.tavily.com

This single knob is the main lever you tune in production. Default to `basic`; escalate to `advanced` when answer quality demands it.

---

## 5. Credit-based pricing

Usage is metered in **credits**, not raw request counts, because different operations cost different amounts of work.

- `basic` search ≈ 1 credit; `advanced` search ≈ 2 credits.
- Extract, crawl, and map consume credits according to volume/depth.
- The `GET /usage` endpoint reports per-capability counters: `search_usage`, `crawl_usage`, `extract_usage`, `map_usage`, `research_usage`, plus key-level and account-level totals and limits.

```json
{
  "key": {
    "usage": 0, "limit": 0,
    "search_usage": 0, "crawl_usage": 0,
    "extract_usage": 0, "map_usage": 0, "research_usage": 0
  },
  "account": {
    "current_plan": "Researcher",
    "plan_usage": 0, "plan_limit": 1000,
    "paygo_usage": 0, "paygo_limit": 0
  }
}
```

> Verification needed: exact per-operation credit costs for extract/crawl/map — confirm with https://docs.tavily.com

This means: **monitor credits, not just request counts.** A single advanced search or deep crawl can cost many times a basic search.

---

## 6. Statelessness

Every request is **independent**. Tavily does not maintain session state, conversation memory, or query history between calls. Implications:

- You must pass full context in each request.
- Requests are safe to parallelize and retry (idempotent in effect).
- Any "memory" lives in *your* application, not in Tavily.

This keeps the API horizontally scalable and predictable.

---

## 7. Bearer authentication

Auth is a single HTTP header:

```
Authorization: Bearer <TAVILY_API_KEY>
```

- No OAuth flows, no signed requests, no per-call tokens.
- Development keys are prefixed `tvly-dev-`.
- A missing/invalid key returns **401**:
  ```json
  {"detail": {"error": "Unauthorized: missing or invalid API key."}}
  ```

**Never hardcode keys.** Load from the environment:

```python
import os
api_key = os.environ["TAVILY_API_KEY"]
```

```javascript
const apiKey = process.env.TAVILY_API_KEY;
```

---

## How these principles affect your integration

- **Wrap each endpoint as one tool** — the single-call design maps cleanly to LLM function calling.
- **Tune one knob (`search_depth`)** before reaching for anything else.
- **Budget by credits**, and poll `/usage` to track burn.
- **Keep your own state** (caching, dedup, conversation history).
- **Centralize key loading** from env, and handle 401/422/429 explicitly.

## Common mistakes

- Sending requests without `Content-Type: application/json` (can cause 422).
- Assuming `advanced` is "free better quality" — it costs roughly double.
- Treating the API as stateful (expecting it to remember prior queries).
- Counting requests instead of credits when forecasting cost.

## AI-agent notes

- Surface `search_depth` as a tool parameter and let the agent escalate to `advanced` only when a `basic` result is insufficient.
- Read `request_id` from responses into your logs; it's the support handle if something goes wrong.

---

*Next: [When to use Tavily](./04-when-to-use-tavily.md) · Official docs: https://docs.tavily.com*
