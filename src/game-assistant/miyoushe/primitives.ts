/**
 * Small, dependency-free primitives for the CN Miyoushe APIs.
 *
 * The launcher runs inside a WebView whose Web Crypto implementation does not
 * expose MD5, and the MiHoYo APIs still require the legacy `DS` signature.
 * Keeping the implementation here makes it deterministic and testable.
 */

const MD5_SHIFT = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
  9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15,
  21,
];

const MD5_TABLE = new Uint32Array(64);
for (let index = 0; index < 64; index += 1) {
  MD5_TABLE[index] =
    Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0;
}

function rotateLeft(value: number, shift: number) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

/** MD5 of a UTF-8 string, returned as lowercase hex. */
export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const paddedLength = (((bytes.length + 8) >>> 6) + 1) * 64;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;

  const view = new DataView(buffer.buffer);
  const bitLength = bytes.length * 8;
  view.setUint32(paddedLength - 8, bitLength >>> 0, true);
  view.setUint32(
    paddedLength - 4,
    Math.floor(bitLength / 0x100000000) >>> 0,
    true
  );

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const words = new Uint32Array(16);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, true);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let index = 0; index < 64; index += 1) {
      let f: number;
      let wordIndex: number;

      if (index < 16) {
        f = (b & c) | (~b & d);
        wordIndex = index;
      } else if (index < 32) {
        f = (d & b) | (~d & c);
        wordIndex = (5 * index + 1) % 16;
      } else if (index < 48) {
        f = b ^ c ^ d;
        wordIndex = (3 * index + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        wordIndex = (7 * index) % 16;
      }

      f = (f + a + MD5_TABLE[index] + words[wordIndex]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotateLeft(f, MD5_SHIFT[index])) >>> 0;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return [a0, b0, c0, d0]
    .flatMap(value => {
      const bytes = [
        value & 0xff,
        (value >>> 8) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 24) & 0xff,
      ];
      return bytes.map(byte => byte.toString(16).padStart(2, "0"));
    })
    .join("");
}

/**
 * JSON.stringify equivalent that matches Python's `json.dumps` spacing.
 *
 * `genshin.py`-style clients sign the body with `json.dumps(body)`, whose
 * default separators are `", "` and `": "`. The API accepts the same textual
 * body, so we send exactly what we signed.
 */
export function pythonJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    return `[${value.map(item => pythonJson(item)).join(", ")}]`;
  }
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => `${JSON.stringify(key)}: ${pythonJson(item)}`)
      .join(", ")}}`;
  }
  return "null";
}

export type DsParams = {
  body?: unknown;
  /** Exact request body, when it must be signed byte for byte. */
  bodyText?: string;
  query?: Record<string, string | number | undefined>;
  salt: string;
  now?: number;
  random?: number;
  /** Alphanumeric nonce, for the passport salt that signs with letters. */
  randomText?: string;
};

/** Generate the CN `DS` header value. */
/** Lowercase alphanumeric nonce, the alphabet the BBS client signs with. */
export function randomAlnum(length: number): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

export function generateDs({
  body,
  bodyText: exactBody,
  query,
  salt,
  now = Date.now(),
  random,
  randomText,
}: DsParams): string {
  const timestamp = Math.floor(now / 1000);
  const nonce =
    randomText ?? random ?? Math.floor(Math.random() * 100000) + 100001;
  const bodyText = exactBody ?? (body ? pythonJson(body) : "");
  const queryText = query
    ? Object.entries(query)
        .filter((entry): entry is [string, string | number] => {
          return entry[1] !== undefined;
        })
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => `${key}=${value}`)
        .join("&")
    : "";
  const digest = md5Hex(
    `salt=${salt}&t=${timestamp}&r=${nonce}&b=${bodyText}&q=${queryText}`
  );
  return `${timestamp},${nonce},${digest}`;
}

export function randomHex(length: number): string {
  const alphabet = "0123456789abcdef";
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

/** UUID-like device id understood by the check-in endpoint. */
export function randomDeviceId(): string {
  const raw = randomHex(32);
  return [
    raw.slice(0, 8),
    raw.slice(8, 12),
    raw.slice(12, 16),
    raw.slice(16, 20),
    raw.slice(20),
  ].join("-");
}

export function randomUuid(): string {
  const hex = (length: number) =>
    Array.from({ length }, () =>
      Math.floor(Math.random() * 16).toString(16)
    ).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/** DS1: the CN daily-reward (`act`) endpoints sign without body/query. */
export function generateDs1(salt: string, now = Date.now()): string {
  const timestamp = Math.floor(now / 1000);
  let nonce = "";
  for (let index = 0; index < 6; index += 1) {
    nonce += String.fromCharCode(
      65 +
        Math.floor(
          Math.random() * 52 > 25 ? Math.random() * 26 : Math.random() * 26
        )
    );
  }
  const digest = md5Hex(`salt=${salt}&t=${timestamp}&r=${nonce}`);
  return `${timestamp},${nonce},${digest}`;
}
