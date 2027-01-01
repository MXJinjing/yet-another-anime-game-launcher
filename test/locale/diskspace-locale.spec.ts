import { describe, expect, it } from "vitest";
import { en } from "@src/locale/en";
import { zh_CN } from "@src/locale/zh_CN";
import { de_DE } from "@src/locale/de_DE";
import { es_ES } from "@src/locale/es_ES";
import { fr_FR } from "@src/locale/fr_FR";
import { ja_JP } from "@src/locale/ja_JP";
import { ko_KR } from "@src/locale/ko_KR";
import { ru_RU } from "@src/locale/ru_RU";
import { th_TH } from "@src/locale/th_TH";
import { vi_VN } from "@src/locale/vi_VN";

const locales: Record<string, typeof zh_CN> = {
  en,
  zh_CN,
  de_DE,
  es_ES,
  fr_FR,
  ja_JP,
  ko_KR,
  ru_RU,
  th_TH,
  vi_VN,
};

describe("NO_ENOUGH_DISKSPACE locale strings", () => {
  for (const [name, locale] of Object.entries(locales)) {
    it(`${name} formats capacity numbers and is not the update prompt`, () => {
      const formatted = locale.NO_ENOUGH_DISKSPACE_DESC.replace(
        "{0}",
        "123"
      ).replace("{1}", "456");
      const updatePrompt = locale.NEW_VERSION_AVAILABLE_DESC.replace(
        "{0}",
        "123"
      ).replace("{1}", "456");

      expect(formatted).toContain("123");
      expect(formatted).toContain("456");
      expect(formatted).not.toBe(updatePrompt);
      expect(formatted).toMatch(/GiB|GB|ГиБ|Гб/i);
    });
  }
});
