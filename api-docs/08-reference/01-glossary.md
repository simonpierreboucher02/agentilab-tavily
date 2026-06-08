# Glossary

Definitions of terms used throughout this Tavily documentation and in the broader search/RAG ecosystem. Terms are listed alphabetically.

| Term | Definition |
|------|------------|
| **Citation** | A reference linking a generated claim (e.g., a sentence in an `answer`) back to the source result it came from. Tavily returns source `results` so your application can attribute and display citations. |
| **Content** (`content`) | The short, relevance-ranked snippet Tavily returns for each result in `results[].content`. It is an excerpt optimized for LLM context, **not** the full page. Contrast with `raw_content`. |
| **Crawl** (`POST /crawl`, beta) | Recursively follows links starting from a base URL and extracts content from each visited page. Returns `{base_url, results:[{url, raw_content}], ...}`. Heavier and more credit-intensive than a single search or extract. Contrast with **Map**. |
| **Credit** | The billing unit consumed by API calls. Different operations (basic vs advanced search, extract, crawl, map) cost different numbers of credits. Track consumption via `GET /usage` (`key.usage` vs `key.limit`). |
| **Embeddings** | Numeric vector representations of text that place semantically similar text close together in vector space. Used by RAG systems to index and retrieve documents by meaning. Tavily handles retrieval for you, so you typically don't manage embeddings to use the Search API. |
| **Extract depth** (`extract_depth`) | A parameter of `POST /extract` controlling extraction thoroughness, typically `basic` or `advanced`. `advanced` does more work (e.g., handling complex/JS-heavy pages) at higher credit cost. |
| **Freshness** | How recent the returned results are. Especially relevant with `topic="news"` and time-sensitive queries. Higher freshness means results reflect recent web content. |
| **MCP** (Model Context Protocol) | An open protocol that lets LLM applications connect to external tools and data sources through a standard interface. Tavily publishes an official MCP server (`tavily-mcp`) so agents/assistants can call Tavily search, extract, etc. as tools. |
| **Map** (`POST /map`, beta) | Discovers the structure/URLs of a site starting from a base URL without extracting full page content. Returns `{base_url, results:[urls], ...}`. Cheaper than **Crawl**; use Map to find pages, then Extract/Crawl the ones you want. |
| **RAG** (Retrieval-Augmented Generation) | A pattern where relevant documents are retrieved from an external source and supplied to an LLM as context so its output is grounded in current, verifiable information. Tavily is commonly used as the retrieval layer in a RAG pipeline. |
| **Raw content** (`raw_content`) | The full extracted body text of a page (vs. the short `content` snippet). In `/search` it is `null` unless you request it (e.g., `include_raw_content=true`); in `/extract` and `/crawl` it is the primary payload. > Verification needed: confirm the exact flag name for including raw content in search with https://docs.tavily.com. |
| **request_id** | A unique identifier returned with every response (`request_id`). Include it when reporting an issue to Tavily support so they can trace the specific call. |
| **Reranking** | Reordering an initial set of retrieved results by relevance, often with a dedicated model, to push the best matches to the top. Tavily ranks results internally and exposes a `score` per result. |
| **Score** (`score`) | A relevance score (roughly 0.0–1.0) assigned to each search result, higher meaning more relevant to the query. Use it to filter or threshold results. |
| **Search depth** (`search_depth`) | A `POST /search` parameter: **`basic`** is faster and cheaper with good results for most queries; **`advanced`** does deeper retrieval/processing for higher relevance at greater credit cost and latency. |
| **SERP** (Search Engine Results Page) | The list of results a search engine returns for a query. Tavily's `results` array is the API-native, LLM-optimized equivalent of a SERP, returned as structured JSON rather than HTML. |
| **Tool calling** (function calling) | An LLM capability to invoke external functions/tools (such as a Tavily search) during generation, then use the returned data in its response. Tavily is frequently wired in as a tool, often via **MCP**. |
| **Topic** (`topic`) | A `POST /search` parameter selecting the search domain, e.g., `general` (default) or `news`. `news` biases toward recent, news-oriented sources. |
