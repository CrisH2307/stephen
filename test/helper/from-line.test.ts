/** #139 a: the card's "From:" line. The wire word picks one of four fixed lines and is never shown itself. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

const HARNESS = String.raw`
import Foundation
for line in CommandLine.arguments.dropFirst() {
  let msg = try! JSONDecoder().decode(AppMessage.self, from: Data(line.utf8))
  print(confirmFromLine(PendingConfirm(id: msg.confirmId!, title: "", body: "", source: msg.source).source) ?? "none")
}
`;

const push = (n: number, source?: string) => JSON.stringify({ type: 'confirm', confirmId: `q${n}`, title: 't', body: 'b', ...(source === undefined ? {} : { source }) });

describe('#139 a: the From line', () => {
  it('is drawn only through confirmFromLine, as plain text', () => {
    const chat = read('Components/ChatThread.swift');
    expect(chat).toMatch(/if let from = confirmFromLine\(question\.source\) \{\n\s+Text\(verbatim: from\)/);
    expect(chat.match(/question\.source/g)).toHaveLength(1);
  });

  it.runIf(process.platform === 'darwin')('has four fixed lines; no source or an unknown one shows none', () => {
    const work = mkdtempSync(join(tmpdir(), 'stephen-from-line-'));
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'from');
      writeFileSync(main, HARNESS);
      const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(helperSourceDir(), f));
      const c = spawnSync(process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc', ['-swift-version', '5', '-o', bin, ...sources, main, ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])], { encoding: 'utf8', timeout: 600_000 });
      expect(c.stderr + c.stdout).not.toMatch(/error:/);
      const words = ['app', 'voice-ptt', 'voice-wake', 'phone', undefined, '', 'cli', 'App', 'you, by hand'];
      const r = spawnSync(bin, words.map((w, i) => push(i, w)), { encoding: 'utf8', timeout: 60_000 });
      expect(r.stdout.trim().split('\n')).toEqual(['From: Typed', 'From: Fn+Option', 'From: Hey Stephen', 'From: Phone', 'none', 'none', 'none', 'none', 'none']);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);
});
