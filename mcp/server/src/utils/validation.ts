import type { ZodType } from "zod";
import { TavilyValidationError } from "../errors.js";

/**
 * Validates `input` against a Zod schema using `safeParse`. On failure, throws a
 * {@link TavilyValidationError} whose message enumerates each field issue in an
 * agent-friendly format (so the model can self-correct its tool call).
 *
 * @param schema The Zod schema to validate against.
 * @param input Raw, untrusted input (typically MCP tool arguments).
 * @param toolName Name of the tool, included in the error message.
 */
export function validateInput<T>(
  schema: ZodType<T>,
  input: unknown,
  toolName: string,
): T {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `- ${path}: ${issue.message}`;
    })
    .join("\n");

  throw new TavilyValidationError(
    `Invalid input for tool "${toolName}":\n${issues}`,
  );
}
