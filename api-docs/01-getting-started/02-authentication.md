# Authentication

Tavily authenticates every request with a **Bearer token** — your API key — sent in the `Authorization` HTTP header. This page covers the exact header format, the required content type, working examples in curl, JavaScript, and Python, the shape of the `401` error, common authentication mistakes, and a critical security note.

## Concept

Tavily uses standard HTTP Bearer authentication. You attach your API key to every request in the `Authorization` header using the form:

```
Authorization: Bearer <TAVILY_API_KEY>
```

For all endpoints that accept a body (`/search`, `/extract`, `/crawl`, `/map`), you must also send:

```
Content-Type: application/json
```

The base URL for all endpoints is `https://api.tavily.com`.

## Why this matters

Authentication is the gate to every Tavily operation. A malformed header is the single most common reason a first request fails. Getting the header format exactly right — including the literal `Bearer ` prefix with a trailing space — saves a lot of debugging.

## Header reference

| Header          | Required           | Value                                   |
|-----------------|--------------------|-----------------------------------------|
| `Authorization` | Yes (all requests) | `Bearer your_api_key_here`              |
| `Content-Type`  | Yes (POST bodies)  | `application/json`                       |

## Example — curl

```bash
curl -s -X POST https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"What is the Tavily API?","max_results":3,"include_answer":true}'
```

## Example — JavaScript (fetch)

```js
const res = await fetch("https://api.tavily.com/search", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${process.env.TAVILY_API_KEY}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    query: "What is the Tavily API?",
    max_results: 3,
    include_answer: true,
  }),
});

if (!res.ok) {
  throw new Error(`Tavily request failed: ${res.status}`);
}
const data = await res.json();
console.log(data.answer);
```

## Example — Python (requests)

```python
import os
import requests

resp = requests.post(
    "https://api.tavily.com/search",
    headers={
        "Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}",
        "Content-Type": "application/json",
    },
    json={
        "query": "What is the Tavily API?",
        "max_results": 3,
        "include_answer": True,
    },
    timeout=30,
)
resp.raise_for_status()
data = resp.json()
print(data["answer"])
```

## The 401 error shape

If the key is missing, malformed, or invalid, Tavily returns HTTP `401` with this body:

```json
{
  "detail": {
    "error": "Unauthorized: missing or invalid API key."
  }
}
```

When you see this, check the header before anything else.

## Common authentication mistakes

| Mistake                                              | Symptom            | Fix                                          |
|------------------------------------------------------|--------------------|----------------------------------------------|
| Missing the `Bearer ` prefix (`Authorization: key`)  | `401`              | Use `Authorization: Bearer <key>`            |
| Wrong header name (e.g. `X-API-Key`, `api-key`)      | `401`              | Use exactly `Authorization`                  |
| Key passed as a query string (`?api_key=...`)        | `401`              | Move it to the `Authorization` header        |
| Extra spaces or a newline copied into the key        | `401`             | Trim whitespace; re-copy the key             |
| Missing `Content-Type: application/json` on POST     | `422`/parse error  | Add the header and send valid JSON           |
| Using a revoked or wrong-environment key             | `401`              | Verify the key in the dashboard              |

## Best practices

- Read the key from an environment variable, never a literal in code.
- Centralize header construction in one HTTP client/wrapper so the format is consistent everywhere.
- Fail fast on `401` with a clear log message that does **not** print the key.
- Use separate keys per environment so a leaked key can be revoked in isolation.

## Security note — never expose keys client-side

**Do not call the Tavily API directly from a browser, mobile app, or any client you do not control.** Any key shipped to a client is fully exposed and can be extracted from network requests or bundled JavaScript. Always route Tavily calls through your own backend, which holds the key server-side and proxies the request. See `06-production-setup.md` for the backend-proxy pattern.

## Production notes

In production the key should come from a secret manager and be injected into the backend process environment. Never log the full `Authorization` header. Rotate immediately if exposure is suspected.
