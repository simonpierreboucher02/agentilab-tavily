# Recipe 03 — Build a Web Research Agent

**Goal:** Build a complete Python program that takes a research question, decomposes it into subquestions, runs the searches in parallel, extracts the best sources, and synthesizes a single **cited Markdown report**.

This combines Recipe 01 (search) and Recipe 02 (extract) into an autonomous research loop.

---

## Architecture

```mermaid
flowchart TD
    A[Research question] --> B[Plan: generate N subquestions]
    B --> C[Parallel /search per subquestion]
    C --> D[Merge + dedup results by URL]
    D --> E[Rank by score, take top-K URLs]
    E --> F[/extract clean content/]
    F --> G[Synthesize cited Markdown report]
    G --> H[report.md]
```

Planning and synthesis use an LLM (Anthropic Claude shown here). Search/extract use Tavily. The LLM never browses directly — Tavily is its eyes.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
export ANTHROPIC_API_KEY="sk-ant-..."
pip install tavily-python anthropic
```

(You can swap Anthropic for OpenAI — only `plan_subquestions` and `synthesize_report` touch the LLM.)

---

## Full program

```python
# research_agent.py
from __future__ import annotations

import os
import json
import concurrent.futures as cf
from dataclasses import dataclass, field
from typing import Optional

from tavily import TavilyClient
import anthropic

MODEL = "claude-sonnet-4-5"  # any capable Claude model
MAX_SUBQUESTIONS = 5
RESULTS_PER_QUERY = 6
TOP_SOURCES_TO_EXTRACT = 8
MIN_SCORE = 0.5


# --------------------------------------------------------------------------- #
# Clients
# --------------------------------------------------------------------------- #
def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


def llm_client() -> anthropic.Anthropic:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise RuntimeError("ANTHROPIC_API_KEY is not set.")
    return anthropic.Anthropic()


# --------------------------------------------------------------------------- #
# Data
# --------------------------------------------------------------------------- #
@dataclass
class Source:
    url: str
    title: str
    score: float
    snippet: str
    content: str = ""  # filled after extract


# --------------------------------------------------------------------------- #
# 1. Plan
# --------------------------------------------------------------------------- #
def plan_subquestions(question: str, llm: anthropic.Anthropic) -> list[str]:
    prompt = (
        f"You are a research planner. Break the following question into at most "
        f"{MAX_SUBQUESTIONS} focused, searchable subquestions that together fully "
        f"answer it. Return ONLY a JSON array of strings.\n\nQuestion: {question}"
    )
    msg = llm.messages.create(
        model=MODEL,
        max_tokens=512,
        messages=[{"role": "user", "content": prompt}],
    )
    text = msg.content[0].text.strip()
    try:
        # Strip code fences if present.
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:].strip()
        subs = json.loads(text)
        subs = [s for s in subs if isinstance(s, str)][:MAX_SUBQUESTIONS]
        return subs or [question]
    except Exception:
        return [question]


# --------------------------------------------------------------------------- #
# 2. Parallel search
# --------------------------------------------------------------------------- #
def search_one(client: TavilyClient, query: str) -> list[Source]:
    try:
        resp = client.search(
            query=query,
            search_depth="advanced",
            max_results=RESULTS_PER_QUERY,
            include_answer=False,
        )
    except Exception as exc:
        print(f"[warn] search failed for {query!r}: {exc}")
        return []

    out: list[Source] = []
    for r in resp.get("results", []):
        if r.get("score", 0.0) < MIN_SCORE:
            continue
        out.append(
            Source(
                url=r.get("url", ""),
                title=r.get("title") or r.get("url", ""),
                score=r.get("score", 0.0),
                snippet=r.get("content", ""),
            )
        )
    return out


def parallel_search(subquestions: list[str]) -> list[Source]:
    client = tavily_client()
    merged: dict[str, Source] = {}
    with cf.ThreadPoolExecutor(max_workers=min(8, len(subquestions))) as ex:
        futures = {ex.submit(search_one, client, q): q for q in subquestions}
        for fut in cf.as_completed(futures):
            for src in fut.result():
                # Dedup by URL, keep the highest score seen.
                if src.url and (src.url not in merged or src.score > merged[src.url].score):
                    merged[src.url] = src
    return sorted(merged.values(), key=lambda s: s.score, reverse=True)


# --------------------------------------------------------------------------- #
# 3. Extract top sources
# --------------------------------------------------------------------------- #
def extract_top(sources: list[Source]) -> list[Source]:
    top = sources[:TOP_SOURCES_TO_EXTRACT]
    urls = [s.url for s in top]
    if not urls:
        return top

    client = tavily_client()
    try:
        resp = client.extract(urls=urls, extract_depth="basic")
    except Exception as exc:
        print(f"[warn] extract failed: {exc}")
        return top

    by_url = {r.get("url"): r.get("raw_content", "") for r in resp.get("results", [])}
    for s in top:
        s.content = by_url.get(s.url, "")
    for f in resp.get("failed_results", []):
        print(f"[warn] could not extract: {f}")
    return top


# --------------------------------------------------------------------------- #
# 4. Synthesize cited report
# --------------------------------------------------------------------------- #
def synthesize_report(
    question: str, sources: list[Source], llm: anthropic.Anthropic
) -> str:
    # Build a numbered context block. Truncate each source to keep tokens bounded.
    blocks = []
    for i, s in enumerate(sources, start=1):
        body = (s.content or s.snippet)[:4000]
        blocks.append(f"[{i}] {s.title}\nURL: {s.url}\n{body}")
    context = "\n\n---\n\n".join(blocks)

    prompt = (
        "You are a research analyst. Using ONLY the numbered sources below, write a "
        "thorough, well-structured Markdown report answering the question. Cite every "
        "claim inline using [n] matching the source numbers. Do not invent facts not "
        "present in the sources. End with a '## Sources' section listing each [n] with "
        "its title and URL.\n\n"
        f"QUESTION: {question}\n\n"
        f"SOURCES:\n{context}"
    )
    msg = llm.messages.create(
        model=MODEL,
        max_tokens=4096,
        messages=[{"role": "user", "content": prompt}],
    )
    return msg.content[0].text


# --------------------------------------------------------------------------- #
# Orchestrator
# --------------------------------------------------------------------------- #
def research(question: str) -> str:
    llm = llm_client()

    print("Planning subquestions...")
    subs = plan_subquestions(question, llm)
    for s in subs:
        print("  -", s)

    print("Searching (parallel)...")
    sources = parallel_search(subs)
    print(f"  {len(sources)} unique sources after dedup/filtering")

    print("Extracting top sources...")
    sources = extract_top(sources)

    print("Synthesizing report...")
    return synthesize_report(question, sources, llm)


def main() -> None:
    import sys

    if len(sys.argv) < 2:
        print('Usage: python research_agent.py "your research question"')
        raise SystemExit(1)

    question = " ".join(sys.argv[1:])
    report = research(question)

    with open("report.md", "w", encoding="utf-8") as fh:
        fh.write(report)
    print("\nWrote report.md")
    print("=" * 60)
    print(report)


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
export ANTHROPIC_API_KEY="sk-ant-..."
python research_agent.py "How are small language models being used on-device in 2026?"
```

The report is printed and saved to `report.md`.

---

## Sample output (abridged)

```
Planning subquestions...
  - What are small language models (SLMs) and how do they differ from LLMs?
  - Which on-device SLMs shipped in 2025-2026?
  - What hardware enables on-device inference on phones and laptops?
  - What are the main use cases for on-device SLMs?
Searching (parallel)...
  27 unique sources after dedup/filtering
Extracting top sources...
Synthesizing report...

Wrote report.md
============================================================
# On-Device Small Language Models in 2026

Small language models (SLMs) are compact models, typically under ~10B
parameters, optimized to run locally on consumer hardware [1][3]. ...

## Sources
[1] ...
[2] ...
```

---

## Extension ideas

- **Reflection loop:** after synthesis, ask the LLM what's missing, generate follow-up subquestions, and run a second search round.
- **Per-subquestion answers:** keep results grouped by subquestion for a sectioned report.
- **Source quality gates:** add `include_domains` / `exclude_domains` for domain-restricted research.
- **Token budgeting:** dynamically truncate per-source content based on total source count.
- **Caching:** cache search/extract results by query/URL to make re-runs free.

---

## Cost notes

- Cost scales as: `len(subquestions) × RESULTS_PER_QUERY` searches + up to `TOP_SOURCES_TO_EXTRACT` extracts + 2 LLM calls (plan + synthesize).
- Use `search_depth="basic"` and `extract_depth="basic"` to cut Tavily cost during development.
- Lower `MAX_SUBQUESTIONS`, `RESULTS_PER_QUERY`, and the per-source truncation to cut LLM token cost.
- Monitor Tavily spend with `GET /usage`.

---

## Pitfalls

- **LLM returns non-JSON plan.** We strip fences and fall back to the raw question — keep that guard.
- **Duplicate URLs across subquestions.** Always dedup by URL (done via the `merged` dict) so the LLM isn't fed the same page twice.
- **Token overflow.** Many extracted pages can blow the context window — always truncate per-source content (`[:4000]` here).
- **Hallucinated citations.** The synthesis prompt restricts the model to provided sources; still spot-check that `[n]` references map to real sources.
- **Thread safety.** `TavilyClient` is used read-only across threads here; if you extend it, create one client per thread to be safe.
