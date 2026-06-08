# Search Endpoint

## Overview

The **Search** endpoint runs a web search optimized for Large Language Models (LLMs) and AI agents. It returns ranked, cleaned web results and can optionally include an LLM-generated answer, raw page content, and images.

| Property            | Value                                   |
|---------------------|-----------------------------------------|
| **Endpoint name**   | Search                                  |
| **HTTP method**     | `POST`                                  |
| **URL path**        | `https://api.tavily.com/search`         |
| **Auth required**   | Yes (Bearer token)                      |
| **Content type**    | `application/json`                       |

## Authentication

All requests must include a Bearer token in the `Authorization` header. Never hardcode your API key — read it from an environment variable such as `TAVILY_API_KEY`.

### Request headers

| Header          | Value                          | Required |
|-----------------|--------------------------------|----------|
| `Authorization` | `Bearer <TAVILY_API_KEY>`      | Yes      |
| `Content-Type`  | `application/json`             | Yes      |

## Request body schema

```json
{
  "query": "string",
  "search_depth": "basic | advanced",
  "topic": "general | news",
  "days": 7,
  "time_range": "day | week | month | year",
  "max_results": 5,
  "chunks_per_source": 3,
  "include_answer": false,
  "include_raw_content": false,
  "include_images": false,
  "include_image_descriptions": false,
  "include_domains": [],
  "exclude_domains": [],
  "country": null,
  "auto_parameters": false
}
```

### Parameters

| Name                         | Type                              | Required | Default     | Description |
|------------------------------|-----------------------------------|----------|-------------|-------------|
| `query`                      | string                            | **Yes**  | —           | The search query string. |
| `search_depth`               | `"basic"` \| `"advanced"`         | No       | `"basic"`   | `advanced` costs more credits and returns more relevant content chunks per source. |
| `topic`                      | `"general"` \| `"news"`           | No       | `"general"` | Search category. Use `news` for recent current-events content. |
| `days`                       | integer                           | No       | `7`         | How many days back to search. Only applies when `topic="news"`. |
| `time_range`                 | `"day"` \| `"week"` \| `"month"` \| `"year"` | No | —      | Restrict results by recency. Also accepts the short forms `d`, `w`, `m`, `y`. |
| `max_results`                | integer                           | No       | `5`         | Number of results to return. Range `0–20`. |
| `chunks_per_source`          | integer                           | No       | `3`         | Number of content chunks returned per source. Range `1–3`. Only applies when `search_depth="advanced"`. <br>`> Verification needed: confirm exact bounds with https://docs.tavily.com` |
| `include_answer`             | boolean \| `"basic"` \| `"advanced"` | No    | `false`     | Include an LLM-generated answer to the query. `basic`/`true` returns a quick answer; `advanced` returns a more detailed answer. |
| `include_raw_content`        | boolean \| `"markdown"` \| `"text"` | No     | `false`     | Include the full cleaned page content. `markdown`/`true` returns Markdown; `text` returns plain text. |
| `include_images`             | boolean                           | No       | `false`     | Include a list of query-related images. |
| `include_image_descriptions` | boolean                           | No       | `false`     | When `include_images` is true, add a description to each image. |
| `include_domains`            | string[]                          | No       | `[]`        | Only include results from these domains. |
| `exclude_domains`            | string[]                          | No       | `[]`        | Exclude results from these domains. |
| `country`                    | string                            | No       | `null`      | Boost results from a specific country. Only applies when `topic="general"`. <br>`> Verification needed: confirm accepted country values with https://docs.tavily.com` |
| `auto_parameters`            | boolean                           | No       | `false`     | Let Tavily automatically tune parameters for the query. <br>`> Verification needed: confirm behavior with https://docs.tavily.com` |

### Required vs optional

- **Required:** `query`
- **Optional:** everything else. All optional parameters have sensible defaults; a minimal request needs only `query`.

## Response schema

| Field                  | Type                | Description |
|------------------------|---------------------|-------------|
| `query`                | string              | The query that was executed (echoed back). |
| `follow_up_questions`  | null                | Reserved; currently returned as `null`. |
| `answer`               | string \| null      | The LLM-generated answer when `include_answer` is set; otherwise `null`. |
| `images`               | array               | Image URLs. With `include_image_descriptions`, each item is `{url, title, description}`. |
| `results`              | array               | Ranked search results (see below). |
| `results[].title`      | string              | Page title. |
| `results[].url`        | string              | Page URL. |
| `results[].content`    | string              | Relevant content snippet/chunk. |
| `results[].score`      | float               | Relevance score, `0.0–1.0`. |
| `results[].raw_content`| string \| null      | Full cleaned page content when `include_raw_content` is set; otherwise `null`. |
| `response_time`        | float               | Server-side processing time in seconds. |
| `request_id`           | string              | Unique identifier for the request (use in support/debugging). |

## Example successful response

```json
{
  "query": "What is the capital of France?",
  "follow_up_questions": null,
  "answer": "The capital of France is Paris.",
  "images": [
    {
      "url": "https://example.com/paris.jpg",
      "title": "Paris skyline",
      "description": "Aerial view of Paris with the Eiffel Tower."
    }
  ],
  "results": [
    {
      "title": "Paris - Wikipedia",
      "url": "https://en.wikipedia.org/wiki/Paris",
      "content": "Paris is the capital and most populous city of France...",
      "score": 0.98,
      "raw_content": null
    },
    {
      "title": "France - Country Profile",
      "url": "https://example.com/france",
      "content": "France's capital, Paris, is a major European city...",
      "score": 0.91,
      "raw_content": null
    }
  ],
  "response_time": 1.42,
  "request_id": "req_abc123def456"
}
```

## Example error response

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

See [Error Codes](./07-error-codes.md) for the full list.

## curl example

```bash
curl -s -X POST "https://api.tavily.com/search" \
  -H "Authorization: Bearer ${TAVILY_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What is the capital of France?",
    "search_depth": "advanced",
    "max_results": 5,
    "include_answer": true
  }'
```

## JavaScript (fetch) example

```javascript
const apiKey = process.env.TAVILY_API_KEY;

const res = await fetch("https://api.tavily.com/search", {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    query: "What is the capital of France?",
    search_depth: "advanced",
    max_results: 5,
    include_answer: true,
  }),
});

if (!res.ok) {
  throw new Error(`Tavily search failed: ${res.status} ${await res.text()}`);
}

const data = await res.json();
console.log(data.answer);
data.results.forEach((r) => console.log(r.score, r.url));
```

## Python (requests) example

```python
import os
import requests

api_key = os.environ["TAVILY_API_KEY"]

resp = requests.post(
    "https://api.tavily.com/search",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    },
    json={
        "query": "What is the capital of France?",
        "search_depth": "advanced",
        "max_results": 5,
        "include_answer": True,
    },
    timeout=30,
)
resp.raise_for_status()
data = resp.json()

print(data["answer"])
for r in data["results"]:
    print(r["score"], r["url"])
```

## TypeScript type definitions

```typescript
export type SearchDepth = "basic" | "advanced";
export type SearchTopic = "general" | "news";
export type TimeRange = "day" | "week" | "month" | "year" | "d" | "w" | "m" | "y";
export type IncludeAnswer = boolean | "basic" | "advanced";
export type IncludeRawContent = boolean | "markdown" | "text";

export interface SearchRequest {
  query: string;
  search_depth?: SearchDepth;
  topic?: SearchTopic;
  days?: number;
  time_range?: TimeRange;
  max_results?: number;
  chunks_per_source?: number;
  include_answer?: IncludeAnswer;
  include_raw_content?: IncludeRawContent;
  include_images?: boolean;
  include_image_descriptions?: boolean;
  include_domains?: string[];
  exclude_domains?: string[];
  country?: string | null;
  auto_parameters?: boolean;
}

export interface SearchImage {
  url: string;
  title?: string;
  description?: string;
}

export interface SearchResultItem {
  title: string;
  url: string;
  content: string;
  score: number;
  raw_content: string | null;
}

export interface SearchResponse {
  query: string;
  follow_up_questions: null;
  answer: string | null;
  images: Array<string | SearchImage>;
  results: SearchResultItem[];
  response_time: number;
  request_id: string;
}
```

## Common mistakes

- **Setting `days` with `topic="general"`.** The `days` parameter only takes effect for `topic="news"`.
- **Setting `chunks_per_source` with `search_depth="basic"`.** It only applies to `advanced` searches.
- **Expecting `raw_content` without opting in.** It is `null` unless `include_raw_content` is set.
- **Requesting `max_results` above 20.** The valid range is `0–20`.
- **Confusing `content` and `raw_content`.** `content` is a short relevant snippet; `raw_content` is the full page.
- **Hardcoding the API key** instead of reading it from an environment variable.

## Best practices

- Use `search_depth="basic"` for cheap, fast queries; reserve `advanced` for high-precision retrieval (it costs more credits).
- Use `include_answer="advanced"` only when you need a synthesized response — it adds latency and cost.
- Constrain results with `include_domains` / `exclude_domains` to improve relevance for domain-specific agents.
- Use `topic="news"` with `days` for time-sensitive current-events queries.
- Persist `request_id` in your logs for traceability and support requests.

## Production notes

- Set a client-side timeout (the example uses 30s). Advanced searches with answers take longer.
- Respect `response_time` trends to spot latency regressions.
- Cache results for identical queries where freshness allows, to save credits.
- Implement retry with backoff for `429` and `5xx` responses (see [Error Codes](./07-error-codes.md)).

## Security notes

- Store `TAVILY_API_KEY` in a secrets manager or environment variable, never in source control.
- Do not expose your API key in client-side/browser code — proxy Tavily calls through your backend.
- Treat `query` as untrusted user input; validate and sanitize before logging.
- Rotate keys periodically and on suspected compromise.
