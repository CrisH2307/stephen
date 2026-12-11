/**
 * Saved page text (#705): the files `saveOutput` (src/server/util.ts) writes into `output.saveDir`. That folder can
 * be set in config.json and may hold the person's own files, so everything here goes by Stephen's own file name and
 * touches plain files only.
 */
import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const SAVED_OUTPUT_RETENTION_DAYS = 30;

/** `<time>-<tab>-<tool>.txt`, for example `2026-10-29T19-10-00-123Z-t1-read_text.txt`. */
export const SAVED_OUTPUT_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-.+\.txt$/;

/** When a saved file was written, from its name (epoch ms); null when the name is not one Stephen gives. */
export function savedOutputTime(name: string): number | null {
  const m = SAVED_OUTPUT_NAME.exec(name);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(t) ? null : t;
}

/**
 * Delete saved page text written more than SAVED_OUTPUT_RETENTION_DAYS ago. A folder or a link with such a name is
 * left alone. Returns how many files were deleted. Never throws.
 */
export function purgeSavedOutput(dir: string, now: Date = new Date()): number {
  const cutoff = now.getTime() - SAVED_OUTPUT_RETENTION_DAYS * 86_400_000;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const t = savedOutputTime(name);
    if (t === null || t >= cutoff) continue;
    try {
      const path = join(dir, name);
      if (!lstatSync(path).isFile()) continue;
      unlinkSync(path);
      removed++;
    } catch {
      /* best effort */
    }
  }
  return removed;
}
