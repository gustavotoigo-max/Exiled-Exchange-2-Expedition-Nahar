// Exact -> digit-folded exact -> prefix -> fuzzy price resolution, ported (algorithm,
// not code) from a prior C# price-check tool. Uses the
// already-installed `fastest-levenshtein` package instead of hand-rolling Levenshtein.
import { distance } from "fastest-levenshtein";
import type { FlatPriceEntry } from "@/web/background/Prices";
import { normalize, digitFold } from "./parsing";

export type { FlatPriceEntry };

/** A real item the price feed has no price for (primaryValue null). */
export type IndexEntry = Omit<FlatPriceEntry, "primaryValue"> & {
  primaryValue: number | null;
};

export interface PriceIndex {
  byName: Map<string, IndexEntry>;
  keysByLength: Map<number, string[]>;
}

/**
 * @param knownNames real item names, priced or not. An unpriced one resolves to
 * itself with a null price instead of being fuzzy-matched onto a priced neighbour
 * ("Greater Vision Rune" is a 0.84 match for "Greater Iron Rune").
 */
export function buildPriceIndex(
  entries: FlatPriceEntry[],
  knownNames: string[] = [],
): PriceIndex {
  const byName = new Map<string, IndexEntry>();
  for (const name of knownNames) {
    byName.set(normalize(name), { name, primaryValue: null, detailsId: "" });
  }
  for (const entry of entries) {
    const key = normalize(
      entry.variant ? `${entry.name} ${entry.variant}` : entry.name,
    );
    byName.set(key, entry);
  }

  const keysByLength = new Map<number, string[]>();
  for (const key of byName.keys()) {
    const bucket = keysByLength.get(key.length);
    if (bucket) bucket.push(key);
    else keysByLength.set(key.length, [key]);
  }

  return { byName, keysByLength };
}

export interface ResolvedPrice {
  entry: IndexEntry;
  matchedKey: string;
  /** true for an exact/digit-folded/unambiguous-prefix match, or a high-confidence (>=0.92) fuzzy one */
  exact: boolean;
}

const PREFIX_MIN_LENGTH = 10;
const FUZZY_MIN_LENGTH = 6;
const FUZZY_THRESHOLD = 0.84;
const HIGH_CONFIDENCE_THRESHOLD = 0.92;

const HAS_LEVEL = /\blevel \d/;
const TRAILING_NUMERAL = /\b(?:i{1,3}|iv|v)$/;

/**
 * Whether a guessed key carries the same number as the name that was read. A level is
 * one edit from its neighbours, so "Thaumaturgic Flux (Level 6)", absent from the
 * feed, used to be shown at Level 16's price; support gem tiers ("II", "III") have the
 * same problem. A digit in a name whose key has none is just a misread letter.
 */
function numbersAgree(name: string, key: string): boolean {
  const keyDigits = key.replace(/\D/g, "");
  if (keyDigits ? name.replace(/\D/g, "") !== keyDigits : HAS_LEVEL.test(name)) {
    return false;
  }
  return name.match(TRAILING_NUMERAL)?.[0] === key.match(TRAILING_NUMERAL)?.[0];
}

export function resolvePrice(
  name: string,
  index: PriceIndex,
): ResolvedPrice | null {
  const exact = index.byName.get(name);
  if (exact) return { entry: exact, matchedKey: name, exact: true };

  // Only when the name contains a digit that's probably an OCR letter->digit
  // misread; prefix/fuzzy below operate on this folded form too, matching the
  // reference implementation, so a folded name benefits from every fallback stage.
  const lookup = /\d/.test(name) ? digitFold(name) : name;

  if (lookup !== name) {
    const foldedMatch = index.byName.get(lookup);
    if (foldedMatch) {
      return { entry: foldedMatch, matchedKey: lookup, exact: true };
    }
  }

  if (lookup.length >= PREFIX_MIN_LENGTH) {
    // R31: a prefix counts only when exactly one key has it. A truncated read
    // that several keys share ("farrul s rune") used to take the shortest key
    // with exact:true, a confident price for a possibly different item. The
    // widget shows any non-null result as a price, so the ambiguous case must
    // return nothing here and fall through to fuzzy (which may also find nothing).
    let prefixKey: string | null = null;
    let matches = 0;
    for (const key of index.byName.keys()) {
      if (!key.startsWith(lookup) || !numbersAgree(name, key)) continue;
      if (++matches > 1) break;
      prefixKey = key;
    }
    if (matches === 1 && prefixKey !== null) {
      return { entry: index.byName.get(prefixKey)!, matchedKey: prefixKey, exact: true };
    }
  }

  if (lookup.length >= FUZZY_MIN_LENGTH) {
    const fuzzy = bestFuzzyMatch(lookup, index, (key) => numbersAgree(name, key));
    if (fuzzy) {
      return {
        entry: index.byName.get(fuzzy.key)!,
        matchedKey: fuzzy.key,
        exact: fuzzy.score >= HIGH_CONFIDENCE_THRESHOLD,
      };
    }
  }

  return null;
}

function bestFuzzyMatch(
  name: string,
  index: PriceIndex,
  accept: (key: string) => boolean,
): { key: string; score: number } | null {
  let bestKey: string | null = null;
  let bestScore = FUZZY_THRESHOLD;
  // A tie between different keys is ambiguous (R31 follow-up): insertion order
  // would otherwise decide which price the widget shows.
  let tied = false;

  for (let len = Math.max(0, name.length - 3); len <= name.length + 3; len++) {
    const bucket = index.keysByLength.get(len);
    if (!bucket) continue;
    for (const key of bucket) {
      const dist = distance(name, key);
      const score = 1 - dist / Math.max(name.length, key.length);
      if (score < bestScore || !accept(key)) continue;
      if (score > bestScore) {
        bestScore = score;
        bestKey = key;
        tied = false;
      } else if (bestKey !== null) {
        tied = true;
      }
    }
  }

  return bestKey !== null && !tied ? { key: bestKey, score: bestScore } : null;
}
