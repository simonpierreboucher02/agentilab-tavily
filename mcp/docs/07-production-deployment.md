# 07 — Production Deployment

This server speaks MCP over **stdio**. That single fact shapes deployment: in the common case the server is **spawned by the host** (Claude Desktop, an IDE, an agent runtime) as a child process, not run as a standalone network daemon. This document covers both the spawned model and containerized/managed setups.

## Two deployment models

### 1. Spawned by the host (typical)

The MCP host launches `node dist/index.js` as a subprocess and communicates over the child's stdin/stdout. The host owns:

- Process lifecycle (start/stop/restart).
- Environment injection (`TAVILY_API_KEY`, etc.).
- One process per host session.

You deploy by installing the build where the host can reach it and configuring the host (see [02-configuration.md](02-configuration.md)). There is **no long-running daemon** for you to supervise — the host is the supervisor.

### 2. Containerized / managed

You may package the server in a container so the host (or an orchestrator that bridges stdio) spawns it in a controlled environment, or so a wrapper exposes it consistently across machines. Use this for reproducible runtimes, locked dependencies, and centralized secrets.

> Note: stdio is a per-process channel. A container running this server still serves **one stdio peer**. To serve many clients, run multiple instances (one per session) rather than expecting one process to multiplex.

## Build for production

```bash
npm ci            # reproducible install from package-lock.json
npm run build     # tsc → dist/
node dist/index.js
```

Ship `dist/`, `package.json`, `package-lock.json`, and `node_modules` (or run `npm ci --omit=dev` inside the image).

## Dockerfile example

```dockerfile
# Build stage
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Runtime stage
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Non-root user (least privilege)
RUN useradd --create-home --uid 10001 appuser
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER appuser
# The server reads TAVILY_API_KEY from the environment at runtime.
ENTRYPOINT ["node", "dist/index.js"]
```

Run it (the consuming host attaches to stdio):

```bash
docker run --rm -i \
  -e TAVILY_API_KEY="your_api_key_here" \
  -e TAVILY_TIMEOUT_MS="30000" \
  -e TAVILY_MAX_RETRIES="3" \
  -e LOG_LEVEL="info" \
  tavily-mcp:latest
```

The `-i` flag keeps stdin open so the MCP host can talk to the process over stdio.

## Process supervision

- **Spawned model:** the host restarts the server as needed; you generally do not add a supervisor. If the process exits (e.g., on a fatal config error), the host re-spawns on next use.
- **If you run a wrapper daemon** that owns the process, use a supervisor (systemd, a container restart policy, etc.). Set restart-on-failure but cap restart loops so a persistent misconfiguration (e.g., bad key) doesn't thrash.

Container restart policy example:

```bash
docker run -d --restart=on-failure:5 ... tavily-mcp:latest
```

## Secrets injection

- Never bake `TAVILY_API_KEY` into the image or commit it.
- Inject at runtime from a secrets manager:
  - Docker/K8s: mount as an environment variable from a secret object (e.g., Kubernetes `Secret`, Docker Swarm secret, AWS/GCP secret references).
  - Local hosts: put the key in the host's MCP `env` block, sourced from your OS keychain where possible.
- Use distinct keys per environment and rotate them. Restrict read access to the secret.

Kubernetes env-from-secret sketch:

```yaml
env:
  - name: TAVILY_API_KEY
    valueFrom:
      secretKeyRef:
        name: tavily-mcp
        key: api-key
```

## Logging and monitoring

- All logs go to **stderr**; stdout is the protocol channel. Do not redirect stderr into stdout.
- In containers, collect stderr with your log driver/agent.
- Set `LOG_LEVEL=info` in production (`debug` for incident triage). Logs never contain the key.
- Useful signals to watch in logs: retry counts, 429/5xx frequency, timeout occurrences, request latency. Rising 429s indicate quota pressure; rising timeouts indicate undersized `TAVILY_TIMEOUT_MS` or heavy crawl/map use.
- For metrics, parse structured stderr logs into your observability stack (e.g., counts of errors by `TavilyError` type).

## Health checks

stdio servers have no HTTP port, so traditional liveness/readiness probes do not apply directly.

- **Spawned model:** liveness is implicit — the host detects a dead pipe and re-spawns.
- **Startup self-check:** the server validates config at startup and exits non-zero on a missing/invalid `TAVILY_API_KEY`, which a supervisor/orchestrator can detect as a failed start.
- **Smoke test in CI/CD:** spawn the server and perform an MCP `initialize` + `tools/list` (e.g., via the MCP Inspector or a small script) to confirm it reports the four tools. Optionally run a gated live `tavily_search` against the real API.

## Scaling considerations

- **One process per concurrent session.** Concurrency scales by running more instances, each spawned by its host/session — not by multiplexing one process.
- **Upstream is the bottleneck.** Throughput and limits are governed by Tavily quota/rate limits, not local CPU. Watch 429s and provision keys/plans accordingly.
- **Resource footprint is small** (a Node process making HTTP calls). Memory grows mainly with large crawl/extract payloads; bound `limit`/`max_results` to control it.
- **Tune per workload:** raise `TAVILY_TIMEOUT_MS` for crawl/map-heavy deployments; lower `TAVILY_MAX_RETRIES` where latency budgets are tight.

## Production checklist

- [ ] `npm ci` + `npm run build`, run `node dist/index.js`.
- [ ] Key injected from a secrets manager; not in image or git.
- [ ] Runs as non-root with restricted egress.
- [ ] stderr collected; stdout untouched (protocol only).
- [ ] `LOG_LEVEL=info`; verified no secrets in logs.
- [ ] Startup config validation exercised in CI smoke test.
- [ ] Restart policy capped to avoid thrash on bad config.
- [ ] Crawl/map limits bounded; timeout sized to heaviest tool.
