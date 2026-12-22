import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ globalShortcut: {}, screen: {} }));
vi.mock("uiohook-napi", () => ({ uIOhook: { on: vi.fn() }, UiohookKey: {}, UiohookToName: {} }));
vi.mock("electron-overlay-window", () => ({ OverlayController: {} }));

import { Shortcuts } from "../../src/shortcuts/Shortcuts";

const REGION = { x: 0, y: 0, width: 1, height: 1 };
const ROWS = [{ text: "3x Chaos Orb", y: 0.1, height: 0.05 }];

async function scan(seen: boolean, title?: { region: typeof REGION; required: boolean }) {
  const sendEventTo = vi.fn();
  const runRuneDetection = vi.fn();
  const self = {
    logger: { write: vi.fn() },
    server: { sendEventTo },
    poeWindow: { screenshot: () => new Uint8Array(4), bounds: { width: 1, height: 1 } },
    ocrWorker: {
      ocrExpeditionPanel: async (_image: unknown, _region: unknown, titleRegion: unknown) => ({
        elapsed: 1,
        lines: ROWS,
        title: titleRegion ? { seen, text: "x" } : undefined,
      }),
    },
    runRuneDetection,
    replyOcrError: vi.fn(),
  };
  (Shortcuts.prototype as any).runOcrAndReply.call(self, "expedition-price", REGION, 7, true, title);
  await vi.waitFor(() => {
    expect(sendEventTo).toHaveBeenCalledOnce();
  });
  return {
    rows: sendEventTo.mock.calls[0][1].payload.rows,
    title: sendEventTo.mock.calls[0][1].payload.title,
    runeRuns: runRuneDetection.mock.calls.length,
  };
}

// An item label on the ground reads just like a reward row, so an automatic scan may
// only report rows while the panel's title is on screen.
describe.skipIf(process.platform !== "win32")("title gate", () => {
  it("drops the rows and skips rune detection when the title is missing", async () => {
    expect(await scan(false, { region: REGION, required: true })).toEqual({
      rows: [],
      title: { seen: false, text: "x" },
      runeRuns: 0,
    });
  });

  it("passes the rows on and detects runes when the title is there", async () => {
    expect(await scan(true, { region: REGION, required: true })).toMatchObject({
      rows: ROWS,
      runeRuns: 1,
    });
  });

  it("a hotkey press reports the rows either way", async () => {
    expect(await scan(false, { region: REGION, required: false })).toMatchObject({
      rows: ROWS,
      title: { seen: false },
      runeRuns: 1,
    });
  });

  it("without a title area nothing changes", async () => {
    expect(await scan(false)).toEqual({ rows: ROWS, title: undefined, runeRuns: 1 });
  });
});
