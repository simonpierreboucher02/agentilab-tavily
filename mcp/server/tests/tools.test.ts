import { describe, expect, it, vi } from "vitest";

import { handleSearch, handleExtract } from "../src/tools.js";
import type { TavilyClient } from "../src/tavily-client.js";

const API_KEY = "tvly-secret-test-key-1234567890";

const SEARCH_RESPONSE = {
  query: "typescript",
  follow_up_questions: null,
  answer: "An answer that does not contain secrets.",
  images: [],
  results: [
    {
      title: "Doc",
      url: "https://example.com/doc",
      content: "snippet",
      score: 0.9,
      raw_content: null,
    },
  ],
  response_time: 1.0,
  request_id: "req_x",
};

const EXTRACT_RESPONSE = {
  results: [
    { url: "https://example.com/doc", title: "Doc", raw_content: "full text" },
  ],
  failed_results: [],
  response_time: 1.0,
  request_id: "req_y",
};

function mockClient(overrides: Partial<TavilyClient> = {}): TavilyClient {
  return {
    search: vi.fn().mockResolvedValue(SEARCH_RESPONSE),
    extract: vi.fn().mockResolvedValue(EXTRACT_RESPONSE),
    crawl: vi.fn().mockResolvedValue({ base_url: "", results: [] }),
    map: vi.fn().mockResolvedValue({ base_url: "", results: [] }),
    usage: vi.fn().mockResolvedValue({}),
    ...overrides,
  } as unknown as TavilyClient;
}

describe("handleSearch", () => {
  it("returns MCP text content on success", async () => {
    const client = mockClient();
    const result = await handleSearch(client, { query: "typescript" });

    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.type).toBe("text");
    expect(result.content[0]?.text).toContain("An answer");
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: "typescript" }),
    );
  });

  it("surfaces a validation error (isError true) for bad input", async () => {
    const client = mockClient();
    // Missing required `query`.
    const result = await handleSearch(client, {} as never);

    expect(result.isError).toBe(true);
    expect(result.content[0]?.type).toBe("text");
    // The client should never be invoked for invalid input.
    expect(client.search).not.toHaveBeenCalled();
  });

  it("never includes the API key in tool output", async () => {
    // Simulate a client failure whose message happens to embed the key.
    const client = mockClient({
      search: vi
        .fn()
        .mockRejectedValue(new Error(`boom for key ${API_KEY}`)) as never,
    });

    const result = await handleSearch(client, { query: "typescript" });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(API_KEY);
  });
});

describe("handleExtract", () => {
  it("returns MCP text content on success", async () => {
    const client = mockClient();
    const result = await handleExtract(client, {
      urls: "https://example.com/doc",
    });

    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain("full text");
  });

  it("surfaces a validation error for missing urls", async () => {
    const client = mockClient();
    const result = await handleExtract(client, {} as never);

    expect(result.isError).toBe(true);
    expect(client.extract).not.toHaveBeenCalled();
  });
});
