import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GLOBAL_onClose,
  addTerminationHook,
  shutdown,
} from "../../src/runtime/lifecycle";

const cleanups: Array<() => void> = [];

function registerHook(fn: (forced: boolean) => Promise<boolean>) {
  const unsubscribe = addTerminationHook(fn);
  cleanups.push(unsubscribe);
  return unsubscribe;
}

afterEach(() => {
  for (const unsubscribe of cleanups.splice(0)) {
    unsubscribe();
  }
});

describe("termination hooks", () => {
  it("runs remaining hooks in reverse registration order after unsubscribing", async () => {
    const calls: string[] = [];
    registerHook(async () => {
      calls.push("first");
      return true;
    });
    const unsubscribeSecond = registerHook(async () => {
      calls.push("second");
      return true;
    });
    registerHook(async () => {
      calls.push("third");
      return true;
    });

    unsubscribeSecond();
    cleanups.splice(cleanups.indexOf(unsubscribeSecond), 1);

    await expect(GLOBAL_onClose(false)).resolves.toBe(true);
    expect(calls).toEqual(["third", "first"]);
  });

  it("unsubscribes non-LIFO hooks without throwing or removing others", async () => {
    const calls: string[] = [];
    const unsubscribeFirst = registerHook(async () => {
      calls.push("first");
      return true;
    });
    registerHook(async () => {
      calls.push("second");
      return true;
    });
    registerHook(async () => {
      calls.push("third");
      return true;
    });

    expect(() => {
      unsubscribeFirst();
      unsubscribeFirst();
    }).not.toThrow();
    cleanups.splice(cleanups.indexOf(unsubscribeFirst), 1);

    await expect(GLOBAL_onClose(false)).resolves.toBe(true);
    expect(calls).toEqual(["third", "second"]);
  });

  it("ignores stale unsubscribe callbacks so a later hook is not popped", async () => {
    const calls: string[] = [];
    registerHook(async () => {
      calls.push("first");
      return true;
    });
    const unsubscribeSecond = registerHook(async () => {
      calls.push("second");
      return true;
    });

    unsubscribeSecond();
    registerHook(async () => {
      calls.push("late");
      return true;
    });

    expect(() => unsubscribeSecond()).not.toThrow();
    cleanups.splice(cleanups.indexOf(unsubscribeSecond), 1);

    await shutdown();
    expect(calls).toEqual(["late", "first"]);
  });

  it("stops a non-forced close when a hook vetoes and allows forced shutdown", async () => {
    const calls: boolean[] = [];
    registerHook(async forced => {
      calls.push(forced);
      return true;
    });
    registerHook(async forced => {
      calls.push(forced);
      return false;
    });
    registerHook(async forced => {
      calls.push(forced);
      return true;
    });

    await expect(GLOBAL_onClose(false)).resolves.toBe(false);
    expect(calls).toEqual([false, false]);

    calls.length = 0;
    await expect(GLOBAL_onClose(true)).resolves.toBe(true);
    expect(calls).toEqual([true, true, true]);

    const shutdownSpy = vi.fn(async () => true);
    registerHook(shutdownSpy);
    await shutdown();
    expect(shutdownSpy).toHaveBeenCalledWith(true);
  });
});
