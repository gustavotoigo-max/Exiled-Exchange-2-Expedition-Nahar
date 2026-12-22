import { promises as fs } from "fs";
import * as path from "path";

/**
 * Copies one of the app's own files into `dir` and returns the path to use: the copy,
 * or the original when it could not be copied.
 *
 * For the files read long after startup (the OCR script, OpenCV). The portable exe
 * unpacks itself to one %TEMP% folder per build and deletes that folder when it exits,
 * so opening it again while it runs emptied the running copy: the second one met the
 * single-instance lock, exited and cleaned up, and from then on every scan failed
 * (reproduced 2026-12-21; the exe takes 10-20 s to show anything, which invites the
 * second click). electron-builder's `unpackDirName: true` would give each launch its own
 * folder instead, but then one that is killed, by a Windows shutdown for example, leaves
 * about 870 MB behind every time.
 */
export async function keepCopy(source: string, dir: string): Promise<string> {
  const copy = path.join(dir, path.basename(source));
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(source, copy);
    return copy;
  } catch {
    return source;
  }
}
