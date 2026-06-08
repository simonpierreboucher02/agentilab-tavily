# Core Use Cases

Tavily is a general-purpose web-retrieval layer for AI apps, but a handful of patterns cover the vast majority of real deployments. For each use case below you'll find the **problem**, **how Tavily helps**, and **which endpoint(s)** to reach for.

| Use case | Primary endpoint(s) | One-liner |
|---|---|---|
| RAG augmentation | `/search` | Ground answers in fresh web facts |
| AI research agents | `/search`, `/extract`, `/crawl` | Multi-step web research with tools |
| Chatbots with citations | `/search` | Cited, trustworthy answers |
| News / competitive monitoring | `/search` | Track topics, brands, competitors |
| Content extraction pipelines | `/extract` | Turn known URLs into clean text |
| Knowledge-base freshness | `/crawl`, `/map`, `/extract` | Keep ingested docs up to date |

---

## 1. RAG augmentation

**Problem.** Your retrieval-augmented generation app answers from a vector store of private/static documents, but users also ask about things that aren't in your corpus — current events, latest releases, prices, anything newer than your last ingest.

**How Tavily helps.** Call `/search` at query time to pull cleaned, ranked web `results`. Concatenate the top results' `content` into your prompt context alongside (or instead of) your vector-store hits. Because the content is pre-cleaned, you spend fewer tokens and get less noise.

**Endpoint(s):** `POST /search` (use `search_depth: "advanced"` for harder questions).

```python
import os
from tavily import TavilyClient

client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])

def web_context(question: str, k: int = 5) -> str:
    resp = client.search(question, search_depth="advanced", max_results=k)
    blocks = []
    for r in resp["results"]:
        blocks.append(f"Source: {r['url']}\n{r['content']}")
    return "\n\n---\n\n".join(blocks)

context = web_context("latest changes in the EU AI Act enforcement timeline")
# feed `context` into your LLM prompt, then ask the model to answer with citations
```

> Verification needed: confirm `max_results` bounds and default with https://docs.tavily.com

---

## 2. AI research agents

**Problem.** An autonomous agent needs to perform multi-step web research: search, decide which sources matter, read them in depth, follow links, and synthesize.

**How Tavily helps.** Expose Tavily as a set of **tools** to your agent:
- `/search` to discover sources and get an initial answer,
- `/extract` to read specific promising URLs in full,
- `/crawl` (beta) to go deep on a single authoritative site,
- `/map` (beta) to understand a site's structure before crawling.

The agent loops: search -> pick URLs -> extract -> reason -> search again, until it has enough grounded evidence.

**Endpoint(s):** `POST /search`, `POST /extract`, `POST /crawl`, `POST /map`.

```mermaid
flowchart TD
    Q[Research question] --> S[/search/]
    S --> P{Promising URLs?}
    P -->|yes, read fully| E[/extract/]
    P -->|whole site relevant| C[/crawl beta/]
    E --> R[Reason over evidence]
    C --> R
    R --> D{Enough evidence?}
    D -->|no| S
    D -->|yes| O[Synthesize cited report]
```

> Verification needed: existence/path of a dedicated agentic Research endpoint (implied by `research_usage`) — confirm with https://docs.tavily.com

---

## 3. Chatbots with citations

**Problem.** A support or assistant chatbot must give answers users can trust — which means showing *where* each fact came from.

**How Tavily helps.** Each `/search` result includes a real `url`, a relevance `score`, and cleaned `content`. Pass the content to your model, instruct it to answer only from provided sources, and render the `url`s as inline citations. Optionally set `include_answer: true` for a fast first-draft answer.

**Endpoint(s):** `POST /search`.

```python
resp = client.search("How do I rotate an API key in service X?", include_answer=True)
answer = resp["answer"]
citations = [{"title": r["title"], "url": r["url"]} for r in resp["results"][:3]]
# render: answer + "Sources:" + citations
```

---

## 4. News / competitive monitoring

**Problem.** You want to track a topic, brand, product, or competitor over time and surface what's new.

**How Tavily helps.** Run scheduled `/search` queries (e.g., hourly/daily) scoped with topic and recency controls, then diff against what you've already seen. Store result `url`s as keys to detect new items.

**Endpoint(s):** `POST /search`.

```python
resp = client.search(
    "Acme Corp product launch OR pricing change",
    topic="news",
    # time/recency filters help surface only fresh items
)
for r in resp["results"]:
    print(r["score"], r["title"], r["url"])
```

> Verification needed: exact names/values of news/recency parameters (e.g. `topic`, `days`, `time_range`) — confirm with https://docs.tavily.com

---

## 5. Content extraction pipelines

**Problem.** You already have a list of URLs (from a sitemap, a CRM, user submissions, an RSS feed) and you need their **clean main text** — not the HTML, ads, or nav.

**How Tavily helps.** Send the URLs to `/extract`. You get back `results` with `raw_content` (cleaned text) per URL, plus a `failed_results` array for anything that couldn't be fetched. Batch many URLs in one call.

**Endpoint(s):** `POST /extract`.

```python
resp = client.extract([
    "https://example.com/article-1",
    "https://example.com/article-2",
])
for r in resp["results"]:
    print(r["url"], "->", len(r["raw_content"]), "chars")
for f in resp["failed_results"]:
    print("FAILED:", f)
```

---

## 6. Knowledge-base freshness

**Problem.** You ingested a docs site or knowledge base into a vector store, but the source keeps changing and your index goes stale.

**How Tavily helps.** Periodically `/map` the site to discover its current URL set, `/crawl` to pull updated content across the site, or `/extract` the specific pages you know changed. Re-embed and upsert into your vector store.

**Endpoint(s):** `POST /map`, `POST /crawl`, `POST /extract`.

```python
# Discover structure, then pull content
site = client.map("https://docs.example.com")
urls = site["results"]  # list of URL strings

crawled = client.crawl("https://docs.example.com")
for page in crawled["results"]:
    # page = {"url": ..., "raw_content": ...} -> chunk, embed, upsert
    ...
```

> Verification needed: crawl/map depth, breadth, and limit parameters (beta) — confirm with https://docs.tavily.com

---

## Choosing the right endpoint at a glance

- **Don't have a URL, need info?** -> `/search`
- **Have the URL(s), need the text?** -> `/extract`
- **Need many pages from one site?** -> `/crawl`
- **Need to know what pages a site has?** -> `/map`

## Best practices across use cases

- Cache results where freshness allows — you pay credits per call.
- Always store and surface the source `url` for traceability.
- Use `basic` depth for cheap/fast lookups, `advanced` for hard questions.
- Handle `failed_results` (extract) and partial crawl results gracefully.

## AI-agent notes

- Give the agent *all four* tools but teach it the selection rule above; agents frequently misuse `/search` when they already hold a URL (should use `/extract`).
- Rank candidate sources by `score` before spending an `/extract` call on them.

---

*Next: [API design philosophy](./03-api-design-philosophy.md) · Official docs: https://docs.tavily.com*
