# Tavily API — JavaScript (Node.js) Examples

Complete, runnable Node.js examples using the **native `fetch`** API (available
without any dependency in Node.js 18+) plus the official `@tavily/core` SDK.

The API key is **always** read from `process.env.TAVILY_API_KEY` and never
hardcoded.

## Prerequisites

```bash
node --version      # must be 18 or newer for global fetch / AbortController
export TAVILY_API_KEY="tvly-your-real-key-here"
```

All examples below use ES modules. Either name your files `*.mjs`, or add
`"type": "module"` to your `package.json`.

---

## 1. A reusable retry + timeout wrapper (AbortController)

This is the core building block. It performs a POST, enforces a timeout with
`AbortController`, retries on `429`/`5xx` with exponential backoff + jitter, and
throws a structured error for `401`/`422`.

```js
// tavily.mjs
const BASE_URL = "https://api.tavily.com";

/**
 * A typed-ish error carrying the HTTP status and parsed body.
 */
export class TavilyError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = "TavilyError";
    this.status = status;
    this.body = body;
  }
}

function getApiKey() {
  const key = process.env.TAVILY_API_KEY;
  if (!key) {
    throw new TavilyError(
      "Missing TAVILY_API_KEY environment variable.",
      { status: 0 }
    );
  }
  return key;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Low-level POST helper with timeout + retry/backoff.
 *
 * @param {string} path   e.g. "/search"
 * @param {object} payload JSON body
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=30000]
 * @param {number} [opts.maxRetries=4]
 * @returns {Promise<object>} parsed JSON response
 */
export async function tavilyPost(path, payload, opts = {}) {
  const { timeoutMs = 30_000, maxRetries = 4 } = opts;
  const apiKey = getApiKey();

  let attempt = 0;
  // We will retry up to maxRetries times after the first attempt.
  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res;
    try {
      res = await fetch(`${BASE_URL}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      // Network failure or timeout (AbortError). Treat as retryable.
      const isAbort = err.name === "AbortError";
      if (attempt < maxRetries) {
        await backoff(attempt++);
        continue;
      }
      throw new TavilyError(
        isAbort
          ? `Request timed out after ${timeoutMs}ms`
          : `Network error: ${err.message}`,
        { status: 0 }
      );
    } finally {
      clearTimeout(timer);
    }

    // Parse the JSON body once (works for both success and error shapes).
    let body = null;
    const text = await res.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { raw: text };
      }
    }

    if (res.ok) {
      return body;
    }

    // Retryable status codes: 429 (rate limit / credits) and any 5xx.
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      // Respect Retry-After header if present.
      const retryAfter = Number(res.headers.get("retry-after"));
      if (Number.isFinite(retryAfter) && retryAfter > 0) {
        await sleep(retryAfter * 1000);
      } else {
        await backoff(attempt);
      }
      attempt++;
      continue;
    }

    // Non-retryable (401, 422, ...) or out of retries: throw structured error.
    throw new TavilyError(describeError(res.status, body), {
      status: res.status,
      body,
    });
  }
}

function backoff(attempt) {
  // Exponential backoff with full jitter: base 500ms, cap 8s.
  const base = Math.min(8000, 500 * 2 ** attempt);
  const jittered = Math.random() * base;
  return sleep(jittered);
}

function describeError(status, body) {
  if (status === 401) {
    const msg = body?.detail?.error ?? "Unauthorized";
    return `401 Unauthorized: ${msg}`;
  }
  if (status === 422) {
    // detail is an array of validation issues.
    const issues = Array.isArray(body?.detail)
      ? body.detail.map((d) => `${d.loc?.join(".")}: ${d.msg}`).join("; ")
      : "validation error";
    return `422 Unprocessable Entity: ${issues}`;
  }
  if (status === 429) return "429 Too Many Requests: rate limited or out of credits";
  return `Tavily request failed with HTTP ${status}`;
}
```

---

## 2. A reusable `search` function

```js
// search.mjs
import { tavilyPost } from "./tavily.mjs";

/**
 * @param {string} query
 * @param {object} [options]  passthrough Tavily search options
 * @returns {Promise<{answer: string|null, results: Array, request_id: string}>}
 */
export async function search(query, options = {}) {
  if (!query || typeof query !== "string") {
    throw new Error("search(query): query must be a non-empty string");
  }
  return tavilyPost("/search", {
    query,
    search_depth: "basic",
    max_results: 5,
    include_answer: true,
    ...options,
  });
}

// --- demo ---
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const data = await search("What is retrieval augmented generation?", {
      search_depth: "advanced",
      max_results: 6,
    });
    console.log("Answer:\n", data.answer, "\n");
    console.log("Sources:");
    for (const r of data.results) {
      console.log(`  - ${r.title} (${r.score})\n    ${r.url}`);
    }
  } catch (err) {
    console.error(`[${err.name}] ${err.message}`);
    if (err.status === 401) console.error("Check your TAVILY_API_KEY.");
    process.exitCode = 1;
  }
}
```

Run it:

```bash
node search.mjs
```

---

## 3. A reusable `extract` function

```js
// extract.mjs
import { tavilyPost } from "./tavily.mjs";

/**
 * @param {string[]} urls
 * @param {"basic"|"advanced"} [depth="basic"]
 */
export async function extract(urls, depth = "basic") {
  if (!Array.isArray(urls) || urls.length === 0) {
    throw new Error("extract(urls): urls must be a non-empty array");
  }
  return tavilyPost("/extract", {
    urls,
    extract_depth: depth,
  });
}

// --- demo ---
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const data = await extract([
      "https://en.wikipedia.org/wiki/Web_search_engine",
    ]);
    for (const r of data.results) {
      console.log(`# ${r.title}\n${r.url}\n`);
      console.log(r.raw_content.slice(0, 500), "...\n");
    }
    if (data.failed_results?.length) {
      console.warn("Failed URLs:", data.failed_results);
    }
  } catch (err) {
    console.error(`[${err.name}] ${err.message}`);
    process.exitCode = 1;
  }
}
```

---

## 4. Handling 401 / 422 / 429 explicitly

The wrapper already throws a `TavilyError` with `.status` and `.body`. Branch on
the status where you call it:

```js
import { search, } from "./search.mjs";
import { TavilyError } from "./tavily.mjs";

try {
  const data = await search(""); // empty query -> server 422
  console.log(data.answer);
} catch (err) {
  if (err instanceof TavilyError) {
    switch (err.status) {
      case 401:
        console.error("Auth failed. Set a valid TAVILY_API_KEY.");
        break;
      case 422:
        // err.body.detail is the validation array
        console.error("Bad request:", err.body?.detail);
        break;
      case 429:
        console.error("Rate limited / out of credits. Slow down or top up.");
        break;
      default:
        console.error("Tavily error:", err.message);
    }
  } else {
    throw err; // unexpected
  }
}
```

---

## 5. Using the official `@tavily/core` SDK

The SDK handles auth and request shaping for you. It is the simplest path when
you do not need custom retry logic.

```bash
npm install @tavily/core
```

```js
// sdk.mjs
import { tavily } from "@tavily/core";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });

async function main() {
  // Search
  const res = await client.search("What is the Tavily API?", {
    maxResults: 5,
    includeAnswer: true,
    searchDepth: "advanced",
  });
  console.log("Answer:", res.answer);
  res.results.forEach((r) => console.log("-", r.title, r.url));

  // Extract
  const ex = await client.extract([
    "https://en.wikipedia.org/wiki/Web_search_engine",
  ]);
  console.log("Extracted:", ex.results.map((r) => r.title));
}

main().catch((err) => {
  console.error("SDK error:", err);
  process.exitCode = 1;
});
```

```bash
node sdk.mjs
```

> The SDK also exposes `client.crawl(...)` and `client.map(...)`.
> Verification needed: confirm the SDK option names for crawl/map with
> https://docs.tavily.com

---

Next: [TypeScript examples](03-typescript-examples.md) for a fully typed
wrapper.
