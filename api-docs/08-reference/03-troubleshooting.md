# Troubleshooting

Symptom → likely cause → fix, with diagnostic `curl` commands. All examples assume your key is in `TAVILY_API_KEY`:

```bash
export TAVILY_API_KEY="tvly-..."
```

## Quick reference table

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `401 Unauthorized` | Missing/invalid/revoked key, or malformed header | Verify `Authorization: Bearer <key>`; confirm key is active in https://app.tavily.com; rotate if leaked. |
| `422 Unprocessable Entity` | Missing/invalid request field (often `query`) | Read `detail[].loc` and `detail[].msg`; supply the missing field; check types. |
| `429 Too Many Requests` | Rate limited **or** out of credits | Back off + retry; check `GET /usage` — if `usage >= limit` you're out of credits, not just throttled. |
| Empty `results: []` | Query too obscure, over-filtered, or wrong `topic` | Rephrase; raise `max_results`; try `search_depth="advanced"`; switch `topic`. |
| Slow / timeout | `advanced` depth, `/crawl`, large `max_results`, network | Use `basic`; lower `max_results`; raise client timeout; retry transient failures. |
| Low-quality results | `basic` depth, vague query, wrong `topic` | Use `advanced`; make the query specific; use `topic="news"` for recency. |
| `raw_content` is `null` | Not requested, or page un-extractable (paywall/JS/blocked) | Request raw content explicitly; for full text use `/extract`; expect some pages to fail. |
| CORS error in browser | Calling Tavily directly from frontend JS | Don't — call Tavily from your backend; the browser is the wrong place (also leaks the key). |
| SDK `ImportError` / `ModuleNotFound` | Package not installed or wrong name | `pip install tavily-python` / `npm i @tavily/core`; check virtualenv/node_modules. |
| Key "not found" / `None` at runtime | Env var not loaded into the process | Confirm the var is exported in the *same* shell/process; load `.env` before reading it. |

---

## 401 Unauthorized

**Cause:** the `Authorization` header is missing, malformed, or the key is wrong/revoked.

**Fix:** ensure the header is exactly `Authorization: Bearer <key>` (note the space, capital `B`). Confirm the key in https://app.tavily.com. Rotate it if it may have leaked.

**Diagnose:**

```bash
# Should return 200 with a results array if the key is valid:
curl -s -o /dev/null -w "%{http_code}\n" https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"test","max_results":1}'

# Confirm the env var is actually set in THIS shell:
printenv TAVILY_API_KEY | sed 's/\(....\).*/\1…(set)/'   # masks the value
```

If the first command prints `401`, the key/header is the problem.

---

## 422 Unprocessable Entity

**Cause:** request body failed validation — most often a missing `query`.

**Fix:** inspect the `detail` array; `loc` points at the offending field, `msg` explains why.

**Diagnose:**

```bash
# Intentionally omit query to see the 422 shape:
curl -s https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"max_results":1}'
# => {"detail":[{"type":"missing","loc":["body","query"],"msg":"Field required",...}]}
```

---

## 429 Too Many Requests

**Cause:** too many requests too fast, **or** you've exhausted your credits.

**Fix:** add exponential backoff with bounded retries; reduce concurrency. Distinguish throttling from depletion by checking usage.

**Diagnose:**

```bash
# Is it throttling or out of credits?
curl -s https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
| python -m json.tool
# Compare key.usage vs key.limit. usage >= limit => out of credits.
```

---

## Empty results

**Cause:** the query is too obscure/specific, `max_results` is too small, results were filtered, or `topic` is wrong.

**Fix:** rephrase, raise `max_results`, try `search_depth="advanced"`, or change `topic`.

**Diagnose:**

```bash
curl -s https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"what is the tavily api","search_depth":"advanced","max_results":5}' \
| python -c 'import sys,json; print(len(json.load(sys.stdin)["results"]),"results")'
```

If a well-known query returns results but yours doesn't, the query is the issue.

---

## Timeouts / slowness

**Cause:** `advanced` depth, `/crawl`/`/map` (beta), large `max_results`, or network latency.

**Fix:** prefer `basic`, lower `max_results`, raise your client timeout, and retry transient failures. Crawl is inherently slow — set tight `limit`/`max_depth`.

**Diagnose:**

```bash
# Measure server-side and total time:
curl -s -w "\nhttp=%{http_code} total=%{time_total}s\n" https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"latest ai news","topic":"news","search_depth":"basic","max_results":3}' \
| grep -E 'response_time|total='
```

---

## Low-quality results

**Cause:** `basic` depth on a hard query, a vague query, or wrong `topic`.

**Fix:** switch to `advanced`, make the query specific (add entities/dates), use `topic="news"` for recency. Validate with the eval harness in `07-testing/05`.

---

## Missing `raw_content`

**Cause:** in `/search`, `raw_content` is `null` unless requested; some pages can't be extracted (paywalls, JS-only, blocked, robots-disallowed).

**Fix:** explicitly request raw content in search, or use `/extract` for full text. Always check `failed_results` from `/extract` and handle partial failures.

**Diagnose:**

```bash
curl -s https://api.tavily.com/extract \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://docs.tavily.com"],"extract_depth":"basic"}' \
| python -c 'import sys,json; d=json.load(sys.stdin); print("ok:",len(d["results"]),"failed:",len(d["failed_results"]))'
```

> Verification needed: confirm the exact flag to include raw content in `/search` at https://docs.tavily.com.

---

## CORS errors (calling from the browser)

**Symptom:** browser console shows `No 'Access-Control-Allow-Origin' header` or a blocked request.

**Cause:** you are calling `https://api.tavily.com` directly from frontend JavaScript. This both triggers CORS and exposes your API key to anyone viewing the page.

**Fix:** never call Tavily from the browser. Add a thin backend endpoint (server / serverless / edge function) that holds the key and calls Tavily; have the browser call *your* endpoint. This solves CORS and protects the key in one move.

```
Browser  →  your /api/search (holds TAVILY_API_KEY)  →  api.tavily.com
```

---

## SDK import errors

**Cause:** package not installed, wrong package name, or wrong environment.

**Fix:**

```bash
# Python
pip install tavily-python
python -c "from tavily import TavilyClient; print('ok')"

# JS / TS
npm i @tavily/core
node -e "import('@tavily/core').then(()=>console.log('ok'))"
```

If it still fails, confirm you're in the right virtualenv / that `node_modules` is installed for this project.

> Verification needed: confirm the Python import path (`from tavily import TavilyClient`) at https://docs.tavily.com.

---

## Key not loaded from env

**Symptom:** code reads `None`/`undefined` for the key even though you "set" it.

**Cause:** the variable was set in a different shell/process, or a `.env` file isn't loaded before the key is read.

**Fix:**

```bash
# Confirm it's visible to the process that runs your app:
printenv TAVILY_API_KEY >/dev/null && echo "present" || echo "MISSING"
```

- Python: `import os; key = os.environ["TAVILY_API_KEY"]` (raises clearly if absent); load `.env` with `python-dotenv` *before* reading.
- Node: ensure `process.env.TAVILY_API_KEY` is populated; load `dotenv` at the top of your entrypoint.
- Export in the same shell that launches the app, or set it in your process manager / CI secrets.

---

## When all else fails

1. Check https://status.tavily.com for incidents.
2. Capture the `request_id` from the failing response.
3. Reproduce with the `curl` commands above to isolate client vs. server.
4. Contact Tavily support with the `request_id`, the request body (key redacted), and the status code.
