import { z } from "zod";

/**
 * Input schema for the Tavily `/search` endpoint.
 *
 * Defaults mirror the documented Tavily API defaults where applicable. Each
 * field carries a `.describe()` annotation so MCP clients and agents get
 * inline guidance.
 */
export const searchInputSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("The search query to execute. Required."),

  search_depth: z
    .enum(["basic", "advanced"])
    .default("basic")
    .describe(
      "Depth of the search. 'advanced' retrieves more relevant content at higher cost; 'basic' (default) is faster and cheaper.",
    ),

  topic: z
    .enum(["general", "news"])
    .default("general")
    .describe(
      "Search category. 'news' surfaces recent articles from news sources; 'general' (default) for broad web search.",
    ),

  days: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "Number of days back from now to include. Only applies when topic is 'news'.",
    ),

  time_range: z
    .enum(["day", "week", "month", "year"])
    .optional()
    .describe("Restrict results to a relative time window from the present."),

  max_results: z
    .number()
    .int()
    .min(0)
    .max(20)
    .default(5)
    .describe("Maximum number of search results to return (0-20, default 5)."),

  // Verification needed: documented bounds are 1-3 but treat as optional.
  chunks_per_source: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe(
      "Number of content chunks to return per source (1-3). Only relevant for 'advanced' search_depth.",
    ),

  include_answer: z
    .union([z.boolean(), z.enum(["basic", "advanced"])])
    .default(false)
    .describe(
      "Include an LLM-generated answer. true/'basic' for a quick answer, 'advanced' for a more detailed one. Default false.",
    ),

  include_raw_content: z
    .union([z.boolean(), z.enum(["markdown", "text"])])
    .default(false)
    .describe(
      "Include the cleaned/parsed full content of each result. 'markdown' or 'text' selects the format; true defaults to markdown. Default false.",
    ),

  include_images: z
    .boolean()
    .optional()
    .describe("Include a list of query-related image URLs in the response."),

  include_image_descriptions: z
    .boolean()
    .optional()
    .describe(
      "When include_images is true, also include descriptive text for each image.",
    ),

  include_domains: z
    .array(z.string())
    .optional()
    .describe("Only include results from these domains."),

  exclude_domains: z
    .array(z.string())
    .optional()
    .describe("Exclude results from these domains."),

  // Verification needed: country support/format.
  country: z
    .string()
    .optional()
    .describe(
      "Boost results from a specific country (e.g. ISO country name/code).",
    ),

  // Verification needed: auto_parameters behavior.
  auto_parameters: z
    .boolean()
    .optional()
    .describe(
      "Let Tavily automatically tune search parameters based on the query.",
    ),
});

export type SearchInput = z.infer<typeof searchInputSchema>;

/** Raw Zod shape for use with `server.registerTool({ inputSchema })`. */
export const searchInputRawShape = searchInputSchema.shape;
