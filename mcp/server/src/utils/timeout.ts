import { TavilyTimeoutError } from "../errors.js";

/**
 * Runs an async function with an abort-based timeout.
 *
 * The provided function receives an {@link AbortSignal} that is aborted once
 * `ms` milliseconds have elapsed. If the timeout fires before `fn` settles, a
 * {@link TavilyTimeoutError} is thrown. The function is responsible for wiring
 * the signal into whatever underlying I/O it performs (e.g. `fetch`).
 *
 * @param label Human-readable label used in the timeout error message.
 * @param ms Timeout in milliseconds. Non-positive values disable the timeout.
 * @param fn Function to execute, receiving the abort signal.
 */
export async function withTimeout<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();

  if (!Number.isFinite(ms) || ms <= 0) {
    // No timeout requested; run with a live (never-aborted) signal.
    return fn(controller.signal);
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);

  try {
    return await fn(controller.signal);
  } catch (err) {
    if (timedOut) {
      throw new TavilyTimeoutError(`${label} timed out after ${ms}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
