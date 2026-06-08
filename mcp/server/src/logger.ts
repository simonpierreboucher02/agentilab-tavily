/**
 * Structured JSON logger that writes exclusively to stderr.
 *
 * stdout is reserved for the MCP stdio JSON-RPC channel; writing logs there
 * would corrupt the protocol stream. Every payload is passed through
 * `redact()` so API keys never appear in logs. The active level is controlled
 * by the `LOG_LEVEL` env var (default "info").
 */

import { redactObject } from "./utils/sanitize.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

// Resolved once at module load. Restart the process to change the level.
const activeLevel: LogLevel = resolveLevel();
const activePriority = LEVEL_PRIORITY[activeLevel];

function write(level: LogLevel, message: string, meta?: unknown): void {
  if (LEVEL_PRIORITY[level] < activePriority) {
    return;
  }

  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message,
  };

  if (meta !== undefined) {
    entry.meta = redactObject(meta);
  }

  let line: string;
  try {
    line = JSON.stringify(redactObject(entry));
  } catch {
    // Guard against circular structures or non-serializable meta.
    line = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message,
      meta: "[unserializable]",
    });
  }

  process.stderr.write(line + "\n");
}

export const logger = {
  level: activeLevel,
  debug: (message: string, meta?: unknown): void => write("debug", message, meta),
  info: (message: string, meta?: unknown): void => write("info", message, meta),
  warn: (message: string, meta?: unknown): void => write("warn", message, meta),
  error: (message: string, meta?: unknown): void => write("error", message, meta),
};
