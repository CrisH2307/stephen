/**
 * #585: Settings > Appearance > Text size (Standard or Large). Large adds 2 pt to every Theme font. Reads the Swift
 * sources, like the other helper source checks.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

describe('#585: text size', () => {
  it('every TypeScale font adds the bump, so none is left at a fixed size', () => {
    const theme = read('Theme.swift');
    const scale = theme.slice(theme.indexOf('enum TypeScale {'), theme.indexOf('extension View {'));
    const fonts = [...scale.matchAll(/static var (\w+): Font \{ return (.*) \}/g)];
    expect(fonts.map((m) => m[1])).toEqual(['homeTitle', 'section', 'body', 'secondary', 'sectionLabel', 'eyebrow', 'mono']);
    for (const m of fonts) expect(m[2], m[1]).toMatch(/size: \d+ \+ bump/);
    expect(scale).toContain('static var bump: CGFloat = 0');
    expect(scale).toContain('static func size(_ points: CGFloat, weight: Font.Weight = .regular) -> Font { return Font.system(size: points + bump, weight: weight) }');
  });

  it('#586: no fixed size is left outside the question card files, so Large reaches every page', () => {
    const cardFiles = new Set(['AskBox.swift', 'Components/ChatThread.swift', 'AppConfirm.swift']);
    const fixed: string[] = [];
    for (const f of readdirSync(helperSourceDir(), { recursive: true }) as string[]) {
      if (!f.endsWith('.swift') || cardFiles.has(f)) continue;
      for (const line of read(f).split('\n')) if (/system\(size: \d+[,)]/.test(line)) fixed.push(`${f}: ${line.trim()}`);
    }
    // The question card's safety label stays pinned until its dev review.
    expect(fixed).toEqual([
      'Theme.swift: return self.font(Font.system(size: 11, weight: .medium)).tracking(0.88).textCase(.uppercase).foregroundColor(t.ink2)',
    ]);
  });

  it('the choice is saved under "textSize", read at start, and applied at once by rebuilding the window', () => {
    const s = read('AppearanceSettings.swift');
    expect(s).toContain('private static let textKey = "textSize"');
    expect(s).toContain('let large = UserDefaults.standard.string(forKey: ThemeStore.textKey) == "large"');
    expect(s).toContain('TypeScale.bump = large ? 2 : 0');
    expect(s).toContain('TypeScale.bump = on ? 2 : 0');
    expect(s).toContain('UserDefaults.standard.set(on ? "large" : "standard", forKey: ThemeStore.textKey)');
    expect(s).toContain('.stephenThemed(store.choice).id(store.largeText)');
  });

  it('Appearance offers Standard and Large', () => {
    const s = read('AppearanceSettings.swift');
    expect(s).toContain('Picker("Text size"');
    expect(s).toContain('Text(verbatim: "Standard").tag(false)');
    expect(s).toContain('Text(verbatim: "Large").tag(true)');
  });
});
