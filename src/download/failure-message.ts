import type { LocaleTextKey } from "@locale";

/**
 * Maps an internal DownloadFailedError to a localized, user-actionable message
 * without exposing raw English aria2 output. Extracts an HTTP status code or an
 * aria2 numeric code when present so users can tell network failures apart from
 * launcher bugs.
 */
export function downloadFailureLocaleContent(error: unknown): {
  key: LocaleTextKey;
  args: string[];
} {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
      ? error
      : "";
  const httpStatus =
    /\bstatus=(\d{3})\b/i.exec(message) ?? /\bHTTP\s+(\d{3})\b/i.exec(message);
  if (httpStatus) {
    return { key: "DOWNLOAD_FAILED_HTTP_STATUS", args: [httpStatus[1]] };
  }
  const aria2Code = /\bcode\s+(\d+)\b/i.exec(message);
  if (aria2Code) {
    return { key: "DOWNLOAD_FAILED_ERROR_CODE", args: [aria2Code[1]] };
  }
  return { key: "DOWNLOAD_FAILED_NETWORK_HINT", args: [] };
}
