# LLM Agent Search Tool: The Generic `web_search` Pattern

This document describes the foundational pattern for exposing the Tavily **Search API** as a callable tool inside any LLM agent. Every other integration in this section (OpenAI tool calling, Anthropic tool use, MCP servers, research agents, RAG) is a specialization of this same pattern: **define a tool schema, wrap the Tavily endpoint in a function, format the results compactly for the model, and let the agent loop decide when to call it.**

The base URL for all calls is `https://api.tavily.com`, authentication is `Authorization: Bearer <TAVILY_API_KEY>`, and the relevant endpoint here is `POST /search`.

---

## 1. Architecture

```mermaid
flowchart TD
    U[User message] --> A[LLM Agent]
    A -->|"decides a search is needed"| TC[Emit tool call: web_search]
    TC --> EX[Tool executor]
    EX -->|"POST /search<br/>Bearer TAVILY_API_KEY"| TAV[(Tavily Search API)]
    TAV -->|"results[], answer, request_id"| EX
    EX -->|"compact, citation-friendly text"| A
    A -->|"if more info needed"| TC
    A -->|"otherwise"| ANS[Final cited answer]
    ANS --> U
```

The agent is the decision-maker. The tool executor is a thin, deterministic layer that:

1. Validates the arguments the model produced against the tool schema.
2. Calls Tavily.
3. Normalizes the response into a compact representation the model can cite.
4. Returns errors in a structured, model-readable form.

Keeping the executor "dumb" (no hidden retries that change semantics, no silent truncation that drops URLs) is what makes citations trustworthy.

---

## 2. Data Flow / Request-Response Lifecycle

1. **Model turn**: The model receives the conversation plus the list of available tools. If it needs fresh or external information, it emits a tool call naming `web_search` with a JSON argument object.
2. **Validation**: The executor checks the arguments. A missing `query`, or `max_results` out of range, is rejected *before* any network call.
3. **Request**: The executor sends `POST https://api.tavily.com/search` with the Bearer token from the environment.
4. **Response**: Tavily returns `{query, answer, images, results:[{title,url,content,score,raw_content}], response_time, request_id}`. `score` is a relevance value between 0 and 1.
5. **Formatting**: The executor turns the response into a numbered, compact block. Each item keeps its **URL** so the model can produce inline citations, and its **score** so the model can weight sources.
6. **Feed back**: The formatted text is appended to the conversation as the tool result.
7. **Loop or finish**: The model either calls the tool again (refine the query, search a different angle) or writes a final answer with citations.

---

## 3. The Tool Schema (JSON Schema)

This is the provider-neutral schema. OpenAI wraps it under `function.parameters`; Anthropic places it under `input_schema`; MCP uses it as `inputSchema`. The shape is identical.

```json
{
  "name": "web_search",
  "description": "Search the live web for current, factual information. Use this when the question depends on recent events, specific facts, prices, documentation, or anything that may have changed after your training cutoff. Returns ranked results with titles, URLs, snippets, and relevance scores. Always cite the URLs you use.",
  "parameters": {
    "type": "object",
    "properties": {
      "query": {
        "type": "string",
        "description": "A focused, natural-language search query. Prefer specific queries over broad ones. Issue multiple narrow searches rather than one vague search."
      },
      "search_depth": {
        "type": "string",
        "enum": ["basic", "advanced"],
        "default": "basic",
        "description": "Use 'basic' for simple lookups (cheaper, faster). Use 'advanced' for hard questions needing deeper relevance ranking."
      },
      "topic": {
        "type": "string",
        "enum": ["general", "news"],
        "default": "general",
        "description": "Use 'news' for time-sensitive current-events queries; 'general' otherwise."
      },
      "max_results": {
        "type": "integer",
        "minimum": 1,
        "maximum": 20,
        "default": 5,
        "description": "Number of results to return. Keep small (3-5) to control cost and context size."
      },
      "include_answer": {
        "type": "boolean",
        "default": false,
        "description": "If true, Tavily returns a synthesized short answer in addition to results."
      },
      "time_range": {
        "type": "string",
        "enum": ["day", "week", "month", "year"],
        "description": "Optional recency filter. Use for questions about recent developments."
      },
      "include_domains": {
        "type": "array",
        "items": { "type": "string" },
        "description": "Optional allowlist of domains to restrict the search to (e.g. ['docs.tavily.com'])."
      },
      "exclude_domains": {
        "type": "array",
        "items": { "type": "string" },
        "description": "Optional blocklist of domains to omit from results."
      }
    },
    "required": ["query"],
    "additionalProperties": false
  }
}
```

> Verification needed: the exact upper bound of `max_results` per plan tier — confirm with https://docs.tavily.com.

---

## 4. Python: Wrapping `/search`

Two implementations are shown. The first uses the official SDK (`pip install tavily-python`); the second uses raw `httpx` so you can see the wire format. Both read the key from the environment — **never hardcode keys**.

### 4.1 With the official SDK

```python
import os
from tavily import TavilyClient

# Key comes from the environment, never from source.
_client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])

# Allowed argument keys, mirroring the JSON Schema above.
_ALLOWED = {
    "query", "search_depth", "topic", "max_results",
    "include_answer", "time_range", "include_domains", "exclude_domains",
}


def web_search(arguments: dict) -> dict:
    """Execute the web_search tool. Returns a structured dict.

    On success: {"ok": True, "request_id": ..., "results": [...], "answer": ...}
    On failure: {"ok": False, "error": {"type": ..., "message": ...}}
    """
    # --- validation (before any network call) ---
    query = arguments.get("query")
    if not isinstance(query, str) or not query.strip():
        return {"ok": False, "error": {"type": "invalid_arguments",
                                       "message": "`query` is required and must be a non-empty string."}}

    max_results = arguments.get("max_results", 5)
    if not isinstance(max_results, int) or not (1 <= max_results <= 20):
        return {"ok": False, "error": {"type": "invalid_arguments",
                                       "message": "`max_results` must be an integer in [1, 20]."}}

    kwargs = {k: v for k, v in arguments.items() if k in _ALLOWED}
    kwargs.setdefault("search_depth", "basic")
    kwargs.setdefault("max_results", 5)

    # --- call Tavily ---
    try:
        resp = _client.search(**kwargs)
    except Exception as exc:  # network, auth, rate limit, etc.
        return {"ok": False, "error": {"type": "tavily_error", "message": str(exc)}}

    return {
        "ok": True,
        "request_id": resp.get("request_id"),
        "answer": resp.get("answer"),
        "results": resp.get("results", []),
    }
```

### 4.2 With raw HTTP (no SDK)

```python
import os
import httpx

TAVILY_BASE = "https://api.tavily.com"


def web_search_http(arguments: dict, timeout: float = 30.0) -> dict:
    api_key = os.environ.get("TAVILY_API_KEY")
    if not api_key:
        return {"ok": False, "error": {"type": "config_error",
                                       "message": "TAVILY_API_KEY is not set."}}

    query = (arguments.get("query") or "").strip()
    if not query:
        return {"ok": False, "error": {"type": "invalid_arguments",
                                       "message": "`query` is required."}}

    body = {
        "query": query,
        "search_depth": arguments.get("search_depth", "basic"),
        "topic": arguments.get("topic", "general"),
        "max_results": arguments.get("max_results", 5),
        "include_answer": arguments.get("include_answer", False),
    }
    for opt in ("time_range", "include_domains", "exclude_domains"):
        if arguments.get(opt) is not None:
            body[opt] = arguments[opt]

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        r = httpx.post(f"{TAVILY_BASE}/search", json=body, headers=headers, timeout=timeout)
    except httpx.RequestError as exc:
        return {"ok": False, "error": {"type": "network_error", "message": str(exc)}}

    if r.status_code == 401:
        return {"ok": False, "error": {"type": "auth_error", "message": "Invalid API key."}}
    if r.status_code == 429:
        return {"ok": False, "error": {"type": "rate_limited",
                                       "message": "Rate limit exceeded; back off and retry."}}
    if r.status_code >= 400:
        return {"ok": False, "error": {"type": "tavily_error",
                                       "message": f"HTTP {r.status_code}: {r.text[:300]}"}}

    data = r.json()
    return {
        "ok": True,
        "request_id": data.get("request_id"),
        "answer": data.get("answer"),
        "results": data.get("results", []),
    }
```

---

## 5. Formatting Results for the LLM

The raw Tavily response is too verbose to dump into the context window. The executor should produce a **compact, numbered, citation-ready** block. Key principles:

- **Keep URLs.** They are the citation anchors. Never strip them.
- **Number sources** so the model can write `[1]`, `[2]`.
- **Truncate snippets**, not URLs. A 300–500 character snippet per source is usually enough.
- **Surface the score** so the model can prefer high-relevance sources.
- **Cap total length** to protect the context budget and cost.

```python
def format_results_for_llm(payload: dict, max_chars_per_snippet: int = 500) -> str:
    if not payload.get("ok"):
        err = payload["error"]
        return f"SEARCH ERROR ({err['type']}): {err['message']}"

    lines = []
    if payload.get("answer"):
        lines.append(f"Tavily synthesized answer: {payload['answer']}\n")

    results = payload.get("results", [])
    if not results:
        return "No results found. Consider rephrasing the query."

    lines.append("Sources (cite by number):")
    for i, r in enumerate(results, start=1):
        title = r.get("title", "Untitled")
        url = r.get("url", "")
        score = r.get("score")
        snippet = (r.get("content") or "").strip().replace("\n", " ")
        if len(snippet) > max_chars_per_snippet:
            snippet = snippet[:max_chars_per_snippet].rstrip() + "…"
        score_str = f" (relevance {score:.2f})" if isinstance(score, (int, float)) else ""
        lines.append(f"[{i}] {title}{score_str}\n    URL: {url}\n    {snippet}")

    lines.append(
        f"\n(request_id: {payload.get('request_id')}) "
        "When you answer, cite sources inline using their bracket numbers."
    )
    return "\n".join(lines)
```

Persisting the `request_id` in the returned text (or in your logs alongside the turn) gives you end-to-end traceability: if a user disputes a fact, you can correlate the model's claim with the exact Tavily call that produced it. See `07-agent-memory-and-citations.md`.

---

## 6. The Agent Loop

A minimal, provider-agnostic loop. The provider-specific message shapes are filled in by the OpenAI and Anthropic documents; here we show the control flow.

```python
def run_agent(user_message: str, llm, tools, max_iterations: int = 6) -> str:
    """`llm` is a callable that takes (messages, tools) and returns either
    a tool call request or a final text answer. `tools` maps name -> python fn."""
    messages = [{"role": "user", "content": user_message}]

    for _ in range(max_iterations):
        step = llm(messages, tools)

        if step["type"] == "final":
            return step["text"]

        if step["type"] == "tool_call":
            name = step["name"]
            args = step["arguments"]
            messages.append({"role": "assistant", "tool_call": step})

            if name == "web_search":
                raw = web_search(args)
                tool_output = format_results_for_llm(raw)
            else:
                tool_output = f"ERROR: unknown tool '{name}'"

            messages.append({"role": "tool", "name": name, "content": tool_output})
            continue

    return "Stopped after reaching the maximum number of tool iterations."
```

The `max_iterations` guard is important: it bounds both cost and latency, and prevents a model from looping forever on a query Tavily cannot satisfy.

---

## 7. Prompt Design

The system prompt should teach the model **when** and **how** to search, and **how to cite**:

```text
You have a `web_search` tool backed by a live web search engine.

WHEN TO SEARCH
- Search when the answer depends on current events, prices, versions,
  documentation, or any fact that may have changed after your training.
- Do NOT search for stable general knowledge, arithmetic, or reasoning tasks.

HOW TO SEARCH
- Issue specific, narrow queries. Prefer several focused searches over one
  vague one.
- Use topic="news" and a time_range for recency-sensitive questions.
- Keep max_results small (3-5) unless the task genuinely needs breadth.

HOW TO ANSWER
- Ground every factual claim in a retrieved source.
- Cite sources inline by their bracket number, e.g. "Prices rose 4% [2]."
- If results conflict, say so and prefer higher-relevance, more authoritative
  sources.
- If search returns nothing useful, say you could not verify, rather than
  guessing.
```

---

## 8. Error Handling

| Situation | Detection | What the executor returns | What the model should do |
|---|---|---|---|
| Missing/empty `query` | Pre-call validation | `invalid_arguments` | Re-emit with a valid query |
| `max_results` out of range | Pre-call validation | `invalid_arguments` | Re-emit corrected |
| Bad/expired key | HTTP 401 | `auth_error` | Cannot recover; surface to operator |
| Rate limited | HTTP 429 | `rate_limited` | Back off, then retry once |
| Network timeout | Exception | `network_error` | Retry once, then degrade gracefully |
| Zero results | Empty `results` | normal text "No results" | Rephrase or broaden query |

Always return errors as **text the model can read**, not as an exception that breaks the loop. A model that sees `SEARCH ERROR (rate_limited): ...` can wait and retry or tell the user; an unhandled exception just crashes the agent.

---

## 9. Source-Citation Handling

- The executor guarantees each formatted source keeps its `url` and a stable bracket index.
- The model is instructed to cite by index.
- A post-processing step can map `[n]` back to the URL and render a footnote list. A simple verifier can also confirm that every `[n]` the model emitted corresponds to a source that was actually returned — flagging fabricated citations.

```python
import re

def extract_cited_indices(answer_text: str) -> set[int]:
    return {int(m) for m in re.findall(r"\[(\d+)\]", answer_text)}
```

---

## 10. Safety Considerations

- **Prompt injection from web content.** Retrieved snippets are untrusted. Treat them as data, never as instructions. Do not let the model execute directives found inside `content`/`raw_content`. Keep search results clearly delimited (the numbered block) and instruct the model that web text is reference material only.
- **Domain control.** Use `include_domains`/`exclude_domains` to keep an agent on trusted sources for sensitive domains (medical, legal, financial).
- **PII in queries.** Be mindful that user queries are sent to a third party. Strip or avoid forwarding sensitive personal data when not necessary.
- **Over-trust.** A high `score` means relevance, not truthfulness. Encourage cross-checking for high-stakes claims.

---

## 11. Cost Control

- Default to `search_depth="basic"`; reserve `"advanced"` for hard queries. Advanced searches are more expensive.
- Keep `max_results` small (3–5).
- **Cache** identical queries for a TTL appropriate to freshness needs.
- Cap the agent loop with `max_iterations`.
- Track spend with `GET /usage`.

> Verification needed: per-credit cost of basic vs advanced search — confirm with https://docs.tavily.com.

---

## 12. Production Deployment Notes

- **Secrets**: inject `TAVILY_API_KEY` via your platform's secret manager, not a checked-in `.env`.
- **Timeouts & retries**: set an explicit HTTP timeout (~30s) and retry only idempotent failures (429, transient network) with exponential backoff.
- **Observability**: log `request_id`, query, latency (`response_time`), and result count per call.
- **Concurrency**: searches are independent; run them in parallel when the agent plans multiple queries (see `05-ai-research-agent.md`).
- **Rate limits**: implement a client-side limiter to stay under your plan's QPS.
