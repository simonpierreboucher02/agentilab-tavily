# Frequently Asked Questions

Practical questions about using the Tavily API. Answers marked **Verification needed** should be confirmed against the official docs at https://docs.tavily.com before you rely on them.

## Pricing & credits

**Q1. How is Tavily billed?**
By **credits**. Each API call consumes credits, and different operations cost different amounts (e.g., `advanced` search costs more than `basic`; `crawl` and `extract` have their own costs). Check your consumption with `GET /usage` (`key.usage` vs `key.limit`).

**Q2. How do I check how many credits I've used?**
Call `GET /usage` with your key. The response includes `key.usage`, `key.limit`, and per-operation counters (`search_usage`, `extract_usage`, `crawl_usage`, `map_usage`, `research_usage`), plus an `account` block with `current_plan`, `plan_usage`, `plan_limit`, `paygo_usage`, and `paygo_limit`.

**Q3. Is there a free tier?**
Tavily offers a free monthly credit allowance, with pay-as-you-go and higher plans available. > Verification needed: confirm current free-tier credit amount and plan pricing at https://app.tavily.com and https://docs.tavily.com.

**Q4. Does `advanced` search cost more than `basic`?**
Yes. `search_depth="advanced"` does deeper retrieval/processing and consumes more credits (and is slower) than `basic`. Use `basic` unless your quality evaluation (see `07-testing/05`) shows `advanced` is worth it.

## Keys & security

**Q5. Where do I get an API key?**
From the Tavily dashboard at https://app.tavily.com. Keys typically have a `tvly-` prefix.

**Q6. How should I store my key?**
In an environment variable (e.g., `TAVILY_API_KEY`) or a secrets manager — never hardcoded in source, never committed to git. In CI, store it as a masked secret.

**Q7. Can I use my Tavily key directly in frontend / browser code?**
No. Anyone can read frontend code and steal the key, then spend your credits. Always call Tavily from a backend (server, serverless function, or edge function) that holds the key, and have your frontend call *your* backend. This also avoids CORS issues (see Q11).

**Q8. What do I do if my key leaks?**
Rotate it immediately in https://app.tavily.com (revoke the old key, issue a new one) and update your secrets. Treat any key committed to git as compromised even after deletion.

## Search behavior

**Q9. What's the difference between `basic` and `advanced` search depth?**
`basic` is fast, cheap, and good for most queries. `advanced` does deeper retrieval and content processing for higher relevance, at higher credit cost and latency.

**Q10. What's the maximum `max_results` I can request?**
`max_results` caps how many results are returned. The maximum is bounded (commonly cited as 20 for advanced workflows). > Verification needed: confirm the current `max_results` ceiling for each `search_depth` at https://docs.tavily.com.

**Q11. How do I search news vs. general web?**
Set `topic="news"` for recent, news-oriented sources, or `topic="general"` (the default) for the broad web. For time-sensitive queries, `news` plus a small result count works well.

**Q12. Why is a result I expected missing from the response?**
Common causes: the result fell below your `max_results` cutoff; it scored low and was ranked out; `topic`/`search_depth` excluded it; or the page is not well-indexed/crawlable. Try raising `max_results`, switching to `advanced`, or rephrasing the query.

**Q13. Why is `answer` `null` in my response?**
`answer` is only generated when you pass `include_answer=true`. Without it, you get `results` only.

**Q14. What's the difference between `content` and `raw_content`?**
`content` is a short, relevance-ranked snippet for each result. `raw_content` is the full extracted page text — it is `null` in search results unless you explicitly request it, and it is the main payload of `/extract` and `/crawl`. > Verification needed: confirm the exact flag to include raw content in `/search` at https://docs.tavily.com.

## Errors & reliability

**Q15. I'm getting `429`. What does it mean and how do I handle it?**
`429` means rate-limited or out of credits. Handle it with exponential backoff and a bounded number of retries; if it persists, check `GET /usage` — you may be out of credits rather than merely rate-limited. See `08-reference/03-troubleshooting.md`.

**Q16. I'm getting `401`.**
Your key is missing or invalid. Confirm the `Authorization: Bearer <key>` header is present and the key is correct/active. See Q5–Q6.

**Q17. I'm getting `422`.**
A request validation error — usually a missing or malformed field (e.g., no `query`). The `detail` array tells you which field (`loc`) and why (`msg`).

## Integration

**Q18. Can I call Tavily asynchronously / concurrently?**
Yes. Use an async HTTP client (`httpx.AsyncClient` in Python, `fetch` with `Promise.all` in JS) and fan out requests. Keep concurrency modest to avoid `429`, and add backoff. The Python SDK also exposes an async client. > Verification needed: confirm the async SDK class name in `tavily-python` at https://docs.tavily.com.

**Q19. Should I use the SDK or raw HTTP?**
The official SDKs (`tavily-python`, `@tavily/core`) handle auth, request building, and parsing for you and are recommended for most apps. Raw HTTP gives you full control (custom retries, timeouts, instrumentation) and avoids a dependency. Both target the same endpoints.

**Q20. Which SDKs are official?**
Python: `pip install tavily-python` (`TavilyClient`). JS/TS: `npm i @tavily/core`.

**Q21. Is there an MCP server?**
Yes — the official `tavily-mcp` server lets MCP-compatible assistants/agents use Tavily as a tool (search, extract, etc.).

## Crawling, legality & data

**Q22. Can I crawl any website?**
Technically `/crawl` (beta) can fetch many sites, but you are responsible for using it lawfully and ethically: respect `robots.txt`, sites' terms of service, copyright, and applicable laws. Don't crawl content you're not permitted to access, and rate-limit your crawls. > Verification needed: review Tavily's acceptable-use terms at https://docs.tavily.com.

**Q23. What's the difference between `/crawl` and `/map`?**
`/map` discovers a site's URLs (structure) cheaply without full content; `/crawl` actually fetches and extracts content from pages. A common pattern is map first, then extract/crawl only the pages you need.

**Q24. How long does Tavily retain my queries and data?**
Data retention is governed by Tavily's privacy policy and your plan. > Verification needed: confirm retention specifics at https://docs.tavily.com and Tavily's privacy policy.

**Q25. Does Tavily return images?**
Search responses include an `images` array (populated when image inclusion is requested/applicable). > Verification needed: confirm the flag to include images in `/search` at https://docs.tavily.com.

**Q26. How do I make calls cheaper?**
Use `search_depth="basic"`, keep `max_results` small, avoid `/crawl` unless needed, only set `include_answer`/`include_raw_content` when you use them, and cache results for repeated queries.

**Q27. How do I report a problem to Tavily support?**
Include the `request_id` from the affected response — it lets Tavily trace the exact call. Check https://status.tavily.com first for ongoing incidents.
