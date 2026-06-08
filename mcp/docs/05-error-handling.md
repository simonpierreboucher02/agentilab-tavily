# 05 — Error Handling

This document describes how the server models failures, how it decides what to retry, how timeouts work, and how errors are surfaced to the calling agent — plus how an agent should react to each kind.

## Error model — `TavilyError` hierarchy

All failures are normalized into a `TavilyError` hierarchy defined in `src/errors.ts`. This gives the rest of the code (and the agent) consistent, secret-free error information.

```
TavilyError (base)
├── TavilyAuthError        // 401 — invalid / missing API key
├── TavilyValidationError  // 422 — invalid request parameters
├── TavilyRateLimitError   // 429 — rate / quota limit
├── TavilyServerError      // 5xx — upstream server error
├── TavilyTimeoutError     // request aborted by AbortController
└── TavilyNetworkError     // connection failure, DNS, etc.
```

Each error carries a safe `message`, an HTTP `status` (where applicable), and a `retryable` flag. Upstream error bodies are **redacted** through `sanitize.ts` before being attached, so no secret can leak into an error.

## Upstream error shapes

Representative shapes returned by the Tavily API (fields may vary by version):

### 401 Unauthorized

```json
{ "error": "Unauthorized: invalid API key" }
```

Mapped to `TavilyAuthError`. **Not retried** — retrying with the same bad key cannot succeed.

### 422 Unprocessable Entity

```json
{ "error": "Invalid request", "detail": "max_results must be between 1 and 20" }
```

Mapped to `TavilyValidationError`. **Not retried** — the request is malformed and must change. Note: most invalid inputs are caught earlier by the zod schema before any HTTP call.

### 429 Too Many Requests

```json
{ "error": "Rate limit exceeded" }
```

Mapped to `TavilyRateLimitError`. **Retried** with backoff up to `TAVILY_MAX_RETRIES`.

> Verification needed: exact Tavily error body field names — confirm with https://docs.tavily.com.

## How errors are surfaced to agents

Tools do not throw raw exceptions at the host. Instead:

1. The client throws a typed `TavilyError`.
2. The tool handler catches it and calls `toToolError(...)` from `src/errors.ts`.
3. `toToolError` produces an MCP tool result with `isError: true` and a text content block describing what went wrong and what to do — with secrets redacted.

So the agent receives a normal tool result marked as an error, not a transport-level crash. Example surfaced content:

```json
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "tavily_search failed: 429 rate limit after 3 retries. Reduce request rate or try again later."
    }
  ]
}
```

This keeps the conversation alive and lets the model decide how to proceed.

## Retry policy

| Status / condition | Retried? | Why |
|--------------------|----------|-----|
| 429 Too Many Requests | Yes | Transient rate limiting |
| 500/502/503/504 (5xx) | Yes | Transient upstream failure |
| Network error (connection/DNS) | Yes | Transient connectivity |
| 401 Unauthorized | No | Credential problem; retry won't help |
| 422 Unprocessable Entity | No | Bad request; must change input |
| 4xx other (non-429) | No | Client error; not transient |

Mechanics (`src/utils/retry.ts`):

- Up to `TAVILY_MAX_RETRIES` additional attempts after the first try.
- **Exponential backoff** between attempts (increasing delay), optionally honoring a `Retry-After` header when present.
- After exhausting retries, the final `TavilyError` is surfaced via `toToolError`.

> Verification needed: whether Tavily returns `Retry-After` on 429 — confirm with https://docs.tavily.com.

## Timeouts

- Each request is wrapped with an `AbortController` (`src/utils/timeout.ts`) bounded by `TAVILY_TIMEOUT_MS` (default 30000 ms).
- On timeout, the fetch is aborted and a `TavilyTimeoutError` is raised.
- Timeouts interact with retries: each attempt gets its own timeout, so worst-case latency ≈ `TAVILY_TIMEOUT_MS × (TAVILY_MAX_RETRIES + 1)` plus backoff.
- Whether a timeout is retried follows the same policy as network errors (transient → retryable).

## How an agent should react

| Error | Meaning | Recommended agent reaction |
|-------|---------|----------------------------|
| `TavilyAuthError` (401) | Server misconfigured (bad/missing key) | Stop calling the tool; report to the user that the server's API key needs fixing. Do not retry. |
| `TavilyValidationError` (422) | Bad parameters | Fix the offending parameter (e.g., shrink `max_results`, correct a URL) and retry once. |
| `TavilyRateLimitError` (429) | Rate/quota limit (already retried by server) | Back off, slow the cadence, or try again later; consider fewer/cheaper calls. |
| `TavilyServerError` (5xx) | Upstream issue (already retried) | Wait and retry later; if persistent, switch tactics or report. |
| `TavilyTimeoutError` | Too slow for the timeout | Reduce scope (lower `limit`/`max_depth`, use `basic` depth) or retry; operator may raise `TAVILY_TIMEOUT_MS`. |
| `TavilyNetworkError` | Connectivity problem | Retry shortly; if persistent, report an outage. |

General guidance for agents:

- Read the error text — it states the cause and the suggested action.
- Do not loop on non-retryable errors (401/422) with the same input.
- For partial-failure outputs (e.g., `failed_results` in `tavily_extract`), handle per-item: skip or retry only the failed URLs.

## See also

- Tuning timeouts/retries: [02-configuration.md](02-configuration.md)
- Symptom-based fixes: [08-troubleshooting.md](08-troubleshooting.md)
