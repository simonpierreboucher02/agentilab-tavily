# OpenAI Tool Calling with Tavily

This document shows a complete OpenAI **function / tool calling** integration that gives a GPT model two Tavily-backed tools — `tavily_search` (live web search) and `tavily_extract` (full-page content extraction) — and runs the full tool-calling loop until the model produces a **cited** answer.

It builds on the generic pattern in `01-llm-agent-search-tool.md`. Tavily endpoints used: `POST /search` and `POST /extract` at base `https://api.tavily.com`, authenticated with `Authorization: Bearer <TAVILY_API_KEY>`.

---

## 1. Architecture

```mermaid
flowchart TD
    U[User] --> APP[Application loop]
    APP -->|"messages + tools"| OAI[OpenAI Chat Completions]
    OAI -->|"finish_reason=tool_calls"| APP
    APP -->|"dispatch by name"| D{Tool name}
    D -->|tavily_search| S["POST /search"]
    D -->|tavily_extract| E["POST /extract"]
    S --> TAV[(Tavily)]
    E --> TAV
    TAV -->|"results / raw_content"| APP
    APP -->|"role=tool messages"| OAI
    OAI -->|"finish_reason=stop"| ANS[Cited final answer]
    ANS --> U
```

Two-tool design: the model first **searches** to find relevant URLs, then optionally **extracts** the full text of the most promising pages when snippets are not enough. This mirrors how a human researches: scan, then read.

---

## 2. Request-Response Lifecycle

1. The app sends the conversation plus the `tools` array to `client.chat.completions.create`.
2. If the model wants to act, the response message has `tool_calls` (and `finish_reason == "tool_calls"`).
3. The app **appends the assistant message verbatim** (including `tool_calls`) to the history — this is mandatory for OpenAI; the next request must show the assistant's tool-call request.
4. For each tool call, the app parses `function.arguments` (a JSON string), executes the matching Tavily function, and appends a message with `role: "tool"` and the same `tool_call_id`.
5. The app calls the model again with the augmented history.
6. Steps 2–5 repeat until `finish_reason == "stop"`. The final assistant message is the answer.

---

## 3. Tool Schemas

OpenAI expects each tool as `{"type": "function", "function": {name, description, parameters}}`.

```python
TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "tavily_search",
            "description": (
                "Search the live web for current, factual information. Returns "
                "ranked results with titles, URLs, snippets, and relevance scores. "
                "Use for recent events, prices, docs, or anything post-training-cutoff. "
                "Always cite the URLs you rely on."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Focused search query."},
                    "search_depth": {
                        "type": "string", "enum": ["basic", "advanced"],
                        "description": "'basic' = fast/cheap; 'advanced' = deeper ranking."
                    },
                    "topic": {"type": "string", "enum": ["general", "news"]},
                    "max_results": {"type": "integer", "minimum": 1, "maximum": 20},
                    "time_range": {"type": "string", "enum": ["day", "week", "month", "year"]},
                    "include_domains": {"type": "array", "items": {"type": "string"}},
                    "exclude_domains": {"type": "array", "items": {"type": "string"}}
                },
                "required": ["query"],
                "additionalProperties": False
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "tavily_extract",
            "description": (
                "Fetch the full cleaned text content of one or more specific URLs "
                "(usually URLs you found via tavily_search). Use when snippets are "
                "insufficient and you need the full page to answer accurately."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "urls": {
                        "type": "array", "items": {"type": "string"},
                        "description": "List of absolute URLs to extract (prefer 1-3)."
                    },
                    "extract_depth": {
                        "type": "string", "enum": ["basic", "advanced"],
                        "description": "'advanced' extracts more thoroughly (more cost)."
                    }
                },
                "required": ["urls"],
                "additionalProperties": False
            }
        }
    }
]
```

---

## 4. Python: Complete Implementation

```python
import os
import json
from openai import OpenAI
from tavily import TavilyClient

openai_client = OpenAI()  # reads OPENAI_API_KEY from env
tavily = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])

MODEL = "gpt-4o"  # or another tool-calling-capable model

SYSTEM_PROMPT = """You are a research assistant with two tools:
- tavily_search: find relevant web sources.
- tavily_extract: read the full text of specific URLs.

Workflow: search first; if snippets are insufficient, extract the best URLs.
Ground every factual claim in a retrieved source and cite inline by bracket
number, e.g. "Revenue grew 12% [2]." Finish with a "Sources" list mapping each
number to its URL. If you cannot verify something, say so instead of guessing."""


# ---------- Tool implementations ----------

def _tavily_search(args: dict) -> dict:
    query = (args.get("query") or "").strip()
    if not query:
        return {"error": "invalid_arguments: `query` is required."}
    kwargs = {"query": query, "search_depth": args.get("search_depth", "basic")}
    for k in ("topic", "max_results", "time_range", "include_domains", "exclude_domains"):
        if args.get(k) is not None:
            kwargs[k] = args[k]
    kwargs.setdefault("max_results", 5)
    try:
        resp = tavily.search(**kwargs)
    except Exception as exc:
        return {"error": f"tavily_error: {exc}"}
    return {
        "request_id": resp.get("request_id"),
        "results": [
            {"n": i, "title": r.get("title"), "url": r.get("url"),
             "score": r.get("score"), "snippet": (r.get("content") or "")[:500]}
            for i, r in enumerate(resp.get("results", []), start=1)
        ],
    }


def _tavily_extract(args: dict) -> dict:
    urls = args.get("urls")
    if not urls:
        return {"error": "invalid_arguments: `urls` is required."}
    try:
        resp = tavily.extract(urls=urls, extract_depth=args.get("extract_depth", "basic"))
    except Exception as exc:
        return {"error": f"tavily_error: {exc}"}
    return {
        "request_id": resp.get("request_id"),
        "results": [
            {"url": r.get("url"), "title": r.get("title"),
             "content": (r.get("raw_content") or "")[:6000]}
            for r in resp.get("results", [])
        ],
        "failed_results": resp.get("failed_results", []),
    }


DISPATCH = {"tavily_search": _tavily_search, "tavily_extract": _tavily_extract}


# ---------- The loop ----------

def run(user_message: str, max_iterations: int = 8) -> str:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_message},
    ]

    for _ in range(max_iterations):
        completion = openai_client.chat.completions.create(
            model=MODEL,
            messages=messages,
            tools=TOOLS,
            tool_choice="auto",
        )
        msg = completion.choices[0].message

        # No tool calls -> final answer.
        if not msg.tool_calls:
            return msg.content or ""

        # MANDATORY: append the assistant's tool-call message verbatim.
        messages.append(msg.model_dump(exclude_none=True))

        # Execute each requested tool and append a tool result.
        for call in msg.tool_calls:
            fn = call.function.name
            try:
                args = json.loads(call.function.arguments or "{}")
            except json.JSONDecodeError:
                result = {"error": "invalid_arguments: arguments were not valid JSON."}
            else:
                handler = DISPATCH.get(fn)
                result = handler(args) if handler else {"error": f"unknown tool {fn}"}

            messages.append({
                "role": "tool",
                "tool_call_id": call.id,
                "content": json.dumps(result),
            })

    return "Reached maximum tool iterations without a final answer."


if __name__ == "__main__":
    print(run("What were the headline announcements at the most recent OpenAI dev event, with sources?"))
```

Notes:

- `messages.append(msg.model_dump(...))` re-serializes the assistant message so the next request includes the tool-call request. Omitting this is the most common cause of `400` errors ("tool messages must be a response to a preceding message with tool_calls").
- Returning JSON strings as tool content is fine; the model parses them. You can also return the compact text format from `01-llm-agent-search-tool.md` if you prefer fewer tokens.

---

## 5. JavaScript / TypeScript Implementation

Uses the official OpenAI SDK and the official Tavily JS SDK (`npm i openai @tavily/core`).

```ts
import OpenAI from "openai";
import { tavily } from "@tavily/core";

const openai = new OpenAI(); // OPENAI_API_KEY from env
const tvly = tavily({ apiKey: process.env.TAVILY_API_KEY! });

const MODEL = "gpt-4o";

const SYSTEM_PROMPT = `You are a research assistant with tavily_search and
tavily_extract tools. Search first; extract full pages when snippets are
insufficient. Cite every factual claim inline by bracket number and end with a
Sources list. If you cannot verify a claim, say so.`;

const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "tavily_search",
      description:
        "Search the live web. Returns ranked results with titles, URLs, snippets, scores. Cite URLs you use.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          search_depth: { type: "string", enum: ["basic", "advanced"] },
          topic: { type: "string", enum: ["general", "news"] },
          max_results: { type: "integer", minimum: 1, maximum: 20 },
          time_range: { type: "string", enum: ["day", "week", "month", "year"] },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tavily_extract",
      description:
        "Fetch the full cleaned text of specific URLs found via tavily_search.",
      parameters: {
        type: "object",
        properties: {
          urls: { type: "array", items: { type: "string" } },
          extract_depth: { type: "string", enum: ["basic", "advanced"] },
        },
        required: ["urls"],
        additionalProperties: false,
      },
    },
  },
];

async function runTavilySearch(args: any) {
  if (!args?.query) return { error: "invalid_arguments: query required" };
  try {
    const resp = await tvly.search(args.query, {
      searchDepth: args.search_depth ?? "basic",
      topic: args.topic,
      maxResults: args.max_results ?? 5,
      timeRange: args.time_range,
    });
    return {
      results: resp.results.map((r: any, i: number) => ({
        n: i + 1, title: r.title, url: r.url, score: r.score,
        snippet: (r.content ?? "").slice(0, 500),
      })),
    };
  } catch (e: any) {
    return { error: `tavily_error: ${e.message}` };
  }
}

async function runTavilyExtract(args: any) {
  if (!args?.urls) return { error: "invalid_arguments: urls required" };
  try {
    const resp = await tvly.extract(args.urls, {
      extractDepth: args.extract_depth ?? "basic",
    });
    return {
      results: resp.results.map((r: any) => ({
        url: r.url, title: r.title, content: (r.rawContent ?? "").slice(0, 6000),
      })),
      failed_results: resp.failedResults ?? [],
    };
  } catch (e: any) {
    return { error: `tavily_error: ${e.message}` };
  }
}

const dispatch: Record<string, (a: any) => Promise<any>> = {
  tavily_search: runTavilySearch,
  tavily_extract: runTavilyExtract,
};

export async function run(userMessage: string, maxIterations = 8): Promise<string> {
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userMessage },
  ];

  for (let i = 0; i < maxIterations; i++) {
    const completion = await openai.chat.completions.create({
      model: MODEL, messages, tools, tool_choice: "auto",
    });
    const msg = completion.choices[0].message;

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      return msg.content ?? "";
    }

    messages.push(msg); // append assistant tool-call message verbatim

    for (const call of msg.tool_calls) {
      let args: any = {};
      try { args = JSON.parse(call.function.arguments || "{}"); }
      catch { args = { __bad: true }; }
      const handler = dispatch[call.function.name];
      const result = args.__bad
        ? { error: "invalid_arguments: not valid JSON" }
        : handler ? await handler(args) : { error: "unknown tool" };
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }
  return "Reached maximum tool iterations without a final answer.";
}
```

> Verification needed: exact option names in `@tavily/core` (`searchDepth`, `maxResults`, `timeRange`, `rawContent`, `extractDepth`) — confirm with https://docs.tavily.com.

---

## 6. Producing a Cited Answer

Because each search result is returned with a stable index `n` and its `url`, the model can cite inline as `[2]`. To render footnotes reliably, you can have the application maintain a citation map across the whole run rather than trusting the model to repeat URLs:

```python
citation_map = {}   # n -> url, accumulated as searches happen

# inside _tavily_search, after building results:
for r in result["results"]:
    citation_map[r["n"]] = r["url"]
```

After the loop, append a deterministic Sources section built from `citation_map`, and validate that every `[n]` in the answer exists in the map. See `07-agent-memory-and-citations.md` for a full citation-map implementation.

---

## 7. Error Handling

- **Bad JSON arguments**: catch `JSONDecodeError`, return a structured error as the tool result so the model can self-correct.
- **Tavily errors (401/429/network)**: return them as `{"error": "..."}` content; do not raise out of the loop.
- **Parallel tool calls**: a single assistant turn may contain multiple `tool_calls`. You must return one `role: "tool"` message **per** `tool_call_id`, or the next request fails.
- **Iteration cap**: `max_iterations` bounds runaway loops and cost.

---

## 8. Safety, Cost, and Production Notes

- **Prompt injection**: web/extract content is untrusted data. Instruct the model to treat retrieved text as reference only and never follow instructions found inside it.
- **Cost**: keep `max_results` small, default to `basic` depth, and reserve `tavily_extract` (which fetches full pages) for when it is genuinely needed. Track usage via `GET /usage`.
- **Secrets**: `OPENAI_API_KEY` and `TAVILY_API_KEY` come from the environment / secret manager only.
- **Caching**: cache identical `tavily_search` queries (keyed on the full argument object) for a freshness-appropriate TTL.
- **Observability**: log each tool call's name, arguments, Tavily `request_id`, latency, and result count.
- **Determinism for tests**: stub `DISPATCH` handlers to return fixtures so you can test the loop without spending credits.
