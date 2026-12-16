import { createStorage, globalStorage, type Storage } from "@runtime/storage";
import { runRecordHelper } from "./native-helper";

const KEYCHAIN_SERVICE = "Yaaglm Game Assistant v2";
const KEYCHAIN_ACCOUNT = "miyoushe-cookie";
// Written by builds before v40; purged on load and never read again.
const LEGACY_KEYCHAIN_SERVICE = "Yaaglm Game Assistant";
const FALLBACK_COOKIE_KEY = "game_assistant_cookie_fallback_v1";
const SETTINGS_KEY = "game_assistant_settings_v1";

export type AssistantSettings = {
  autoSign: boolean;
  selectedGenshin: string;
  selectedStarrail: string;
  lastAutoSignDate: string;
  cookieSavedAt: number;
  deviceId: string;
};

export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = {
  autoSign: false,
  selectedGenshin: "",
  selectedStarrail: "",
  lastAutoSignDate: "",
  cookieSavedAt: 0,
  deviceId: "",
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
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "",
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

/**
 * Credentials live in the system keychain only. The helper talks to the
 * Security framework itself and receives the secret on stdin, so the cookie
 * never shows up in argv (`ps`) or in a plaintext fallback file.
 */
async function readKeychainCookie(): Promise<string> {
  try {
    const result = await runRecordHelper(
      ["--keychain-get", KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT],
      undefined,
      15_000
    );
    return result.exitCode === 0 ? result.stdOut : "";
  } catch {
    return "";
  }
}

async function saveKeychainCookie(cookie: string): Promise<boolean> {
  try {
    const result = await runRecordHelper(
      ["--keychain-set", KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT],
      cookie,
      15_000
    );
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

async function deleteKeychainCookie(service = KEYCHAIN_SERVICE): Promise<void> {
  try {
    await runRecordHelper(
      ["--keychain-delete", service, KEYCHAIN_ACCOUNT],
      undefined,
      15_000
    );
  } catch {
    /* keychain unavailable */
  }
}

let legacyPurged = false;

async function purgeLegacySecrets(storage: Storage): Promise<void> {
  try {
    await storage.setKey(FALLBACK_COOKIE_KEY, null);
  } catch {
    /* nothing stored */
  }
  if (legacyPurged) return;
  legacyPurged = true;
  await deleteKeychainCookie(LEGACY_KEYCHAIN_SERVICE);
}

export async function loadStoredCookie(
  storage: Storage = createStorage()
): Promise<StoredCookie> {
  await purgeLegacySecrets(storage);
  const keychain = await readKeychainCookie();
  if (keychain) return { cookie: keychain, secure: true };
  return { cookie: "", secure: false };
}

export async function saveStoredCookie(
  cookie: string,
  storage: Storage = createStorage()
): Promise<boolean> {
  await purgeLegacySecrets(storage);
  const saved = await saveKeychainCookie(cookie);
  await storage.setKey(FALLBACK_COOKIE_KEY, null).catch(() => undefined);
  return saved;
}

export async function clearStoredCookie(
  storage: Storage = createStorage()
): Promise<void> {
  await deleteKeychainCookie();
  await deleteKeychainCookie(LEGACY_KEYCHAIN_SERVICE);
  await storage.setKey(FALLBACK_COOKIE_KEY, null).catch(() => undefined);
}

export async function clearStoredCookieForTest(storage: Storage) {
  await storage.setKey(FALLBACK_COOKIE_KEY, null);
}

export { globalStorage, SETTINGS_KEY, FALLBACK_COOKIE_KEY };
