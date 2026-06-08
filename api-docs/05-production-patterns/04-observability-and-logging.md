# Observability & Logging for the Tavily API

> Production pattern for making Tavily usage (`https://api.tavily.com`) measurable, traceable, and debuggable.

## Summary

Every Tavily call returns a `request_id` and a `response_time`. Capture these in **structured logs**, propagate a **trace/correlation ID** across agent steps, emit **metrics** (latency, error rate, cache hit rate, credits/day), build **dashboards and alerts**, and **redact the API key** from everything you log. Good observability turns "the search feature feels slow / expensive" into a precise, attributable signal.

## Why It Matters

- `request_id` is what Tavily support needs to investigate a specific call.
- `response_time` lets you separate provider latency from your own overhead.
- Without metrics you cannot tell whether a cost spike is more traffic, more advanced searches, or a cache regression.
- Logging the `Authorization` header by accident leaks your key — a security incident.

## What to Log (Structured)

Log one structured JSON event per Tavily call. Fields:

| Field | Source | Purpose |
|-------|--------|---------|
| `request_id` | Tavily response | Correlate with provider |
| `response_time` | Tavily response | Provider latency |
| `client_latency_ms` | Your timer | End-to-end incl. network |
| `endpoint` | Your code | `/search`, `/extract`, ... |
| `search_depth` / `topic` | Request | Cost & quality attribution |
| `query` (or hash) | Request | Debugging (consider hashing for PII) |
| `max_results` | Request | Cost attribution |
| `estimated_credits` | Derived | Cost tracking |
| `status` | HTTP | Success/error |
| `cache` | Your cache | `hit` / `miss` |
| `trace_id` / `user_id` / `agent_step` | Your context | Tracing |

> Never log the `Authorization` header, the raw API key, or full response bodies containing untrusted web content at INFO level.

## Logging Wrapper (Python)

```python
import os, time, json, logging, hashlib
import httpx

BASE = "https://api.tavily.com"
KEY = os.environ["TAVILY_API_KEY"]  # never hardcode

logger = logging.getLogger("tavily")
logging.basicConfig(level=logging.INFO)

SECRET_PATTERNS = (KEY,) if KEY else ()

def _redact(text: str) -> str:
    for s in SECRET_PATTERNS:
        if s:
            text = text.replace(s, "***REDACTED***")
    return text

def _credits(endpoint: str, depth: str | None) -> int:
    if endpoint == "search":
        return 2 if depth == "advanced" else 1
    return 0  # Verification needed for other endpoints

def tavily(endpoint: str, body: dict, *, trace_id: str = "-",
           user_id: str = "-", agent_step: str = "-", timeout: float = 30.0):
    depth = body.get("search_depth")
    start = time.perf_counter()
    status = "error"
    request_id = None
    resp_time = None
    try:
        resp = httpx.post(f"{BASE}/{endpoint}",
                          headers={"Authorization": f"Bearer {KEY}",
                                   "Content-Type": "application/json"},
                          json=body, timeout=timeout)
        status = str(resp.status_code)
        if resp.status_code == 200:
            data = resp.json()
            request_id = data.get("request_id")
            resp_time = data.get("response_time")
            return data
        resp.raise_for_status()
    finally:
        event = {
            "event": "tavily_call",
            "endpoint": endpoint,
            "status": status,
            "request_id": request_id,
            "response_time": resp_time,
            "client_latency_ms": round((time.perf_counter() - start) * 1000, 1),
            "search_depth": depth,
            "topic": body.get("topic"),
            "max_results": body.get("max_results"),
            "query_hash": hashlib.sha256(
                str(body.get("query", "")).encode()).hexdigest()[:12],
            "estimated_credits": _credits(endpoint, depth),
            "trace_id": trace_id,
            "user_id": user_id,
            "agent_step": agent_step,
        }
        logger.info(_redact(json.dumps(event)))
```

## Logging Wrapper (TypeScript, concise)

```typescript
import crypto from "node:crypto";
const BASE = "https://api.tavily.com";
const KEY = process.env.TAVILY_API_KEY!;

export async function tavily(endpoint: string, body: any, ctx: any = {}) {
  const start = performance.now();
  let status = "error", requestId: string | null = null, respTime: number | null = null;
  try {
    const res = await fetch(`${BASE}/${endpoint}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    status = String(res.status);
    if (!res.ok) throw new Error(`Tavily ${res.status}`);
    const data = await res.json();
    requestId = data.request_id; respTime = data.response_time;
    return data;
  } finally {
    console.log(JSON.stringify({
      event: "tavily_call", endpoint, status,
      request_id: requestId, response_time: respTime,
      client_latency_ms: +(performance.now() - start).toFixed(1),
      search_depth: body.search_depth, topic: body.topic,
      query_hash: crypto.createHash("sha256")
        .update(String(body.query ?? "")).digest("hex").slice(0, 12),
      estimated_credits: endpoint === "search"
        ? (body.search_depth === "advanced" ? 2 : 1) : 0,
      ...ctx,
    }));
  }
}
```

## Tracing Across Agent Steps

Generate a `trace_id` per task and pass it (plus an incrementing `agent_step`) into every Tavily call. This lets you reconstruct the full chain of searches an agent made for one user request and attribute latency/cost to it.

```mermaid
sequenceDiagram
    participant U as User request (trace_id=abc)
    participant A as Agent
    participant T as Tavily
    U->>A: task
    A->>T: /search (trace_id=abc, step=1) -> request_id=r1
    A->>T: /extract (trace_id=abc, step=2) -> request_id=r2
    A->>T: /search (trace_id=abc, step=3) -> request_id=r3
    A-->>U: answer
    Note over A,T: All three logged under trace_id=abc
```

## Metrics to Emit

| Metric | Type | Why |
|--------|------|-----|
| `tavily.requests.total{endpoint,status}` | counter | Volume & error rate |
| `tavily.latency.client_ms` | histogram | Your end-to-end latency |
| `tavily.response_time` | histogram | Provider-side latency |
| `tavily.errors.total{status}` | counter | 429/5xx tracking |
| `tavily.cache.hit_ratio` | gauge | Caching effectiveness |
| `tavily.credits.daily` | counter | Cost trend |
| `tavily.retries.total` | counter | Instability signal |

**Error rate** = `errors / requests`. **Cache hit rate** = `hits / (hits + misses)`. **Credits/day** = sum of `estimated_credits` (reconcile against `GET /usage`).

## Dashboards & Alerts

Recommended panels: requests/min by endpoint, error rate, p50/p95/p99 client latency vs `response_time`, cache hit ratio, estimated credits/day vs plan limit.

Recommended alerts:

| Alert | Condition |
|-------|-----------|
| Elevated error rate | `errors/requests > 5%` over 5 min |
| Rate-limit pressure | `429` count rising |
| Latency regression | p95 client latency > threshold |
| Cache regression | hit ratio drops below baseline |
| Budget | credits/day projects over plan (cross-ref `GET /usage`) |

## Redacting Keys from Logs

- Send the key only in the `Authorization` header — never in URLs, query strings, or bodies.
- Add a redaction filter that scrubs the key value from any log line (as in the wrapper).
- Disable verbose HTTP client logging in production (some clients log full headers at DEBUG).
- Scrub before logs leave the process (ship to your aggregator already redacted).
- Treat response bodies as untrusted: do not dump full web content at INFO.

## Common Mistakes

- Not capturing `request_id`, so support tickets are unactionable.
- Logging the `Authorization` header or full key (key leak).
- Free-text logs you cannot query/aggregate — use structured JSON.
- No `trace_id`, so agent multi-step behavior is unattributable.
- Computing cost from logs only, never reconciling with `GET /usage`.
- Logging full user queries when they may contain PII (hash or scrub).

## Best-Practice Checklist

- [ ] Structured JSON log per call with `request_id` + `response_time`.
- [ ] `trace_id` and `agent_step` propagated across all calls.
- [ ] API key redacted from every log path; no header logging.
- [ ] Metrics: latency, error rate, cache hit rate, credits/day, retries.
- [ ] Dashboards + alerts for error rate, latency, 429s, budget.
- [ ] Credits reconciled against `GET /usage` periodically.
- [ ] Query logged as hash if it may contain PII.
- [ ] Untrusted response content not dumped at INFO.

## AI-Agent Notes

- Tag each agent tool invocation with `agent_step` and the tool name so you can see exactly which step caused a slow/expensive/failed search.
- Emit a per-task rollup (total credits, total latency, number of searches) for cost-per-task analysis.
- Correlate `request_id` chains to debug "the agent went in circles" — repeated identical `query_hash` values are a tell.

> Verification needed: confirm `request_id` / `response_time` presence on all endpoints and per-endpoint credit costs at https://docs.tavily.com.
