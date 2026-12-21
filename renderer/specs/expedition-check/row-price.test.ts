import { describe, it, expect } from "vitest";
import type { FlatPriceEntry } from "@/web/background/Prices";
import { parseLine, parseNamedGem } from "@/web/expedition-check/parsing";
import {
  buildRewardIndexes,
  classifyRow,
  isRewardCategory,
} from "@/web/expedition-check/row-price";
import { parseCatalogue } from "@/web/expedition-check/trade-catalogue";

// The shape and the names are the live feed's and trade site's of 2026-12-21.
const FEED: Record<string, Array<[string, number]>> = {
  Currency: [["Exalted Orb", 0.003275], ["Orb of Alchemy", 0.003357]],
  Runes: [["Greater Iron Rune", 0.009309]],
  Expedition: [
    ["Thaumaturgic Flux (Level 16)", 0.003275],
    ["Thaumaturgic Flux (Level 20)", 0.01],
  ],
  Ritual: [["Uhtred's Saga", 0.4321]],
  LineageSupportGems: [["Ahn's Citadel", 2]],
  UncutGems: [["Uncut Skill Gem (Level 19)", 0.1]],
  UniqueAccessories: [["Mageblood", 200]],
};

const catalogue = parseCatalogue({
  result: [
    { id: "accessory", entries: [{ type: "Utility Belt" }, { type: "Utility Belt", name: "Mageblood" }] },
    {
      id: "currency",
      entries: [
        { type: "Exalted Orb" },
        { type: "Greater Vision Rune" },
        { type: "Greater Iron Rune" },
        { type: "Thaumaturgic Flux (Level 9)" },
        { type: "Uhtred's Saga" },
      ],
    },
    {
      id: "gem",
      entries: [
        { type: "Rain of Blades" },
        { type: "Leylines" },
        { type: "Healing Runes" },
        { type: "Chain II" },
        { type: "Uncut Skill Gem (Level 19)" },
        { type: "Uncut Skill Gem (Level 5)" },
      ],
    },
  ],
});

function getEntries(include: (type: string) => boolean): FlatPriceEntry[] {
  return Object.entries(FEED)
    .filter(([type]) => include(type))
    .flatMap(([, lines]) =>
      lines.map(([name, primaryValue]) => ({ name, primaryValue, detailsId: name })),
    );
}

function classify(raw: string, known: typeof catalogue | null = catalogue) {
  return classifyRow(
    parseLine(raw)!.name,
    buildRewardIndexes(getEntries, known),
    new Set(known?.gems),
  );
}

describe("parseCatalogue", () => {
  it("splits named gems from items, and leaves out uniques and equipment", () => {
    expect(catalogue.gems).toEqual(["Rain of Blades", "Leylines", "Healing Runes", "Chain II"]);
    expect(catalogue.items).toContain("Uncut Skill Gem (Level 5)");
    expect(catalogue.items).not.toContain("Utility Belt");
  });
});

describe("isRewardCategory", () => {
  it("takes any category, including ones that don't exist yet, except variant-priced ones", () => {
    expect(isRewardCategory("Ritual")).toBe(true);
    expect(isRewardCategory("SomeFutureLeague")).toBe(true);
    expect(isRewardCategory("UniqueAccessories")).toBe(false);
    expect(isRewardCategory("PrecursorTablets")).toBe(false);
  });
});

describe("classifyRow", () => {
  it("prices a reward the feed files under an unexpected category", () => {
    expect(classify("1x Uhtred's Saga")).toMatchObject({ kind: "priced", primaryValue: 0.4321 });
  });

  it.each([
    ["Skill Level 20: Rain of Blades", "Rain of Blades", 20],
    ["Skill: Rain of Blades", "Rain of Blades", null],
    ["Support: Healing Runes", "Healing Runes", null],
    ["Support Healing Runes", "Healing Runes", null], // OCR dropped the colon
    ["Skill: Levlines", "Leylines", null], // real misread
    ["Rain of Blades", "Rain of Blades", null], // OCR dropped the prefix
  ])("sends the named gem %j to the trade lookup", (raw, name, level) => {
    expect(classify(raw)).toEqual({ kind: "gem", query: { name, level } });
  });

  it("prices a lineage gem from the feed instead", () => {
    expect(classify("Support: Ahn's Citadel")).toMatchObject({ kind: "priced", primaryValue: 2 });
  });

  it("never guesses a gem level it could not read", () => {
    expect(parseNamedGem("skill level z0 rain of blades")?.level).toBe("unreadable");
    expect(classify("Skill Level Z0: Rain of Blades")).toEqual({ kind: "unknown" });
  });

  it.each(["Unique Belt", "Rare Unique Item", "Very Rare Unique item", "5x Random Currency"])(
    "calls %j random",
    (raw) => {
      expect(classify(raw)).toEqual({ kind: "random" });
    },
  );

  // Both were shown with a confident, wrong price.
  it("does not price a real but unpriced item as its nearest neighbour", () => {
    expect(classify("1x Greater Vision Rune")).toEqual({ kind: "unknown" });
    expect(classify("1x Thaumaturgic Flux (Level 9)")).toEqual({ kind: "unknown" });
  });

  it("does not swap levels even when the catalogue could not be loaded", () => {
    expect(classify("1x Thaumaturgic Flux (Level 6)", null)).toEqual({ kind: "unknown" });
    expect(classify("1x Thaumaturgic Flux (Level 2)", null)).toEqual({ kind: "unknown" });
    expect(classify("1x Uncut Skill Gem (Level 9)", null)).toEqual({ kind: "unknown" });
  });

  it("does not swap support gem tiers", () => {
    expect(classify("Support: Chain III")).toEqual({ kind: "unknown" });
  });

  it("still repairs ordinary misreads", () => {
    expect(classify("0RB OF ALCHEMY")).toMatchObject({ kind: "priced", name: "Orb of Alchemy" });
    expect(classify("3x Exaltcd Orb")).toMatchObject({ kind: "priced", name: "Exalted Orb" });
  });
});
