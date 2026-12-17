import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@platform/neutralino", () => ({
  readBinary: vi.fn(),
  writeBinary: vi.fn(),
  stats: vi.fn(),
  removeFileIfExists: vi.fn(async () => undefined),
  resolve: (path: string) => path,
}));
vi.mock("@runtime/command-runner", () => ({ exec2: vi.fn() }));

const png = new Uint8Array([
  137,
  80,
  78,
  71,
  13,
  10,
  26,
  10,
  ...new Uint8Array(32),
  0,
  0,
  0,
  0,
  73,
  69,
  78,
  68,
  174,
  66,
  96,
  130,
]).buffer;
const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0, 0, 0, 0x3b])
  .buffer;
const webp = (() => {
  const bytes = new Uint8Array(20);
  bytes.set([82, 73, 70, 70], 0);
  new DataView(bytes.buffer).setUint32(4, 12, true);
  bytes.set([87, 69, 66, 80], 8);
  bytes.set([86, 80, 56, 76], 12);
  return bytes.buffer;
})();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("icon validation", () => {
  it("accepts PNG, GIF and WebP signatures", async () => {
    const { detectImageMime } = await import(
      "../../src/pull-analysis/icon-cache"
    );
    expect(detectImageMime(png)).toBe("image/png");
    expect(detectImageMime(gif)).toBe("image/gif");
    expect(detectImageMime(webp)).toBe("image/webp");
  });

  it("rejects truncated or corrupt images", async () => {
    const { detectImageMime } = await import(
      "../../src/pull-analysis/icon-cache"
    );
    expect(detectImageMime(new ArrayBuffer(10))).toBeUndefined();
    const brokenPng = new Uint8Array(png.slice(0));
    brokenPng[brokenPng.length - 1] = 0;
    expect(detectImageMime(brokenPng.buffer)).toBeUndefined();
    const brokenGif = new Uint8Array(gif.slice(0));
    brokenGif[brokenGif.length - 1] = 0;
    expect(detectImageMime(brokenGif.buffer)).toBeUndefined();
    const brokenWebp = new Uint8Array(webp.slice(0));
    new DataView(brokenWebp.buffer).setUint32(4, 999, true);
    expect(detectImageMime(brokenWebp.buffer)).toBeUndefined();
  });

  it("creates blob urls with the detected image type", async () => {
    const { iconObjectUrl } = await import(
      "../../src/pull-analysis/icon-cache"
    );
    let captured: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation(blob => {
      captured = blob instanceof Blob ? blob : undefined;
      return "blob:image";
    });
    expect(iconObjectUrl(gif)).toBe("blob:image");
    expect(captured?.type).toBe("image/gif");
    expect(iconObjectUrl(new ArrayBuffer(4))).toBeUndefined();
  });
});
