import { build } from "@platform/shell";
import {
  offSpawnedProcess,
  onSpawnedProcess,
  spawnProcess,
} from "../platform/neutralino";
import type { HttpClient, HttpRequest } from "./miyoushe/client";

/**
 * Transport that sends record requests through Apple's networking stack
 * instead of a curl subprocess.
 *
 * MiHoYo's risk control fingerprints the TLS/HTTP client, so a curl process
 * that claims to be miHoYoBBS is rejected no matter how exact the headers are.
 * `osascript` runs as a normal macOS app process and exposes NSURLSession
 * through the ObjC bridge, which gives us the same stack a native client uses
 * without having to ship and sign another binary. Every caller falls back to
 * curl if anything here is unavailable.
 */

const JXA_SOURCE = `ObjC.import('Foundation');

function run(argv) {
  const path = argv[0];
  const text = ObjC.unwrap(
    $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null)
  );
  const spec = JSON.parse(text);
  const request = $.NSMutableURLRequest.requestWithURL($.NSURL.URLWithString(spec.url));
  request.HTTPMethod = spec.method;
  request.timeoutInterval = 25;
  const headers = spec.headers || {};
  for (const key in headers) {
    request.setValueForHTTPHeaderField($(String(headers[key])), $(key));
  }
  if (spec.body) {
    request.HTTPBody = $(spec.body).dataUsingEncoding($.NSUTF8StringEncoding);
  }

  let body = '';
  let failure = '';
  let done = false;
  const task = $.NSURLSession.sharedSession.dataTaskWithRequestCompletionHandler(
    request,
    (data, response, error) => {
      if (error) {
        failure = ObjC.unwrap(error.localizedDescription);
      } else if (data) {
        const decoded = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
        body = decoded ? ObjC.unwrap(decoded) : '';
      }
      done = true;
    }
  );
  task.resume();
  const deadline = Date.now() + 30000;
  while (!done && Date.now() < deadline) {
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
  }
  if (!done) {
    task.cancel();
    throw new Error('timeout');
  }
  if (failure) {
    throw new Error(failure);
  }
  return body;
}`;

export const transportState: { value: "helper" | "osascript" | "curl" } = {
  value: "curl",
};

let helperPath: string | undefined;
let helperReady: boolean | undefined;

/** True when the packaged helper binary can be used as the transport. */
async function recordHelperAvailable(): Promise<boolean> {
  if (helperReady !== undefined) return helperReady;
  try {
    const { resolveSidecarPath } = await import(
      "../platform/neutralino/sidecar"
    );
    const path = await resolveSidecarPath("yaaglm-record");
    await Neutralino.filesystem.getStats(path);
    helperPath = path;
    helperReady = true;
  } catch {
    helperReady = false;
  }
  return helperReady;
}

/**
 * Sends one request through the codesigned helper's URLSession. Same stack as
 * `osascript`, but the process is ours: no ObjC bridge, no AppleScript runtime,
 * and the binary carries the same ad-hoc signature as the rest of the app.
 */
async function helperHttp(request: HttpRequest): Promise<string> {
  const cache = await Neutralino.os.getPath("cache");
  const specPath = `${cache}/yaaglm-helper-request.json`;
  await Neutralino.filesystem.writeFile(
    specPath,
    JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers ?? {},
      body: request.body ?? null,
    })
  );
  await Neutralino.os.execCommand(`chmod 600 "${specPath}"`, {});
  const result = await Neutralino.os.execCommand(
    `"${helperPath}" --http "${specPath}"`,
    {}
  );
  if (result.exitCode !== 0) {
    throw new Error(
      String(result.stdErr ?? "").trim() || `helper ${result.exitCode}`
    );
  }
  return String(result.stdOut ?? "");
}

let transportReady: boolean | undefined;
let captchaReady: boolean | undefined;
let scriptPath: string | undefined;

/** True on macOS, where osascript can reach NSURLSession. */
export async function nativeRecordAvailable(): Promise<boolean> {
  if (transportReady !== undefined) return transportReady;
  try {
    const os = await Neutralino.os.getEnv("OS");
    transportReady = os === "Darwin";
  } catch {
    transportReady = false;
  }
  return transportReady;
}

/** True when the optional WKWebView captcha helper is packaged. */
export async function nativeCaptchaAvailable(): Promise<boolean> {
  if (captchaReady !== undefined) return captchaReady;
  try {
    const { resolveSidecarPath } = await import(
      "../platform/neutralino/sidecar"
    );
    const path = await resolveSidecarPath("yaaglm-record");
    await Neutralino.filesystem.getStats(path);
    captchaReady = true;
  } catch {
    captchaReady = false;
  }
  return captchaReady;
}

async function ensureScript(): Promise<string> {
  if (scriptPath) return scriptPath;
  const cache = await Neutralino.os.getPath("cache");
  const path = `${cache}/yaaglm-record-request.js`;
  await Neutralino.filesystem.writeFile(path, JXA_SOURCE);
  await Neutralino.os.execCommand(`chmod 600 "${path}"`, {});
  scriptPath = path;
  return path;
}

export const nativeHttp: HttpClient = async (request: HttpRequest) => {
  if (await recordHelperAvailable()) {
    try {
      const body = await helperHttp(request);
      transportState.value = "helper";
      return body;
    } catch {
      /* fall through to osascript */
    }
  }
  const script = await ensureScript();
  const cache = await Neutralino.os.getPath("cache");
  const specPath = `${cache}/yaaglm-request.json`;
  await Neutralino.filesystem.writeFile(
    specPath,
    JSON.stringify({
      method: request.method,
      url: request.url,
      headers: request.headers ?? {},
      body: request.body ?? null,
    })
  );
  await Neutralino.os.execCommand(`chmod 600 "${specPath}"`, {});
  const result = await Neutralino.os.execCommand(
    build(["osascript", "-l", "JavaScript", script, specPath]),
    {}
  );
  if (result.exitCode !== 0) {
    const reason = String(result.stdErr ?? "").trim();
    throw new Error(reason || `原生请求失败（${result.exitCode}）`);
  }
  transportState.value = "osascript";
  return String(result.stdOut ?? "");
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

/**
 * Runs the captcha helper without blocking the launcher.
 *
 * `execCommand` only resolves once the child exits, so the modal would freeze
 * for as long as the slider window stays open. spawnProcess streams stdout as
 * events instead and we settle on the exit event.
 */
async function spawnCaptcha(command: string): Promise<NativeCaptchaResult> {
  const { id } = await spawnProcess(command);
  return new Promise<NativeCaptchaResult>(resolve => {
    let buffer = "";
    let settled = false;
    const finish = (value: NativeCaptchaResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      void offSpawnedProcess(handler);
      resolve(value);
    };
    const handler: Neutralino.events.Handler<
      Neutralino.os.SpawnProcessResult
    > = event => {
      const detail = event?.detail;
      if (!detail || detail.id !== id) return;
      if (detail.action === "stdOut" && detail.data) buffer += detail.data;
      if (detail.action === "exit") {
        finish(parseCaptchaPayload(buffer) ?? { error: "no-output" });
      }
    };
    const timer = window.setTimeout(
      () => finish({ error: "timeout" }),
      260_000
    );
    void onSpawnedProcess(handler);
  });
}

/** Shows the Geetest widget in a WKWebView helper and returns its payload. */
export async function nativeCaptcha(
  gt: string,
  challenge: string
): Promise<NativeCaptchaResult | null> {
  if (!(await nativeCaptchaAvailable())) return null;
  const { resolveSidecarPath } = await import("../platform/neutralino/sidecar");
  const binary = await resolveSidecarPath("yaaglm-record");
  try {
    return await spawnCaptcha(
      build(["exec", binary, "--captcha", gt, challenge])
    );
  } catch {
    const result = await Neutralino.os.execCommand(
      build([binary, "--captcha", gt, challenge]),
      {}
    );
    return parseCaptchaPayload(String(result.stdOut ?? ""));
  }
}
