/**
 * Barrel module for all Tavily MCP tools.
 *
 * Each tool module exports:
 *   - `handle<Name>(client, args)` — a pure, testable handler that validates
 *     input, calls the Tavily client, and returns MCP tool content
 *     (or a redacted `toToolError` result on failure).
 *   - `register(server, client)` — binds the tool onto an McpServer instance.
 *
 * Import the pure handlers from here for unit testing, and the `register`
 * functions (via ./server.ts) when assembling the live server.
 */

export {
  handleSearch,
  register as registerSearch,
} from "./tools/tavily-search.js";
export {
  handleExtract,
  register as registerExtract,
} from "./tools/tavily-extract.js";
export {
  handleCrawl,
  register as registerCrawl,
} from "./tools/tavily-crawl.js";
export { handleMap, register as registerMap } from "./tools/tavily-map.js";
