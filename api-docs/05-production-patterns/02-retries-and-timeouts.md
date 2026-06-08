# Retries & Timeouts for the Tavily API

> Production pattern for making Tavily calls (`https://api.tavily.com`) resilient to transient failures, slow responses, and rate limits.

## Summary

Network calls fail. The Tavily API can return `429` (rate limit / out of credits) or `5xx` (transient server errors), and advanced searches take longer than basic ones. A correct client sets a sensible **timeout**, **retries only the right errors** with **exponential backoff + jitter**, caps total attempts, and uses a **circuit breaker** to stop hammering a failing dependency.

## Why It Matters

- A missing timeout means one slow request can hang a worker indefinitely, exhausting your pool.
- Retrying non-retryable errors (`401`, `422`, `400`) wastes time and, for `422`, will never succeed.
- Naive immediate retries create thundering-herd load and make `429` worse.
- Without a circuit breaker, a Tavily outage cascades into your own latency and timeouts.

## Which Status Codes to Retry

| Status | Meaning | Retry? | Notes |
|--------|---------|--------|-------|
| `200` | Success | — | Done |
| `400` | Bad request | No | Fix the request |
| `401` | Bad/missing API key | **No** | Fix credentials; retrying never helps |
| `422` | Validation error `{"detail":[...]}` | **No** | Malformed params; fix payload |
| `429` | Rate limit / out of credits | **Yes** | Backoff; honor `Retry-After` if present |
| `500/502/503/504` | Server / gateway error | **Yes** | Transient |
| Timeout / connection reset | Network | **Yes** | Transient |

```python
RETRYABLE_STATUS = {429, 500, 502, 503, 504}
NON_RETRYABLE_STATUS = {400, 401, 422}
```

## Timeouts

Set timeouts based on `search_depth`. Advanced search aggregates and processes more, so it is slower. Use a longer timeout for advanced/`/crawl`/`/extract` of many URLs.

| Operation | Suggested total timeout |
|-----------|-------------------------|
| `search_depth: "basic"` | 10–15 s |
| `search_depth: "advanced"` | 30–45 s |
| `/extract` (few URLs) | 20–30 s |
| `/extract` (many URLs) / `/crawl` | 60–120 s |
| `/map` | 30–60 s |

> Always set both a connect timeout and a read timeout. The `response_time` field in successful responses helps you calibrate real-world values.

## Exponential Backoff with Jitter

Wait progressively longer between attempts, with random jitter to desynchronize concurrent clients:

```
delay = min(cap, base * 2 ** attempt)   # exponential
sleep = random_between(0, delay)        # full jitter
```

Full jitter (random between 0 and the computed delay) spreads retries best and is the recommended strategy.

## Python Implementation

```python
import os, time, random, httpx

BASE = "https://api.tavily.com"
KEY = os.environ["TAVILY_API_KEY"]  # never hardcode

RETRYABLE = {429, 500, 502, 503, 504}
NON_RETRYABLE = {400, 401, 422}

class TavilyError(Exception):
    def __init__(self, status, body):
        self.status, self.body = status, body
        super().__init__(f"Tavily {status}: {body}")

def tavily_call(endpoint: str, body: dict, *,
                max_attempts: int = 5,
                base: float = 0.5, cap: float = 20.0,
                timeout: float = 30.0):
    headers = {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"}
    last_exc = None

    for attempt in range(max_attempts):
        try:
            resp = httpx.post(f"{BASE}/{endpoint}", headers=headers,
                              json=body, timeout=timeout)
            if resp.status_code == 200:
                return resp.json()
            if resp.status_code in NON_RETRYABLE:
                raise TavilyError(resp.status_code, resp.text)  # do NOT retry
            if resp.status_code in RETRYABLE:
                # honor Retry-After on 429 if provided
                ra = resp.headers.get("Retry-After")
                if resp.status_code == 429 and ra and ra.isdigit():
                    sleep = float(ra)
                else:
                    delay = min(cap, base * (2 ** attempt))
                    sleep = random.uniform(0, delay)  # full jitter
                last_exc = TavilyError(resp.status_code, resp.text)
            else:
                raise TavilyError(resp.status_code, resp.text)
        except (httpx.TimeoutException, httpx.TransportError) as e:
            last_exc = e
            delay = min(cap, base * (2 ** attempt))
            sleep = random.uniform(0, delay)

        if attempt < max_attempts - 1:
            time.sleep(sleep)

    raise last_exc

# Usage
result = tavily_call("search",
    {"query": "latest ai news", "search_depth": "advanced", "topic": "news"},
    timeout=40.0)
```

## JavaScript / TypeScript Implementation

```typescript
const BASE = "https://api.tavily.com";
const KEY = process.env.TAVILY_API_KEY!; // never hardcode

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const NON_RETRYABLE = new Set([400, 401, 422]);

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function tavilyCall(
  endpoint: string,
  body: Record<string, unknown>,
  { maxAttempts = 5, base = 500, cap = 20_000, timeoutMs = 30_000 } = {},
) {
  let lastErr: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(`${BASE}/${endpoint}`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) return await res.json();

      const text = await res.text();
      if (NON_RETRYABLE.has(res.status)) {
        throw new Error(`Tavily ${res.status} (no retry): ${text}`);
      }
      if (!RETRYABLE.has(res.status)) {
        throw new Error(`Tavily ${res.status}: ${text}`);
      }

      lastErr = new Error(`Tavily ${res.status}: ${text}`);
      const ra = res.headers.get("Retry-After");
      const delay = (res.status === 429 && ra && /^\d+$/.test(ra))
        ? Number(ra) * 1000
        : Math.random() * Math.min(cap, base * 2 ** attempt); // full jitter
      if (attempt < maxAttempts - 1) await sleep(delay);
    } catch (e) {
      // includes AbortError (timeout) and network errors
      if (e instanceof Error && e.message.includes("no retry")) throw e;
      lastErr = e;
      if (attempt < maxAttempts - 1) {
        await sleep(Math.random() * Math.min(cap, base * 2 ** attempt));
      }
    }
  }
  throw lastErr;
}
```

## Circuit Breaker Pattern

When Tavily is failing repeatedly, stop sending requests for a cooldown window so you fail fast and let it recover.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures >= threshold
    Open --> HalfOpen: cooldown elapsed
    HalfOpen --> Closed: trial succeeds
    HalfOpen --> Open: trial fails
```

| State | Behavior |
|-------|----------|
| Closed | Normal; requests pass through, failures counted |
| Open | Reject immediately for `cooldown` seconds (fail fast) |
| Half-Open | Allow one trial request; success closes, failure re-opens |

```python
import time

class CircuitBreaker:
    def __init__(self, threshold=5, cooldown=30):
        self.threshold, self.cooldown = threshold, cooldown
        self.failures = 0
        self.state = "closed"
        self.opened_at = 0.0

    def allow(self) -> bool:
        if self.state == "open":
            if time.time() - self.opened_at >= self.cooldown:
                self.state = "half_open"
                return True
            return False
        return True

    def record_success(self):
        self.failures = 0
        self.state = "closed"

    def record_failure(self):
        self.failures += 1
        if self.state == "half_open" or self.failures >= self.threshold:
            self.state = "open"
            self.opened_at = time.time()

breaker = CircuitBreaker()

def guarded_call(endpoint, body, **kw):
    if not breaker.allow():
        raise RuntimeError("Tavily circuit open; failing fast")
    try:
        result = tavily_call(endpoint, body, **kw)
        breaker.record_success()
        return result
    except Exception:
        breaker.record_failure()
        raise
```

## Common Mistakes

- No timeout, or only a connect timeout — slow responses hang workers.
- Retrying `401`/`422`/`400` (they will never succeed; `401` may even imply auth misconfig).
- Fixed-delay retries with no jitter → thundering herd, worsening `429`.
- Ignoring `Retry-After` on `429`.
- Unbounded retries — always cap `max_attempts`.
- Retrying non-idempotent long jobs (e.g. starting a new `/crawl`) blindly, duplicating work — track the job by `request_id` instead.
- No circuit breaker, so an outage turns into a latency storm on your side.

## Best-Practice Checklist

- [ ] Timeout set per operation (longer for advanced/extract/crawl).
- [ ] Retry only `429` and `5xx` (and network/timeouts).
- [ ] Never retry `400`, `401`, `422`.
- [ ] Exponential backoff with **full jitter**.
- [ ] Honor `Retry-After` header on `429`.
- [ ] `max_attempts` capped (e.g. 3–5).
- [ ] Circuit breaker around the Tavily client.
- [ ] Failures logged with `request_id` and status (see observability doc).
- [ ] Coordinate with caching to avoid retrying queries you can serve from cache.

## AI-Agent Notes

- Agents often launch many parallel Tavily calls; without jitter they synchronize and trip `429`. Jitter is essential at agent scale.
- Surface retry exhaustion to the agent as a clear, structured error so it can fall back (e.g. try a narrower query or a different tool) rather than loop.
- Combine the circuit breaker with the agent's tool-selection logic: when open, tell the agent the web tool is temporarily unavailable.

> Verification needed: confirm whether Tavily returns a `Retry-After` header on 429 and exact 5xx semantics at https://docs.tavily.com.
