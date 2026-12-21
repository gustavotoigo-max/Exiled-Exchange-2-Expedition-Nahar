import { describe, it, expect } from "vitest";
import {
  gemSearchBody,
  hasSpareBudget,
  priceFromListings,
} from "@/web/expedition-check/gem-price";
import { RateLimiter } from "@/web/price-check/trade/RateLimiter";

const RATES: Record<string, number> = { exalted: 0.01, regal: 0.005, divine: 1 };
const rate = (id: string) => RATES[id];
const listing = (amount: number, currency = "exalted") => ({ amount, currency });

describe("priceFromListings", () => {
  it("ignores a single cheap outlier", () => {
    expect(priceFromListings([listing(1), ...Array(9).fill(listing(2))], rate)).toBeCloseTo(0.02);
  });

  it("compares across currencies and averages the middle pair", () => {
    expect(
      priceFromListings(
        [listing(1, "regal"), listing(1), listing(3), listing(1, "divine")],
        rate,
      ),
    ).toBeCloseTo(0.02);
  });

  it("has no answer for too few usable listings", () => {
    expect(priceFromListings([listing(1), listing(1)], rate)).toBeNull();
    expect(priceFromListings([listing(1), listing(1), listing(1, "kalandra"), null], rate)).toBeNull();
  });
});

describe("gemSearchBody", () => {
  it("filters the level only when the row states one", () => {
    expect(gemSearchBody({ name: "Skyfall", level: 20 }).query.filters).toMatchObject({
      misc_filters: { filters: { gem_level: { min: 20, max: 20 } } },
    });
    expect(gemSearchBody({ name: "Skyfall", level: null }).query.filters).not.toHaveProperty(
      "misc_filters",
    );
  });
});

describe("hasSpareBudget", () => {
  it("leaves part of the limit to the player's own price checks", () => {
    const limiter = new RateLimiter(5, 1);
    for (let i = 0; i < 3; i++) limiter.wait();
    expect(hasSpareBudget([limiter])).toBe(true);
    limiter.wait();
    expect(hasSpareBudget([limiter])).toBe(false);
  });

  it("can use the one-request limit in place before the first reply", () => {
    expect(hasSpareBudget([new RateLimiter(1, 1)])).toBe(true);
  });
});
