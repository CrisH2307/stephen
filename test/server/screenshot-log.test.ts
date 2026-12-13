/**
 * #732, requirement 4 (Cris, 2026-12-13): the logs say only that a screenshot was taken and how many parts of the
 * page were hidden in it. Never the picture or the page address. The tool log keeps tool names only for every tool
 * (test/server/tool-log.test.ts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { setup } from './fakes.js';

vi.mock('../../src/safety/index.js', () => import('./safety-mock.js'));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

async function shotWithHidden(hidden: number) {
  const h = await setup();
  Object.assign(h.engine, {
    screenshotHidden: vi.fn(() => hidden),
    screenshotNote: vi.fn(() => (hidden ? `${hidden} filled secret fields or payment forms were hidden in this screenshot.` : null)),
  });
  const res = await h.call('screenshot', { tab: 'z1' });
  expect(res.isError).toBeFalsy();
  return h;
}

describe('#732 what the logs keep about a screenshot', () => {
  it('writes one audit line: a screenshot was taken and how many parts were hidden', async () => {
    const h = await shotWithHidden(2);
    const lines = h.audit.entries.filter((e) => e.tool === 'screenshot');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ tool: 'screenshot', kind: 'read', outcome: 'ok', args: { hidden: 2 } });
  });

  it('writes the line also when nothing was hidden', async () => {
    const h = await shotWithHidden(0);
    const lines = h.audit.entries.filter((e) => e.tool === 'screenshot');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.args).toEqual({ hidden: 0 });
  });

  it('the audit line holds no picture, page address or page text', async () => {
    const h = await shotWithHidden(2);
    const line = h.audit.entries.find((e) => e.tool === 'screenshot');
    expect(line).toBeDefined();
    expect(Object.keys(line!).sort()).toEqual(['args', 'kind', 'outcome', 'tool', 'ts']);
    expect(Object.keys(line!.args!)).toEqual(['hidden']);
    const raw = JSON.stringify(h.audit.entries);
    expect(raw).not.toContain(PNG.toString('base64'));
    expect(raw).not.toMatch(/example\.com|Inbox/);
  });

  it('no file Stephen writes during a screenshot holds the picture', async () => {
    const h = await shotWithHidden(1);
    for (const f of filesUnder(h.tmp)) {
      const body = readFileSync(f);
      expect(body.includes(PNG), f).toBe(false);
      expect(body.includes(PNG.toString('base64')), f).toBe(false);
    }
  });
});
