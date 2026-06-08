# Your First Request

This page walks you through your very first call to the Tavily `/search` endpoint using curl, the Python SDK, and the JavaScript/TypeScript SDK. You will see the real response shape, learn what every field means, and read the `answer` and iterate over `results`.

## Concept

`POST /search` takes a natural-language `query` and returns relevant web results, optionally with an AI-generated `answer` synthesized from those results. It is the most-used Tavily endpoint and a good first thing to call.

## Why this matters

A successful first request confirms three things at once: your API key works, your authentication header is correct, and your environment can reach `https://api.tavily.com`. Once this works, every other endpoint follows the same pattern.

## Prerequisites

- A Tavily API key (see `01-create-account-and-api-key.md`).
- The key available as an environment variable `TAVILY_API_KEY` (see `04-environment-variables.md`).

## Option A — curl

```bash
curl -s -X POST https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"What is the Tavily API?","max_results":3,"include_answer":true}'
```

## Option B — Python SDK

Install the SDK:

```bash
pip install tavily-python
```

Make the call:

```python
import os
from tavily import TavilyClient

client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])

response = client.search(
    query="What is the Tavily API?",
    max_results=3,
    include_answer=True,
)

print(response["answer"])
for result in response["results"]:
    print(result["title"], "-", result["url"])
```

## Option C — JavaScript / TypeScript SDK

Install the SDK:

```bash
npm install @tavily/core
```

Make the call:

```js
import { tavily } from "@tavily/core";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

const response = await client.search("What is the Tavily API?", {
  maxResults: 3,
  includeAnswer: true,
});

console.log(response.answer);
for (const result of response.results) {
  console.log(result.title, "-", result.url);
}
```

## The response shape

A `/search` response has the following top-level structure:

```json
{
  "query": "What is the Tavily API?",
  "follow_up_questions": null,
  "answer": "The Tavily API is a search API built for LLMs and AI agents...",
  "images": [],
  "results": [
    {
      "title": "Tavily — Search API for AI",
      "url": "https://tavily.com/",
      "content": "A concise, relevant snippet extracted for the query...",
      "score": 0.97,
      "raw_content": null
    }
  ],
  "response_time": 1.42,
  "request_id": "f1a2b3c4-..."
}
```

### Field reference

| Field                  | Type            | Meaning                                                        |
|------------------------|-----------------|---------------------------------------------------------------|
| `query`                | string          | The query you sent, echoed back                               |
| `follow_up_questions`  | array \| null   | Suggested follow-up questions (null unless requested)         |
| `answer`               | string \| null  | AI-generated answer (present only when `include_answer` true) |
| `images`               | array           | Image results (present when image search is requested)        |
| `results`              | array           | The list of result objects (see below)                       |
| `response_time`        | number          | Server-side processing time in seconds                       |
| `request_id`          | string          | Unique ID for this request, useful for support/debugging      |

### Each `results[]` object

| Field         | Type            | Meaning                                              |
|---------------|-----------------|------------------------------------------------------|
| `title`       | string          | Page title                                           |
| `url`         | string          | Source URL                                           |
| `content`     | string          | Relevant snippet extracted for the query            |
| `score`       | number          | Relevance score (higher is more relevant)           |
| `raw_content` | string \| null  | Full page content (null unless `include_raw_content`)|

## Reading the answer and iterating results

The two most common things to do with a response are: read the synthesized `answer`, and loop over `results` to show or process each source.

Python:

```python
# Read the answer (may be None if include_answer was not set)
answer = response.get("answer")
if answer:
    print("Answer:", answer)

# Iterate results, sorted by relevance score (descending)
for r in sorted(response["results"], key=lambda x: x["score"], reverse=True):
    print(f"[{r['score']:.2f}] {r['title']}")
    print(f"    {r['url']}")
    print(f"    {r['content'][:160]}...")
```

JavaScript:

```js
if (response.answer) {
  console.log("Answer:", response.answer);
}

for (const r of response.results.sort((a, b) => b.score - a.score)) {
  console.log(`[${r.score.toFixed(2)}] ${r.title}`);
  console.log(`    ${r.url}`);
  console.log(`    ${r.content.slice(0, 160)}...`);
}
```

## Common mistakes

- **Expecting `answer` without setting `include_answer`.** If you do not pass `include_answer: true`, `answer` is `null`.
- **Forgetting `Content-Type: application/json`.** Required for the POST body to parse.
- **Treating `raw_content` as always present.** It is `null` unless you request raw content explicitly.
- **Sending no `query`.** A missing `query` returns a `422` validation error.

## Best practices

- Start with a small `max_results` (e.g. 3) while developing to keep responses fast and cheap.
- Log `request_id` so you can reference a specific request with support.
- Use `score` to rank or filter results rather than assuming the first result is best.

## Production notes

Wrap the call with a timeout and retry logic, and never make this call from a browser — proxy it through your backend. See `05-local-development-setup.md` for error handling and `06-production-setup.md` for the production pattern.
