/**
 * Doc status: an ADR or design note whose Status says there is no code must not be named by the code. When this fails,
 * the code landed and the Status line is stale: fix the note.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const NO_CODE = /\bno (?:add-on )?code (?:yet|ships)|paper only|build not started/i;

/** Notes the code names as future work. */
const FUTURE = new Set(['ADR-009-zen-webextension.md', 'ADR-016-free-or-local-models.md']);

/** The Status paragraph, or '' when the note has none. */
export function statusOf(text: string): string {
  return /^(?:\*\*)?Status:.*(?:\n(?!\n|\*\*|#).+)*/m.exec(text)?.[0] ?? '';
}

export function isStale(file: string, text: string, code: string): boolean {
  const name = /^ADR-\d+/.exec(file)?.[0] ?? file;
  return NO_CODE.test(statusOf(text)) && code.includes(name);
}

const code = ['src', 'helper', 'scripts']
  .flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((f) => join(ROOT, dir, f)))
  .filter((f) => /\.(?:ts|swift|mjs|sh)$/.test(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

const notes = ['docs', 'docs/design'].flatMap((dir) =>
  readdirSync(join(ROOT, dir))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(ROOT, dir, f)),
);

describe('doc status', () => {
  it('no note says "no code yet" while the code names it', () => {
    const stale = notes.filter((f) => isStale(basename(f), readFileSync(f, 'utf8'), code)).map((f) => basename(f));
    expect(stale.filter((f) => !FUTURE.has(f)), 'the code landed: fix the Status line of the note').toEqual([]);
  });

  it('finds a planted stale status, on any line of the paragraph', () => {
    const note = '# X\n\n**Status:** Proposed.\nPaper only.\n\nText';
    expect(isStale('ADR-099-x.md', note, '// docs/ADR-099')).toBe(true);
    expect(isStale('ADR-099-x.md', note, '// docs/ADR-098')).toBe(false);
    expect(isStale('X.md', 'Status: built.\n\nno code yet', '// docs/design/X.md')).toBe(false);
  });
});
