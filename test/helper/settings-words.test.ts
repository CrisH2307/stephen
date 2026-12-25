import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(new URL(`../../helper/${f}`, import.meta.url), 'utf8');

describe('#142 plain words in Settings, Activity and the search palette', () => {
  const settings = read('SettingsPage.swift');
  const palette = read('Palette.swift');

  it('it is the settings file everywhere, and an unknown place is said in words', () => {
    expect(settings).toContain('FormRow("Settings file", detail: model.configPath ?? "Not known yet")');
    expect(palette).toContain('title: "Open settings file"');
    // The palette keeps the old words only as a hidden alias.
    for (const src of [settings, palette.replace('alias: "Open config file"', '')]) expect(src).not.toMatch(/"[^"\n]*\bconfig file\b[^"\n]*"/i);
  });

  it('the old searches in the palette still find the settings file', () => {
    const [, title, alias] = palette.match(/title: "(Open settings file)", [^\n]*alias: "([^"]*)"\)/) ?? [];
    for (const q of ['config', 'open config', 'config file', 'Open config file', 'settings file']) expect(`${title} ${alias}`.toLowerCase(), q).toContain(q.toLowerCase());
    expect(palette).toContain('rows.filter { "\\($0.title) \\($0.alias ?? "")".localizedCaseInsensitiveContains(q) }');
  });

  it('waiting lines end in one ellipsis character, not three dots', () => {
    for (const f of ['SettingsPage.swift', 'Palette.swift', 'ActivityPage.swift']) expect(read(f), f).not.toMatch(/"[^"\n]*\.\.\."/);
  });
});
