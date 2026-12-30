import { basename, extname, join } from "path-browserify";
import { getGameUserDataFolder } from "@src/clients/game-data-paths";
import {
  readDirectory,
  resolve,
  resolveSidecarPath,
} from "@platform/neutralino";
import { exec2 } from "@runtime/command-runner";
import { uidTimezone, type PullGame } from "./games";
import { exportUigf, parseUigf, type GachaArchive, type Pull } from "./uigf";

export type OnlineHistoryStatus =
  | "complete"
  | "no-link"
  | "expired"
  | "rate-limited"
  | "needs-attention"
  | "unavailable"
  | "incomplete";

type HistoryPull = Omit<Pull, "item_id"> & { item_id?: string };

export type HistoryReply = (
  | {
      state: "ok";
      accounts: { uid: string; lang?: string; list: HistoryPull[] }[];
      source?: "online";
    }
  | { state: "no-history" | "invalid" | "unavailable" }
) & { onlineStatus?: OnlineHistoryStatus };

export function historyAccountLanguage(lang?: string) {
  const trimmed = typeof lang === "string" ? lang.trim() : "";
  return trimmed || "zh-cn";
}

/**
 * Explanation for a non-ok online authorization/service status, also used as
 * the warning detail when online sync fell back to local cache.
 */
export function historyOnlineStatusDetail(
  status: OnlineHistoryStatus | undefined,
  chinese: boolean
): string | undefined {
  switch (status) {
    case "no-link":
    case "expired":
      return chinese
        ? "请在游戏内重新打开历史记录以更新临时授权。"
        : "Reopen Wish History in the game to renew access.";
    case "rate-limited":
      return chinese
        ? "历史记录服务限制了请求频率。"
        : "The Wish History service rate-limited the request.";
    case "needs-attention":
      return chinese
        ? "请在游戏内处理历史记录服务的验证提示。"
        : "Complete the verification in the game.";
    case "unavailable":
      return chinese
        ? "暂时无法连接历史记录服务。"
        : "The Wish History service is temporarily unavailable.";
    case "incomplete":
      return chinese
        ? "历史记录的分页读取未完成。"
        : "The Wish History sync did not finish.";
    default:
      return undefined;
  }
}

/**
 * Message for a read that produced no archive: distinguishes an unavailable
 * reader binary from unparseable replies, local cache with no entries, and
 * online service statuses.
 */
export function historyReadFailureMessage(
  reply: {
    state: "no-history" | "invalid" | "unavailable";
    onlineStatus?: OnlineHistoryStatus;
  },
  mode: "online" | "cache",
  chinese: boolean,
  game: PullGame
): string {
  const onlineDetail = historyOnlineStatusDetail(reply.onlineStatus, chinese);
  if (onlineDetail) return onlineDetail;

  if (reply.state === "unavailable") {
    return chinese
      ? "抽卡记录读取组件不可用或运行异常。请重启启动器后重试，若问题仍在请确认安装包完整；也可以导入 UIGF 文件。"
      : "The history reader component is unavailable or failed to run. Restart the launcher and retry, or check your installation and import a UIGF file.";
  }
  if (reply.state === "invalid") {
    return chinese
      ? "读取记录时返回了无法识别的数据，请重试，或在游戏内重新打开历史页面后再试。"
      : "Received unreadable history data. Retry, or reopen the history page in the game and try again.";
  }

  const nounZh = game === "hkrpg" ? "跃迁历史" : "祈愿历史";
  const nounEn = game === "hkrpg" ? "Warp History" : "Wish History";
  if (mode === "cache") {
    return chinese
      ? `本地缓存中还没有读到${nounZh}。请先在游戏内打开${nounZh}后再试，或改为在线读取。`
      : `No ${nounEn} was found in local cache. Open it in the game first, or try an online read.`;
  }
  return chinese
    ? `没有读到${nounZh}。请先在游戏内打开${nounZh}后再试，或改为只读本地缓存。`
    : `No ${nounEn} was found. Open it in the game first, or read the local cache instead.`;
}

export type HistoryProgress =
  | { phase: "online"; pool: string; pages: number; records: number }
  | { phase: "cache" };

function historyProgressReader(
  onProgress: (progress: HistoryProgress) => void
) {
  let pending = "";
  return (chunk: string) => {
    const lines = (pending + chunk).split("\n");
    pending = (lines.pop() ?? "").slice(-1024);
    for (const line of lines) {
      let value: {
        phase?: unknown;
        pool?: unknown;
        pages?: unknown;
        records?: unknown;
      };
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      if (!value) continue;
      if (value.phase === "cache") {
        onProgress({ phase: "cache" });
      } else if (
        value.phase === "online" &&
        typeof value.pool === "string" &&
        /^(100|200|301|302|500|1|2|11|12|21|22)$/.test(value.pool) &&
        typeof value.pages === "number" &&
        Number.isSafeInteger(value.pages) &&
        value.pages >= 0 &&
        typeof value.records === "number" &&
        Number.isSafeInteger(value.records) &&
        value.records >= 0
      ) {
        onProgress({
          phase: "online",
          pool: value.pool,
          pages: value.pages,
          records: value.records,
        });
      }
    }
  };
}

export function archiveFromHistoryReply(
  game: PullGame,
  reply: Extract<HistoryReply, { state: "ok" }>,
  catalogByName?: ReadonlyMap<string, string>
): GachaArchive {
  const accounts = reply.accounts.map(account => ({
    uid: account.uid,
    timezone: uidTimezone(account.uid),
    lang: historyAccountLanguage(account.lang),
    sources: ["game"] as ("file" | "game")[],
    list: account.list.map(pull => ({
      ...pull,
      item_id:
        pull.item_id || catalogByName?.get((pull.name ?? "").trim()) || "",
    })),
  }));
  return parseUigf(
    exportUigf({ [game]: accounts } as GachaArchive, true),
    true
  );
}

export async function readGameHistory(
  installDir: string | undefined,
  executable: string | undefined,
  winePrefix: string | undefined,
  fetchOnline?: boolean,
  onProgress?: (progress: HistoryProgress) => void,
  game: PullGame = "hk4e"
): Promise<HistoryReply> {
  try {
    const users = winePrefix && join(winePrefix, "drive_c/users");
    const servers =
      game === "hk4e"
        ? ["hk4e_cn"]
        : game === "hkrpg"
        ? ["hkrpg_cn", "hkrpg_global"]
        : ["nap_cn", "nap_global"];
    const directories: string[] = [];
    if (users) {
      const entries = await readDirectory(users).catch(() => []);
      for (const { entry, type } of entries) {
        if (type !== "DIRECTORY" || [".", "..", "Public"].includes(entry))
          continue;
        for (const server of servers) {
          const folder = getGameUserDataFolder(server);
          if (folder)
            directories.push(
              resolve(join(users, entry, "AppData/LocalLow", folder))
            );
        }
      }
    }
    const executableName =
      executable && basename(executable, extname(executable));
    const installCache =
      installDir && executableName
        ? resolve(join(installDir, executableName + "_Data", "webCaches"))
        : undefined;
    const result = await exec2(
      [await resolveSidecarPath("wish-history")],
      undefined,
      false,
      undefined,
      {
        stdIn: JSON.stringify({
          installCache,
          directories,
          fetchOnline,
          reportProgress: onProgress ? true : undefined,
          game,
        }),
        onStdErr: onProgress && historyProgressReader(onProgress),
      }
    );
    return JSON.parse(result.stdOut);
  } catch {
    return { state: "unavailable" };
  }
}
