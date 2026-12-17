export const ROSTER_PRIVACY_STORAGE_KEY = "roster_privacy_consent_v1";

export const rosterDataSources = [
  { domain: "enka.network", scope: "hk4e / nap" },
  { domain: "profile.microgg.cn", scope: "hk4e / nap" },
  { domain: "api.mihomo.me", scope: "hkrpg" },
] as const;

export async function readRosterConsent(): Promise<boolean> {
  try {
    const value = await Neutralino.storage.getData(ROSTER_PRIVACY_STORAGE_KEY);
    if (value === "accepted") return true;
    if (value.length > 0) return false;
  } catch {
    // Fall back to local storage when the native storage is unavailable.
  }
  try {
    return localStorage.getItem(ROSTER_PRIVACY_STORAGE_KEY) === "accepted";
  } catch {
    return false;
  }
}

export async function writeRosterConsent(): Promise<void> {
  try {
    await Neutralino.storage.setData(ROSTER_PRIVACY_STORAGE_KEY, "accepted");
  } catch {
    // Ignore native storage errors and still try the local fallback.
  }
  try {
    localStorage.setItem(ROSTER_PRIVACY_STORAGE_KEY, "accepted");
  } catch {
    // Consent still applies to the current session.
  }
}
