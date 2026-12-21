/**
 * #637: every sidebar and Settings list label shows in full at Standard and Large, at the narrowest sidebar. Reads the
 * Swift sources, like the other helper source checks.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

describe('#637: labels are not cut off', () => {
  it('a fixed-width list wraps a long label; the animated sidebar keeps one line', () => {
    const row = read('Components/Sidebar.swift');
    expect(row).toContain('.lineLimit(width == nil ? 1 : 2).fixedSize(horizontal: width == nil, vertical: true)');
    expect(row).not.toContain('.lineLimit(1).fixedSize().opacity(collapsed ? 0 : 1)');
    // Settings is the list that passes a width, and it keeps Cris's full label.
    const settings = read('SettingsPage.swift');
    expect(settings).toContain('SidebarRow(i.title, symbol: i.symbol, selected: item == i, width: 190)');
    expect(settings).toContain('case .privacy: return "Privacy and permissions"');
  });

  it('the status row puts Start or Stop under the word when both do not fit side by side', () => {
    const main = read('MainWindow.swift');
    const row = main.match(/private struct StatusRow: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const fits = row.slice(row.indexOf('ViewThatFits(in: .horizontal) {'), row.indexOf('.help(collapsed ? s.word : "")'));
    expect(fits).toMatch(/HStack\(spacing: Space\.s\) \{\s*pill\s*Spacer\(minLength: 0\)\s*startStop\.fixedSize\(\)\s*\}/);
    expect(fits).toMatch(/VStack\(alignment: \.leading, spacing: Space\.s\) \{\s*pill\s*startStop\.fixedSize\(\)\s*\}/);
    // The side-by-side row comes first, so a roomy sidebar looks as before.
    expect(fits.indexOf('HStack(')).toBeLessThan(fits.indexOf('VStack('));
  });
});
