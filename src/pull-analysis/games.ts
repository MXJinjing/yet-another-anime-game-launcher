export const pullGames = ["hk4e", "hkrpg", "nap"] as const;
export type PullGame = (typeof pullGames)[number];

const gameByClient: Partial<Record<string, PullGame>> = {
  hk4ecn: "hk4e",
  hkrpgcn: "hkrpg",
  napcn: "nap",
};

// The first UID digit identifies the game server region. America is UTC-5,
// Europe UTC+1, and the remaining regions use UTC+8.
export function uidTimezone(uid: string) {
  const serverTimezones: Record<string, number> = { "6": -5, "7": 1 };
  return serverTimezones[uid[0]] ?? 8;
}

export function pullAnalysisGameForChannel(channel: string, clientId: string) {
  return channel === "mhycn" || channel === clientId
    ? gameByClient[clientId]
    : undefined;
}

const hkrpgPoolOrder = ["11", "12", "21", "22", "1", "2"];

export function pullPoolTabs(game: PullGame, observed: readonly string[]) {
  if (game === "hk4e")
    return [...new Set(["301", "302", "200", "100", "500", ...observed])];
  if (game === "hkrpg") {
    const visible = new Set([...observed, "21", "22"]);
    return [
      ...hkrpgPoolOrder.filter(type => visible.has(type)),
      ...[...new Set(observed)].filter(type => !hkrpgPoolOrder.includes(type)),
    ];
  }
  return observed;
}
