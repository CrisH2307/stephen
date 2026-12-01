/**
 * The code map script (scripts/code-map.mjs) against the real repo. It guards the things a future agent relies on:
 * every import resolves, every src/ folder has an "owns" line, and the entry points are still found.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, no types
import { buildGraph, describeFile, render } from '../../scripts/code-map.mjs';

const g = buildGraph();

describe('code map', () => {
  it('resolves every relative import', () => {
    expect(g.unresolved).toEqual([]);
  });

  it('has an "owns" line for every module (add one to OWNS in scripts/code-map.mjs)', () => {
    expect(g.modules.filter((m: { owns: string }) => !m.owns).map((m: { name: string }) => m.name)).toEqual([]);
  });

  it('finds the entry points', () => {
    expect(g.entries.cliCommands).toEqual(expect.arrayContaining(['serve', 'listen', 'doctor', 'setup']));
    expect(g.entries.mcpTools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['browser_status', 'open_app', 'gmail_search', 'announce']));
    expect(g.entries.appRequests).toEqual(expect.arrayContaining(['chat.send', 'confirm.answer']));
  });

  it('knows importers, tests and safety paths of a file', () => {
    const gate = g.files.find((f: { file: string }) => f.file === 'src/safety/gate.ts');
    expect(gate.safety).toBe(true);
    expect(gate.importedBy.length).toBeGreaterThan(0);
    expect(gate.tests.length).toBeGreaterThan(0);
    expect(describeFile(g, 'src/safety/gate.ts')).toContain('SAFETY PATH');
    expect(describeFile(g, 'src/nope.ts')).toContain('Not a file');
  });

  it('counts an export as used when another src file imports it, and as test-only when only tests do', () => {
    const errors = g.files.find((f: { file: string }) => f.file === 'src/errors.ts');
    expect(errors.dead.map((d: { name: string }) => d.name)).not.toContain('HubError');
    const install = g.files.find((f: { file: string }) => f.file === 'src/helper/install.ts');
    expect(install.dead.find((d: { name: string }) => d.name === 'swiftcArgs')).toBeUndefined();
  });

  it('renders a Mermaid graph with no em or en dash', () => {
    const md = render(g);
    expect(md).toContain('```mermaid');
    expect(md).not.toMatch(/[\u2013\u2014]/);
  });
});
