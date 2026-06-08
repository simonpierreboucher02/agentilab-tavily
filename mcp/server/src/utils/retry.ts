import { logger } from "../logger.js";
import { TavilyRateLimitError } from "../errors.js";

export interface RetryOptions {
  /** Maximum number of retries (in addition to the initial attempt). */
  maxRetries: number;
  /** Predicate deciding whether a thrown error is retryable. */
  isRetryable?: (e: unknown) => boolean;
  /** Base delay in milliseconds for the exponential backoff. */
  baseDelayMs?: number;
  /** Upper bound for any single backoff delay. */
  maxDelayMs?: number;
}

/**
 * Default retry predicate: retry on rate-limit errors and any error carrying a
 * 5xx HTTP status.
 */
export function defaultIsRetryable(e: unknown): boolean {
  if (e instanceof TavilyRateLimitError) {
    return true;
  }
  const status = (e as { status?: unknown } | null | undefined)?.status;
  return typeof status === "number" && status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes `fn`, retrying on retryable failures using exponential backoff with
 * full jitter. Delays are logged to stderr via the shared logger.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions,
): Promise<T> {
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const maxDelayMs = opts.maxDelayMs ?? 20_000;
  const maxRetries = Math.max(0, opts.maxRetries);

  let attempt = 0;

  for (;;) {
    try {
      return await fn();
    } catch (err) {
      const canRetry = attempt < maxRetries && isRetryable(err);
      if (!canRetry) {
        throw err;
      }

      // Exponential backoff with full jitter: random in [0, min(cap, base*2^n)].
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const delay = Math.floor(Math.random() * exp);

      attempt += 1;
      logger.warn(
        `retry attempt ${attempt}/${maxRetries} after error; sleeping ${delay}ms`,
        { error: err instanceof Error ? err.message : String(err) },
      );

      await sleep(delay);
    }
  }
}
