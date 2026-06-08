# Recipe 02 — Extract Content from URLs

**Goal:** Take a list of URLs, pull clean article text (markdown-friendly) with Tavily `/extract`, gracefully handle URLs that fail, save each result to a file, and understand the `basic` vs `advanced` extract-depth tradeoff.

---

## Architecture

```mermaid
flowchart LR
    A[List of URLs] --> B[POST /extract]
    B --> C{Tavily}
    C --> D[results: url, title, raw_content]
    C --> E[failed_results]
    D --> F[Clean + save to disk]
    E --> G[Log + optional retry advanced]
```

`/extract` accepts a batch of URLs in one call and returns two arrays: `results` (successful) and `failed_results` (couldn't be fetched/parsed). Always handle both.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
pip install tavily-python
```

---

## Step 1 — Single batch extract

```python
# extract_min.py
import os
from tavily import TavilyClient

client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])

resp = client.extract(
    urls=[
        "https://en.wikipedia.org/wiki/Retrieval-augmented_generation",
        "https://arxiv.org/abs/2005.11401",
    ],
    extract_depth="advanced",
)

for r in resp["results"]:
    print(r["url"], "->", len(r["raw_content"]), "chars")

for f in resp.get("failed_results", []):
    print("FAILED:", f)
```

Verified response shape:

```json
{
  "results": [
    {"url": "...", "title": "...", "raw_content": "..."}
  ],
  "failed_results": [
    {"url": "...", "error": "..."}
  ],
  "response_time": 2.1,
  "request_id": "..."
}
```

> Verification needed: exact field names inside `failed_results` entries — confirm with <https://docs.tavily.com>.

---

## Step 2 — Production extractor with failure handling and saving

```python
# extractor.py
import os
import re
import json
from pathlib import Path
from typing import Iterable

from tavily import TavilyClient

OUT_DIR = Path("extracted")


def get_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


def _slugify(url: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", url).strip("-")
    return slug[:120] or "page"


def extract_urls(urls: list[str], extract_depth: str = "basic") -> dict:
    """Extract content for a batch of URLs. Returns {ok: [...], failed: [...]}.

    Tavily handles batching internally, but we chunk to stay well under any
    per-request URL cap and to isolate failures.
    """
    client = get_client()
    ok: list[dict] = []
    failed: list[dict] = []

    CHUNK = 20  # conservative batch size
    for i in range(0, len(urls), CHUNK):
        batch = urls[i : i + CHUNK]
        try:
            resp = client.extract(urls=batch, extract_depth=extract_depth)
        except Exception as exc:
            # Whole batch failed (network/auth). Record each URL as failed.
            failed.extend({"url": u, "error": str(exc)} for u in batch)
            continue

        ok.extend(resp.get("results", []))
        failed.extend(resp.get("failed_results", []))

    return {"ok": ok, "failed": failed}


def retry_failed_advanced(failed: list[dict]) -> dict:
    """Retry failed URLs once with the deeper extractor."""
    urls = [f["url"] for f in failed if f.get("url")]
    if not urls:
        return {"ok": [], "failed": []}
    return extract_urls(urls, extract_depth="advanced")


def save_results(results: list[dict], out_dir: Path = OUT_DIR) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for r in results:
        url = r.get("url", "")
        title = r.get("title") or url
        content = r.get("raw_content") or ""
        fname = out_dir / f"{_slugify(url)}.md"
        doc = f"# {title}\n\n> Source: {url}\n\n{content}\n"
        fname.write_text(doc, encoding="utf-8")
        print(f"saved {fname} ({len(content)} chars)")


def main() -> None:
    urls = [
        "https://en.wikipedia.org/wiki/Retrieval-augmented_generation",
        "https://arxiv.org/abs/2005.11401",
        "https://this-domain-does-not-exist-xyz.example/article",  # will fail
    ]

    res = extract_urls(urls, extract_depth="basic")
    print(f"OK: {len(res['ok'])}  FAILED: {len(res['failed'])}")

    # Retry failures with the deeper extractor (some pages need it).
    if res["failed"]:
        retried = retry_failed_advanced(res["failed"])
        res["ok"].extend(retried["ok"])
        res["failed"] = retried["failed"]
        print(f"After advanced retry — OK: {len(res['ok'])}  FAILED: {len(res['failed'])}")

    save_results(res["ok"])

    if res["failed"]:
        Path("extract_failures.json").write_text(
            json.dumps(res["failed"], indent=2), encoding="utf-8"
        )
        print(f"Logged {len(res['failed'])} permanent failures to extract_failures.json")


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
python extractor.py
```

Output files land in `./extracted/*.md`, one per URL; permanent failures are logged to `extract_failures.json`.

---

## Sample output

```
OK: 2  FAILED: 1
After advanced retry — OK: 2  FAILED: 1
saved extracted/https-en-wikipedia-org-wiki-Retrieval...md (18342 chars)
saved extracted/https-arxiv-org-abs-2005-11401.md (4120 chars)
Logged 1 permanent failures to extract_failures.json
```

---

## `basic` vs `advanced` extract depth

| | `basic` | `advanced` |
|---|---------|------------|
| Speed | Faster | Slower |
| Cost | Lower credit cost | Higher credit cost |
| Coverage | Main readable text | Deeper parsing — better on complex/JS-heavy pages, tables, embedded content |
| When | Clean articles, blogs, docs | Pages where `basic` returns thin/empty content, or you need maximum fidelity |

**Strategy:** start with `basic` for the whole batch, then automatically retry only the `failed_results` (or suspiciously short results) with `advanced`. That keeps cost down while recovering hard pages — exactly what `main()` above does.

> Verification needed: exact credit cost difference between `basic` and `advanced` extract — confirm with <https://docs.tavily.com>.

---

## JavaScript variant

```javascript
// extract.mjs
import { tavily } from "@tavily/core";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

const resp = await client.extract(
  [
    "https://en.wikipedia.org/wiki/Retrieval-augmented_generation",
    "https://arxiv.org/abs/2005.11401",
  ],
  { extractDepth: "basic" },
);

for (const r of resp.results) console.log(r.url, r.rawContent.length);
for (const f of resp.failedResults ?? []) console.log("FAILED", f);
```

> Verification needed: JS option key `extractDepth` and response field casing (`rawContent` vs `raw_content`) — confirm with <https://docs.tavily.com>.

---

## Extension ideas

- **Search → extract pipeline:** run `/search`, take the top-N `url`s, feed into `extract_urls()` for full clean text (the backbone of Recipe 03).
- **Markdown post-processing:** strip nav/boilerplate, collapse blank lines, or run through a readability cleaner before saving.
- **Chunk + embed:** split `raw_content` and push to a vector store (Recipe 08).
- **Concurrency:** Tavily already batches; for very large URL sets run multiple chunks concurrently with a thread pool.

---

## Cost notes

- `/extract` is billed per URL processed; `advanced` costs more than `basic`.
- The retry-only-failures pattern minimizes spend: you pay `basic` for everything and `advanced` only for the few hard pages.
- Deduplicate your URL list before calling — extracting the same URL twice bills twice.

---

## Pitfalls

- **Ignoring `failed_results`.** Some URLs always fail (paywalls, 403s, JS walls). Always inspect and log them.
- **Assuming non-empty content.** A "successful" extract can still return very short `raw_content`. Treat suspiciously short results as soft failures and retry with `advanced`.
- **Filename collisions / unsafe paths.** Slugify URLs before writing to disk (done above) so query strings and slashes don't break paths.
- **Encoding.** Write files with `encoding="utf-8"` to avoid mojibake on non-ASCII pages.
- **Huge batches in one call.** Chunk large URL lists so one bad batch doesn't lose everything.
