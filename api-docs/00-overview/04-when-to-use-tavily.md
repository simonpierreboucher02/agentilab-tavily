# When to Use Tavily

Tavily has four capabilities — search, extract, crawl, map — plus a usage endpoint. Picking the right one (and knowing when *not* to use Tavily at all) is the difference between a clean integration and wasted credits or wrong results. This page is a decision guide.

---

## Quick decision table

| Your situation | Use | Why |
|---|---|---|
| You have a **question**, not a URL | `POST /search` | Discovers + cleans + ranks sources, optional synthesized `answer` |
| You **already have the URL(s)** and want the text | `POST /extract` | Skips search, returns cleaned `raw_content` per URL |
| You need **many pages from one website** | `POST /crawl` *(beta)* | Follows links across a site, returns content per page |
| You need to know **what pages a site has** | `POST /map` *(beta)* | Returns the discovered URL structure (no full content) |
| You need to **track credit/quota usage** | `GET /usage` | Per-capability + account usage and limits |

---

## Search vs Extract vs Crawl vs Map

### Use `POST /search` when...
- You don't know which URL holds the answer.
- You want fresh, ranked, cleaned results across the open web.
- You want an optional one-shot synthesized `answer`.
- **Knob to tune:** `search_depth` (`basic` ≈ 1 credit, `advanced` ≈ 2 credits).

> Verification needed: exact credit costs and full parameter list — confirm with https://docs.tavily.com

### Use `POST /extract` when...
- You **already have specific URLs** (from a search, sitemap, RSS feed, user input).
- You want their clean main text without re-searching.
- You can batch multiple URLs in one call; check the `failed_results` array.

### Use `POST /crawl` *(beta)* when...
- You want content from **many pages of a single site** (e.g., a whole docs section).
- You don't have the full URL list up front and want Tavily to follow links.
- Returns `{base_url, results: [{url, raw_content}], ...}`.

### Use `POST /map` *(beta)* when...
- You want to **discover a site's URL structure** before deciding what to crawl/extract.
- You need URLs only, not page content. Returns `{base_url, results: [<url strings>], ...}`.

---

## Decision flowchart

```mermaid
flowchart TD
    Start([I need web data]) --> Q1{Do I already<br/>have the URL?}

    Q1 -->|No, I have a question| Search[/POST /search/]
    Q1 -->|Yes| Q2{One page<br/>or many?}

    Q2 -->|One / a few pages| Extract[/POST /extract/]
    Q2 -->|Many pages of one site| Q3{Do I know the<br/>page URLs?}

    Q3 -->|No, just the root| Q4{Need content<br/>or just URLs?}
    Q3 -->|Yes, I have the list| Extract

    Q4 -->|Content of pages| Crawl[/POST /crawl beta/]
    Q4 -->|Just URL structure| Map[/POST /map beta/]

    Search --> Done([Cleaned, LLM-ready data])
    Extract --> Done
    Crawl --> Done
    Map --> Done
```

---

## When NOT to use Tavily

Tavily is the right tool for *fetching and cleaning web content for LLMs*. It is **not** the right tool for everything web-related.

| Don't use Tavily when... | Use instead |
|---|---|
| **You already have the page content in hand** (you fetched it, or it's in your DB) | Just use it directly — no API call needed |
| **You need a full SERP scrape** (every ranking, ad, related search, position N) | A dedicated SERP API (e.g., SerpAPI) |
| **You need real-time streaming** (live feeds, websockets, sub-second updates) | A streaming/realtime data provider |
| **You need to interact with a page** (login, click, fill forms, JS app state) | A browser-automation tool (Playwright, Puppeteer, an automation Actor) |
| **You only need structured data from one known site repeatedly** (e.g., a specific e-commerce schema) | A purpose-built scraper for that site |
| **The data is private/behind auth you control** | Query your own systems directly |

> Verification needed: whether crawl/extract can handle JavaScript-rendered pages — confirm with https://docs.tavily.com

---

## Cost-aware selection

Because pricing is credit-based, endpoint choice has a direct cost impact:

- **Cheapest:** `basic` search, single-URL extract, `map` (URLs only, no content fetch).
- **More expensive:** `advanced` search (~2x), multi-URL extract, deep crawls (cost scales with pages).
- **Pattern:** `map` first to scope, then `crawl`/`extract` only the pages you actually need — instead of crawling blindly.

> Verification needed: exact credit cost per operation and per page — confirm with https://docs.tavily.com

---

## Worked examples

**"What changed in the latest React release?"** -> `/search` (you don't have the URL).

**"Give me the clean text of these 12 blog URLs."** -> `/extract` (you have the URLs).

**"Ingest the entire docs.example.com into my vector store."** -> `/map` to scope, then `/crawl` (or batched `/extract`) for content.

**"Has my competitor's pricing page changed?"** -> `/extract` on the known pricing URL, then diff.

**"Am I about to blow my plan limit?"** -> `GET /usage`.

---

## Common mistakes

- Calling `/search` when you already hold the URL (wastes a search; use `/extract`).
- Crawling an entire site when `/map` + targeted `/extract` would be cheaper.
- Expecting `/map` to return page content (it returns URLs only).
- Reaching for Tavily for interactive/authenticated pages it can't drive.

## Best practices

- Default to the cheapest endpoint that answers your need.
- Scope before you crawl (`/map` -> targeted fetch).
- Cache results when freshness allows.
- Always check `failed_results` (extract) and partial results (crawl).

## AI-agent notes

- Encode the decision table above as the tool-selection policy in your agent's system prompt.
- The single most common agent error is using `search` with a URL already in hand — add an explicit rule: "If you have a URL, use extract, not search."

---

*Next: [Comparison with other web search APIs](./05-comparison-with-other-web-search-apis.md) · Official docs: https://docs.tavily.com*
