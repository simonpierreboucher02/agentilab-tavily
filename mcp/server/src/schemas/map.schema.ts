import { z } from "zod";

/**
 * Input schema for the Tavily `/map` endpoint (BETA).
 *
 * Map discovers the link structure of a site starting from `url` and returns a
 * list of discovered URLs (without extracting full page content).
 */
export const mapInputSchema = z.object({
  url: z
    .string()
    .url()
    .describe("The root URL to start mapping from. Required."),

  max_depth: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Maximum link depth to follow from the root URL."),

  max_breadth: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Maximum number of links to follow per page level."),

  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Maximum total number of URLs to discover."),

  instructions: z
    .string()
    .optional()
    .describe(
      "Natural-language instructions guiding which parts of the site to map.",
    ),

  select_paths: z
    .array(z.string())
    .optional()
    .describe("Only map paths matching these regex/path patterns."),

  select_domains: z
    .array(z.string())
    .optional()
    .describe("Only map pages on these domains."),

  exclude_paths: z
    .array(z.string())
    .optional()
    .describe("Skip paths matching these regex/path patterns."),

  allow_external: z
    .boolean()
    .optional()
    .describe("Allow mapping to follow links to external domains."),

  // Verification needed: accepted category values.
  categories: z
    .array(z.string())
    .optional()
    .describe("Restrict mapping to pages matching these content categories."),
});

export type MapInput = z.infer<typeof mapInputSchema>;

/** Raw Zod shape for use with `server.registerTool({ inputSchema })`. */
export const mapInputRawShape = mapInputSchema.shape;
