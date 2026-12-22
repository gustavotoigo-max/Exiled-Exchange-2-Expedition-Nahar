import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepCopy } from "../../src/vision/runtime-files";

describe("keepCopy", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "ee2-runtime-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns a copy that outlives the original, replacing an older one", async () => {
    const source = path.join(root, "script.ps1");
    const dir = path.join(root, "kept", "runtime");
    writeFileSync(source, "old");
    await keepCopy(source, dir);
    writeFileSync(source, "new");
    const copy = await keepCopy(source, dir);
    rmSync(source);
    expect(copy).toBe(path.join(dir, "script.ps1"));
    expect(readFileSync(copy, "utf8")).toBe("new");
  });

  it("falls back to the original when there is nothing to copy", async () => {
    const source = path.join(root, "missing.js");
    expect(await keepCopy(source, path.join(root, "kept"))).toBe(source);
  });
});
