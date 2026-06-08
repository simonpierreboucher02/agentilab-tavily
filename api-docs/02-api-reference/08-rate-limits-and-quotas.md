# Rate Limits and Quotas

This page explains Tavily's credit model, per-endpoint costs, the `GET /usage` endpoint and its fields, plan tiers, pay-as-you-go (paygo), `429` handling, and how to monitor consumption programmatically.

## Credit model

Tavily bills usage in **credits**. Different operations consume different amounts.

| Operation                | Approx. cost            | Notes |
|--------------------------|-------------------------|-------|
| Search (`basic`)         | ≈ 1 credit              | Cheapest search. |
| Search (`advanced`)      | ≈ 2 credits             | More relevant chunks, higher cost. |
| Extract                  | Per page consumed       | Exact per-page cost `> Verification needed: confirm with https://docs.tavily.com`. |
| Crawl (beta)             | Per page consumed       | Can be large; bound with `limit`. Exact cost `> Verification needed`. |
| Map (beta)               | Per call/URL            | Cheaper than crawl (no content). Exact cost `> Verification needed`. |

> Exact credit numbers for extract/crawl/map are not independently verified. `> Verification needed: confirm with https://docs.tavily.com`

## Plan tiers

| Tier         | Included credits | Notes |
|--------------|------------------|-------|
| Researcher   | 1000 credits     | Verified plan name with 1000-credit allotment. |
| Other tiers  | —                | Additional paid tiers exist. `> Verification needed: confirm tier names/limits with https://docs.tavily.com` |

- Plans have a `plan_limit` (allotted credits) and `plan_usage` (consumed).
- Beyond plan limits, **pay-as-you-go (paygo)** may apply (see below).

## Pay-as-you-go (paygo)

The account section of `GET /usage` exposes `paygo_usage` and `paygo_limit`, indicating overage billing once plan credits are exhausted.

- `paygo_usage` — credits consumed via pay-as-you-go.
- `paygo_limit` — the paygo ceiling.

`> Verification needed: confirm paygo billing rules with https://docs.tavily.com`

## A note on `research_usage`

Both the `key` and `account` objects include a `research_usage` counter. This implies a (beta) **Research** endpoint exists. `> Verification needed: confirm the Research endpoint and its credit cost with https://docs.tavily.com`

## GET /usage

Returns current usage and limits for your API key and account.

| Property        | Value                                   |
|-----------------|-----------------------------------------|
| **HTTP method** | `GET`                                   |
| **URL path**    | `https://api.tavily.com/usage`          |
| **Auth**        | `Authorization: Bearer <TAVILY_API_KEY>`|
| **Body**        | None                                     |

### Response schema

```json
{
  "key": {
    "usage": 0,
    "limit": 0,
    "search_usage": 0,
    "crawl_usage": 0,
    "extract_usage": 0,
    "map_usage": 0,
    "research_usage": 0
  },
  "account": {
    "current_plan": "Researcher",
    "plan_usage": 0,
    "plan_limit": 1000,
    "search_usage": 0,
    "crawl_usage": 0,
    "extract_usage": 0,
    "map_usage": 0,
    "research_usage": 0,
    "paygo_usage": 0,
    "paygo_limit": 0
  }
}
```

### Field reference

| Object    | Field            | Meaning |
|-----------|------------------|---------|
| `key`     | `usage`          | Credits used by this API key. |
| `key`     | `limit`          | Credit limit for this API key (if set). |
| `key`     | `search_usage`   | Credits this key spent on `/search`. |
| `key`     | `crawl_usage`    | Credits this key spent on `/crawl`. |
| `key`     | `extract_usage`  | Credits this key spent on `/extract`. |
| `key`     | `map_usage`      | Credits this key spent on `/map`. |
| `key`     | `research_usage` | Credits this key spent on Research (beta). |
| `account` | `current_plan`   | Active plan name (e.g., `Researcher`). |
| `account` | `plan_usage`     | Total plan credits consumed. |
| `account` | `plan_limit`     | Total plan credits allotted. |
| `account` | `search_usage`   | Account-wide `/search` credits. |
| `account` | `crawl_usage`    | Account-wide `/crawl` credits. |
| `account` | `extract_usage`  | Account-wide `/extract` credits. |
| `account` | `map_usage`      | Account-wide `/map` credits. |
| `account` | `research_usage` | Account-wide Research credits. |
| `account` | `paygo_usage`    | Pay-as-you-go credits consumed. |
| `account` | `paygo_limit`    | Pay-as-you-go ceiling. |

### curl example

```bash
curl -s "https://api.tavily.com/usage" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}"
```

## 429 handling (rate limit / out of credits)

A `429 Too Many Requests` can mean either **rate limiting** or **exhausted credits**. Handle them differently:

| Cause            | Detection                                  | Action |
|------------------|--------------------------------------------|--------|
| Rate limited     | Bursty traffic; usage below limit          | Exponential backoff with jitter, then retry. |
| Out of credits   | `plan_usage` ≈ `plan_limit` (and paygo capped) | Stop retrying; add credits / upgrade plan. |

```python
import os, time, random, requests

def post_with_429_handling(path, payload, max_retries=4):
    headers = {
        "Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}",
        "Content-Type": "application/json",
    }
    for attempt in range(max_retries):
        r = requests.post(f"https://api.tavily.com{path}", headers=headers,
                          json=payload, timeout=60)
        if r.status_code != 429:
            r.raise_for_status()
            return r.json()
        # Decide: rate limit vs out of credits
        usage = requests.get("https://api.tavily.com/usage", headers=headers,
                             timeout=30).json()
        acct = usage["account"]
        if acct["plan_usage"] >= acct["plan_limit"] and \
           acct["paygo_usage"] >= acct["paygo_limit"]:
            raise RuntimeError("Out of credits — top up your plan.")
        time.sleep(min(2 ** attempt + random.random(), 30))
    raise RuntimeError("Rate limited after retries.")
```

`> Verification needed: confirm whether 429 includes Retry-After headers or a distinct out-of-credits body, via https://docs.tavily.com`

## Monitoring consumption programmatically

### Python snippet

```python
import os
import requests

def check_usage():
    r = requests.get(
        "https://api.tavily.com/usage",
        headers={"Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}"},
        timeout=30,
    )
    r.raise_for_status()
    data = r.json()
    acct = data["account"]
    remaining = acct["plan_limit"] - acct["plan_usage"]
    pct = (acct["plan_usage"] / acct["plan_limit"] * 100) if acct["plan_limit"] else 0
    print(f"Plan: {acct['current_plan']}")
    print(f"Used {acct['plan_usage']}/{acct['plan_limit']} ({pct:.1f}%), "
          f"remaining {remaining}")
    if pct >= 80:
        print("WARNING: over 80% of plan credits consumed.")
    return data

check_usage()
```

### JavaScript snippet

```javascript
async function checkUsage() {
  const res = await fetch("https://api.tavily.com/usage", {
    headers: { Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
  });
  if (!res.ok) throw new Error(`Usage check failed: ${res.status}`);
  const data = await res.json();
  const acct = data.account;
  const remaining = acct.plan_limit - acct.plan_usage;
  const pct = acct.plan_limit ? (acct.plan_usage / acct.plan_limit) * 100 : 0;
  console.log(`Plan: ${acct.current_plan}`);
  console.log(`Used ${acct.plan_usage}/${acct.plan_limit} (${pct.toFixed(1)}%), remaining ${remaining}`);
  if (pct >= 80) console.warn("WARNING: over 80% of plan credits consumed.");
  return data;
}

checkUsage();
```

## Best practices

- Poll `GET /usage` on a schedule and alert at thresholds (e.g., 80% / 95%).
- Prefer `basic` depth where quality allows to conserve credits.
- Bound crawls/maps with `limit` and `max_depth` to prevent runaway consumption.
- Cache results to avoid re-spending credits on identical requests.
- Distinguish rate-limit `429` (retry) from out-of-credits `429` (top up) in alerting.

## Production notes

- Track per-endpoint usage (`search_usage`, `crawl_usage`, etc.) to attribute cost.
- Set internal budgets per workload and halt jobs that would exceed them.
- `GET /usage` itself should not meaningfully consume search credits, but call it judiciously.

## Security notes

- Keep `TAVILY_API_KEY` server-side; usage data reveals account-level information.
- Restrict who can call `GET /usage` in your systems — it exposes plan and billing posture.
- Do not embed the key in dashboards rendered client-side.
