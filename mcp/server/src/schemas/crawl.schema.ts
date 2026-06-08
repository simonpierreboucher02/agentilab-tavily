import { z } from "zod";

/**
 * Input schema for the Tavily `/crawl` endpoint (BETA).
 *
 * Crawl follows links starting from `url` and returns the parsed content of
 * each visited page.
 */
export const crawlInputSchema = z.object({
  url: z
    .string()
    .url()
    .describe("The root URL to start crawling from. Required."),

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
    .describe("Maximum total number of pages to crawl."),

  instructions: z
    .string()
    .optional()
    .describe(
      "Natural-language instructions guiding what the crawler should focus on.",
    ),

  select_paths: z
    .array(z.string())
    .optional()
    .describe("Only crawl paths matching these regex/path patterns."),

  select_domains: z
    .array(z.string())
    .optional()
    .describe("Only crawl pages on these domains."),

  exclude_paths: z
    .array(z.string())
    .optional()
    .describe("Skip paths matching these regex/path patterns."),

  exclude_domains: z
    .array(z.string())
    .optional()
    .describe("Skip pages on these domains."),

  allow_external: z
    .boolean()
    .optional()
    .describe("Allow the crawler to follow links to external domains."),

  // Verification needed: accepted category values.
  categories: z
    .array(z.string())
    .optional()
    .describe("Restrict crawling to pages matching these content categories."),

  extract_depth: z
    .enum(["basic", "advanced"])
    .optional()
    .describe(
      "Extraction depth applied to each crawled page. 'advanced' retrieves more content at higher cost.",
    ),

  format: z
    .enum(["markdown", "text"])
    .optional()
    .describe("Output format for extracted page content."),
});

export type CrawlInput = z.infer<typeof crawlInputSchema>;

/** Raw Zod shape for use with `server.registerTool({ inputSchema })`. */
export const crawlInputRawShape = crawlInputSchema.shape;
