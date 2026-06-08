# Tavily API — TypeScript Examples

A fully typed Tavily client built on the native `fetch` API, plus typed usage of
the official `@tavily/core` SDK. Includes request/response interfaces, a generic
POST helper, typed error handling, and retry logic.

## Prerequisites

```bash
node --version            # 18+ for global fetch / AbortController
npm install -D typescript @types/node
export TAVILY_API_KEY="tvly-your-real-key-here"
```

Minimal `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ES2022",
    "moduleResolution": "bundler",
    "lib": ["ES2022", "DOM"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist"
  }
}
```

---

## 1. Type definitions

```ts
// types.ts

export type SearchDepth = "basic" | "advanced";
export type ExtractDepth = "basic" | "advanced";
export type Topic = "general" | "news";

/** Request body for POST /search */
export interface SearchRequest {
  query: string;
  search_depth?: SearchDepth;
  topic?: Topic;
  days?: number;
  max_results?: number;
  include_answer?: boolean;
  include_images?: boolean;
  include_raw_content?: boolean;
  include_domains?: string[];
  exclude_domains?: string[];
}

export interface SearchResultItem {
  title: string;
  url: string;
  content: string;
  score: number;
  raw_content: string | null;
}

/** Response body for POST /search */
export interface SearchResponse {
  query: string;
  answer: string | null;
  images: string[];
  results: SearchResultItem[];
  response_time: number;
  request_id: string;
}

/** Request body for POST /extract */
export interface ExtractRequest {
  urls: string[];
  extract_depth?: ExtractDepth;
}

export interface ExtractResultItem {
  url: string;
  title: string;
  raw_content: string;
}

export interface FailedResult {
  url: string;
  error: string;
}

/** Response body for POST /extract */
export interface ExtractResponse {
  results: ExtractResultItem[];
  failed_results: FailedResult[];
  response_time: number;
  request_id: string;
}

/** 401 error body */
export interface AuthErrorBody {
  detail: { error: string };
}

/** 422 validation error body */
export interface ValidationErrorBody {
  detail: Array<{
    type: string;
    loc: (string | number)[];
    msg: string;
    input?: unknown;
  }>;
}
```

> Verification needed: confirm the exact shape of `failed_results[]` entries and
> the `/crawl`, `/map`, `/usage` payloads with https://docs.tavily.com

---

## 2. A typed `TavilyClient` class with a generic POST helper

```ts
// client.ts
import type {
  SearchRequest,
  SearchResponse,
  ExtractRequest,
  ExtractResponse,
} from "./types.js";

const BASE_URL = "https://api.tavily.com";

export interface TavilyClientOptions {
  apiKey?: string;          // defaults to process.env.TAVILY_API_KEY
  timeoutMs?: number;       // per-request timeout, default 30000
  maxRetries?: number;      // retries after first attempt, default 4
  baseUrl?: string;
}

export class TavilyError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.name = "TavilyError";
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class TavilyClient {
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseUrl: string;

  constructor(opts: TavilyClientOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.TAVILY_API_KEY;
    if (!apiKey) {
      throw new TavilyError("Missing TAVILY_API_KEY", 0);
    }
    this.apiKey = apiKey;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 4;
    this.baseUrl = opts.baseUrl ?? BASE_URL;
  }

  /**
   * Generic typed POST. `TReq` is the request body type, `TRes` the response.
   */
  private async post<TReq extends object, TRes>(
    path: string,
    payload: TReq
  ): Promise<TRes> {
    let attempt = 0;
    for (;;) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const isAbort = err instanceof Error && err.name === "AbortError";
        if (attempt < this.maxRetries) {
          await this.backoff(attempt++);
          continue;
        }
        throw new TavilyError(
          isAbort
            ? `Request timed out after ${this.timeoutMs}ms`
            : `Network error: ${(err as Error).message}`,
          0
        );
      } finally {
        clearTimeout(timer);
      }

      const text = await res.text();
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = { raw: text };
        }
      }

      if (res.ok) {
        return body as TRes;
      }

      if (
        (res.status === 429 || res.status >= 500) &&
        attempt < this.maxRetries
      ) {
        const retryAfter = Number(res.headers.get("retry-after"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) {
          await sleep(retryAfter * 1000);
        } else {
          await this.backoff(attempt);
        }
        attempt++;
        continue;
      }

      throw new TavilyError(this.describe(res.status, body), res.status, body);
    }
  }

  private backoff(attempt: number): Promise<void> {
    const base = Math.min(8000, 500 * 2 ** attempt);
    return sleep(Math.random() * base);
  }

  private describe(status: number, body: unknown): string {
    if (status === 401) {
      const b = body as { detail?: { error?: string } } | null;
      return `401 Unauthorized: ${b?.detail?.error ?? "invalid API key"}`;
    }
    if (status === 422) {
      const b = body as { detail?: Array<{ loc: unknown[]; msg: string }> };
      const issues =
        b?.detail?.map((d) => `${d.loc?.join(".")}: ${d.msg}`).join("; ") ??
        "validation error";
      return `422 Unprocessable Entity: ${issues}`;
    }
    if (status === 429) {
      return "429 Too Many Requests: rate limited or out of credits";
    }
    return `Tavily request failed with HTTP ${status}`;
  }

  // ---- Public typed methods ----

  search(query: string, options: Omit<SearchRequest, "query"> = {}) {
    if (!query) throw new TavilyError("query must be non-empty", 0);
    return this.post<SearchRequest, SearchResponse>("/search", {
      query,
      search_depth: "basic",
      max_results: 5,
      include_answer: true,
      ...options,
    });
  }

  extract(urls: string[], extract_depth: "basic" | "advanced" = "basic") {
    if (urls.length === 0) throw new TavilyError("urls must be non-empty", 0);
    return this.post<ExtractRequest, ExtractResponse>("/extract", {
      urls,
      extract_depth,
    });
  }
}
```

---

## 3. Typed error handling in use

```ts
// demo.ts
import { TavilyClient, TavilyError } from "./client.js";
import type { ValidationErrorBody } from "./types.js";

async function main(): Promise<void> {
  const client = new TavilyClient({ timeoutMs: 20_000, maxRetries: 3 });

  try {
    const res = await client.search("What is the Tavily API?", {
      search_depth: "advanced",
      max_results: 6,
    });

    console.log("Answer:", res.answer ?? "(none)");
    res.results.forEach((r) =>
      console.log(`- [${r.score.toFixed(2)}] ${r.title}\n  ${r.url}`)
    );
  } catch (err) {
    if (err instanceof TavilyError) {
      switch (err.status) {
        case 401:
          console.error("Auth failed — check TAVILY_API_KEY.");
          break;
        case 422: {
          const body = err.body as ValidationErrorBody;
          console.error("Validation failed:", body.detail);
          break;
        }
        case 429:
          console.error("Rate limited / out of credits.");
          break;
        default:
          console.error(err.message);
      }
      process.exitCode = 1;
    } else {
      throw err;
    }
  }
}

main();
```

Compile and run:

```bash
npx tsc
node dist/demo.js
```

---

## 4. Using `@tavily/core` SDK with types

The SDK ships its own type declarations.

```bash
npm install @tavily/core
```

```ts
// sdk.ts
import { tavily, type TavilyClient as SdkClient } from "@tavily/core";

const client: SdkClient = tavily({
  apiKey: process.env.TAVILY_API_KEY!,
});

async function run(): Promise<void> {
  const res = await client.search("Explain vector databases", {
    maxResults: 5,
    includeAnswer: true,
    searchDepth: "advanced",
  });
  console.log(res.answer);
  for (const r of res.results) {
    console.log(`${r.title} -> ${r.url}`);
  }

  const ex = await client.extract([
    "https://en.wikipedia.org/wiki/Vector_database",
  ]);
  console.log(ex.results.map((r) => r.title));
}

run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
```

> Verification needed: confirm exported type names (`TavilyClient`, option
> interfaces) for `@tavily/core` with https://docs.tavily.com

---

See also: [Express backend proxy](05-node-express-backend.md) and
[serverless functions](07-serverless-functions.md).
