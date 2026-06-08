# 02 — Configuration

The server is configured entirely through environment variables, read and validated once at startup by `src/config.ts`. No configuration file is required.

## Environment variables

| Name | Required | Default | Description |
|------|----------|---------|-------------|
| `TAVILY_API_KEY` | **Yes** | — | Your Tavily API key. Sent on every request as `Authorization: Bearer <key>`. The server exits with a stderr error if this is missing. |
| `TAVILY_API_BASE_URL` | No | `https://api.tavily.com` | Base URL of the Tavily API. Override to route through a proxy, a regional endpoint, or a mock server in tests. |
| `TAVILY_TIMEOUT_MS` | No | `30000` | Maximum time (milliseconds) to wait for a single Tavily request before aborting via `AbortController`. |
| `TAVILY_MAX_RETRIES` | No | `3` | Maximum number of retry attempts for retryable failures (HTTP 429 and 5xx). Non-retryable errors (401, 422) are not retried. |
| `LOG_LEVEL` | No | `info` | Logging verbosity. One of `debug`, `info`, `warn`, `error`. All logs are written to **stderr**. |

### Example

```bash
export TAVILY_API_KEY="your_api_key_here"
export TAVILY_API_BASE_URL="https://api.tavily.com"
export TAVILY_TIMEOUT_MS="30000"
export TAVILY_MAX_RETRIES="3"
export LOG_LEVEL="info"
```

## How config loads (`src/config.ts`)

1. At process start, `index.ts` calls into `config.ts`.
2. `config.ts` reads the variables above from `process.env`.
3. It **validates** them: `TAVILY_API_KEY` must be present and non-empty; numeric vars (`TAVILY_TIMEOUT_MS`, `TAVILY_MAX_RETRIES`) are parsed to numbers and bounds-checked; `LOG_LEVEL` is validated against the allowed set; defaults are applied for anything unset.
4. It returns a typed, immutable config object.
5. Every other module (logger, client, tools) receives config from this object. **No other module reads `process.env` directly** — this keeps configuration in one place and testable.

If validation fails (e.g., missing key, non-numeric timeout), the server logs a clear error to stderr and exits with a non-zero code rather than running in a broken state.

> The key is held in the config object but is never logged. Logging code must only emit non-secret fields.

## Per-client configuration

Because this is a stdio MCP server, the **host** sets the environment when it spawns the process. Configure the variables in the host's MCP config.

### Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "tavily": {
      "command": "node",
      "args": ["/absolute/path/to/tavily-mcp/dist/index.js"],
      "env": {
        "TAVILY_API_KEY": "your_api_key_here",
        "TAVILY_API_BASE_URL": "https://api.tavily.com",
        "TAVILY_TIMEOUT_MS": "30000",
        "TAVILY_MAX_RETRIES": "3",
        "LOG_LEVEL": "info"
      }
    }
  }
}
```

Restart Claude Desktop after editing so it re-spawns the server with the new env.

### Other MCP hosts

Any MCP host that launches stdio servers uses the same three pieces:

- **command** — the executable (`node`, or `npx`/`tsx` in development).
- **args** — path to `dist/index.js` (or `src/index.ts` with `tsx`).
- **env** — the variables in the table above.

Development variant using `tsx` (no build):

```json
{
  "mcpServers": {
    "tavily": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/tavily-mcp/src/index.ts"],
      "env": { "TAVILY_API_KEY": "your_api_key_here", "LOG_LEVEL": "debug" }
    }
  }
}
```

> Each host instance gets its own process and its own environment. Different hosts can use different keys or base URLs.

## Tuning timeouts and retries

| Goal | Setting | Guidance |
|------|---------|----------|
| Faster failure on slow networks | Lower `TAVILY_TIMEOUT_MS` | e.g., `15000`. Risk: aborting slow-but-valid `advanced`/`crawl` calls. |
| Tolerate slow deep crawls | Raise `TAVILY_TIMEOUT_MS` | e.g., `60000`+ for `tavily_crawl`/`tavily_map` with high `limit`. |
| Smooth over rate limits | Raise `TAVILY_MAX_RETRIES` | e.g., `5`. Retries use backoff; higher values increase total latency. |
| Fail fast (low latency budget) | Lower `TAVILY_MAX_RETRIES` | e.g., `1`. Surfaces 429/5xx sooner. |
| Verbose debugging | `LOG_LEVEL=debug` | Logs request lifecycle to stderr (never the key). |

Retry policy details (which statuses retry, backoff behavior) are in [05-error-handling.md](05-error-handling.md).

Notes:

- `advanced` search depth and beta `crawl`/`map` operations are slower; size `TAVILY_TIMEOUT_MS` to the heaviest tool you use.
- Retries multiply worst-case latency: effective max wait ≈ `TAVILY_TIMEOUT_MS × (TAVILY_MAX_RETRIES + 1)` plus backoff delays.

## Next steps

- Tool inputs and outputs: [03-tools-reference.md](03-tools-reference.md)
- Error model and retries: [05-error-handling.md](05-error-handling.md)
