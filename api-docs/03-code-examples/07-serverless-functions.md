# Tavily API — Serverless Function Proxies

Three ready-to-deploy implementations of a Tavily search proxy. Each one:

- reads `TAVILY_API_KEY` from the platform's environment / secrets store,
- validates input,
- calls Tavily with a timeout,
- handles `401` / `422` / `429` and network errors,
- sets CORS headers,
- returns clean JSON.

> ## Why serverless for a Tavily proxy?
> A proxy is stateless and short-lived — a perfect fit for serverless. The key
> lives in the platform's encrypted env/secret store, never in client code.
> See the [Express backend](05-node-express-backend.md) for the same idea on a
> long-running server, and the [React example](06-react-frontend-example.md) for
> why a proxy is mandatory.

### Cold-start & timeout considerations (read first)

- **Cold starts.** The first request after idle pays init latency (tens to a few
  hundred ms). Tavily `advanced` searches can take a few seconds, so keep your
  platform's function timeout comfortably above your upstream timeout.
- **Function timeout vs upstream timeout.** Always set your `AbortController`
  timeout *below* the platform's hard function timeout, or the platform kills the
  function before you can return a clean error. Defaults below:
  - Vercel Hobby functions: ~10s (configurable on paid plans).
  - Cloudflare Workers: 30s wall clock for the request (CPU time is separate/limited).
  - AWS Lambda: default 3s — **raise it** (e.g. to 30s) for advanced searches.
- **No shared memory.** In-memory caches do not persist reliably across cold
  starts or instances. For caching across invocations use a managed store
  (Vercel KV, Cloudflare KV, DynamoDB/ElastiCache).

---

## 1. Vercel / Next.js Route Handler (App Router)

File: `app/api/search/route.ts`

```ts
// app/api/search/route.ts
import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge"; // or "nodejs"; edge has faster cold starts
// On paid plans you can extend the limit, e.g.: export const maxDuration = 30;

const TAVILY_BASE = "https://api.tavily.com";

const CORS = {
  "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN ?? "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) {
    return json({ error: "Server misconfigured." }, 500);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const query = (body as { query?: unknown })?.query;
  if (typeof query !== "string" || query.trim() === "") {
    return json({ error: "Field 'query' is required." }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9_000); // < function limit

  try {
    const upstream = await fetch(`${TAVILY_BASE}/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: query.trim(),
        search_depth: "basic",
        max_results: 5,
        include_answer: true,
      }),
      signal: controller.signal,
    });

    const data = await upstream.json().catch(() => null);

    if (!upstream.ok) {
      // 401 -> hide as 500; 422/429 -> forward sanitized.
      const status = upstream.status === 401 ? 500 : upstream.status;
      return json({ error: summarize(upstream.status) }, status);
    }
    return json(data, 200);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return json({ error: isAbort ? "Upstream timeout." : "Upstream error." },
      isAbort ? 504 : 502);
  } finally {
    clearTimeout(timer);
  }
}

function json(payload: unknown, status: number) {
  return NextResponse.json(payload, { status, headers: CORS });
}

function summarize(status: number): string {
  if (status === 401) return "Server misconfigured (auth).";
  if (status === 422) return "Invalid request parameters.";
  if (status === 429) return "Rate limited upstream. Try again shortly.";
  return "Upstream request failed.";
}
```

Set the secret:

```bash
vercel env add TAVILY_API_KEY
# choose Production/Preview/Development as needed
```

---

## 2. Cloudflare Worker

File: `src/index.ts`. The key is a Worker **secret** (`env.TAVILY_API_KEY`), not
a hardcoded value.

```ts
// src/index.ts
export interface Env {
  TAVILY_API_KEY: string;
  ALLOWED_ORIGIN?: string;
}

const TAVILY_BASE = "https://api.tavily.com";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN ?? "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return reply({ error: "Method not allowed." }, 405, cors);
    }
    if (!env.TAVILY_API_KEY) {
      return reply({ error: "Server misconfigured." }, 500, cors);
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return reply({ error: "Invalid JSON body." }, 400, cors);
    }

    const query = body?.query;
    if (typeof query !== "string" || query.trim() === "") {
      return reply({ error: "Field 'query' is required." }, 400, cors);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);

    try {
      const upstream = await fetch(`${TAVILY_BASE}/search`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TAVILY_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: query.trim(),
          search_depth: "basic",
          max_results: 5,
          include_answer: true,
        }),
        signal: controller.signal,
      });

      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        const status = upstream.status === 401 ? 500 : upstream.status;
        return reply({ error: summarize(upstream.status) }, status, cors);
      }
      return reply(data, 200, cors);
    } catch (err) {
      const isAbort = (err as Error)?.name === "AbortError";
      return reply({ error: isAbort ? "Upstream timeout." : "Upstream error." },
        isAbort ? 504 : 502, cors);
    } finally {
      clearTimeout(timer);
    }
  },
};

function reply(payload: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

function summarize(status: number): string {
  if (status === 401) return "Server misconfigured (auth).";
  if (status === 422) return "Invalid request parameters.";
  if (status === 429) return "Rate limited upstream. Try again shortly.";
  return "Upstream request failed.";
}
```

`wrangler.toml`:

```toml
name = "tavily-proxy"
main = "src/index.ts"
compatibility_date = "2024-09-23"
```

Deploy and set the secret (never put it in `wrangler.toml`):

```bash
npx wrangler secret put TAVILY_API_KEY
npx wrangler deploy
```

---

## 3. AWS Lambda handler (Node.js 20 runtime)

File: `index.mjs`. Works with a Lambda Function URL or API Gateway (payload
format v2). The key comes from the function's environment variables (ideally
sourced from Secrets Manager / SSM at deploy time).

```js
// index.mjs
const TAVILY_BASE = "https://api.tavily.com";

const CORS = {
  "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
};

export const handler = async (event) => {
  const method =
    event?.requestContext?.http?.method || event?.httpMethod || "POST";

  if (method === "OPTIONS") {
    return { statusCode: 204, headers: CORS, body: "" };
  }

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return resp(500, { error: "Server misconfigured." });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return resp(400, { error: "Invalid JSON body." });
  }

  const query = body?.query;
  if (typeof query !== "string" || query.trim() === "") {
    return resp(400, { error: "Field 'query' is required." });
  }

  // Keep this below the configured Lambda timeout (raise it to ~30s!).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);

  try {
    const upstream = await fetch(`${TAVILY_BASE}/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: query.trim(),
        search_depth: "basic",
        max_results: 5,
        include_answer: true,
      }),
      signal: controller.signal,
    });

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const status = upstream.status === 401 ? 500 : upstream.status;
      return resp(status, { error: summarize(upstream.status) });
    }
    return resp(200, data);
  } catch (err) {
    const isAbort = err?.name === "AbortError";
    return resp(isAbort ? 504 : 502, {
      error: isAbort ? "Upstream timeout." : "Upstream error.",
    });
  } finally {
    clearTimeout(timer);
  }
};

function resp(statusCode, payload) {
  return { statusCode, headers: CORS, body: JSON.stringify(payload) };
}

function summarize(status) {
  if (status === 401) return "Server misconfigured (auth).";
  if (status === 422) return "Invalid request parameters.";
  if (status === 429) return "Rate limited upstream. Try again shortly.";
  return "Upstream request failed.";
}
```

Deploy notes:

```bash
# Node 20 has global fetch. Set runtime to nodejs20.x.
# IMPORTANT: raise the timeout above the default 3s.
aws lambda update-function-configuration \
  --function-name tavily-proxy \
  --timeout 30

# Provide the key via environment variable (sourced from a secret).
aws lambda update-function-configuration \
  --function-name tavily-proxy \
  --environment "Variables={TAVILY_API_KEY=tvly-...,ALLOWED_ORIGIN=https://yourapp.com}"
```

> For stronger secret hygiene, store the key in AWS Secrets Manager / SSM
> Parameter Store and load it at cold start instead of a plain env var.

---

## Summary

| Platform           | Key source                  | Default timeout | Notes                          |
|--------------------|-----------------------------|-----------------|--------------------------------|
| Vercel / Next.js   | `process.env` (Vercel env)  | ~10s (Hobby)    | `maxDuration` on paid plans    |
| Cloudflare Worker  | `env.TAVILY_API_KEY` secret | ~30s wall clock | Set via `wrangler secret put`  |
| AWS Lambda         | env var (ideally Secrets)   | 3s — raise it   | Node 20 for global `fetch`     |

All three keep the key server-side and return sanitized errors, mirroring the
[Express backend](05-node-express-backend.md).
