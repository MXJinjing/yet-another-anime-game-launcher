import { bannerCatalog } from "@src/constants/yaaglm-config.secret.json";
import { napAgentIcons } from "@src/roster-analysis/nap-icons";
import { hk4eDirectPortraitUrls } from "./hk4e-portrait-cache";
import type { PullGame } from "./games";

const napPortraitBase = "https://enka.network/ui/zzz/";

export function bannerPortraitUrls(game: PullGame, portrait: string) {
  if (game === "hk4e") return hk4eDirectPortraitUrls(portrait);
  if (game === "hkrpg") {
    const mapped =
      (bannerCatalog.portraits as Record<string, string>)[portrait] ?? portrait;
    try {
      const url = new URL(mapped);
      return url.protocol === "https:" ? [url.href] : [];
    } catch {
      return [];
    }
  }
  const files = napAgentIcons[portrait];
  if (!files) return [];
  return [...new Set([files.circle, files.image].filter(Boolean))].map(
    file => new URL(file, napPortraitBase).href
  );
}
