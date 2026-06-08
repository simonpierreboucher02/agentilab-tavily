/**
 * Secret-redaction helpers shared by the logger and error mapping so that
 * Tavily API keys and bearer tokens never leak into logs or tool responses.
 */

// Tavily keys look like `tvly-xxxxxxxx` (and dev variants like `tvly-dev-...`).
const TAVILY_KEY_RE = /tvly-[A-Za-z0-9_-]+/g;
// `Bearer <token>` headers in arbitrary text.
const BEARER_RE = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;

const REDACTED = "[REDACTED]";

/** Field names whose values should always be redacted. */
const SENSITIVE_KEY_RE = /(api[-_]?key|apikey|authorization|token|secret|password|bearer)/i;

/**
 * Masks Tavily API keys and bearer tokens within a free-form string.
 */
export function redact(input: string): string {
  if (typeof input !== "string") {
    return input;
  }
  return input
    .replace(BEARER_RE, `$1${REDACTED}`)
    .replace(TAVILY_KEY_RE, REDACTED);
}

/**
 * Deep-clones a value, redacting any string content and any field whose key
 * name looks like a credential. Safe to call on errors, params, or responses
 * before logging.
 */
export function redactObject<T>(obj: T, seen = new WeakSet<object>()): T {
  if (obj == null) {
    return obj;
  }

  if (typeof obj === "string") {
    return redact(obj) as unknown as T;
  }

  if (typeof obj !== "object") {
    return obj;
  }

  // Guard against circular references.
  if (seen.has(obj as object)) {
    return obj;
  }
  seen.add(obj as object);

  if (Array.isArray(obj)) {
    return obj.map((item) => redactObject(item, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = REDACTED;
    } else {
      out[key] = redactObject(value, seen);
    }
  }
  return out as unknown as T;
}

/**
 * Returns a redacted deep clone of `obj` suitable for emitting to clients or
 * logs. Alias of {@link redactObject} with a clearer call-site name.
 */
export function sanitizeOutput<T>(obj: T): T {
  return redactObject(obj);
}
