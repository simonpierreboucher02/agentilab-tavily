# Extract Endpoint

## Overview

The **Extract** endpoint retrieves and returns the cleaned content of one or more specific web pages. Unlike Search (which discovers pages), Extract takes URLs you already have and returns their full parsed content as Markdown or text.

| Property            | Value                                   |
|---------------------|-----------------------------------------|
| **Endpoint name**   | Extract                                 |
| **HTTP method**     | `POST`                                  |
| **URL path**        | `https://api.tavily.com/extract`        |
| **Auth required**   | Yes (Bearer token)                      |
| **Content type**    | `application/json`                       |

## Authentication

Requests require a Bearer token in the `Authorization` header. Read the key from an environment variable such as `TAVILY_API_KEY`; never hardcode it.

### Request headers

| Header          | Value                          | Required |
|-----------------|--------------------------------|----------|
| `Authorization` | `Bearer <TAVILY_API_KEY>`      | Yes      |
| `Content-Type`  | `application/json`             | Yes      |

## Request body schema

```json
{
  "urls": "string | string[]",
  "extract_depth": "basic | advanced",
  "format": "markdown | text",
  "include_images": false
}
```

### Parameters

| Name             | Type                          | Required | Default      | Description |
|------------------|-------------------------------|----------|--------------|-------------|
| `urls`           | string \| string[]            | **Yes**  | —            | A single URL or a list of URLs to extract content from. |
| `extract_depth`  | `"basic"` \| `"advanced"`     | No       | `"basic"`    | `advanced` performs deeper extraction (more thorough parsing) and costs more credits. |
| `format`         | `"markdown"` \| `"text"`      | No       | `"markdown"` | Output format for `raw_content`. |
| `include_images` | boolean                       | No       | `false`      | Include images found on each page. |

### Required vs optional

- **Required:** `urls`
- **Optional:** `extract_depth`, `format`, `include_images`

## Response schema

| Field                       | Type     | Description |
|-----------------------------|----------|-------------|
| `results`                   | array    | Successfully extracted pages. |
| `results[].url`             | string   | The URL that was extracted. |
| `results[].title`           | string   | Page title. |
| `results[].raw_content`     | string   | Full cleaned page content in the requested `format`. |
| `results[].images`          | array    | Present when `include_images=true`; image URLs from the page. |
| `failed_results`            | array    | URLs that could not be extracted (empty when all succeed). |
| `response_time`             | float    | Server-side processing time in seconds. |
| `request_id`                | string   | Unique identifier for the request. |

## Example successful response

```json
{
  "results": [
    {
      "url": "https://en.wikipedia.org/wiki/Paris",
      "title": "Paris - Wikipedia",
      "raw_content": "# Paris\n\nParis is the capital and most populous city of France...",
      "images": [
        "https://upload.wikimedia.org/paris1.jpg"
      ]
    }
  ],
  "failed_results": [],
  "response_time": 0.87,
  "request_id": "req_extract_789xyz"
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
curl -s -X POST "https://api.tavily.com/extract" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "urls": ["https://en.wikipedia.org/wiki/Paris"],
    "extract_depth": "advanced",
    "format": "markdown",
    "include_images": true
  }'
```

## JavaScript (fetch) example

```javascript
const apiKey = process.env.TAVILY_API_KEY;

const res = await fetch("https://api.tavily.com/extract", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    urls: ["https://en.wikipedia.org/wiki/Paris"],
    extract_depth: "advanced",
    format: "markdown",
    include_images: true,
  }),
});

if (!res.ok) {
  throw new Error(`Tavily extract failed: ${res.status} ${await res.text()}`);
}

const data = await res.json();
data.results.forEach((r) => console.log(r.title, r.raw_content.length));
if (data.failed_results.length) console.warn("Failed:", data.failed_results);
```

## Python (requests) example

```python
import os
import requests

api_key = os.environ["TAVILY_API_KEY"]

resp = requests.post(
    "https://api.tavily.com/extract",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    },
    json={
        "urls": ["https://en.wikipedia.org/wiki/Paris"],
        "extract_depth": "advanced",
        "format": "markdown",
        "include_images": True,
    },
    timeout=60,
)
resp.raise_for_status()
data = resp.json()

for r in data["results"]:
    print(r["title"], len(r["raw_content"]))

if data["failed_results"]:
    print("Failed:", data["failed_results"])
```

## TypeScript type definitions

```typescript
export type ExtractDepth = "basic" | "advanced";
export type ExtractFormat = "markdown" | "text";

export interface ExtractRequest {
  urls: string | string[];
  extract_depth?: ExtractDepth;
  format?: ExtractFormat;
  include_images?: boolean;
}

export interface ExtractResultItem {
  url: string;
  title: string;
  raw_content: string;
  images?: string[];
}

export interface ExtractResponse {
  results: ExtractResultItem[];
  failed_results: unknown[];
  response_time: number;
  request_id: string;
}
```

## Common mistakes

- **Passing a search query instead of URLs.** Extract requires actual URLs; it does not search.
- **Ignoring `failed_results`.** Some URLs may fail (paywalls, blocks, 404s) while others succeed — always inspect this array.
- **Assuming `images` is always present.** It only appears when `include_images=true`.
- **Sending too many URLs in one call** without considering per-page credit cost and latency.
- **Expecting HTML.** Output is cleaned Markdown or plain text, not raw HTML.

## Best practices

- Batch related URLs into a single request to reduce overhead, but keep batch sizes reasonable for latency and credits.
- Use `extract_depth="basic"` for simple pages; switch to `advanced` for content-heavy or JS-rendered pages.
- Choose `format="text"` when feeding content to embeddings/LLMs that do not need Markdown structure; use `markdown` to preserve headings and links.
- Always handle partial success via `failed_results`.

## Production notes

- Extraction is per-page billed; monitor credit usage via [GET /usage](./08-rate-limits-and-quotas.md).
- Use a longer client timeout than Search (60s in the example) since multi-URL extraction takes longer.
- De-duplicate URLs before sending to avoid wasted credits.
- Retry only the URLs that appear in `failed_results`, not the whole batch.

## Security notes

- Treat extracted `raw_content` as untrusted; sanitize before rendering in any UI to avoid injection.
- Validate user-supplied URLs (scheme, host allow-lists) to prevent SSRF-style abuse via your service.
- Keep `TAVILY_API_KEY` server-side only.
