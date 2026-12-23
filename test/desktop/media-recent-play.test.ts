/**
 * Issue #775: Stephen opened a video with `open -a` (not attached, so no tab id), then could not pause it in the same
 * request. The pause result keeps today's line and adds one fixed sentence saying the music may still be playing and
 * how to stop it. Every other case keeps today's text byte for byte.
 */
import { describe, expect, it } from 'vitest';
import type { Page } from 'puppeteer-core';
import { FakePage, element } from '../server/fakes.js';
import { ioregXml, setupDesktop, textOf } from './fakes.js';

const intent = 'the user asked to play music and then stop it';
const WATCH = 'https://www.youtube.com/watch?v=BxuY9FET9Y4';
const sentence = (b: 'Google Chrome' | 'Zen') =>
  ` Stephen opened a video in ${b} earlier in this conversation, so music may still be playing. To stop it, the user can click the video or press the play/pause key on the keyboard.`;

type Setup = Awaited<ReturnType<typeof setupDesktop>>;
type Prep = (h: Setup) => void;

/** The owner's case (#775): the helper is up but finds no sound yet. */
const nothingPlaying: Prep = (h) => {
  h.mac.mediaKeyResult = { ok: false, reason: 'nothing is playing' };
};

type Opts = Parameters<typeof setupDesktop>[0];

async function harness(prep: Prep = nothingPlaying, opts: Opts = {}): Promise<Setup> {
  const h = await setupDesktop(opts);
  prep(h);
  return h;
}

/** The result of the same media_control call in a fresh process with no earlier play: today's text. */
async function baseline(args: Record<string, unknown>, prep: Prep = nothingPlaying, opts: Opts = {}): Promise<string> {
  const h = await harness(prep, opts);
  return textOf(await h.call('media_control', { intent, ...args }));
}

const lastMediaAudit = (h: Setup) => h.audit.entries.filter((e) => e.tool === 'media_control').at(-1)!;

describe('media_control pause after Stephen opened a video in the normal window (#775)', () => {
  it('Chrome: today\'s line plus the sentence, and the audit says recentPlay', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'play_media', args: { via: 'open -a' } });
    const r = await h.call('media_control', { action: 'pause', intent });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toBe((await baseline({ action: 'pause' })) + sentence('Google Chrome'));
    expect(lastMediaAudit(h)).toMatchObject({ outcome: 'error', error: 'no player to control', args: { recentPlay: true } });
  });

  it('Zen not attached: the Zen label', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', intent });
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe((await baseline({ action: 'pause' })) + sentence('Zen'));
  });

  it('YouTube Music: the same sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', service: 'youtube_music', browser: 'chrome', intent });
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe((await baseline({ action: 'pause' })) + sentence('Google Chrome'));
  });

  it('toggle stops sound too: the sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    expect(textOf(await h.call('media_control', { action: 'toggle', intent }))).toBe((await baseline({ action: 'toggle' })) + sentence('Google Chrome'));
  });

  it('the sentence never names page data: no URL, no title', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    const text = textOf(await h.call('media_control', { action: 'pause', intent }));
    expect(text).not.toContain('youtube.com');
    expect(text).not.toContain('One Call Away');
  });

  it('no new action: no extra key, no attach, no page access', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    const opens = h.mac.opens().length;
    await h.call('media_control', { action: 'pause', intent });
    expect(h.mac.mediaKeys).toEqual(['pause']);
    expect(h.mac.opens().length).toBe(opens);
    expect(h.manager.connected.chrome).toBe(false);
    expect(h.engine.find).not.toHaveBeenCalled();
  });
});

describe('#775 siblings keep today\'s text', () => {
  it('no earlier play (also: a new request is a new process, nothing remembered)', async () => {
    const h = await harness();
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
    expect(lastMediaAudit(h).args).not.toHaveProperty('recentPlay');
  });

  it('next and previous do not stop sound: no sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    expect(textOf(await h.call('media_control', { action: 'next', intent }))).toBe(await baseline({ action: 'next' }));
  });

  it('a play through an attached tab: no sentence when a later pause fails', async () => {
    const h = await harness();
    h.manager.connected.zen = true;
    await h.call('play_media', { query: 'lofi hip hop', intent });
    expect(h.mac.opens()).toEqual([]);
    h.manager.connected.zen = false;
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('a later play through an attached tab clears an earlier normal-window play', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', intent });
    h.manager.connected.zen = true;
    await h.call('play_media', { query: 'lofi hip hop', intent });
    h.manager.connected.zen = false;
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('a denied play (blocked site): no sentence', async () => {
    const blocked: Opts = { overrides: { safety: { blockedDomains: ['youtube.com'] } } };
    const h = await harness(nothingPlaying, blocked);
    expect((await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent })).isError).toBe(true);
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }, nothingPlaying, blocked));
  });

  it('a failed play (open -a failed): no sentence', async () => {
    const h = await harness();
    h.mac.openFails = 'LSOpenURLsWithRole() failed';
    expect((await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent })).isError).toBe(true);
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('open_url of a YouTube video is not Stephen starting music: no sentence', async () => {
    const h = await harness();
    await h.call('open_url', { url: WATCH, browser: 'chrome', intent });
    expect(h.mac.opens().length).toBe(1);
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('a named player: no sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    expect(textOf(await h.call('media_control', { action: 'pause', player: 'Spotify', intent }))).toBe(await baseline({ action: 'pause', player: 'Spotify' }));
  });

  it('Spotify playing: paused as today, and a later failed pause has no sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    h.mac.players.Spotify = { running: true, state: 'playing' };
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe('Spotify: pause done (now paused).');
    const again = textOf(await h.call('media_control', { action: 'pause', intent }));
    expect(again).not.toContain('Stephen opened a video');
    expect(again).toMatch(/^Nothing done: /);
  });

  it('after a pause that worked (the key), a second pause that fails has no sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    h.mac.mediaKeyResult = { ok: true };
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toMatch(/^Pressed the Mac's play\/pause media key/);
    h.mac.mediaKeyResult = { ok: false, reason: 'nothing is playing' };
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('after a pause that worked on a tab, a second pause that fails has no sentence', async () => {
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    h.manager.connected.zen = true;
    h.manager.addPage('z9', new FakePage(WATCH));
    let state = 'playing';
    h.engine.find.mockImplementation(async (_p: Page, tab: string, q: string) =>
      q === 'pause' && state === 'playing' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Pause', context: '' }] : q === 'play' && state === 'paused' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Play', context: '' }] : [],
    );
    h.engine.describe.mockImplementation(async (_p: Page, ref: string) => element(ref, { name: state === 'playing' ? 'Pause' : 'Play', text: '' }));
    h.engine.click.mockImplementation(async () => void (state = 'paused'));
    h.engine.pressKey.mockImplementation(async () => void (state = 'paused'));
    const first = await h.call('media_control', { action: 'pause', intent });
    expect(state).toBe('paused');
    expect(first.isError).toBeFalsy();
    h.manager.connected.zen = false;
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(await baseline({ action: 'pause' }));
  });

  it('a locked Mac: refused before any branch, no sentence', async () => {
    const lock: Prep = (h) => {
      nothingPlaying(h);
      h.mac.status.locked = true;
      h.mac.ioreg = ioregXml({ locked: true });
    };
    const h = await harness();
    await h.call('play_media', { query: 'lofi hip hop', browser: 'chrome', intent });
    lock(h);
    const text = textOf(await h.call('media_control', { action: 'pause', intent }));
    expect(text).toBe(await baseline({ action: 'pause' }, lock));
    expect(text).not.toContain('Stephen opened a video');
    expect(h.mac.mediaKeys).toEqual([]);
  });
});
