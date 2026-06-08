# `tavily_crawl` Example (beta)

> Verification needed: `tavily_crawl` is a beta endpoint. The exact argument names and
> response shape may change. Confirm against the current Tavily API before relying on it.

The `tavily_crawl` tool starts at a base URL and follows links to gather content from
multiple pages of a site, optionally guided by natural-language `instructions`.

## Tool-call arguments

```json
{
  "url": "https://docs.tavily.com",
  "instructions": "Find all pages describing API endpoints and their parameters.",
  "max_depth": 2,
  "max_breadth": 20,
  "limit": 50,
  "select_paths": ["/documentation/.*", "/api-reference/.*"],
  "extract_depth": "basic"
}
```

- `url` (required): the starting/base URL to crawl.
- `instructions`: natural-language guidance used to prioritize which links to follow.
- `max_depth`: how many link-hops away from the base URL to traverse.
- `select_paths`: regex path filters; only matching paths are crawled.

> Verification needed: defaults for `max_depth`, `max_breadth`, and `limit` are
> implementation-specific; the values above are illustrative.

## Example returned content

```json
{
  "base_url": "https://docs.tavily.com",
  "results": [
    {
      "url": "https://docs.tavily.com/documentation/api-reference/endpoint/search",
      "raw_content": "# Search\n\nThe search endpoint accepts a `query` parameter..."
    },
    {
      "url": "https://docs.tavily.com/documentation/api-reference/endpoint/extract",
      "raw_content": "# Extract\n\nThe extract endpoint accepts a `urls` parameter..."
    }
  ],
  "response_time": 6.31,
  "request_id": "req_ghi789"
}
```

## Notes for the agent

- Crawls can return many pages; iterate over `results` and summarize, rather than echoing
  each `raw_content`.
- Combine with `select_paths` and `instructions` to keep the crawl focused and cheap.
- Cite individual `results[].url` values when using crawled content.
