# Common Response Fields

Tavily responses share a consistent set of fields across endpoints. This page explains each one, including subtle distinctions (such as `content` vs `raw_content`), and provides a TypeScript union covering every response shape.

## Field reference

| Field            | Appears in                         | Type            | Meaning |
|------------------|------------------------------------|-----------------|---------|
| `request_id`     | search, extract, crawl, map        | string          | Unique ID for the request. Log it for debugging and support. |
| `response_time`  | search, extract, crawl, map        | float           | Server-side processing time in seconds. |
| `results`        | search, extract, crawl, map        | array           | Endpoint payload. Shape differs per endpoint (see below). |
| `score`          | search (`results[].score`)         | float (0.0–1.0) | Relevance of a result to the query; higher is more relevant. |
| `content`        | search (`results[].content`)       | string          | Short relevant snippet/chunk extracted for the query. |
| `raw_content`    | search, extract, crawl             | string \| null  | Full cleaned page content. `null` on search unless opted in. |
| `answer`         | search                             | string \| null  | LLM-generated answer; `null` unless `include_answer` is set. |
| `images`         | search, extract                    | array           | Images; shape varies (see below). |
| `failed_results` | extract                            | array           | URLs that could not be extracted (empty when all succeed). |
| `base_url`       | crawl, map                         | string          | Root URL the crawl/map started from. |

## `request_id`

A unique identifier returned with every successful (and many error) responses. Persist it in your application logs. When contacting Tavily support or debugging an anomaly, include this value so the request can be traced.

## `response_time`

The server-side processing time in seconds (a float). Useful for:

- Detecting latency regressions over time.
- Comparing `basic` vs `advanced` cost/latency trade-offs.
- Alerting when processing time spikes.

It does not include your network round-trip; measure end-to-end latency separately on the client.

## `results` (shape by endpoint)

| Endpoint   | `results` element shape |
|------------|--------------------------|
| `/search`  | `{ title, url, content, score, raw_content }` |
| `/extract` | `{ url, title, raw_content, images? }` |
| `/crawl`   | `{ url, raw_content }` |
| `/map`     | `string` (a URL) |

> On `/map`, `results` is an array of plain URL strings, **not** objects.

## `score`

A float between `0.0` and `1.0` indicating how relevant a search result is to the query. Use it to:

- Filter out low-relevance results (e.g., drop `score < 0.5`).
- Rank or weight sources when synthesizing an answer.

Only present on `/search` results.

## `content` vs `raw_content`

This is the most common point of confusion:

| Field         | What it is                                   | Size      | Available on |
|---------------|----------------------------------------------|-----------|--------------|
| `content`     | A short, query-relevant snippet/chunk        | Small     | `/search` results |
| `raw_content` | The full cleaned page content (Markdown/text)| Large     | `/search` (opt-in), `/extract`, `/crawl` |

- On `/search`, `content` is always populated; `raw_content` is `null` unless you set `include_raw_content`.
- On `/extract` and `/crawl`, the full page content is in `raw_content` (there is no `content` field).
- Use `content` for quick relevance/ranking; use `raw_content` when you need the entire page.

## `answer`

When `include_answer` is set on `/search`, Tavily returns an LLM-generated answer string synthesized from the results. It is `null` when not requested. `include_answer="advanced"` produces a longer, more detailed answer than `basic`/`true`.

## `images`

Returned on `/search` (when `include_images`) and `/extract` (when `include_images`).

- **Search, without descriptions:** array of image URL strings.
- **Search, with `include_image_descriptions=true`:** array of `{ url, title, description }`.
- **Extract:** `results[].images` is an array of image URL strings (present only when `include_images=true`).

Always check the element type before accessing properties.

## `failed_results`

Specific to `/extract`. An array of URLs that could not be extracted (paywalls, blocks, 404s, etc.). It is empty when all URLs succeed. Always inspect it to handle partial success and retry only the failed URLs.

## `base_url`

Returned by `/crawl` and `/map`. The root URL the operation started from, echoed back so you can correlate results with the seed.

## TypeScript: union over all responses

```typescript
// ---- Shared sub-types ----
export interface SearchResultItem {
  title: string;
  url: string;
  content: string;
  score: number;
  raw_content: string | null;
}

export interface SearchImageObject {
  url: string;
  title?: string;
  description?: string;
}
export type SearchImage = string | SearchImageObject;

export interface ExtractResultItem {
  url: string;
  title: string;
  raw_content: string;
  images?: string[];
}

export interface CrawlResultItem {
  url: string;
  raw_content: string;
}

// ---- Per-endpoint responses ----
export interface SearchResponse {
  query: string;
  follow_up_questions: null;
  answer: string | null;
  images: SearchImage[];
  results: SearchResultItem[];
  response_time: number;
  request_id: string;
}

export interface ExtractResponse {
  results: ExtractResultItem[];
  failed_results: unknown[];
  response_time: number;
  request_id: string;
}

export interface CrawlResponse {
  base_url: string;
  results: CrawlResultItem[];
  response_time: number;
  request_id: string;
}

export interface MapResponse {
  base_url: string;
  results: string[];
  response_time: number;
  request_id: string;
}

// ---- Error shapes (see 07-error-codes.md) ----
export interface AuthErrorResponse {
  detail: { error: string };
}
export interface ValidationErrorItem {
  type: string;
  loc: (string | number)[];
  msg: string;
  input: unknown;
}
export interface ValidationErrorResponse {
  detail: ValidationErrorItem[];
}

// ---- Discriminated-ish union over all responses ----
export type TavilyResponse =
  | SearchResponse
  | ExtractResponse
  | CrawlResponse
  | MapResponse;

export type TavilyErrorResponse =
  | AuthErrorResponse
  | ValidationErrorResponse;

export type TavilyAnyResponse = TavilyResponse | TavilyErrorResponse;

// Narrowing helpers
export function isMapResponse(r: TavilyResponse): r is MapResponse {
  return "base_url" in r && Array.isArray(r.results) &&
    (r.results.length === 0 || typeof r.results[0] === "string");
}

export function isValidationError(
  r: TavilyErrorResponse
): r is ValidationErrorResponse {
  return Array.isArray((r as ValidationErrorResponse).detail);
}
```

## Best practices

- Always log `request_id` and `response_time`.
- Defensively check element types in `results` and `images` before property access.
- Filter search results by `score` to control quality.
- Distinguish `content` (snippet) from `raw_content` (full page) in your data model.

## Security notes

- Treat all `content`, `raw_content`, and `answer` text as untrusted; sanitize before rendering.
- Do not log full `raw_content` if it may contain sensitive scraped data; log `request_id` instead.
