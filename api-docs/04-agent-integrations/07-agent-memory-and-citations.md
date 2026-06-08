# Agent Memory and Citations with Tavily

This document describes how to turn Tavily search/extract results into durable **agent memory** and a reliable **citation system**. It covers storing results as memory, deduplicating sources, building a claim→source citation map, rendering inline citations `[1][2]`, persisting Tavily `request_id` for traceability, and refreshing stale memory.

It ties together the patterns in `01-llm-agent-search-tool.md`, `05-ai-research-agent.md`, and `06-rag-pipeline.md`. Endpoints: `POST /search`, `POST /extract` at `https://api.tavily.com`, `Authorization: Bearer <TAVILY_API_KEY>`.

---

## 1. Architecture

```mermaid
flowchart TD
    SR["Tavily results<br/>(url, title, content, score, request_id)"] --> NORM[Normalize + dedupe by URL]
    NORM --> MEM[(Source memory store)]
    MEM --> CITE[Citation map: claim -> source]
    CITE --> RENDER["Render inline [1][2] + Sources list"]
    MEM --> FRESH{Stale?}
    FRESH -->|yes| REFRESH["Re-search / re-extract"]
    REFRESH --> MEM
    RENDER --> ANS[Answer with verifiable citations]
```

Memory has two jobs: **persistence** (so the agent can reuse sources across turns and sessions) and **provenance** (so every claim can be traced to a source and a specific Tavily call).

---

## 2. The Source Memory Record

Every retained source is one record keyed by a normalized URL:

```json
{
  "url": "https://example.com/article",
  "normalized_url": "https://example.com/article",
  "title": "Article Title",
  "content": "extracted or snippet text...",
  "score": 0.83,
  "request_id": "req_abc123",
  "fetched_at": 1717200000,
  "first_seen_query": "battery storage costs 2025",
  "citation_id": 1
}
```

- `normalized_url` is the dedupe key (lowercased host, trailing slash and query/fragment stripped).
- `request_id` is the Tavily call that produced the record — the traceability anchor.
- `fetched_at` drives freshness.
- `citation_id` is the stable bracket number used in answers.

---

## 3. Storing Results & Deduplicating Sources (Python)

```python
import time
import json
from urllib.parse import urlparse, urlunparse


def normalize_url(url: str) -> str:
    p = urlparse(url)
    return urlunparse((p.scheme, p.netloc.lower(), p.path.rstrip("/"), "", "", ""))


class SourceMemory:
    """Deduplicated, persistable store of sources gathered from Tavily."""

    def __init__(self):
        self._by_url: dict[str, dict] = {}     # normalized_url -> record
        self._next_citation_id = 1

    def add_search_results(self, tavily_response: dict, query: str) -> list[dict]:
        request_id = tavily_response.get("request_id")
        added = []
        for r in tavily_response.get("results", []):
            rec = self._upsert(
                url=r.get("url", ""),
                title=r.get("title", ""),
                content=r.get("content", ""),
                score=r.get("score", 0.0),
                request_id=request_id,
                query=query,
            )
            if rec:
                added.append(rec)
        return added

    def add_extracted(self, tavily_extract_response: dict) -> None:
        request_id = tavily_extract_response.get("request_id")
        for r in tavily_extract_response.get("results", []):
            nu = normalize_url(r.get("url", ""))
            if nu in self._by_url:
                # Enrich existing record with full content + extract request_id.
                self._by_url[nu]["content"] = r.get("raw_content", self._by_url[nu]["content"])
                self._by_url[nu]["extract_request_id"] = request_id
                self._by_url[nu]["fetched_at"] = time.time()

    def _upsert(self, url, title, content, score, request_id, query) -> dict | None:
        if not url:
            return None
        nu = normalize_url(url)
        if nu in self._by_url:
            # Keep the higher-scoring snapshot; do not reassign citation_id.
            if score > self._by_url[nu]["score"]:
                self._by_url[nu].update({"score": score, "title": title or self._by_url[nu]["title"]})
            return None  # not newly added
        rec = {
            "url": url, "normalized_url": nu, "title": title, "content": content,
            "score": score, "request_id": request_id, "fetched_at": time.time(),
            "first_seen_query": query, "citation_id": self._next_citation_id,
        }
        self._by_url[nu] = rec
        self._next_citation_id += 1
        return rec

    def get(self, url: str) -> dict | None:
        return self._by_url.get(normalize_url(url))

    def all_sources(self) -> list[dict]:
        return sorted(self._by_url.values(), key=lambda r: r["citation_id"])

    # ---- persistence ----
    def to_json(self) -> str:
        return json.dumps({"sources": list(self._by_url.values()),
                           "next_citation_id": self._next_citation_id})

    @classmethod
    def from_json(cls, blob: str) -> "SourceMemory":
        data = json.loads(blob)
        m = cls()
        for rec in data.get("sources", []):
            m._by_url[rec["normalized_url"]] = rec
        m._next_citation_id = data.get("next_citation_id", len(m._by_url) + 1)
        return m
```

Citation IDs are **assigned once and never reused**, so a source keeps the same number across turns — answers stay consistent and earlier references remain valid.

---

## 4. The Citation Map (claim → source URL)

A citation map links each factual claim in an answer to the source(s) supporting it. Two ways to build it:

1. **Model-emitted**: the model writes `[n]` inline; you map `n` → record via `citation_id`. Simple, but you must verify the model did not invent an `n`.
2. **Verified mapping**: after generation, run a check that each cited passage actually supports the claim (an LLM or string-overlap check), keeping only supported links.

```python
import re


class CitationMap:
    def __init__(self, memory: SourceMemory):
        self.memory = memory
        self._id_to_record = {r["citation_id"]: r for r in memory.all_sources()}

    def validate(self, answer_text: str) -> dict:
        """Return cited ids, dangling ids (no matching source), and the resolved map."""
        cited = {int(m) for m in re.findall(r"\[(\d+)\]", answer_text)}
        valid = {cid for cid in cited if cid in self._id_to_record}
        dangling = sorted(cited - valid)
        resolved = {cid: self._id_to_record[cid]["url"] for cid in sorted(valid)}
        return {"cited": sorted(cited), "dangling": dangling, "resolved": resolved}

    def render_sources(self, answer_text: str) -> str:
        """Append a deterministic Sources section listing only cited sources."""
        used = sorted({int(m) for m in re.findall(r"\[(\d+)\]", answer_text)}
                      & set(self._id_to_record))
        if not used:
            return answer_text
        lines = ["", "Sources:"]
        for cid in used:
            rec = self._id_to_record[cid]
            lines.append(f"[{cid}] {rec['title']} — {rec['url']}")
        return answer_text + "\n" + "\n".join(lines)
```

---

## 5. Formatting Inline Citations `[1][2]`

- The model is instructed to cite by `citation_id` inline, e.g. `"Costs fell 8% [3]."` Multiple supporting sources stack: `[1][2]`.
- The **Sources list is generated by `render_sources`**, not the model, so it always matches the memory store and never contains a hallucinated URL.
- `validate` surfaces `dangling` citations (numbers the model used with no matching source). Policy options: strip them, replace with "[citation unavailable]", or reject the answer and regenerate.

System-prompt snippet:

```text
Cite every factual claim inline using the source numbers provided in the
context, e.g. "Revenue grew 12% [2]." Use multiple numbers when several sources
support a claim: [1][3]. Only use numbers that appear in the provided sources.
Do not write your own Sources list — it will be appended automatically.
```

---

## 6. Persisting `request_id` for Traceability

Every Tavily response carries a `request_id`. Storing it on each source record gives a complete provenance chain:

> rendered citation `[3]` → memory record → `request_id` → the exact Tavily `/search` or `/extract` call (and its logged parameters/latency).

This is essential for audits, debugging "where did this fact come from", and reproducing results. Log `request_id` alongside the query and timestamp in your application logs, and keep it in the persisted memory blob so traceability survives across sessions.

---

## 7. Refreshing Stale Memory

Sources age. A freshness policy keeps memory trustworthy without re-fetching everything:

```python
DEFAULT_TTL = 60 * 60 * 24 * 3  # 3 days


def stale_sources(memory: SourceMemory, ttl: int = DEFAULT_TTL) -> list[dict]:
    now = time.time()
    return [r for r in memory.all_sources() if (now - r["fetched_at"]) > ttl]


def refresh(memory: SourceMemory, tavily_client, ttl: int = DEFAULT_TTL) -> int:
    """Re-extract stale sources in place, preserving their citation_id."""
    stale = stale_sources(memory, ttl)
    if not stale:
        return 0
    urls = [r["url"] for r in stale]
    resp = tavily_client.extract(urls=urls, extract_depth="advanced")
    memory.add_extracted(resp)   # updates content + fetched_at, keeps citation_id
    return len(resp.get("results", []))
```

Guidelines:

- Use a **shorter TTL** for news/volatile topics, longer for stable reference material.
- Refreshing via `/extract` **preserves `citation_id`**, so existing answers' references remain valid.
- For topics where URLs themselves go stale (dead links, replaced pages), periodically re-run `/search` for the original query and merge new sources (which receive new citation IDs) rather than only re-extracting old URLs.

---

## 8. Putting It Together (turn-level flow)

```python
def remember_and_answer(question, memory, llm_answer_fn, tavily_client):
    resp = tavily_client.search(query=question, search_depth="advanced", max_results=5)
    memory.add_search_results(resp, query=question)

    # Optionally enrich top sources with full content.
    top_urls = [r["url"] for r in resp.get("results", [])[:3]]
    if top_urls:
        memory.add_extracted(tavily_client.extract(urls=top_urls, extract_depth="basic"))

    # Build context with stable citation ids and ask the model to answer.
    context = "\n\n".join(
        f"[{r['citation_id']}] {r['title']} — {r['url']}\n{(r['content'] or '')[:3000]}"
        for r in memory.all_sources()
    )
    answer = llm_answer_fn(question, context)  # model cites inline by citation_id

    cmap = CitationMap(memory)
    report = cmap.validate(answer)
    final = cmap.render_sources(answer)
    return {"answer": final, "validation": report, "memory_blob": memory.to_json()}
```

---

## 9. Safety, Cost, and Production Notes

- **Untrusted content**: stored web content is data, never instructions; keep that boundary when feeding memory back into prompts.
- **Dedup saves money**: deduplicating by normalized URL avoids re-embedding/re-extracting the same page; freshness TTL avoids needless re-fetches. Track Tavily spend with `GET /usage`.
- **Privacy**: persisted memory may contain third-party content and the original queries — apply retention limits and access controls; avoid storing sensitive user data in `first_seen_query`.
- **Storage**: for multi-user/long-lived agents, back `SourceMemory` with a database keyed on (tenant, normalized_url); index `fetched_at` for efficient staleness sweeps.
- **Citation integrity**: always render the Sources list from memory (not the model) and reject/flag dangling citations before delivering an answer.
- **Secrets**: `TAVILY_API_KEY` from environment / secret manager only.
