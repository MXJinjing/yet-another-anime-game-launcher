import { describe, expect, it } from "vitest";
import {
  generateDs,
  md5Hex,
  pythonJson,
} from "../../src/game-assistant/miyoushe/primitives";

describe("game assistant primitives", () => {
  it("computes MD5 for empty and ASCII input", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(md5Hex("The quick brown fox jumps over the lazy dog")).toBe(
      "9e107d9d372bb6826bd81d3542a419d6"
    );
  });

  it("matches Python json.dumps spacing", () => {
    expect(pythonJson({ role_id: "1", server: "cn_gf01" })).toBe(
      '{"role_id": "1", "server": "cn_gf01"}'
    );
  });

  it("generates a deterministic CN DS value", () => {
    expect(
      generateDs({
        salt: "xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs",
        body: { role_id: "123456789", server: "cn_gf01" },
        query: { role_id: "123456789", server: "cn_gf01" },
        now: 1700000000000,
        random: 123456,
      })
    ).toBe("1700000000,123456,58cb84b1dbf58a7c302cd26c77240249");
  });
});
