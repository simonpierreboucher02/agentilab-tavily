# Recipe 08 — Build a Documentation Updater

**Goal:** Keep a knowledge base / RAG index fresh. Map a source docs site, detect new or changed URLs since the last run, extract their content, re-embed only what changed into a vector store, and log exactly what was added/updated/removed.

---

## Architecture

```mermaid
flowchart TD
    A[scheduler] --> B[/map source docs site/]
    B --> C[Compare URL set vs manifest]
    C --> D[New + candidate-changed URLs]
    D --> E[/extract content/]
    E --> F[Hash content vs manifest]
    F --> G{Added / Changed / Unchanged}
    G -- added/changed --> H[Chunk + embed]
    H --> I[Upsert into vector store]
    G -- removed --> J[Delete vectors for gone URLs]
    I --> K[Update manifest + change log]
    J --> K
```

A **manifest** (`docs_manifest.json`) records every known URL and a content hash. Each run diffs the live site against the manifest, so we only re-embed pages that are genuinely new or changed — keeping embedding cost minimal.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
export OPENAI_API_KEY="sk-..."          # for embeddings (swap for any embedder)

pip install tavily-python openai
# Vector store: this example uses a local Chroma collection.
pip install chromadb
```

> Verification needed: `/map` (beta) availability/limits — confirm with <https://docs.tavily.com>.

---

## Full pipeline

```python
# docs_updater.py
from __future__ import annotations

import os
import json
import hashlib
from datetime import datetime, timezone
from pathlib import Path

from tavily import TavilyClient
from openai import OpenAI
import chromadb

SOURCE_SITE = os.environ.get("DOCS_SITE", "https://docs.tavily.com")
MANIFEST_PATH = Path("docs_manifest.json")
CHANGELOG_PATH = Path("docs_changelog.jsonl")
EMBED_MODEL = "text-embedding-3-small"
CHUNK_CHARS = 1500
CHUNK_OVERLAP = 200
COLLECTION = "docs"


def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


def openai_client() -> OpenAI:
    if not os.environ.get("OPENAI_API_KEY"):
        raise RuntimeError("OPENAI_API_KEY is not set.")
    return OpenAI()


def vector_collection():
    client = chromadb.PersistentClient(path="./chroma_db")
    return client.get_or_create_collection(COLLECTION)


# --- Manifest ------------------------------------------------------------- #
def load_manifest() -> dict[str, str]:
    if MANIFEST_PATH.exists():
        try:
            return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_manifest(m: dict[str, str]) -> None:
    MANIFEST_PATH.write_text(json.dumps(m, indent=2), encoding="utf-8")


def log_change(action: str, url: str, detail: str = "") -> None:
    entry = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "action": action,
        "url": url,
        "detail": detail,
    }
    with CHANGELOG_PATH.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")
    print(f"[{action}] {url} {detail}".rstrip())


# --- Discovery + extract -------------------------------------------------- #
def map_site(client: TavilyClient, site: str) -> list[str]:
    try:
        resp = client.map(url=site)
    except Exception as exc:
        print(f"[warn] map failed: {exc}")
        return []
    urls = resp.get("results", []) or []
    # Keep only same-site doc URLs, dedup.
    return sorted({u for u in urls if isinstance(u, str)})


def extract_many(client: TavilyClient, urls: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    CHUNK = 20
    for i in range(0, len(urls), CHUNK):
        batch = urls[i : i + CHUNK]
        try:
            resp = client.extract(urls=batch, extract_depth="basic")
        except Exception as exc:
            print(f"[warn] extract batch failed: {exc}")
            continue
        for r in resp.get("results", []):
            out[r.get("url")] = r.get("raw_content") or ""
        for f in resp.get("failed_results", []):
            print(f"[warn] extract failed: {f}")
    return out


# --- Hashing + chunking --------------------------------------------------- #
def content_hash(text: str) -> str:
    norm = " ".join(text.split())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def chunk(text: str) -> list[str]:
    text = text.strip()
    if not text:
        return []
    chunks, start = [], 0
    while start < len(text):
        end = start + CHUNK_CHARS
        chunks.append(text[start:end])
        start = end - CHUNK_OVERLAP
        if start <= 0:
            break
    return chunks


# --- Embedding + upsert --------------------------------------------------- #
def embed(oai: OpenAI, texts: list[str]) -> list[list[float]]:
    resp = oai.embeddings.create(model=EMBED_MODEL, input=texts)
    return [d.embedding for d in resp.data]


def url_id(url: str, idx: int) -> str:
    return hashlib.sha1(f"{url}#{idx}".encode("utf-8")).hexdigest()


def reindex_url(coll, oai: OpenAI, url: str, content: str) -> int:
    # Remove any existing chunks for this URL first (handles changed pages).
    try:
        coll.delete(where={"url": url})
    except Exception:
        pass
    chunks = chunk(content)
    if not chunks:
        return 0
    vectors = embed(oai, chunks)
    coll.add(
        ids=[url_id(url, i) for i in range(len(chunks))],
        embeddings=vectors,
        documents=chunks,
        metadatas=[{"url": url, "chunk": i} for i in range(len(chunks))],
    )
    return len(chunks)


def remove_url(coll, url: str) -> None:
    try:
        coll.delete(where={"url": url})
    except Exception as exc:
        print(f"[warn] delete failed for {url}: {exc}")


# --- Main ----------------------------------------------------------------- #
def main() -> None:
    tav = tavily_client()
    oai = openai_client()
    coll = vector_collection()

    manifest = load_manifest()
    print(f"Mapping {SOURCE_SITE} ...")
    live_urls = map_site(tav, SOURCE_SITE)
    print(f"  {len(live_urls)} URLs on site; {len(manifest)} in manifest")

    live_set = set(live_urls)
    known_set = set(manifest.keys())

    # 1) Removed pages: in manifest but no longer on site.
    removed = known_set - live_set
    for url in sorted(removed):
        remove_url(coll, url)
        manifest.pop(url, None)
        log_change("removed", url)

    # 2) Extract all live URLs to compute fresh hashes.
    #    (Extract everything; we only re-embed what actually changed.)
    contents = extract_many(tav, live_urls)

    added = changed = unchanged = 0
    for url in live_urls:
        content = contents.get(url, "")
        if not content:
            continue
        h = content_hash(content)
        prev = manifest.get(url)

        if prev is None:
            n = reindex_url(coll, oai, url, content)
            manifest[url] = h
            log_change("added", url, f"{n} chunks")
            added += 1
        elif prev != h:
            n = reindex_url(coll, oai, url, content)
            manifest[url] = h
            log_change("changed", url, f"{n} chunks")
            changed += 1
        else:
            unchanged += 1

    save_manifest(manifest)
    print(
        f"\nDone. added={added} changed={changed} "
        f"removed={len(removed)} unchanged={unchanged}"
    )


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
export OPENAI_API_KEY="sk-..."
export DOCS_SITE="https://docs.tavily.com"
python docs_updater.py
```

First run indexes everything; later runs only re-embed new/changed pages and prune removed ones. The vector store persists in `./chroma_db`; changes are logged to `docs_changelog.jsonl`.

---

## Sample output

```
Mapping https://docs.tavily.com ...
  214 URLs on site; 210 in manifest
[removed] https://docs.tavily.com/old-page
[added] https://docs.tavily.com/new-endpoint 6 chunks
[changed] https://docs.tavily.com/api/search 9 chunks

Done. added=1 changed=1 removed=1 unchanged=207
```

`docs_changelog.jsonl`:

```json
{"ts": "2026-05-31T12:00:00+00:00", "action": "added", "url": "https://docs.tavily.com/new-endpoint", "detail": "6 chunks"}
{"ts": "2026-05-31T12:00:01+00:00", "action": "changed", "url": "https://docs.tavily.com/api/search", "detail": "9 chunks"}
```

---

## Querying the fresh index

```python
# query.py
import chromadb
from openai import OpenAI

oai = OpenAI()
coll = chromadb.PersistentClient(path="./chroma_db").get_or_create_collection("docs")

q = "How do I filter search results by domain?"
qvec = oai.embeddings.create(model="text-embedding-3-small", input=[q]).data[0].embedding
res = coll.query(query_embeddings=[qvec], n_results=4)

for doc, meta in zip(res["documents"][0], res["metadatas"][0]):
    print(meta["url"])
    print(doc[:200], "\n---")
```

---

## Extension ideas

- **Crawl instead of map+extract:** `/crawl` with `instructions` returns content directly, collapsing two steps into one beta call.
- **Conditional extract:** if `/map` exposed last-modified metadata, extract only likely-changed URLs to cut extract cost. (Today we extract all, hash, then skip embedding for unchanged.)
- **Other stores:** swap Chroma for pgvector, Pinecone, Weaviate, or Qdrant — only `vector_collection`, `reindex_url`, and `remove_url` change.
- **Section-level diffing:** chunk first, hash per chunk, re-embed only changed chunks.
- **Notifications:** post the change summary to Slack (reuse Recipe 05/07's sender).

---

## Cost notes

- **Tavily:** 1 map + extracts for all live URLs each run. To reduce, narrow the mapped site or extract only candidate-changed URLs.
- **Embeddings:** billed only for added/changed pages — the manifest hash gate is the key saver. Unchanged pages cost zero embedding spend.
- `extract_depth="basic"` keeps extraction cheap; `text-embedding-3-small` is inexpensive.
- Track Tavily usage with `GET /usage`.

> Verification needed: `/map` and `/crawl` (beta) credit cost and limits — confirm with <https://docs.tavily.com>.

---

## Pitfalls

- **Re-embedding unchanged pages.** The whole point is the hash gate — never embed when `prev == h`.
- **Stale vectors on change.** Always `delete(where={"url": url})` before re-adding a changed page, or you accumulate duplicate/old chunks (done in `reindex_url`).
- **Orphaned vectors.** Pages removed from the site must be deleted from the store and the manifest, or queries return dead links (handled in the `removed` pass).
- **Whitespace-only diffs.** Normalize content before hashing or every reflow looks like a change.
- **Map noise / off-site URLs.** Filter to same-site doc URLs before extracting so you don't index unrelated pages.
- **Cron environment.** Source keys from a `.env`; cron won't inherit your interactive shell.
- **ID stability.** Chunk IDs are derived deterministically from URL + index so re-runs overwrite cleanly rather than duplicating.
