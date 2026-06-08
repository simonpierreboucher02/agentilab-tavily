# MCP Server Integration: A Tavily MCP Server

This is the in-depth guide to wrapping the Tavily API in a **Model Context Protocol (MCP)** server. An MCP server exposes Tavily's capabilities as standardized tools that any MCP-compatible client (Claude Desktop, IDE assistants, custom agents) can discover and call — without each client needing to know anything about Tavily's HTTP API or hold a Tavily key directly.

This document covers the server's purpose, the full tool catalog (`tavily_search`, `tavily_extract`, `tavily_crawl`, `tavily_map`) with input/output schemas, validation and error formats, authentication and environment setup, a **complete TypeScript server** using `@modelcontextprotocol/sdk` over stdio, client configuration (Claude Desktop), the official `tavily-mcp` alternative, limitations, and security notes.

Tavily endpoints used: `POST /search`, `POST /extract`, `POST /crawl` (beta), `POST /map` (beta) at `https://api.tavily.com`, authenticated with `Authorization: Bearer <TAVILY_API_KEY>`.

---

## 1. Why an MCP Server for Tavily?

- **Decoupling**: clients call abstract tools (`tavily_search`) and never embed Tavily's request/response shapes.
- **Single point of control**: the Tavily key, rate limiting, caching, domain policies, and cost guards live in one place.
- **Reusability**: one server serves many clients/agents over a standard protocol.
- **Discoverability**: MCP's `tools/list` lets clients learn the catalog, schemas, and descriptions at runtime.

```mermaid
flowchart LR
    subgraph Clients
      CD[Claude Desktop]
      IDE[IDE Assistant]
      AG[Custom Agent]
    end
    CD -->|MCP stdio| SRV
    IDE -->|MCP stdio| SRV
    AG -->|MCP stdio| SRV
    subgraph SRV[Tavily MCP Server]
      LIST["tools/list"]
      CALL["tools/call"]
      VAL[Validate input]
      MAP[Map to Tavily request]
      FMT[Format output]
    end
    CALL --> VAL --> MAP --> HTTP
    HTTP -->|"Bearer TAVILY_API_KEY"| TAV[(Tavily API)]
    TAV --> FMT
```

---

## 2. Transport and Lifecycle

This server uses the **stdio transport**: the client launches the server as a subprocess and exchanges JSON-RPC messages over stdin/stdout. The lifecycle:

1. Client spawns the server process with `TAVILY_API_KEY` in its environment.
2. MCP `initialize` handshake negotiates protocol version and capabilities.
3. Client calls `tools/list`; server returns the four tool definitions.
4. When the model decides to use a tool, the client sends `tools/call` with `name` and `arguments`.
5. Server validates, calls Tavily, and returns a result (content blocks) or an error.
6. Repeat for the session; process exits when the client disconnects.

> **stdout is sacred on stdio transport.** Only JSON-RPC may go to stdout. All logging must go to **stderr**, or you will corrupt the protocol stream.

---

## 3. Tool Catalog

### 3.1 `tavily_search`

**Description**: Search the live web for current, factual information. Returns ranked results with titles, URLs, snippets, and relevance scores (0–1).

**Input schema**

```json
{
  "type": "object",
  "properties": {
    "query": { "type": "string", "description": "Focused natural-language search query." },
    "search_depth": { "type": "string", "enum": ["basic", "advanced"], "default": "basic" },
    "topic": { "type": "string", "enum": ["general", "news"], "default": "general" },
    "max_results": { "type": "integer", "minimum": 1, "maximum": 20, "default": 5 },
    "include_answer": { "type": "boolean", "default": false },
    "time_range": { "type": "string", "enum": ["day", "week", "month", "year"] },
    "include_domains": { "type": "array", "items": { "type": "string" } },
    "exclude_domains": { "type": "array", "items": { "type": "string" } }
  },
  "required": ["query"],
  "additionalProperties": false
}
```

**Output schema** (the JSON embedded in the text content block)

```json
{
  "type": "object",
  "properties": {
    "request_id": { "type": "string" },
    "answer": { "type": ["string", "null"] },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "n": { "type": "integer" },
          "title": { "type": "string" },
          "url": { "type": "string" },
          "score": { "type": "number" },
          "snippet": { "type": "string" }
        }
      }
    }
  }
}
```

**Example call** → `{"query": "Tavily API pricing", "max_results": 3}`
**Common errors**: missing `query` (validation), `401` invalid key, `429` rate limit.

### 3.2 `tavily_extract`

**Description**: Fetch the full cleaned text content of one or more specific URLs.

**Input schema**

```json
{
  "type": "object",
  "properties": {
    "urls": {
      "oneOf": [
        { "type": "string" },
        { "type": "array", "items": { "type": "string" } }
      ],
      "description": "A single URL or list of URLs to extract."
    },
    "extract_depth": { "type": "string", "enum": ["basic", "advanced"], "default": "basic" },
    "format": { "type": "string", "enum": ["markdown", "text"], "default": "markdown" }
  },
  "required": ["urls"],
  "additionalProperties": false
}
```

**Output schema**

```json
{
  "type": "object",
  "properties": {
    "request_id": { "type": "string" },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "url": { "type": "string" },
          "title": { "type": "string" },
          "raw_content": { "type": "string" }
        }
      }
    },
    "failed_results": { "type": "array" }
  }
}
```

> Verification needed: accepted values of `format` for `/extract` — confirm with https://docs.tavily.com.

### 3.3 `tavily_crawl` (beta)

**Description**: Crawl a site starting from a base URL, following links to a bounded depth, and return extracted content for discovered pages.

**Input schema**

```json
{
  "type": "object",
  "properties": {
    "url": { "type": "string", "description": "Base URL to start crawling from." },
    "max_depth": { "type": "integer", "minimum": 1, "maximum": 3, "default": 1,
      "description": "How many link hops to follow from the base URL." },
    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20,
      "description": "Maximum number of pages to return." },
    "instructions": { "type": "string",
      "description": "Optional natural-language guidance on what content to prioritize." }
  },
  "required": ["url"],
  "additionalProperties": false
}
```

**Output schema**

```json
{
  "type": "object",
  "properties": {
    "request_id": { "type": "string" },
    "base_url": { "type": "string" },
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "url": { "type": "string" },
          "raw_content": { "type": "string" }
        }
      }
    }
  }
}
```

> Verification needed: `/crawl` is beta — exact parameter names (`max_depth`, `limit`, `instructions`) and response shape may change. Confirm with https://docs.tavily.com.

### 3.4 `tavily_map` (beta)

**Description**: Map the link structure of a site from a base URL, returning discovered URLs without extracting full content. Useful to plan a crawl or build a site index.

**Input schema**

```json
{
  "type": "object",
  "properties": {
    "url": { "type": "string", "description": "Base URL to map." },
    "max_depth": { "type": "integer", "minimum": 1, "maximum": 3, "default": 1 },
    "limit": { "type": "integer", "minimum": 1, "maximum": 500, "default": 50 }
  },
  "required": ["url"],
  "additionalProperties": false
}
```

**Output schema**

```json
{
  "type": "object",
  "properties": {
    "request_id": { "type": "string" },
    "base_url": { "type": "string" },
    "results": { "type": "array", "items": { "type": "string" } }
  }
}
```

> Verification needed: `/map` is beta — parameters and response shape may change. Confirm with https://docs.tavily.com.

---

## 4. Input Validation, Output Format, Error Format

**Validation** happens before any Tavily call. Reject:

- missing required fields (`query`, `urls`, `url`),
- wrong types,
- out-of-range numbers (`max_results`, `max_depth`, `limit`),
- unknown enum values.

**Output format**: each successful `tools/call` returns a `content` array with a single `text` block whose text is the pretty-printed JSON matching the output schema above. This keeps results machine-parseable while remaining readable to the model. URLs are always preserved so the model can cite them.

**Error format**: failures return `isError: true` with a human/model-readable text block:

```json
{
  "content": [{ "type": "text", "text": "ERROR (rate_limited): Tavily rate limit exceeded; retry after backoff." }],
  "isError": true
}
```

Returning `isError` (rather than throwing) lets the model see the failure and adapt.

---

## 5. Authentication & Environment

- The server reads `TAVILY_API_KEY` from its **process environment**. It is never passed by the client in tool arguments and never logged.
- The client (e.g. Claude Desktop) injects the key into the server's environment when it spawns the process.
- Fail fast: if `TAVILY_API_KEY` is unset at startup, log to stderr and exit non-zero.

```bash
export TAVILY_API_KEY="tvly-..."   # from your secret manager, not source control
```

---

## 6. Complete TypeScript MCP Server

Project layout:

```
tavily-mcp-server/
  package.json
  tsconfig.json
  src/
    index.ts
```

`package.json`:

```json
{
  "name": "tavily-mcp-server",
  "version": "1.0.0",
  "type": "module",
  "bin": { "tavily-mcp-server": "dist/index.js" },
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "tsc --watch"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "@types/node": "^20.0.0"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*"]
}
```

`src/index.ts`:

```ts
#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

const TAVILY_BASE = "https://api.tavily.com";

const API_KEY = process.env.TAVILY_API_KEY;
if (!API_KEY) {
  // Logs MUST go to stderr; stdout is reserved for the JSON-RPC stream.
  console.error("FATAL: TAVILY_API_KEY environment variable is not set.");
  process.exit(1);
}

// ---------- Tool definitions ----------

const TOOLS: Tool[] = [
  {
    name: "tavily_search",
    description:
      "Search the live web for current, factual information. Returns ranked results with titles, URLs, snippets, and relevance scores (0-1). Use for recent events, prices, docs, or anything post-training-cutoff. Cite the URLs you use.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Focused search query." },
        search_depth: { type: "string", enum: ["basic", "advanced"] },
        topic: { type: "string", enum: ["general", "news"] },
        max_results: { type: "integer", minimum: 1, maximum: 20 },
        include_answer: { type: "boolean" },
        time_range: { type: "string", enum: ["day", "week", "month", "year"] },
        include_domains: { type: "array", items: { type: "string" } },
        exclude_domains: { type: "array", items: { type: "string" } },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "tavily_extract",
    description:
      "Fetch the full cleaned text content of one or more specific URLs (usually URLs found via tavily_search).",
    inputSchema: {
      type: "object",
      properties: {
        urls: {
          oneOf: [
            { type: "string" },
            { type: "array", items: { type: "string" } },
          ],
        },
        extract_depth: { type: "string", enum: ["basic", "advanced"] },
        format: { type: "string", enum: ["markdown", "text"] },
      },
      required: ["urls"],
      additionalProperties: false,
    },
  },
  {
    name: "tavily_crawl",
    description:
      "(Beta) Crawl a website starting from a base URL, following links to a bounded depth, returning extracted page content.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        max_depth: { type: "integer", minimum: 1, maximum: 3 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        instructions: { type: "string" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "tavily_map",
    description:
      "(Beta) Map the link structure of a site from a base URL, returning discovered URLs without extracting content.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        max_depth: { type: "integer", minimum: 1, maximum: 3 },
        limit: { type: "integer", minimum: 1, maximum: 500 },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
];

// ---------- Tavily HTTP helper ----------

async function tavily(path: string, body: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${TAVILY_BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (res.status === 401) throw new TavilyError("auth_error", "Invalid Tavily API key.");
  if (res.status === 429) throw new TavilyError("rate_limited", "Tavily rate limit exceeded; back off and retry.");
  if (!res.ok) {
    const text = await res.text();
    throw new TavilyError("tavily_error", `HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

class TavilyError extends Error {
  constructor(public type: string, message: string) {
    super(message);
  }
}

function fail(type: string, message: string) {
  return { content: [{ type: "text", text: `ERROR (${type}): ${message}` }], isError: true };
}

function ok(payload: unknown) {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

// ---------- Tool handlers ----------

async function handleSearch(args: any) {
  const query = typeof args?.query === "string" ? args.query.trim() : "";
  if (!query) return fail("invalid_arguments", "`query` is required and must be a non-empty string.");
  const max = args.max_results ?? 5;
  if (!Number.isInteger(max) || max < 1 || max > 20)
    return fail("invalid_arguments", "`max_results` must be an integer in [1, 20].");

  const body: Record<string, unknown> = {
    query,
    search_depth: args.search_depth ?? "basic",
    topic: args.topic ?? "general",
    max_results: max,
    include_answer: args.include_answer ?? false,
  };
  for (const k of ["time_range", "include_domains", "exclude_domains"])
    if (args[k] != null) body[k] = args[k];

  const data = await tavily("/search", body);
  return ok({
    request_id: data.request_id,
    answer: data.answer ?? null,
    results: (data.results ?? []).map((r: any, i: number) => ({
      n: i + 1, title: r.title, url: r.url, score: r.score,
      snippet: (r.content ?? "").slice(0, 500),
    })),
  });
}

async function handleExtract(args: any) {
  if (args?.urls == null) return fail("invalid_arguments", "`urls` is required.");
  const body: Record<string, unknown> = {
    urls: args.urls,
    extract_depth: args.extract_depth ?? "basic",
  };
  if (args.format) body.format = args.format;
  const data = await tavily("/extract", body);
  return ok({
    request_id: data.request_id,
    results: (data.results ?? []).map((r: any) => ({
      url: r.url, title: r.title, raw_content: (r.raw_content ?? "").slice(0, 12000),
    })),
    failed_results: data.failed_results ?? [],
  });
}

async function handleCrawl(args: any) {
  if (!args?.url) return fail("invalid_arguments", "`url` is required.");
  const body: Record<string, unknown> = {
    url: args.url,
    max_depth: args.max_depth ?? 1,
    limit: args.limit ?? 20,
  };
  if (args.instructions) body.instructions = args.instructions;
  const data = await tavily("/crawl", body);
  return ok({
    request_id: data.request_id,
    base_url: data.base_url ?? args.url,
    results: (data.results ?? []).map((r: any) => ({
      url: r.url, raw_content: (r.raw_content ?? "").slice(0, 8000),
    })),
  });
}

async function handleMap(args: any) {
  if (!args?.url) return fail("invalid_arguments", "`url` is required.");
  const body: Record<string, unknown> = {
    url: args.url,
    max_depth: args.max_depth ?? 1,
    limit: args.limit ?? 50,
  };
  const data = await tavily("/map", body);
  return ok({
    request_id: data.request_id,
    base_url: data.base_url ?? args.url,
    results: data.results ?? [],
  });
}

const HANDLERS: Record<string, (a: any) => Promise<any>> = {
  tavily_search: handleSearch,
  tavily_extract: handleExtract,
  tavily_crawl: handleCrawl,
  tavily_map: handleMap,
};

// ---------- Wire up the MCP server ----------

const server = new Server(
  { name: "tavily-mcp-server", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const handler = HANDLERS[name];
  if (!handler) return fail("unknown_tool", `No such tool: ${name}`);
  try {
    return await handler(args ?? {});
  } catch (err) {
    if (err instanceof TavilyError) return fail(err.type, err.message);
    return fail("internal_error", err instanceof Error ? err.message : String(err));
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("tavily-mcp-server running on stdio.");
}

main().catch((e) => {
  console.error("Fatal error starting tavily-mcp-server:", e);
  process.exit(1);
});
```

> Verification needed: exact import paths and class names in `@modelcontextprotocol/sdk` evolve across versions. Confirm against the version you install and https://modelcontextprotocol.io.

---

## 7. Local Development Setup

```bash
mkdir tavily-mcp-server && cd tavily-mcp-server
npm init -y
npm i @modelcontextprotocol/sdk
npm i -D typescript @types/node
# add the package.json scripts and tsconfig.json shown above, then:
npm run build
export TAVILY_API_KEY="tvly-..."
npm start   # server waits on stdio
```

To exercise it interactively, use the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

The Inspector lets you list tools and invoke `tools/call` with sample arguments, confirming validation, output format, and error handling before wiring it to a real client.

---

## 8. Using the Server From an AI Agent (Claude Desktop)

Add the server to Claude Desktop's `claude_desktop_config.json`
(macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "tavily": {
      "command": "node",
      "args": ["/absolute/path/to/tavily-mcp-server/dist/index.js"],
      "env": {
        "TAVILY_API_KEY": "tvly-..."
      }
    }
  }
}
```

Restart Claude Desktop. The four `tavily_*` tools become available; Claude will call them when a prompt needs live web data, and you can watch the calls in the tool-use UI.

---

## 9. Official `tavily-mcp` Package (Alternative)

Tavily publishes an **official MCP server** as the npm package `tavily-mcp`. If you do not need custom behavior, you can use it directly instead of building your own:

```json
{
  "mcpServers": {
    "tavily": {
      "command": "npx",
      "args": ["-y", "tavily-mcp"],
      "env": { "TAVILY_API_KEY": "tvly-..." }
    }
  }
}
```

Use the official package when you want the maintained, batteries-included tool set. Build your own (this document) when you need custom validation, caching, domain allowlists, cost guards, additional pre/post-processing, or a non-stdio transport.

> Verification needed: the exact package name, version, and tool set of the official server — confirm with https://docs.tavily.com and the npm registry.

---

## 10. Production Deployment

- **Packaging**: ship the built `dist/` and a pinned `package.json`, or publish to an internal registry. For `npx`-based launch, pin a version.
- **Transport choice**: stdio suits local/desktop clients. For a shared, networked deployment, use a streamable HTTP transport behind authentication instead of stdio.
- **Secrets**: inject `TAVILY_API_KEY` from a secret manager into the process environment; never bake it into images or config committed to source control.
- **Rate limiting & caching**: add a client-side limiter and an in-process query cache (keyed on the full argument object) to control cost and stay under plan QPS.
- **Cost guards**: cap `max_results`, `limit`, `max_depth`; default crawl/extract depth to `basic`.
- **Observability**: log (to stderr) each call's tool name, argument digest, Tavily `request_id`, latency, and outcome.
- **Health**: validate `TAVILY_API_KEY` at startup; optionally do a lightweight `GET /usage` check on boot.

---

## 11. Limitations

- `tavily_crawl` and `tavily_map` are **beta**; their parameters and response shapes may change.
- stdio transport is one server process per client connection; it does not natively fan out to many remote clients.
- The server reflects Tavily plan limits (QPS, monthly credits); it cannot exceed them.
- Tool output is truncated (snippets, `raw_content`) to protect context size; full pages may require a follow-up `tavily_extract`.

---

## 12. Security Notes

- **stdout discipline**: never write non-protocol output to stdout on stdio transport. Logs go to stderr.
- **Key isolation**: the Tavily key lives only in the server's environment, never in tool arguments, responses, or logs.
- **Untrusted content**: returned web content can contain prompt-injection attempts. The server returns it as plain data; downstream agents must treat it as reference material, not instructions.
- **SSRF / scope control for crawl/map**: restrict or allowlist crawlable domains if exposing crawl/map to untrusted users, and bound `max_depth`/`limit` to avoid abuse and runaway cost.
- **Input sanitation**: validate every argument before forwarding; reject unexpected fields (`additionalProperties: false`).
- **Least privilege**: if deploying networked, require client authentication and run the server with minimal OS permissions.
