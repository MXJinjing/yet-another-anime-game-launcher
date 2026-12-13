import { build } from "@platform/shell";
import { createStorage, globalStorage, type Storage } from "@runtime/storage";

const KEYCHAIN_SERVICE = "Yaaglm Game Assistant";
const KEYCHAIN_ACCOUNT = "miyoushe-cookie";
const FALLBACK_COOKIE_KEY = "game_assistant_cookie_fallback_v1";
const SETTINGS_KEY = "game_assistant_settings_v1";

export type AssistantSettings = {
  autoSign: boolean;
  selectedGenshin: string;
  selectedStarrail: string;
  lastAutoSignDate: string;
  cookieSavedAt: number;
  manualGenshinUid: string;
  manualStarrailUid: string;
};

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  autoSign: false,
  selectedGenshin: "",
  selectedStarrail: "",
  lastAutoSignDate: "",
  cookieSavedAt: 0,
  manualGenshinUid: "",
  manualStarrailUid: "",
};

export type StoredCookie = {
  cookie: string;
  secure: boolean;
};

function settingsStorage(storage: Storage) {
  return storage;
}

export function parseAssistantSettings(raw: string): AssistantSettings {
  try {
    const parsed = JSON.parse(raw) as Partial<AssistantSettings>;
    return {
      autoSign: parsed.autoSign === true,
      selectedGenshin:
        typeof parsed.selectedGenshin === "string"
          ? parsed.selectedGenshin
          : "",
      selectedStarrail:
        typeof parsed.selectedStarrail === "string"
          ? parsed.selectedStarrail
          : "",
      lastAutoSignDate:
        typeof parsed.lastAutoSignDate === "string"
          ? parsed.lastAutoSignDate
          : "",
      cookieSavedAt:
        typeof parsed.cookieSavedAt === "number" ? parsed.cookieSavedAt : 0,
      manualGenshinUid:
        typeof parsed.manualGenshinUid === "string"
          ? parsed.manualGenshinUid
          : "",
      manualStarrailUid:
        typeof parsed.manualStarrailUid === "string"
          ? parsed.manualStarrailUid
          : "",
    };
  } catch {
    return { ...DEFAULT_ASSISTANT_SETTINGS };
  }
}

export async function loadAssistantSettings(
  storage: Storage = createStorage()
): Promise<AssistantSettings> {
  const raw = await settingsStorage(storage).getKeyOrDefault(SETTINGS_KEY, "");
  return parseAssistantSettings(raw);
}

export async function saveAssistantSettings(
  settings: AssistantSettings,
  storage: Storage = createStorage()
): Promise<void> {
  await settingsStorage(storage).setKey(SETTINGS_KEY, JSON.stringify(settings));
}

async function runSecurity(
  segments: string[]
): Promise<{ exitCode: number; stdOut: string }> {
  try {
    // Direct exec: `@runtime/command-runner` logs every command. Cookies must
    // never enter yaaglm.log.
    const result = await Neutralino.os.execCommand(build(segments), {});
    return { exitCode: result.exitCode, stdOut: result.stdOut };
  } catch {
    return { exitCode: -1, stdOut: "" };
  }
}

async function readKeychainCookie(): Promise<string> {
  const result = await runSecurity([
    "security",
    "find-generic-password",
    "-s",
    KEYCHAIN_SERVICE,
    "-a",
    KEYCHAIN_ACCOUNT,
    "-w",
  ]);
  return result.exitCode === 0 ? result.stdOut.trim() : "";
}

async function saveKeychainCookie(cookie: string): Promise<boolean> {
  const result = await runSecurity([
    "security",
    "add-generic-password",
    "-U",
    "-s",
    KEYCHAIN_SERVICE,
    "-a",
    KEYCHAIN_ACCOUNT,
    "-T",
    "/usr/bin/security",
    "-w",
    cookie,
  ]);
  return result.exitCode === 0;
}

async function deleteKeychainCookie(): Promise<void> {
  await runSecurity([
    "security",
    "delete-generic-password",
    "-s",
    KEYCHAIN_SERVICE,
    "-a",
    KEYCHAIN_ACCOUNT,
  ]);
}

export async function loadStoredCookie(
  storage: Storage = createStorage()
): Promise<StoredCookie> {
  const keychain = await readKeychainCookie();
  if (keychain) return { cookie: keychain, secure: true };

  const fallback = await storage.getKeyOrDefault(FALLBACK_COOKIE_KEY, "");
  if (fallback) {
    try {
      const parsed = JSON.parse(fallback) as { cookie?: string };
      if (parsed.cookie) return { cookie: parsed.cookie, secure: false };
    } catch {
      // Old or corrupt fallback; treat as empty.
    }
  }

  return { cookie: "", secure: false };
}

export async function saveStoredCookie(
  cookie: string,
  storage: Storage = createStorage()
): Promise<boolean> {
  if (await saveKeychainCookie(cookie)) {
    await storage.setKey(FALLBACK_COOKIE_KEY, null);
    return true;
  }

  await storage.setKey(
    FALLBACK_COOKIE_KEY,
    JSON.stringify({ cookie, savedAt: Date.now() })
  );
  return false;
}

export async function clearStoredCookie(
  storage: Storage = createStorage()
): Promise<void> {
  await deleteKeychainCookie();
  await storage.setKey(FALLBACK_COOKIE_KEY, null);
}

export async function clearStoredCookieForTest(storage: Storage) {
  await storage.setKey(FALLBACK_COOKIE_KEY, null);
}

export { globalStorage, SETTINGS_KEY, FALLBACK_COOKIE_KEY };
