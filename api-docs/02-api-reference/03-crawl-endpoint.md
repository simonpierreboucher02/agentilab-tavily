# Crawl Endpoint (BETA)

> **Beta:** The Crawl endpoint is in beta. Its parameters and behavior may change. `> Verification needed: confirm current beta status with https://docs.tavily.com`

## Overview

The **Crawl** endpoint starts from a single URL and traverses linked pages, extracting their content. You can steer the crawl with natural-language `instructions` and regex path/domain filters. Use Crawl when you need the content of a whole site or section, not just one page.

| Property            | Value                                   |
|---------------------|-----------------------------------------|
| **Endpoint name**   | Crawl (beta)                            |
| **HTTP method**     | `POST`                                  |
| **URL path**        | `https://api.tavily.com/crawl`          |
| **Auth required**   | Yes (Bearer token)                      |
| **Content type**    | `application/json`                       |

## Authentication

Requires a Bearer token in the `Authorization` header, read from an environment variable such as `TAVILY_API_KEY`.

### Request headers

| Header          | Value                          | Required |
|-----------------|--------------------------------|----------|
| `Authorization` | `Bearer <TAVILY_API_KEY>`      | Yes      |
| `Content-Type`  | `application/json`             | Yes      |

## Request body schema

```json
{
  "url": "string",
  "max_depth": 1,
  "max_breadth": 20,
  "limit": 50,
  "instructions": "string",
  "select_paths": [],
  "select_domains": [],
  "exclude_paths": [],
  "exclude_domains": [],
  "allow_external": false,
  "categories": [],
  "extract_depth": "basic | advanced",
  "format": "markdown | text"
}
```

### Parameters

| Name             | Type        | Required | Default      | Description |
|------------------|-------------|----------|--------------|-------------|
| `url`            | string      | **Yes**  | —            | The root URL to start crawling from. |
| `max_depth`      | integer     | No       | `1`          | Maximum link depth from the root URL. |
| `max_breadth`    | integer     | No       | —            | Maximum number of links to follow per page. <br>`> Verification needed: confirm default with https://docs.tavily.com` |
| `limit`          | integer     | No       | —            | Maximum total number of pages to crawl. <br>`> Verification needed: confirm default with https://docs.tavily.com` |
| `instructions`   | string      | No       | —            | Natural-language guidance to focus the crawl (e.g., "only documentation pages"). |
| `select_paths`   | string[]    | No       | `[]`         | Regex patterns; only crawl URL paths that match. |
| `select_domains` | string[]    | No       | `[]`         | Regex patterns; only crawl domains that match. |
| `exclude_paths`  | string[]    | No       | `[]`         | Regex patterns; skip URL paths that match. |
| `exclude_domains`| string[]    | No       | `[]`         | Regex patterns; skip domains that match. |
| `allow_external` | boolean     | No       | `false`      | Whether to follow links to external domains. |
| `categories`     | string[]    | No       | `[]`         | Restrict crawl to content categories. <br>`> Verification needed: confirm accepted values with https://docs.tavily.com` |
| `extract_depth`  | `"basic"` \| `"advanced"` | No | `"basic"` | Extraction thoroughness per page; `advanced` costs more credits. |
| `format`         | `"markdown"` \| `"text"`  | No | `"markdown"` | Output format for `raw_content`. |

### Required vs optional

- **Required:** `url`
- **Optional:** all other parameters.

## Response schema

| Field                   | Type    | Description |
|-------------------------|---------|-------------|
| `base_url`              | string  | The root URL the crawl started from. |
| `results`               | array   | Crawled pages. |
| `results[].url`         | string  | URL of the crawled page. |
| `results[].raw_content` | string  | Cleaned page content in the requested `format`. |
| `response_time`         | float   | Server-side processing time in seconds. |
| `request_id`            | string  | Unique identifier for the request. |

## Example successful response

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    {
      "url": "https://docs.example.com/getting-started",
      "raw_content": "# Getting Started\n\nWelcome to the docs..."
    },
    {
      "url": "https://docs.example.com/api/auth",
      "raw_content": "# Authentication\n\nUse a Bearer token..."
    }
  ],
  "response_time": 4.31,
  "request_id": "req_crawl_456abc"
}
```

## Example error response

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "url"],
      "msg": "Field required",
      "input": {}
    }
  ]
}
```

See [Error Codes](./07-error-codes.md).

## curl example

```bash
curl -s -X POST "https://api.tavily.com/crawl" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://docs.example.com",
    "max_depth": 2,
    "instructions": "Only crawl API reference pages",
    "select_paths": ["/api/.*"],
    "extract_depth": "advanced",
    "format": "markdown"
  }'
```

## JavaScript (fetch) example

```javascript
const apiKey = process.env.TAVILY_API_KEY;

const res = await fetch("https://api.tavily.com/crawl", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://docs.example.com",
    max_depth: 2,
    instructions: "Only crawl API reference pages",
    select_paths: ["/api/.*"],
    extract_depth: "advanced",
    format: "markdown",
  }),
});

if (!res.ok) {
  throw new Error(`Tavily crawl failed: ${res.status} ${await res.text()}`);
}

const data = await res.json();
console.log(`Crawled ${data.results.length} pages from ${data.base_url}`);
```

## Python (requests) example

```python
import os
import requests

api_key = os.environ["TAVILY_API_KEY"]

resp = requests.post(
    "https://api.tavily.com/crawl",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    },
    json={
        "url": "https://docs.example.com",
        "max_depth": 2,
        "instructions": "Only crawl API reference pages",
        "select_paths": ["/api/.*"],
        "extract_depth": "advanced",
        "format": "markdown",
    },
    timeout=120,
)
resp.raise_for_status()
data = resp.json()

print(f"Crawled {len(data['results'])} pages from {data['base_url']}")
```

## TypeScript type definitions

```typescript
export type ExtractDepth = "basic" | "advanced";
export type CrawlFormat = "markdown" | "text";

export interface CrawlRequest {
  url: string;
  max_depth?: number;
  max_breadth?: number;
  limit?: number;
  instructions?: string;
  select_paths?: string[];
  select_domains?: string[];
  exclude_paths?: string[];
  exclude_domains?: string[];
  allow_external?: boolean;
  categories?: string[];
  extract_depth?: ExtractDepth;
  format?: CrawlFormat;
}

export interface CrawlResultItem {
  url: string;
  raw_content: string;
}

export interface CrawlResponse {
  base_url: string;
  results: CrawlResultItem[];
  response_time: number;
  request_id: string;
}
```

## Common mistakes

- **No bounds set.** Without `limit`/`max_depth`/`max_breadth`, a crawl can fan out widely and burn credits. Always constrain.
- **Treating filters as globs.** `select_paths`, `exclude_paths`, etc. are **regex**, not glob patterns.
- **Forgetting `allow_external`.** By default crawls stay on the seed domain; set `allow_external=true` to follow outbound links.
- **Expecting `title` in results.** Crawl results return `url` and `raw_content` only (unlike Extract).
- **Short timeouts.** Crawls take much longer than Search/Extract.

## Best practices

- Start narrow: small `max_depth` and a `limit`, then widen once filters are validated.
- Use `instructions` plus `select_paths` together to keep the crawl focused and cheap.
- Test regex patterns against sample URLs before launching large crawls.
- Use `extract_depth="basic"` first to scope a site; switch to `advanced` only where needed.

## Production notes

- Crawl is per-page billed and can consume many credits quickly — set hard `limit`s. <br>`> Verification needed: confirm exact per-page credit cost with https://docs.tavily.com`
- Use generous client timeouts (120s+ in the example) and consider running crawls as background jobs.
- Cache crawl outputs; re-crawl on a schedule rather than per request.
- Monitor consumption via [GET /usage](./08-rate-limits-and-quotas.md).

## Security notes

- Restrict crawl targets to allow-listed domains in your application to prevent abuse.
- Be mindful of crawling third-party sites — respect robots and terms of service.
- Sanitize `raw_content` before rendering or feeding into downstream systems.
- Keep `TAVILY_API_KEY` server-side.
