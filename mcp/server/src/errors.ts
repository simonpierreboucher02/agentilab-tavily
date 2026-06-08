/**
 * Typed error hierarchy for the Tavily MCP server.
 *
 * `TavilyError` is the base; subclasses map to distinct failure modes. HTTP
 * responses are converted into the right subclass via `mapHttpError()`, and any
 * error can be rendered into an MCP-safe, API-key-redacted tool error payload
 * via `toToolError()`.
 */

import { redactObject } from "./utils/sanitize.js";

export type TavilyErrorCode =
  | "auth_error"
  | "validation_error"
  | "rate_limit_error"
  | "timeout_error"
  | "server_error"
  | "network_error"
  | "unknown_error";

export class TavilyError extends Error {
  public readonly status?: number;
  public readonly code: TavilyErrorCode;
  public readonly details?: unknown;

  constructor(
    message: string,
    code: TavilyErrorCode,
    options?: { status?: number; details?: unknown; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
    // Maintain prototype chain when targeting older runtimes / transpiled output.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 401 — missing or invalid API key. Never retried. */
export class TavilyAuthError extends TavilyError {
  constructor(message: string, options?: { status?: number; details?: unknown }) {
    super(message, "auth_error", { status: options?.status ?? 401, details: options?.details });
  }
}

/** 422 (or 400) — invalid request parameters. Never retried. */
export class TavilyValidationError extends TavilyError {
  constructor(message: string, options?: { status?: number; details?: unknown }) {
    super(message, "validation_error", {
      status: options?.status ?? 422,
      details: options?.details,
    });
  }
}

/** 429 — rate limited / out of credits. Retryable. */
export class TavilyRateLimitError extends TavilyError {
  constructor(message: string, options?: { status?: number; details?: unknown }) {
    super(message, "rate_limit_error", {
      status: options?.status ?? 429,
      details: options?.details,
    });
  }
}

/** Request exceeded the configured timeout. Retryable. */
export class TavilyTimeoutError extends TavilyError {
  constructor(message: string, options?: { details?: unknown; cause?: unknown }) {
    super(message, "timeout_error", { details: options?.details, cause: options?.cause });
  }
}

/** 5xx — upstream server error. Retryable. */
export class TavilyServerError extends TavilyError {
  constructor(message: string, options?: { status?: number; details?: unknown }) {
    super(message, "server_error", {
      status: options?.status ?? 500,
      details: options?.details,
    });
  }
}

/**
 * Extract a human-readable message from a Tavily error response body.
 *
 * The API returns errors in a few shapes:
 *   - { "detail": { "error": "Unauthorized: ..." } }   (401)
 *   - { "detail": [ { "type", "loc", "msg", "input" } ] } (422 validation)
 *   - { "detail": "some string" }
 */
function extractMessage(body: unknown, fallback: string): string {
  if (typeof body === "string" && body.trim().length > 0) {
    return body;
  }
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) {
      return detail;
    }
    if (detail && typeof detail === "object" && !Array.isArray(detail) && "error" in detail) {
      const err = (detail as { error: unknown }).error;
      if (typeof err === "string" && err.trim().length > 0) {
        return err;
      }
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const msgs = detail
        .map((d) => {
          if (d && typeof d === "object" && "msg" in d) {
            const loc =
              "loc" in d && Array.isArray((d as { loc: unknown }).loc)
                ? ` (${(d as { loc: unknown[] }).loc.join(".")})`
                : "";
            return `${String((d as { msg: unknown }).msg)}${loc}`;
          }
          return undefined;
        })
        .filter((m): m is string => typeof m === "string");
      if (msgs.length > 0) {
        return msgs.join("; ");
      }
    }
  }
  return fallback;
}

/**
 * Map a non-2xx HTTP response to the appropriate {@link TavilyError} subclass.
 */
export function mapHttpError(status: number, body: unknown): TavilyError {
  if (status === 401 || status === 403) {
    return new TavilyAuthError(
      extractMessage(body, "Unauthorized: missing or invalid API key."),
      { status, details: body },
    );
  }
  if (status === 400 || status === 422) {
    return new TavilyValidationError(
      extractMessage(body, "Invalid request parameters."),
      { status, details: body },
    );
  }
  if (status === 429) {
    return new TavilyRateLimitError(
      extractMessage(body, "Rate limit exceeded or out of credits."),
      { status, details: body },
    );
  }
  if (status >= 500) {
    return new TavilyServerError(
      extractMessage(body, `Tavily server error (HTTP ${status}).`),
      { status, details: body },
    );
  }
  return new TavilyError(
    extractMessage(body, `Unexpected HTTP error (status ${status}).`),
    "unknown_error",
    { status, details: body },
  );
}

/**
 * MCP tool result shape for an error. The MCP SDK expects tool handlers to
 * return `{ content: [...], isError: true }` for recoverable errors so the
 * model can read and react to them.
 */
export type ToolErrorResult = {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
};

/**
 * Convert any thrown value into an MCP-safe tool error payload. All output is
 * passed through {@link redact} to guarantee no API key leaks back to the model
 * or the transport.
 */
export function toToolError(err: unknown): ToolErrorResult {
  let payload: {
    error: string;
    code: TavilyErrorCode;
    status?: number;
    details?: unknown;
  };

  if (err instanceof TavilyError) {
    payload = {
      error: err.message,
      code: err.code,
      status: err.status,
      details: err.details,
    };
  } else if (err instanceof Error) {
    payload = { error: err.message, code: "unknown_error" };
  } else {
    payload = { error: "Unknown error", code: "unknown_error", details: err };
  }

  const safe = redactObject(payload);
  const text = JSON.stringify(safe, null, 2);

  return {
    isError: true,
    content: [{ type: "text", text }],
  };
}
