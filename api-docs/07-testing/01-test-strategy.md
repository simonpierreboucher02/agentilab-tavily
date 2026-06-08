# Test Strategy for a Tavily Integration

This document defines how to test code that integrates with the [Tavily API](https://docs.tavily.com). Tavily wraps live web search, so a naive "just call the API in every test" approach is slow, costs credits, and is flaky (the web changes minute to minute). We use a layered strategy instead.

## The Testing Pyramid

```
            ▲
           / \        Eval (search quality)   ← few, scheduled, non-blocking
          /---\
         /     \      Contract tests           ← validate response *shape*
        /-------\
       /         \    Integration (live API)   ← gated by API key, cheap, small N
      /-----------\
     /             \  Unit (mocked HTTP)        ← many, fast, deterministic
    /_______________\
```

| Layer | What it verifies | Hits live API? | Costs credits? | Runs in CI by default? | Speed |
|-------|------------------|----------------|----------------|------------------------|-------|
| Unit | Your wrapper logic: param building, parsing, error mapping, retries | No (mocked) | No | Yes (always) | ms |
| Contract | Response JSON matches the schema you depend on | Optional | Only if live | On schedule / nightly | ms–s |
| Integration | The real endpoints accept your request and return expected shape | Yes | Yes (small) | Only when key present | s |
| Eval | Result/answer relevance and quality | Yes | Yes | Manual / scheduled | minutes |

The pyramid is wide at the bottom on purpose: most of your confidence should come from fast, free, deterministic unit tests. Live calls are a thin layer at the top that confirms "the contract still holds," not "my parsing works."

## Layer 1: Unit tests (mock HTTP)

**Goal:** prove your client wrapper behaves correctly for every input and every server response, without a network.

What to cover:

- [ ] Correct request: URL, `Authorization: Bearer <key>` header, JSON body fields (`query`, `search_depth`, `max_results`, `topic`, etc.).
- [ ] Successful parse: a 200 body maps to your typed result object.
- [ ] `401` → raised auth error.
- [ ] `422` → raised validation error, surfacing `detail[].loc`/`msg`.
- [ ] `429` → retry/backoff path, then surfaced as rate-limit error after exhausting retries.
- [ ] Timeout / connection error → surfaced cleanly.
- [ ] Empty `results: []` → handled without crashing.

Mock at the HTTP boundary (see `02-mock-api-responses.md`), not at your own function boundary, so the request you actually send is exercised.

## Layer 2: Contract tests

**Goal:** detect when Tavily changes the response shape you rely on.

A contract test pins the *structure* of a response, not its content. Two flavors:

1. **Against fixtures** (free, deterministic): assert that your parser accepts your recorded fixtures and that the fixtures themselves match a JSON Schema. This catches when *you* drift from the documented shape.
2. **Against the live API** (nightly, costs a few credits): make one cheap call per endpoint and validate the response against the same JSON Schema. This catches when *Tavily* drifts.

Schema to assert for `/search` (the fields documented as of 2026-05-31):

```jsonc
{
  "query": "string",
  "follow_up_questions": "array|null",
  "answer": "string|null",          // present only when include_answer=true
  "images": "array",
  "results": [
    { "title": "string", "url": "string", "content": "string",
      "score": "number", "raw_content": "string|null" }
  ],
  "response_time": "number",
  "request_id": "string"
}
```

> Verification needed: confirm the full field list and nullability with https://docs.tavily.com — treat any field not in your contract as additive (safe) rather than breaking.

## Layer 3: Integration tests (live API)

**Goal:** confirm the real endpoints accept your requests and return parseable, correctly-shaped data.

Rules (enforced in `04-integration-tests.md`):

- **Gate on the key.** Skip the whole suite when `TAVILY_API_KEY` is unset, so CI without secrets stays green.
- **Keep calls cheap.** Use `search_depth="basic"`, `max_results` of 1–3, `extract_depth="basic"`, and avoid `/crawl` (beta, expensive) in the default run.
- **Assert shape, not content.** Web content is non-deterministic. Assert `len(results) >= 1`, `results[0].url.startswith("http")`, `isinstance(response_time, float)` — never `results[0].title == "exact string"`.
- **Tolerate flakiness.** Allow a small number of retries for transient `429`/`5xx`; mark the suite `flaky`/`allow-retry` rather than failing the build on one bad network blip.

## Layer 4: Evaluation (search quality)

**Goal:** measure whether results and answers are *good*, and catch quality regressions over time. Covered in detail in `05-evaluation-of-search-quality.md`. This is not a pass/fail gate on every commit — it is a tracked metric, run on a labeled query set on a schedule.

## When to mock vs hit live

| Situation | Mock | Live |
|-----------|------|------|
| Testing your parsing/error/retry logic | ✅ | ❌ |
| PR / pre-merge CI on every push | ✅ | ❌ |
| Validating the contract still holds | ✅ (fixtures) | ✅ (nightly) |
| Confirming auth/endpoint reachability | ❌ | ✅ |
| Measuring relevance/answer quality | ❌ | ✅ |
| Local dev without credits/network | ✅ | ❌ |

Rule of thumb: **mock by default, go live deliberately.** Every live test should justify the credit it spends.

## Cost-aware CI

- Store `TAVILY_API_KEY` as a CI secret. PRs from forks won't have it → integration tests auto-skip (key-gated), which is correct and safe.
- Run live integration + contract checks on a **nightly cron**, not per-push.
- Run **eval** weekly (or before a release), since it makes the most calls.
- Cap concurrency and `max_results` in CI to bound spend.
- Track usage via `GET /usage` and fail the build if `key.usage` approaches `key.limit`.

```bash
# Guard CI: stop spending if close to the limit
curl -s https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
| python -c 'import sys,json; d=json.load(sys.stdin)["key"]; \
print(d["usage"], d["limit"]); sys.exit(1 if d["limit"] and d["usage"]/d["limit"]>0.9 else 0)'
```

## Handling flakiness from live web results

Live web search is inherently non-deterministic:

- The same query returns different URLs/scores across runs and regions.
- `answer` text varies (LLM-generated).
- Some pages return empty `raw_content` (paywalls, JS-only, blocked).

Mitigations:

- Never assert on exact titles, URLs, snippets, or `answer` strings in automated tests.
- Assert on **invariants**: non-empty results for a well-known query, valid URLs, score within `[0, 1]`, presence of required keys, `response_time > 0`.
- For eval, use a **labeled gold set** and threshold metrics (e.g., relevance@5 ≥ 0.7) rather than exact matches.
- Isolate live tests from unit tests by marker/tag so a flaky live run never blocks a code-only PR.

## Summary checklist

- [ ] Unit tests cover success + 401 + 422 + 429-retry + timeout + empty.
- [ ] HTTP is mocked at the boundary, not stubbed at your function.
- [ ] Contract tests validate response shape against a JSON Schema.
- [ ] Integration tests are key-gated, cheap, and assert shape only.
- [ ] Eval runs on a labeled set, on a schedule, tracked over time.
- [ ] CI never spends credits on ordinary PR pushes.
