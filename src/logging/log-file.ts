import {
  appendFile,
  moveFile,
  removeFileIfExists,
  stats,
} from "@platform/neutralino/filesystem";
import { resolve } from "../platform/neutralino/path";

const LOG_FILE_NAME = "yaaglm.log";
export const LAUNCHER_LOG_MAX_BYTES = 1024 * 1024;
export const LAUNCHER_LOG_MAX_BACKUPS = 3;

let writeQueue: Promise<void> = Promise.resolve();

export function getRuntimeLogFilePath() {
  return resolve(LOG_FILE_NAME);
}

async function getFileSize(path: string) {
  try {
    const info = await stats(path);
    return info.isFile ? info.size : 0;
  } catch {
    return 0;
  }
}

async function rotateRuntimeLogFile(path: string, currentSize: number) {
  // A legacy log can be far larger than the new cap. Drop it instead of
  // preserving an oversized file as the first backup.
  if (currentSize > LAUNCHER_LOG_MAX_BYTES) {
    await removeFileIfExists(path).catch(() => undefined);
    return;
  }
  for (let index = LAUNCHER_LOG_MAX_BACKUPS; index >= 1; index--) {
    const source = index === 1 ? path : `${path}.${index - 1}`;
    const target = `${path}.${index}`;
    await removeFileIfExists(target).catch(() => undefined);
    if ((await getFileSize(source)) === 0) continue;
    await moveFile(source, target).catch(() => undefined);
  }
}

async function appendLine(level: string, line: string) {
  const path = getRuntimeLogFilePath();
  const lineBytes = new TextEncoder().encode(line).byteLength;
  const currentSize = await getFileSize(path);
  if (
    currentSize > LAUNCHER_LOG_MAX_BYTES ||
    (currentSize > 0 && currentSize + lineBytes > LAUNCHER_LOG_MAX_BYTES)
  ) {
    await rotateRuntimeLogFile(path, currentSize);
  }
  await appendFile(path, line);
}

export function appendRuntimeLogFile(level: string, message: string) {
  const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
  const pending = writeQueue.then(() => appendLine(level, line));
  writeQueue = pending.catch(() => undefined);
  return pending;
}
