import { build } from "@platform/shell";

const MIYOUSHE_URL = "https://www.miyoushe.com/";

export class SafariLoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafariLoginError";
  }
}

async function runAppleScript(lines: string[]): Promise<string> {
  const segments = ["osascript", ...lines.flatMap(line => ["-e", line])];
  const result = await Neutralino.os.execCommand(build(segments), {});
  if (result.exitCode !== 0) {
    const detail = `${result.stdErr ?? ""}\n${result.stdOut ?? ""}`.trim();
    if (
      /Not authorized to send Apple events|not authorized to send Apple events/i.test(
        detail
      )
    ) {
      throw new SafariLoginError(
        "Safari 没有允许自动读取。请到 系统设置 → 隐私与安全性 → 自动化，允许豆包控制 Safari 后重试。"
      );
    }
    if (
      /do JavaScript|JavaScript from Apple Events|not allowed/i.test(detail)
    ) {
      throw new SafariLoginError(
        "请在 Safari 的开发菜单里勾选“允许来自 Apple 事件的 JavaScript”，然后再点一次读取。"
      );
    }
    throw new SafariLoginError(
      detail
        ? `Safari 操作失败：${detail.slice(0, 240)}`
        : "Safari 操作失败，请确认 Safari 已打开并登录米游社。"
    );
  }
  return (result.stdOut ?? "").trim();
}

export async function openSafariLogin(): Promise<void> {
  await runAppleScript([
    'tell application "Safari"',
    "activate",
    `make new document with properties {URL:"${MIYOUSHE_URL}"}`,
    "end tell",
  ]);
}

export async function readSafariCookie(): Promise<string> {
  const output = await runAppleScript([
    'tell application "Safari"',
    'if (count of windows) is 0 then return "__NO_WINDOW__"',
    "set currentURL to URL of current tab of front window",
    'if currentURL does not contain "miyoushe.com" then return "__WRONG_PAGE__"',
    'set cookieText to do JavaScript "document.cookie" in current tab of front window',
    'if cookieText is missing value then return "__NO_COOKIE__"',
    "return cookieText",
    "end tell",
  ]);

  if (output === "__NO_WINDOW__") {
    throw new SafariLoginError("没有找到 Safari 窗口，请先打开米游社登录页。");
  }
  if (output === "__WRONG_PAGE__") {
    throw new SafariLoginError(
      "Safari 当前页面不是米游社，请切换到 miyoushe.com 页面后再读取。"
    );
  }
  if (output === "__NO_COOKIE__" || !output) {
    throw new SafariLoginError(
      "Safari 没有返回 Cookie，请确认已经登录米游社，并允许来自 Apple 事件的 JavaScript。"
    );
  }
  return output;
}

export { MIYOUSHE_URL };
