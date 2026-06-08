/**
 * MCP server assembly.
 *
 * NOTE: MCP SDK import paths may differ by @modelcontextprotocol/sdk version;
 * adjust imports if your installed version differs.
 *
 * Tool-module convention (followed by src/tools/*):
 *   Each tool module exports a `register(server: McpServer, client: TavilyClient)`
 *   function that registers exactly one tool on the provided server instance.
 *   This file imports those `register` functions and invokes each one.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { TavilyClient } from "./tavily-client.js";
import { logger } from "./logger.js";

import { register as registerSearch } from "./tools/tavily-search.js";
import { register as registerExtract } from "./tools/tavily-extract.js";
import { register as registerCrawl } from "./tools/tavily-crawl.js";
import { register as registerMap } from "./tools/tavily-map.js";

export const SERVER_NAME = "tavily-mcp";
export const SERVER_VERSION = "1.0.0";

/**
 * Create and configure an {@link McpServer} with all Tavily tools registered
 * against the supplied client.
 */
export function createServer(client: TavilyClient): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // Each register() attaches one tool to the server.
  registerSearch(server, client);
  registerExtract(server, client);
  registerCrawl(server, client);
  registerMap(server, client);

  logger.info("tools registered", {
    server: SERVER_NAME,
    version: SERVER_VERSION,
    tools: ["tavily_search", "tavily_extract", "tavily_crawl", "tavily_map"],
  });

  return server;
}
