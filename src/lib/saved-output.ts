/**
 * Saved page text (#705): the files `saveOutput` (src/server/util.ts) writes into `output.saveDir`. That folder can
 * be set in config.json and may hold the person's own files, so everything here goes by Stephen's own file name and
 * touches plain files only.
 */
import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const SAVED_OUTPUT_RETENTION_DAYS = 30;

/** The tools that save page text (`savedOrInline` in src/server/tools.ts). */
export const SAVED_OUTPUT_TOOLS = ['snapshot', 'read_text'] as const;

/**
 * `<time>-<tab>-<tool>.txt`, for example `2026-10-29T19-10-00-123Z-c1-read_text.txt`. The tab is c<n> or z<n>
 * (src/refs.ts). Kept this narrow on purpose: other programs also name files by an ISO time.
 */
export const SAVED_OUTPUT_NAME = new RegExp(
  `^(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)-[cz][1-9]\\d*-(?:${SAVED_OUTPUT_TOOLS.join('|')})\\.txt$`,
);

/** When a saved file was written, from its name (epoch ms); null when the name is not one Stephen gives. */
export function savedOutputTime(name: string): number | null {
  const m = SAVED_OUTPUT_NAME.exec(name);
  if (!m) return null;
  const s = m[1]!;
  const t = Date.parse(`${s.slice(0, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`);
  // 2026-02-30 would parse as 2 March: only a time that writes back to the same name counts.
  if (Number.isNaN(t) || new Date(t).toISOString().replace(/[:.]/g, '-') !== s) return null;
  return t;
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
