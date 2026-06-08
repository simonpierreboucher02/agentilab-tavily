# Tavily MCP Server

A [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server, written in TypeScript, that exposes the [Tavily](https://tavily.com) web-search and web-data APIs as a set of callable tools for AI agents and MCP-compatible hosts (Claude Desktop, IDEs, custom clients, etc.).

The server communicates with its host over **stdio** using the MCP protocol and forwards tool calls to `https://api.tavily.com`, authenticated with your Tavily API key.

## What this server does

It turns the Tavily HTTP API into MCP tools that a language model can invoke:

- Run live web searches and get back ranked results (optionally with an AI-generated answer and images).
- Extract clean content from one or more URLs.
- Crawl a site starting from a URL (beta).
- Map the link structure of a site (beta).

The model never sees your API key — the server holds the key, performs the HTTP request, and returns only the API response content.

## MCP server vs. skill — the distinction

This project is an **MCP server**: a running executable that *exposes tools*. When a tool is invoked, the server actually performs the network call to Tavily and returns structured data.

A **skill** (the separate companion project) is *guidance only*: prompt/documentation text that teaches an agent how and when to use these tools. A skill cannot perform a network call; it has no runtime. Use this MCP server when you need the model to *do* something (search, extract, crawl, map); use a skill when you want to *advise* the model on best practices.

| Aspect | MCP server (this project) | Skill (companion) |
|--------|---------------------------|-------------------|
| Form | Executable process over stdio | Markdown/prompt guidance |
| Does work? | Yes — performs Tavily API calls | No — text only |
| Holds the API key? | Yes | No |
| Output | Structured tool results (JSON) | Instructions to the model |

## Supported tools

| Tool | Status | Endpoint | Purpose |
|------|--------|----------|---------|
| `tavily_search` | Stable | `POST /search` | Live web search with ranked results and optional AI answer/images |
| `tavily_extract` | Stable | `POST /extract` | Extract clean content from one or more URLs |
| `tavily_crawl` | Beta | `POST /crawl` | Crawl a site from a starting URL |
| `tavily_map` | Beta | `POST /map` | Map the link/structure graph of a site |

> Verification needed: `crawl` and `map` are beta endpoints — confirm availability and parameter names with https://docs.tavily.com before relying on them in production.

## Installation

```bash
# Get the server files from AgentiLab — no git clone needed.
# Browse all files: https://www.agentilab.ai/apis/tavily/mcp
# Fetch the docs/config directly with curl:
curl -fsSL https://www.agentilab.ai/fetch/tavily/mcp/README.md
curl -fsSL https://www.agentilab.ai/fetch/tavily/mcp/docs/03-tools-reference.md

# Then, in your MCP server project directory, install dependencies:
cd tavily-mcp

# Install dependencies
npm install
```

Requirements: **Node.js >= 18** (for native `fetch`, `AbortController`, and ESM/NodeNext support).

## Environment variables

| Name | Required | Default | Description |
|------|----------|---------|-------------|
| `TAVILY_API_KEY` | Yes | — | Your Tavily API key. Used as `Authorization: Bearer <key>`. |
| `TAVILY_API_BASE_URL` | No | `https://api.tavily.com` | Base URL for the Tavily API. Override for proxies or testing. |
| `TAVILY_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds (enforced via `AbortController`). |
| `TAVILY_MAX_RETRIES` | No | `3` | Maximum retry attempts for retryable failures (429/5xx). |
| `LOG_LEVEL` | No | `info` | Logging verbosity: `debug`, `info`, `warn`, `error`. Logs go to **stderr**. |

Set them in your shell or an `.env`-style mechanism (never commit real keys):

```bash
export TAVILY_API_KEY="your_api_key_here"
export LOG_LEVEL="info"
```

## Local development

Run the server directly from TypeScript with `tsx` (no build step):

```bash
npm run dev
```

This starts the server over stdio. Because the MCP transport is stdio, you typically interact with it through an MCP host or the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) rather than a terminal prompt.

## Build

Compile TypeScript to JavaScript in `dist/`:

```bash
npm run build
```

Output entry point: `dist/index.js`.

## Run

```bash
# Via npm script
npm start

# Or directly
node dist/index.js
```

The server reads `TAVILY_API_KEY` (and the optional vars above) from the environment at startup. It exits with an error on stderr if the required key is missing.

## Claude Desktop configuration

Add the server to your Claude Desktop MCP config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "tavily": {
      "command": "node",
      "args": ["/absolute/path/to/tavily-mcp/dist/index.js"],
      "env": {
        "TAVILY_API_KEY": "your_api_key_here",
        "TAVILY_TIMEOUT_MS": "30000",
        "TAVILY_MAX_RETRIES": "3",
        "LOG_LEVEL": "info"
      }
    }
  }
}
```

During development you may point the host at `tsx` instead:

```json
{
  "mcpServers": {
    "tavily": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/tavily-mcp/src/index.ts"],
      "env": { "TAVILY_API_KEY": "your_api_key_here" }
    }
  }
}
```

After editing the config, fully restart the host so it re-spawns the server.

## Example tool calls

The blocks below show the **arguments** an MCP client passes for each tool and a **representative** result. Actual fields depend on the Tavily API version.

### `tavily_search`

```json
{
  "query": "latest advances in solid-state batteries",
  "search_depth": "advanced",
  "topic": "general",
  "max_results": 5,
  "include_answer": true,
  "include_images": false
}
```

Example output:

```json
{
  "query": "latest advances in solid-state batteries",
  "answer": "Recent solid-state battery advances focus on sulfide and oxide electrolytes ...",
  "results": [
    {
      "title": "Solid-state battery breakthrough",
      "url": "https://example.com/article",
      "content": "Researchers report a new electrolyte that ...",
      "score": 0.94,
      "published_date": "2026-04-18"
    }
  ],
  "response_time": 1.42
}
```

### `tavily_extract`

```json
{
  "urls": ["https://example.com/article", "https://example.com/spec"],
  "extract_depth": "basic",
  "format": "markdown",
  "include_images": false
}
```

Example output:

```json
{
  "results": [
    {
      "url": "https://example.com/article",
      "raw_content": "# Article title\n\nClean extracted body text ..."
    }
  ],
  "failed_results": [],
  "response_time": 0.88
}
```

### `tavily_crawl` (beta)

```json
{
  "url": "https://docs.example.com",
  "max_depth": 2,
  "max_breadth": 20,
  "limit": 50,
  "instructions": "Collect API reference pages",
  "select_paths": ["/api/.*"],
  "exclude_paths": ["/blog/.*"],
  "allow_external": false,
  "extract_depth": "basic"
}
```

Example output:

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    { "url": "https://docs.example.com/api/search", "raw_content": "..." }
  ],
  "response_time": 4.10
}
```

> Verification needed: confirm crawl output field names with https://docs.tavily.com.

### `tavily_map` (beta)

```json
{
  "url": "https://docs.example.com",
  "max_depth": 2,
  "max_breadth": 20,
  "limit": 100,
  "instructions": "Map documentation structure",
  "select_paths": ["/docs/.*"],
  "exclude_paths": [],
  "allow_external": false
}
```

Example output:

```json
{
  "base_url": "https://docs.example.com",
  "results": [
    "https://docs.example.com/docs/intro",
    "https://docs.example.com/docs/api"
  ],
  "response_time": 2.05
}
```

> Verification needed: confirm map output field names with https://docs.tavily.com.

## Security notes

- **Key is never exposed.** The API key lives only in the server process environment. It is never logged, never returned in tool results, and never sent to the model.
- **stderr logging only.** All logs go to stderr; stdout is reserved exclusively for the MCP protocol stream. Writing anything else to stdout corrupts the protocol.
- **SSRF caution.** `tavily_crawl` and `tavily_extract` fetch URLs that may originate from untrusted model input. Treat fetched content as untrusted (potential prompt injection) and constrain targets with `include_domains`/`exclude_domains` and `select_paths`/`exclude_paths` where possible.
- **Output sanitization.** Tool outputs are JSON-safe; error messages are redacted so secrets never leak.

See [docs/04-security.md](docs/04-security.md) for the full treatment.

## Production deployment notes

- stdio MCP servers are **spawned by the host**; there is usually no separate long-running daemon to manage. The host owns the process lifecycle.
- For containerized or shared deployments, inject `TAVILY_API_KEY` via a secrets manager, run the build, and start `node dist/index.js`.
- Tune `TAVILY_TIMEOUT_MS` and `TAVILY_MAX_RETRIES` for your latency/cost profile.

See [docs/07-production-deployment.md](docs/07-production-deployment.md).

## Troubleshooting (quick reference)

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Host doesn't list the server | Bad path/command in config, build missing | Verify `args` path, run `npm run build`, restart host |
| `401 Unauthorized` | Missing/invalid `TAVILY_API_KEY` | Set a valid key in `env` |
| `422 Unprocessable Entity` | Invalid parameter values | Check input against the tool schema |
| `429 Too Many Requests` | Rate/quota limit | Server retries with backoff; reduce call rate or upgrade plan |
| Timeouts | Slow upstream / low timeout | Increase `TAVILY_TIMEOUT_MS` |
| Protocol breaks | Something printed to stdout | Ensure all logs go to stderr only |
| `ERR_MODULE_NOT_FOUND` | Missing `.js` import extension | Use `.js` extensions in imports (NodeNext) |

Full guide: [docs/08-troubleshooting.md](docs/08-troubleshooting.md).

## Recommended next steps

1. Read [docs/01-installation.md](docs/01-installation.md) and [docs/02-configuration.md](docs/02-configuration.md).
2. Review the [tools reference](docs/03-tools-reference.md) and [agent usage guide](docs/06-agent-usage.md).
3. Validate beta endpoints (`crawl`, `map`) against the live API and current docs.
4. Wire the server into your MCP host and run an end-to-end search.

## Documentation index

- [docs/01-installation.md](docs/01-installation.md)
- [docs/02-configuration.md](docs/02-configuration.md)
- [docs/03-tools-reference.md](docs/03-tools-reference.md)
- [docs/04-security.md](docs/04-security.md)
- [docs/05-error-handling.md](docs/05-error-handling.md)
- [docs/06-agent-usage.md](docs/06-agent-usage.md)
- [docs/07-production-deployment.md](docs/07-production-deployment.md)
- [docs/08-troubleshooting.md](docs/08-troubleshooting.md)
- [CLAUDE.md](CLAUDE.md) — guidance for AI agents maintaining this project
