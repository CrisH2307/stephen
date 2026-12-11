/**
 * Issue #650: a command the lock stopped stays stopped after the unlock, desktop tools included. The latch is the
 * Hub's (src/server/hub.ts lockedNow), so a lock met by a browser tool also stops the desktop tools, and the other way.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LOCKED_LINE } from '../../src/desktop/system.js';
import { writeCommandFile } from '../../src/lib/command-id.js';
import { LOCK_STOPPED_LINE } from '../../src/server/hub.js';
import { setupDesktop, standardMac, textOf } from './fakes.js';

const intent = 'the user asked for it';
const tmp = mkdtempSync(join(tmpdir(), 'stephen-lock-latch-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const ID_A = 'h_00000000000000aa';
const ID_B = 'h_00000000000000bb';

async function latched() {
  const cmd = join(tmp, `command-${++n}.json`);
  writeCommandFile(cmd, ID_A);
  const mac = standardMac();
  const h = await setupDesktop({ mac, commandFile: cmd });
  return { h, mac, cmd };
}

const DESKTOP_ACTIONS: Array<[string, Record<string, unknown>]> = [
  ['open_app', { app: 'Music' }],
  ['open_url', { url: 'https://www.youtube.com' }],
  ['play_media', { query: 'lofi hip hop' }],
  ['media_control', { action: 'pause' }],
  ['volume', { action: 'up' }],
];

describe('desktop tools and the lock latch (issue #650)', () => {
  it('a lock met by open_app stops the command: after the unlock every desktop tool and tab_open is refused', async () => {
    const { h, mac } = await latched();
    mac.status.locked = true;
    expect(textOf(await h.call('open_app', { app: 'Music', intent }))).toBe(LOCKED_LINE);
    mac.status.locked = false;
    for (const [tool, args] of DESKTOP_ACTIONS) {
      const r = await h.call(tool, { ...args, intent });
      expect(r.isError, tool).toBe(true);
      expect(textOf(r), tool).toBe(LOCK_STOPPED_LINE);
      expect(h.audit.entries.at(-1), tool).toMatchObject({ tool, tab: 'desktop', outcome: 'denied', error: 'stopped: screen was locked' });
    }
    expect(textOf(await h.call('tab_open', { url: 'https://example.com', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(mac.opens()).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });

  it('a lock met by a browser tool stops the desktop tools of the same command too', async () => {
    const { h, mac } = await latched();
    mac.status.locked = true;
    expect(textOf(await h.call('tab_open', { url: 'https://example.com', intent }))).toBe(LOCKED_LINE);
    mac.status.locked = false;
    expect(textOf(await h.call('open_app', { app: 'Music', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(mac.opens()).toEqual([]);
  });

  it('a new command after the unlock acts normally', async () => {
    const { h, mac, cmd } = await latched();
    mac.status.locked = true;
    await h.call('open_app', { app: 'Music', intent });
    mac.status.locked = false;
    writeCommandFile(cmd, ID_B);
    const r = await h.call('open_app', { app: 'Music', intent });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(mac.opens()).toEqual([['-a', '/System/Applications/Music.app']]);
  });
});

describe('a desktop command that already acted says the stopped line (issue #650)', () => {
  it('open_app works, the Mac locks, then volume is refused with the stopped line', async () => {
    const { h, mac } = await latched();
    const r = await h.call('open_app', { app: 'Music', intent });
    expect(r.isError, textOf(r)).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('volume', { action: 'up', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'volume', tab: 'desktop', outcome: 'denied', error: 'stopped: screen was locked' });
  });

  it('open_app whose open failed may have partly happened: after the lock, volume says the stopped line', async () => {
    const { h, mac } = await latched();
    mac.openFails = 'LSOpenURLsWithRole() failed';
    expect((await h.call('open_app', { app: 'Music', intent })).isError).toBe(true);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'open_app', outcome: 'error' });
    mac.status.locked = true;
    expect(textOf(await h.call('volume', { action: 'up', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('open_app refused before open ran did nothing: after the lock, volume keeps the locked line', async () => {
    const { h, mac } = await latched();
    expect((await h.call('open_app', { app: 'No Such App', intent })).isError).toBe(true);
    expect(mac.opens()).toEqual([]);
    mac.status.locked = true;
    expect(textOf(await h.call('volume', { action: 'up', intent }))).toBe(LOCKED_LINE);
  });
});

type Latched = Awaited<ReturnType<typeof latched>>;

/** One row per desktop action that starts outside open_app: [name, what the Mac looks like, the tool, its arguments]. */
const STARTED_DESKTOP_ACTIONS: Array<[string, (mac: Latched['mac']) => void, string, Record<string, unknown>]> = [
  ['volume', () => {}, 'volume', { action: 'up' }],
  [
    'media_control on a running player',
    (mac) => {
      mac.players.Spotify = { running: true, state: 'playing' };
    },
    'media_control',
    { action: 'pause' },
  ],
  [
    'media_control through the media key',
    (mac) => {
      mac.mediaKeyResult = { ok: true };
    },
    'media_control',
    { action: 'pause' },
  ],
  ['open_url in the everyday browser', () => {}, 'open_url', { url: 'https://www.youtube.com' }],
];

describe('each desktop action counts once it starts (issue #650)', () => {
  it.each(STARTED_DESKTOP_ACTIONS)('%s, then the Mac locks: open_app says the stopped line', async (_name, arrange, tool, args) => {
    const { h, mac } = await latched();
    arrange(mac);
    const r = await h.call(tool, { ...args, intent });
    expect(r.isError, textOf(r)).toBeFalsy();
    const opensBefore = mac.opens().length;
    mac.status.locked = true;
    expect(textOf(await h.call('open_app', { app: 'Music', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(mac.opens()).toHaveLength(opensBefore);
  });

  it('the rows above take three different paths: a player, the media key, and open -a', async () => {
    const a = await latched();
    a.mac.players.Spotify = { running: true, state: 'playing' };
    await a.h.call('media_control', { action: 'pause', intent });
    expect(a.h.audit.entries.at(-1)).toMatchObject({ tool: 'media_control', outcome: 'ok', args: { player: 'Spotify' } });
    expect(a.mac.mediaKeys).toEqual([]);

    const b = await latched();
    b.mac.mediaKeyResult = { ok: true };
    await b.h.call('media_control', { action: 'pause', intent });
    expect(b.mac.mediaKeys).toEqual(['pause']);

    const c = await latched();
    await c.h.call('open_url', { url: 'https://www.youtube.com', intent });
    expect(c.h.audit.entries.at(-1)).toMatchObject({ tool: 'open_url', outcome: 'ok', args: { via: 'open -a' } });
  });
});

describe('desktop tools read the lock again after an approval (issue #650)', () => {
  it.each([
    ['open_app', { app: 'Steam' }],
    ['open_url', { url: 'http://neverssl.com' }],
    ['open_url', { url: 'https://www.chase.com/' }],
    ['open_url', { url: 'https://www.google.com/url?q=https://example.com/' }],
  ])('%s %j: the user approves while the Mac locks, nothing opens', async (tool, args) => {
    const mac = standardMac();
    const h = await setupDesktop({ mac });
    h.confirmer.confirm = async (p) => {
      h.confirmer.prompts.push(p);
      mac.status.locked = true;
      return 'approved';
    };
    const r = await h.call(tool, { ...args, intent });
    expect(textOf(r)).toBe(LOCKED_LINE);
    expect(h.confirmer.prompts).toHaveLength(1);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool, tab: 'desktop', outcome: 'denied', error: 'screen locked' });
    expect(mac.opens()).toEqual([]);
  });

  it('play_media: the user approves the search page while the Mac locks, nothing opens', async () => {
    const { h, mac } = await latched();
    h.gate.noteRead('https://mail.google.com/mail/u/0/#inbox');
    h.confirmer.confirm = async (p) => {
      h.confirmer.prompts.push(p);
      mac.status.locked = true;
      return 'approved';
    };
    const r = await h.call('play_media', { query: 'lofi hip hop', intent });
    // The skipped search is not an action, so this command did nothing yet.
    expect(textOf(r)).toBe(LOCKED_LINE);
    expect(h.confirmer.prompts).toHaveLength(1);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'play_media', tab: 'desktop', outcome: 'denied', error: 'screen locked' });
    expect(mac.opens()).toEqual([]);
    expect(mac.yt.calls).toEqual([]);
  });
});
