// registerTool signature may vary by SDK version; adjust if needed.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TavilyClient } from "../tavily-client.js";
import {
  crawlInputSchema,
  crawlInputRawShape,
} from "../schemas/crawl.schema.js";
import { validateInput } from "../utils/validation.js";
import { toToolError } from "../errors.js";

const DESCRIPTION = [
  "Crawl a website with Tavily (BETA): follow links from a starting URL and extract content from each page.",
  "Use this when you need broad content from across a site rather than a single page or a web search.",
  "Control scope with `max_depth`, `max_breadth`, `limit`, path/domain include & exclude filters,",
  "`instructions` (natural-language guidance), and `allow_external`.",
  "Returns JSON with `base_url` and `results` (url + raw_content per crawled page).",
].join(" ");

/**
 * Pure tool handler — validates input, calls the client, and returns MCP
 * tool content. Exported so it can be unit-tested without an McpServer.
 */
export async function handleCrawl(client: TavilyClient, args: unknown) {
  try {
    const params = validateInput(crawlInputSchema, args, "tavily_crawl");
    const result = await client.crawl(params);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return toToolError(err);
  }
}

export function register(server: McpServer, client: TavilyClient): void {
  server.registerTool(
    "tavily_crawl",
    {
      description: DESCRIPTION,
      inputSchema: crawlInputRawShape,
    },
    (args: unknown) => handleCrawl(client, args),
  );
}
