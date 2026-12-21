// Every tradeable name in the game, read live from the official trade site.
//
// Why: the price feed (poe.ninja) lists only what has a price, so a reward missing
// from it used to be fuzzy-matched onto the nearest name that does have one -
// "Greater Vision Rune" was shown at Greater Iron Rune's price. Knowing the real
// name exists is what stops that guess, and it is also how a named gem is
// recognised at all. Fetched rather than bundled, so a new league's items need no
// new build.

import { shallowRef } from "vue";
import { Host } from "@/web/background/IPC";

export interface TradeCatalogue {
  /** currency, runes, uncut gems, maps...: anything that is not a named gem */
  items: string[];
  gems: string[];
}

interface CatalogueResponse {
  result: Array<{
    id: string;
    entries: Array<{ type: string; name?: string }>;
  }>;
}

// Equipment bases and uniques are left out: no reward row names one, and each
// extra name is one more thing a misread could land on.
const ITEM_GROUPS = ["currency", "map"];
const RETRY_MS = 60 * 1000;

export function parseCatalogue(data: CatalogueResponse): TradeCatalogue {
  const items = new Set<string>();
  const gems = new Set<string>();
  for (const group of data.result) {
    for (const entry of group.entries) {
      if (entry.name) continue; // a unique
      if (group.id === "gem") {
        // Uncut gems are listed with the gems but are priced like currency.
        (entry.type.startsWith("Uncut ") ? items : gems).add(entry.type);
      } else if (ITEM_GROUPS.includes(group.id)) {
        items.add(entry.type);
      }
    }
  }
  return { items: [...items], gems: [...gems] };
}

const catalogue = shallowRef<TradeCatalogue | null>(null);
let lastAttempt = 0;

/** Safe to call on every scan: does nothing once loaded, retries once a minute until then. */
export async function ensureTradeCatalogue(): Promise<void> {
  if (catalogue.value || Date.now() - lastAttempt < RETRY_MS) return;
  lastAttempt = Date.now();
  try {
    // Always the English site: row parsing is English-only.
    const response = await Host.proxy("www.pathofexile.com/api/trade2/data/items");
    if (!response.ok) throw new Error(`trade catalogue: HTTP ${response.status}`);
    catalogue.value = parseCatalogue(await response.json());
  } catch (e) {
    console.warn(e);
  }
}

export function useTradeCatalogue() {
  return catalogue;
}
