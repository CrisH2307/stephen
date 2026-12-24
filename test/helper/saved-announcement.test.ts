/** #145: VoiceOver hears "Saved", or why a save failed. Reads the Swift sources, like the other helper source checks. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

describe('#145: a save is announced', () => {
  it('Settings: every save that shows "Saved" also says it, or says the problem', () => {
    const s = read('SettingsPage.swift');
    const shown = s.match(/if saved \{ Text\(verbatim: "Saved"\)/g) ?? [];
    const said = s.match(/saved = err == nil\n\s+AccessibilityNotification\.Announcement\(err \?\? "Saved"\)\.post\(\)/g) ?? [];
    expect(shown.length).toBeGreaterThan(0);
    expect(said).toHaveLength(shown.length);
  });

  it('Memory: each new notice is said, and the one already there when the page opens is not', () => {
    expect(read('MemoryPage.swift')).toContain(
      '.onReceive(model.$memoryNotice.dropFirst()) { n in if let n = n { AccessibilityNotification.Announcement(n).post() } }',
    );
  });
});
