// Prices for named gem rewards ("Skill Level 20: Rain of Blades", "Support: Healing
// Runes"), from the official trade site.
//
// poe.ninja has no category for ordinary gems, so these rows could never be priced
// from the feed. The trade site lists them by the hundred (994 listings for a level
// 20 Rain of Blades on 2026-12-21), which makes a listing price meaningful.
//
// Gems ONLY, on purpose. Stackables missing from the feed were tried too and the
// answers were wrong: "Vision Rune", a near-worthless rune, had 20 listings from 1
// divine up. Those stay "?".

import { shallowReactive } from "vue";
import { Host } from "@/web/background/IPC";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import {
  RATE_LIMIT_RULES,
  adjustRateLimits,
  type TradeResponse,
} from "@/web/price-check/trade/common";
import { RateLimiter } from "@/web/price-check/trade/RateLimiter";

export interface GemQuery {
  name: string;
  /** null when the row states none: the cheapest gem of any level then sets the price */
  level: number | null;
}

export type GemPrice =
  | { status: "loading" }
  | { status: "ready"; divine: number; at: number }
  /** looked up, but nothing usable is listed */
  | { status: "none"; at: number }
  | { status: "error"; at: number };

interface Listing {
  amount: number;
  currency: string;
}

const HOST = "www.pathofexile.com";
const FRESH_MS = 30 * 60 * 1000;
const NONE_RETRY_MS = 10 * 60 * 1000;
const ERROR_RETRY_MS = 30 * 1000;
const SAMPLE_SIZE = 10;
const MIN_LISTINGS = 3;

export function gemSearchBody({ name, level }: GemQuery) {
  return {
    query: {
      status: { option: "securable" },
      type: name,
      stats: [{ type: "and", filters: [] }],
      filters: {
        // One listing per seller, so one person's stock can't set the price.
        trade_filters: { filters: { collapse: { option: "true" } } },
        ...(level !== null && {
          misc_filters: { filters: { gem_level: { min: level, max: level } } },
        }),
      },
    },
    sort: { price: "asc" },
  };
}

/**
 * Median of the cheapest listings, in divines. Not the single cheapest: that one is
 * routinely an outlier (1 exalted against nine at 2 for Rain of Blades). Null when
 * too few listings carry a currency we can convert.
 */
export function priceFromListings(
  listings: Array<Listing | null | undefined>,
  divineValueOf: (currencyId: string) => number | undefined,
): number | null {
  const values: number[] = [];
  for (const listing of listings) {
    if (!listing) continue;
    const unit = divineValueOf(listing.currency);
    if (unit !== undefined) values.push(unit * listing.amount);
  }
  if (values.length < MIN_LISTINGS) return null;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Whether a background lookup may go now. The trade site's limits are shared with
 * the player's own price checks, which fail outright when the budget is spent, so a
 * quarter of every limit is always left for them.
 */
export function hasSpareBudget(limiters: Iterable<RateLimiter>): boolean {
  for (const limiter of limiters) {
    if (limiter.available <= Math.floor(limiter.max * 0.25)) return false;
  }
  return true;
}

const prices = shallowReactive(new Map<string, GemPrice>());
const queue = new Map<string, { query: GemQuery; leagueId: string }>();
let pumping = false;
let pausedUntil = 0;

function keyOf(query: GemQuery, leagueId: string): string {
  return `${leagueId}|${query.name}|${query.level ?? "any"}`;
}

function needsLookup(price: GemPrice | undefined): boolean {
  if (!price) return true;
  if (price.status === "loading") return false;
  const maxAge = {
    ready: FRESH_MS,
    none: NONE_RETRY_MS,
    error: ERROR_RETRY_MS,
  }[price.status];
  return Date.now() - price.at > maxAge;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useGemPrices() {
  const { selectedId } = useLeagues();
  const { getFlatPriceEntries } = usePoeninja();

  function divineValueOf(currencyId: string): number | undefined {
    return getFlatPriceEntries((type) => type === "Currency").find(
      (entry) => entry.id === currencyId,
    )?.primaryValue;
  }

  function getGemPrice(query: GemQuery): GemPrice | undefined {
    return prices.get(keyOf(query, selectedId.value ?? ""));
  }

  /** Call as often as you like: only unknown or stale gems reach the network. */
  function requestGemPrices(queries: GemQuery[]): void {
    const leagueId = selectedId.value;
    if (!leagueId) return;
    for (const query of queries) {
      const key = keyOf(query, leagueId);
      const known = prices.get(key);
      if (queue.has(key) || !needsLookup(known)) continue;
      queue.set(key, { query, leagueId });
      // A stale price stays on screen while it refreshes.
      if (known?.status !== "ready") prices.set(key, { status: "loading" });
    }
    pump();
  }

  async function pump(): Promise<void> {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.size) {
        // Listings can't be converted before the feed has loaded.
        if (
          Date.now() < pausedUntil ||
          divineValueOf("exalted") === undefined ||
          !hasSpareBudget(RATE_LIMIT_RULES.SEARCH) ||
          !hasSpareBudget(RATE_LIMIT_RULES.FETCH)
        ) {
          await sleep(500);
          continue;
        }
        const [key, job] = queue.entries().next().value!;
        try {
          const divine = await lookup(job.query, job.leagueId);
          prices.set(
            key,
            divine === null
              ? { status: "none", at: Date.now() }
              : { status: "ready", divine, at: Date.now() },
          );
        } catch (e) {
          console.warn(e);
          const known = prices.get(key);
          prices.set(
            key,
            known?.status === "ready"
              ? // Keep the old price, but let it count as fresh only until the retry.
                { ...known, at: Date.now() - FRESH_MS + ERROR_RETRY_MS }
              : { status: "error", at: Date.now() },
          );
        }
        queue.delete(key);
      }
    } finally {
      pumping = false;
    }
  }

  async function lookup(query: GemQuery, leagueId: string): Promise<number | null> {
    const found = await tradeCall<{ id: string; result: string[] }>(
      RATE_LIMIT_RULES.SEARCH,
      `${HOST}/api/trade2/search/${leagueId}`,
      {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(gemSearchBody(query)),
      },
    );
    const ids = found.result.slice(0, SAMPLE_SIZE);
    if (ids.length < MIN_LISTINGS) return null;

    const fetched = await tradeCall<{
      result: Array<{ listing: { price?: Listing } } | null>;
    }>(
      RATE_LIMIT_RULES.FETCH,
      `${HOST}/api/trade2/fetch/${ids.join(",")}?query=${found.id}`,
    );
    return priceFromListings(
      fetched.result.map((r) => r?.listing.price),
      divineValueOf,
    );
  }

  return { getGemPrice, requestGemPrices };
}

async function tradeCall<T>(
  limiters: Set<RateLimiter>,
  url: string,
  init?: RequestInit,
): Promise<T> {
  await RateLimiter.waitMulti(limiters);
  const response = await Host.proxy(url, init);
  adjustRateLimits(limiters, response.headers);
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after")) || 60;
    pausedUntil = Date.now() + seconds * 1000;
    throw new Error(`trade site rate limit, paused for ${seconds}s`);
  }
  const data = (await response.json()) as TradeResponse<T>;
  if (data.error) throw new Error(data.error.message);
  return data as T;
}
