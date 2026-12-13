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
    map["ltuid_v2"],
    map["account_id_v2"],
    map["ltuid"],
    map["account_id"],
  ];
  return candidates.find(value => /^\d+$/.test(value ?? ""));
}
