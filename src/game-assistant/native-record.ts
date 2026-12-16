import { recordHelperBinary, runRecordHelper } from "./native-helper";
import type { HttpClient, HttpRequest } from "./miyoushe/client";

/**
 * Transport that sends record requests through Apple's networking stack
 * instead of a curl subprocess.
 *
 * MiHoYo's risk control fingerprints the TLS/HTTP client, so a curl process
 * that claims to be miHoYoBBS is rejected no matter how exact the headers are.
 * `yaaglm-record --http -` uses URLSession inside our own helper binary. The
 * request payload (including the Cookie header) is piped over stdin so it
 * never appears in argv or gets written to a temporary file.
 */

export const transportState: { value: "helper" | "unavailable" } = {
  value: "unavailable",
};

/** True when the packaged helper is present (macOS-only sidecar). */
export async function nativeRecordAvailable(): Promise<boolean> {
  return (await recordHelperBinary()) !== null;
}

/** True when the optional WKWebView captcha helper is packaged. */
export async function nativeCaptchaAvailable(): Promise<boolean> {
  return (await recordHelperBinary()) !== null;
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.trim());
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export const nativeHttp: HttpClient = async (request: HttpRequest) => {
  const result = await runRecordHelper(
    ["--http-b64", "-"],
    JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers ?? {},
      body: request.body ?? null,
    }),
    30_000
  );
  if (result.exitCode !== 0) {
    const reason = String(result.stdErr ?? "").trim();
    throw new Error(reason || `原生请求失败（${result.exitCode}）`);
  }
  transportState.value = "helper";
  return decodeBase64Utf8(String(result.stdOut ?? ""));
};

export type NativeCaptchaResult = {
  geetest_challenge?: string;
  geetest_validate?: string;
  geetest_seccode?: string;
  error?: string;
};

function parseCaptchaPayload(text: string): NativeCaptchaResult | null {
  const output = text.trim();
  if (!output) return null;
  try {
    return JSON.parse(output) as NativeCaptchaResult;
  } catch {
    return null;
  }
}

/** Shows the Geetest widget in a WKWebView helper and returns its payload. */
export async function nativeCaptcha(
  gt: string,
  challenge: string
): Promise<NativeCaptchaResult | null> {
  if (!(await nativeCaptchaAvailable())) return null;
  try {
    const result = await runRecordHelper(
      ["--captcha", gt, challenge],
      undefined,
      260_000
    );
    return parseCaptchaPayload(result.stdOut) ?? { error: "no-output" };
  } catch {
    return null;
  }
}

/** Removes Cookie-bearing request files written by builds before v40. */
export async function purgeLegacyRequestFiles(): Promise<void> {
  try {
    const cache = await Neutralino.os.getPath("cache");
    for (const name of [
      "yaaglm-helper-request.json",
      "yaaglm-request.json",
      "yaaglm-record-request.js",
    ]) {
      try {
        await Neutralino.filesystem.removeFile(`${cache}/${name}`);
      } catch {
        /* already gone */
      }
    }
  } catch {
    /* cache path unavailable */
  }
}
