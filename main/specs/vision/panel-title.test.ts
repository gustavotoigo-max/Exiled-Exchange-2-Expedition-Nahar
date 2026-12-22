import { describe, expect, it } from "vitest";
import { isPanelTitle, prepareTitleImages } from "../../src/vision/panel-title";

describe("isPanelTitle", () => {
  // Real Windows OCR readings of the title in docs/reference-images, 2026-12-21.
  it.each([
    "Ruweshape Ccmaows",
    "Ruweshape",
    "Runeshape Ccmbmaovg",
    "Rup,eshape Ccumtrows",
    "Rushape Ccmbma0R6",
    "Rimeshape CctWim0%6",
    "Ruweskap?",
    "Ruweshape Ccmaows lx Ancient Rune of Decay",
    "Runeshape Combinations",
  ])("accepts %j", (text) => {
    expect(isPanelTitle(text)).toBe(true);
  });

  // What the area shows without the panel: nothing, item labels, the closest item
  // names there are, and the other pages of the same book.
  it.each([
    "",
    "3x Chaos Orb",
    "1x Ancient Rune of Decay",
    "Skill: Rain of Blades",
    "Waveshaper",
    "Runeseeker's Call",
    "Runemastered Heavy Belt",
    "Gems",
    "Currency",
  ])("rejects %j", (text) => {
    expect(isPanelTitle(text)).toBe(false);
  });
});

describe("prepareTitleImages", () => {
  // Dark parchment (value 90) with a stroke half as bright, on a 1080p frame.
  function frame(width: number, height: number) {
    const data = new Uint8Array(width * height * 4).fill(90);
    for (let y = 100; y < 104; y++) {
      data.fill(45, (y * width + 200) * 4, (y * width + 260) * 4);
    }
    return { width, height, data };
  }
  const rect = { x: 0.05, y: 0.05, width: 0.2, height: 0.1 };

  it("gives the same sizes whatever the window's resolution", () => {
    const sizes = [
      { width: 960, height: 270 },
      { width: 1536, height: 432 },
    ];
    expect(prepareTitleImages(frame(1920, 1080), rect)).toMatchObject(sizes);
    expect(prepareTitleImages(frame(3840, 2160), rect)).toMatchObject(sizes);
  });

  it("keeps an oversized area within what Windows OCR accepts", () => {
    const wide = { ...rect, x: 0, width: 1 };
    for (const image of prepareTitleImages(frame(1920, 1080), wide)) {
      expect(image.width).toBeLessThanOrEqual(2400);
    }
  });

  it("turns dark ink on dark parchment into dark ink on white", () => {
    const out = prepareTitleImages(frame(1920, 1080), rect)[1];
    const at = (x: number, y: number) =>
      out.data[((y - 54) * 4 * out.width + (x - 96) * 4) * 4];
    expect(at(400, 130)).toBeGreaterThan(230);
    expect(at(230, 102)).toBeLessThan(100);
  });
});
