# Recipe 04 — Build a Chatbot with Sources

**Goal:** Build a conversational chatbot that, on each user turn, **decides whether it needs to search**, calls Tavily when it does, and answers with inline `[n]` citations plus a sources list. We use **Anthropic Claude tool use** (function calling) so the model itself triggers the search.

---

## Architecture

```mermaid
sequenceDiagram
    participant U as User
    participant C as Claude
    participant T as Tavily
    U->>C: question
    C->>C: decide: need fresh/external info?
    alt needs search
        C->>T: tool call web_search(query)
        T-->>C: results [{title,url,content,score}]
        C->>U: answer with [n] citations + Sources
    else answers from knowledge
        C->>U: direct answer (no sources)
    end
```

The model is given a single tool, `web_search`. Claude decides when to invoke it; we run the Tavily call and feed results back; Claude writes the cited final answer.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
export ANTHROPIC_API_KEY="sk-ant-..."
pip install tavily-python anthropic
```

---

## Full program

```python
# chatbot.py
from __future__ import annotations

import os
import json
from typing import Any

from tavily import TavilyClient
import anthropic

MODEL = "claude-sonnet-4-5"
MAX_RESULTS = 6
MIN_SCORE = 0.4

SYSTEM_PROMPT = (
    "You are a helpful assistant. Use the web_search tool when the user asks about "
    "current events, recent data, niche facts, or anything you are unsure about. "
    "When you use search results, cite sources inline using [n] where n is the "
    "source number, and end your reply with a '\\nSources:' list mapping each [n] to "
    "its title and URL. If you answer purely from your own knowledge, do not add a "
    "Sources list."
)

TOOLS = [
    {
        "name": "web_search",
        "description": (
            "Search the live web for up-to-date or factual information. "
            "Returns a numbered list of sources with titles, URLs, and snippets."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "The search query.",
                }
            },
            "required": ["query"],
        },
    }
]


def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


def run_web_search(query: str) -> str:
    """Execute the tool: returns a numbered, model-friendly text block."""
    client = tavily_client()
    try:
        resp = client.search(
            query=query,
            search_depth="advanced",
            max_results=MAX_RESULTS,
            include_answer=False,
        )
    except Exception as exc:
        return f"SEARCH_ERROR: {exc}"

    results = [
        r for r in resp.get("results", []) if r.get("score", 0.0) >= MIN_SCORE
    ]
    if not results:
        return "No relevant results found."

    lines = []
    for i, r in enumerate(results, start=1):
        lines.append(
            f"[{i}] {r.get('title','(untitled)')}\n"
            f"URL: {r.get('url','')}\n"
            f"{(r.get('content') or '')[:800]}"
        )
    return "\n\n".join(lines)


def chat_turn(client: anthropic.Anthropic, history: list[dict[str, Any]]) -> str:
    """Run one assistant turn, resolving any tool calls. Mutates `history`."""
    while True:
        resp = client.messages.create(
            model=MODEL,
            max_tokens=2048,
            system=SYSTEM_PROMPT,
            tools=TOOLS,
            messages=history,
        )

        # Append the assistant's (possibly tool-using) message to history.
        history.append({"role": "assistant", "content": resp.content})

        if resp.stop_reason != "tool_use":
            # Final text answer.
            return "".join(
                block.text for block in resp.content if block.type == "text"
            )

        # Resolve each tool call and feed results back.
        tool_results = []
        for block in resp.content:
            if block.type == "tool_use" and block.name == "web_search":
                query = block.input.get("query", "")
                print(f"  [tool] web_search({query!r})")
                output = run_web_search(query)
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": output,
                    }
                )
        history.append({"role": "user", "content": tool_results})
        # Loop again so Claude can read results and produce the final answer.


def main() -> None:
    client = anthropic.Anthropic()
    history: list[dict[str, Any]] = []

    print("Chatbot ready. Type 'exit' to quit.\n")
    while True:
        try:
            user = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if user.lower() in {"exit", "quit"}:
            break
        if not user:
            continue

        history.append({"role": "user", "content": user})
        answer = chat_turn(client, history)
        print(f"\nBot: {answer}\n")


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
export ANTHROPIC_API_KEY="sk-ant-..."
python chatbot.py
```

---

## Sample session

```
Chatbot ready. Type 'exit' to quit.

You: What's the capital of France?

Bot: The capital of France is Paris.

You: What did Tavily announce most recently?
  [tool] web_search('latest Tavily announcements 2026')

Bot: Tavily recently expanded its API with beta crawl and map endpoints for
agentic web access [1], and continues to position its Search API for LLM and
agent workflows [2].

Sources:
[1] Tavily Docs — Crawl (beta) — https://docs.tavily.com/...
[2] Tavily — https://tavily.com/
```

Notice the first answer has **no** sources (answered from knowledge) and the second triggered a search and cited `[1][2]`.

---

## How the citation contract works

1. The **system prompt** instructs Claude to cite `[n]` and append a `Sources:` list.
2. `run_web_search` returns results already **numbered** `[1] … [n]`, so the model's `[n]` references align with real URLs.
3. The model only adds a sources list when it actually used search results — controlled by the prompt.

This keeps citations grounded: the numbers Claude emits map directly to the numbered sources it was shown.

---

## Extension ideas

- **Streaming:** stream the final assistant text for a snappier UX.
- **Multiple tools:** add an `extract_url` tool (Recipe 02) so the bot can read a full page when a snippet isn't enough.
- **Domain control:** pass `include_domains` for a vertical bot (e.g. only docs sites).
- **Structured sources:** have the tool return JSON and render the sources list yourself for consistent formatting.
- **History trimming:** drop old tool_result blocks once final answers are produced to keep context small.

---

## Cost notes

- Each turn that triggers a tool call costs: 2 LLM round-trips (decision + final answer) + 1 Tavily search.
- Tool results inflate input tokens — cap snippet length (`[:800]` above) and `MAX_RESULTS`.
- Turns answered from knowledge cost only 1 LLM call and **zero** Tavily credits.
- Track Tavily usage via `GET /usage`.

---

## Pitfalls

- **Forgetting to append the assistant message before tool results.** The Anthropic API requires the `assistant` tool_use message in history *before* the matching `user` tool_result message. The loop above does this in order.
- **Mismatched `tool_use_id`.** Each `tool_result` must reference the exact `tool_use_id` from the call — don't reorder or drop them.
- **Infinite tool loops.** A misbehaving model could keep calling the tool. Add a max-iterations guard in `chat_turn` for production.
- **Citation drift.** If you re-number or reorder results before showing them, the model's `[n]` will point at the wrong source. Keep the numbering stable.
- **Hardcoded keys.** Both keys come from the environment.
