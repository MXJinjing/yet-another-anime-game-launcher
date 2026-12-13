import { build } from "@platform/shell";
import { resolveSidecarPath } from "../platform/neutralino/sidecar";

type NativeCookie = {
  name?: unknown;
  value?: unknown;
};

type NativePayload = {
  cookies?: NativeCookie[];
  error?: string;
  message?: string;
};

export class NativeLoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeLoginError";
  }
}

/**
 * Opens the WKWebView login helper. Unlike Safari's `document.cookie`, the
 * helper can read HttpOnly cookies from its own website data store.
 */
export async function openNativeCookieLogin(): Promise<string> {
  const binary = await resolveSidecarPath(
    "YaaglmCookieLogin.app/Contents/MacOS/yaaglm-cookie-login"
  );
  const result = await Neutralino.os.execCommand(build([binary]), {});
  const output = (result.stdOut ?? "").trim();
  const stderr = (result.stdErr ?? "").trim();
  if (!output) {
    throw new NativeLoginError(
      stderr
        ? `登录窗口启动失败：${stderr.slice(-300)}`
        : "登录窗口没有返回 Cookie，请重新打开登录窗口后再试。"
    );
  }

  let payload: NativePayload;
  try {
    payload = JSON.parse(output) as NativePayload;
  } catch {
    throw new NativeLoginError("登录窗口返回了无法解析的数据。");
  }

  if (payload.error || result.exitCode !== 0) {
    throw new NativeLoginError(
      payload.message ??
        (payload.error === "cancelled"
          ? "登录窗口已关闭，没有读取 Cookie。"
          : "登录窗口没有读取到完整 Cookie。")
    );
  }

  const cookies = (payload.cookies ?? []).flatMap(cookie => {
    if (typeof cookie.name !== "string" || typeof cookie.value !== "string") {
      return [];
    }
    if (!cookie.name || !cookie.value) return [];
    return [`${cookie.name}=${cookie.value}`];
  });
  if (cookies.length === 0) {
    throw new NativeLoginError("登录窗口没有读取到米游社 Cookie。");
  }
  return cookies.join("; ");
}
