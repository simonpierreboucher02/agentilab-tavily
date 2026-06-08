# Caching Tavily API Responses

> Production pattern for reducing cost, latency, and duplicate calls when integrating the Tavily API (`https://api.tavily.com`).

## Summary

Caching stores the result of a Tavily call (`/search`, `/extract`, `/crawl`, `/map`) so that an identical or equivalent future request can be served from your own store instead of hitting the API again. A well-designed cache cuts credit spend, lowers p95 latency from hundreds/thousands of ms to single-digit ms, and absorbs traffic spikes that would otherwise trip rate limits (429).

## Why It Matters

| Dimension | Without cache | With cache |
|-----------|---------------|-----------|
| Cost | Every call burns credits (basic ≈1, advanced ≈2) | Repeated queries cost 0 credits |
| Latency | Network + provider time (`response_time` field) | Sub-ms to low-ms local read |
| Rate limits | Spikes hit 429 quickly | Cache absorbs duplicate load |
| Determinism | Web results drift between calls | Stable answer within TTL window |
| Resilience | Outage = no data | Stale-but-valid data still served |

In agent workloads especially, the same query is frequently re-issued across reasoning steps, retries, and parallel sub-agents. Deduplicating those is often the single highest-ROI optimization.

## Cache Key Design

A cache key must capture **everything that changes the response**. For Tavily that means the endpoint plus the *normalized* request body.

### Normalization rules

1. Lowercase and trim the `query` string; collapse internal whitespace.
2. Sort all parameters by name (stable serialization).
3. Include every parameter that affects results: `search_depth`, `topic`, `max_results`, `include_domains`, `exclude_domains`, `include_answer`, `include_raw_content`, `days`, `time_range`, etc.
4. Sort array-valued parameters (e.g. `include_domains`) so `["a","b"]` and `["b","a"]` hash identically.
5. Hash the canonical JSON with SHA-256 and prefix with the endpoint + a schema version.

```python
import hashlib, json

def cache_key(endpoint: str, params: dict, version: str = "v1") -> str:
    norm = {}
    for k, v in params.items():
        if v is None:
            continue
        if isinstance(v, str):
            v = " ".join(v.lower().split())
        elif isinstance(v, list):
            v = sorted(v)
        norm[k] = v
    canonical = json.dumps(norm, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(canonical.encode()).hexdigest()
    return f"tavily:{version}:{endpoint}:{digest}"
```

> Never include the API key in the cache key. It is a secret and does not change the result.

## TTL Strategy by Topic

Freshness requirements differ wildly. News goes stale in minutes; reference content stays valid for days. Pick TTLs per content class.

| Content / topic | Endpoint | Suggested TTL | Rationale |
|-----------------|----------|---------------|-----------|
| `topic: "news"` | `/search` | 5–15 min | News changes fast |
| Time-bounded (`time_range`, `days`) | `/search` | 10–30 min | Bounded recency |
| General web search | `/search` | 6–24 h | Slow-changing |
| Reference / evergreen queries | `/search` | 24–72 h | Rarely changes |
| `/extract` by URL | `/extract` | 12–48 h | Page content is stable |
| `/map` (site structure) | `/map` | 24 h | Structure changes slowly |
| `/crawl` results | `/crawl` | 6–24 h | Re-crawl on schedule |

```python
TTL_SECONDS = {
    ("search", "news"):    600,    # 10 min
    ("search", "general"): 21600,  # 6 h
    ("extract", None):     86400,  # 24 h
    ("map", None):         86400,
    ("crawl", None):       43200,  # 12 h
}

def ttl_for(endpoint: str, topic: str | None) -> int:
    return TTL_SECONDS.get((endpoint, topic)) \
        or TTL_SECONDS.get((endpoint, None), 3600)
```

## In-Memory vs Redis

| Aspect | In-memory (dict / LRU) | Redis (or Memcached) |
|--------|------------------------|----------------------|
| Setup | Zero | Requires server |
| Shared across processes/pods | No | Yes |
| Survives restart | No | Yes (with persistence) |
| TTL eviction | Manual / library | Native (`SET ... EX`) |
| Best for | Single process, dev, hot path | Multi-instance production |

Use in-memory as an L1 cache in front of Redis (L2) for the hottest keys to avoid even the Redis round trip.

## Redis-Backed Python Example

```python
import os, json, time
import httpx
import redis

r = redis.Redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
TAVILY_KEY = os.environ["TAVILY_API_KEY"]  # never hardcode
BASE = "https://api.tavily.com"

def tavily_search(query: str, *, topic: str = "general", **params):
    body = {"query": query, "topic": topic, **params}
    key = cache_key("search", body)

    cached = r.get(key)
    if cached:
        data = json.loads(cached)
        data["_cache"] = "hit"
        return data

    resp = httpx.post(
        f"{BASE}/search",
        headers={"Authorization": f"Bearer {TAVILY_KEY}"},
        json=body,
        timeout=30.0,
    )
    resp.raise_for_status()
    data = resp.json()
    data["_cache"] = "miss"

    # store WITHOUT the cache flag
    store = {k: v for k, v in data.items() if k != "_cache"}
    r.set(key, json.dumps(store), ex=ttl_for("search", topic))
    return data
```

## Redis-Backed Node.js Example

```typescript
import { createClient } from "redis";
import crypto from "node:crypto";

const redis = createClient({ url: process.env.REDIS_URL });
await redis.connect();

const BASE = "https://api.tavily.com";
const KEY = process.env.TAVILY_API_KEY!; // never hardcode

function cacheKey(endpoint: string, params: Record<string, unknown>) {
  const norm: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params).sort()) {
    if (v == null) continue;
    norm[k] = typeof v === "string" ? v.toLowerCase().trim().replace(/\s+/g, " ")
      : Array.isArray(v) ? [...v].sort() : v;
  }
  const canonical = JSON.stringify(norm, Object.keys(norm).sort());
  const digest = crypto.createHash("sha256").update(canonical).digest("hex");
  return `tavily:v1:${endpoint}:${digest}`;
}

export async function tavilySearch(query: string, opts: Record<string, unknown> = {}) {
  const body = { query, topic: "general", ...opts };
  const key = cacheKey("search", body);

  const cached = await redis.get(key);
  if (cached) return { ...JSON.parse(cached), _cache: "hit" };

  const res = await fetch(`${BASE}/search`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const data = await res.json();

  const ttl = body.topic === "news" ? 600 : 21600;
  await redis.set(key, JSON.stringify(data), { EX: ttl });
  return { ...data, _cache: "miss" };
}
```

## Caching Extract Results by URL

`/extract` is naturally cacheable by URL because page content rarely changes within hours. Use a per-URL key and a longer TTL.

```python
def extract_key(url: str) -> str:
    norm = url.strip().rstrip("/").lower()
    digest = hashlib.sha256(norm.encode()).hexdigest()
    return f"tavily:v1:extract:{digest}"
```

For batch extracts, cache each URL individually so a partially-cached batch only calls the API for the missing URLs. This avoids redundant credit spend.

## Cache Invalidation & Freshness

- **TTL expiry** is the default and simplest mechanism — let keys age out.
- **Stale-while-revalidate**: serve the stale value immediately, trigger an async refresh in the background. Great for user-facing latency.
- **Manual purge**: delete keys by pattern (e.g. `tavily:v1:search:*`) after a known major event for news-heavy apps.
- **Force-refresh flag**: expose a `bypass_cache=True` option for callers who need guaranteed-fresh data; still write the fresh result back.
- **Versioned keys**: bump the `version` prefix to invalidate the entire cache on a schema/logic change without scanning keys.

```python
def tavily_search_swr(query, *, topic="general", **params):
    body = {"query": query, "topic": topic, **params}
    key = cache_key("search", body)
    raw = r.get(key)
    age = r.ttl(key)  # seconds remaining
    if raw and age and age > 0:
        # if near expiry, refresh in background (omitted: enqueue task)
        return json.loads(raw)
    return tavily_search(query, topic=topic, **params)
```

## Common Mistakes

- Caching on the query string alone, ignoring `search_depth`/`topic`/`max_results` — returns wrong results for different parameters.
- Not sorting array params, causing duplicate keys for logically identical requests.
- Using one global TTL for both news and evergreen content.
- Caching error responses (401/422/429) — only cache successful 2xx bodies.
- Storing the API key or `request_id` inside the cached payload and treating them as part of the key.
- Unbounded in-memory cache → memory leak; always use an LRU bound or TTL.
- Caching `/crawl` jobs as if synchronous when they may be long-running.

## Best-Practice Checklist

- [ ] Cache key includes endpoint + all result-affecting params, normalized and sorted.
- [ ] SHA-256 hashed canonical JSON, with a version prefix.
- [ ] Per-topic TTL (short for news, long for evergreen/extract).
- [ ] Only successful (2xx) responses are cached.
- [ ] Redis (or shared store) for multi-instance deployments; optional in-memory L1.
- [ ] Per-URL caching for `/extract` so batches reuse partial results.
- [ ] Stale-while-revalidate or background refresh for user-facing paths.
- [ ] Force-refresh / bypass option exposed for freshness-critical callers.
- [ ] Cache hit/miss metric emitted (see observability doc).
- [ ] API key never stored in cache key or value.

## AI-Agent Notes

- Agents re-issue identical sub-queries constantly; a shared cache across agent steps and parallel sub-agents can cut credit usage dramatically.
- Tag cached entries with the originating `request_id` in a side log (not the key) for tracing which agent step produced data.
- For multi-turn agents, prefer slightly longer TTLs so the agent sees a consistent world within a single task run.
- When an agent needs guaranteed-fresh data (e.g. "current price"), set `bypass_cache=True` and use `topic: "news"` with a short TTL.

> Verification needed: confirm exact per-endpoint credit costs and parameter names with https://docs.tavily.com.
