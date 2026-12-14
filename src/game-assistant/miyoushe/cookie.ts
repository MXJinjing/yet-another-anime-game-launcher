export type CookieMap = Record<string, string>;

/**
 * Normalize a pasted `Cookie` header. Newlines are accepted because people
 * often copy multi-line values from a browser devtools table.
 */
export function normalizeCookie(input: string): string {
  return input
    .replace(/\r?\n/g, "; ")
    .split(";")
    .map(part => part.trim())
    .filter(Boolean)
    .join("; ");
}

export function parseCookie(input: string): CookieMap {
  const map: CookieMap = {};
  for (const part of normalizeCookie(input).split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key && value) map[key] = value;
  }
  return map;
}

export function validateCookie(input: string): string | undefined {
  const cookie = normalizeCookie(input);
  if (!cookie) return "请先粘贴 Cookie";
  if (cookie.length > 12000)
    return "Cookie 内容过长，请确认只粘贴了米游社 Cookie";

  const map = parseCookie(cookie);
  const hasLoginToken = Boolean(
    map["ltoken_v2"] ||
      map["ltoken"] ||
      map["cookie_token_v2"] ||
      map["cookie_token"]
  );
  if (!hasLoginToken) {
    return "Cookie 里没有找到 ltoken 或 cookie_token，请重新复制";
  }
  return undefined;
}

export function accountIdFromCookie(input: string): string | undefined {
  const map = parseCookie(input);
  const candidates = [
    map["stuid"],
    map["login_uid"],
    map["ltuid_v2"],
    map["account_id_v2"],
    map["ltuid"],
    map["account_id"],
  ];
  return candidates.find(value => /^\d+$/.test(value ?? ""));
}

/**
 * The binding endpoint needs an LToken. A Cookie that only has
 * `cookie_token_v2` can look valid to `validateCookie` but still returns an
 * empty role list, so report the missing token explicitly.
 */
export function validateRoleCookie(input: string): string | undefined {
  const invalid = validateCookie(input);
  if (invalid) return invalid;
  const map = parseCookie(input);
  if (!map["ltoken_v2"] && !map["ltoken"]) {
    return "Cookie 里没有 ltoken，无法读取游戏角色。请在米游社登录后复制完整 Cookie，至少包含 ltoken_v2 和 ltmid_v2。";
  }
  return undefined;
}
