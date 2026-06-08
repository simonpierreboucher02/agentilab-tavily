# Tavily API — Node.js / Express Backend Proxy

A complete, production-shaped Express server that **proxies** the Tavily API. The
client (browser, mobile app) talks to *your* server, and your server holds the
secret key. This keeps `TAVILY_API_KEY` off the client entirely.

It exposes:

- `POST /api/search` — proxies Tavily `/search`
- `POST /api/extract` — proxies Tavily `/extract`
- `GET /healthz` — liveness check

Features: input validation, per-IP rate limiting, in-memory response caching,
upstream retry/timeout, and clean JSON error responses.

---

## 1. Project setup

```
tavily-proxy/
├── package.json
├── .env                 (never commit this)
└── server.mjs
```

`package.json`:

```json
{
  "name": "tavily-proxy",
  "version": "1.0.0",
  "type": "module",
  "private": true,
  "scripts": {
    "start": "node server.mjs",
    "dev": "node --watch server.mjs"
  },
  "dependencies": {
    "express": "^4.19.2",
    "express-rate-limit": "^7.4.0",
    "cors": "^2.8.5"
  }
}
```

`.env` (loaded via Node's built-in `--env-file`, no dependency needed):

```bash
TAVILY_API_KEY=tvly-your-real-key-here
PORT=8787
ALLOWED_ORIGIN=http://localhost:5173
```

Install:

```bash
npm install
```

---

## 2. `server.mjs`

```js
// server.mjs  — run with: node --env-file=.env server.mjs
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";

const TAVILY_BASE = "https://api.tavily.com";
const PORT = Number(process.env.PORT) || 8787;
const API_KEY = process.env.TAVILY_API_KEY;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

if (!API_KEY) {
  console.error("FATAL: TAVILY_API_KEY is not set.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "256kb" }));
app.use(cors({ origin: ALLOWED_ORIGIN }));

// ---- Rate limiting: 30 requests / minute / IP ----
const limiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, slow down." },
});
app.use("/api/", limiter);

// ---- Tiny in-memory TTL cache ----
const CACHE_TTL_MS = 5 * 60_000; // 5 minutes
const cache = new Map(); // key -> { expires, value }

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}
function cacheSet(key, value) {
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  // Cheap eviction to bound memory.
  if (cache.size > 1000) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

// ---- Upstream call with timeout + retry ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callTavily(path, payload, { timeoutMs = 30_000, maxRetries = 3 } = {}) {
  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(`${TAVILY_BASE}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (attempt < maxRetries) {
        await sleep(Math.min(8000, 500 * 2 ** attempt) * Math.random());
        attempt++;
        continue;
      }
      const isAbort = err.name === "AbortError";
      throw new UpstreamError(isAbort ? 504 : 502,
        isAbort ? "Upstream timeout" : "Upstream network error");
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }

    if (res.ok) return body;

    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000
        : Math.min(8000, 500 * 2 ** attempt) * Math.random());
      attempt++;
      continue;
    }
    // Surface a sanitized upstream error to the client.
    throw new UpstreamError(res.status, summarize(res.status, body), body);
  }
}

class UpstreamError extends Error {
  constructor(status, message, body = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function summarize(status, body) {
  if (status === 401) return "Server is misconfigured (auth failed upstream).";
  if (status === 422) return "Invalid request parameters.";
  if (status === 429) return "Upstream rate limit reached. Try again shortly.";
  return "Upstream request failed.";
}

// ---- Validation helpers ----
function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

// ---- Routes ----
app.get("/healthz", (_req, res) => res.json({ ok: true }));

app.post("/api/search", async (req, res) => {
  const { query, options } = req.body ?? {};
  if (typeof query !== "string" || query.trim() === "") {
    return badRequest(res, "Field 'query' is required and must be a non-empty string.");
  }

  // Whitelist forwarded options to avoid passing arbitrary fields upstream.
  const safe = pickOptions(options);
  const payload = {
    query: query.trim(),
    search_depth: "basic",
    max_results: 5,
    include_answer: true,
    ...safe,
  };

  const cacheKey = "search:" + JSON.stringify(payload);
  const cached = cacheGet(cacheKey);
  if (cached) return res.json({ cached: true, ...cached });

  try {
    const data = await callTavily("/search", payload);
    cacheSet(cacheKey, data);
    res.json({ cached: false, ...data });
  } catch (err) {
    handleUpstream(res, err);
  }
});

app.post("/api/extract", async (req, res) => {
  const { urls, extract_depth } = req.body ?? {};
  if (!Array.isArray(urls) || urls.length === 0) {
    return badRequest(res, "Field 'urls' is required and must be a non-empty array.");
  }
  if (urls.length > 20) {
    return badRequest(res, "Too many URLs (max 20).");
  }
  if (!urls.every((u) => typeof u === "string" && /^https?:\/\//.test(u))) {
    return badRequest(res, "Each URL must be a valid http(s) string.");
  }

  const payload = {
    urls,
    extract_depth: extract_depth === "advanced" ? "advanced" : "basic",
  };
  const cacheKey = "extract:" + JSON.stringify(payload);
  const cached = cacheGet(cacheKey);
  if (cached) return res.json({ cached: true, ...cached });

  try {
    const data = await callTavily("/extract", payload);
    cacheSet(cacheKey, data);
    res.json({ cached: false, ...data });
  } catch (err) {
    handleUpstream(res, err);
  }
});

function pickOptions(options) {
  if (!options || typeof options !== "object") return {};
  const out = {};
  const allowed = {
    search_depth: (v) => v === "basic" || v === "advanced",
    topic: (v) => v === "general" || v === "news",
    days: (v) => Number.isInteger(v) && v > 0 && v <= 365,
    max_results: (v) => Number.isInteger(v) && v > 0 && v <= 20,
    include_answer: (v) => typeof v === "boolean",
    include_images: (v) => typeof v === "boolean",
    include_domains: (v) => Array.isArray(v),
    exclude_domains: (v) => Array.isArray(v),
  };
  for (const [k, valid] of Object.entries(allowed)) {
    if (k in options && valid(options[k])) out[k] = options[k];
  }
  return out;
}

function handleUpstream(res, err) {
  if (err instanceof UpstreamError) {
    // Never leak the raw upstream body for auth errors.
    const status = err.status === 401 ? 500 : err.status;
    return res.status(status).json({ error: err.message });
  }
  console.error("Unexpected error:", err);
  res.status(500).json({ error: "Internal server error." });
}

// ---- JSON body parse errors etc. ----
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body." });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error." });
});

app.listen(PORT, () => {
  console.log(`Tavily proxy listening on http://localhost:${PORT}`);
});
```

---

## 3. Run it

```bash
node --env-file=.env server.mjs
# or: npm start  (after adding --env-file to the start script if desired)
```

Test with curl:

```bash
# Search
curl -sS http://localhost:8787/api/search \
  -H "Content-Type: application/json" \
  -d '{"query":"What is the Tavily API?","options":{"max_results":3}}' | jq

# Extract
curl -sS http://localhost:8787/api/extract \
  -H "Content-Type: application/json" \
  -d '{"urls":["https://en.wikipedia.org/wiki/Web_search_engine"]}' | jq

# Validation error (missing query) -> 400
curl -sS -w '\nHTTP %{http_code}\n' http://localhost:8787/api/search \
  -H "Content-Type: application/json" -d '{}'
```

---

## 4. Notes

- The cache is **in-memory** and per-process. For multiple instances use Redis
  or a shared cache and keep cache keys identical to the ones above.
- Rate limiting here is per-IP and per-process. Behind multiple instances use
  `express-rate-limit` with a shared store (e.g. `rate-limit-redis`).
- Auth (`401`) from upstream is downgraded to a generic `500` so clients never
  learn that the server's own key is invalid.

This backend is what the [React frontend example](06-react-frontend-example.md)
calls — the browser never sees the Tavily key.
