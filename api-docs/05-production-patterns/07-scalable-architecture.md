# Scalable Architecture for High-Volume Tavily Usage

> Production reference architecture for running the Tavily API (`https://api.tavily.com`) at scale.

## Summary

A high-volume Tavily integration should not call the API directly from request handlers. Instead, route all traffic through an **API gateway** into a **proxy service** that owns the key, validation, caching, rate limiting, and retries. Long-running or bursty work (`/crawl`, large `/extract`, batch `/map`) goes onto a **queue** processed by a **worker pool** with concurrency limits and backpressure. Results land in a **cache** and, for retrieval/RAG, a **vector store**. Everything is wrapped in **observability**.

## Why It Matters

- Direct calls from many app instances are impossible to rate-limit, cache, or budget coherently, and quickly hit `429`.
- `/crawl` and big `/extract` jobs are slow; running them synchronously in request handlers exhausts threads and times out clients.
- Centralizing Tavily access behind one service makes cost control, key rotation, retries, and tracing tractable.

## Reference Architecture

```mermaid
flowchart TB
    subgraph Clients
        UI[Web / Mobile / Agents]
    end

    UI -->|HTTPS| GW[API Gateway<br/>auth, TLS, per-user rate limit]

    GW --> PROXY[Tavily Proxy Service<br/>key injection, input validation,<br/>cache lookup, retries + backoff,<br/>circuit breaker]

    PROXY -->|cache hit| CACHE[(Cache Layer<br/>Redis: search/extract by key)]
    CACHE -.-> PROXY

    PROXY -->|sync: basic search| TAVILY[(Tavily API<br/>api.tavily.com)]

    PROXY -->|async: crawl / big extract| Q[[Job Queue<br/>SQS / Rabbit / Redis Streams]]
    Q --> POOL[Worker Pool<br/>bounded concurrency,<br/>per-job rate limiter]
    POOL --> TAVILY
    POOL --> CACHE
    POOL --> VEC[(Vector Store<br/>embeddings of extracted content)]
    POOL --> RES[(Results Store / DB<br/>job status by request_id)]

    RL[Distributed Rate Limiter<br/>token bucket in Redis] --- PROXY
    RL --- POOL

    PROXY --> OBS[Observability<br/>logs, metrics, traces, alerts]
    POOL --> OBS
    GW --> OBS

    USAGE[Usage Monitor<br/>GET /usage cron] --> OBS
```

## Component Responsibilities

| Component | Responsibility |
|-----------|----------------|
| API Gateway | TLS termination, client auth, per-user/IP rate limiting, request routing |
| Tavily Proxy Service | Sole holder of the API key; validates input, checks cache, applies retries/backoff + circuit breaker, classifies sync vs async |
| Cache Layer (Redis) | Stores search results by normalized-param key and extracts by URL (see caching doc) |
| Job Queue | Buffers `/crawl`, large `/extract`, batch `/map`; decouples ingestion from processing |
| Worker Pool | Consumes jobs with bounded concurrency, calls Tavily, writes cache + vector store + results store |
| Distributed Rate Limiter | Global token bucket so total Tavily QPS stays under limits across all instances |
| Vector Store | Embeddings of extracted/crawled content for RAG/agent retrieval |
| Results / Job Store | Tracks job status keyed by `request_id` for async polling |
| Observability | Structured logs (`request_id`, `response_time`), metrics, traces, alerts |
| Usage Monitor | Scheduled `GET /usage` for budget alerts |

## Sync vs Async Path

| Operation | Path | Why |
|-----------|------|-----|
| `/search` basic | Sync (proxy) | Fast; serve inline |
| `/search` advanced | Sync, longer timeout | Slower but bounded |
| `/extract` (few URLs) | Sync | Usually quick |
| `/extract` (many URLs) | Async (queue) | Can be slow; avoid blocking |
| `/crawl` | Async (queue) | Potentially long-running |
| `/map` (large) | Async (queue) | Bursty |

```mermaid
flowchart LR
    R[Client request] --> D{Operation type}
    D -->|fast search| S[Proxy -> Tavily -> return]
    D -->|crawl / big extract| E[Enqueue job -> return job_id/202]
    E --> W[Worker processes -> store result]
    W --> P[Client polls GET /jobs/:id or webhook]
```

## Concurrency, Rate Limiting & Backpressure

### Global rate limiting (distributed token bucket)

All Tavily calls — from the proxy and the workers — must draw from a **shared** limiter so aggregate QPS stays under Tavily's limits. A Redis token bucket works across instances.

```python
import time, redis
r = redis.Redis.from_url(__import__("os").environ["REDIS_URL"])

# refill `rate` tokens/sec up to `capacity`; returns True if a token is available
_BUCKET = """
local key=KEYS[1]; local rate=tonumber(ARGV[1]); local cap=tonumber(ARGV[2])
local now=tonumber(ARGV[3])
local t=redis.call('HMGET', key, 'tokens', 'ts')
local tokens=tonumber(t[1]) or cap; local ts=tonumber(t[2]) or now
tokens=math.min(cap, tokens + (now-ts)*rate)
local ok=0
if tokens>=1 then tokens=tokens-1; ok=1 end
redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
redis.call('EXPIRE', key, 60)
return ok
"""
_take = r.register_script(_BUCKET)

def acquire(rate=8, capacity=16) -> bool:
    return bool(_take(keys=["tavily:ratelimit"], args=[rate, capacity, time.time()]))
```

### Worker concurrency

Bound the number of in-flight Tavily calls per worker and across the pool (e.g. a semaphore). This prevents the pool from overwhelming Tavily and your own DB/vector store.

```python
import asyncio
sem = asyncio.Semaphore(10)  # max concurrent Tavily calls per worker

async def process(job):
    async with sem:
        while not acquire():        # respect global limiter
            await asyncio.sleep(0.1)
        return await call_tavily(job)  # with retries/backoff + circuit breaker
```

### Backpressure

- **Bounded queues**: cap queue depth; when full, reject new jobs with `429`/`503` rather than accumulating unbounded.
- **Shed load**: when the global limiter is saturated or the circuit breaker is open, fast-fail non-critical work.
- **Autoscale workers** on queue depth, but keep total concurrency under the rate limiter — adding workers must not exceed Tavily's allowed QPS.
- **Dead-letter queue** for jobs that exhaust retries, for later inspection.

## Async Crawl/Extract Handling

`/crawl` and large extracts can take a while. Treat them as jobs:

1. Client `POST /crawl-job` → proxy validates URLs (SSRF checks, see security doc), enqueues, returns `202` + `job_id`.
2. Worker dequeues, calls Tavily with a long timeout and retries, stores partial/full results keyed by `request_id`.
3. Worker embeds extracted content into the vector store and updates job status.
4. Client polls `GET /crawl-job/{id}` or receives a webhook on completion.

```mermaid
sequenceDiagram
    participant C as Client
    participant P as Proxy
    participant Q as Queue
    participant W as Worker
    participant T as Tavily
    C->>P: POST /crawl-job (urls)
    P->>P: validate URLs (SSRF), rate-limit
    P->>Q: enqueue job
    P-->>C: 202 {job_id}
    Q->>W: deliver job
    W->>T: /crawl (long timeout, retries)
    T-->>W: results (request_id)
    W->>W: store results + embeddings
    C->>P: GET /crawl-job/{id}
    P-->>C: status / results
```

## Scaling Checklist by Layer

| Layer | Scale technique |
|-------|-----------------|
| Gateway | Horizontal; per-user rate limit at edge |
| Proxy | Stateless, horizontal behind LB; shared Redis for cache + limiter |
| Cache | Redis cluster / replicas; tune eviction + TTL |
| Queue | Partition/shard; bounded depth; DLQ |
| Workers | Autoscale on queue depth, capped by global limiter |
| Vector store | Sharded/managed; batch upserts |
| Observability | Sampling on high-volume logs; aggregate metrics |

## Common Mistakes

- Calling Tavily directly from every app instance (no central cache/limit/budget).
- Running `/crawl` synchronously in a request handler → timeouts, exhausted threads.
- Per-instance rate limiting that lets aggregate QPS blow past Tavily's limit.
- Unbounded queues that hide overload until everything falls over.
- Adding workers without raising the rate-limit budget — just hits `429` faster.
- No DLQ, so poison jobs retry forever.
- No SSRF validation before enqueuing user-supplied crawl/extract URLs.
- Spreading the API key across services instead of confining it to the proxy/workers.

## Best-Practice Checklist

- [ ] All Tavily traffic goes through a central proxy that owns the key.
- [ ] API gateway handles auth, TLS, and per-user rate limiting.
- [ ] Cache layer (Redis) fronts search and extract calls.
- [ ] Long/bursty operations (`/crawl`, big `/extract`, `/map`) run async via a queue + worker pool.
- [ ] Global distributed rate limiter shared by proxy and workers.
- [ ] Bounded queues + worker concurrency limits + load shedding for backpressure.
- [ ] Dead-letter queue for exhausted jobs.
- [ ] Job status tracked by `request_id`; clients poll or get webhooks.
- [ ] Retries/backoff + circuit breaker on every Tavily call (see retries doc).
- [ ] Vector store fed from extracted/crawled content for retrieval.
- [ ] Observability + scheduled `GET /usage` budget monitoring.
- [ ] SSRF validation on user URLs before enqueue (see security doc).

## AI-Agent Notes

- Multi-agent / high-parallelism systems amplify QPS; the shared rate limiter and shared cache are what keep them under Tavily's limits and within budget.
- Give agents an async interface for crawl/extract: return a `job_id` so the agent can continue reasoning and poll later instead of blocking on a long call.
- Persist extracted content to the vector store so future agent steps retrieve locally (0 credits) instead of re-searching.
- Enforce per-agent and per-task credit budgets at the proxy (see cost-control) so a looping agent cannot drain the plan.

> Verification needed: confirm Tavily rate limits (QPS / concurrency), whether `/crawl` is async with a job/polling model, and per-endpoint credit costs at https://docs.tavily.com.
