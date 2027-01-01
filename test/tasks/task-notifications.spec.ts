import { beforeEach, describe, expect, it, vi } from "vitest";
import { notificationService } from "@hope-ui/solid";
import type { Locale, LocaleTextKey } from "@locale";
import { createTaskNotifier } from "@src/tasks/task-notifications";

vi.mock("@hope-ui/solid", () => ({
  notificationService: {
    show: vi.fn(),
  },
}));

const messages: Partial<Record<LocaleTextKey, string>> = {
  PAUSE_DOWNLOAD: "Pause download",
  NOTIFICATION_TASK_COMPLETED: "Task completed",
  NOTIFICATION_TASK_FAILED_TITLE: "Task failed",
  NOTIFICATION_TASK_FAILED: "Task failed with an error",
};

const fakeLocale = {
  get(key: LocaleTextKey) {
    return messages[key] ?? String(key);
  },
  format(key: LocaleTextKey, args: string[]) {
    return (messages[key] ?? String(key)) + ":" + args.join(",");
  },
} as unknown as Locale;

describe("task notifier native notifications", () => {
  beforeEach(() => {
    vi.mocked(notificationService.show).mockReset();
  });

  it("sends native completion notification when window is unfocused", () => {
    const showSystemNotification = vi.fn().mockResolvedValue(undefined);
    const notifier = createTaskNotifier({
      showSystemNotification,
      isWindowFocused: () => false,
    });

    notifier.taskCompleted(fakeLocale, "PAUSE_DOWNLOAD", ["SampleGame"]);

    expect(notificationService.show).toHaveBeenCalledTimes(1);
    expect(showSystemNotification).toHaveBeenCalledWith(
      "Pause download:SampleGame",
      "Task completed",
      "INFO"
    );
  });

  it("skips native notification when window is focused", () => {
    const showSystemNotification = vi.fn().mockResolvedValue(undefined);
    const notifier = createTaskNotifier({
      showSystemNotification,
      isWindowFocused: () => true,
    });

    notifier.taskCompleted(fakeLocale, "PAUSE_DOWNLOAD");
    notifier.taskFailed(fakeLocale, "PAUSE_DOWNLOAD", new Error("HTTP 404"));

    expect(notificationService.show).toHaveBeenCalledTimes(2);
    expect(showSystemNotification).not.toHaveBeenCalled();
  });

  it("sends native error notification with error message when unfocused", () => {
    const showSystemNotification = vi.fn().mockResolvedValue(undefined);
    const notifier = createTaskNotifier({
      showSystemNotification,
      isWindowFocused: () => false,
    });

    notifier.taskFailed(
      fakeLocale,
      undefined,
      new Error("Download failed: status=404")
    );

    expect(showSystemNotification).toHaveBeenCalledWith(
      "Task failed",
      "Download failed: status=404",
      "ERROR"
    );
  });

  it("falls back to generic failure text and does not notify on cancel", () => {
    const showSystemNotification = vi.fn().mockResolvedValue(undefined);
    const notifier = createTaskNotifier({
      showSystemNotification,
      isWindowFocused: () => false,
    });

    notifier.taskFailed(fakeLocale, undefined, undefined);
    notifier.taskCancelled(fakeLocale, "PAUSE_DOWNLOAD");

    expect(showSystemNotification).toHaveBeenCalledTimes(1);
    expect(showSystemNotification).toHaveBeenCalledWith(
      "Task failed",
      "Task failed with an error",
      "ERROR"
    );
  });

  it("swallows native notification errors so task flow never breaks", async () => {
    const showSystemNotification = vi
      .fn()
      .mockRejectedValue(new Error("permission denied"));
    const notifier = createTaskNotifier({
      showSystemNotification,
      isWindowFocused: () => false,
    });

    expect(() =>
      notifier.taskCompleted(fakeLocale, "PAUSE_DOWNLOAD")
    ).not.toThrow();
    expect(notificationService.show).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});
