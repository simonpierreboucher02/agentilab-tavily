// registerTool signature may vary by SDK version; adjust if needed.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TavilyClient } from "../tavily-client.js";
import {
  searchInputSchema,
  searchInputRawShape,
} from "../schemas/search.schema.js";
import { validateInput } from "../utils/validation.js";
import { toToolError } from "../errors.js";

const DESCRIPTION = [
  "Search the web with Tavily, an AI-optimized search engine.",
  "Use this when you need up-to-date information, facts, news, or sources from the live internet.",
  "Returns JSON containing an optional LLM-generated `answer` plus a list of scored `results`",
  "(title, url, content snippet, relevance score, and optional raw content).",
  "Tune with `search_depth` ('advanced' for deeper coverage), `topic: 'news'` for recent articles,",
  "`max_results`, `time_range`, and domain include/exclude filters.",
].join(" ");

/**
 * Pure tool handler — validates input, calls the client, and returns MCP
 * tool content. Exported so it can be unit-tested without an McpServer.
 */
export async function handleSearch(client: TavilyClient, args: unknown) {
  try {
    const params = validateInput(searchInputSchema, args, "tavily_search");
    const result = await client.search(params);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return toToolError(err);
  }
}

export function register(server: McpServer, client: TavilyClient): void {
  server.registerTool(
    "tavily_search",
    {
      description: DESCRIPTION,
      inputSchema: searchInputRawShape,
    },
    (args: unknown) => handleSearch(client, args),
  );
}
