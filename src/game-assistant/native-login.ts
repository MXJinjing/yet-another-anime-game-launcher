import { build } from "@platform/shell";
import { resolveSidecarPath } from "../platform/neutralino/sidecar";
import type { AssistantGame, GameRole } from "./types";

type NativeCookie = {
  name?: unknown;
  value?: unknown;
};

type NativeBindingRole = {
  game_biz?: unknown;
  game_role_id?: unknown;
  nickname?: unknown;
  level?: unknown;
  region?: unknown;
  region_name?: unknown;
};

type NativePayload = {
  cookies?: NativeCookie[];
  cookieNames?: string[];
  error?: string;
  message?: string;
  logPath?: string;
  rolesPayload?:
    | NativeBindingRole[]
    | { list?: NativeBindingRole[]; retcode?: number };
};

export type NativeLoginResult = {
  cookie: string;
  roles: GameRole[];
};

const GAME_BIZ: Record<string, AssistantGame> = {
  hk4e_cn: "genshin",
  hkrpg_cn: "starrail",
};

function mapRoles(payload: NativePayload["rolesPayload"]): GameRole[] {
  const list = Array.isArray(payload) ? payload : payload?.list ?? [];
  return list.flatMap(raw => {
    const biz = typeof raw.game_biz === "string" ? raw.game_biz : "";
    const game = GAME_BIZ[biz];
    const uid =
      typeof raw.game_role_id === "number"
        ? String(raw.game_role_id)
        : typeof raw.game_role_id === "string"
        ? raw.game_role_id
        : "";
    if (!game || !uid) return [];
    return [
      {
        game,
        gameBiz: biz,
        uid,
        server: typeof raw.region === "string" ? raw.region : "",
        nickname: typeof raw.nickname === "string" ? raw.nickname : "未命名",
        level: typeof raw.level === "number" ? raw.level : 0,
        regionName:
          typeof raw.region_name === "string" ? raw.region_name : undefined,
        region: typeof raw.region === "string" ? raw.region : undefined,
      },
    ];
  });
}

export class NativeLoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeLoginError";
  }
}

const IGNORED_COOKIES = new Set([
  "SERVERID",
  "SERVERCORSID",
  "aliyungf_tc",
  "MIHOYO_LOGIN_PLATFORM_LIFECYCLE_ID",
]);

/**
 * Opens the WKWebView login helper. Unlike Safari's `document.cookie`, the
 * helper can read HttpOnly cookies from its own website data store.
 */
export async function openNativeCookieLogin(): Promise<NativeLoginResult> {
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

  const cookies = (payload.cookies ?? []).flatMap(cookie => {
    if (typeof cookie.name !== "string" || typeof cookie.value !== "string") {
      return [];
    }
    if (!cookie.name || !cookie.value) return [];
    if (IGNORED_COOKIES.has(cookie.name)) return [];
    return [`${cookie.name}=${cookie.value}`];
  });
  // The helper terminates through NSApp.terminate, so the process exit code
  // can differ from 0 even when it printed a full cookie set. Trust the payload
  // as long as it actually contains cookies.
  if (cookies.length === 0) {
    if (payload.error === "cancelled") {
      throw new NativeLoginError("登录窗口已关闭，没有读取 Cookie。");
    }
    const names = (payload.cookieNames ?? []).join(", ");
    throw new NativeLoginError(
      payload.message ??
        (names
          ? `登录窗口只拿到了这些 Cookie：${names}`
          : "登录窗口没有读取到米游社 Cookie。")
    );
  }
  return { cookie: cookies.join("; "), roles: mapRoles(payload.rolesPayload) };
}
