/**
 * Doc paths: every code path named in a live doc (AGENTS.md, docs/*.md, docs/design/*.md) must exist on disk.
 * A dated record (REVIEW-, PLAN-, VERIFY-, HANDOFF, HANDOVER, RESEARCH, ADR-) is not checked. When a doc names a
 * missing file, fix the doc. Only a planned file goes on KNOWN_MISSING, and that list may only shrink.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SKIP_PREFIXES = ['REVIEW-', 'PLAN-', 'VERIFY-', 'HANDOFF', 'HANDOVER', 'RESEARCH', 'ADR-'];
const CODE_PATH = /\b(?:src|test|helper|scripts)\/[A-Za-z0-9_.\/-]+\.(?:ts|swift|mjs|sh)\b/g;

export const KNOWN_MISSING: Record<string, string> = {
  'docs/ARCHITECTURE-PLAN.md -> scripts/incident-parse.mjs': 'planned file',
  'docs/ARCHITECTURE-PLAN.md -> scripts/build-app.mjs': 'planned file',
  'docs/ARCHITECTURE-PLAN.md -> scripts/sign-app.sh': 'planned file',
  'docs/ARCHITECTURE-PLAN.md -> test/platform-calls.test.ts': 'planned file',
  'docs/INCIDENT-LADDER.md -> scripts/incident-bot.mjs': 'stale: fix the doc',
  'docs/design/tools-split.md -> src/server/tools/shared.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/session.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/tabs.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/read.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/act.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/upload.ts': 'planned file',
  'docs/design/tools-split.md -> src/server/tools/evaluate.ts': 'planned file',
};

/** The code paths in `text` that do not exist under the repo root. */
export function missingPaths(text: string): string[] {
  const named = new Set(text.match(CODE_PATH) ?? []);
  return [...named].filter((p) => !existsSync(join(ROOT, p)));
}

/** Live docs as repo-relative posix paths: AGENTS.md, plus each *.md directly in docs/ and docs/design/. */
function liveDocs(): string[] {
  const docs = ['AGENTS.md'];
  for (const dir of ['docs', 'docs/design']) {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      if (SKIP_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
      docs.push(`${dir}/${entry.name}`);
    }
  }
  return docs;
}

/** Every "doc -> path" pair where the doc names a path that is missing today. */
function missingPairs(): string[] {
  return liveDocs().flatMap((doc) =>
    missingPaths(readFileSync(join(ROOT, doc), 'utf8')).map((path) => `${doc} -> ${path}`),
  );
}

describe('doc paths', () => {
  it('every code path named in a live doc exists, or is on the known list', () => {
    const unknown = missingPairs().filter((pair) => KNOWN_MISSING[pair] === undefined);
    expect(unknown, 'fix the doc, or add the pair to KNOWN_MISSING with a reason').toEqual([]);
  });

  it('the known list only shrinks', () => {
    const now = new Set(missingPairs());
    const gone = Object.keys(KNOWN_MISSING).filter((key) => !now.has(key));
    expect(gone, 'these now exist or the doc no longer names them: delete their KNOWN_MISSING keys').toEqual([]);
  });

  it('finds a planted missing path', () => {
    expect(missingPaths("see `src/nope/gone.ts` and `src/errors.ts`")).toEqual(['src/nope/gone.ts']);
  });
});
