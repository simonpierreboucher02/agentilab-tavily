# Production Setup

This page is a practical checklist for running the Tavily API in production: secret management, a backend proxy, timeouts, retries, logging, usage/credit monitoring, separate production keys, and rate-limit handling. It complements the broader patterns in `../05-production-patterns/`.

## Concept

Moving from local development to production means hardening every assumption: the key lives in a secret manager (not a file), calls go through your backend (never the browser), and every request is bounded by timeouts, retried on transient failure, logged, and monitored against your credit limits.

## Why this matters

Production traffic is unattended, higher-volume, and security-sensitive. A leaked key, an unbounded request, or an unmonitored credit limit can cause outages or unexpected cost. The checklist below addresses each failure mode directly.

## Production checklist

| Area               | Requirement                                                                 |
|--------------------|-----------------------------------------------------------------------------|
| Secret management  | Store the key in a secret manager, injected as an env var. Not in `.env`/git |
| Backend proxy      | Call Tavily only from your backend, never from frontend/mobile clients       |
| Separate key       | Use a dedicated production key, distinct from your `tvly-dev-` key            |
| Timeouts           | Set an explicit timeout on every request                                     |
| Retries            | Retry transient (`5xx`, network) errors with exponential backoff             |
| Logging            | Log `request_id` and status; never log the key or full `Authorization` header|
| Monitoring         | Poll `GET /usage`; alert before hitting `plan_limit`                          |
| Rate-limit handling| Back off and retry on rate-limit responses                                   |

## 1. Secret management (not `.env`)

Do not deploy a `.env` file to production. Store `TAVILY_API_KEY` in a secret manager (AWS Secrets Manager, GCP Secret Manager, Azure Key Vault, HashiCorp Vault, or your platform's secret store) and inject it into the backend process environment at deploy time. This keeps the secret out of images, repos, and logs, and lets you rotate without redeploying code.

## 2. Backend proxy (never call from the frontend)

Any key shipped to a browser or mobile app is exposed. Expose your own endpoint that validates and rate-limits the caller, then forwards to Tavily server-side:

```
[ Browser / Mobile ]  ->  [ Your backend (holds key) ]  ->  [ api.tavily.com ]
```

The frontend never sees the Tavily key. Your backend adds the `Authorization: Bearer` header.

## 3. Separate production key

Provision a production-specific key in the dashboard, separate from your development key (the `tvly-dev-` prefixed one). This isolates rotation and revocation and lets `GET /usage` reflect production-only consumption.

## 4. Timeouts

Always bound requests. Example in Python:

```python
import os, requests

resp = requests.post(
    "https://api.tavily.com/search",
    headers={
        "Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}",
        "Content-Type": "application/json",
    },
    json={"query": query, "max_results": 5},
    timeout=(3.05, 30),  # (connect timeout, read timeout)
)
```

## 5. Retries with exponential backoff

Retry only transient failures (network errors and `5xx`); do not retry `401` (auth) or `422` (validation) — those are bugs to fix, not to retry.

```python
import time, requests

def search_with_retry(payload, headers, max_attempts=4):
    delay = 0.5
    for attempt in range(1, max_attempts + 1):
        try:
            resp = requests.post(
                "https://api.tavily.com/search",
                headers=headers, json=payload, timeout=(3.05, 30),
            )
        except requests.RequestException:
            if attempt == max_attempts:
                raise
            time.sleep(delay); delay *= 2
            continue

        if resp.status_code in (401, 422):
            resp.raise_for_status()  # do not retry client errors
        if resp.status_code >= 500 and attempt < max_attempts:
            time.sleep(delay); delay *= 2
            continue
        resp.raise_for_status()
        return resp.json()
```

## 6. Logging

- Log `request_id` from each response for traceability.
- Log status codes and latency (`response_time`).
- **Never** log the API key, the `Authorization` header, or full request bodies that may contain sensitive queries.

```python
data = resp.json()
logger.info("tavily.search ok request_id=%s response_time=%.2f",
            data.get("request_id"), data.get("response_time", 0))
```

## 7. Monitoring usage and credits

Poll `GET /usage` on a schedule and alert before you exhaust your plan:

```bash
curl -s -X GET https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY"
```

Key fields to watch: `account.plan_usage` vs `account.plan_limit`, and `account.paygo_usage` vs `account.paygo_limit`. A reasonable alert is at 80% of `plan_limit`. Per-operation counters (`key.search_usage`, `key.crawl_usage`, `key.extract_usage`, `key.map_usage`, `key.research_usage`) help attribute cost to specific features.

## 8. Rate-limit handling

If Tavily returns a rate-limit response, back off and retry rather than hammering the API. Use exponential backoff with jitter, and respect any `Retry-After` header if present.

> Verification needed: confirm the exact rate-limit HTTP status code and whether a `Retry-After` header is returned with https://docs.tavily.com

## Common mistakes

- **Calling Tavily from the frontend.** Exposes the key. Always proxy through your backend.
- **Shipping a `.env` to production.** Use a secret manager instead.
- **Retrying `401`/`422`.** These are deterministic errors; fix the cause, do not retry.
- **No timeout.** A hung upstream call can exhaust your server's connections.
- **No credit monitoring.** You discover you are out of credits only when requests start failing.
- **Logging the key.** Scrub secrets from all logs.

## Best practices

- One hardened HTTP client/wrapper with timeouts, retries, and logging baked in, used everywhere.
- Separate keys per environment; rotate on a schedule and on suspected exposure.
- Alert on usage thresholds, not just on hard failures.
- Treat the backend proxy as the single point that ever sees the key.

## Production notes

This checklist is the minimum bar. For deeper, reusable implementations — circuit breakers, caching, concurrency control, and structured error taxonomies — see `../05-production-patterns/`.
