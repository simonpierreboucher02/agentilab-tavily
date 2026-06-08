# 01 — Installation

This guide covers installing the Tavily MCP server, obtaining a Tavily API key, and verifying that the server starts.

## Prerequisites

| Requirement | Minimum | Notes |
|-------------|---------|-------|
| Node.js | **>= 18** | Needed for native `fetch`, `AbortController`, and ESM/NodeNext module resolution. Node 20 LTS recommended. |
| npm | Bundled with Node | Used to install dependencies and run scripts. |
| Git | Any recent | To clone the repository. |
| A Tavily account | — | To get an API key. |

Check your Node version:

```bash
node --version   # should print v18.x or higher
```

If you need to manage Node versions, use [nvm](https://github.com/nvm-sh/nvm):

```bash
nvm install 20
nvm use 20
```

## Install steps

```bash
# Get the server files from AgentiLab — no git clone needed.
# Browse all files: https://www.agentilab.ai/apis/tavily/mcp
# Fetch the docs/config directly with curl:
curl -fsSL https://www.agentilab.ai/fetch/tavily/mcp/README.md
curl -fsSL https://www.agentilab.ai/fetch/tavily/mcp/docs/03-tools-reference.md

# Then, in your MCP server project directory, install dependencies:
cd tavily-mcp

# 2. Install dependencies
npm install

# 3. (Optional) build to dist/
npm run build
```

`npm install` pulls in `@modelcontextprotocol/sdk`, `zod`, and dev tooling (`typescript`, `tsx`, `vitest`).

## Getting a Tavily API key

1. Sign up or log in at [https://tavily.com](https://tavily.com).
2. Open your account / API dashboard.
3. Create an API key and copy it.
4. Provide it to the server via the `TAVILY_API_KEY` environment variable.

> Never commit your key to version control. Use environment variables or a secrets manager.

Set the key in your shell:

```bash
export TAVILY_API_KEY="your_api_key_here"
```

## Verifying the install

### Option A — run in dev mode

```bash
npm run dev
```

This launches the server over stdio using `tsx`. Because the transport is stdio, the process will wait for an MCP client to connect; you will not get an interactive prompt. A successful start logs an "info" line to **stderr** (for example, that the server connected and listed its tools). If `TAVILY_API_KEY` is missing, the server logs an error to stderr and exits.

### Option B — build and run

```bash
npm run build
node dist/index.js
```

Same behavior, using the compiled output.

### Option C — MCP Inspector

For interactive verification, point the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) at the command:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

The inspector lets you list the four tools (`tavily_search`, `tavily_extract`, `tavily_crawl`, `tavily_map`) and invoke them with sample arguments.

### Option D — run the test suite

```bash
npm test
```

Unit tests mock `fetch` and do not require a live key.

### Option E — run the gated live integration test

To verify the server against the real Tavily API end to end:

```bash
TAVILY_API_KEY=your_api_key_here npm run test:live
```

This exercises `/search`, `/extract`, `/map` (beta), `/crawl` (beta), and `/usage`
through the real client and tool handlers, and also checks validation errors and
API-key redaction. If `TAVILY_API_KEY` is not set, it prints a skip notice and exits 0,
so it is safe to wire into CI without a key. It consumes a small number of API credits
when a key is present.

## Common install errors

| Error | Cause | Fix |
|-------|-------|-----|
| `Unsupported engine` / syntax errors on start | Node < 18 | Upgrade Node to >= 18. |
| `Cannot find module '@modelcontextprotocol/sdk'` | Dependencies not installed | Run `npm install`. |
| `Error: TAVILY_API_KEY is required` (stderr) | Key not set | `export TAVILY_API_KEY=...` before starting. |
| `ERR_MODULE_NOT_FOUND` for a local file | Missing `.js` import extension (NodeNext) | Ensure local imports end in `.js`; rebuild. |
| `tsc` errors during `npm run build` | Type errors / wrong tsconfig | Fix reported types; confirm `module`/`moduleResolution` are `NodeNext`. |
| Nothing happens when running `npm run dev` | Expected — stdio server waits for a client | Connect via an MCP host or the Inspector. |
| Permission denied on clone | SSH/HTTPS auth | Use the correct remote URL and credentials. |

## Next steps

- Configure environment variables: [02-configuration.md](02-configuration.md)
- Explore the tools: [03-tools-reference.md](03-tools-reference.md)
