import { notificationService } from "@hope-ui/solid";
import type { Locale, LocaleTextKey } from "@locale";
import { showSystemNotification } from "@platform/neutralino";

/**
 * Notification boundary for task execution. Consumers can provide a notifier
 * backed by another UI without coupling the runner to Hope UI.
 */
export interface TaskNotifier {
  taskCompleted(
    locale: Locale,
    taskName: LocaleTextKey,
    taskNameArgs?: string[]
  ): void;
  taskCancelled(locale: Locale, taskName: LocaleTextKey): void;
  taskFailed(
    locale: Locale,
    taskName?: LocaleTextKey,
    error?: unknown,
    taskKey?: string
  ): void;
  connectionError(locale: Locale, taskName?: LocaleTextKey): void;
}

export interface TaskNotifierDependencies {
  showSystemNotification: (
    title: string,
    content: string,
    icon: "INFO" | "WARNING" | "ERROR"
  ) => Promise<void>;
  isWindowFocused: () => boolean;
}

let trackedWindowFocused: boolean | undefined;

function defaultIsWindowFocused(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return true;
  }
  if (trackedWindowFocused === undefined) {
    trackedWindowFocused = document.hasFocus();
    window.addEventListener("focus", () => {
      trackedWindowFocused = true;
    });
    window.addEventListener("blur", () => {
      trackedWindowFocused = false;
    });
  }
  return trackedWindowFocused;
}

function fireNativeNotification(
  deps: TaskNotifierDependencies,
  title: string,
  content: string,
  icon: "INFO" | "WARNING" | "ERROR"
) {
  if (deps.isWindowFocused()) return;
  try {
    void deps.showSystemNotification(title, content, icon).catch(() => {
      // Native notification failures (e.g. permission denied) must never break tasks.
    });
  } catch {
    // Ignore synchronous platform bridge errors as well.
  }
}

export function createTaskNotifier(
  deps: TaskNotifierDependencies = {
    showSystemNotification,
    isWindowFocused: defaultIsWindowFocused,
  }
): TaskNotifier {
  return {
    taskCompleted(locale, taskName, taskNameArgs) {
      const title = taskNameArgs
        ? locale.format(taskName, taskNameArgs)
        : locale.get(taskName);
      const description = locale.get("NOTIFICATION_TASK_COMPLETED");
      notificationService.show({
        status: "success",
        title,
        description,
      });
      fireNativeNotification(deps, title, description, "INFO");
    },
    taskCancelled(locale, taskName) {
      notificationService.show({
        status: "warning",
        title: locale.get(taskName),
        description: locale.get("NOTIFICATION_TASK_CANCELLED"),
      });
    },
    taskFailed(locale, taskName, error) {
      const title = taskName
        ? locale.get(taskName)
        : locale.get("NOTIFICATION_TASK_FAILED_TITLE");
      const description =
        error instanceof Error && error.message
          ? error.message
          : locale.get("NOTIFICATION_TASK_FAILED");
      notificationService.show({
        status: "danger",
        title,
        description,
      });
      fireNativeNotification(deps, title, description, "ERROR");
    },
    connectionError(locale, taskName) {
      notificationService.show({
        status: "danger",
        title: taskName
          ? locale.get(taskName)
          : locale.get("CHECK_GAME_UPDATE_FAILED"),
        description: locale.get("CHECK_GAME_UPDATE_FAILED_DESC"),
      });
    },
  };
}

export const hopeTaskNotifier: TaskNotifier = createTaskNotifier();

export function notifyTaskCompleted(
  locale: Locale,
  taskName: LocaleTextKey,
  taskNameArgs?: string[]
) {
  hopeTaskNotifier.taskCompleted(locale, taskName, taskNameArgs);
}

export function notifyTaskCancelled(locale: Locale, taskName: LocaleTextKey) {
  hopeTaskNotifier.taskCancelled(locale, taskName);
}

export function notifyTaskFailed(
  locale: Locale,
  taskName?: LocaleTextKey,
  error?: unknown
) {
  hopeTaskNotifier.taskFailed(locale, taskName, error);
}

export function notifyConnectionError(
  locale: Locale,
  taskName?: LocaleTextKey
) {
  hopeTaskNotifier.connectionError(locale, taskName);
}
