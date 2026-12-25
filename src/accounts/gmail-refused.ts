/**
 * "Google refused this Gmail sign-in", kept as one empty file per account label (issue #62). `stephen serve` learns it,
 * the listener shows it in Settings, and the two are separate programs. No token and no text from Google: the name
 * holds the label, which config.json already has. The file only changes a word on screen; it never blocks a mail read.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writePrivateFileAtomicSync } from '../lib/fs.js';

const markPath = (home: string, label: string): string => join(home, 'run', `gmail-refused-${label}`);

export const gmailRefused = (home: string, label: string): boolean => existsSync(markPath(home, label));

/** Never throws: without the file Settings keeps the old word, and the mail answer is the same. */
export function markGmailRefused(home: string, label: string): void {
  try {
    const file = markPath(home, label);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writePrivateFileAtomicSync(file, '');
  } catch {
    /* see above */
  }
}

/** Never throws: the next good token refresh tries again. */
export function clearGmailRefused(home: string, label: string): void {
  try {
    rmSync(markPath(home, label), { force: true });
  } catch {
    /* see above */
  }
}
