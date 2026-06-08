# Error Codes

This page documents the HTTP status codes returned by the Tavily API, the two verified JSON error shapes, how to detect and parse each, and recommended handling per code.

## Status code table

| Status | Meaning                | Cause                                                        | Recommended handling |
|--------|------------------------|-------------------------------------------------------------|----------------------|
| `200`  | OK                     | Successful request.                                          | Process response. |
| `400`  | Bad Request            | Malformed request (e.g., bad JSON, invalid value). `> Verification needed: confirm body shape with https://docs.tavily.com` | Fix the request; do **not** retry unchanged. |
| `401`  | Unauthorized           | Missing or invalid API key.                                 | Fix credentials; do not retry. |
| `422`  | Unprocessable Entity   | Request body failed validation (e.g., required field missing). | Fix the request body per `detail`; do not retry unchanged. |
| `429`  | Too Many Requests      | Rate limit exceeded or out of credits. `> Verification needed: confirm exact semantics with https://docs.tavily.com` | Back off and retry (rate limit) or add credits (quota). |
| `5xx`  | Server Error           | Transient server-side failure. `> Verification needed: confirm exact codes with https://docs.tavily.com` | Retry with exponential backoff. |

> Exact behavior for codes beyond `401` and `422` is not independently verified. `> Verification needed: confirm with https://docs.tavily.com`

## Verified JSON error shapes

Tavily returns two distinct `detail` shapes. **You must branch on the type of `detail`.**

### Shape A — Auth / generic error (`detail` is an object)

```json
{
  "detail": {
    "error": "Unauthorized: missing or invalid API key."
  }
}
```

- `detail` is an **object** with a string `error`.
- Verified for `401`.

### Shape B — Validation error (`detail` is an array)

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "query"],
      "msg": "Field required",
      "input": {
        "search_depth": "advanced"
      }
    }
  ]
}
```

- `detail` is an **array** of validation items.
- Each item: `type`, `loc` (path to the offending field), `msg`, `input`.
- Verified for `422`.

## How to detect and parse each shape

The discriminator is whether `detail` is an array (validation) or an object (auth/generic).

```typescript
interface AuthError { detail: { error: string }; }
interface ValidationError {
  detail: Array<{ type: string; loc: (string | number)[]; msg: string; input: unknown }>;
}
type TavilyError = AuthError | ValidationError;

function describeError(status: number, body: TavilyError): string {
  if (Array.isArray(body.detail)) {
    // Shape B — validation
    return body.detail
      .map((d) => `${d.loc.join(".")}: ${d.msg} (${d.type})`)
      .join("; ");
  }
  // Shape A — auth/generic
  return body.detail?.error ?? `HTTP ${status}`;
}
```

```python
def describe_error(status: int, body: dict) -> str:
    detail = body.get("detail")
    if isinstance(detail, list):  # Shape B — validation
        return "; ".join(
            f"{'.'.join(map(str, d.get('loc', [])))}: {d.get('msg')} ({d.get('type')})"
            for d in detail
        )
    if isinstance(detail, dict):  # Shape A — auth/generic
        return detail.get("error", f"HTTP {status}")
    return f"HTTP {status}"
```

## Recommended handling per code

| Code  | Retry? | Action |
|-------|--------|--------|
| `400` | No     | Fix the request payload (valid JSON, valid values), then resend. |
| `401` | No     | Check `TAVILY_API_KEY` is set, valid, and sent as `Bearer <key>`. Rotate if compromised. |
| `422` | No     | Read `detail[].loc`/`msg`, fix the body (e.g., add missing `query`), resend. |
| `429` | Yes*   | Exponential backoff with jitter. If it persists, you are likely out of credits — check [GET /usage](./08-rate-limits-and-quotas.md) and add credits. |
| `5xx` | Yes    | Exponential backoff with jitter; cap retries (e.g., 3–5). |

\* Retry `429` for rate limiting, but if the cause is exhausted credits, retrying will not help — top up instead.

### Reference retry logic (Python)

```python
import os, time, random, requests

def tavily_post(path: str, payload: dict, max_retries: int = 4):
    url = f"https://api.tavily.com{path}"
    headers = {
        "Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}",
        "Content-Type": "application/json",
    }
    for attempt in range(max_retries):
        r = requests.post(url, headers=headers, json=payload, timeout=60)
        if r.status_code == 200:
            return r.json()
        if r.status_code in (429,) or 500 <= r.status_code < 600:
            sleep = min(2 ** attempt + random.random(), 30)
            time.sleep(sleep)
            continue
        # 400/401/422 — not retryable
        r.raise_for_status()
    r.raise_for_status()
```

## curl reproduction: 401 Unauthorized

Send a request with a bad/missing key:

```bash
curl -s -o - -w "\nHTTP %{http_code}\n" \
  -X POST "https://api.tavily.com/search" \
  -H "Authorization: Bearer INVALID_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"test"}'
```

Expected:

```json
{ "detail": { "error": "Unauthorized: missing or invalid API key." } }
```
```
HTTP 401
```

## curl reproduction: 422 Validation error

Omit the required `query` field:

```bash
curl -s -o - -w "\nHTTP %{http_code}\n" \
  -X POST "https://api.tavily.com/search" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"search_depth":"advanced"}'
```

Expected:

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "query"],
      "msg": "Field required",
      "input": { "search_depth": "advanced" }
    }
  ]
}
```
```
HTTP 422
```

## Best practices

- Branch on `Array.isArray(detail)` to pick the correct parser — do not assume one shape.
- Only retry `429` and `5xx`; never retry `400`/`401`/`422` unchanged.
- Use exponential backoff with jitter and a retry cap.
- Surface `detail[].loc` + `msg` to developers for fast debugging of validation errors.
- Log `request_id` from successful responses; log status + parsed error for failures.

## Security notes

- On `401`, do not log the API key. Log only that auth failed.
- Be careful logging `input` from `422` errors — it may echo back user-supplied data.
- Distinguish "rate limited" from "out of credits" in alerts so on-call responds correctly.
