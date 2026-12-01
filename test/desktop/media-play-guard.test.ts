/**
 * R45: the Mac has one play/pause toggle key, so "play" must never pause what is already playing. media_control's
 * key fallback goes through the real HelperBridge (src/voice/helper-link.ts) with a fake helper, so these tests see
 * every `media_key` that would reach the Mac.
 */
import type { Page } from 'puppeteer-core';
import { describe, expect, it } from 'vitest';
import { CANNOT_TELL, HelperBridge, MAKING_SOUND } from '../../src/voice/helper-link.js';
import { element, FakePage } from '../server/fakes.js';
import { FakeHelper } from '../voice/fakes.js';
import { setupDesktop, standardMac, textOf } from './fakes.js';

const intent = 'the user asked to play the music';
const PRESSED = "Pressed the Mac's play/pause media key (the app playing sound reacts: Zen, YouTube, Spotify or Music).";

/** media_control with no media tab, its key fallback wired to a HelperBridge over a fake helper. */
async function keyPath(audio: 'on' | 'silent' | 'no answer' | 'stale silent') {
  const fake = new FakeHelper();
  const bridge = new HelperBridge(fake);
  if (audio === 'stale silent') fake.emit({ type: 'audio', playing: false, at: Date.now() });
  fake.playing = audio === 'on' || audio === 'stale silent';
  fake.answerQueries = audio === 'on' || audio === 'silent';
  const mac = standardMac();
  const base = mac.deps.bind(mac);
  mac.deps = () => ({ ...base(), mediaKey: (a) => bridge.media(a) });
  const h = await setupDesktop({ mac });
  h.manager.addPage('z1', new FakePage('https://www.google.com/'));
  const keys = () => fake.sent.filter((c) => c.type === 'media_key');
  return { ...h, fake, bridge, keys };
}

describe('media_control play on the Mac key (R45)', () => {
  it('sound on: no key, a plain result', async () => {
    const h = await keyPath('on');
    const r = await h.call('media_control', { action: 'play', intent });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toBe(MAKING_SOUND);
    expect(h.keys()).toEqual([]);
  });

  it('silent: one play_pause key, as before', async () => {
    const h = await keyPath('silent');
    expect(textOf(await h.call('media_control', { action: 'play', intent }))).toBe(PRESSED);
    expect(h.keys()).toEqual([{ type: 'media_key', key: 'play_pause' }]);
  });

  it('unknown (the helper does not answer the sound query): no key, the "could not tell" result', async () => {
    const h = await keyPath('no answer');
    const r = await h.call('media_control', { action: 'play', intent });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toBe(CANNOT_TELL);
    expect(h.keys()).toEqual([]);
  });

  it('a stale "silent" value is not trusted when the query times out', async () => {
    const h = await keyPath('stale silent');
    expect(h.bridge.audioPlaying).toBe(false);
    expect(textOf(await h.call('media_control', { action: 'play', intent }))).toBe(CANNOT_TELL);
    expect(h.keys()).toEqual([]);
  });

  it('helper not connected keeps the reason that says what to fix', async () => {
    const h = await keyPath('on');
    h.fake.setConnected(false);
    const r = await h.call('media_control', { action: 'play', intent });
    expect(textOf(r)).toContain("the media key didn't work either (Stephen Helper isn't connected)");
    expect(h.keys()).toEqual([]);
  });

  it('records the refusal as an ok audit line that says nothing was pressed', async () => {
    const h = await keyPath('on');
    await h.call('media_control', { action: 'play', intent });
    const last = h.audit.entries.filter((e) => e.tool === 'media_control').at(-1)!;
    expect([last.outcome, last.args]).toEqual(['ok', { action: 'play', via: 'media_key', pressed: false }]);
  });

  it('a phone-style serve (no one to confirm) refuses the same way, with no prompt', async () => {
    const h = await keyPath('on');
    h.confirmer.answer = 'unavailable';
    expect(textOf(await h.call('media_control', { action: 'play', intent }))).toBe(MAKING_SOUND);
    expect(h.keys()).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });
});

describe('media_control siblings the play guard must not change (R45)', () => {
  it('pause while silent or unknown: no key (the existing guard)', async () => {
    for (const audio of ['silent', 'no answer'] as const) {
      const h = await keyPath(audio);
      expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toContain("the media key didn't work either (nothing is playing)");
      expect(h.keys()).toEqual([]);
    }
  });

  it('known limit: pause with a paused YouTube tab while sound is on elsewhere sends the key once', async () => {
    const h = await keyPath('on');
    h.manager.addPage('z2', new FakePage('https://www.youtube.com/watch?v=BxuY9FET9Y4'));
    h.engine.find.mockImplementation(async (_p: Page, tab: string, q: string) => (q === 'play' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Play', context: '' }] : []));
    h.engine.describe.mockImplementation(async (_p: Page, ref: string) => element(ref, { name: 'Play', text: '' }));
    expect(textOf(await h.call('media_control', { action: 'pause', intent }))).toBe(PRESSED);
    expect(h.keys()).toEqual([{ type: 'media_key', key: 'play_pause' }]);
  });

  it('toggle: one key whatever the sound (the person asked to toggle)', async () => {
    for (const audio of ['on', 'silent', 'no answer'] as const) {
      const h = await keyPath(audio);
      expect(textOf(await h.call('media_control', { action: 'toggle', intent }))).toBe(PRESSED);
      expect(h.keys()).toEqual([{ type: 'media_key', key: 'play_pause' }]);
    }
  });

  it('next and previous: the key, even while sound is on', async () => {
    const h = await keyPath('on');
    await h.call('media_control', { action: 'next', intent });
    await h.call('media_control', { action: 'previous', intent });
    expect(h.keys()).toEqual([{ type: 'media_key', key: 'next' }, { type: 'media_key', key: 'previous' }]);
  });

  it('Spotify running and paused is picked for play before the key, even while sound is on', async () => {
    const h = await keyPath('on');
    h.mac.players.Spotify = { running: true, state: 'paused' };
    expect(textOf(await h.call('media_control', { action: 'play', intent }))).toBe('Spotify: play done (now playing).');
    expect(h.keys()).toEqual([]);
  });

  it('a named player never reaches the guard or the key', async () => {
    const h = await keyPath('on');
    h.mac.players.Music = { running: true, state: 'paused' };
    expect(textOf(await h.call('media_control', { action: 'play', player: 'Music', intent }))).toBe('Apple Music: play done (now playing).');
    expect(h.fake.sent.filter((c) => c.type === 'media_key' || c.type === 'query_audio').length).toBe(1); // the bridge's own first query only
  });

  it('a tab that handled play never reaches the key', async () => {
    const h = await keyPath('on');
    h.manager.addPage('z2', new FakePage('https://music.youtube.com/watch?v=BxuY9FET9Y4'));
    let state = 'paused';
    h.engine.find.mockImplementation(async (_p: Page, tab: string, q: string) =>
      q === 'play' && state === 'paused' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Play', context: '' }] : q === 'pause' && state === 'playing' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Pause', context: '' }] : [],
    );
    h.engine.describe.mockImplementation(async (_p: Page, ref: string) => element(ref, { name: 'Play', text: '' }));
    h.engine.click.mockImplementation(async () => void (state = 'playing'));
    expect(textOf(await h.call('media_control', { action: 'play', intent }))).toContain('YouTube Music');
    expect(h.keys()).toEqual([]);
  });

  it('the description tells the model never to retry with toggle', async () => {
    const h = await setupDesktop();
    const t = (await h.client.listTools()).tools.find((x) => x.name === 'media_control')!;
    expect(t.description).toContain('Use toggle only when the user asks to toggle. Never call toggle to retry a play or pause.');
  });
});
