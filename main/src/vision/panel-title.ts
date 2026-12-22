// Is the "Runeshape Combinations" title on screen?
//
// The only evidence the reward text itself gives is its shape ("3x ..."), and an item
// label lying on the ground has the same shape, so scanning on that alone opened the
// widget over dropped loot. The title appears nowhere else.
//
// It is a thin dark handwritten font on dark parchment, which Windows OCR cannot read
// as captured: a tight native crop came back EMPTY on all three title captures in
// docs/reference-images. Dividing by the local average and enlarging makes it readable,
// but no single size always works. Measured 2026-12-21 on those captures rescaled to
// 900p-2160p windows in five box positions (90 images): 2.5x alone found it in 85 and
// 4x in 86, but never both missed the same one, so both are read.

import { cropImageFraction, type FractionRect, type ImageData } from "./utils";

// Both measured on captures from a roughly 1080p window and scaled with the window,
// because the game's UI is.
const BASE_HEIGHT = 1080;
const BASE_SCALES = [2.5, 4];
const BASE_RADIUS = 12;
// Windows OCR rejects images past its own maximum (2600 on older builds).
const MAX_WIDTH = 2400;

/** The title area as grey BGRA images that Windows OCR can read, one per size. */
export function prepareTitleImages(screenshot: ImageData, rect: FractionRect): ImageData[] {
  const crop = cropImageFraction(screenshot, rect);
  const { width, height } = crop;
  const bpp = crop.data.length / (width * height);
  const radius = Math.max(2, Math.round((BASE_RADIUS * screenshot.height) / BASE_HEIGHT));

  const grey = new Float64Array(width * height);
  // Summed-area table, one row and column larger than the crop.
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * bpp;
      const value = (crop.data[i] + crop.data[i + 1] + crop.data[i + 2]) / 3;
      grey[y * width + x] = value;
      rowSum += value;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + rowSum;
    }
  }

  const flat = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const sum =
        sums[bottom * (width + 1) + right] -
        sums[top * (width + 1) + right] -
        sums[bottom * (width + 1) + left] +
        sums[top * (width + 1) + left];
      const mean = sum / ((bottom - top) * (right - left));
      // Ink is about half as bright as the parchment around it. 0.3 of the local
      // average becomes black and 1.05 white: a harder cut (0.45 to 0.95) broke the
      // font's thin strokes and read it less often.
      const ratio = mean > 0 ? grey[y * width + x] / mean : 1;
      flat[y * width + x] = Math.min(255, Math.max(0, ((ratio - 0.3) / 0.75) * 255));
    }
  }

  return BASE_SCALES.map((base) => {
    const scale = Math.min((base * BASE_HEIGHT) / screenshot.height, MAX_WIDTH / width);
    return enlarge(flat, width, height, scale);
  });
}

function enlarge(grey: Float64Array, width: number, height: number, scale: number): ImageData {
  const outWidth = Math.round(width * scale);
  const outHeight = Math.round(height * scale);
  const data = new Uint8Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    const fy = Math.min(height - 1, Math.max(0, (y + 0.5) / scale - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(height - 1, y0 + 1);
    const b = fy - y0;
    for (let x = 0; x < outWidth; x++) {
      const fx = Math.min(width - 1, Math.max(0, (x + 0.5) / scale - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(width - 1, x0 + 1);
      const a = fx - x0;
      const value =
        (grey[y0 * width + x0] * (1 - a) + grey[y0 * width + x1] * a) * (1 - b) +
        (grey[y1 * width + x0] * (1 - a) + grey[y1 * width + x1] * a) * b;
      const o = (y * outWidth + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = value;
      data[o + 3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, data };
}

// The font's "n" nearly always comes back as "w", so that spelling counts as exact.
const TITLE_WORDS = ["runeshape", "ruweshape"];
const MAX_EDITS = 2;

/**
 * Whether OCR text contains the title. Only "Runeshape" is looked for: the second word
 * comes back as noise ("Ccmbmaows"). Matched anywhere in the text rather than word by
 * word, because OCR also joins and splits words ("Rup,eshape"). Two edits is safe: of
 * the game's 4093 item names, none comes closer than three ("Waveshaper").
 */
export function isPanelTitle(text: string): boolean {
  const letters = text.toLowerCase().replace(/[^a-z]/g, "");
  return TITLE_WORDS.some((word) => editsToFind(word, letters) <= MAX_EDITS);
}

/** Fewest edits that turn `word` into some stretch of `letters`. */
function editsToFind(word: string, letters: string): number {
  // Edit distance with a free start and end (Sellers): row[j] is the cheapest way to
  // turn the word so far into a stretch ending at letter j.
  let row = new Array<number>(letters.length + 1).fill(0);
  for (let i = 1; i <= word.length; i++) {
    const next = [i];
    for (let j = 1; j <= letters.length; j++) {
      const same = word[i - 1] === letters[j - 1] ? 0 : 1;
      next[j] = Math.min(row[j - 1] + same, row[j] + 1, next[j - 1] + 1);
    }
    row = next;
  }
  return Math.min(...row);
}
