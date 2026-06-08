# 08 — Troubleshooting

A symptom → cause → fix reference for the Tavily MCP server, with diagnostic commands. Remember: all server logs go to **stderr**; stdout carries the MCP protocol only.

## Symptom → cause → fix

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Host does not detect/list the server | Wrong `command`/`args` path; build missing; host not restarted | Verify the absolute path in `args`; run `npm run build`; fully restart the host. |
| Server starts then exits immediately | Missing/invalid `TAVILY_API_KEY` or bad numeric env | Set a valid key; ensure `TAVILY_TIMEOUT_MS`/`TAVILY_MAX_RETRIES` are numbers. Check stderr. |
| `401 Unauthorized` on every call | Invalid or absent API key | Set a correct `TAVILY_API_KEY` in the host `env`. Not retryable. |
| `422 Unprocessable Entity` | Invalid parameter values (e.g., `max_results` out of range, malformed URL) | Correct the input against [03-tools-reference.md](03-tools-reference.md). Not retryable. |
| `429 Too Many Requests` | Rate/quota limit | Server already retries with backoff; reduce call rate, lower `max_results`/crawl scope, or upgrade plan. |
| Timeouts / `TavilyTimeoutError` | Slow upstream or `TAVILY_TIMEOUT_MS` too low for `advanced`/crawl/map | Increase `TAVILY_TIMEOUT_MS`; reduce `limit`/`max_depth`; use `basic` depth. |
| Empty results (`results: []`) | Query too narrow, over-restrictive `include_domains`/paths, niche topic | Broaden the query, relax filters, try `search_depth: "advanced"`. |
| Protocol errors / host shows garbage / connection drops | Something wrote to **stdout** | Ensure nothing uses `console.log`; route all logs through the logger to stderr; silence noisy libraries. |
| `ERR_MODULE_NOT_FOUND` for a local module | Missing `.js` extension on a local import (NodeNext) | Add `.js` to local imports; rebuild with `npm run build`. |
| `Cannot use import statement` / ESM errors | `package.json` not `"type": "module"`, or wrong tsconfig | Ensure ESM config; `module`/`moduleResolution` set to `NodeNext`. |
| `tsc` build errors | Type errors or tsconfig mismatch | Fix reported types; confirm tsconfig targets NodeNext ESM. |
| `Unsupported engine` / runtime syntax errors | Node < 18 | Upgrade to Node >= 18 (20 LTS recommended). |
| `tavily_crawl` / `tavily_map` behave unexpectedly | Beta endpoints; param names/defaults may differ | Verify against https://docs.tavily.com; mark uncertain params optional. |
| Partial failures in `tavily_extract` (`failed_results`) | Individual URLs unreachable/blocked | Inspect `failed_results`; retry those URLs alone or skip them. |
| Network errors (`TavilyNetworkError`) | Egress blocked / DNS / Tavily outage | Check connectivity to `api.tavily.com`; review egress firewall. |

## Diagnostic commands

### Confirm Node version

```bash
node --version          # must be >= 18
```

### Confirm dependencies and build

```bash
npm ci
npm run build
ls dist/index.js        # should exist
```

### Run with verbose logging (to stderr)

```bash
LOG_LEVEL=debug TAVILY_API_KEY="your_api_key_here" node dist/index.js
```

Watch stderr for config validation, request lifecycle, retries, and errors. The key is never printed, even at debug.

### Confirm config is loaded and key is present

```bash
# Is the key set in the current shell?
[ -n "$TAVILY_API_KEY" ] && echo "key set" || echo "KEY MISSING"
```

### Inspect tools interactively

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

List tools and call them with sample inputs to isolate whether a problem is in the server or the host.

### Check connectivity to the Tavily API

```bash
# Basic reachability (does not validate the key; expects an auth/format error response)
curl -s -o /dev/null -w "%{http_code}\n" https://api.tavily.com/search

# Authenticated smoke test (replace the key via env; avoid pasting it inline)
curl -s https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"test","max_results":1}'
```

A `401` means the key is wrong; a `200` with results means the key and connectivity are fine, so the problem is host-side.

### Detect stdout pollution

stdout must contain only MCP JSON-RPC. To catch stray writes, run the server and feed it nothing; any non-protocol text on stdout indicates pollution:

```bash
# Send an empty stdin and capture stdout separately from stderr
node dist/index.js </dev/null >stdout.log 2>stderr.log
# stdout.log should NOT contain log lines, banners, or stack traces.
cat stdout.log
```

If `stdout.log` shows log-like text, find the offending `console.log`/library output and route it to stderr.

### Run the test suite

```bash
npm test
```

Failures here often reveal schema/client regressions before they reach a host.

## Escalation path

1. Reproduce with `LOG_LEVEL=debug` and read stderr.
2. Determine whether the failure is **server-side** (config, build, code) or **upstream** (401/422/429/5xx from Tavily) using the curl smoke test.
3. For parameter issues, recheck [03-tools-reference.md](03-tools-reference.md) and the error model in [05-error-handling.md](05-error-handling.md).
4. For beta endpoint surprises, verify against https://docs.tavily.com.
5. For protocol breakage, audit for any stdout writes (see above).
