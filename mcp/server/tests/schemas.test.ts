import { describe, expect, it } from "vitest";

import { searchInputSchema } from "../src/schemas/search.schema.js";
import { extractInputSchema } from "../src/schemas/extract.schema.js";
import { crawlInputSchema } from "../src/schemas/crawl.schema.js";
import { mapInputSchema } from "../src/schemas/map.schema.js";

describe("searchInputSchema", () => {
  it("accepts a minimal valid input", () => {
    const parsed = searchInputSchema.parse({ query: "hello world" });
    expect(parsed.query).toBe("hello world");
  });

  it("applies defaults (search_depth=basic, max_results=5)", () => {
    const parsed = searchInputSchema.parse({ query: "hello" });
    expect(parsed.search_depth).toBe("basic");
    expect(parsed.max_results).toBe(5);
  });

  it("fails when required query is missing", () => {
    const result = searchInputSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects max_results below 0", () => {
    const result = searchInputSchema.safeParse({ query: "x", max_results: -1 });
    expect(result.success).toBe(false);
  });

  it("rejects max_results above 20", () => {
    const result = searchInputSchema.safeParse({ query: "x", max_results: 21 });
    expect(result.success).toBe(false);
  });

  it("accepts max_results at the boundaries 0 and 20", () => {
    expect(searchInputSchema.safeParse({ query: "x", max_results: 0 }).success).toBe(
      true,
    );
    expect(
      searchInputSchema.safeParse({ query: "x", max_results: 20 }).success,
    ).toBe(true);
  });
});

describe("extractInputSchema", () => {
  it("accepts urls as a single string", () => {
    const result = extractInputSchema.safeParse({ urls: "https://example.com" });
    expect(result.success).toBe(true);
  });

  it("accepts urls as an array of strings", () => {
    const result = extractInputSchema.safeParse({
      urls: ["https://a.com", "https://b.com"],
    });
    expect(result.success).toBe(true);
  });

  it("fails when urls is missing", () => {
    const result = extractInputSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe("crawlInputSchema", () => {
  it("accepts a valid url", () => {
    const result = crawlInputSchema.safeParse({ url: "https://docs.tavily.com" });
    expect(result.success).toBe(true);
  });

  it("accepts optional instructions, max_depth and select_paths", () => {
    const result = crawlInputSchema.safeParse({
      url: "https://docs.tavily.com",
      instructions: "find API pages",
      max_depth: 2,
      select_paths: ["/api/.*"],
    });
    expect(result.success).toBe(true);
  });

  it("fails when url is missing", () => {
    const result = crawlInputSchema.safeParse({ instructions: "find pages" });
    expect(result.success).toBe(false);
  });
});

describe("mapInputSchema", () => {
  it("accepts a valid url", () => {
    const result = mapInputSchema.safeParse({ url: "https://docs.tavily.com" });
    expect(result.success).toBe(true);
  });

  it("fails when url is missing", () => {
    const result = mapInputSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});
