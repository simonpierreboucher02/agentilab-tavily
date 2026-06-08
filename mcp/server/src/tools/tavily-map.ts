// registerTool signature may vary by SDK version; adjust if needed.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TavilyClient } from "../tavily-client.js";
import { mapInputSchema, mapInputRawShape } from "../schemas/map.schema.js";
import { validateInput } from "../utils/validation.js";
import { toToolError } from "../errors.js";

const DESCRIPTION = [
  "Map a website's structure with Tavily (BETA): discover the URLs reachable from a starting URL",
  "without extracting full page content. Use this to understand a site's layout or to find pages to crawl/extract next.",
  "Control scope with `max_depth`, `max_breadth`, `limit`, path/domain filters, `instructions`, and `allow_external`.",
  "Returns JSON with `base_url` and `results` (a list of discovered URL strings).",
].join(" ");

/**
 * Pure tool handler — validates input, calls the client, and returns MCP
 * tool content. Exported so it can be unit-tested without an McpServer.
 */
export async function handleMap(client: TavilyClient, args: unknown) {
  try {
    const params = validateInput(mapInputSchema, args, "tavily_map");
    const result = await client.map(params);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return toToolError(err);
  }
}

export function register(server: McpServer, client: TavilyClient): void {
  server.registerTool(
    "tavily_map",
    {
      description: DESCRIPTION,
      inputSchema: mapInputRawShape,
    },
    (args: unknown) => handleMap(client, args),
  );
}
