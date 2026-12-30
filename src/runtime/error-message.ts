/**
 * Formats an unknown rejection value for user-facing messages.
 *
 * Neutralino spawn failures and JSON-RPC errors often reject with plain
 * objects (for example `{ message: "..." }`) instead of `Error` instances;
 * `String(error)` turns those into an unhelpful `[object Object]`.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    if ("message" in error && typeof error.message === "string") {
      return error.message;
    }
    try {
      return JSON.stringify(error) ?? String(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}
