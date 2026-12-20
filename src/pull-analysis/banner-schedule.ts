import { pullGames, type PullGame } from "./games";
import scheduleData from "./banner-schedule.tsv?raw";

export type BannerScheduleEntry = {
  game: PullGame;
  start: number;
  end: number;
  banner: string;
  character: string;
  portrait: string;
};

const chinaTimePattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

function parseChinaTime(value: string) {
  if (!chinaTimePattern.test(value)) return;
  const parsed = Date.parse(value.replace(" ", "T") + "+08:00");
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseBannerSchedule(raw: string) {
  const entries: BannerScheduleEntry[] = [];
  for (const line of raw.trim().split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const fields = trimmed.split("\t");
    if (fields.length !== 6) continue;
    const [gameText, startText, endText, banner, character, portrait] = fields;
    if (!pullGames.includes(gameText as PullGame)) continue;
    const start = parseChinaTime(startText);
    const end = parseChinaTime(endText);
    if (
      start === undefined ||
      end === undefined ||
      end <= start ||
      !banner.trim() ||
      banner.length > 60 ||
      !character.trim() ||
      character.length > 40 ||
      !portrait.trim() ||
      portrait.length > 500
    )
      continue;
    entries.push({
      game: gameText as PullGame,
      start,
      end,
      banner: banner.trim(),
      character: character.trim(),
      portrait: portrait.trim(),
    });
  }
  return entries;
}

export const bannerSchedule = parseBannerSchedule(scheduleData);

export function activeBanners(
  game: PullGame,
  now = Date.now(),
  schedule: readonly BannerScheduleEntry[] = bannerSchedule
) {
  return schedule.filter(
    entry => entry.game === game && entry.start <= now && now < entry.end
  );
}

export function bannerProgress(start: number, end: number, now: number) {
  const total = end - start;
  if (total <= 0) return 0;
  const elapsed = Math.min(Math.max(now - start, 0), total);
  return Math.round((elapsed / total) * 100);
}

function durationParts(ms: number) {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60000);
  return {
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60,
  };
}

export function formatBannerDuration(ms: number, chinese: boolean) {
  if (ms <= 0) return chinese ? "即将结束" : "Ending soon";
  const { days, hours, minutes } = durationParts(ms);
  if (days > 0) {
    return chinese
      ? hours > 0
        ? `${days}天${hours}小时`
        : `${days}天`
      : hours > 0
      ? `${days}d ${hours}h`
      : `${days}d`;
  }
  if (hours > 0) {
    return chinese
      ? minutes > 0
        ? `${hours}小时${minutes}分`
        : `${hours}小时`
      : minutes > 0
      ? `${hours}h ${minutes}m`
      : `${hours}h`;
  }
  if (minutes > 0) return chinese ? `${minutes}分钟` : `${minutes}m`;
  return chinese ? "不足1分钟" : "<1m";
}
