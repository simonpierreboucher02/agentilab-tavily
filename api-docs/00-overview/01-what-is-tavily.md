# What Is Tavily?

Tavily is a **web search and content-retrieval API built specifically for AI applications and LLMs**. Instead of returning a raw page of blue links (like a traditional search engine) or a wall of unstructured HTML (like a generic scraper), Tavily returns **clean, scored, LLM-ready content** in a single JSON response — and can even synthesize a direct answer to your query.

If you are building a Retrieval-Augmented Generation (RAG) pipeline, a research agent, or a chatbot that needs fresh facts and citations, Tavily is the layer that connects your model to the live web.

---

## The problem Tavily solves

Large Language Models have two well-known limitations when it comes to the open web:

1. **They cannot reliably search the live web on their own.** An LLM's knowledge is frozen at its training cutoff. Anything that happened after that — today's news, a price that changed this morning, a doc page updated last week — is invisible to the model unless you feed it in.
2. **Raw web data is noisy.** If you naively scrape a webpage, you get navigation bars, cookie banners, ads, footers, JavaScript, and boilerplate. Feeding that into an LLM wastes tokens, pollutes context, and degrades answer quality.

A typical "do it yourself" pipeline looks like this:

```
query -> call a SERP API -> parse results -> fetch each URL -> strip HTML
       -> de-boilerplate -> de-duplicate -> rank -> truncate to fit context
```

Every one of those steps is a place to introduce bugs, latency, and cost. Tavily collapses that entire pipeline into **one API call** that returns content already cleaned, ranked, and trimmed for LLM consumption.

---

## How Tavily differs from Google / Bing search APIs

| Aspect | Traditional Search API (Google CSE, Bing) | Tavily |
|---|---|---|
| Primary output | List of links + short snippets | Cleaned, full-text page **content** per result |
| Built for | Humans clicking links | LLMs reading context |
| Relevance signal | Rank position | Numeric `score` per result (0–1) |
| Direct answer | No (just links) | Optional synthesized `answer` string |
| Content cleaning | None — you scrape yourself | Boilerplate removed, main content extracted |
| Integration effort | High (SERP + scrape + clean) | Low (one call) |

The key idea: a traditional search API answers *"where might the answer be?"* Tavily answers *"here is the answer and the cleaned source text behind it."*

> Verification needed: exact scoring methodology and ranking model — confirm with https://docs.tavily.com

---

## The four core capabilities

Tavily exposes four content operations, all over a simple JSON HTTP API.

| Capability | Endpoint | What it does | Typical use |
|---|---|---|---|
| **Search** | `POST /search` | Query the web, get ranked + cleaned results, optionally a synthesized answer | RAG, agents, Q&A |
| **Extract** | `POST /extract` | Given one or more URLs, return their cleaned main content | "I already know the URL, give me the text" |
| **Crawl** *(beta)* | `POST /crawl` | Start from a URL and follow links to gather content across a site | Ingesting docs sites, knowledge bases |
| **Map** *(beta)* | `POST /map` | Start from a URL and return the discovered URL structure of a site | Site discovery, planning a crawl |

There is also an internal `research_usage` counter in the usage endpoint, which implies a beta agentic **Research** capability.

> Verification needed: existence, endpoint path, and behavior of a Research/agentic endpoint — confirm with https://docs.tavily.com

---

## Where Tavily sits in an AI application

Tavily is the **retrieval layer** between your LLM/agent and the live internet.

```mermaid
flowchart LR
    U[User / Agent task] --> A[Your AI App / LLM]
    A -->|needs fresh facts| T[Tavily API]
    subgraph Web
      W1[News sites]
      W2[Docs sites]
      W3[Blogs / forums]
      W4[Any public URL]
    end
    T -->|search / extract / crawl / map| Web
    Web -->|raw pages| T
    T -->|clean, scored, LLM-ready content + optional answer| A
    A -->|grounded answer + citations| U
```

In a RAG architecture, Tavily typically replaces or augments your vector store for *fresh* or *open-web* knowledge: the vector DB holds your private/static documents, while Tavily fetches anything live and public on demand.

---

## A minimal example

**HTTP (cURL):**

```bash
curl -s https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What is the latest stable Node.js LTS version?",
    "include_answer": true
  }'
```

**Python:**

```python
import os
from tavily import TavilyClient

client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])
resp = client.search(
    "What is the latest stable Node.js LTS version?",
    include_answer=True,
)
print(resp["answer"])
for r in resp["results"]:
    print(r["score"], r["title"], r["url"])
```

The response includes a synthesized `answer`, plus a list of `results` — each with `title`, `url`, cleaned `content`, and a relevance `score` — ready to drop straight into an LLM prompt.

---

## When it matters

- Your model needs **information newer than its training cutoff**.
- You need **citations** (real source URLs) for trust and verification.
- You want to **avoid building and maintaining** a scrape-and-clean pipeline.
- You are token-budget sensitive and want **pre-cleaned** context.

## Common misconceptions

- **"Tavily is just a Google wrapper."** No — it cleans and ranks full page content and can synthesize answers; a plain SERP API does not.
- **"Search returns full HTML."** No — it returns extracted main `content` (and optionally `raw_content`), not raw markup.
- **"It remembers my previous calls."** No — the API is stateless; each request is independent.

## AI-agent notes

- Treat `score` as a confidence/relevance hint for choosing which `content` to feed into context, and always cite `url`.
- Prefer `include_answer: true` only when you want a quick synthesized answer; for grounded generation you usually want the `results[].content` and let your own model synthesize.
- Every result carries a real `url` — surface it as a citation rather than asserting facts without a source.

---

*Next: [Core use cases](./02-core-use-cases.md) · Official docs: https://docs.tavily.com*
