import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js";

import type { HoyoConnectGamePost } from "../clients/mhy/launcher-info";
import { open } from "@platform/neutralino";
import {
  friendlyError,
  createMiyousheClient,
  setDeviceId,
} from "./miyoushe/client";
import { randomUuid } from "./miyoushe/primitives";
import { normalizeCookie, validateCookie } from "./miyoushe/cookie";
import { openSafariLogin, readSafariCookie } from "./browser-login";
import { openNativeCookieLogin } from "./native-login";
import {
  nativeCaptcha,
  nativeCaptchaAvailable,
  purgeLegacyRequestFiles,
} from "./native-record";
import {
  clearStoredCookie,
  loadAssistantSettings,
  loadStoredCookie,
  saveAssistantSettings,
  saveStoredCookie,
  type AssistantSettings,
  DEFAULT_ASSISTANT_SETTINGS,
} from "./storage";
import { formatRecovery } from "./score";
import type {
  AssistantGame,
  AuthSession,
  GameRole,
  GenshinCharacter,
  GenshinNote,
  HsrCharacter,
  NewsPost,
  SignInfo,
  StarRailNote,
} from "./types";
import "./game-assistant.css";

export type AssistantGameSource = {
  id: string;
  title: string;
  posts: () => HoyoConnectGamePost[];
};

export type GameAssistantViewProps = {
  games: AssistantGameSource[];
  onClose: () => void;
};

type Tab = "overview" | "genshin" | "starrail" | "sign" | "news";

type LoadState<T> = {
  status: "idle" | "loading" | "ready" | "error";
  data?: T;
  error?: string;
  updatedAt?: number;
};

const EMPTY_STATE: LoadState<never> = { status: "idle" };
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "overview", label: "概览", hint: "账号与便笺" },
  { id: "genshin", label: "原神角色", hint: "角色练度" },
  { id: "starrail", label: "星穹铁道", hint: "角色练度" },
  { id: "sign", label: "每日签到", hint: "米游社福利" },
  { id: "news", label: "资讯", hint: "官方公告" },
];

const GAME_LABEL: Record<AssistantGame, string> = {
  genshin: "原神",
  starrail: "星穹铁道",
};

const ELEMENT_COLORS: Record<string, string> = {
  火: "#ff7a59",
  水: "#5ba9ff",
  雷: "#b483ff",
  草: "#73c86b",
  风: "#5bd6bd",
  冰: "#86d9f6",
  岩: "#e1b95a",
  物理: "#c5c9d2",
  量子: "#8c7dff",
  虚数: "#f4ce62",
};

function gameFromSourceId(id: string): AssistantGame | undefined {
  if (id === "hk4e") return "genshin";
  if (id === "hsr") return "starrail";
  return undefined;
}

function todayKey() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function dateLabel(value: number) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("zh-CN");
}

function scoreTone(score: number) {
  if (score >= 90) return "excellent";
  if (score >= 75) return "good";
  if (score >= 55) return "ok";
  return "low";
}

function elementColor(element: string) {
  return ELEMENT_COLORS[element] ?? "var(--hyp-accent, #ffd834)";
}

function stateOf<T>(
  states: Record<string, LoadState<T>>,
  uid: string | undefined
): LoadState<T> {
  if (!uid) return EMPTY_STATE;
  return states[uid] ?? EMPTY_STATE;
}

function LoadingBlock(props: { label?: string }) {
  return (
    <div class="ga-skeleton-wrap" aria-live="polite">
      <span class="ga-skeleton ga-skeleton-line ga-skeleton-wide" />
      <span class="ga-skeleton ga-skeleton-line" />
      <span class="ga-skeleton ga-skeleton-card" />
      <span class="ga-skeleton ga-skeleton-card" />
      <span class="ga-sr-only">{props.label ?? "加载中"}</span>
    </div>
  );
}

function ErrorBlock(props: { message: string; onRetry?: () => void }) {
  return (
    <div class="ga-error-block">
      <span class="ga-error-mark">!</span>
      <p>{props.message}</p>
      <Show when={props.onRetry}>
        <button
          type="button"
          class="ga-button"
          onClick={() => props.onRetry?.()}
        >
          重试
        </button>
      </Show>
    </div>
  );
}

function EmptyBlock(props: { title: string; detail?: string }) {
  return (
    <div class="ga-empty-block">
      <span class="ga-empty-glyph">◇</span>
      <strong>{props.title}</strong>
      <p>{props.detail}</p>
    </div>
  );
}

function ScoreBadge(props: { score: number; grade: string }) {
  return (
    <span class={`ga-score-badge ga-score-${scoreTone(props.score)}`}>
      <b>{props.score}</b>
      <span>{props.grade}</span>
    </span>
  );
}

function ScorePanel(props: { score: number; grade: string }) {
  return (
    <div class="ga-score-panel">
      <div class={`ga-score-ring ga-score-${scoreTone(props.score)}`}>
        <b>{props.score}</b>
        <span>/ 100</span>
      </div>
      <div class="ga-score-copy">
        <span class="ga-kicker">参考练度</span>
        <strong>{props.grade}</strong>
        <p>按等级、命座/星魂、武器/光锥、遗器与技能等级估算，不是官方评分。</p>
      </div>
    </div>
  );
}

function GenshinNoteSummary(props: { note: GenshinNote }) {
  const percent = () =>
    Math.min(
      100,
      (props.note.currentResin / Math.max(props.note.maxResin, 1)) * 100
    );
  return (
    <div class="ga-note-block">
      <div class="ga-note-meter">
        <div class="ga-meter-copy">
          <span>原粹树脂</span>
          <b>
            {props.note.currentResin}
            <small> / {props.note.maxResin}</small>
          </b>
        </div>
        <span class="ga-meter-track">
          <i style={{ width: `${percent()}%` }} />
        </span>
        <small>
          {props.note.currentResin >= props.note.maxResin
            ? "已回满"
            : `${formatRecovery(props.note.resinRecoverSeconds)}后回满`}
        </small>
      </div>
      <div class="ga-mini-stats">
        <span>
          每日委托
          <b>
            {props.note.completedCommissions}/{props.note.totalCommissions}
          </b>
        </span>
        <span>
          洞天宝钱
          <b>
            {props.note.currentHomeCoin}/{props.note.maxHomeCoin}
          </b>
        </span>
        <span>
          周本折扣
          <b>
            {props.note.remainingResinDiscounts}/{props.note.maxResinDiscounts}
          </b>
        </span>
      </div>
    </div>
  );
}

function StarRailNoteSummary(props: { note: StarRailNote }) {
  const percent = () =>
    Math.min(
      100,
      (props.note.currentStamina / Math.max(props.note.maxStamina, 1)) * 100
    );
  return (
    <div class="ga-note-block">
      <div class="ga-note-meter">
        <div class="ga-meter-copy">
          <span>开拓力</span>
          <b>
            {props.note.currentStamina}
            <small> / {props.note.maxStamina}</small>
          </b>
        </div>
        <span class="ga-meter-track">
          <i style={{ width: `${percent()}%` }} />
        </span>
        <small>
          {props.note.currentStamina >= props.note.maxStamina
            ? "已回满"
            : `${formatRecovery(props.note.staminaRecoverSeconds)}后回满`}
        </small>
      </div>
      <div class="ga-mini-stats">
        <span>
          委托派遣
          <b>
            {props.note.acceptedExpeditions}/{props.note.totalExpeditions}
          </b>
        </span>
        <span>
          每日训练
          <b>
            {props.note.currentTrainScore}/{props.note.maxTrainScore}
          </b>
        </span>
        <span>
          模拟宇宙
          <b>
            {props.note.currentRogueScore}/{props.note.maxRogueScore}
          </b>
        </span>
      </div>
    </div>
  );
}

export function GameAssistantView(props: GameAssistantViewProps) {
  const client = createMiyousheClient();
  const [tab, setTab] = createSignal<Tab>("overview");
  const [phase, setPhase] = createSignal<"loading" | "ready">("loading");
  const [authOpen, setAuthOpen] = createSignal(false);
  const [authBusy, setAuthBusy] = createSignal(false);
  const [safariBusy, setSafariBusy] = createSignal(false);
  const [authError, setAuthError] = createSignal("");
  const [diagOpen, setDiagOpen] = createSignal(false);
  const [diagText, setDiagText] = createSignal("");
  const [verifyOpen, setVerifyOpen] = createSignal(false);
  const [verifyHint, setVerifyHint] = createSignal("");
  const [verifyReady, setVerifyReady] = createSignal(false);
  const [verifyManual, setVerifyManual] = createSignal(false);
  let verifyBox: HTMLDivElement | undefined;
  let verifyTask:
    | { gt: string; challenge: string; newCaptcha: boolean }
    | undefined;
  let verifyPath = "";
  let captchaInstance:
    | {
        appendTo?: (el: HTMLElement) => void;
        verify?: () => void;
        showCaptcha?: () => void;
        onReady: (cb: () => void) => void;
        onSuccess: (cb: () => void) => void;
        onError?: (cb: () => void) => void;
        getValidate: () => Record<string, string> | null;
      }
    | undefined;
  const [cookieInput, setCookieInput] = createSignal("");
  const [showCookie, setShowCookie] = createSignal(false);
  const [session, setSession] = createSignal<AuthSession>();
  const [settings, setSettings] = createSignal<AssistantSettings>(
    DEFAULT_ASSISTANT_SETTINGS
  );
  const [notice, setNotice] = createSignal<{
    kind: "ok" | "error";
    text: string;
  }>();
  const [genshinCharacters, setGenshinCharacters] = createSignal<
    Record<string, LoadState<GenshinCharacter[]>>
  >({});
  const [starRailCharacters, setStarRailCharacters] = createSignal<
    Record<string, LoadState<HsrCharacter[]>>
  >({});
  const [genshinNotes, setGenshinNotes] = createSignal<
    Record<string, LoadState<GenshinNote>>
  >({});
  const [starRailNotes, setStarRailNotes] = createSignal<
    Record<string, LoadState<StarRailNote>>
  >({});
  const [signStates, setSignStates] = createSignal<
    Record<string, LoadState<SignInfo>>
  >({});
  const [claimBusy, setClaimBusy] = createSignal<Record<string, boolean>>({});
  const [selectedGenshinId, setSelectedGenshinId] = createSignal(0);
  const [selectedStarRailId, setSelectedStarRailId] = createSignal(0);

  let noticeTimer: number | undefined;
  let autoSignRunning = false;

  const roles = () => session()?.roles ?? [];

  const rolesFor = (game: AssistantGame) =>
    roles().filter(role => role.game === game);

  const roleFor = (game: AssistantGame): GameRole | undefined => {
    const list = rolesFor(game);
    const selected =
      game === "genshin"
        ? settings().selectedGenshin
        : settings().selectedStarrail;
    return list.find(role => role.uid === selected) ?? list[0];
  };

  const genshinRole = () => roleFor("genshin");
  const starRailRole = () => roleFor("starrail");

  // 原神和星铁的 UID 可能相同，共享的签到与忙碌状态必须按游戏分区。
  const roleStateKey = (
    game: AssistantGame,
    role: GameRole | undefined
  ): string => (role ? `${game}:${role.uid}` : "");

  const genshinState = () => stateOf(genshinCharacters(), genshinRole()?.uid);
  const starRailState = () =>
    stateOf(starRailCharacters(), starRailRole()?.uid);
  const genshinNoteState = () => stateOf(genshinNotes(), genshinRole()?.uid);
  const starRailNoteState = () => stateOf(starRailNotes(), starRailRole()?.uid);

  const genshinDetail = createMemo(() => {
    const list = genshinState().data ?? [];
    return (
      list.find(character => character.id === selectedGenshinId()) ?? list[0]
    );
  });

  const starRailDetail = createMemo(() => {
    const list = starRailState().data ?? [];
    return (
      list.find(character => character.id === selectedStarRailId()) ?? list[0]
    );
  });

  function notify(kind: "ok" | "error", text: string) {
    setNotice({ kind, text });
    if (noticeTimer) window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => setNotice(), 5200);
  }

  function patchSettings(patch: Partial<AssistantSettings>) {
    const next = { ...settings(), ...patch };
    setSettings(next);
    void saveAssistantSettings(next).catch(() => undefined);
  }

  function saveAuthSettings(
    discovered: GameRole[],
    resetAutoSignDate: boolean
  ) {
    const genshin = discovered.find(role => role.game === "genshin");
    const starRail = discovered.find(role => role.game === "starrail");
    const current = settings();
    const next: AssistantSettings = {
      ...current,
      selectedGenshin: discovered.some(
        role => role.uid === current.selectedGenshin
      )
        ? current.selectedGenshin
        : genshin?.uid ?? "",
      selectedStarrail: discovered.some(
        role => role.uid === current.selectedStarrail
      )
        ? current.selectedStarrail
        : starRail?.uid ?? "",
      cookieSavedAt: Date.now(),
      lastAutoSignDate: resetAutoSignDate ? "" : current.lastAutoSignDate,
    };
    setSettings(next);
    void saveAssistantSettings(next).catch(() => undefined);
    return next;
  }

  function resetDataStates() {
    setGenshinCharacters({});
    setStarRailCharacters({});
    setGenshinNotes({});
    setStarRailNotes({});
    setSignStates({});
    setSelectedGenshinId(0);
    setSelectedStarRailId(0);
  }

  async function authenticate(
    rawCookie: string,
    silent = false,
    providedRoles: GameRole[] = []
  ) {
    const normalized = normalizeCookie(rawCookie);
    if (!normalized) {
      setAuthError("请先粘贴 Cookie");
      return;
    }

    setAuthBusy(true);
    setAuthError("");
    try {
      const cookie = await client.exchangeLoginTicket(normalized);
      const invalid = validateCookie(cookie);
      if (invalid) {
        setAuthError(invalid);
        return;
      }
      const discovered =
        providedRoles.length > 0
          ? providedRoles
          : await client.discoverRoles(cookie);
      const roles = discovered;
      if (roles.length === 0) {
        const account = client.accountId(cookie);
        throw new Error(
          account
            ? `Cookie 已识别账号 ${account}，但该账号没有返回国服原神或星穹铁道角色。请确认这个米游社账号已经绑定游戏角色，且角色资料可见。`
            : "Cookie 有效，但没有找到国服原神或星穹铁道角色。请确认登录的是米游社国服账号，并已经绑定游戏角色。"
        );
      }
      const secure = await saveStoredCookie(cookie);
      const nextSettings = saveAuthSettings(roles, !silent);
      setSession({
        cookie,
        accountId: client.accountId(cookie),
        roles,
        secureStorage: secure,
        savedAt: nextSettings.cookieSavedAt,
      });
      resetDataStates();
      setCookieInput("");
      setAuthOpen(false);
      setPhase("ready");
      if (!silent) {
        notify(
          secure ? "ok" : "error",
          secure
            ? "已连接米游社，Cookie 已保存到系统钥匙串"
            : "已连接米游社，但 Cookie 写入系统钥匙串失败，本次登录状态不会保存"
        );
      }
    } catch (error) {
      setAuthError(friendlyError(error));
      setPhase("ready");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogin() {
    await authenticate(cookieInput());
  }

  function refreshDiagnostics() {
    const rows = client.diagnostics();
    if (rows.length === 0) {
      setDiagText("还没有请求记录。点“刷新”后再打开这里。");
      return;
    }
    const text = [
      `build=${client.buildTag()}`,
      ...rows
        .slice()
        .reverse()
        .map(
          row =>
            `${row.time}  ${row.method} ${row.path}\n` +
            `  retcode=${row.retcode}  message=${row.message || "-"}\n` +
            `  app_version=${row.appVersion}  client_type=${row.clientType}\n` +
            `  fp=${row.fp ?? "-"}  cookie=${row.cookie ?? "-"}\n` +
            `  data=${row.dataHead || "-"}`
        ),
    ].join("\n\n");
    setDiagText(text);
  }

  async function copyDiagnostics() {
    try {
      await navigator.clipboard.writeText(diagText());
      notify("ok", "诊断信息已复制，直接粘贴给我就行");
    } catch {
      notify("error", "复制失败，请手动选中文本复制");
    }
  }

  async function loadGeetestScript(): Promise<boolean> {
    const w = window as unknown as { initGeetest?: unknown };
    if (w.initGeetest) return true;
    return new Promise<boolean>(resolve => {
      const script = document.createElement("script");
      script.src = "https://static.geetest.com/static/js/gt.0.5.2.js";
      script.async = true;
      script.onload = () => resolve(Boolean(w.initGeetest));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }

  function submitCaptcha(captcha: NonNullable<typeof captchaInstance>) {
    const current = session();
    if (!current) return;
    const value = captcha.getValidate() || {};
    const validate = value.geetest_validate ?? "";
    if (!validate) {
      setVerifyHint("滑块结果不完整，请重新拖动一次");
      return;
    }
    void (async () => {
      try {
        await client.verifyVerificationRaw(current.cookie, verifyPath, {
          geetest_challenge:
            value.geetest_challenge ?? verifyTask?.challenge ?? "",
          geetest_validate: validate,
          geetest_seccode: value.geetest_seccode ?? `${validate}|jordan`,
        });
        setVerifyOpen(false);
        setVerifyHint("");
        notify("ok", "安全验证通过，正在重新读取…");
        void refreshAll();
      } catch (error) {
        setVerifyHint(`验证未通过：${friendlyError(error)}`);
      }
    })();
  }

  async function submitValidate(
    challenge: string,
    validate: string,
    seccode: string
  ) {
    const current = session();
    if (!current) return;
    try {
      await client.verifyVerificationRaw(current.cookie, verifyPath, {
        geetest_challenge: challenge,
        geetest_validate: validate,
        geetest_seccode: seccode,
      });
      setVerifyOpen(false);
      setVerifyHint("");
      notify("ok", "安全验证通过，正在重新读取…");
      void refreshAll();
    } catch (error) {
      setVerifyHint(`验证未通过：${friendlyError(error)}`);
    }
  }

  async function openVerify() {
    const current = session();
    if (!current) return;
    verifyPath = client.lastRiskPath() || "/genshin/api/character/list";
    setVerifyOpen(true);
    setVerifyReady(false);
    setVerifyManual(false);
    verifyTask = undefined;
    captchaInstance = undefined;
    verifyBox?.replaceChildren();
    setVerifyHint("正在向米游社申请验证任务…");
    try {
      verifyTask = await client.createVerification(current.cookie, verifyPath);
      if (await nativeCaptchaAvailable()) {
        setVerifyReady(true);
        setVerifyHint("请在“安全验证”窗口里拖动滑块…");
        const value = await nativeCaptcha(verifyTask.gt, verifyTask.challenge);
        const validate = value?.geetest_validate ?? "";
        if (!validate) {
          setVerifyHint(
            value?.error === "cancelled"
              ? "验证窗口已关闭，可点“重新获取任务”再试一次"
              : "验证窗口没有返回结果，可点“重新获取任务”再试一次"
          );
          setVerifyManual(true);
          return;
        }
        await submitValidate(
          value?.geetest_challenge ?? verifyTask.challenge,
          validate,
          value?.geetest_seccode ?? `${validate}|jordan`
        );
        return;
      }
      setVerifyHint("正在加载极验控件…");
      await startVerify();
    } catch (error) {
      setVerifyHint(friendlyError(error));
    }
  }

  async function startVerify() {
    if (!verifyTask || !verifyBox) return;
    const loaded = await loadGeetestScript();
    if (!loaded) {
      setVerifyHint("极验控件加载失败，请检查网络后重试");
      return;
    }
    const initGeetest = (
      window as unknown as {
        initGeetest: (
          options: Record<string, unknown>,
          callback: (captcha: NonNullable<typeof captchaInstance>) => void
        ) => void;
      }
    ).initGeetest;
    // Same bootstrap as paimon-toolbox / Snap Hutao: gt 0.5.2, bind product,
    // explicit api_server and protocol, then captcha.verify() from onReady.
    try {
      initGeetest(
        {
          protocol: "https://",
          gt: verifyTask.gt,
          challenge: verifyTask.challenge,
          new_captcha: true,
          product: "bind",
          api_server: "api.geetest.com",
        },
        captcha => {
          captchaInstance = captcha;
          captcha.appendTo?.(verifyBox as HTMLDivElement);
          captcha.onReady(() => {
            setVerifyReady(true);
            setVerifyHint("请拖动滑块完成验证");
            captcha.verify?.();
          });
          captcha.onSuccess(() => submitCaptcha(captcha));
          captcha.onError?.(() => {
            setVerifyHint("极验控件报错，点“重新获取任务”再试一次");
            setVerifyManual(true);
          });
        }
      );
    } catch {
      setVerifyHint("极验控件初始化失败，点“重新获取任务”再试一次");
      setVerifyManual(true);
    }
  }

  async function handleNativeLogin() {
    setSafariBusy(true);
    setAuthError("");
    try {
      const login = await openNativeCookieLogin();
      setCookieInput(login.cookie);
      await authenticate(login.cookie, false, login.roles);
    } catch (error) {
      setAuthError(friendlyError(error));
    } finally {
      setSafariBusy(false);
    }
  }

  async function handleOpenSafariLogin() {
    setSafariBusy(true);
    setAuthError("");
    try {
      await openSafariLogin();
      notify(
        "ok",
        "已打开 Safari，请登录米游社，然后回来点“读取 Cookie 并连接”"
      );
    } catch (error) {
      setAuthError(friendlyError(error));
    } finally {
      setSafariBusy(false);
    }
  }

  async function handleReadSafariCookie() {
    setSafariBusy(true);
    setAuthError("");
    try {
      const cookie = await readSafariCookie();
      setCookieInput(cookie);
      await authenticate(cookie);
    } catch (error) {
      setAuthError(friendlyError(error));
    } finally {
      setSafariBusy(false);
    }
  }

  async function handleLogout() {
    await clearStoredCookie();
    setSession(undefined);
    const next: AssistantSettings = {
      ...settings(),
      selectedGenshin: "",
      selectedStarrail: "",
      cookieSavedAt: 0,
      lastAutoSignDate: "",
    };
    setSettings(next);
    void saveAssistantSettings(next).catch(() => undefined);
    resetDataStates();
    setAuthOpen(true);
    setCookieInput("");
    setAuthError("");
    notify("ok", "已清除本机保存的 Cookie");
  }

  async function loadGenshinCharacters(force = false) {
    const data = session();
    const role = genshinRole();
    if (!data || !role) return;
    const current = genshinCharacters()[role.uid];
    if (
      !force &&
      (current?.status === "loading" || current?.status === "ready")
    ) {
      return;
    }

    setGenshinCharacters(previous => ({
      ...previous,
      [role.uid]: { status: "loading" },
    }));
    try {
      const characters = await client.getGenshinCharacters(data.cookie, role);
      setGenshinCharacters(previous => ({
        ...previous,
        [role.uid]: {
          status: "ready",
          data: characters,
          updatedAt: Date.now(),
        },
      }));
      if (!characters.some(character => character.id === selectedGenshinId())) {
        setSelectedGenshinId(characters[0]?.id ?? 0);
      }
    } catch (error) {
      setGenshinCharacters(previous => ({
        ...previous,
        [role.uid]: { status: "error", error: friendlyError(error) },
      }));
    }
  }

  async function loadStarRailCharacters(force = false) {
    const data = session();
    const role = starRailRole();
    if (!data || !role) return;
    const current = starRailCharacters()[role.uid];
    if (
      !force &&
      (current?.status === "loading" || current?.status === "ready")
    ) {
      return;
    }

    setStarRailCharacters(previous => ({
      ...previous,
      [role.uid]: { status: "loading" },
    }));
    try {
      const characters = await client.getStarRailCharacters(data.cookie, role);
      setStarRailCharacters(previous => ({
        ...previous,
        [role.uid]: {
          status: "ready",
          data: characters,
          updatedAt: Date.now(),
        },
      }));
      if (
        !characters.some(character => character.id === selectedStarRailId())
      ) {
        setSelectedStarRailId(characters[0]?.id ?? 0);
      }
    } catch (error) {
      setStarRailCharacters(previous => ({
        ...previous,
        [role.uid]: { status: "error", error: friendlyError(error) },
      }));
    }
  }

  async function loadGenshinNote(force = false) {
    const data = session();
    const role = genshinRole();
    if (!data || !role) return;
    const current = genshinNotes()[role.uid];
    if (!force && current && current.status !== "error") return;

    setGenshinNotes(previous => ({
      ...previous,
      [role.uid]: { status: "loading" },
    }));
    try {
      const note = await client.getGenshinNote(data.cookie, role);
      setGenshinNotes(previous => ({
        ...previous,
        [role.uid]: { status: "ready", data: note, updatedAt: Date.now() },
      }));
    } catch (error) {
      setGenshinNotes(previous => ({
        ...previous,
        [role.uid]: { status: "error", error: friendlyError(error) },
      }));
    }
  }

  async function loadStarRailNote(force = false) {
    const data = session();
    const role = starRailRole();
    if (!data || !role) return;
    const current = starRailNotes()[role.uid];
    if (!force && current && current.status !== "error") return;

    setStarRailNotes(previous => ({
      ...previous,
      [role.uid]: { status: "loading" },
    }));
    try {
      const note = await client.getStarRailNote(data.cookie, role);
      setStarRailNotes(previous => ({
        ...previous,
        [role.uid]: { status: "ready", data: note, updatedAt: Date.now() },
      }));
    } catch (error) {
      setStarRailNotes(previous => ({
        ...previous,
        [role.uid]: { status: "error", error: friendlyError(error) },
      }));
    }
  }

  async function loadSignInfo(
    game: AssistantGame,
    role: GameRole | undefined,
    force = false
  ) {
    const data = session();
    if (!data || !role) return;
    const key = roleStateKey(game, role);
    const current = signStates()[key];
    if (!force && current && current.status !== "error") return;

    setSignStates(previous => ({
      ...previous,
      [key]: { status: "loading" },
    }));
    try {
      const sign = await client.getSignInfo(data.cookie, game, role);
      setSignStates(previous => ({
        ...previous,
        [key]: { status: "ready", data: sign, updatedAt: Date.now() },
      }));
    } catch (error) {
      setSignStates(previous => ({
        ...previous,
        [key]: { status: "error", error: friendlyError(error) },
      }));
    }
  }

  async function claimSign(game: AssistantGame, role: GameRole) {
    const data = session();
    const key = roleStateKey(game, role);
    if (!data || claimBusy()[key]) return;
    setClaimBusy(previous => ({ ...previous, [key]: true }));
    try {
      const result = await client.claimSign(data.cookie, game, role);
      notify("ok", `${GAME_LABEL[game]} · ${role.nickname}：${result.message}`);
      await loadSignInfo(game, role, true);
    } catch (error) {
      notify(
        "error",
        `${GAME_LABEL[game]}·${role.nickname}：${friendlyError(error)}`
      );
    } finally {
      setClaimBusy(previous => ({ ...previous, [key]: false }));
    }
  }

  async function runAutoSign() {
    const data = session();
    if (!data || !settings().autoSign || autoSignRunning) return;
    const today = todayKey();
    if (settings().lastAutoSignDate === today) return;

    autoSignRunning = true;
    const messages: string[] = [];
    for (const game of ["genshin", "starrail"] as const) {
      const role = roleFor(game);
      if (!role) continue;
      try {
        const info = await client.getSignInfo(data.cookie, game, role);
        if (info.signed) {
          messages.push(`${GAME_LABEL[game]}已签`);
        } else {
          const result = await client.claimSign(data.cookie, game, role);
          messages.push(
            `${GAME_LABEL[game]}${result.alreadySigned ? "已签" : "签到成功"}`
          );
        }
        setSignStates(previous => ({
          ...previous,
          [roleStateKey(game, role)]: {
            status: "ready",
            data: { signed: true, totalDays: info.totalDays },
            updatedAt: Date.now(),
          },
        }));
      } catch (error) {
        messages.push(`${GAME_LABEL[game]}失败：${friendlyError(error)}`);
      }
    }
    if (messages.length > 0) {
      notify("ok", `自动签到：${messages.join(" · ")}`);
    }
    autoSignRunning = false;
    patchSettings({ lastAutoSignDate: today });
  }

  async function refreshAll() {
    if (!session()) return;
    setSelectedGenshinId(0);
    setSelectedStarRailId(0);
    if (tab() === "overview") {
      await Promise.all([
        loadGenshinNote(true),
        loadStarRailNote(true),
        loadSignInfo("genshin", genshinRole(), true),
        loadSignInfo("starrail", starRailRole(), true),
      ]);
      return;
    }
    if (tab() === "genshin") {
      await loadGenshinCharacters(true);
      return;
    }
    if (tab() === "starrail") {
      await loadStarRailCharacters(true);
      return;
    }
    if (tab() === "sign") {
      await Promise.all([
        loadSignInfo("genshin", genshinRole(), true),
        loadSignInfo("starrail", starRailRole(), true),
      ]);
    }
  }

  async function selectRole(game: AssistantGame, uid: string) {
    if (game === "genshin") patchSettings({ selectedGenshin: uid });
    else patchSettings({ selectedStarrail: uid });
    if (game === "genshin") {
      setSelectedGenshinId(0);
      await loadGenshinCharacters(true);
      await loadGenshinNote(true);
    } else {
      setSelectedStarRailId(0);
      await loadStarRailCharacters(true);
      await loadStarRailNote(true);
    }
  }

  const newsPosts = createMemo<NewsPost[]>(() => {
    const result: NewsPost[] = [];
    for (const source of props.games) {
      const game = gameFromSourceId(source.id);
      if (!game) continue;
      for (const post of source.posts()) {
        result.push({
          id: `${game}-${post.id}`,
          game,
          gameTitle: source.title,
          title: post.title,
          date: post.date,
          link: post.link,
        });
      }
    }
    return result.sort((left, right) =>
      right.date.localeCompare(left.date, "zh-CN")
    );
  });

  onMount(() => {
    void (async () => {
      try {
        await purgeLegacyRequestFiles();
        let loadedSettings = await loadAssistantSettings();
        if (!loadedSettings.deviceId) {
          loadedSettings = { ...loadedSettings, deviceId: randomUuid() };
          void saveAssistantSettings(loadedSettings).catch(() => undefined);
        }
        setSettings(loadedSettings);
        setDeviceId(loadedSettings.deviceId);
        const stored = await loadStoredCookie();
        if (!stored.cookie) {
          setPhase("ready");
          setAuthOpen(true);
          return;
        }
        await authenticate(stored.cookie, true);
      } catch (error) {
        setAuthError(friendlyError(error));
        setPhase("ready");
        setAuthOpen(true);
      }
    })();
  });

  onCleanup(() => {
    if (noticeTimer) window.clearTimeout(noticeTimer);
  });

  createEffect(
    on(
      () =>
        [
          tab(),
          session(),
          settings().selectedGenshin,
          settings().selectedStarrail,
        ] as const,
      () => {
        if (!session()) return;
        if (tab() === "genshin") void loadGenshinCharacters();
        else if (tab() === "starrail") void loadStarRailCharacters();
        else if (tab() === "overview") {
          void loadGenshinNote();
          void loadStarRailNote();
          void loadSignInfo("genshin", genshinRole());
          void loadSignInfo("starrail", starRailRole());
        } else if (tab() === "sign") {
          void loadSignInfo("genshin", genshinRole());
          void loadSignInfo("starrail", starRailRole());
        }
      },
      { defer: false }
    )
  );

  createEffect(
    on(
      () => [session(), settings().autoSign, settings().lastAutoSignDate],
      () => {
        if (session() && settings().autoSign) void runAutoSign();
      },
      { defer: true }
    )
  );

  const currentGameSource = (game: AssistantGame) =>
    props.games.find(source => gameFromSourceId(source.id) === game);

  const displayTitle = () => {
    const game = currentGameSource("genshin");
    return game?.title ?? "游戏助手";
  };

  return (
    <section class="ga-page" aria-label="游戏助手">
      <header class="ga-header">
        <div class="ga-title-block">
          <span class="ga-kicker">YAAGLM · GAME ASSISTANT</span>
          <h1>游戏助手</h1>
          <p>
            把 {displayTitle()} 与星穹铁道的角色、便笺、签到和资讯放在一个页面里
          </p>
        </div>
        <div class="ga-header-actions">
          <Show when={session() && !authOpen()}>
            <button
              type="button"
              class="ga-button ga-button-ghost"
              onClick={() => void refreshAll()}
            >
              刷新
            </button>
            <button
              type="button"
              class="ga-button ga-button-ghost"
              onClick={() => {
                refreshDiagnostics();
                setDiagOpen(true);
              }}
            >
              诊断
            </button>
            <button
              type="button"
              class="ga-account-chip"
              onClick={() => {
                setAuthError("");
                setAuthOpen(true);
              }}
              title="管理账号"
            >
              <span class="ga-account-dot" />
              <span>
                {session()?.accountId
                  ? `米游社 ${session()?.accountId}`
                  : "米游社账号"}
              </span>
            </button>
          </Show>
          <button
            type="button"
            class="ga-close"
            onClick={props.onClose}
            aria-label="返回游戏"
            title="返回游戏"
          >
            ×
          </button>
        </div>
      </header>

      <Show when={phase() === "loading"}>
        <div class="ga-page-loading">
          <span class="ga-spinner" />
          <p>正在读取本机保存的账号…</p>
        </div>
      </Show>

      <Show when={phase() === "ready" && (authOpen() || !session())}>
        <section class="ga-auth-layout">
          <div class="ga-auth-hero">
            <span class="ga-kicker">CONNECT MIYOUSHE</span>
            <h2>
              把米游社的游戏记录，
              <br />
              搬进启动器。
            </h2>
            <p class="ga-auth-lead">
              登录后读取完整角色列表、角色面板、实时便笺和每日签到状态。
              不是截图，也不是跳转网页。
            </p>
            <div class="ga-feature-list">
              <div>
                <b>01</b>
                <span>原神 / 星穹铁道全角色</span>
                <small>等级、命座、武器、遗器、技能与参考练度</small>
              </div>
              <div>
                <b>02</b>
                <span>实时便笺</span>
                <small>树脂、开拓力、委托、派遣与周常进度</small>
              </div>
              <div>
                <b>03</b>
                <span>每日签到</span>
                <small>查看今日状态，手动签到，也可开启启动时自动签到</small>
              </div>
            </div>
            <div class="ga-security-note">
              <span class="ga-security-icon">⌁</span>
              <p>
                Cookie 只保存在系统钥匙串，不写入 yaaglm.log
                或磁盘文件，也不会随设置或备份导出。
              </p>
            </div>
          </div>

          <div class="ga-auth-card">
            <div class="ga-auth-card-head">
              <div>
                <span class="ga-kicker">MIYOUSHE COOKIE</span>
                <h3>{session() ? "更换账号" : "连接米游社"}</h3>
              </div>
              <Show when={session()}>
                <button
                  type="button"
                  class="ga-text-button"
                  onClick={() => setAuthOpen(false)}
                >
                  取消
                </button>
              </Show>
            </div>
            <Show when={authError()}>
              <p class="ga-form-error">{authError()}</p>
            </Show>
            <div class="ga-auth-actions">
              <button
                type="button"
                class="ga-button ga-button-primary"
                disabled={safariBusy()}
                onClick={() => void handleNativeLogin()}
              >
                {safariBusy() ? "通行证登录中…" : "打开米哈游通行证并登录"}
              </button>
            </div>
            <p class="ga-field-hint">
              在弹出的官方通行证窗口完成登录即可。启动器会自动申请 SToken、换取
              CookieToken 并识别角色，不需要扫码，也不需要从 Safari 复制
              Cookie。
            </p>
            <Show when={session()}>
              <button
                type="button"
                class="ga-danger-link"
                onClick={() => void handleLogout()}
              >
                清除本机 Cookie
              </button>
            </Show>
          </div>
        </section>
      </Show>

      <Show when={phase() === "ready" && session() && !authOpen()}>
        <nav class="ga-tabs" aria-label="游戏助手功能">
          <For each={TABS}>
            {item => (
              <button
                type="button"
                class="ga-tab"
                classList={{ "ga-tab-active": tab() === item.id }}
                onClick={() => setTab(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            )}
          </For>
        </nav>

        <div class="ga-verify-bar">
          <button
            type="button"
            class="ga-text-button"
            onClick={() => void openVerify()}
          >
            遇到验证码？点这完成验证
          </button>
        </div>

        <Show when={notice()}>
          {current => (
            <div
              class="ga-notice"
              classList={{ "ga-notice-error": current().kind === "error" }}
              role="status"
            >
              <span>{current().kind === "ok" ? "✓" : "!"}</span>
              <p>{current().text}</p>
              <button type="button" onClick={() => setNotice()}>
                ×
              </button>
            </div>
          )}
        </Show>

        <Show when={tab() === "overview"}>
          <div class="ga-overview">
            <div class="ga-overview-grid">
              <For each={["genshin", "starrail"] as const}>
                {game => {
                  const role = () =>
                    game === "genshin" ? genshinRole() : starRailRole();
                  const noteState = () =>
                    game === "genshin"
                      ? genshinNoteState()
                      : starRailNoteState();
                  const signState = () =>
                    stateOf(signStates(), roleStateKey(game, role()));
                  return (
                    <article class="ga-game-card">
                      <div class="ga-game-card-head">
                        <div>
                          <span class="ga-game-tag">{GAME_LABEL[game]}</span>
                          <h2>{role()?.nickname ?? "未绑定角色"}</h2>
                          <Show when={role()}>
                            <p>
                              UID {role()?.uid} ·{" "}
                              {role()?.regionName ?? role()?.server}
                            </p>
                          </Show>
                        </div>
                        <Show when={signState().data}>
                          {sign => (
                            <span
                              class="ga-sign-pill"
                              classList={{ "ga-sign-done": sign().signed }}
                            >
                              {sign().signed ? "今日已签" : "今日未签"}
                            </span>
                          )}
                        </Show>
                      </div>

                      <Show
                        when={role()}
                        fallback={
                          <EmptyBlock
                            title={`这个账号没有绑定${GAME_LABEL[game]}角色`}
                            detail="在米游社绑定角色后重新验证 Cookie。"
                          />
                        }
                      >
                        <Show
                          when={noteState().status !== "error"}
                          fallback={
                            <ErrorBlock
                              message={noteState().error ?? "便笺读取失败"}
                              onRetry={() => {
                                if (game === "genshin")
                                  void loadGenshinNote(true);
                                else void loadStarRailNote(true);
                              }}
                            />
                          }
                        >
                          <Show
                            when={
                              noteState().status === "ready" && noteState().data
                            }
                            fallback={<LoadingBlock label="读取实时便笺" />}
                          >
                            {note => (
                              <Show
                                when={game === "genshin"}
                                fallback={
                                  <StarRailNoteSummary
                                    note={note() as StarRailNote}
                                  />
                                }
                              >
                                <GenshinNoteSummary
                                  note={note() as GenshinNote}
                                />
                              </Show>
                            )}
                          </Show>
                        </Show>
                        <div class="ga-card-actions">
                          <button
                            type="button"
                            class="ga-button ga-button-ghost"
                            onClick={() =>
                              setTab(
                                game === "genshin" ? "genshin" : "starrail"
                              )
                            }
                          >
                            查看角色
                          </button>
                          <button
                            type="button"
                            class="ga-button ga-button-small"
                            disabled={
                              !signState().data ||
                              signState().data?.signed ||
                              claimBusy()[roleStateKey(game, role())]
                            }
                            onClick={() => {
                              const target = role();
                              if (target) void claimSign(game, target);
                            }}
                          >
                            {signState().data?.signed
                              ? "已签到"
                              : claimBusy()[roleStateKey(game, role())]
                              ? "签到中…"
                              : "签到"}
                          </button>
                        </div>
                      </Show>
                    </article>
                  );
                }}
              </For>
            </div>

            <div class="ga-overview-lower">
              <section class="ga-panel ga-sign-panel">
                <div class="ga-panel-head">
                  <div>
                    <span class="ga-kicker">DAILY CHECK-IN</span>
                    <h2>今日签到</h2>
                  </div>
                  <button
                    type="button"
                    class="ga-text-button"
                    onClick={() => setTab("sign")}
                  >
                    查看全部
                  </button>
                </div>
                <For each={["genshin", "starrail"] as const}>
                  {game => {
                    const role = () =>
                      game === "genshin" ? genshinRole() : starRailRole();
                    const sign = () =>
                      stateOf(signStates(), roleStateKey(game, role()));
                    return (
                      <div class="ga-sign-row">
                        <span class="ga-sign-game">{GAME_LABEL[game]}</span>
                        <Show
                          when={role()}
                          fallback={<span class="ga-muted">未绑定角色</span>}
                        >
                          <span class="ga-sign-name">{role()?.nickname}</span>
                          <span
                            class="ga-sign-status"
                            classList={{ "ga-sign-done": sign().data?.signed }}
                          >
                            {sign().status === "loading"
                              ? "读取中…"
                              : sign().status === "error"
                              ? "读取失败"
                              : sign().data?.signed
                              ? `已签 · 本月 ${sign().data?.totalDays} 天`
                              : "今日未签"}
                          </span>
                          <button
                            type="button"
                            class="ga-button ga-button-small"
                            disabled={
                              !sign().data ||
                              sign().data?.signed ||
                              claimBusy()[roleStateKey(game, role())]
                            }
                            onClick={() => {
                              const target = role();
                              if (target) void claimSign(game, target);
                            }}
                          >
                            {sign().data?.signed
                              ? "已签"
                              : claimBusy()[roleStateKey(game, role())]
                              ? "签到中…"
                              : "签到"}
                          </button>
                        </Show>
                      </div>
                    );
                  }}
                </For>
                <label class="ga-switch-row">
                  <span>
                    <b>启动助手时自动签到</b>
                    <small>每天只执行一次，失败不会反复重试</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings().autoSign}
                    onChange={event =>
                      patchSettings({ autoSign: event.currentTarget.checked })
                    }
                  />
                  <i class="ga-switch" />
                </label>
              </section>

              <section class="ga-panel ga-news-panel">
                <div class="ga-panel-head">
                  <div>
                    <span class="ga-kicker">OFFICIAL FEED</span>
                    <h2>官方资讯</h2>
                  </div>
                  <button
                    type="button"
                    class="ga-text-button"
                    onClick={() => setTab("news")}
                  >
                    更多
                  </button>
                </div>
                <Show
                  when={newsPosts().length > 0}
                  fallback={
                    <p class="ga-muted ga-news-empty">
                      资讯还在加载。启动器会先显示首页，再后台拉取公告。
                    </p>
                  }
                >
                  <For each={newsPosts().slice(0, 4)}>
                    {post => (
                      <button
                        type="button"
                        class="ga-news-row"
                        onClick={() => void open(post.link)}
                      >
                        <span class="ga-news-game">
                          {GAME_LABEL[post.game]}
                        </span>
                        <span class="ga-news-title">{post.title}</span>
                        <time>{post.date}</time>
                      </button>
                    )}
                  </For>
                </Show>
              </section>
            </div>
          </div>
        </Show>

        <Show when={tab() === "genshin"}>
          <section class="ga-character-page">
            <div class="ga-list-toolbar">
              <div>
                <span class="ga-kicker">GENSHIN IMPACT</span>
                <h2>原神角色</h2>
              </div>
              <Show
                when={rolesFor("genshin").length > 1}
                fallback={
                  <span class="ga-role-chip">
                    {genshinRole()?.nickname ?? "未绑定角色"} · UID{" "}
                    {genshinRole()?.uid ?? "—"}
                  </span>
                }
              >
                <select
                  class="ga-role-select"
                  value={genshinRole()?.uid ?? ""}
                  onChange={event =>
                    void selectRole("genshin", event.currentTarget.value)
                  }
                >
                  <For each={rolesFor("genshin")}>
                    {role => (
                      <option value={role.uid}>
                        {role.nickname} · {role.uid}
                      </option>
                    )}
                  </For>
                </select>
              </Show>
              <span class="ga-list-count">
                {genshinState().status === "ready"
                  ? `${genshinState().data?.length ?? 0} 名角色`
                  : ""}
              </span>
            </div>

            <Show
              when={genshinRole()}
              fallback={
                <EmptyBlock
                  title="这个 Cookie 没有原神角色"
                  detail="在米游社绑定原神角色后，用同一个 Cookie 重新验证。"
                />
              }
            >
              <Show
                when={genshinState().status !== "error"}
                fallback={
                  <ErrorBlock
                    message={genshinState().error ?? "角色读取失败"}
                    onRetry={() => void loadGenshinCharacters(true)}
                  />
                }
              >
                <Show
                  when={
                    genshinState().status === "ready" &&
                    (genshinState().data?.length ?? 0) > 0
                  }
                  fallback={
                    <Show
                      when={genshinState().status === "ready"}
                      fallback={<LoadingBlock label="读取原神角色" />}
                    >
                      <EmptyBlock
                        title="没有读到角色"
                        detail="请确认米游社「游戏记录」里的角色详情已公开。"
                      />
                    </Show>
                  }
                >
                  <div class="ga-character-layout">
                    <div class="ga-character-grid">
                      <For each={genshinState().data ?? []}>
                        {character => (
                          <button
                            type="button"
                            class="ga-character-card"
                            classList={{
                              "ga-character-card-active":
                                genshinDetail()?.id === character.id,
                            }}
                            onClick={() => setSelectedGenshinId(character.id)}
                          >
                            <span class="ga-character-portrait">
                              <Show
                                when={character.icon}
                                fallback={
                                  <span class="ga-portrait-fallback">
                                    {character.name.slice(0, 1)}
                                  </span>
                                }
                              >
                                <img
                                  src={character.icon}
                                  alt=""
                                  loading="lazy"
                                  referrerpolicy="no-referrer"
                                />
                              </Show>
                              <i
                                class="ga-element-dot"
                                style={{
                                  background: elementColor(character.element),
                                }}
                              />
                            </span>
                            <span class="ga-character-meta">
                              <b>{character.name}</b>
                              <small>
                                Lv.{character.level} · {character.element}
                              </small>
                              <span class="ga-stars">
                                {Array.from({ length: character.rarity }).map(
                                  () => "★"
                                )}
                              </span>
                            </span>
                            <ScoreBadge
                              score={character.score}
                              grade={character.scoreGrade}
                            />
                          </button>
                        )}
                      </For>
                    </div>
                    <Show when={genshinDetail()}>
                      {character => (
                        <aside class="ga-detail-panel">
                          <div class="ga-detail-head">
                            <div class="ga-detail-portrait">
                              <Show
                                when={character().icon}
                                fallback={
                                  <span class="ga-portrait-fallback">
                                    {character().name.slice(0, 1)}
                                  </span>
                                }
                              >
                                <img
                                  src={character().icon}
                                  alt=""
                                  referrerpolicy="no-referrer"
                                />
                              </Show>
                            </div>
                            <div>
                              <span class="ga-kicker">
                                {character().element} · {character().rarity} 星
                              </span>
                              <h2>{character().name}</h2>
                              <p>
                                Lv.{character().level} · 命座 C
                                {character().constellation} · 好感{" "}
                                {character().friendship}
                              </p>
                            </div>
                          </div>
                          <ScorePanel
                            score={character().score}
                            grade={character().scoreGrade}
                          />
                          <Show when={character().weapon}>
                            {weapon => (
                              <section class="ga-detail-section">
                                <div class="ga-section-title">
                                  <span>武器</span>
                                  <small>精炼 R{weapon().refinement}</small>
                                </div>
                                <div class="ga-weapon-row">
                                  <Show when={weapon().icon}>
                                    <img
                                      src={weapon().icon}
                                      alt=""
                                      referrerpolicy="no-referrer"
                                    />
                                  </Show>
                                  <div>
                                    <b>{weapon().name}</b>
                                    <small>
                                      Lv.{weapon().level} · {weapon().rarity} 星
                                    </small>
                                    <Show when={weapon().mainStat}>
                                      {stat => (
                                        <span>
                                          {stat().name} {stat().value}
                                        </span>
                                      )}
                                    </Show>
                                  </div>
                                </div>
                              </section>
                            )}
                          </Show>
                          <Show when={character().stats.length > 0}>
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>面板</span>
                                <small>游戏记录公开数据</small>
                              </div>
                              <div class="ga-stat-grid">
                                <For each={character().stats}>
                                  {stat => (
                                    <span>
                                      <small>{stat.name}</small>
                                      <b>{stat.value}</b>
                                    </span>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                          <Show when={character().artifacts.length > 0}>
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>圣遗物</span>
                                <small>{character().artifacts.length} 件</small>
                              </div>
                              <div class="ga-relic-list">
                                <For each={character().artifacts}>
                                  {artifact => (
                                    <div class="ga-relic-row">
                                      <Show when={artifact.icon}>
                                        <img
                                          src={artifact.icon}
                                          alt=""
                                          referrerpolicy="no-referrer"
                                        />
                                      </Show>
                                      <div>
                                        <b>{artifact.name}</b>
                                        <small>
                                          {artifact.setName || artifact.slot} ·
                                          +{artifact.level}
                                        </small>
                                        <span>
                                          {artifact.mainStat.name}{" "}
                                          {artifact.mainStat.value}
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                          <Show when={character().skills.length > 0}>
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>天赋</span>
                                <small>等级</small>
                              </div>
                              <div class="ga-skill-list">
                                <For each={character().skills}>
                                  {skill => (
                                    <span>
                                      <small>{skill.name}</small>
                                      <b>{skill.level}</b>
                                    </span>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                        </aside>
                      )}
                    </Show>
                  </div>
                </Show>
              </Show>
            </Show>
          </section>
        </Show>

        <Show when={tab() === "starrail"}>
          <section class="ga-character-page">
            <div class="ga-list-toolbar">
              <div>
                <span class="ga-kicker">HONKAI: STAR RAIL</span>
                <h2>星穹铁道角色</h2>
              </div>
              <Show
                when={rolesFor("starrail").length > 1}
                fallback={
                  <span class="ga-role-chip">
                    {starRailRole()?.nickname ?? "未绑定角色"} · UID{" "}
                    {starRailRole()?.uid ?? "—"}
                  </span>
                }
              >
                <select
                  class="ga-role-select"
                  value={starRailRole()?.uid ?? ""}
                  onChange={event =>
                    void selectRole("starrail", event.currentTarget.value)
                  }
                >
                  <For each={rolesFor("starrail")}>
                    {role => (
                      <option value={role.uid}>
                        {role.nickname} · {role.uid}
                      </option>
                    )}
                  </For>
                </select>
              </Show>
              <span class="ga-list-count">
                {starRailState().status === "ready"
                  ? `${starRailState().data?.length ?? 0} 名角色`
                  : ""}
              </span>
            </div>

            <Show
              when={starRailRole()}
              fallback={
                <EmptyBlock
                  title="这个 Cookie 没有星穹铁道角色"
                  detail="在米游社绑定星穹铁道角色后，用同一个 Cookie 重新验证。"
                />
              }
            >
              <Show
                when={starRailState().status !== "error"}
                fallback={
                  <ErrorBlock
                    message={starRailState().error ?? "角色读取失败"}
                    onRetry={() => void loadStarRailCharacters(true)}
                  />
                }
              >
                <Show
                  when={
                    starRailState().status === "ready" &&
                    (starRailState().data?.length ?? 0) > 0
                  }
                  fallback={
                    <Show
                      when={starRailState().status === "ready"}
                      fallback={<LoadingBlock label="读取星穹铁道角色" />}
                    >
                      <EmptyBlock
                        title="没有读到角色"
                        detail="请确认米游社「游戏记录」里的角色详情已公开。"
                      />
                    </Show>
                  }
                >
                  <div class="ga-character-layout">
                    <div class="ga-character-grid">
                      <For each={starRailState().data ?? []}>
                        {character => (
                          <button
                            type="button"
                            class="ga-character-card"
                            classList={{
                              "ga-character-card-active":
                                starRailDetail()?.id === character.id,
                            }}
                            onClick={() => setSelectedStarRailId(character.id)}
                          >
                            <span class="ga-character-portrait">
                              <Show
                                when={character.icon}
                                fallback={
                                  <span class="ga-portrait-fallback">
                                    {character.name.slice(0, 1)}
                                  </span>
                                }
                              >
                                <img
                                  src={character.icon}
                                  alt=""
                                  loading="lazy"
                                  referrerpolicy="no-referrer"
                                />
                              </Show>
                              <i
                                class="ga-element-dot"
                                style={{
                                  background: elementColor(character.element),
                                }}
                              />
                            </span>
                            <span class="ga-character-meta">
                              <b>{character.name}</b>
                              <small>
                                Lv.{character.level} · {character.path}
                              </small>
                              <span class="ga-stars">
                                {Array.from({ length: character.rarity }).map(
                                  () => "★"
                                )}
                              </span>
                            </span>
                            <ScoreBadge
                              score={character.score}
                              grade={character.scoreGrade}
                            />
                          </button>
                        )}
                      </For>
                    </div>
                    <Show when={starRailDetail()}>
                      {character => (
                        <aside class="ga-detail-panel">
                          <div class="ga-detail-head">
                            <div class="ga-detail-portrait">
                              <Show
                                when={character().icon}
                                fallback={
                                  <span class="ga-portrait-fallback">
                                    {character().name.slice(0, 1)}
                                  </span>
                                }
                              >
                                <img
                                  src={character().icon}
                                  alt=""
                                  referrerpolicy="no-referrer"
                                />
                              </Show>
                            </div>
                            <div>
                              <span class="ga-kicker">
                                {character().element} · {character().path}
                              </span>
                              <h2>{character().name}</h2>
                              <p>
                                Lv.{character().level} · 星魂 E
                                {character().rank} · {character().rarity} 星
                              </p>
                            </div>
                          </div>
                          <ScorePanel
                            score={character().score}
                            grade={character().scoreGrade}
                          />
                          <Show when={character().equip}>
                            {equip => (
                              <section class="ga-detail-section">
                                <div class="ga-section-title">
                                  <span>光锥</span>
                                  <small>叠影 S{equip().rank}</small>
                                </div>
                                <div class="ga-weapon-row">
                                  <Show when={equip().icon}>
                                    <img
                                      src={equip().icon}
                                      alt=""
                                      referrerpolicy="no-referrer"
                                    />
                                  </Show>
                                  <div>
                                    <b>{equip().name}</b>
                                    <small>
                                      Lv.{equip().level} · {equip().rarity} 星
                                    </small>
                                  </div>
                                </div>
                              </section>
                            )}
                          </Show>
                          <Show when={character().stats.length > 0}>
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>面板</span>
                                <small>游戏记录公开数据</small>
                              </div>
                              <div class="ga-stat-grid">
                                <For each={character().stats}>
                                  {stat => (
                                    <span>
                                      <small>{stat.name}</small>
                                      <b>{stat.value}</b>
                                    </span>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                          <Show
                            when={
                              character().relics.length +
                                character().ornaments.length >
                              0
                            }
                          >
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>遗器</span>
                                <small>
                                  {character().relics.length +
                                    character().ornaments.length}{" "}
                                  件
                                </small>
                              </div>
                              <div class="ga-relic-list">
                                <For
                                  each={[
                                    ...character().relics,
                                    ...character().ornaments,
                                  ]}
                                >
                                  {relic => (
                                    <div class="ga-relic-row">
                                      <Show when={relic.icon}>
                                        <img
                                          src={relic.icon}
                                          alt=""
                                          referrerpolicy="no-referrer"
                                        />
                                      </Show>
                                      <div>
                                        <b>{relic.name}</b>
                                        <small>+{relic.level}</small>
                                        <span>
                                          {relic.mainStat.name}{" "}
                                          {relic.mainStat.value}
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                          <Show when={character().skills.length > 0}>
                            <section class="ga-detail-section">
                              <div class="ga-section-title">
                                <span>技能</span>
                                <small>等级</small>
                              </div>
                              <div class="ga-skill-list">
                                <For each={character().skills}>
                                  {skill => (
                                    <span>
                                      <small>{skill.name}</small>
                                      <b>{skill.level}</b>
                                    </span>
                                  )}
                                </For>
                              </div>
                            </section>
                          </Show>
                        </aside>
                      )}
                    </Show>
                  </div>
                </Show>
              </Show>
            </Show>
          </section>
        </Show>

        <Show when={tab() === "sign"}>
          <section class="ga-sign-page">
            <div class="ga-list-toolbar">
              <div>
                <span class="ga-kicker">DAILY CHECK-IN</span>
                <h2>每日签到</h2>
              </div>
              <label class="ga-switch-row ga-switch-inline">
                <span>
                  <b>自动签到</b>
                  <small>打开助手时，每天一次</small>
                </span>
                <input
                  type="checkbox"
                  checked={settings().autoSign}
                  onChange={event =>
                    patchSettings({ autoSign: event.currentTarget.checked })
                  }
                />
                <i class="ga-switch" />
              </label>
            </div>
            <div class="ga-sign-cards">
              <For each={["genshin", "starrail"] as const}>
                {game => {
                  const role = () =>
                    game === "genshin" ? genshinRole() : starRailRole();
                  const sign = () =>
                    stateOf(signStates(), roleStateKey(game, role()));
                  return (
                    <article class="ga-sign-card">
                      <div class="ga-sign-card-head">
                        <span class="ga-game-tag">{GAME_LABEL[game]}</span>
                        <Show when={role()}>
                          <span class="ga-muted">{role()?.nickname}</span>
                        </Show>
                      </div>
                      <Show
                        when={role()}
                        fallback={
                          <EmptyBlock
                            title="未绑定角色"
                            detail="在米游社绑定后重新验证 Cookie。"
                          />
                        }
                      >
                        <Show
                          when={sign().status !== "error"}
                          fallback={
                            <ErrorBlock
                              message={sign().error ?? "签到状态读取失败"}
                              onRetry={() =>
                                void loadSignInfo(game, role(), true)
                              }
                            />
                          }
                        >
                          <Show
                            when={sign().status === "ready" && sign().data}
                            fallback={<LoadingBlock label="读取签到状态" />}
                          >
                            {value => (
                              <div class="ga-sign-card-body">
                                <div class="ga-sign-big">
                                  <b>{value().signed ? "已签" : "未签"}</b>
                                  <span>本月累计 {value().totalDays} 天</span>
                                </div>
                                <p>
                                  {value().signed
                                    ? "今天的米游社福利已经领取。"
                                    : "签到可获得游戏内材料、摩拉或星琼等奖励。"}
                                </p>
                                <button
                                  type="button"
                                  class="ga-button ga-button-primary"
                                  disabled={
                                    value().signed ||
                                    claimBusy()[roleStateKey(game, role())]
                                  }
                                  onClick={() => {
                                    const target = role();
                                    if (target) void claimSign(game, target);
                                  }}
                                >
                                  {value().signed
                                    ? "今日已签到"
                                    : claimBusy()[roleStateKey(game, role())]
                                    ? "签到中…"
                                    : "立即签到"}
                                </button>
                              </div>
                            )}
                          </Show>
                        </Show>
                      </Show>
                    </article>
                  );
                }}
              </For>
            </div>
            <p class="ga-footnote">
              签到走米游社官方接口。触发验证码时不会绕过，请到米游社手动完成。
              Cookie 失效后重新验证即可。
            </p>
          </section>
        </Show>

        <Show when={tab() === "news"}>
          <section class="ga-news-page">
            <div class="ga-list-toolbar">
              <div>
                <span class="ga-kicker">OFFICIAL FEED</span>
                <h2>官方资讯</h2>
              </div>
              <span class="ga-list-count">{newsPosts().length} 条</span>
            </div>
            <Show
              when={newsPosts().length > 0}
              fallback={
                <EmptyBlock
                  title="资讯还在加载"
                  detail="启动器会先显示首页，再在后台拉取官方公告。稍后切回本页即可。"
                />
              }
            >
              <div class="ga-news-columns">
                <For each={["genshin", "starrail"] as const}>
                  {game => (
                    <section class="ga-news-column">
                      <h3>{GAME_LABEL[game]}</h3>
                      <For
                        each={newsPosts().filter(post => post.game === game)}
                      >
                        {post => (
                          <button
                            type="button"
                            class="ga-news-card"
                            onClick={() => void open(post.link)}
                          >
                            <span class="ga-news-card-top">
                              <span class="ga-news-game">
                                {GAME_LABEL[post.game]}
                              </span>
                              <time>{post.date}</time>
                            </span>
                            <b>{post.title}</b>
                            <span class="ga-news-open">打开官方页面 ↗</span>
                          </button>
                        )}
                      </For>
                    </section>
                  )}
                </For>
              </div>
            </Show>
          </section>
        </Show>
      </Show>

      <Show when={diagOpen()}>
        <div class="ga-verify-overlay">
          <div class="ga-diag-card">
            <h3>接口诊断（原始 retcode / message）</h3>
            <p>把这些内容发我，就能确定是签名、Cookie 还是风控。</p>
            <pre class="ga-diag-body">{diagText()}</pre>
            <div class="ga-diag-actions">
              <button
                type="button"
                class="ga-button ga-button-primary"
                onClick={() => void copyDiagnostics()}
              >
                复制全部
              </button>
              <button
                type="button"
                class="ga-button ga-button-ghost"
                onClick={() => {
                  refreshDiagnostics();
                }}
              >
                重新读取
              </button>
              <button
                type="button"
                class="ga-text-button"
                onClick={() => setDiagOpen(false)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={verifyOpen()}>
        <div class="ga-verify-overlay">
          <div class="ga-verify-card">
            <h3>米游社安全验证</h3>
            <p>{verifyHint()}</p>
            <div class="ga-verify-box" ref={el => (verifyBox = el)} />
            <Show when={verifyReady()}>
              <button
                type="button"
                class="ga-button ga-button-primary"
                onClick={() => void startVerify()}
              >
                点击开始验证
              </button>
            </Show>
            <Show when={verifyManual() && captchaInstance}>
              <button
                type="button"
                class="ga-text-button"
                onClick={() => {
                  try {
                    captchaInstance?.showCaptcha?.();
                    captchaInstance?.verify?.();
                  } catch {
                    /* ignore */
                  }
                }}
              >
                换一种方式唤起滑块
              </button>
            </Show>
            <button
              type="button"
              class="ga-text-button"
              onClick={() => {
                setVerifyOpen(false);
                setVerifyHint("");
              }}
            >
              关闭
            </button>
          </div>
        </div>
      </Show>
    </section>
  );
}

export default GameAssistantView;
