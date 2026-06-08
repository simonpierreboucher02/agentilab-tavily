# End-to-End Research Agent Flow

This example shows how an agent chains the Tavily MCP tools to answer a research question
with citations: **search → rank by score → extract top sources → synthesize a cited answer.**

## Flow diagram

```mermaid
flowchart TD
    A[User question] --> B[tavily_search]
    B --> C{Pick top results\nby results[].score}
    C --> D[tavily_extract on top URLs]
    D --> E{Any failed_results?}
    E -- yes --> F[Drop / retry failed URLs]
    E -- no --> G[Synthesize answer]
    F --> G[Synthesize answer]
    G --> H[Reply with citations\nresults[].url]
```

## Step 1 — Search

Call `tavily_search` to find candidate sources and an initial `answer`.

```json
{
  "query": "How does HTTP/3 differ from HTTP/2?",
  "search_depth": "advanced",
  "max_results": 5,
  "include_answer": true
}
```

Sample response (truncated):

```json
{
  "answer": "HTTP/3 runs over QUIC (UDP) instead of TCP, eliminating head-of-line blocking at the transport layer...",
  "results": [
    { "title": "HTTP/3 explained", "url": "https://http3-explained.haxx.se/", "content": "...", "score": 0.95, "raw_content": null },
    { "title": "QUIC and HTTP/3", "url": "https://blog.cloudflare.com/http3-the-past-present-and-future/", "content": "...", "score": 0.92, "raw_content": null },
    { "title": "HTTP/2 vs HTTP/3", "url": "https://example.org/h2-vs-h3", "content": "...", "score": 0.61, "raw_content": null }
  ],
  "response_time": 1.7,
  "request_id": "req_001"
}
```

## Step 2 — Pick top sources by score

Sort `results` by `score` descending and keep the top 2-3. Here we keep the two URLs with
`score >= 0.9`:

- `https://http3-explained.haxx.se/` (0.95)
- `https://blog.cloudflare.com/http3-the-past-present-and-future/` (0.92)

## Step 3 — Extract full content

Call `tavily_extract` with the selected URLs to obtain authoritative full text.

```json
{
  "urls": [
    "https://http3-explained.haxx.se/",
    "https://blog.cloudflare.com/http3-the-past-present-and-future/"
  ],
  "extract_depth": "advanced"
}
```

Sample response (truncated):

```json
{
  "results": [
    { "url": "https://http3-explained.haxx.se/", "title": "HTTP/3 explained", "raw_content": "HTTP/3 is the third major version... QUIC... 0-RTT..." },
    { "url": "https://blog.cloudflare.com/http3-the-past-present-and-future/", "title": "HTTP/3: From root to tip", "raw_content": "QUIC replaces TCP+TLS... connection migration..." }
  ],
  "failed_results": [],
  "response_time": 2.4,
  "request_id": "req_002"
}
```

If `failed_results` is non-empty, drop or retry those URLs before synthesizing.

## Step 4 — Synthesize a cited answer

Combine the search `answer` with the extracted `raw_content`, and cite each claim by URL:

> HTTP/3 replaces TCP+TLS with **QUIC** over UDP, removing transport-level head-of-line
> blocking that affected HTTP/2 [1]. QUIC also supports **connection migration** and
> faster (0-RTT) handshakes [2].
>
> Sources:
> 1. https://http3-explained.haxx.se/
> 2. https://blog.cloudflare.com/http3-the-past-present-and-future/

## Tool-call sequence summary

1. `tavily_search` → get `answer` + ranked `results`.
2. Rank `results` by `score`, select top N URLs.
3. `tavily_extract` → get `raw_content` for selected URLs; check `failed_results`.
4. Synthesize and reply, citing `results[].url`.
