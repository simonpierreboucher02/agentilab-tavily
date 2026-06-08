# Tavily API — cURL Examples

This page contains complete, copy-pasteable `curl` examples for every Tavily
endpoint. Every example reads the API key from the `TAVILY_API_KEY` environment
variable so you never paste a secret into your shell history or a file.

## Prerequisites

```bash
# Set your API key once per shell session (or add it to ~/.bashrc / ~/.zshrc).
# Never hardcode the key in scripts that you commit to version control.
export TAVILY_API_KEY="tvly-your-real-key-here"

# Optional but recommended: install jq for pretty-printing / extracting JSON.
#   macOS:   brew install jq
#   Debian:  sudo apt-get install jq
```

All requests share the same base URL and headers:

| Item          | Value                                            |
|---------------|--------------------------------------------------|
| Base URL      | `https://api.tavily.com`                         |
| Auth header   | `Authorization: Bearer $TAVILY_API_KEY`          |
| Content type  | `Content-Type: application/json` (for POST)      |
| Methods       | `POST` for `/search`, `/extract`, `/crawl`, `/map`; `GET` for `/usage` |

> The `-sS` flags below mean "silent, but still show errors". `-f` is
> intentionally **omitted** so that error bodies (401/422/429) are printed
> instead of being swallowed by curl.

---

## 1. Search — basic

The minimal search request. Only `query` is required.

```bash
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What is the Tavily API?",
    "search_depth": "basic",
    "max_results": 5
  }' | jq
```

A successful response has this shape:

```json
{
  "query": "What is the Tavily API?",
  "answer": null,
  "images": [],
  "results": [
    {
      "title": "Tavily — Search API for LLMs",
      "url": "https://tavily.com",
      "content": "Short relevant snippet ...",
      "score": 0.97,
      "raw_content": null
    }
  ],
  "response_time": 1.23,
  "request_id": "f1e2d3c4-..."
}
```

---

## 2. Search — advanced with a synthesized answer

`search_depth: "advanced"` does deeper retrieval; `include_answer: true` returns
a synthesized natural-language `answer` field built from the sources.

```bash
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Explain the difference between basic and advanced search depth",
    "search_depth": "advanced",
    "max_results": 8,
    "include_answer": true,
    "include_raw_content": true
  }' | jq '{answer, sources: [.results[] | {title, url, score}]}'
```

The `jq` filter above extracts just the synthesized `answer` plus a compact list
of sources (title, url, score) — a typical "answer + citations" view.

---

## 3. Search — news topic

Use `topic: "news"` for recent, news-oriented results. `days` limits how far
back to look.

```bash
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "latest developments in large language models",
    "topic": "news",
    "days": 7,
    "max_results": 10,
    "include_answer": true
  }' | jq '.results[] | {title, url, score}'
```

> Verification needed: confirm the exact `topic`/`days` parameter names and
> defaults with https://docs.tavily.com

---

## 4. Search — domain filters

Restrict results to specific domains with `include_domains`, or exclude noisy
ones with `exclude_domains`.

```bash
# Only return results from these domains
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "python asyncio tutorial",
    "max_results": 6,
    "include_domains": ["docs.python.org", "realpython.com"]
  }' | jq '.results[] | {title, url}'
```

```bash
# Exclude domains you do not want
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "python asyncio tutorial",
    "max_results": 6,
    "exclude_domains": ["pinterest.com", "quora.com"]
  }' | jq '.results[] | {title, url}'
```

---

## 5. Search — include images

`include_images: true` adds an `images` array to the response.

```bash
curl -sS https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Aurora borealis photography",
    "max_results": 5,
    "include_images": true,
    "include_answer": true
  }' | jq '{answer, images, results: [.results[].url]}'
```

---

## 6. Extract — pull clean content from URLs

`/extract` takes an array of URLs and returns cleaned text per URL. Failed URLs
appear in `failed_results` rather than throwing.

```bash
curl -sS https://api.tavily.com/extract \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "urls": [
      "https://en.wikipedia.org/wiki/Web_search_engine",
      "https://example.com/this-page-probably-fails"
    ],
    "extract_depth": "basic"
  }' | jq '{
        ok: [.results[] | {url, title, chars: (.raw_content | length)}],
        failed: .failed_results
      }'
```

Response shape:

```json
{
  "results": [
    { "url": "https://en.wikipedia.org/wiki/Web_search_engine",
      "title": "Web search engine",
      "raw_content": "..." }
  ],
  "failed_results": [],
  "response_time": 0.84,
  "request_id": "..."
}
```

---

## 7. Crawl — follow links from a starting URL

```bash
curl -sS https://api.tavily.com/crawl \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://docs.tavily.com",
    "max_depth": 2,
    "limit": 20
  }' | jq
```

> Verification needed: confirm `/crawl` body fields (`max_depth`, `limit`,
> `instructions`, etc.) and response shape with https://docs.tavily.com

---

## 8. Map — discover the link graph of a site

```bash
curl -sS https://api.tavily.com/map \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://docs.tavily.com",
    "max_depth": 2
  }' | jq
```

> Verification needed: confirm `/map` body fields and response shape with
> https://docs.tavily.com

---

## 9. Usage — check remaining credits (GET)

```bash
curl -sS https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY" | jq
```

> Verification needed: confirm the exact `/usage` response shape with
> https://docs.tavily.com

---

## 10. Error responses

### 401 Unauthorized — bad or missing key

```bash
# Intentionally send a bad key to see the error shape.
curl -sS -w '\nHTTP %{http_code}\n' https://api.tavily.com/search \
  -H "Authorization: Bearer not-a-real-key" \
  -H "Content-Type: application/json" \
  -d '{"query":"hello"}'
```

Body:

```json
{ "detail": { "error": "Unauthorized: missing or invalid API key." } }
```

### 422 Unprocessable Entity — validation error (missing `query`)

```bash
# Omit the required "query" field on purpose.
curl -sS -w '\nHTTP %{http_code}\n' https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
```

Body:

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "query"],
      "msg": "Field required"
    }
  ]
}
```

### 429 Too Many Requests — rate limit / out of credits

A `429` means you are being rate limited or have run out of credits. Back off
and retry (see the retry helper below).

---

## 11. Robust shell helper with retry + backoff

A small reusable function that retries on `429` and `5xx` with exponential
backoff, captures the HTTP status, and prints the body on error.

```bash
#!/usr/bin/env bash
set -euo pipefail

: "${TAVILY_API_KEY:?Set TAVILY_API_KEY in your environment}"

# tavily_search <query>  -> prints JSON to stdout, retries on 429/5xx
tavily_search() {
  local query="$1"
  local max_attempts=5
  local attempt=1
  local body http_code

  # Build the JSON payload safely with jq (handles quoting/escaping).
  local payload
  payload="$(jq -n --arg q "$query" \
    '{query: $q, search_depth: "basic", max_results: 5, include_answer: true}')"

  while (( attempt <= max_attempts )); do
    # Write status code on the last line so we can split it off.
    local resp
    resp="$(curl -sS -w $'\n%{http_code}' \
      --max-time 30 \
      https://api.tavily.com/search \
      -H "Authorization: Bearer $TAVILY_API_KEY" \
      -H "Content-Type: application/json" \
      -d "$payload")" || true

    http_code="${resp##*$'\n'}"
    body="${resp%$'\n'*}"

    if [[ "$http_code" == "200" ]]; then
      echo "$body"
      return 0
    fi

    if [[ "$http_code" == "429" || "$http_code" =~ ^5 ]]; then
      local sleep_for=$(( 2 ** (attempt - 1) ))   # 1, 2, 4, 8 ...
      echo "Attempt $attempt failed (HTTP $http_code). Retrying in ${sleep_for}s..." >&2
      sleep "$sleep_for"
      (( attempt++ ))
      continue
    fi

    # Non-retryable error (401, 422, etc.): print body and fail.
    echo "Request failed (HTTP $http_code):" >&2
    echo "$body" >&2
    return 1
  done

  echo "Giving up after $max_attempts attempts." >&2
  return 1
}

# Example call:
tavily_search "What is retrieval augmented generation?" | jq '.answer'
```

Save as `tavily_search.sh`, then `chmod +x tavily_search.sh && ./tavily_search.sh`.

---

See also the language-specific guides:
[JavaScript](02-javascript-examples.md) ·
[TypeScript](03-typescript-examples.md) ·
[Python](04-python-examples.md).
