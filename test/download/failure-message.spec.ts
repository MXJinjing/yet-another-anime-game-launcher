import { describe, expect, it } from "vitest";
import { downloadFailureLocaleContent } from "@src/download/failure-message";

describe("downloadFailureLocaleContent", () => {
  it("extracts HTTP status from aria2 status error messages", () => {
    expect(
      downloadFailureLocaleContent(
        new Error(
          "aria2 download failed: code 29 - Download aborted. status=502"
        )
      )
    ).toEqual({ key: "DOWNLOAD_FAILED_HTTP_STATUS", args: ["502"] });
  });

  it("extracts HTTP status from HTTP prefix or case-insensitive forms", () => {
    expect(
      downloadFailureLocaleContent(new Error("Server replied HTTP 403"))
    ).toEqual({ key: "DOWNLOAD_FAILED_HTTP_STATUS", args: ["403"] });
  });

  it("falls back to aria2 numeric code when HTTP status is absent", () => {
    expect(
      downloadFailureLocaleContent(new Error("aria2 download failed: code 19"))
    ).toEqual({ key: "DOWNLOAD_FAILED_ERROR_CODE", args: ["19"] });
  });

  it("returns generic hint for unknown or non-string errors", () => {
    expect(
      downloadFailureLocaleContent(new Error("network socket closed"))
    ).toEqual({ key: "DOWNLOAD_FAILED_NETWORK_HINT", args: [] });
    expect(downloadFailureLocaleContent(null)).toEqual({
      key: "DOWNLOAD_FAILED_NETWORK_HINT",
      args: [],
    });
  });
});
