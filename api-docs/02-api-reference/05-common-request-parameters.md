# Common Request Parameters

This page documents parameters and conventions shared across multiple Tavily endpoints, so you can learn them once and apply them everywhere. For endpoint-specific behavior, see each endpoint page.

## Authentication header (all endpoints)

Every request to `https://api.tavily.com` must include:

| Header          | Value                          | Required | Notes |
|-----------------|--------------------------------|----------|-------|
| `Authorization` | `Bearer <TAVILY_API_KEY>`      | Yes      | Read the key from an environment variable; never hardcode it. |
| `Content-Type`  | `application/json`             | Yes (POST) | Required for all POST endpoints (`/search`, `/extract`, `/crawl`, `/map`). `GET /usage` has no body. |

```bash
-H "Authorization: Bearer ${TAVILY_API_KEY}"
-H "Content-Type: application/json"
```

## Master parameter table (cross-endpoint)

The table below lists parameters that appear on more than one endpoint. A check (✓) means the endpoint accepts the parameter.

| Parameter         | Type                       | Search | Extract | Crawl | Map | Default      | Notes |
|-------------------|----------------------------|:------:|:-------:|:-----:|:---:|--------------|-------|
| `search_depth`    | `"basic"`\|`"advanced"`    | ✓      |         |       |     | `"basic"`    | Search retrieval depth; `advanced` costs more. |
| `extract_depth`   | `"basic"`\|`"advanced"`    |        | ✓       | ✓     |     | `"basic"`    | Page-extraction depth; `advanced` costs more. |
| `format`          | `"markdown"`\|`"text"`     |        | ✓       | ✓     |     | `"markdown"` | Output format for `raw_content`. |
| `include_images`  | boolean                    | ✓      | ✓       |       |     | `false`      | Return images. |
| `include_domains` | string[]                   | ✓      |         |       |     | `[]`         | Search-only allow-list (exact domains). |
| `exclude_domains` | string[]                   | ✓      |         |       |     | `[]`         | Search-only block-list (exact domains). |
| `select_paths`    | regex[]                    |        |         | ✓     | ✓   | `[]`         | Crawl/Map path allow-list (regex). |
| `select_domains`  | regex[]                    |        |         | ✓     | ✓   | `[]`         | Crawl/Map domain allow-list (regex). |
| `exclude_paths`   | regex[]                    |        |         | ✓     | ✓   | `[]`         | Crawl/Map path block-list (regex). |
| `exclude_domains` (crawl/map) | regex[]        |        |         | ✓     |     | `[]`         | Crawl domain block-list (regex). On Map see endpoint page. |
| `allow_external`  | boolean                    |        |         | ✓     | ✓   | `false`      | Follow off-domain links. |
| `instructions`    | string                     |        |         | ✓     | ✓   | —            | Natural-language guidance. |
| `max_depth`       | integer                    |        |         | ✓     | ✓   | `1`          | Crawl/Map link depth. |
| `max_breadth`     | integer                    |        |         | ✓     | ✓   | `>VN`        | Links per page. `> Verification needed`. |
| `limit`           | integer                    |        |         | ✓     | ✓   | `>VN`        | Total pages/URLs. `> Verification needed`. |
| `categories`      | string[]                   |        |         | ✓     | ✓   | `[]`         | Content categories. `> Verification needed`. |

> **Domain filters differ by endpoint family.** On **Search**, `include_domains`/`exclude_domains` are exact domain matches. On **Crawl/Map**, `select_domains`/`exclude_domains` are **regex** patterns. Do not mix the two mental models.

## Choosing depth: `search_depth` and `extract_depth`

| Value      | Cost          | When to use |
|------------|---------------|-------------|
| `basic`    | Lower         | Default. Fast queries, simple pages, broad coverage, cost-sensitive workloads. |
| `advanced` | Higher        | High-precision retrieval, content-heavy or JS-rendered pages, when relevance/completeness matters more than cost. |

Guidance:

- Prototype with `basic`; promote individual calls to `advanced` only where quality demands it.
- `advanced` Search also enables `chunks_per_source` (1–3) on `/search`.

## Choosing `format`

| Value      | Output                         | When to use |
|------------|--------------------------------|-------------|
| `markdown` | Structured Markdown (default)  | Preserve headings, lists, links; display to users or LLMs that benefit from structure. |
| `text`     | Plain text                     | Embeddings or pipelines that want clean prose without Markdown syntax. |

Applies to `/extract` and `/crawl` (output `raw_content`). For `/search`, the analogous control is `include_raw_content` which accepts `"markdown"` or `"text"`.

## Domain filtering (Search)

```json
{
  "query": "open source vector databases",
  "include_domains": ["github.com", "arxiv.org"],
  "exclude_domains": ["pinterest.com"]
}
```

- Use `include_domains` to restrict results to trusted sources.
- Use `exclude_domains` to remove noisy or low-quality domains.
- Combining both narrows the result set further.

## Path/domain filtering (Crawl & Map)

```json
{
  "url": "https://docs.example.com",
  "select_paths": ["/api/.*", "/guides/.*"],
  "exclude_paths": ["/api/internal/.*"],
  "allow_external": false
}
```

- All patterns are **regex**, matched against the URL.
- `select_*` is an allow-list; `exclude_*` is a block-list (exclusions take precedence).
- Keep `allow_external=false` unless you intentionally want to leave the seed domain.

## Time controls (Search)

| Parameter    | Type                                       | Applies to        | Notes |
|--------------|--------------------------------------------|-------------------|-------|
| `topic`      | `"general"`\|`"news"`                       | Search            | `news` unlocks `days`. |
| `days`       | integer (default `7`)                       | Search, `topic=news` | How many days back. |
| `time_range` | `day`\|`week`\|`month`\|`year` (or `d/w/m/y`) | Search          | Recency window; works independent of `topic`. |

Guidance:

- For breaking news, use `topic="news"` with a small `days` value.
- For "recent but not necessarily news", use `time_range`.
- `days` is ignored when `topic="general"`.

## Minimal valid requests

| Endpoint   | Minimal body |
|------------|--------------|
| `/search`  | `{ "query": "..." }` |
| `/extract` | `{ "urls": "https://..." }` |
| `/crawl`   | `{ "url": "https://..." }` |
| `/map`     | `{ "url": "https://..." }` |

## Best practices

- Always send `Content-Type: application/json` on POST requests, or validation will fail.
- Set defaults at your client layer (depth, format) so calls are consistent and auditable.
- Constrain crawls/maps with `limit` + `max_depth` to control cost.
- Validate regex filters against sample URLs before large jobs.

## Security notes

- Keep `TAVILY_API_KEY` in environment variables / secrets managers, never in code or client bundles.
- Treat user-supplied `query`, `urls`, and `url` as untrusted: validate and, for crawl/map/extract, enforce domain allow-lists to prevent SSRF-style abuse.
