# 03 — Tools Reference

The server exposes four tools. Each maps to a Tavily API endpoint and validates its input with a zod schema before calling the typed client. Inputs are advertised to the host via JSON schema derived from the zod schema.

| Tool | Status | Endpoint |
|------|--------|----------|
| `tavily_search` | Stable | `POST /search` |
| `tavily_extract` | Stable | `POST /extract` |
| `tavily_crawl` | Beta | `POST /crawl` |
| `tavily_map` | Beta | `POST /map` |

> Defaults shown reflect Tavily's documented behavior where known. Where a default is uncertain, the server omits the parameter rather than guessing. Confirm with https://docs.tavily.com.

---

## `tavily_search`

**Description.** Run a live web search and return ranked results, optionally with an AI-generated answer and images.

**When to use.** For current events, facts that need citations, broad discovery of relevant pages, or when you don't yet know which URL to read. Prefer this as the entry point of most research flows.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `query` | string | Yes | — | The search query. |
| `search_depth` | `"basic"` \| `"advanced"` | No | `"basic"` | `advanced` performs deeper retrieval (slower, higher cost). |
| `topic` | `"general"` \| `"news"` | No | `"general"` | Search topic. `news` biases toward recent news sources. |
| `days` | integer | No | — | For `topic: "news"`, limit results to the last N days. |
| `time_range` | string | No | — | Relative time filter (e.g., `day`, `week`, `month`, `year`). |
| `max_results` | integer | No | `5` | Number of results to return (typical range 1–20). |
| `include_answer` | boolean \| string | No | `false` | Include an AI-generated answer. May accept `"basic"`/`"advanced"` for answer depth. |
| `include_raw_content` | boolean | No | `false` | Include full raw page content per result. |
| `include_images` | boolean | No | `false` | Include related image URLs. |
| `include_image_descriptions` | boolean | No | `false` | Include text descriptions for returned images. |
| `include_domains` | string[] | No | — | Restrict results to these domains. |
| `exclude_domains` | string[] | No | — | Exclude results from these domains. |

> Verification needed: exact accepted values for `include_answer` and `time_range` — confirm with https://docs.tavily.com.

### Output shape

```json
{
  "query": "string",
  "answer": "string | null",
  "results": [
    {
      "title": "string",
      "url": "string",
      "content": "string",
      "score": 0.0,
      "published_date": "string | null",
      "raw_content": "string | null"
    }
  ],
  "images": [],
  "response_time": 0.0
}
```

### Example input

```json
{
  "query": "EU AI Act enforcement timeline",
  "search_depth": "advanced",
  "topic": "news",
  "days": 30,
  "max_results": 5,
  "include_answer": true,
  "include_domains": ["europa.eu"]
}
```

### Example output

```json
{
  "query": "EU AI Act enforcement timeline",
  "answer": "The EU AI Act entered into force in 2024, with obligations phasing in ...",
  "results": [
    {
      "title": "AI Act timeline",
      "url": "https://europa.eu/ai-act",
      "content": "Key dates for enforcement ...",
      "score": 0.91,
      "published_date": "2026-05-10"
    }
  ],
  "response_time": 1.73
}
```

### Common errors

| Error | Cause | Action |
|-------|-------|--------|
| 422 | Empty `query`, `max_results` out of range | Fix the parameter, retry. |
| 401 | Invalid key | Operator must fix `TAVILY_API_KEY`. |
| 429 | Rate/quota limit | Server retries with backoff; reduce call rate. |

---

## `tavily_extract`

**Description.** Extract clean, readable content from one or more URLs.

**When to use.** After a search has identified specific URLs, or when the user gives explicit URLs to read. Use to pull full text for summarization, quoting, or analysis.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `urls` | string \| string[] | Yes | — | One URL or a list of URLs to extract. |
| `extract_depth` | `"basic"` \| `"advanced"` | No | `"basic"` | `advanced` extracts more thoroughly (slower, higher cost). |
| `format` | `"markdown"` \| `"text"` | No | `"markdown"` | Output content format. |
| `include_images` | boolean | No | `false` | Include images found on the page(s). |

> Verification needed: accepted values for `format` — confirm with https://docs.tavily.com.

### Output shape

```json
{
  "results": [
    { "url": "string", "raw_content": "string", "images": [] }
  ],
  "failed_results": [
    { "url": "string", "error": "string" }
  ],
  "response_time": 0.0
}
```

### Example input

```json
{
  "urls": ["https://example.com/whitepaper", "https://example.com/faq"],
  "extract_depth": "advanced",
  "format": "markdown",
  "include_images": false
}
```

### Example output

```json
{
  "results": [
    {
      "url": "https://example.com/whitepaper",
      "raw_content": "# Whitepaper\n\nExtracted body text ..."
    }
  ],
  "failed_results": [
    { "url": "https://example.com/faq", "error": "Timed out fetching URL" }
  ],
  "response_time": 1.21
}
```

### Common errors

| Error | Cause | Action |
|-------|-------|--------|
| 422 | Malformed URL, empty `urls` | Validate URLs, retry. |
| Per-URL failure | Page unreachable / blocked | Inspect `failed_results`; retry individually or skip. |
| 429 | Rate limit | Server retries; reduce batch size. |

---

## `tavily_crawl` (beta)

**Description.** Crawl a website starting from a URL, following links within configured bounds, and return extracted content for discovered pages.

**When to use.** When you need broad coverage of a site (e.g., an entire documentation section) rather than a few known pages. Heavier and slower than `extract`; use bounded.

> Beta. Verification needed: parameter names, defaults, and output shape — confirm with https://docs.tavily.com.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `url` | string | Yes | — | Starting URL for the crawl. |
| `max_depth` | integer | No | — | How many link levels deep to follow. |
| `max_breadth` | integer | No | — | Max links to follow per page. |
| `limit` | integer | No | — | Max total pages to crawl. |
| `instructions` | string | No | — | Natural-language guidance for what to collect. |
| `select_paths` | string[] | No | — | Regex path patterns to include. |
| `exclude_paths` | string[] | No | — | Regex path patterns to exclude. |
| `allow_external` | boolean | No | `false` | Whether to follow links to other domains. |
| `extract_depth` | `"basic"` \| `"advanced"` | No | `"basic"` | Extraction depth for crawled pages. |

> Verification needed: defaults for `max_depth`, `max_breadth`, `limit` — confirm with https://docs.tavily.com.

### Output shape

```json
{
  "base_url": "string",
  "results": [
    { "url": "string", "raw_content": "string" }
  ],
  "response_time": 0.0
}
```

### Example input

```json
{
  "url": "https://docs.example.com",
  "max_depth": 2,
  "max_breadth": 20,
  "limit": 50,
  "instructions": "Collect all API reference pages",
  "select_paths": ["/api/.*"],
  "exclude_paths": ["/blog/.*"],
  "allow_external": false,
  "extract_depth": "basic"
}
```

### Example output

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    { "url": "https://docs.example.com/api/search", "raw_content": "..." },
    { "url": "https://docs.example.com/api/extract", "raw_content": "..." }
  ],
  "response_time": 5.34
}
```

### Common errors

| Error | Cause | Action |
|-------|-------|--------|
| 422 | Invalid `url` or bad regex in paths | Fix inputs, retry. |
| Timeout | High `limit`/`max_depth` exceeds `TAVILY_TIMEOUT_MS` | Lower limits or raise timeout. |
| 429 | Rate limit (crawls are costly) | Reduce scope; server retries. |

---

## `tavily_map` (beta)

**Description.** Map the link/structure graph of a site starting from a URL, returning discovered URLs (without full content extraction).

**When to use.** To understand a site's structure or enumerate pages before deciding what to extract/crawl. Cheaper than `crawl` because it does not extract page bodies.

> Beta. Verification needed: parameter names, defaults, and output shape — confirm with https://docs.tavily.com.

### Input schema

| Name | Type | Required | Default | Description |
|------|------|----------|---------|-------------|
| `url` | string | Yes | — | Starting URL to map. |
| `max_depth` | integer | No | — | Link levels to traverse. |
| `max_breadth` | integer | No | — | Max links per page. |
| `limit` | integer | No | — | Max total URLs to return. |
| `instructions` | string | No | — | Natural-language guidance for the mapping. |
| `select_paths` | string[] | No | — | Regex path patterns to include. |
| `exclude_paths` | string[] | No | — | Regex path patterns to exclude. |
| `allow_external` | boolean | No | `false` | Whether to include links to other domains. |

> Verification needed: defaults for `max_depth`, `max_breadth`, `limit` — confirm with https://docs.tavily.com.

### Output shape

```json
{
  "base_url": "string",
  "results": ["string", "string"],
  "response_time": 0.0
}
```

### Example input

```json
{
  "url": "https://docs.example.com",
  "max_depth": 2,
  "max_breadth": 20,
  "limit": 100,
  "instructions": "Map the documentation tree",
  "select_paths": ["/docs/.*"],
  "allow_external": false
}
```

### Example output

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    "https://docs.example.com/docs/intro",
    "https://docs.example.com/docs/api",
    "https://docs.example.com/docs/guides/quickstart"
  ],
  "response_time": 2.41
}
```

### Common errors

| Error | Cause | Action |
|-------|-------|--------|
| 422 | Invalid `url` or bad regex | Fix inputs, retry. |
| Timeout | Large site + high `limit` | Lower `limit`/`max_depth` or raise timeout. |
| 429 | Rate limit | Reduce scope; server retries. |

---

## See also

- Error semantics: [05-error-handling.md](05-error-handling.md)
- How an agent should choose between these tools: [06-agent-usage.md](06-agent-usage.md)
