# Web-Augmented RAG with Tavily

This document describes a **Retrieval-Augmented Generation (RAG)** pipeline that uses Tavily as its live-web retrieval layer. Unlike classic RAG over a static corpus, web-augmented RAG fetches fresh content at query time: it plans search queries, retrieves with Tavily `/search`, extracts full pages with `/extract`, chunks and embeds them, stores them in a vector DB, reranks, and synthesizes a cited answer with hallucination safeguards.

Endpoints: `POST /search` and `POST /extract` at `https://api.tavily.com`, `Authorization: Bearer <TAVILY_API_KEY>`. Builds on `01-llm-agent-search-tool.md` and `05-ai-research-agent.md`.

---

## 1. Architecture

```mermaid
flowchart LR
    UQ[User Query] --> QP[LLM Query Planner]
    QP --> TS["Tavily Search"]
    TS --> EX["Extract"]
    EX --> CH[Chunk]
    CH --> EM[Embed]
    EM --> VDB[(VectorDB)]
    VDB --> RR[Rerank]
    RR --> ANS[Answer with Citations]
```

The vector DB acts as both a working set for the current query and a **cache** of previously retrieved web content, so repeat or related questions can be answered without re-hitting Tavily (subject to freshness checks).

---

## 2. Stage-by-Stage Responsibilities

1. **Query generation** — an LLM expands the user question into one or more retrieval queries (synonyms, sub-aspects, a recency variant).
2. **Search** — Tavily `/search` returns ranked candidate URLs with `score`.
3. **Content extraction** — Tavily `/extract` pulls full `raw_content` for top URLs (snippets alone are usually too thin for RAG).
4. **Chunking** — split content into overlapping passages with source metadata.
5. **Embeddings** — embed each chunk.
6. **Vector storage** — upsert chunks with metadata (URL, title, fetched_at, score, request_id).
7. **Reranking** — retrieve candidate chunks for the user query, then rerank with a cross-encoder for precision.
8. **Citation generation** — assign stable citation indices to the chunks/sources used.
9. **Answer synthesis** — an LLM answers grounded strictly in reranked chunks, citing inline.
10. **Hallucination reduction, freshness, source-quality, cache invalidation** — cross-cutting safeguards described below.

---

## 3. Core Pipeline (Python)

Uses OpenAI embeddings + Chroma for storage as a concrete example; swap in any embedder/vector DB.

```python
import os
import json
import time
import hashlib
from urllib.parse import urlparse, urlunparse

from openai import OpenAI
from tavily import TavilyClient
import chromadb

llm = OpenAI()
tavily = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])
chroma = chromadb.PersistentClient(path="./rag_store")
col = chroma.get_or_create_collection("web_rag")

EMBED_MODEL = "text-embedding-3-small"
ANSWER_MODEL = "gpt-4o"
FRESHNESS_TTL = 60 * 60 * 24 * 3  # 3 days


# ---------- Stage 1: query generation ----------

def generate_queries(question: str) -> list[str]:
    resp = llm.chat.completions.create(
        model=ANSWER_MODEL,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content":
             "Expand the question into 2-4 focused web search queries covering "
             "different aspects. Return JSON {\"queries\": [...]}."},
            {"role": "user", "content": question},
        ],
    )
    return json.loads(resp.choices[0].message.content).get("queries", [question])[:4]


# ---------- Stages 2-3: search + extract ----------

def _norm(url: str) -> str:
    p = urlparse(url)
    return urlunparse((p.scheme, p.netloc.lower(), p.path.rstrip("/"), "", "", ""))


def search_and_extract(queries: list[str], per_query: int = 5, top_urls: int = 8):
    seen, request_ids = {}, []
    for q in queries:
        try:
            resp = tavily.search(query=q, search_depth="advanced", max_results=per_query)
        except Exception:
            continue
        request_ids.append(resp.get("request_id"))
        for r in resp.get("results", []):
            u = _norm(r["url"])
            if u not in seen or r.get("score", 0) > seen[u]["score"]:
                seen[u] = {"url": r["url"], "title": r.get("title"), "score": r.get("score", 0)}

    top = sorted(seen.values(), key=lambda x: x["score"], reverse=True)[:top_urls]

    fresh = [s for s in top if not _is_cached_fresh(s["url"])]
    if fresh:
        try:
            ext = tavily.extract(urls=[s["url"] for s in fresh], extract_depth="advanced")
            request_ids.append(ext.get("request_id"))
            content_by_url = {_norm(r["url"]): r.get("raw_content", "") for r in ext.get("results", [])}
        except Exception:
            content_by_url = {}
        for s in fresh:
            s["content"] = content_by_url.get(_norm(s["url"]), "")
    return top, [rid for rid in request_ids if rid]


# ---------- Freshness check ----------

def _is_cached_fresh(url: str) -> bool:
    existing = col.get(where={"url": _norm(url)}, limit=1)
    metas = existing.get("metadatas") or []
    if not metas:
        return False
    fetched_at = metas[0].get("fetched_at", 0)
    return (time.time() - fetched_at) < FRESHNESS_TTL


# ---------- Stage 4: chunking ----------

def chunk(text: str, size: int = 1200, overlap: int = 200) -> list[str]:
    text = " ".join(text.split())
    chunks, i = [], 0
    while i < len(text):
        chunks.append(text[i:i + size])
        i += size - overlap
    return [c for c in chunks if c.strip()]


# ---------- Stages 5-6: embed + store ----------

def embed(texts: list[str]) -> list[list[float]]:
    resp = llm.embeddings.create(model=EMBED_MODEL, input=texts)
    return [d.embedding for d in resp.data]


def index_sources(sources: list[dict], request_id: str | None):
    now = time.time()
    for s in sources:
        content = s.get("content")
        if not content:
            continue
        passages = chunk(content)
        if not passages:
            continue
        vecs = embed(passages)
        ids = [hashlib.sha1(f"{_norm(s['url'])}:{j}".encode()).hexdigest() for j in range(len(passages))]
        metas = [{
            "url": _norm(s["url"]), "display_url": s["url"], "title": s.get("title", ""),
            "score": float(s.get("score", 0)), "fetched_at": now,
            "request_id": request_id or "", "quality": source_quality(s["url"], s.get("score", 0)),
        } for _ in passages]
        col.upsert(ids=ids, documents=passages, embeddings=vecs, metadatas=metas)


# ---------- Source-quality scoring ----------

TRUSTED_TLDS = {".gov", ".edu"}

def source_quality(url: str, relevance: float) -> float:
    host = urlparse(url).netloc.lower()
    boost = 0.2 if any(host.endswith(t) for t in TRUSTED_TLDS) else 0.0
    return min(1.0, 0.6 * relevance + 0.2 + boost)


# ---------- Stage 7: retrieve + rerank ----------

def retrieve(question: str, k_candidates: int = 20, k_final: int = 6):
    qvec = embed([question])[0]
    res = col.query(query_embeddings=[qvec], n_results=k_candidates,
                    include=["documents", "metadatas", "distances"])
    docs = res["documents"][0]
    metas = res["metadatas"][0]
    dists = res["distances"][0]

    scored = []
    for doc, meta, dist in zip(docs, metas, dists):
        sim = 1.0 / (1.0 + dist)                       # vector similarity
        combined = 0.7 * sim + 0.3 * meta.get("quality", 0.5)
        scored.append((combined, doc, meta))
    scored.sort(key=lambda x: x[0], reverse=True)
    return scored[:k_final]
```

> The combined score above is a lightweight reranker. For production, replace it with a cross-encoder reranker (e.g. a hosted rerank model) for materially better precision.

```python
# ---------- Stages 8-9: cite + synthesize ----------

ANSWER_PROMPT = """Answer the question using ONLY the numbered context passages.
Cite every claim inline by passage number, e.g. "X is true [2]." Do not use
outside knowledge or invent citations. If the context is insufficient, say
"I could not verify this from the retrieved sources." End with a Sources list."""


def synthesize(question: str, ranked: list[tuple]) -> dict:
    # Build a source list deduped by URL, assign stable citation numbers.
    url_to_n, sources, blocks = {}, [], []
    for _, doc, meta in ranked:
        url = meta["display_url"]
        if url not in url_to_n:
            url_to_n[url] = len(url_to_n) + 1
            sources.append({"n": url_to_n[url], "url": url, "title": meta.get("title", "")})
        blocks.append(f"[{url_to_n[url]}] {meta.get('title','')} — {url}\n{doc}")

    context = "\n\n".join(blocks)
    resp = llm.chat.completions.create(
        model=ANSWER_MODEL,
        messages=[
            {"role": "system", "content": ANSWER_PROMPT},
            {"role": "user", "content": f"QUESTION: {question}\n\nCONTEXT:\n{context}"},
        ],
    )
    return {"answer": resp.choices[0].message.content, "sources": sources}


# ---------- Orchestration ----------

def rag_answer(question: str) -> dict:
    queries = generate_queries(question)
    sources, request_ids = search_and_extract(queries)
    index_sources(sources, request_ids[-1] if request_ids else None)
    ranked = retrieve(question)
    result = synthesize(question, ranked)
    result["request_ids"] = request_ids
    return result


if __name__ == "__main__":
    out = rag_answer("What are the current safety requirements for lithium battery air shipments?")
    print(out["answer"])
    print("\nSources:", out["sources"])
```

---

## 4. Hallucination Reduction

- **Grounding constraint**: the answer prompt forbids outside knowledge and requires a citation per claim.
- **Refusal path**: an explicit "I could not verify" escape hatch prevents fabrication when context is weak.
- **Citation verification**: validate every `[n]` resolves to a real source (see `07-agent-memory-and-citations.md`); strip or flag dangling citations.
- **Optional claim-check**: a second LLM pass can verify each sentence is supported by its cited passage, lowering unsupported-claim rate.

---

## 5. Freshness Checks & Cache Invalidation

- Each chunk stores `fetched_at`. `_is_cached_fresh` skips re-extraction within `FRESHNESS_TTL`, saving Tavily credits.
- For news/time-sensitive queries, set a shorter TTL (or always refresh with `topic="news"` + `time_range`).
- **Invalidation**: delete chunks whose `fetched_at` exceeds TTL, or purge by URL when a source is known to have changed. A periodic sweep removes stale vectors so retrieval never serves outdated content.

```python
def invalidate_stale():
    cutoff = time.time() - FRESHNESS_TTL
    stale = col.get(where={"fetched_at": {"$lt": cutoff}})
    if stale.get("ids"):
        col.delete(ids=stale["ids"])
```

> Verification needed: Chroma `where` operator syntax (`$lt`) for your version.

---

## 6. Source-Quality Scoring

`source_quality` blends Tavily relevance with a trust signal (e.g. `.gov`/`.edu` boost); extend with domain allowlists, recency, or a maintained reputation table. Quality feeds the reranker so authoritative sources surface even when raw similarity ties.

---

## 7. Citation Generation

Citation numbers are assigned **per unique URL** at synthesis time and the Sources list is emitted deterministically by the application, not the model — guaranteeing each `[n]` maps to a real URL. Persist `request_id` per chunk for end-to-end traceability from a rendered citation back to the originating Tavily call.

---

## 8. Safety Considerations

- **Prompt injection**: extracted web content is untrusted; the synthesis prompt treats passages as data only.
- **Domain control**: use `include_domains` for regulated domains; weight `source_quality` toward trusted hosts.
- **PII**: avoid forwarding sensitive user data in search queries.

---

## 9. Cost Control

- Reuse the vector cache via freshness checks to avoid repeat search/extract.
- Cap `per_query`, `top_urls`, candidate/final `k`, and chunk size.
- Default to `basic` depth for simple queries; reserve `advanced` for hard ones.
- Batch embedding calls. Track Tavily spend via `GET /usage`.

---

## 10. Production Deployment Notes

- **Vector DB**: use a managed/persistent store with metadata filtering; index `url` and `fetched_at`.
- **Concurrency**: bound parallel Tavily and embedding calls; respect plan QPS.
- **Idempotent upserts**: deterministic chunk IDs (URL + offset) prevent duplicates on re-index.
- **Observability**: log queries, selected URLs, `request_id`s, rerank scores, and dangling-citation counts.
- **Secrets**: all keys from environment / secret manager only.
- **Eval**: track answer faithfulness, citation precision, and freshness in an offline eval set.
