import { build } from "@platform/shell";
import { accountIdFromCookie, parseCookie, validateRoleCookie } from "./cookie";
import {
  generateDs,
  generateDs1,
  randomAlnum,
  pythonJson,
  randomDeviceId,
  randomHex,
  randomUuid,
} from "./primitives";
import { attachGenshinScore, attachStarRailScore, property } from "../score";
import {
  nativeHttp,
  nativeRecordAvailable,
  transportState,
} from "../native-record";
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
/** Answers that only mean "solve a captcha first"; worth one more identity. */
const RISK_RETCODES = [1034, 10035, 5003, 10041, 10306];

function isRiskRetcode(retcode: number): boolean {
  return RISK_RETCODES.includes(retcode);
}

const CN_APP_ID = "bll8iq97cem8";
const CN_APP_CHANNEL = "miyousheluodi";
const RECORD_APP_VERSION = "2.95.1";
const RECORD_TOOL_VERSION = "v5.0.1-ys";
const SIGN_APP_VERSION = "2.70.1";
// nikolai1997/paimon-toolbox signs the record APIs as a macOS BBS client.
const GA_BUILD = "v42-20261216";
const CN_BBS_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) miHoYoBBS/2.95.1";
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

type StoredFingerprint = { fp: string; at: number };

let deviceFpCache = "";
const DEVICE_FP_KEY = "yaaglm.ga.device_fp";
const DEVICE_FP_LEGACY_KEYS = [
  "yaaglm.ga.device_fp.v2",
  "yaaglm.ga.device_fp.v1",
];

/** Reads the one device identity this install has ever used, oldest key first. */
function readStoredFp(): StoredFingerprint | null {
  for (const key of [...DEVICE_FP_LEGACY_KEYS, DEVICE_FP_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredFingerprint;
      if (parsed?.fp) return parsed;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function storeFp(fp: string) {
  try {
    localStorage.setItem(
      DEVICE_FP_KEY,
      JSON.stringify({ fp, at: Date.now() } satisfies StoredFingerprint)
    );
  } catch {
    /* storage unavailable, keep it in memory */
  }
}

function randomUpper(length: number): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

/** The Android build the BBS client reports, key-sorted like Swift's JSON. */
function deviceFpExtensions(): string {
  const deviceName = randomUpper(12);
  const productName = randomUpper(6);
  const fields: Record<string, string | number> = {
    proxyStatus: 0,
    isRoot: 0,
    romCapacity: "512",
    deviceName,
    productName,
    romRemain: "512",
    hostname: "android-device",
    screenSize: "1440x2905",
    isTablet: 0,
    aaid: "",
    model: deviceName,
    brand: "XiaoMi",
    hardware: "qcom",
    deviceType: "OP5913L1",
    devId: "REL",
    serialNumber: "unknown",
    sdCapacity: 512215,
    buildTime: "1693626947000",
    buildUser: "android-build",
    simState: 5,
    ramRemain: "239814",
    appUpdateTimeDiff: 1702604034482,
    deviceInfo: `XiaoMi/${productName}/OP5913L1:13/SKQ1.221119.001/release:user/release-keys`,
    vaid: "",
    buildType: "user",
    sdkVersion: "34",
    ui_mode: "UI_MODE_TYPE_NORMAL",
    isMockLocation: 0,
    cpuType: "arm64-v8a",
    isAirMode: 0,
    ringMode: 2,
    chargeStatus: 1,
    manufacturer: "XiaoMi",
    emulatorStatus: 0,
    appMemory: "512",
    osVersion: "14",
    vendor: "unknown",
    accelerometer: "1.4883357x7.1712894x6.2847486",
    sdRemain: 239600,
    buildTags: "release-keys",
    packageName: "com.mihoyo.hyperion",
    networkType: "WiFi",
    oaid: "",
    debugStatus: 1,
    ramCapacity: "469679",
    magnetometer: "20.081251x-27.487501x2.1937501",
    display: `${productName}_13.1.0.181(CN01)`,
    appInstallTimeDiff: 1688455751496,
    packageVersion: "2.20.1",
    gyroscope: "0.030226856x0.014647375x0.010652636",
    batteryStatus: 100,
    hasKeyboard: 0,
    board: "taro",
  };
  const sorted: Record<string, string | number> = {};
  for (const key of Object.keys(fields).sort()) sorted[key] = fields[key];
  return JSON.stringify(sorted);
}

/**
 * Mint (or reuse) the `x-rpc-device_fp` the record endpoints expect. Copied
 * from paimon-toolbox: platform 2, one stable bbs_device_id, a 13-char seed on
 * first run, and the answer persisted so every launch looks like one device.
 */
async function ensureDeviceFp(): Promise<string> {
  // One fingerprint per install, for the life of the install: a new one reads
  // as a new device and the gate answers 5003.
  if (deviceFpCache) return deviceFpCache;
  const stored = readStoredFp();
  if (stored) {
    deviceFpCache = stored.fp;
    return stored.fp;
  }
  const url = "https://public-data-api.mihoyo.com/device-fp/api/getFp";
  const body = JSON.stringify({
    device_id: randomHex(16),
    bbs_device_id: currentDeviceId(),
    seed_id: randomUuid(),
    seed_time: String(Date.now()),
    platform: "2",
    device_fp: randomHex(13),
    app_name: "bbs_cn",
    ext_fields: deviceFpExtensions(),
  });
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json; charset=utf-8",
    "User-Agent": CN_BBS_UA,
  };
  const report = (
    retcode: number | string,
    message: string,
    dataHead: string
  ) =>
    pushDiag({
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      path: "device-fp/getFp",
      method: "POST",
      appVersion: "-",
      clientType: "-",
      retcode,
      message,
      dataHead,
    });
  try {
    let text: string;
    try {
      text = await nativeHttp({ method: "POST", url, headers, body });
    } catch (nativeError) {
      // The launcher blackholes a few telemetry hosts in /etc/hosts; ask for
      // this one over DNS-over-HTTPS so a stale entry cannot hide it.
      const cache = await Neutralino.os.getPath("cache");
      const bodyPath = `${cache}/yaaglm-device-fp.json`;
      await Neutralino.filesystem.writeFile(bodyPath, body);
      const result = await Neutralino.os.execCommand(
        build([
          "curl",
          "-sS",
          "--compressed",
          "--max-time",
          "20",
          "--connect-timeout",
          "8",
          "--doh-url",
          "https://doh.pub/dns-query",
          "-X",
          "POST",
          "-H",
          "Accept: application/json",
          "-H",
          "Content-Type: application/json; charset=utf-8",
          "-H",
          `User-Agent: ${CN_BBS_UA}`,
          "--data-binary",
          `@${bodyPath}`,
          url,
        ]),
        {}
      );
      if (result.exitCode !== 0) {
        throw new Error(
          `${
            nativeError instanceof Error ? nativeError.message : nativeError
          } / ${
            String(result.stdErr ?? "").trim() || `curl ${result.exitCode}`
          }`
        );
      }
      text = String(result.stdOut ?? "");
    }
    const json = JSON.parse(text) as {
      retcode?: number;
      message?: string;
      data?: { device_fp?: string };
    };
    const fp = String(json.data?.device_fp ?? "").trim();
    if (!fp) {
      report(
        json.retcode ?? "fp-none",
        json.message ?? "响应里没有 device_fp",
        text.slice(0, 200)
      );
      return "";
    }
    deviceFpCache = fp;
    storeFp(fp);
    return fp;
  } catch (error) {
    report(
      "fp-error",
      error instanceof Error ? error.message : String(error),
      ""
    );
    return "";
  }
}

/** The `Cookie` the record APIs take, exactly as paimon-toolbox builds it. */
function recordCookieHeader(cookie: string): string {
  const map = parseCookie(cookie);
  const stuid =
    map["account_id_v2"] ||
    map["ltuid_v2"] ||
    map["stuid"] ||
    map["account_id"] ||
    map["ltuid"] ||
    "";
  const mid = map["account_mid_v2"] || map["ltmid_v2"] || map["mid"] || "";
  const cookieToken = map["cookie_token_v2"] || map["cookie_token"] || "";
  const ltoken = map["ltoken_v2"] || map["ltoken"] || "";
  const values: string[] = [];
  if (cookieToken) {
    values.push(
      map["cookie_token_v2"]
        ? `account_id_v2=${stuid};account_mid_v2=${mid};cookie_token_v2=${cookieToken}`
        : `account_id=${stuid};cookie_token=${cookieToken}`
    );
  }
  if (ltoken) {
    values.push(
      map["ltoken_v2"]
        ? `ltuid_v2=${stuid};ltmid_v2=${mid};ltoken_v2=${ltoken}`
        : `ltuid=${stuid};ltoken=${ltoken}`
    );
  }
  return values.length > 0 ? values.join(";") : cookie;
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

export type MiyousheClient = ReturnType<typeof createMiyousheClient>;

export type DiagEntry = {
  time: string;
  path: string;
  method: string;
  appVersion: string;
  clientType: string;
  retcode: number | string;
  message: string;
  dataHead: string;
  fp?: string;
  cookie?: string;
};

const diagLog: DiagEntry[] = [];

// Diagnostics are copy-pasted into issues, so they must never contain a
// credential value: token/ticket/cookie fields are redacted before an entry is
// even stored.
const SENSITIVE_DIAG_KEY = /token|ticket|cookie|stoken|ltoken|authkey|session/i;
const SENSITIVE_DIAG_PATH = /token|ticket|login|passport/i;

function redactDiagnosticValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactDiagnosticValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>
    )) {
      out[key] = SENSITIVE_DIAG_KEY.test(key)
        ? "***"
        : redactDiagnosticValue(item);
    }
    return out;
  }
  return value;
}

function redactDiagnosticText(text: string): string {
  if (!text) return text;
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(redactDiagnosticValue(JSON.parse(trimmed)));
    } catch {
      /* fall through to the pattern-based scrub */
    }
  }
  return text.replace(
    /((?:login_)?ticket|(?:l|s)?token(?:_v\d)?|cookie_token(?:_v\d)?|cookie)(\s*[=:]\s*)([^&\s;"',]+)/gi,
    "$1$2***"
  );
}

function redactDiagnosticPath(path: string): string {
  try {
    const base = "https://diagnostic.invalid";
    const parsed = new URL(path, base);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_DIAG_KEY.test(key)) {
        parsed.searchParams.set(key, "***");
      }
    }
    const relative = path.startsWith("/") && !path.startsWith("//");
    const prefix = relative || parsed.origin === base ? "" : parsed.origin;
    return `${prefix}${parsed.pathname}${parsed.search}`;
  } catch {
    return redactDiagnosticText(path);
  }
}

export function getBuildTag(): string {
  return GA_BUILD;
}

export function getDiagnostics(): DiagEntry[] {
  return diagLog.slice();
}

export function clearDiagnostics() {
  diagLog.length = 0;
}

function pushDiag(entry: DiagEntry) {
  diagLog.push({
    ...entry,
    path: redactDiagnosticPath(entry.path),
    message: redactDiagnosticText(entry.message ?? ""),
    dataHead: redactDiagnosticText(entry.dataHead ?? ""),
  });
  if (diagLog.length > 40) diagLog.shift();
}

let stableDeviceId = "";

export function setDeviceId(value: string) {
  stableDeviceId = value.trim();
}

export function currentDeviceId(): string {
  return stableDeviceId || randomDeviceId();
}

/**
 * Prefer the native URLSession helper: MiHoYo fingerprints the TLS stack, and
 * a curl client posing as miHoYoBBS is rejected no matter the headers. Falls
 * back to curl when the helper is not packaged.
 */
const preferredHttp: HttpClient = async request => {
  if (!(await nativeRecordAvailable())) {
    throw new MiyousheError(-1, "当前环境不支持原生网络传输", "network");
  }
  try {
    return await nativeHttp(request);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    pushDiag({
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      path: "transport/native",
      method: request.method,
      appVersion: "-",
      clientType: "-",
      retcode: "native-error",
      message: detail,
      dataHead: redactDiagnosticPath(request.url),
    });
    // No curl fallback: it would put the Cookie on the command line.
    throw new MiyousheError(
      -1,
      `原生网络请求失败：${redactDiagnosticText(detail)}`,
      "network"
    );
  }
};

export function createMiyousheClient(http: HttpClient = preferredHttp) {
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
        ...(request.headers ?? {}),
        ...(request.headers?.Cookie !== undefined ? {} : { Cookie: cookie }),
      },
    });

    let path = request.url;
    try {
      const parsed = new URL(request.url);
      path = parsed.pathname.replace(/^\/game_record\/app/, "") + parsed.search;
    } catch {
      /* keep raw url */
    }
    const headerMap = request.headers ?? {};
    const cookieHeader = headerMap.Cookie ?? cookie;
    const baseDiag = {
      time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      path,
      method: request.method,
      appVersion: headerMap["x-rpc-app_version"] ?? "-",
      clientType: headerMap["x-rpc-client_type"] ?? "-",
      fp: headerMap["x-rpc-device_fp"] ? "yes" : "no",
      cookie: cookieHeader
        ? Object.keys(parseCookie(cookieHeader)).join(",")
        : "none",
    };

    const sensitiveResponse = SENSITIVE_DIAG_PATH.test(path);
    let envelope: ApiEnvelope<T>;
    try {
      envelope = JSON.parse(text) as ApiEnvelope<T>;
    } catch {
      pushDiag({
        ...baseDiag,
        retcode: "non-json",
        message: "响应不是 JSON（可能是验证码页面或空响应）",
        dataHead: sensitiveResponse
          ? "（已脱敏）"
          : redactDiagnosticText(text.slice(0, 180)),
      });
      throw new MiyousheError(-1, "米游社返回了无法解析的数据", "api");
    }
    if (typeof envelope.retcode !== "number") {
      pushDiag({
        ...baseDiag,
        retcode: "no-retcode",
        message: "响应里没有 retcode",
        dataHead: sensitiveResponse
          ? "（已脱敏）"
          : redactDiagnosticText(text.slice(0, 180)),
      });
      throw new MiyousheError(-1, "米游社返回了异常数据", "api");
    }
    pushDiag({
      ...baseDiag,
      retcode: envelope.retcode,
      message: envelope.message ?? "",
      dataHead: sensitiveResponse
        ? "（已脱敏）"
        : envelope.data
        ? redactDiagnosticText(JSON.stringify(envelope.data).slice(0, 220))
        : "",
    });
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

  const challengeTokens = new Map<string, string>();

  function challengePathOf(path: string): string {
    // paimon-toolbox sends the bare route the challenge was issued for, and
    // the gate compares it byte for byte: an absolute URL answers 10306.
    if (path.startsWith("/game_record/app")) return path;
    if (path.startsWith(RECORD_URL)) return path.slice(RECORD_URL.length);
    return `/game_record/app${path}`;
  }

  /**
   * `x-rpc-challenge_game` is the game id the challenge is issued for: 2 is
   * Genshin, 3 is Star Rail. A Star Rail proof handed over under id 2 is
   * accepted by `verifyVerification` and then unlocks nothing, which is why
   * the HSR reads kept answering 10035.
   */
  function challengeGameOf(_path: string): string {
    // Back to the v30 behaviour: the card challenge is always issued for
    // game 2. Handing Star Rail over as 3 answers 10306, so do not guess.
    return "2";
  }

  function challengeHeadersFor(path: string): Record<string, string> {
    return {
      "x-rpc-challenge_game": challengeGameOf(path),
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
          generateDs({ salt: CN_DS_SALT, body: payload as never }),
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
    if (path.startsWith("/hkrpg")) challengeTokens.set("starrail", token);
    else if (path.startsWith("/genshin")) challengeTokens.set("genshin", token);
    return token;
  }

  async function verifyVerification(
    cookie: string,
    path: string,
    payload: { challenge: string; validate: string; seccode?: string }
  ): Promise<string> {
    // The endpoint only accepts the geetest_* names; sending the bare
    // challenge/validate keys answers 10306 even for a solved captcha.
    return verifyVerificationRaw(cookie, path, {
      geetest_challenge: payload.challenge,
      geetest_validate: payload.validate,
      geetest_seccode: payload.seccode ?? `${payload.validate}|jordan`,
    });
  }

  /**
   * The header set paimon-toolbox calls its "live-verified game-record
   * contract": a macOS BBS client on 2.95.1, one persisted device id, the v2
   * Cookie only and a `webstatic` Referer. No `x-rpc-device_fp` is sent: every
   * fingerprint we minted read as an unknown machine and drew 5003/10306.
   */
  async function recordHeaders(
    cookie: string,
    ds: string,
    path = ""
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json; charset=utf-8",
      Cookie: recordCookieHeader(cookie),
      DS: ds,
      "User-Agent": CN_BBS_UA,
      "x-rpc-app_version": RECORD_APP_VERSION,
      "x-rpc-client_type": "5",
      "x-rpc-device_id": currentDeviceId(),
      Referer: "https://webstatic.mihoyo.com",
    };
    if (path === "/genshin/api/dailyNote" || path === "/genshin/api/index") {
      // paimon-toolbox ships this (sic) header on the daily-note pair.
      headers["x-rpc-tool_verison"] = RECORD_TOOL_VERSION;
    }
    // paimon-toolbox stamps the fingerprint on every record call, the card
    // challenge pair included: the proof is bound to the device that asked
    // for the challenge.
    const fp = await ensureDeviceFp();
    if (fp) headers["x-rpc-device_fp"] = fp;
    const token =
      challengeTokens.get(challengePathOf(path)) ??
      challengeTokens.get(path.startsWith("/hkrpg") ? "starrail" : "genshin");
    if (token) headers["x-rpc-challenge"] = token;
    return headers;
  }

  async function recordRequest<T>(
    cookie: string,
    request: { method: "GET" | "POST"; url: string; body?: string },
    path: string,
    dsFor: (salt: string) => string
  ): Promise<ApiEnvelope<T>> {
    // No device fingerprint at all: the record APIs answer on the plain cookie
    // plus signature set, and every fp we minted looked like a new machine.
    const headers = await recordHeaders(cookie, dsFor(CN_DS_SALT), path);
    return send<T>(cookie, { ...request, headers });
  }

  /**
   * Snap Hutao warms the game-record session with the player index before the
   * real read; paimon-toolbox does the same and it drops false 1034 answers.
   */
  async function warmUpRecord(
    cookie: string,
    role: GameRole,
    headers: Record<string, string>
  ) {
    const query = { role_id: role.uid, server: role.server };
    try {
      const envelope = await send<unknown>(cookie, {
        method: "GET",
        url: `${RECORD_URL}/genshin/api/index${queryString(query)}`,
        headers: {
          ...headers,
          DS: generateDs({ salt: CN_DS_SALT, query }),
        },
      });
      if (envelope.retcode === 0) return;
    } catch {
      /* the caller reports the real failure below */
    }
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
    await warmUpRecord(
      cookie,
      role,
      await recordHeaders(
        cookie,
        generateDs({
          salt: CN_DS_SALT,
          query: { role_id: role.uid, server: role.server },
        }),
        "/genshin/api/index"
      )
    );
    const listEnvelope = await recordRequest<{ list?: { id?: number }[] }>(
      cookie,
      {
        method: "POST",
        url: `${RECORD_URL}/genshin/api/character/list`,
        body: pythonJson({ role_id: role.uid, server: role.server }),
      },
      "/genshin/api/character/list",
      salt =>
        generateDs({ salt, body: { role_id: role.uid, server: role.server } })
    );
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
    const detailEnvelope = await recordRequest<RawGenshinDetailResponse>(
      cookie,
      {
        method: "POST",
        url: `${RECORD_URL}/genshin/api/character/detail`,
        body: pythonJson(body),
      },
      "/genshin/api/character/detail",
      salt => generateDs({ salt, body })
    );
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
        // `character/detail` carries the id inside `base`; only the list call
        // puts it at the top level. Reading just `raw.id` dropped every row
        // and the panel said "0 名角色" even though the request succeeded.
        const base = raw.base ?? {};
        const characterId = raw.id ?? base.id;
        if (!characterId) return undefined;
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
          id: characterId,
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
    const query = {
      role_id: role.uid,
      server: role.server,
      need_wiki: "true",
    };
    await warmUpRecordHsr(cookie, role);
    const envelope = await recordRequest<RawHsrResponse>(
      cookie,
      {
        method: "GET",
        url: `${RECORD_URL}/hkrpg/api/avatar/info${queryString(query)}`,
      },
      "/hkrpg/api/avatar/info",
      salt => generateDs({ salt, query })
    );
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
    await warmUpRecord(
      cookie,
      role,
      await recordHeaders(
        cookie,
        generateDs({ salt: CN_DS_SALT, query }),
        "/genshin/api/index"
      )
    );
    const envelope = await recordRequest<RawGenshinNote>(
      cookie,
      {
        method: "GET",
        url: `${RECORD_URL}/genshin/api/dailyNote${queryString(query)}`,
      },
      "/genshin/api/dailyNote",
      salt => generateDs({ salt, query })
    );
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

  /** The HSR record session warms up through the index the same way. */
  async function warmUpRecordHsr(cookie: string, role: GameRole) {
    const query = { role_id: role.uid, server: role.server };
    try {
      await send<unknown>(cookie, {
        method: "GET",
        url: `${RECORD_URL}/hkrpg/api/index${queryString(query)}`,
        headers: await recordHeaders(
          cookie,
          generateDs({ salt: CN_DS_SALT, query }),
          "/hkrpg/api/index"
        ),
      });
    } catch {
      /* the real read reports the failure */
    }
  }

  async function getStarRailNote(
    cookie: string,
    role: GameRole
  ): Promise<StarRailNote> {
    const query = { role_id: role.uid, server: role.server };
    await warmUpRecordHsr(cookie, role);
    const envelope = await recordRequest<RawHsrNote>(
      cookie,
      {
        method: "GET",
        url: `${RECORD_URL}/hkrpg/api/note${queryString(query)}`,
      },
      "/hkrpg/api/note",
      salt => generateDs({ salt, query })
    );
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

  const PASSPORT_AUTH_URL = "https://passport-api.mihoyo.com/account/auth/api";
  const PASSPORT_DS_SALT = "IZPgfb0dRPtBeLuFkdDznSZ6f4wWt6y2";
  const PASSPORT_EXCHANGE_URL =
    "https://passport-api.mihoyo.com/account/ma-cn-session/app/exchange";
  const PASSPORT_SALT = "JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS";
  // paimon-toolbox's passport client versions, which the exchange accepts.
  const PASSPORT_APP_VERSION = "2.119.0";
  const PASSPORT_SDK_VERSION = "2.44.0";
  const PASSPORT_LIFECYCLE_ID = randomUuid();

  /**
   * Official V2 token exchange: SToken (token_type 1) + mid -> LToken (2)
   * or CookieToken (4). Mirrors MihoyoBBSTools' exchange_token_by_stoken.
   */
  async function exchangeFromStoken(
    stoken: string,
    mid: string,
    target: 2 | 4
  ): Promise<string> {
    const payload = {
      dst_token_type: target,
      mid,
      src_token: { token: stoken, token_type: 1 },
    };
    // Passport signs the exact bytes on the wire, so the body is built once
    // and reused for both the DS and the request.
    const body = JSON.stringify(payload).replace(/[<>&=']/g, character => {
      const escapes: Record<string, string> = {
        "<": "\\u003c",
        ">": "\\u003e",
        "&": "\\u0026",
        "=": "\\u003d",
        "'": "\\u0027",
      };
      return escapes[character] ?? character;
    });
    const envelope = await send<{ token?: { token?: string } }>("", {
      method: "POST",
      url: PASSPORT_EXCHANGE_URL,
      body,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": `Mozilla/5.0 (Linux; Android 12) Mobile miHoYoBBS/${PASSPORT_APP_VERSION}`,
        "x-rpc-aigis": "",
        "x-rpc-app_id": CN_APP_ID,
        "x-rpc-app_version": PASSPORT_APP_VERSION,
        "x-rpc-client_type": "2",
        "x-rpc-device_id": currentDeviceId(),
        "x-rpc-device_name": "",
        "x-rpc-game_biz": "bbs_cn",
        "x-rpc-sdk_version": PASSPORT_SDK_VERSION,
        "x-rpc-account_version": PASSPORT_SDK_VERSION,
        "x-rpc-sys_version": "12",
        "x-rpc-lifecycle_id": PASSPORT_LIFECYCLE_ID,
        DS: generateDs({
          salt: PASSPORT_SALT,
          bodyText: body,
          randomText: randomAlnum(6),
        }),
      },
    });
    if (envelope.retcode !== 0) {
      throw new MiyousheError(
        envelope.retcode,
        `换票失败：${envelope.message ?? ""}（${envelope.retcode}）`,
        "cookie"
      );
    }
    return String(envelope.data?.token?.token ?? "");
  }

  function mergeCookie(
    cookie: string,
    updates: Record<string, string | undefined>
  ): string {
    const map = parseCookie(cookie);
    for (const [key, value] of Object.entries(updates)) {
      if (value) map[key] = value;
    }
    return Object.entries(map)
      .map(([key, value]) => `${key}=${value}`)
      .join("; ");
  }

  /** Renew CookieToken from the SToken issued by the official passport. */
  async function refreshCookieToken(cookie: string): Promise<string> {
    const map = parseCookie(cookie);
    const stoken = map["stoken"];
    const uid =
      map["stuid"] ||
      map["login_uid"] ||
      map["ltuid_v2"] ||
      map["ltuid"] ||
      map["account_id_v2"] ||
      map["account_id"];
    if (!stoken || !uid) return cookie;

    const envelope = await send<{ uid?: string; cookie_token?: string }>(
      cookie,
      {
        method: "POST",
        url: `${PASSPORT_AUTH_URL}/getCookieAccountInfoBySToken`,
        headers: {
          DS: generateDs1(PASSPORT_DS_SALT),
          "x-rpc-app_id": CN_APP_ID,
          "x-rpc-app_version": RECORD_APP_VERSION,
          "x-rpc-client_type": "4",
          "User-Agent": `Mozilla/5.0 miHoYoBBS/${RECORD_APP_VERSION}`,
        },
      }
    );
    const data = assertOk(envelope, { context: "更新 CookieToken" });
    if (!data?.cookie_token) {
      throw new MiyousheError(
        -100,
        "通行证已登录，但米哈游没有返回 CookieToken",
        "cookie"
      );
    }
    return mergeCookie(cookie, {
      stuid: uid,
      account_id: uid,
      cookie_token: data.cookie_token,
    });
  }

  /**
   * Official passport flow:
   * login-platform?token_type=1 -> SToken + login_ticket
   * login_ticket -> LToken (when the server still returns it)
   * SToken -> renewable CookieToken.
   * Existing LToken/CookieToken v2 values from WKWebView are preserved.
   */
  async function exchangeLoginTicket(cookie: string): Promise<string> {
    const map = parseCookie(cookie);
    const loginTicket = map["login_ticket"];
    const loginUid =
      map["login_uid"] ||
      map["stuid"] ||
      map["ltuid_v2"] ||
      map["ltuid"] ||
      map["account_id_v2"] ||
      map["account_id"];
    let result = cookie;
    let exchanged = false;

    if (loginTicket && loginUid) {
      const query = {
        login_ticket: loginTicket,
        token_types: 3,
        uid: loginUid,
      };
      const ds = generateDs({ salt: CN_DS_SALT, query });
      const envelope = await send<{
        list?: { name?: string; token?: string }[];
      }>(cookie, {
        method: "GET",
        url: `${TAKUMI_URL}/auth/api/getMultiTokenByLoginTicket${queryString(
          query
        )}`,
        headers: {
          ...(await recordHeaders(cookie, ds)),
          "x-rpc-app_id": CN_APP_ID,
          "X-Requested-With": "com.mihoyo.hyperion",
        },
      });
      const data = assertOk(envelope, { context: "读取登录凭证" });
      const tokens = data?.list ?? [];
      const ltoken = tokens.find(item => item.name === "ltoken")?.token;
      const stoken = tokens.find(item => item.name === "stoken")?.token;
      result = mergeCookie(result, {
        ltoken,
        stoken,
        ltuid: loginUid,
        stuid: loginUid,
        account_id: loginUid,
      });
      exchanged = true;
      // The ticket is single use: keeping it in the cookie only confuses the
      // next exchange.
      result = result
        .split(";")
        .map(part => part.trim())
        .filter(part => part && !part.startsWith("login_ticket="))
        .join("; ");
    }

    const current = parseCookie(result);
    if (
      !current["stoken"] &&
      !current["ltoken_v2"] &&
      !current["ltoken"] &&
      !current["cookie_token_v2"] &&
      !current["cookie_token"]
    ) {
      const names = Object.keys(current).sort().join(", ");
      throw new MiyousheError(
        -100,
        `通行证登录没有返回可用凭证（${names || "空"}）`,
        "cookie"
      );
    }

    if (exchanged) {
      result = mergeCookie(result, {
        account_id: loginUid,
        stuid: current["stoken"] ? loginUid : undefined,
      });
    }

    const afterLogin = parseCookie(result);
    const stoken = afterLogin["stoken"];
    const mid =
      afterLogin["ltmid_v2"] ||
      afterLogin["ltmid"] ||
      afterLogin["mid"] ||
      loginUid;

    if (stoken && mid) {
      // LToken is what the record APIs actually authenticate with; SToken
      // alone is rejected. CookieToken is refreshed at the same time.
      try {
        const ltoken = await exchangeFromStoken(stoken, mid, 2);
        if (ltoken) result = mergeCookie(result, { ltoken_v2: ltoken });
      } catch {
        /* keep whatever the browser set */
      }
      try {
        const cookieToken = await exchangeFromStoken(stoken, mid, 4);
        if (cookieToken)
          result = mergeCookie(result, { cookie_token_v2: cookieToken });
      } catch {
        /* keep whatever the browser set */
      }
    }
    if (parseCookie(result)["stoken"]) {
      try {
        result = await refreshCookieToken(result);
      } catch {
        /* optional compatibility path */
      }
    }
    return result;
  }

  return {
    diagnostics: () => getDiagnostics(),
    buildTag: () => GA_BUILD,
    transport: () => transportState.value,
    createVerification,
    verifyVerification,
    verifyVerificationRaw,
    lastRiskPath: () => lastRiskPathValue,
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
