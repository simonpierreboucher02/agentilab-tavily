#!/usr/bin/env node
/**
 * Entrypoint for the Tavily MCP server (stdio transport).
 *
 * NOTE: MCP SDK import paths may differ by @modelcontextprotocol/sdk version;
 * adjust imports if your installed version differs.
 *
 * stdout is the MCP JSON-RPC channel — all diagnostics go to stderr via logger.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig } from "./config.js";
import { TavilyClient } from "./tavily-client.js";
import { createServer } from "./server.js";
import { logger } from "./logger.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const client = new TavilyClient(config);
  const server = createServer(client);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  logger.info("server started", {
    transport: "stdio",
    baseUrl: config.baseUrl,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries,
  });

  // Graceful shutdown so the stdio transport closes cleanly.
  const shutdown = (signal: string) => {
    logger.info("shutting down", { signal });
    void server
      .close()
      .catch((err) => logger.error("error during shutdown", { error: String(err) }))
      .finally(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("fatal startup error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
