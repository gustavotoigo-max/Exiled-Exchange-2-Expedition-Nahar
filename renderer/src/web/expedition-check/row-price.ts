// What a reward row is, for pricing: an item in the price feed, a named gem that
// needs a trade lookup, a random reward with no price at all, or unknown.
//
// Pure, so the whole decision can be tested against real OCR text without a widget.

import type { FlatPriceEntry } from "@/web/background/Prices";
import { isRandomReward, parseNamedGem, resolveGemKey } from "./parsing";
import { buildPriceIndex, resolvePrice, type PriceIndex } from "./price-match";
import type { GemQuery } from "./gem-price";
import type { TradeCatalogue } from "./trade-catalogue";

const LINEAGE_GEMS = "LineageSupportGems";

/**
 * Every category of the feed except the ones whose entries are a base or rarity
 * VARIANT of a name (uniques, tablets): a reward row never says which variant.
 *
 * This was a list of five allowed categories, which hid rewards the feed does price
 * (the Sagas are filed under "Ritual") and would hide every category added later.
 */
export function isRewardCategory(type: string): boolean {
  return !type.startsWith("Unique") && type !== "PrecursorTablets";
}

export interface RewardIndexes {
  items: PriceIndex;
  gems: PriceIndex;
}

export function buildRewardIndexes(
  getEntries: (include: (type: string) => boolean) => FlatPriceEntry[],
  catalogue: TradeCatalogue | null,
): RewardIndexes {
  return {
    items: buildPriceIndex(getEntries(isRewardCategory), [
      ...(catalogue?.items ?? []),
      ...(catalogue?.gems ?? []),
    ]),
    gems: buildPriceIndex(
      getEntries((type) => type === LINEAGE_GEMS),
      catalogue?.gems,
    ),
  };
}

export type RowPrice =
  | { kind: "priced"; name: string; primaryValue: number }
  | { kind: "gem"; query: GemQuery }
  /** "Unique Belt", "Random Currency": the reward itself is not decided yet */
  | { kind: "random" }
  | { kind: "unknown" };

export function classifyRow(
  /** ParsedRow.name */
  name: string,
  indexes: RewardIndexes,
  /** names in the catalogue's gem list; empty until it has loaded */
  gemNames: ReadonlySet<string>,
): RowPrice {
  if (isRandomReward(name)) return { kind: "random" };

  const namedGem = parseNamedGem(name);
  if (namedGem) {
    const match = resolvePrice(namedGem.name, indexes.gems);
    if (!match) return { kind: "unknown" };
    if (match.entry.primaryValue !== null) {
      return { kind: "priced", name: match.entry.name, primaryValue: match.entry.primaryValue };
    }
    // Same rule as uncut gems: a level that is there but unreadable is never guessed.
    if (namedGem.level === "unreadable") return { kind: "unknown" };
    return { kind: "gem", query: { name: match.entry.name, level: namedGem.level } };
  }

  const uncut = resolveGemKey(name);
  const key = uncut.isGemRow ? uncut.key : name;
  const match = key ? resolvePrice(key, indexes.items) : null;
  if (!match) return { kind: "unknown" };
  if (match.entry.primaryValue !== null) {
    return { kind: "priced", name: match.entry.name, primaryValue: match.entry.primaryValue };
  }
  // A gem row whose "Skill:" prefix was lost to OCR.
  if (gemNames.has(match.entry.name)) {
    return { kind: "gem", query: { name: match.entry.name, level: null } };
  }
  return { kind: "unknown" };
}
