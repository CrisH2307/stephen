import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(new URL(`../../helper/${f}`, import.meta.url), 'utf8');

describe('#142 plain words in Settings, Activity and the search palette', () => {
  const settings = read('SettingsPage.swift');
  const palette = read('Palette.swift');

  it('it is the settings file everywhere, and an unknown place is said in words', () => {
    expect(settings).toContain('FormRow("Settings file", detail: model.configPath ?? "Not known yet")');
    expect(palette).toContain('title: "Open settings file"');
    for (const src of [settings, palette]) expect(src).not.toMatch(/"[^"\n]*\bconfig file\b[^"\n]*"/i);
  });

  it('typing config in the palette still finds the settings file', () => {
    expect(palette).toMatch(/title: "Open settings file", [^\n]*alias: "config"\)/);
    expect(palette).toContain('rows.filter { "\\($0.title) \\($0.alias ?? "")".localizedCaseInsensitiveContains(q) }');
  });

  it('waiting lines end in one ellipsis character, not three dots', () => {
    for (const f of ['SettingsPage.swift', 'Palette.swift', 'ActivityPage.swift']) expect(read(f), f).not.toMatch(/"[^"\n]*\.\.\."/);
  });
});
