import { z } from "zod";

/**
 * Input schema for the Tavily `/extract` endpoint.
 *
 * `urls` may be supplied as a single string or an array of strings; it is
 * coerced to an array of URLs for the API.
 */
export const extractInputSchema = z.object({
  urls: z
    .union([z.string().url(), z.array(z.string().url()).min(1)])
    .transform((value) => (Array.isArray(value) ? value : [value]))
    .describe(
      "One URL or a list of URLs to extract clean content from. Required.",
    ),

  extract_depth: z
    .enum(["basic", "advanced"])
    .default("basic")
    .describe(
      "Extraction depth. 'advanced' retrieves more content (tables, embedded data) at higher cost; 'basic' (default) is faster.",
    ),

  format: z
    .enum(["markdown", "text"])
    .default("markdown")
    .describe("Output format for the extracted content. Default 'markdown'."),

  include_images: z
    .boolean()
    .optional()
    .describe("Include images found on the extracted pages."),
});

export type ExtractInput = z.infer<typeof extractInputSchema>;

/** Raw Zod shape for use with `server.registerTool({ inputSchema })`. */
export const extractInputRawShape = extractInputSchema.shape;
