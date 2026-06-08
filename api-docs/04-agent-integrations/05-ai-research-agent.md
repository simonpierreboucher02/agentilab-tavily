# AI Research Agent with Tavily

This document describes a **multi-step web research agent** built on Tavily: it plans sub-queries from a question, runs Tavily searches **in parallel**, extracts the most promising sources, and synthesizes a **cited report**. This is the "deep research" pattern, decomposed into deterministic stages with an LLM at the planning and synthesis ends.

It uses `POST /search` and `POST /extract` at `https://api.tavily.com` with `Authorization: Bearer <TAVILY_API_KEY>`. It builds on `01-llm-agent-search-tool.md`.

---

## 1. Architecture

```mermaid
flowchart TD
    Q[User question] --> PLAN[LLM Query Planner]
    PLAN -->|"sub-queries[]"| FAN{Fan out}
    FAN --> S1["Tavily /search q1"]
    FAN --> S2["Tavily /search q2"]
    FAN --> S3["Tavily /search qN"]
    S1 --> DEDUP[Merge + dedupe by URL]
    S2 --> DEDUP
    S3 --> DEDUP
    DEDUP --> RANK[Rank by score + diversity]
    RANK --> SEL[Select top K sources]
    SEL --> EXT["Tavily /extract top K"]
    EXT --> SYN[LLM Synthesizer]
    SYN --> REP[Cited report]
    REP --> VER[Citation verifier]
    VER --> OUT[Final report]
```

Five stages: **plan → search (parallel) → select → extract → synthesize**, with a verification pass on citations at the end.

---

## 2. Stage Responsibilities & Data Flow

1. **Query planning** — an LLM turns the question into 3–6 focused, non-overlapping sub-queries (and optionally a recency hint per sub-query).
2. **Parallel search** — one Tavily `/search` per sub-query, executed concurrently. Each returns ranked results with URLs and scores.
3. **Merge & select** — combine results, dedupe by normalized URL, rank by `score` while keeping domain diversity, and pick the top K (e.g. 6–10) sources to read in full.
4. **Extract** — call Tavily `/extract` on the selected URLs to get `raw_content`.
5. **Synthesize** — an LLM writes the report grounded strictly in the extracted content, citing inline by source index.
6. **Verify** — confirm every `[n]` in the report maps to a real selected source; drop or flag unsupported citations.

---

## 3. Python Implementation Sketch

```python
import os
import json
import re
import asyncio
from urllib.parse import urlparse, urlunparse

from openai import OpenAI
from tavily import AsyncTavilyClient

llm = OpenAI()                       # OPENAI_API_KEY from env
tavily = AsyncTavilyClient(api_key=os.environ["TAVILY_API_KEY"])
PLANNER_MODEL = "gpt-4o"
SYNTH_MODEL = "gpt-4o"


# ---------- Stage 1: query planning ----------

PLANNER_PROMPT = """You are a research planner. Given a question, produce 3-6
focused, non-overlapping web search queries that together cover the question.
Prefer specific queries. If a sub-topic is time-sensitive, set "recent": true.
Return JSON: {"subqueries": [{"q": "...", "recent": false}, ...]}"""


def plan_queries(question: str) -> list[dict]:
    resp = llm.chat.completions.create(
        model=PLANNER_MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": PLANNER_PROMPT},
            {"role": "user", "content": question},
        ],
    )
    data = json.loads(resp.choices[0].message.content)
    return data.get("subqueries", [])[:6]


# ---------- Stage 2: parallel search ----------

async def search_one(sub: dict) -> dict:
    kwargs = {"query": sub["q"], "search_depth": "advanced", "max_results": 5}
    if sub.get("recent"):
        kwargs["topic"] = "news"
        kwargs["time_range"] = "month"
    try:
        return await tavily.search(**kwargs)
    except Exception as exc:
        return {"results": [], "error": str(exc), "query": sub["q"]}


async def run_searches(subs: list[dict]) -> list[dict]:
    return await asyncio.gather(*(search_one(s) for s in subs))


# ---------- Stage 3: merge, dedupe, select ----------

def _norm_url(url: str) -> str:
    p = urlparse(url)
    return urlunparse((p.scheme, p.netloc.lower(), p.path.rstrip("/"), "", "", ""))


def select_sources(search_responses: list[dict], top_k: int = 8) -> list[dict]:
    best: dict[str, dict] = {}
    for resp in search_responses:
        for r in resp.get("results", []):
            url = _norm_url(r.get("url", ""))
            if not url:
                continue
            if url not in best or r.get("score", 0) > best[url].get("score", 0):
                best[url] = {"url": r["url"], "title": r.get("title"),
                             "score": r.get("score", 0), "snippet": r.get("content", "")}

    ranked = sorted(best.values(), key=lambda x: x["score"], reverse=True)

    # Keep domain diversity: at most 2 sources per domain in the top selection.
    selected, per_domain = [], {}
    for src in ranked:
        dom = urlparse(src["url"]).netloc
        if per_domain.get(dom, 0) >= 2:
            continue
        per_domain[dom] = per_domain.get(dom, 0) + 1
        selected.append(src)
        if len(selected) >= top_k:
            break
    return selected


# ---------- Stage 4: extract full content ----------

async def extract_sources(sources: list[dict]) -> list[dict]:
    urls = [s["url"] for s in sources]
    try:
        resp = await tavily.extract(urls=urls, extract_depth="advanced")
    except Exception:
        return sources  # fall back to snippets

    by_url = {_norm_url(r["url"]): r.get("raw_content", "") for r in resp.get("results", [])}
    for s in sources:
        s["content"] = by_url.get(_norm_url(s["url"]), s.get("snippet", ""))
    return sources


# ---------- Stage 5: synthesize cited report ----------

SYNTH_PROMPT = """You are a research writer. Using ONLY the numbered sources
below, write a well-structured report answering the question. Cite every factual
claim inline by source number, e.g. "Costs fell 8% [3]." Do not invent facts or
citations. If sources conflict, note it and prefer higher-relevance ones. If the
sources are insufficient, say so. End with a "Sources" list."""


def synthesize(question: str, sources: list[dict]) -> str:
    blocks = []
    for i, s in enumerate(sources, start=1):
        body = (s.get("content") or "")[:4000]
        blocks.append(f"[{i}] {s['title']} — {s['url']} (relevance {s['score']:.2f})\n{body}")
    context = "\n\n".join(blocks)

    resp = llm.chat.completions.create(
        model=SYNTH_MODEL,
        messages=[
            {"role": "system", "content": SYNTH_PROMPT},
            {"role": "user", "content": f"QUESTION: {question}\n\nSOURCES:\n{context}"},
        ],
    )
    return resp.choices[0].message.content


# ---------- Stage 6: citation verification ----------

def verify_citations(report: str, sources: list[dict]) -> list[int]:
    cited = {int(m) for m in re.findall(r"\[(\d+)\]", report)}
    valid = set(range(1, len(sources) + 1))
    return sorted(cited - valid)  # citation numbers with no matching source


# ---------- Orchestration ----------

async def research(question: str) -> dict:
    subs = plan_queries(question)
    responses = await run_searches(subs)
    selected = select_sources(responses)
    enriched = await extract_sources(selected)
    report = synthesize(question, enriched)
    dangling = verify_citations(report, enriched)
    return {
        "question": question,
        "subqueries": [s["q"] for s in subs],
        "sources": [{"n": i + 1, "url": s["url"], "title": s["title"]} for i, s in enumerate(enriched)],
        "report": report,
        "request_ids": [r.get("request_id") for r in responses if r.get("request_id")],
        "dangling_citations": dangling,
    }


if __name__ == "__main__":
    out = asyncio.run(research("How has grid-scale battery storage cost changed over the last two years?"))
    print(out["report"])
    if out["dangling_citations"]:
        print("WARNING: unsupported citations:", out["dangling_citations"])
```

---

## 4. Prompt Templates

**Planner** (above) keeps sub-queries focused and orthogonal — the single biggest lever on research quality. Overlapping sub-queries waste credits and produce redundant sources.

**Synthesizer** (above) enforces three rules that reduce hallucination: cite everything, never invent, surface conflicts. Truncating each source to ~4000 chars keeps the synthesis context bounded and cost predictable.

**Optional gap-check loop** — after synthesis, ask the LLM whether the report has unanswered gaps; if so, generate new sub-queries and run one more search/extract round (bounded by a max-round counter):

```text
Review this draft report against the original question. List any specific
sub-questions that remain unanswered or weakly supported. If none, reply DONE.
Otherwise return JSON {"subqueries": [...]} for a follow-up search round.
```

---

## 5. Error Handling

- **Per-search isolation**: a failed `/search` returns empty results with an error field rather than aborting the whole run (`asyncio.gather` continues).
- **Extract fallback**: if `/extract` fails, fall back to search snippets so the report can still be produced.
- **Dangling citations**: `verify_citations` flags any `[n]` with no matching source; surface or strip them before delivery.
- **Bounded rounds**: cap planner/gap-check iterations to bound cost and latency.

---

## 6. Source-Citation Handling

Sources get a stable index assigned at selection time. The synthesizer cites by that index, and the application — not the model — emits the final numbered Sources list from the selected set, guaranteeing each `[n]` resolves to a real URL. Persist every Tavily `request_id` (search and extract) alongside the report for traceability. See `07-agent-memory-and-citations.md`.

---

## 7. Safety Considerations

- **Prompt injection**: extracted page content is untrusted. The synthesis prompt treats sources as data; do not let directives inside `raw_content` influence behavior.
- **Source quality**: relevance `score` is not authority. For high-stakes topics, constrain searches with `include_domains` to trusted sources, and prefer multiple independent corroborating sources.
- **Balance**: domain-diversity selection avoids over-weighting a single site.

---

## 8. Cost Control

- `advanced` search and extract are the expensive steps; cap sub-queries (≤6), `max_results` per search (≤5), selected sources (≤8–10), and extracted content length.
- Parallelism reduces latency but not credit cost — the cost guard is the *count* of searches/extracts, so bound them.
- Cache searches and extractions keyed on normalized query/URL.
- Track spend via `GET /usage`.

---

## 9. Production Deployment Notes

- **Concurrency limits**: cap simultaneous Tavily calls with a semaphore to respect plan QPS.
- **Timeouts & retries**: per-call timeouts; retry only 429/transient network with backoff.
- **Streaming UX**: emit progress events (planning, searching N/M, extracting, writing) for long runs.
- **Persistence**: store the question, sub-queries, selected sources, `request_id`s, and final report for audit and reuse.
- **Secrets**: `TAVILY_API_KEY` and the LLM key from the environment / secret manager only.
