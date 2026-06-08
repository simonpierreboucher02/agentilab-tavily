/**
 * Typed HTTP client for the Tavily API.
 *
 * Wraps the documented endpoints (search, extract, crawl, map, usage) using the
 * global `fetch`. Each request is wrapped with a timeout and a retry policy.
 * Non-2xx responses are converted into typed errors via `mapHttpError`.
 *
 * Verified against live API:
 *   - Base URL https://api.tavily.com
 *   - Auth: `Authorization: Bearer <key>`, `Content-Type: application/json`
 *   - POST /search /extract /crawl /map ; GET /usage
 */

import type { Config } from "./config.js";
import { mapHttpError, TavilyTimeoutError, TavilyError } from "./errors.js";
import { logger } from "./logger.js";
import { withTimeout } from "./utils/timeout.js";
import { withRetry } from "./utils/retry.js";

/* -------------------------------------------------------------------------- */
/* Request/response types                                                      */
/* -------------------------------------------------------------------------- */

export interface SearchParams {
  query: string;
  search_depth?: "basic" | "advanced";
  topic?: "general" | "news";
  days?: number;
  time_range?: "day" | "week" | "month" | "year";
  max_results?: number;
  chunks_per_source?: number;
  include_answer?: boolean | "basic" | "advanced";
  include_raw_content?: boolean | "markdown" | "text";
  include_images?: boolean;
  include_image_descriptions?: boolean;
  include_domains?: string[];
  exclude_domains?: string[];
  country?: string;
  auto_parameters?: boolean;
}

export interface SearchResultItem {
  title: string;
  url: string;
  content: string;
  score: number;
  raw_content?: string | null;
}

export interface SearchResponse {
  query: string;
  follow_up_questions: string[] | null;
  answer?: string | null;
  images?: unknown[];
  results: SearchResultItem[];
  response_time: number;
  request_id?: string;
}

export interface ExtractParams {
  urls: string | string[];
  extract_depth?: "basic" | "advanced";
  format?: "markdown" | "text";
  include_images?: boolean;
}

export interface ExtractResultItem {
  url: string;
  title?: string;
  raw_content: string;
  images?: unknown[];
}

export interface ExtractResponse {
  results: ExtractResultItem[];
  failed_results: unknown[];
  response_time: number;
  request_id?: string;
}

export interface CrawlParams {
  url: string;
  max_depth?: number;
  max_breadth?: number;
  limit?: number;
  instructions?: string;
  select_paths?: string[];
  select_domains?: string[];
  exclude_paths?: string[];
  exclude_domains?: string[];
  allow_external?: boolean;
  categories?: string[];
  extract_depth?: "basic" | "advanced";
  format?: "markdown" | "text";
}

export interface CrawlResultItem {
  url: string;
  raw_content: string;
}

export interface CrawlResponse {
  base_url: string;
  results: CrawlResultItem[];
  response_time: number;
  request_id?: string;
}

export interface MapParams {
  url: string;
  max_depth?: number;
  max_breadth?: number;
  limit?: number;
  instructions?: string;
  select_paths?: string[];
  select_domains?: string[];
  exclude_paths?: string[];
  exclude_domains?: string[];
  allow_external?: boolean;
  categories?: string[];
}

export interface MapResponse {
  base_url: string;
  results: string[];
  response_time: number;
  request_id?: string;
}

export interface UsageResponse {
  key: {
    usage: number;
    limit: number;
    search_usage?: number;
    [k: string]: unknown;
  };
  account: {
    current_plan: string;
    plan_usage: number;
    plan_limit: number;
    paygo_usage?: number;
    paygo_limit?: number;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/* -------------------------------------------------------------------------- */
/* Client                                                                      */
/* -------------------------------------------------------------------------- */

export class TavilyClient {
  private readonly cfg: Config;

  constructor(cfg: Config) {
    this.cfg = cfg;
  }

  search(params: SearchParams): Promise<SearchResponse> {
    return this.post<SearchResponse>("/search", params);
  }

  extract(params: ExtractParams): Promise<ExtractResponse> {
    return this.post<ExtractResponse>("/extract", params);
  }

  crawl(params: CrawlParams): Promise<CrawlResponse> {
    return this.post<CrawlResponse>("/crawl", params);
  }

  map(params: MapParams): Promise<MapResponse> {
    return this.post<MapResponse>("/map", params);
  }

  usage(): Promise<UsageResponse> {
    return this.request<UsageResponse>("GET", "/usage");
  }

  /* ----------------------------- internals ------------------------------- */

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const url = `${this.cfg.baseUrl}${path}`;

    return withRetry(
      async () => {
        logger.debug("tavily request", { method, path });

        let response: Response;
        try {
          response = await withTimeout(
            `tavily ${method} ${path}`,
            this.cfg.timeoutMs,
            (signal) =>
              fetch(url, {
                method,
                signal,
                headers: {
                  Authorization: `Bearer ${this.cfg.apiKey}`,
                  "Content-Type": "application/json",
                  Accept: "application/json",
                },
                body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
              }),
          );
        } catch (err) {
          if (err instanceof TavilyError) {
            throw err;
          }
          // AbortError from the timeout helper, or a network failure.
          if (err instanceof Error && err.name === "AbortError") {
            throw new TavilyTimeoutError(
              `Request to ${path} timed out after ${this.cfg.timeoutMs}ms.`,
              { cause: err },
            );
          }
          throw new TavilyError(
            `Network error contacting Tavily ${path}: ${
              err instanceof Error ? err.message : String(err)
            }`,
            "network_error",
            { cause: err },
          );
        }

        const parsed = await this.parseBody(response);

        if (!response.ok) {
          throw mapHttpError(response.status, parsed);
        }

        logger.debug("tavily response", { method, path, status: response.status });
        return parsed as T;
      },
      {
        maxRetries: this.cfg.maxRetries,
        // Verification needed: confirm Tavily honors Retry-After on 429.
        isRetryable: (err) =>
          err instanceof TavilyError &&
          (err.code === "rate_limit_error" ||
            err.code === "server_error" ||
            err.code === "timeout_error" ||
            err.code === "network_error"),
      },
    );
  }

  private async parseBody(response: Response): Promise<unknown> {
    const text = await response.text();
    if (text.length === 0) {
      return undefined;
    }
    try {
      return JSON.parse(text);
    } catch {
      // Non-JSON body (rare); surface the raw text so error mapping can use it.
      return text;
    }
  }
}
