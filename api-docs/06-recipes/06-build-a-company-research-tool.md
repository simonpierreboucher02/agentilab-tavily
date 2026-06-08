# Recipe 06 — Build a Company Research Tool

**Goal:** Given a company name (and optionally a domain), assemble a structured profile — overview, products, recent news, and leadership — by combining Tavily `search` (general + news), `map`/`crawl` of the company website, and `extract` of key pages, with sources attached throughout.

---

## Architecture

```mermaid
flowchart TD
    A[Company name + domain] --> B[/search general: overview, products, leadership/]
    A --> C[/search news topic=news/]
    A --> D[/map company site/]
    D --> E[Pick key pages: about, products, team, pricing]
    E --> F[/extract key pages/]
    B --> G[Assemble structured profile]
    C --> G
    F --> G
    G --> H[Profile JSON + Markdown with sources]
```

Three signal sources feed one profile: the open web (general + news), the company's own site map, and clean extracts of the most relevant on-site pages.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
pip install tavily-python
```

`crawl` and `map` are **beta** endpoints.

> Verification needed: current availability/limits of `/map` and `/crawl` (beta) — confirm with <https://docs.tavily.com>.

---

## Full program

```python
# company_research.py
from __future__ import annotations

import os
import json
import re
from dataclasses import dataclass, field, asdict

from tavily import TavilyClient

MIN_SCORE = 0.4
KEY_PAGE_HINTS = ["about", "product", "team", "leadership", "pricing", "company"]


def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


@dataclass
class Profile:
    company: str
    domain: str | None
    overview: list[dict] = field(default_factory=list)
    products: list[dict] = field(default_factory=list)
    leadership: list[dict] = field(default_factory=list)
    news: list[dict] = field(default_factory=list)
    key_pages: list[dict] = field(default_factory=list)


def _hits(client: TavilyClient, query: str, *, topic="general", time_range=None,
          max_results=6) -> list[dict]:
    try:
        resp = client.search(
            query=query,
            topic=topic,
            time_range=time_range,
            search_depth="advanced",
            max_results=max_results,
            include_answer=False,
        )
    except Exception as exc:
        print(f"[warn] search failed {query!r}: {exc}")
        return []
    return [
        {"title": r.get("title"), "url": r.get("url"),
         "snippet": (r.get("content") or "")[:400], "score": r.get("score", 0.0)}
        for r in resp.get("results", [])
        if r.get("score", 0.0) >= MIN_SCORE
    ]


def map_site(client: TavilyClient, domain: str) -> list[str]:
    """Return a list of URLs on the company site (beta /map)."""
    url = domain if domain.startswith("http") else f"https://{domain}"
    try:
        resp = client.map(url=url)   # SDK method name; see verification note
    except Exception as exc:
        print(f"[warn] map failed for {url}: {exc}")
        return []
    return resp.get("results", []) or []


def pick_key_pages(urls: list[str], limit: int = 5) -> list[str]:
    scored = []
    for u in urls:
        low = u.lower()
        score = sum(1 for h in KEY_PAGE_HINTS if h in low)
        if score:
            scored.append((score, u))
    scored.sort(reverse=True)
    seen, out = set(), []
    for _, u in scored:
        if u not in seen:
            seen.add(u)
            out.append(u)
        if len(out) >= limit:
            break
    return out


def extract_pages(client: TavilyClient, urls: list[str]) -> list[dict]:
    if not urls:
        return []
    try:
        resp = client.extract(urls=urls, extract_depth="basic")
    except Exception as exc:
        print(f"[warn] extract failed: {exc}")
        return []
    return [
        {"url": r.get("url"), "title": r.get("title"),
         "content": (r.get("raw_content") or "")[:2000]}
        for r in resp.get("results", [])
    ]


def build_profile(company: str, domain: str | None = None) -> Profile:
    client = tavily_client()
    p = Profile(company=company, domain=domain)

    p.overview = _hits(client, f"{company} company overview what does it do")
    p.products = _hits(client, f"{company} products and services")
    p.leadership = _hits(client, f"{company} CEO founders leadership team")
    p.news = _hits(client, f"{company} latest news", topic="news",
                   time_range="month", max_results=8)

    if domain:
        urls = map_site(client, domain)
        key_urls = pick_key_pages(urls)
        p.key_pages = extract_pages(client, key_urls)

    return p


def to_markdown(p: Profile) -> str:
    def section(title: str, items: list[dict]) -> str:
        if not items:
            return f"## {title}\n\n_No data._\n"
        lines = [f"## {title}\n"]
        for i, it in enumerate(items, 1):
            t = it.get("title") or it.get("url", "")
            url = it.get("url", "")
            snip = it.get("snippet") or it.get("content", "")
            lines.append(f"{i}. **{t}**\n   {snip[:300]}\n   Source: {url}\n")
        return "\n".join(lines)

    out = [f"# Company Profile: {p.company}"]
    if p.domain:
        out.append(f"\n**Domain:** {p.domain}\n")
    out.append(section("Overview", p.overview))
    out.append(section("Products & Services", p.products))
    out.append(section("Leadership", p.leadership))
    out.append(section("Recent News", p.news))
    out.append(section("Key Pages (from site)", p.key_pages))
    return "\n".join(out)


def main() -> None:
    import sys
    if len(sys.argv) < 2:
        print('Usage: python company_research.py "Company Name" [domain.com]')
        raise SystemExit(1)
    company = sys.argv[1]
    domain = sys.argv[2] if len(sys.argv) > 2 else None

    p = build_profile(company, domain)

    with open("profile.json", "w", encoding="utf-8") as fh:
        json.dump(asdict(p), fh, indent=2)
    md = to_markdown(p)
    with open("profile.md", "w", encoding="utf-8") as fh:
        fh.write(md)

    print(md)
    print("\nWrote profile.json and profile.md")


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
python company_research.py "Tavily" "tavily.com"
```

Without a domain it still produces a web-based profile (skips map/extract):

```bash
python company_research.py "Tavily"
```

---

## Sample output (abridged)

```
# Company Profile: Tavily

**Domain:** tavily.com

## Overview
1. **Tavily — Web access for AI agents**
   Tavily is a search API built for LLMs and AI agents...
   Source: https://tavily.com/

## Products & Services
1. **Tavily Search API** ...

## Leadership
1. **Tavily founders** ...

## Recent News
1. **Tavily expands API** ...

## Key Pages (from site)
1. **About** ...
   Source: https://tavily.com/about

Wrote profile.json and profile.md
```

---

## Extension ideas

- **LLM synthesis:** feed `profile.json` to an LLM to write a polished narrative profile with inline `[n]` citations (reuse Recipe 03's synthesis step).
- **Crawl instead of map:** use `/crawl` with `instructions="company about, products, and team pages"` to fetch content directly in one beta call.
- **Financials/funding:** add a `_hits(client, f"{company} funding round valuation")` section.
- **Competitors:** chain into Recipe 07 to compare against rivals.
- **Refresh + diff:** persist profiles and diff runs to track changes over time.

---

## Cost notes

- Cost = ~4 searches + 1 map + up to 5 extracts per company. `map`/`crawl` (beta) may bill differently than `search`.
- Use `extract_depth="basic"` and cap `max_results` to control spend.
- Skip the domain (no map/extract) for a cheaper, web-only profile.
- Monitor `GET /usage`.

> Verification needed: credit cost of `/map` and `/crawl` — confirm with <https://docs.tavily.com>.

---

## Pitfalls

- **No domain provided.** Code guards this — map/extract are skipped and you still get a web profile.
- **`map`/`crawl` are beta.** SDK method names and response shapes may change; the code isolates them in `map_site()` so you can adapt one spot. Verify against current docs.
- **Site map noise.** A large site returns many URLs; `pick_key_pages()` heuristically keeps only relevant ones. Tune `KEY_PAGE_HINTS` per target.
- **Stale leadership/news.** Use `topic="news"` + `time_range` for the news section so it stays current.
- **Truncation.** Snippets/content are truncated to keep output and any downstream LLM tokens bounded — raise limits only if needed.
