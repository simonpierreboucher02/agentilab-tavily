import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TavilyClient } from "../src/tavily-client.js";
import {
  TavilyAuthError,
  TavilyRateLimitError,
  TavilyTimeoutError,
  TavilyValidationError,
} from "../src/errors.js";

const API_KEY = "tvly-secret-test-key-1234567890";
const BASE_URL = "https://api.tavily.com";

const CONFIG = {
  apiKey: API_KEY,
  baseUrl: BASE_URL,
  timeoutMs: 50,
  maxRetries: 2,
} as const;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const SEARCH_RESPONSE = {
  query: "typescript 5.5",
  follow_up_questions: null,
  answer: "TypeScript 5.5 adds inferred type predicates.",
  images: [],
  results: [
    {
      title: "Announcing TypeScript 5.5",
      url: "https://devblogs.microsoft.com/typescript/announcing-typescript-5-5/",
      content: "TypeScript 5.5 brings inferred type predicates...",
      score: 0.96,
      raw_content: null,
    },
  ],
  response_time: 1.42,
  request_id: "req_abc123",
};

describe("TavilyClient", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses a successful search response", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, SEARCH_RESPONSE));

    const client = new TavilyClient(CONFIG);
    const result = await client.search({ query: "typescript 5.5" });

    expect(result.answer).toContain("inferred type predicates");
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.url).toBe(
      "https://devblogs.microsoft.com/typescript/announcing-typescript-5-5/",
    );
    expect(result.results[0]?.score).toBe(0.96);
    expect(result.request_id).toBe("req_abc123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the Authorization header with the API key", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, SEARCH_RESPONSE));

    const client = new TavilyClient(CONFIG);
    await client.search({ query: "typescript 5.5" });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(init.headers);
    // Verification needed: the client may send the key as a Bearer token or an
    // `api_key` field in the JSON body. Adjust this assertion to match the impl.
    expect(headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
  });

  it("maps 401 to TavilyAuthError", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, {
        detail: { error: "Unauthorized: missing or invalid API key." },
      }),
    );

    const client = new TavilyClient(CONFIG);
    await expect(client.search({ query: "x" })).rejects.toBeInstanceOf(
      TavilyAuthError,
    );
  });

  it("maps 422 to TavilyValidationError", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(422, {
        detail: [
          {
            type: "missing",
            loc: ["body", "query"],
            msg: "Field required",
            input: {},
          },
        ],
      }),
    );

    const client = new TavilyClient(CONFIG);
    await expect(client.search({ query: "" } as never)).rejects.toBeInstanceOf(
      TavilyValidationError,
    );
  });

  it("retries 429 and throws TavilyRateLimitError after maxRetries", async () => {
    const rateLimited = () =>
      jsonResponse(429, { detail: { error: "Too many requests." } });
    // maxRetries = 2 → initial attempt + 2 retries = 3 total calls.
    fetchMock
      .mockResolvedValueOnce(rateLimited())
      .mockResolvedValueOnce(rateLimited())
      .mockResolvedValueOnce(rateLimited());

    const client = new TavilyClient(CONFIG);
    await expect(client.search({ query: "x" })).rejects.toBeInstanceOf(
      TavilyRateLimitError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(CONFIG.maxRetries + 1);
  });

  it("throws TavilyTimeoutError when the request aborts", async () => {
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }
      });
    });

    const client = new TavilyClient(CONFIG);
    await expect(client.search({ query: "x" })).rejects.toBeInstanceOf(
      TavilyTimeoutError,
    );
  });

  it("never leaks the API key in thrown error messages", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, {
        detail: { error: "Unauthorized: missing or invalid API key." },
      }),
    );

    const client = new TavilyClient(CONFIG);
    let captured: unknown;
    try {
      await client.search({ query: "x" });
    } catch (err) {
      captured = err;
    }

    expect(captured).toBeDefined();
    const serialized = JSON.stringify({
      message: (captured as Error).message,
      stack: (captured as Error).stack,
      err: captured,
    });
    expect(serialized).not.toContain(API_KEY);
  });
});
