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
