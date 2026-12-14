import { build } from "@platform/shell";
import { accountIdFromCookie, parseCookie, validateRoleCookie } from "./cookie";
import {
  generateDs,
  generateDs1,
  pythonJson,
  randomDeviceId,
  randomHex,
  randomUuid,
} from "./primitives";
import { toSvg } from "../vendor/qr";
import { attachGenshinScore, attachStarRailScore, property } from "../score";
import type {
  AssistantGame,
  GameRole,
  GenshinCharacter,
  GenshinNote,
  HsrCharacter,
  NewsPost,
  SignClaimResult,
  SignInfo,
  StarRailNote,
} from "../types";

const TAKUMI_URL = "https://api-takumi.mihoyo.com";
const RECORD_URL = "https://api-takumi-record.mihoyo.com/game_record/app";
const CN_DS_SALT = "xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs";
const CN_SIGN_DS_SALT = "LyD1rXqMv2GJhnwdvCBjFOKGiKuLY3aO";
// The CN app identifiers the record APIs expect when the Cookie comes from
// the web passport (v2 tokens) instead of the v1 ltoken/stoken pair.
const CN_APP_ID = "bll8iq97cem8";
const CN_APP_CHANNEL = "miyousheluodi";
const RECORD_APP_VERSION = "2.40.1";
const SIGN_APP_VERSION = "2.70.1";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Everything below mirrors EagleClark/dsh-genshin-account (MIT): the record
// APIs pair a session with one stable device, and a few endpoints refuse to
// answer unless `x-rpc-device_fp` is present. Minting a fresh id per request is
// exactly the "unknown device replaying a stolen cookie" signal that triggers
// the geetest wall.
const DEVICE_MODEL = "M2101K9C";
const DEVICE_PRODUCT = "OP5913L1";
const DEVICE_SYS = "13";

function webviewUserAgent(appVersion: string) {
  return (
    `Mozilla/5.0 (Linux; Android 12; ${currentDeviceId()}) ` +
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.73 " +
    `Mobile Safari/537.36 miHoYoBBS/${appVersion}`
  );
}

function fingerprintExtensions() {
  const id = currentDeviceId().toUpperCase();
  return {
    proxyStatus: "0",
    accelerometer: "-0.159515x-0.830887x-0.682495",
    ramCapacity: "3746",
    IDFV: id,
    gyroscope: "-0.191951x-0.112927x0.632637",
    isJailBreak: "0",
    model: "iPhone12,5",
    ramRemain: "115",
    chargeStatus: "1",
    networkType: "WIFI",
    vendor: "--",
    osVersion: "17.0.2",
    batteryStatus: "50",
    screenSize: "414x896",
    cpuCores: "6",
    appMemory: "55",
    romCapacity: "488153",
    romRemain: "157348",
    cpuType: "CPU_TYPE_ARM64",
    magnetometer: "-84.426331x-89.708435x-37.117889",
  };
}

let deviceFpCache = "";
let deviceFpAt = 0;
const DEVICE_FP_TTL = 7 * 24 * 60 * 60 * 1000;

/** Mint (or reuse) the `x-rpc-device_fp` the record endpoints expect. */
async function ensureDeviceFp(): Promise<string> {
  if (deviceFpCache && Date.now() - deviceFpAt < DEVICE_FP_TTL) {
    return deviceFpCache;
  }
  const deviceId = currentDeviceId();
  const body = JSON.stringify({
    device_id: deviceId.toUpperCase(),
    seed_id: randomUuid(),
    platform: "1",
    seed_time: String(Date.now()),
    ext_fields: JSON.stringify(fingerprintExtensions()),
    app_name: "bbs_cn",
    device_fp: "38d7ee834d1e9",
  });
  try {
    const res = await curlHttpRaw({
      method: "POST",
      url: "https://public-data-api.mihoyo.com/device-fp/api/getFp",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": webviewUserAgent(RECORD_APP_VERSION),
        Origin: "https://webstatic.mihoyo.com",
        Referer: "https://webstatic.mihoyo.com",
      },
      body,
    });
    const json = JSON.parse(res.body) as { data?: { device_fp?: string } };
    const fp = json.data?.device_fp ?? "";
    if (fp) {
      deviceFpCache = fp;
      deviceFpAt = Date.now();
    }
    return fp;
  } catch {
    return "";
  }
}

const ACT_IDS: Record<AssistantGame, string> = {
  genshin: "e202311201442471",
  starrail: "e202304121516551",
};

const LUNA_PATHS: Record<AssistantGame, string> = {
  genshin: "hk4e",
  starrail: "hkrpg",
};

const SIGN_GAME_HEADERS: Record<AssistantGame, string> = {
  genshin: "hk4e",
  starrail: "hkrpg",
};

export type HttpRequest = {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
};

export type HttpClient = (request: HttpRequest) => Promise<string>;

export type MiyousheErrorKind =
  | "cookie"
  | "privacy"
  | "risk"
  | "network"
  | "api";

export class MiyousheError extends Error {
  constructor(
    readonly retcode: number,
    message: string,
    readonly kind: MiyousheErrorKind = "api"
  ) {
    super(message);
    this.name = "MiyousheError";
  }
}

type ApiEnvelope<T> = {
  retcode: number;
  message: string;
  data: T | null;
};

type RawRole = {
  game_biz?: string;
  game_uid?: string;
  game_role_id?: string;
  region?: string;
  nickname?: string;
  level?: number;
  region_name?: string;
};

type RawRecordCard = {
  has_role?: boolean;
  game_id?: number;
  game_role_id?: string;
  nickname?: string;
  region?: string;
  level?: number;
  region_name?: string;
};

type RawProperty = {
  property_type?: number;
  name?: string;
  value?: string | number;
  base?: string;
  add?: string;
  final?: string;
  info?: { name?: string };
};

type RawGenshinWeapon = {
  name?: string;
  icon?: string;
  rarity?: number;
  level?: number;
  affix_level?: number;
  main_property?: RawProperty;
  sub_property?: RawProperty;
};

type RawGenshinArtifact = {
  id?: number;
  name?: string;
  icon?: string;
  pos_name?: string;
  pos?: number;
  rarity?: number;
  level?: number;
  set?: { name?: string };
  main_property?: RawProperty;
  sub_property_list?: RawProperty[];
};

type RawGenshinSkill = {
  name?: string;
  level?: number;
};

type RawGenshinCharacter = {
  id?: number;
  name?: string;
  icon?: string;
  rarity?: number;
  element?: string;
  level?: number;
  fetter?: number;
  actived_constellation_num?: number;
  base?: RawGenshinCharacter;
  weapon?: RawGenshinWeapon;
  relics?: RawGenshinArtifact[];
  skills?: RawGenshinSkill[];
  selected_properties?: RawProperty[];
  base_properties?: RawProperty[];
  extra_properties?: RawProperty[];
  element_properties?: RawProperty[];
};

type RawGenshinDetailResponse = {
  list?: RawGenshinCharacter[];
  property_map?: Record<string, { name?: string }>;
};

type RawHsrEquip = {
  name?: string;
  icon?: string;
  rarity?: number;
  level?: number;
  rank?: number;
};

type RawHsrRelic = {
  id?: number;
  name?: string;
  icon?: string;
  rarity?: number;
  level?: number;
  main_property?: RawProperty;
  properties?: RawProperty[];
};

type RawHsrSkill = {
  point_type?: number;
  level?: number;
  skill_stages?: { name?: string }[];
};

type RawHsrCharacter = {
  id?: number;
  name?: string;
  icon?: string;
  rarity?: number;
  element?: string;
  base_type?: number;
  level?: number;
  rank?: number;
  equip?: RawHsrEquip;
  relics?: RawHsrRelic[];
  ornaments?: RawHsrRelic[];
  properties?: RawProperty[];
  skills?: RawHsrSkill[];
};

type RawHsrResponse = {
  avatar_list?: RawHsrCharacter[];
  property_info?: Record<string, { name?: string }>;
};

type RawGenshinNote = {
  current_resin?: number;
  max_resin?: number;
  resin_recovery_time?: string | number;
  finished_task_num?: number;
  total_task_num?: number;
  current_home_coin?: number;
  max_home_coin?: number;
  home_coin_recovery_time?: string | number;
  remain_resin_discount_num?: number;
  resin_discount_num_limit?: number;
};

type RawHsrNote = {
  current_stamina?: number;
  max_stamina?: number;
  stamina_recover_time?: string | number;
  accepted_epedition_num?: number;
  accepted_expedition_num?: number;
  total_expedition_num?: number;
  current_train_score?: number;
  max_train_score?: number;
  current_rogue_score?: number;
  max_rogue_score?: number;
  current_reserve_stamina?: number;
  is_reserve_stamina_full?: boolean;
};

const HSR_PATH_NAMES: Record<number, string> = {
  1: "毁灭",
  2: "巡猎",
  3: "智识",
  4: "同谐",
  5: "虚无",
  6: "存护",
  7: "丰饶",
  8: "记忆",
};

const HSR_SKILL_NAMES: Record<number, string> = {
  1: "普攻",
  2: "战技",
  3: "终结技",
  4: "天赋",
  5: "秘技",
  6: "忆灵技",
};

function asNumber(value: string | number | undefined, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function queryString(query: Record<string, string | number | undefined>) {
  const parts = Object.entries(query)
    .filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined
    )
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`
    );
  return parts.length ? `?${parts.join("&")}` : "";
}

function hasText(value: string | undefined): value is string {
  return Boolean(value && value.length > 0);
}

/** The default transport uses curl so the WebView never hits MiHoYo's CORS. */
export const curlHttp: HttpClient = async request => {
  const segments: string[] = [
    "curl",
    "-sS",
    "--compressed",
    "--max-time",
    "20",
    "--connect-timeout",
    "8",
    "-X",
    request.method,
  ];
  for (const [key, value] of Object.entries(request.headers)) {
    segments.push("-H", `${key}: ${value}`);
  }
  if (request.body !== undefined) {
    segments.push("--data-raw", request.body);
  }
  segments.push(request.url);

  // Never route this through `@runtime/command-runner`: it logs the full
  // command, which would put the user's Cookie in yaaglm.log.
  const result = await Neutralino.os.execCommand(build(segments), {});
  if (result.exitCode !== 0) {
    throw new MiyousheError(-1, "连接米游社失败，请检查网络后重试", "network");
  }
  return result.stdOut;
};

export type RawHttpResponse = { body: string; headers: string };

/** Same curl transport, but keeps the response head so Set-Cookie survives. */
export const curlHttpRaw = async (
  request: HttpRequest
): Promise<RawHttpResponse> => {
  const segments: string[] = [
    "curl",
    "-sS",
    "--compressed",
    "--max-time",
    "20",
    "--connect-timeout",
    "8",
    "-D",
    "-",
    "-X",
    request.method,
  ];
  for (const [key, value] of Object.entries(request.headers)) {
    segments.push("-H", `${key}: ${value}`);
  }
  if (request.body !== undefined) {
    segments.push("--data-raw", request.body);
  }
  segments.push(request.url);
  const result = await Neutralino.os.execCommand(build(segments), {});
  if (result.exitCode !== 0) {
    throw new MiyousheError(-1, "连接米游社失败，请检查网络后重试", "network");
  }
  const text = result.stdOut ?? "";
  const split = text.indexOf("\r\n\r\n");
  if (split < 0) return { body: text, headers: "" };
  return { body: text.slice(split + 4), headers: text.slice(0, split) };
};

export type MiyousheClient = ReturnType<typeof createMiyousheClient>;

let stableDeviceId = "";

export function setDeviceId(value: string) {
  stableDeviceId = value.trim();
}

export function currentDeviceId(): string {
  return stableDeviceId || randomDeviceId();
}

export function createMiyousheClient(http: HttpClient = curlHttp) {
  const PASSPORT =
    "https://passport-api.miyoushe.com/account/ma-cn-passport/web";

  function passportHeaders(): Record<string, string> {
    return {
      "x-rpc-app_id": CN_APP_ID,
      "x-rpc-device_id": currentDeviceId(),
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: "https://user.mihoyo.com",
      Referer: "https://user.mihoyo.com/",
      "User-Agent": USER_AGENT,
    };
  }

  async function createQrLogin(): Promise<{ url: string; ticket: string }> {
    const res = await curlHttpRaw({
      method: "POST",
      url: `${PASSPORT}/createQRLogin`,
      headers: passportHeaders(),
      body: "{}",
    });
    let json: {
      retcode?: number;
      message?: string;
      data?: { url?: string; ticket?: string };
    };
    try {
      json = JSON.parse(res.body);
    } catch {
      throw new MiyousheError(-1, "创建登录二维码失败：返回不是 JSON", "api");
    }
    if (json.retcode !== 0 || !json.data?.url) {
      throw new MiyousheError(
        json.retcode ?? -1,
        `创建登录二维码失败：${json.message ?? "无返回"}`,
        "api"
      );
    }
    return { url: json.data.url, ticket: String(json.data.ticket ?? "") };
  }

  async function queryQrLogin(
    ticket: string
  ): Promise<{ status: string; cookie?: string; uid?: string }> {
    const res = await curlHttpRaw({
      method: "POST",
      url: `${PASSPORT}/queryQRLoginStatus`,
      headers: passportHeaders(),
      body: JSON.stringify({ ticket }),
    });
    let json: {
      retcode?: number;
      message?: string;
      data?: { status?: string; user_info?: { aid?: string } };
    };
    try {
      json = JSON.parse(res.body);
    } catch {
      throw new MiyousheError(-1, "查询扫码状态失败：返回不是 JSON", "api");
    }
    if (json.retcode === -3501) return { status: "Expired" };
    if (json.retcode === -3505) return { status: "Canceled" };
    if (json.retcode !== 0) {
      throw new MiyousheError(
        json.retcode ?? -1,
        `查询扫码状态失败：${json.message ?? "无返回"}`,
        "api"
      );
    }
    const status = json.data?.status ? String(json.data.status) : "Created";
    if (status !== "Confirmed") return { status };
    const cookie = cookieFromSetCookie(res.headers);
    if (!cookie) {
      throw new MiyousheError(-1, "扫码已确认，但响应里没有 Set-Cookie", "api");
    }
    return {
      status,
      cookie,
      uid: json.data?.user_info?.aid ? String(json.data.user_info.aid) : "",
    };
  }

  function cookieFromSetCookie(headers: string): string {
    const wanted = [
      "ltuid_v2",
      "ltoken_v2",
      "ltmid_v2",
      "ltuid",
      "ltoken",
      "ltmid",
      "account_id_v2",
      "account_id",
      "cookie_token_v2",
      "cookie_token",
    ];
    const jar = new Map<string, string>();
    for (const line of headers.split(/\r?\n/)) {
      const match = /^set-cookie:\s*(.*)$/i.exec(line.trim());
      if (!match) continue;
      const first = match[1].split(";")[0];
      const index = first.indexOf("=");
      if (index <= 0) continue;
      const name = first.slice(0, index).trim();
      const value = first.slice(index + 1).trim();
      if (!wanted.includes(name) || !value) continue;
      jar.set(name, value);
    }
    return [...jar.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  let lastRiskPathValue = "";

  async function send<T>(
    cookie: string,
    request: Omit<HttpRequest, "headers"> & {
      headers?: Record<string, string>;
    }
  ): Promise<ApiEnvelope<T>> {
    const text = await http({
      ...request,
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        ...(request.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
        ...request.headers,
        Cookie: cookie,
      },
    });

    let envelope: ApiEnvelope<T>;
    try {
      envelope = JSON.parse(text) as ApiEnvelope<T>;
    } catch {
      throw new MiyousheError(-1, "米游社返回了无法解析的数据", "api");
    }
    if (typeof envelope.retcode !== "number") {
      throw new MiyousheError(-1, "米游社返回了异常数据", "api");
    }
    if ([1034, 10035, 5003, 10041, 10306].includes(envelope.retcode)) {
      try {
        lastRiskPathValue = new URL(request.url).pathname.replace(
          /^\/game_record\/app/,
          ""
        );
      } catch {
        lastRiskPathValue = "";
      }
    }
    return envelope;
  }

  function assertOk<T>(
    envelope: ApiEnvelope<T>,
    options: { allow?: number[]; context?: string } = {}
  ): T | null {
    if (envelope.retcode === 0) return envelope.data;
    if (options.allow?.includes(envelope.retcode)) return envelope.data;
    throw apiError(envelope.retcode, envelope.message, options.context);
  }

  function usesV2Tokens(cookie: string) {
    const map = parseCookie(cookie);
    return Boolean(
      map["ltoken_v2"] ||
        map["cookie_token_v2"] ||
        map["account_id_v2"] ||
        map["ltuid_v2"]
    );
  }

  // A 1034 means miHoYo wants a geetest challenge solved *for this exact
  // endpoint path*. Tokens are short-lived and purpose-specific (Snap.Hutao
  // keeps them per `x-rpc-challenge_path`), so they only live in memory.
  const challengeTokens = new Map<string, string>();

  function challengePathOf(path: string): string {
    if (path.startsWith("http")) return path;
    return `${RECORD_URL}${path}`;
  }

  function challengeHeadersFor(path: string): Record<string, string> {
    return {
      "x-rpc-challenge_game": "2",
      "x-rpc-challenge_path": challengePathOf(path),
    };
  }

  /** Step 1: ask miHoYo for a geetest task for `path`. */
  async function createVerification(
    cookie: string,
    path: string
  ): Promise<{ gt: string; challenge: string; newCaptcha: boolean }> {
    const query = { is_high: "true" };
    const ds = generateDs({ salt: CN_DS_SALT, query });
    const envelope = await send<{
      gt?: string;
      challenge?: string;
      new_captcha?: number;
    }>(cookie, {
      method: "GET",
      url: `${RECORD_URL}/card/wapi/createVerification${queryString(query)}`,
      headers: {
        ...(await recordHeaders(cookie, ds, path)),
        ...challengeHeadersFor(path),
      },
    });
    const data = assertOk(envelope, { context: "申请安全验证" });
    const gt = String(data?.gt ?? "");
    const challenge = String(data?.challenge ?? "");
    if (!gt || !challenge) {
      throw new MiyousheError(
        -1,
        "米游社没有返回验证参数（gt/challenge 为空）",
        "risk"
      );
    }
    return { gt, challenge, newCaptcha: data?.new_captcha === 1 };
  }

  /** Step 3: hand the solved validate back; the reply carries the token. */
  async function verifyVerificationRaw(
    cookie: string,
    path: string,
    payload: Record<string, unknown>
  ): Promise<string> {
    const body = pythonJson(payload);
    const envelope = await send<{ challenge?: string }>(cookie, {
      method: "POST",
      url: `${RECORD_URL}/card/wapi/verifyVerification`,
      body,
      headers: {
        ...(await recordHeaders(
          cookie,
          generateDs({ salt: CN_DS_SALT, body: payload }),
          path
        )),
        ...challengeHeadersFor(path),
      },
    });
    const data = assertOk(envelope, { context: "提交安全验证" });
    const token = String(data?.challenge ?? "");
    if (!token) {
      throw new MiyousheError(
        -1,
        "验证已提交，但没有拿到 x-rpc-challenge",
        "risk"
      );
    }
    challengeTokens.set(challengePathOf(path), token);
    return token;
  }

  async function verifyVerification(
    cookie: string,
    path: string,
    payload: { challenge: string; validate: string; seccode?: string }
  ): Promise<string> {
    return verifyVerificationRaw(cookie, path, { ...payload });
  }

  async function recordHeaders(
    cookie: string,
    ds: string,
    path = ""
  ): Promise<Record<string, string>> {
    const fp = await ensureDeviceFp();
    const headers: Record<string, string> = {
      Cookie: cookie,
      DS: ds,
      "x-rpc-app_version": RECORD_APP_VERSION,
      "x-rpc-client_type": "5",
      "x-rpc-device_id": currentDeviceId(),
      "x-rpc-sys_version": "12",
      "x-rpc-channel": "miyousheluodi",
      "x-rpc-language": "zh-cn",
      "x-requested-with": "com.mihoyo.hyperion",
      Origin: "https://webstatic.mihoyo.com",
      Referer: "https://webstatic.mihoyo.com/",
      "User-Agent": webviewUserAgent(RECORD_APP_VERSION),
      Accept: "application/json",
    };
    if (fp) headers["x-rpc-device_fp"] = fp;
    const token = challengeTokens.get(challengePathOf(path));
    if (token) headers["x-rpc-challenge"] = token;
    return headers;
  }

  async function signHeaders(
    cookie: string,
    ds: string,
    game: AssistantGame
  ): Promise<Record<string, string>> {
    // Mirrors seriaati/genshin.py's CN daily-reward headers: random device id
    // per request, no device fingerprint, no app id, and `device_model` carries
    // the miHoYo account id.
    const headers: Record<string, string> = {
      Cookie: cookie,
      DS: ds,
      "x-rpc-app_version": SIGN_APP_VERSION,
      "x-rpc-client_type": "5",
      "x-rpc-device_id": randomDeviceId(),
      "x-rpc-device_model": accountIdFromCookie(cookie) ?? "",
      "x-rpc-sys_version": "12",
      "x-rpc-platform": "android",
      "x-rpc-channel": "miyousheluodi",
      "x-rpc-language": "zh-cn",
      "x-rpc-signgame": SIGN_GAME_HEADERS[game],
      "User-Agent": webviewUserAgent(SIGN_APP_VERSION),
      Accept: "application/json",
    };
    return headers;
  }

  async function discoverRoles(cookie: string): Promise<GameRole[]> {
    const invalid = validateRoleCookie(cookie);
    if (invalid) throw new MiyousheError(-100, invalid, "cookie");

    const collect = async (salt: string): Promise<GameRole[]> => {
      const fetchPage = async (gameBiz?: string) => {
        const query = gameBiz ? { game_biz: gameBiz } : undefined;
        const envelope = await send<{ list?: RawRole[] }>(cookie, {
          method: "GET",
          url: `${TAKUMI_URL}/binding/api/getUserGameRolesByCookie${queryString(
            query ?? {}
          )}`,
          headers: await recordHeaders(cookie, generateDs({ salt, query })),
        });
        return assertOk(envelope, { context: "读取账号角色" })?.list ?? [];
      };

      // The binding endpoint filters by `game_biz`. Calling it without that
      // parameter can return an empty list for accounts that only play one of
      // the two games, so query the two CN game businesses explicitly.
      const roles: GameRole[] = [];
      const seen = new Set<string>();
      const addRoles = (items: RawRole[]) => {
        for (const raw of items) {
          const game: AssistantGame | undefined =
            raw.game_biz === "hk4e_cn"
              ? "genshin"
              : raw.game_biz === "hkrpg_cn"
              ? "starrail"
              : undefined;
          const roleUid = raw.game_uid ?? raw.game_role_id;
          if (!game || !roleUid) continue;
          const key = `${raw.game_biz}:${roleUid}`;
          if (seen.has(key)) continue;
          seen.add(key);
          roles.push({
            game,
            gameBiz: raw.game_biz ?? "",
            uid: String(roleUid),
            server: raw.region ?? "",
            nickname: raw.nickname ?? "未命名",
            level: asNumber(raw.level),
            regionName: raw.region_name,
            region: raw.region,
          });
        }
      };

      for (const gameBiz of ["hk4e_cn", "hkrpg_cn"]) {
        addRoles(await fetchPage(gameBiz));
      }

      // Some accounts return their bindings only from the unfiltered endpoint.
      // Keep that as a fallback instead of reporting "no roles" too early.
      if (roles.length === 0) {
        addRoles(await fetchPage());
      }
      return roles;
    };

    // The binding endpoint can come back empty for passport web sessions even
    // when the account owns CN roles. The record-card endpoint is the one the
    // community tooling (and the 米游社 profile card) reads, so use it as the
    // final fallback before declaring the account has no roles.
    const fetchCardRoles = async (): Promise<GameRole[]> => {
      const uid = accountIdFromCookie(cookie) ?? "";
      if (!uid) return [];
      const query = { uid };
      const envelope = await send<{ list?: RawRecordCard[] }>(cookie, {
        method: "GET",
        url: `${RECORD_URL}/card/wapi/getGameRecordCard${queryString(query)}`,
        headers: await recordHeaders(
          cookie,
          generateDs({ salt: CN_DS_SALT, query }),
          "/card/wapi/getGameRecordCard"
        ),
      });
      const list =
        assertOk(envelope, { context: "读取游戏角色卡片" })?.list ?? [];
      const games: Record<number, { game: AssistantGame; biz: string }> = {
        2: { game: "genshin", biz: "hk4e_cn" },
        6: { game: "starrail", biz: "hkrpg_cn" },
      };
      return list.flatMap(card => {
        const entry = games[card.game_id ?? 0];
        if (!entry || !card.has_role || !card.game_role_id) return [];
        return [
          {
            game: entry.game,
            gameBiz: entry.biz,
            uid: String(card.game_role_id),
            server: card.region ?? "",
            nickname: card.nickname ?? "未命名",
            level: asNumber(card.level),
            regionName: card.region_name,
            region: card.region,
          },
        ];
      });
    };

    let firstError: unknown;
    let succeeded = false;
    try {
      const roles = await collect(CN_DS_SALT);
      succeeded = true;
      if (roles.length > 0) return roles;
    } catch (error) {
      firstError = error;
    }
    try {
      const cards = await fetchCardRoles();
      if (cards.length > 0) return cards;
    } catch (error) {
      if (!succeeded) firstError ??= error;
    }
    // Nothing found with either signature profile: surface the first error, or
    // an empty list so the UI can explain the account has no CN bindings.
    if (!succeeded && firstError) throw firstError;
    return [];
  }
  async function getGenshinCharacters(
    cookie: string,
    role: GameRole
  ): Promise<GenshinCharacter[]> {
    const listEnvelope = await send<{ list?: { id?: number }[] }>(cookie, {
      method: "POST",
      url: `${RECORD_URL}/genshin/api/character/list`,
      body: pythonJson({ role_id: role.uid, server: role.server }),
      headers: await recordHeaders(
        cookie,
        generateDs({
          salt: CN_DS_SALT,
          body: { role_id: role.uid, server: role.server },
        }),
        "/genshin/api/character/list"
      ),
    });
    const listData = assertOk(listEnvelope, { context: "读取原神角色列表" });
    const ids = (listData?.list ?? [])
      .map(item => item.id)
      .filter((id): id is number => Number.isFinite(id));
    if (ids.length === 0) return [];

    const body = {
      role_id: role.uid,
      server: role.server,
      character_ids: ids,
    };
    const detailEnvelope = await send<RawGenshinDetailResponse>(cookie, {
      method: "POST",
      url: `${RECORD_URL}/genshin/api/character/detail`,
      body: pythonJson(body),
      headers: await recordHeaders(
        cookie,
        generateDs({ salt: CN_DS_SALT, body }),
        "/genshin/api/character/detail"
      ),
    });
    const detail = assertOk(detailEnvelope, {
      context: "读取原神角色详情",
    });
    const properties = detail?.property_map ?? {};
    const propertyName = (value: RawProperty | undefined) => {
      if (!value) return undefined;
      return (
        value.info?.name ??
        properties[String(value.property_type)]?.name ??
        value.name
      );
    };

    return (detail?.list ?? [])
      .map(raw => {
        if (!raw.id) return undefined;
        const base = raw.base ?? {};
        const weapon = raw.weapon;
        const artifacts = (raw.relics ?? []).map(artifact => ({
          id: artifact.id ?? 0,
          name: artifact.name ?? "圣遗物",
          icon: artifact.icon ?? "",
          slot: artifact.pos_name ?? `位置 ${artifact.pos ?? ""}`,
          rarity: artifact.rarity ?? 0,
          level: artifact.level ?? 0,
          setName: artifact.set?.name ?? "",
          mainStat: property(
            propertyName(artifact.main_property),
            artifact.main_property?.value
          ),
          subStats: (artifact.sub_property_list ?? []).map(sub =>
            property(propertyName(sub), sub.value)
          ),
        }));
        const skills = (raw.skills ?? []).map(skill => ({
          name: skill.name ?? "天赋",
          level: skill.level ?? 0,
        }));
        const stats = [
          ...(raw.selected_properties ?? []),
          ...(raw.base_properties ?? []),
          ...(raw.extra_properties ?? []),
          ...(raw.element_properties ?? []),
        ]
          .map(stat => property(propertyName(stat), stat.final ?? stat.value))
          .filter((stat, index, all) => {
            return (
              stat.value !== "-" &&
              all.findIndex(candidate => candidate.name === stat.name) === index
            );
          })
          .slice(0, 8);

        return attachGenshinScore({
          id: raw.id,
          name: base.name ?? raw.name ?? "未知角色",
          icon: base.icon ?? raw.icon ?? "",
          rarity: base.rarity ?? raw.rarity ?? 0,
          element: base.element ?? raw.element ?? "",
          level: base.level ?? raw.level ?? 0,
          constellation:
            base.actived_constellation_num ??
            raw.actived_constellation_num ??
            0,
          friendship: base.fetter ?? raw.fetter ?? 0,
          weapon: weapon
            ? {
                name: weapon.name ?? "武器",
                icon: weapon.icon ?? "",
                rarity: weapon.rarity ?? 0,
                level: weapon.level ?? 0,
                refinement: weapon.affix_level ?? 1,
                mainStat: weapon.main_property
                  ? property(
                      propertyName(weapon.main_property),
                      weapon.main_property.value
                    )
                  : undefined,
                subStat: weapon.sub_property
                  ? property(
                      propertyName(weapon.sub_property),
                      weapon.sub_property.value
                    )
                  : undefined,
              }
            : undefined,
          artifacts,
          skills,
          stats,
        });
      })
      .filter((character): character is GenshinCharacter => Boolean(character))
      .sort((left, right) => right.score - left.score);
  }

  async function getStarRailCharacters(
    cookie: string,
    role: GameRole
  ): Promise<HsrCharacter[]> {
    const body = {
      role_id: role.uid,
      server: role.server,
      need_wiki: "true",
    };
    const envelope = await send<RawHsrResponse>(cookie, {
      method: "POST",
      url: `${RECORD_URL}/hkrpg/api/avatar/info`,
      body: pythonJson(body),
      headers: await recordHeaders(
        cookie,
        generateDs({ salt: CN_DS_SALT, body }),
        "/hkrpg/api/avatar/info"
      ),
    });
    const data = assertOk(envelope, { context: "读取星穹铁道角色" });
    const propertyInfo = data?.property_info ?? {};
    const propertyName = (value: RawProperty | undefined) => {
      if (!value) return undefined;
      return (
        value.info?.name ??
        propertyInfo[String(value.property_type)]?.name ??
        value.name
      );
    };

    return (data?.avatar_list ?? [])
      .map(raw => {
        if (!raw.id) return undefined;
        const parseRelics = (relics: RawHsrRelic[] | undefined) =>
          (relics ?? []).map(relic => ({
            id: relic.id ?? 0,
            name: relic.name ?? "遗器",
            icon: relic.icon ?? "",
            slot: "",
            rarity: relic.rarity ?? 0,
            level: relic.level ?? 0,
            mainStat: property(
              propertyName(relic.main_property),
              relic.main_property?.value
            ),
            subStats: (relic.properties ?? []).map(sub =>
              property(propertyName(sub), sub.value)
            ),
          }));

        return attachStarRailScore({
          id: raw.id,
          name: raw.name ?? "未知角色",
          icon: raw.icon ?? "",
          rarity: raw.rarity ?? 0,
          element: raw.element ?? "",
          path: HSR_PATH_NAMES[raw.base_type ?? 0] ?? "未知命途",
          level: raw.level ?? 0,
          rank: raw.rank ?? 0,
          equip: raw.equip
            ? {
                name: raw.equip.name ?? "光锥",
                icon: raw.equip.icon ?? "",
                rarity: raw.equip.rarity ?? 0,
                level: raw.equip.level ?? 0,
                rank: raw.equip.rank ?? 1,
              }
            : undefined,
          relics: parseRelics(raw.relics),
          ornaments: parseRelics(raw.ornaments),
          skills: (raw.skills ?? []).map(skill => ({
            name:
              skill.skill_stages?.[0]?.name ??
              HSR_SKILL_NAMES[skill.point_type ?? 0] ??
              "技能",
            level: skill.level ?? 0,
          })),
          stats: (raw.properties ?? [])
            .map(stat => property(propertyName(stat), stat.final ?? stat.value))
            .filter(stat => stat.value !== "-")
            .slice(0, 10),
        });
      })
      .filter((character): character is HsrCharacter => Boolean(character))
      .sort((left, right) => right.score - left.score);
  }

  async function getGenshinNote(
    cookie: string,
    role: GameRole
  ): Promise<GenshinNote> {
    const query = { role_id: role.uid, server: role.server };
    const envelope = await send<RawGenshinNote>(cookie, {
      method: "GET",
      url: `${RECORD_URL}/genshin/api/dailyNote${queryString(query)}`,
      headers: await recordHeaders(
        cookie,
        generateDs({ salt: CN_DS_SALT, query }),
        "/genshin/api/dailyNote"
      ),
    });
    const data = assertOk(envelope, { context: "读取原神实时便笺" });
    return {
      currentResin: asNumber(data?.current_resin),
      maxResin: asNumber(data?.max_resin, 200),
      resinRecoverSeconds: asNumber(data?.resin_recovery_time),
      completedCommissions: asNumber(data?.finished_task_num),
      totalCommissions: asNumber(data?.total_task_num, 4),
      currentHomeCoin: asNumber(data?.current_home_coin),
      maxHomeCoin: asNumber(data?.max_home_coin),
      homeCoinRecoverSeconds: asNumber(data?.home_coin_recovery_time),
      remainingResinDiscounts: asNumber(data?.remain_resin_discount_num),
      maxResinDiscounts: asNumber(data?.resin_discount_num_limit, 3),
    };
  }

  async function getStarRailNote(
    cookie: string,
    role: GameRole
  ): Promise<StarRailNote> {
    const query = { role_id: role.uid, server: role.server };
    const envelope = await send<RawHsrNote>(cookie, {
      method: "GET",
      url: `${RECORD_URL}/hkrpg/api/note${queryString(query)}`,
      headers: await recordHeaders(
        cookie,
        generateDs({ salt: CN_DS_SALT, query }),
        "/hkrpg/api/note"
      ),
    });
    const data = assertOk(envelope, { context: "读取星穹铁道实时便笺" });
    return {
      currentStamina: asNumber(data?.current_stamina),
      maxStamina: asNumber(data?.max_stamina, 300),
      staminaRecoverSeconds: asNumber(data?.stamina_recover_time),
      acceptedExpeditions: asNumber(
        data?.accepted_epedition_num ?? data?.accepted_expedition_num
      ),
      totalExpeditions: asNumber(data?.total_expedition_num),
      currentTrainScore: asNumber(data?.current_train_score),
      maxTrainScore: asNumber(data?.max_train_score),
      currentRogueScore: asNumber(data?.current_rogue_score),
      maxRogueScore: asNumber(data?.max_rogue_score),
      reserveStamina: asNumber(data?.current_reserve_stamina),
      reserveStaminaFull: Boolean(data?.is_reserve_stamina_full),
    };
  }

  async function getSignInfo(
    cookie: string,
    game: AssistantGame,
    role: GameRole
  ): Promise<SignInfo> {
    const query = {
      act_id: ACT_IDS[game],
      uid: role.uid,
      region: role.server,
    };
    const dsQuery = { uid: role.uid, region: role.server };
    const envelope = await send<{
      is_sign?: boolean;
      total_sign_day?: number;
    }>(cookie, {
      method: "GET",
      url: `${TAKUMI_URL}/event/luna/${LUNA_PATHS[game]}/info${queryString(
        query
      )}`,
      headers: await signHeaders(cookie, generateDs1(CN_SIGN_DS_SALT), game),
    });
    const data = assertOk(envelope, { context: "读取签到状态" });
    return {
      signed: Boolean(data?.is_sign),
      totalDays: asNumber(data?.total_sign_day),
    };
  }

  async function claimSign(
    cookie: string,
    game: AssistantGame,
    role: GameRole
  ): Promise<SignClaimResult> {
    const query = {
      act_id: ACT_IDS[game],
      uid: role.uid,
      region: role.server,
    };
    const dsQuery = { uid: role.uid, region: role.server };
    const envelope = await send<unknown>(cookie, {
      method: "POST",
      url: `${TAKUMI_URL}/event/luna/${LUNA_PATHS[game]}/sign${queryString(
        query
      )}`,
      headers: await signHeaders(cookie, generateDs1(CN_SIGN_DS_SALT), game),
    });
    assertOk(envelope, { allow: [-5003], context: "签到" });
    if (envelope.retcode === -5003) {
      return { alreadySigned: true, message: "今天已经签过了" };
    }
    return { alreadySigned: false, message: "签到成功" };
  }

  function accountId(cookie: string) {
    return accountIdFromCookie(cookie);
  }

  /**
   * The native login window logs into user.mihoyo.com, where the short-lived
   * `login_ticket` and `login_uid` cookies are available. Exchange them for a
   * regular `ltoken`/`stoken` pair, which the game-record APIs accept.
   */
  async function exchangeLoginTicket(cookie: string): Promise<string> {
    const map = parseCookie(cookie);
    const loginTicket = map["login_ticket"];
    const loginUid =
      map["login_uid"] ||
      map["ltuid_v2"] ||
      map["ltuid"] ||
      map["account_id_v2"] ||
      map["account_id"];

    // The passport login window usually lands a v2 Cookie set directly, which
    // the record APIs accept as-is. Only exchange when a login_ticket is
    // available, because the v1 pair is the better-tested path.
    if (!loginTicket) {
      if (
        map["ltoken_v2"] ||
        map["ltoken"] ||
        map["cookie_token_v2"] ||
        map["cookie_token"]
      ) {
        return cookie;
      }
      const names = Object.keys(map).sort().join(", ");
      throw new MiyousheError(
        -100,
        `登录窗口只拿到了这些 Cookie：${
          names || "空"
        }。没有 ltoken 或 cookie_token，请确认登录完成后再点“完成，读取 Cookie”。`,
        "cookie"
      );
    }
    if (!loginUid) {
      const names = Object.keys(map).sort().join(", ");
      throw new MiyousheError(
        -100,
        `登录窗口只拿到了这些 Cookie：${
          names || "空"
        }。没有 login_uid，请确认登录完成后再点“完成，读取 Cookie”。`,
        "cookie"
      );
    }

    const query = {
      login_ticket: loginTicket,
      token_types: 3,
      uid: loginUid,
    };
    const ds = generateDs({ salt: CN_DS_SALT, query });
    const headers = {
      ...(await recordHeaders(cookie, ds)),
      "x-rpc-app_id": "bll8iq97cem8",
      "X-Requested-With": "com.mihoyo.hyperion",
    };
    const envelope = await send<{
      list?: { name?: string; token?: string }[];
    }>(cookie, {
      method: "GET",
      url: `${TAKUMI_URL}/auth/api/getMultiTokenByLoginTicket${queryString(
        query
      )}`,
      headers,
    });
    const data = assertOk(envelope, { context: "读取登录凭证" });
    const tokens = data?.list ?? [];
    const ltoken = tokens.find(item => item.name === "ltoken")?.token;
    const stoken = tokens.find(item => item.name === "stoken")?.token;
    if (!ltoken) {
      throw new MiyousheError(
        -100,
        "米哈游账号中心没有返回 ltoken，请退出登录后重新登录再试。",
        "cookie"
      );
    }

    const passthrough = Object.entries(map).filter(
      ([key]) =>
        ![
          "login_ticket",
          "login_uid",
          "stuid",
          "stoken",
          "ltuid",
          "ltoken",
        ].includes(key)
    );
    const parts = [
      ...passthrough.map(([key, value]) => `${key}=${value}`),
      `stuid=${loginUid}`,
      ...(stoken ? [`stoken=${stoken}`] : []),
      `ltuid=${loginUid}`,
      `ltoken=${ltoken}`,
    ];
    return parts.join("; ");
  }

  return {
    createVerification,
    verifyVerification,
    verifyVerificationRaw,
    lastRiskPath: () => lastRiskPathValue,
    createQrLogin,
    queryQrLogin,
    qrSvg: (url: string) => toSvg(url, { scale: 6, margin: 2 }),
    discoverRoles,
    getGenshinCharacters,
    getStarRailCharacters,
    getGenshinNote,
    getStarRailNote,
    getSignInfo,
    claimSign,
    exchangeLoginTicket,
    accountId,
  };
}

export function apiError(
  retcode: number,
  message: string,
  context = "读取数据"
): MiyousheError {
  const original = message || "未知错误";
  if (retcode === -100 || retcode === 10001) {
    return new MiyousheError(
      retcode,
      "Cookie 已失效，请重新登录米游社后复制新的 Cookie",
      "cookie"
    );
  }
  if (retcode === 10102) {
    return new MiyousheError(
      retcode,
      "角色详情未公开，请在米游社「游戏记录」里打开角色详情展示",
      "privacy"
    );
  }
  if (retcode === 1034 || retcode === 10035 || retcode === 5003) {
    return new MiyousheError(
      retcode,
      "触发了米游社验证码或风控，请稍后再试，或去米游社手动签到",
      "risk"
    );
  }
  if (retcode === -110) {
    return new MiyousheError(retcode, "访问太频繁了，请等几分钟再刷新", "api");
  }
  if (retcode === 10101) {
    return new MiyousheError(
      retcode,
      "这个 Cookie 今天读取的账号太多了，请明天再试",
      "api"
    );
  }
  return new MiyousheError(
    retcode,
    `${context}失败：${original}（${retcode}）`,
    "api"
  );
}

export function friendlyError(error: unknown): string {
  if (error instanceof MiyousheError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export type { NewsPost };
