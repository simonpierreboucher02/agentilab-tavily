# Map Endpoint (BETA)

> **Beta:** The Map endpoint is in beta. Its parameters and behavior may change. `> Verification needed: confirm current beta status with https://docs.tavily.com`

## Overview

The **Map** endpoint discovers the URL structure of a website starting from a root URL. Unlike Crawl, Map **does not extract page content** — it only returns the list of discovered URLs. Use it to build a sitemap, scope a later crawl, or understand a site's layout cheaply.

| Property            | Value                                   |
|---------------------|-----------------------------------------|
| **Endpoint name**   | Map (beta)                              |
| **HTTP method**     | `POST`                                  |
| **URL path**        | `https://api.tavily.com/map`            |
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
  "allow_external": false,
  "categories": []
}
```

### Parameters

| Name             | Type     | Required | Default | Description |
|------------------|----------|----------|---------|-------------|
| `url`            | string   | **Yes**  | —       | The root URL to start mapping from. |
| `max_depth`      | integer  | No       | `1`     | Maximum link depth from the root URL. |
| `max_breadth`    | integer  | No       | —       | Maximum number of links to follow per page. <br>`> Verification needed: confirm default with https://docs.tavily.com` |
| `limit`          | integer  | No       | —       | Maximum total number of URLs to discover. <br>`> Verification needed: confirm default with https://docs.tavily.com` |
| `instructions`   | string   | No       | —       | Natural-language guidance to focus discovery. |
| `select_paths`   | string[] | No       | `[]`    | Regex patterns; only map URL paths that match. |
| `select_domains` | string[] | No       | `[]`    | Regex patterns; only map domains that match. |
| `exclude_paths`  | string[] | No       | `[]`    | Regex patterns; skip URL paths that match. |
| `allow_external` | boolean  | No       | `false` | Whether to follow links to external domains. |
| `categories`     | string[] | No       | `[]`    | Restrict mapping to content categories. <br>`> Verification needed: confirm accepted values with https://docs.tavily.com` |

> Map shares the crawl-style parameters above. Note it does **not** take `extract_depth` or `format`, because no content is extracted.

### Required vs optional

- **Required:** `url`
- **Optional:** all other parameters.

## Response schema

| Field            | Type      | Description |
|------------------|-----------|-------------|
| `base_url`       | string    | The root URL the map started from. |
| `results`        | string[]  | Array of discovered URL strings (no content). |
| `response_time`  | float     | Server-side processing time in seconds. |
| `request_id`     | string    | Unique identifier for the request. |

## Example successful response

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    "https://docs.example.com/getting-started",
    "https://docs.example.com/api/auth",
    "https://docs.example.com/api/search",
    "https://docs.example.com/faq"
  ],
  "response_time": 1.95,
  "request_id": "req_map_321def"
}
```

## Example error response

```json
{
  "detail": {
    "error": "Unauthorized: missing or invalid API key."
  }
}
```

See [Error Codes](./07-error-codes.md).

## curl example

```bash
curl -s -X POST "https://api.tavily.com/map" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://docs.example.com",
    "max_depth": 2,
    "instructions": "Map only API reference pages",
    "select_paths": ["/api/.*"]
  }'
```

## JavaScript (fetch) example

```javascript
const apiKey = process.env.TAVILY_API_KEY;

const res = await fetch("https://api.tavily.com/map", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://docs.example.com",
    max_depth: 2,
    instructions: "Map only API reference pages",
    select_paths: ["/api/.*"],
  }),
});

if (!res.ok) {
  throw new Error(`Tavily map failed: ${res.status} ${await res.text()}`);
}

const data = await res.json();
console.log(`Discovered ${data.results.length} URLs under ${data.base_url}`);
data.results.forEach((u) => console.log(u));
```

## Python (requests) example

```python
import os
import requests

api_key = os.environ["TAVILY_API_KEY"]

resp = requests.post(
    "https://api.tavily.com/map",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    },
    json={
        "url": "https://docs.example.com",
        "max_depth": 2,
        "instructions": "Map only API reference pages",
        "select_paths": ["/api/.*"],
    },
    timeout=120,
)
resp.raise_for_status()
data = resp.json()

print(f"Discovered {len(data['results'])} URLs under {data['base_url']}")
for url in data["results"]:
    print(url)
```

## TypeScript type definitions

```typescript
export interface MapRequest {
  url: string;
  max_depth?: number;
  max_breadth?: number;
  limit?: number;
  instructions?: string;
  select_paths?: string[];
  select_domains?: string[];
  exclude_paths?: string[];
  allow_external?: boolean;
  categories?: string[];
}

export interface MapResponse {
  base_url: string;
  results: string[];
  response_time: number;
  request_id: string;
}
```

## Common mistakes

- **Expecting page content.** Map returns URL strings only. Use [Crawl](./03-crawl-endpoint.md) or [Extract](./02-extract-endpoint.md) to get content.
- **Sending `extract_depth` or `format`.** Map ignores/does not accept these content parameters.
- **Treating `results` as objects.** Each element is a plain URL string, not a `{url, ...}` object.
- **Using glob syntax.** Path/domain filters are regex.

## Best practices

- Run Map first to scope a site cheaply, then feed selected URLs into Extract or a targeted Crawl.
- Use `instructions` + `select_paths` to keep discovery focused.
- Set a `limit` to cap how many URLs are returned for large sites.

## Production notes

- Map is cheaper than Crawl because no content is extracted, but still consumes credits. <br>`> Verification needed: confirm per-call credit cost with https://docs.tavily.com`
- Use generous timeouts for large sites; consider background jobs.
- Cache the discovered URL list and refresh on a schedule.
- Monitor consumption via [GET /usage](./08-rate-limits-and-quotas.md).

## Security notes

- Restrict mappable targets to allow-listed domains to prevent abuse.
- Respect target sites' robots and terms of service.
- Keep `TAVILY_API_KEY` server-side only.
