import { describe, expect, it } from "vitest";
import { hkrpgIconPath } from "@src/pull-analysis/hkrpg-icons";

describe("hkrpg icons", () => {
  it("maps character and light-cone IDs to their icon paths", () => {
    expect(hkrpgIconPath("1003")).toBe("icon/character/1003.png");
    expect(hkrpgIconPath("8001")).toBe("icon/character/8001.png");
    expect(hkrpgIconPath("23000")).toBe("icon/light_cone/23000.png");
  });

  it("rejects IDs that cannot be an in-game item", () => {
    expect(hkrpgIconPath("")).toBeUndefined();
    expect(hkrpgIconPath("1003/../x")).toBeUndefined();
    expect(hkrpgIconPath("100")).toBeUndefined();
    expect(hkrpgIconPath("2000")).toBe("icon/character/2000.png");
    expect(hkrpgIconPath("2300")).toBe("icon/character/2300.png");
  });
});
