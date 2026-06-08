// registerTool signature may vary by SDK version; adjust if needed.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TavilyClient } from "../tavily-client.js";
import {
  extractInputSchema,
  extractInputRawShape,
} from "../schemas/extract.schema.js";
import { validateInput } from "../utils/validation.js";
import { toToolError } from "../errors.js";

const DESCRIPTION = [
  "Extract clean, parsed content from one or more specific web pages using Tavily.",
  "Use this when you already have URLs (e.g. from tavily_search) and want their full readable content.",
  "Accepts a single URL string or an array of URLs.",
  "Returns JSON with `results` (url, title, raw_content, optional images) and any `failed_results`.",
  "Use `extract_depth: 'advanced'` for richer pages and `format` to choose markdown or text.",
].join(" ");

/**
 * Pure tool handler — validates input, calls the client, and returns MCP
 * tool content. Exported so it can be unit-tested without an McpServer.
 */
export async function handleExtract(client: TavilyClient, args: unknown) {
  try {
    const params = validateInput(extractInputSchema, args, "tavily_extract");
    const result = await client.extract(params);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return toToolError(err);
  }
}

export function register(server: McpServer, client: TavilyClient): void {
  server.registerTool(
    "tavily_extract",
    {
      description: DESCRIPTION,
      inputSchema: extractInputRawShape,
    },
    (args: unknown) => handleExtract(client, args),
  );
}
