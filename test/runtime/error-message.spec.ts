import { describe, expect, it } from "vitest";
import { errorMessage } from "@runtime/error-message";

describe("errorMessage", () => {
  it("uses the message of Error instances", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
  });

  it("uses a string message property on plain objects", () => {
    expect(errorMessage({ message: "spawn failed", code: 1 })).toBe(
      "spawn failed"
    );
  });

  it("serializes plain objects without a string message instead of [object Object]", () => {
    expect(errorMessage({ code: "E_FAIL", detail: "bad pack" })).toBe(
      '{"code":"E_FAIL","detail":"bad pack"}'
    );
    expect(errorMessage({ message: 500 })).toBe('{"message":500}');
  });

  it("falls back safely for circular objects and undefined JSON", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(errorMessage(circular)).toBe("[object Object]");
  });

  it("converts primitives to strings", () => {
    expect(errorMessage("plain failure")).toBe("plain failure");
    expect(errorMessage(42)).toBe("42");
    expect(errorMessage(null)).toBe("null");
    expect(errorMessage(undefined)).toBe("undefined");
  });
});
