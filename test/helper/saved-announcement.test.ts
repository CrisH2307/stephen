/** #145: VoiceOver hears "Saved", or why a save failed. Reads the Swift sources, like the other helper source checks. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

describe('#145: a save is announced', () => {
  it.each(['VoiceSettingsPane', 'ModelSettingsPane'])('%s: every result Save shows is also said', (name) => {
    const pane = read('SettingsPage.swift').match(new RegExp(`struct ${name}: View \\{[\\s\\S]*?\\n\\}\\n`))?.[0] ?? '';
    expect(pane).toContain('if saved { Text(verbatim: "Saved")');
    expect(pane).toContain('if let p = problem { Text(verbatim: p)');
    expect(pane).toMatch(/problem = err\n\s+saved = err == nil\n\s+AccessibilityNotification\.Announcement\(err \?\? "Saved"\)\.post\(\)/);
    // No other place sets the problem line, so no early return can show a text without saying it.
    expect([...pane.matchAll(/\bproblem = (.*)/g)].map((m) => m[1]).sort()).toEqual(['err', 'nil']);
  });

  it('Model and effort: an empty model name goes through the same result', () => {
    const s = read('SettingsPage.swift');
    expect(s).toContain('if name.isEmpty { return finish("Type a model name.") }');
    expect(s).toContain('model.saveModel(model: name, effort: effort) { finish($0) }');
  });

  it('Memory: both notices the page shows are said, a shared text once, and an old one not on opening', () => {
    const page = read('MemoryPage.swift');
    expect(page).toContain('if let n = model.memoryPageNotice ?? model.memoryNotice {');
    expect(page).toContain('.onReceive(model.$memoryNotice.dropFirst()) { n in if n != model.memoryPageNotice { say(n) } }');
    expect(page).toContain('.onReceive(model.$memoryPageNotice.dropFirst()) { n in if n != model.memoryNotice { say(n) } }');
    expect(page).toContain('if let n = notice { AccessibilityNotification.Announcement(n).post() }');
  });
});
