# Cost Control for the Tavily API

> Production pattern for keeping Tavily credit spend predictable and low at scale.

## Summary

Tavily bills in **credits**. A basic search costs ≈1 credit and an advanced search ≈2 credits; other endpoints consume credits too. Cost control means: picking the cheapest search depth that meets quality needs, capping result counts, caching aggressively, enforcing per-user quotas, batching work, avoiding redundant extracts, and continuously watching usage via `GET /usage` with budget alerts.

## Why It Matters

Uncontrolled usage is the most common way Tavily bills surprise teams. A single buggy loop, an agent that retries without caching, or a public endpoint without quotas can burn an entire plan's credits in minutes and then start returning `429` (out of credits), breaking the product.

## The Credit Model

`GET /usage` returns:

```json
{
  "key": { "...usage for this API key..." },
  "account": {
    "current_plan": "...",
    "plan_usage": 0,
    "plan_limit": 0,
    "paygo_usage": 0,
    "paygo_limit": 0
  }
}
```

- `plan_usage` / `plan_limit` — credits consumed vs included in the plan.
- `paygo_usage` / `paygo_limit` — pay-as-you-go overage beyond the plan.
- `429` is returned when you hit the rate limit **or run out of credits**.

## Cost-Estimation Table

> All credit numbers below are **estimates** and must be confirmed. Only basic ≈1 and advanced ≈2 search are stated by ground-truth facts.

| Operation | Approx credits | Notes |
|-----------|----------------|-------|
| `/search` basic | ≈1 | Cheapest path |
| `/search` advanced | ≈2 | Deeper processing |
| `/extract` per URL | `> Verification needed` | Likely scales with URL count |
| `/crawl` | `> Verification needed` | Likely scales with pages crawled |
| `/map` | `> Verification needed` | Site structure discovery |
| `/usage` (GET) | Typically free | Monitoring endpoint |

> Verification needed: confirm exact per-endpoint and per-URL/per-page credit costs at https://docs.tavily.com.

### Worked monthly estimate (illustrative)

| Workload | Calls/day | Depth | Credits/call | Credits/month (×30) |
|----------|-----------|-------|--------------|---------------------|
| User search | 2,000 | basic | 1 | 60,000 |
| Agent research | 500 | advanced | 2 | 30,000 |
| Daily extracts | 300 | extract | ≈1* | ≈9,000 |
| **Total** | | | | **≈99,000** |

*extract cost is an assumption — verify.

## Levers to Reduce Cost

### 1. Choose basic vs advanced deliberately

Default to `basic`. Use `advanced` only when the task genuinely needs deeper synthesis (research agents, ambiguous queries). This halves per-call cost on the upgraded calls.

```python
def pick_depth(query: str, need_depth: bool) -> str:
    return "advanced" if need_depth else "basic"
```

### 2. Limit `max_results`

Request only what you consume. If you display 5 results, do not fetch 20.

```python
body = {"query": q, "search_depth": "basic", "max_results": 5}
```

### 3. Cache (see 01-caching.md)

Repeated and near-identical queries should never re-bill. Caching is the single biggest cost reducer for read-heavy and agent workloads.

### 4. Per-user / per-tenant quotas

Stop abuse and runaway loops at the source.

```python
import time, redis
r = redis.Redis.from_url(__import__("os").environ["REDIS_URL"])

def check_quota(user_id: str, daily_limit: int = 100) -> bool:
    day = time.strftime("%Y%m%d")
    key = f"quota:{user_id}:{day}"
    used = r.incr(key)
    if used == 1:
        r.expire(key, 86400)
    return used <= daily_limit
```

### 5. Batch & deduplicate

- For `/extract`, send all needed URLs together (and skip URLs already cached) instead of one call per URL in a loop.
- Deduplicate URLs and queries before issuing calls.

### 6. Avoid redundant extracts

If a search already returns sufficient content (e.g. `include_answer` / snippets), do not also `/extract` every result URL. Extract only the URLs you actually need full content for.

## Usage-Monitor Snippet

Poll `GET /usage` on a schedule, compute utilization, and alert before you hit limits.

```python
import os, httpx, logging

BASE = "https://api.tavily.com"
KEY = os.environ["TAVILY_API_KEY"]  # never hardcode
log = logging.getLogger("tavily.usage")

def check_usage(alert_at: float = 0.8):
    resp = httpx.get(f"{BASE}/usage",
                     headers={"Authorization": f"Bearer {KEY}"}, timeout=15)
    resp.raise_for_status()
    acct = resp.json().get("account", {})

    plan_usage = acct.get("plan_usage", 0) or 0
    plan_limit = acct.get("plan_limit", 0) or 0
    paygo_usage = acct.get("paygo_usage", 0) or 0
    paygo_limit = acct.get("paygo_limit", 0) or 0

    if plan_limit:
        pct = plan_usage / plan_limit
        log.info("Tavily plan usage %.1f%% (%s/%s)", pct * 100, plan_usage, plan_limit)
        if pct >= alert_at:
            send_alert(f"Tavily plan at {pct:.0%} ({plan_usage}/{plan_limit})")
    if paygo_limit and paygo_usage / paygo_limit >= alert_at:
        send_alert(f"Tavily PAYGO at {paygo_usage}/{paygo_limit}")

    return acct

def send_alert(msg: str):
    # wire to Slack / PagerDuty / email
    log.warning("BUDGET ALERT: %s", msg)
```

Run it from a cron / scheduled task (e.g. every 15 minutes). Alert at 80% and again at 95%.

## Budget-Alert Flow

```mermaid
flowchart LR
    A[Scheduled job] --> B[GET /usage]
    B --> C{usage / limit >= 80%?}
    C -- no --> D[Log metric]
    C -- yes --> E[Send alert: Slack / PagerDuty]
    E --> F{>= 95%?}
    F -- yes --> G[Throttle / disable non-critical traffic]
```

## Common Mistakes

- Defaulting every call to `search_depth: "advanced"` (2× cost) when basic suffices.
- Fetching large `max_results` you never use.
- No caching → re-billing identical queries.
- No per-user quota on a public endpoint → abuse / runaway loops drain credits.
- Extracting every search-result URL by default.
- Discovering you are out of credits only when users get `429`, instead of alerting at 80%.
- Treating `GET /usage` numbers as real-time-exact for hard billing decisions without confirming semantics.

## Best-Practice Checklist

- [ ] `basic` is the default depth; `advanced` is opt-in per need.
- [ ] `max_results` set to what you actually use.
- [ ] Caching enabled for searches and extracts.
- [ ] Per-user / per-tenant daily quotas enforced.
- [ ] URLs and queries deduplicated; extracts batched.
- [ ] Extract only when search content is insufficient.
- [ ] `GET /usage` polled on a schedule with 80% / 95% alerts.
- [ ] Credits-per-day metric tracked (see observability doc).
- [ ] Graceful degradation when near/at limit (throttle non-critical traffic).

## AI-Agent Notes

- Agents are the biggest cost risk: reasoning loops can issue dozens of advanced searches per task. Cap per-task and per-session credit budgets.
- Give the agent a "search budget" and decrement it per call; when exhausted, force it to conclude from gathered evidence.
- Prefer one well-formed advanced search over many redundant basic ones, or vice versa — measure cost-per-successful-task, not cost-per-call.
- Share a cache across agent steps so re-asked sub-queries cost zero.

> Verification needed: confirm credit costs, `GET /usage` field meanings, and refresh cadence at https://docs.tavily.com.
