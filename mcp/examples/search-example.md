# `tavily_search` Example

The `tavily_search` tool performs a web search and returns ranked results, optionally
with a synthesized `answer`.

## Tool-call arguments

```json
{
  "query": "What are the latest features in TypeScript 5.5?",
  "search_depth": "advanced",
  "max_results": 5,
  "include_answer": true,
  "include_images": false,
  "topic": "general"
}
```

Only `query` is required. The remaining fields fall back to schema defaults
(`search_depth: "basic"`, `max_results: 5`, etc.).

## Example returned content

The tool result is wrapped by MCP as `{ content: [{ type: "text", text: "..." }] }`.
The `text` field contains the JSON below (the raw Tavily response, sanitized):

```json
{
  "query": "What are the latest features in TypeScript 5.5?",
  "follow_up_questions": null,
  "answer": "TypeScript 5.5 introduced inferred type predicates, control-flow narrowing for constant indexed accesses, a new `${configDir}` template variable in tsconfig, regular-expression syntax checking, and isolated declarations.",
  "images": [],
  "results": [
    {
      "title": "Announcing TypeScript 5.5",
      "url": "https://devblogs.microsoft.com/typescript/announcing-typescript-5-5/",
      "content": "TypeScript 5.5 brings inferred type predicates, regex syntax checking, and more...",
      "score": 0.96,
      "raw_content": null
    },
    {
      "title": "TypeScript 5.5 Release Notes",
      "url": "https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html",
      "content": "A summary of the new features and changes in TypeScript 5.5...",
      "score": 0.91,
      "raw_content": null
    }
  ],
  "response_time": 1.42,
  "request_id": "req_abc123"
}
```

## Notes for the agent

- **Read `answer` first.** When `include_answer` is `true`, `answer` is a ready-to-use
  synthesized summary. Use it as the backbone of your reply.
- **Cite by `score`.** `results` are returned ranked; `results[].score` is a relevance
  score in `[0, 1]`. Cite the highest-scoring sources first and prefer them when sources
  disagree.
- **Use `results[].url` for citations** and `results[].content` for short supporting
  snippets. `raw_content` is `null` unless `include_raw_content` was requested.
- If `answer` is `null` (because `include_answer` was not set), synthesize your own answer
  from the top results and cite their URLs.
