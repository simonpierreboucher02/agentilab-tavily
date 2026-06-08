# Recipe 01 — Search the Web

**Goal:** Run a single high-quality web search with Tavily, get an LLM-style `answer` plus ranked source results, then filter weak results, restrict to trusted domains, and pretty-print clean numbered citations.

This is the foundational recipe — every other recipe in this section builds on the patterns here (env-var keys, error handling, score filtering, citation formatting).

---

## Architecture

```mermaid
flowchart LR
    A[User query] --> B[POST /search]
    B --> C{Tavily}
    C --> D[answer]
    C --> E[results sorted by score]
    E --> F[Filter score >= threshold]
    F --> G[Apply domain filters]
    D --> H[Pretty-print answer + numbered citations]
    G --> H
```

A single call returns both a synthesized `answer` and the underlying `results`. The work on our side is **quality control**: dropping low-confidence results, optionally constraining domains, and rendering citations a human (or an LLM) can trust.

---

## Prerequisites

- Python 3.9+ (or Node 18+ for the JS variant).
- A Tavily API key from <https://app.tavily.com>.
- Export the key as an environment variable — **never hardcode it**:

```bash
export TAVILY_API_KEY="tvly-xxxxxxxxxxxxxxxxxxxxxxxx"
```

Install the SDK:

```bash
pip install tavily-python      # Python
# or
npm i @tavily/core             # JavaScript / TypeScript
```

---

## Step 1 — Minimal search

The SDK reads the key from the constructor or from `TAVILY_API_KEY` automatically. We pass it explicitly from the environment to make failures loud.

```python
# search_min.py
import os
from tavily import TavilyClient

def get_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set. Run: export TAVILY_API_KEY=...")
    return TavilyClient(api_key=key)

client = get_client()
resp = client.search(query="What is retrieval-augmented generation?", include_answer=True)
print(resp["answer"])
for r in resp["results"]:
    print(f"- {r['title']} ({r['score']:.2f}) {r['url']}")
```

The response shape (verified):

```json
{
  "query": "...",
  "answer": "...",
  "images": [],
  "results": [
    {"title": "...", "url": "...", "content": "...", "score": 0.91, "raw_content": null}
  ],
  "response_time": 1.34,
  "request_id": "..."
}
```

---

## Step 2 — A robust search function

This wraps the call with: argument controls, error handling, score filtering, and domain filtering.

```python
# web_search.py
import os
import sys
from typing import Optional

from tavily import TavilyClient


def get_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError(
            "TAVILY_API_KEY is not set. Run: export TAVILY_API_KEY=tvly-..."
        )
    return TavilyClient(api_key=key)


def web_search(
    query: str,
    *,
    max_results: int = 8,
    search_depth: str = "advanced",      # "basic" (1 credit) or "advanced" (2 credits)
    min_score: float = 0.5,              # drop weak results
    include_domains: Optional[list[str]] = None,
    exclude_domains: Optional[list[str]] = None,
    include_answer: bool = True,
) -> dict:
    """Run a Tavily search and return a cleaned, score-filtered result set."""
    client = get_client()

    try:
        resp = client.search(
            query=query,
            search_depth=search_depth,
            max_results=max_results,
            include_answer=include_answer,
            include_domains=include_domains or [],
            exclude_domains=exclude_domains or [],
        )
    except Exception as exc:  # network, auth, rate-limit, etc.
        raise RuntimeError(f"Tavily search failed: {exc}") from exc

    results = resp.get("results", [])

    # Tavily returns results sorted by score (desc), but we re-sort defensively.
    results.sort(key=lambda r: r.get("score", 0.0), reverse=True)

    # Filter out low-confidence hits.
    kept = [r for r in results if r.get("score", 0.0) >= min_score]

    return {
        "query": resp.get("query", query),
        "answer": resp.get("answer"),
        "results": kept,
        "dropped": len(results) - len(kept),
        "request_id": resp.get("request_id"),
        "response_time": resp.get("response_time"),
    }
```

---

## Step 3 — Pretty-print citations

Render the answer with a numbered sources list, the way you'd cite in a report or feed to an LLM.

```python
# render.py
def render_with_citations(result: dict) -> str:
    lines: list[str] = []

    if result.get("answer"):
        lines.append("## Answer\n")
        lines.append(result["answer"].strip())
        lines.append("")

    lines.append("## Sources\n")
    for i, r in enumerate(result["results"], start=1):
        title = r.get("title") or "(untitled)"
        url = r.get("url", "")
        score = r.get("score", 0.0)
        lines.append(f"[{i}] {title} — score {score:.2f}\n    {url}")

    if result.get("dropped"):
        lines.append(f"\n_(Dropped {result['dropped']} low-score result(s).)_")

    meta = []
    if result.get("response_time") is not None:
        meta.append(f"{result['response_time']:.2f}s")
    if result.get("request_id"):
        meta.append(f"request_id={result['request_id']}")
    if meta:
        lines.append("\n_" + " · ".join(meta) + "_")

    return "\n".join(lines)
```

---

## Step 4 — Tie it together (CLI)

```python
# main.py
import sys
from web_search import web_search
from render import render_with_citations


def main() -> None:
    if len(sys.argv) < 2:
        print('Usage: python main.py "your question here"')
        sys.exit(1)

    query = " ".join(sys.argv[1:])

    result = web_search(
        query,
        max_results=8,
        min_score=0.5,
        # Restrict to trusted, high-signal domains (optional):
        include_domains=["arxiv.org", "wikipedia.org", "nature.com"],
        # Or exclude noise:
        # exclude_domains=["pinterest.com", "quora.com"],
    )

    print(render_with_citations(result))


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
python main.py "What is retrieval-augmented generation?"
```

To search the open web (no domain restriction), remove the `include_domains` argument in `main.py`.

---

## Sample output

```
## Answer

Retrieval-augmented generation (RAG) is a technique that combines a
retrieval system with a generative language model. Instead of relying
solely on parameters learned during training, the model retrieves
relevant documents at inference time and conditions its output on them...

## Sources

[1] Retrieval-Augmented Generation for Knowledge-Intensive NLP — score 0.94
    https://arxiv.org/abs/2005.11401
[2] Retrieval-augmented generation - Wikipedia — score 0.88
    https://en.wikipedia.org/wiki/Retrieval-augmented_generation

_(Dropped 2 low-score result(s).)_

_1.31s · request_id=ab12cd34-..._
```

---

## JavaScript variant

```javascript
// search.mjs
import { tavily } from "@tavily/core";

if (!process.env.TAVILY_API_KEY) {
  throw new Error("TAVILY_API_KEY is not set");
}
const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

async function webSearch(query, { minScore = 0.5, maxResults = 8 } = {}) {
  const resp = await client.search(query, {
    searchDepth: "advanced",
    maxResults,
    includeAnswer: true,
  });
  const kept = (resp.results ?? [])
    .sort((a, b) => b.score - a.score)
    .filter((r) => r.score >= minScore);
  return { answer: resp.answer, results: kept };
}

const out = await webSearch("What is retrieval-augmented generation?");
console.log(out.answer);
out.results.forEach((r, i) =>
  console.log(`[${i + 1}] ${r.title} (${r.score.toFixed(2)}) ${r.url}`),
);
```

```bash
node search.mjs
```

> Verification needed: exact camelCase option names for `@tavily/core` (e.g. `searchDepth`, `maxResults`, `includeAnswer`) — confirm with <https://docs.tavily.com>.

---

## Filtering deep-dive

| Lever | Field | Effect |
|-------|-------|--------|
| Confidence cut | `min_score` (client-side) | Removes weak/loosely-related results. Start at `0.5`; raise to `0.7` for precision. |
| Trusted sources | `include_domains` | Only return results from these domains. Great for compliance / authority. |
| Noise removal | `exclude_domains` | Drop low-quality aggregators. |
| Volume | `max_results` | Fewer results = lower cost and tighter context for an LLM. |
| Depth | `search_depth` | `basic` is faster/cheaper; `advanced` digs deeper per source. |

**On scores:** `score` is a relevance score in `[0, 1]`. It is *relative* to the query, not an absolute quality measure — a niche query may top out around `0.6`. Tune `min_score` per use case rather than assuming a universal threshold.

---

## Extension ideas

- **Recency:** add `topic="news"` with `days=7` for fresh results (see Recipe 05).
- **Raw content:** set `include_raw_content=True` to get full page text inline instead of a separate `/extract` call (Recipe 02).
- **Multi-query fan-out:** run several queries concurrently and merge/dedup by URL (Recipe 03).
- **Self-citing LLM:** feed the numbered sources to an LLM and require it to cite `[n]` (Recipe 04).

---

## Cost notes

- A `search` call costs API credits: `search_depth="basic"` is cheaper than `"advanced"`. Client-side `min_score` filtering does **not** save credits (the search already ran) — it only improves downstream quality.
- Lower `max_results` to reduce token cost in any LLM that consumes the results.
- Check remaining quota with `GET /usage`.

> Verification needed: exact credit cost per `basic` vs `advanced` search — confirm with <https://docs.tavily.com>.

---

## Pitfalls

- **Hardcoded keys.** Always read `TAVILY_API_KEY` from the environment. Never commit keys.
- **Empty results.** A valid call can return `results: []` (too-narrow query or aggressive domain filter). Always guard for the empty case before indexing.
- **Over-filtering.** Combining a high `min_score` with `include_domains` can silently return nothing. Log `dropped` and the raw count while tuning.
- **Assuming sort order.** Results *are* score-sorted, but we re-sort defensively so downstream code never depends on the server's ordering.
- **Treating `answer` as ground truth.** The `answer` is model-generated from the sources. For anything important, verify against the cited `results`.
