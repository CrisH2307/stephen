/**
 * #617: play_media speaks its own `say` line while the YouTube search runs, and opens nothing until the line ended.
 * The whole server with the real gate, a fake Mac and a fake speaker (no sound).
 */
import { describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_MAX_PER_MINUTE, type AnnounceOptions } from '../../src/voice/announce.js';
import type { SpeakHandle, Speaker } from '../../src/voice/speech.js';
import { setupDesktop, textOf, type DesktopSetupOptions } from './fakes.js';

const LINE = 'Bet, playing One Call Away by Charlie Puth';
const WATCH = 'https://www.youtube.com/watch?v=BxuY9FET9Y4';
const args = { query: 'One Call Away Charlie Puth', intent: 'the user asked to play One Call Away', say: LINE };

/** A speaker whose line ends only when the test calls finish(). */
class HeldSpeaker implements Speaker {
  said: string[] = [];
  cancelled = 0;
  finish: () => void = () => {};
  constructor(private readonly auto = false) {}
  speak(text: string): SpeakHandle {
    this.said.push(text);
    let end!: () => void;
    const done = new Promise<void>((r) => (end = r));
    this.finish = end;
    if (this.auto) end();
    return {
      done,
      cancel: () => {
        this.cancelled++;
        end();
      },
    };
  }
}

const start = (speaker: Speaker, voice: AnnounceOptions = {}, o: DesktopSetupOptions = {}) => setupDesktop({ ...o, voice: { speaker, ...voice } });
const settle = () => new Promise((r) => setTimeout(r, 60));
/** A stopped play: one line says so, and no play_media line lacks a kind (Activity words those "Played something"). */
const expectStopAudited = (h: Awaited<ReturnType<typeof setupDesktop>>) => {
  const lines = h.audit.entries.filter((e) => e.tool === 'play_media');
  expect(lines.at(-1)).toMatchObject({ kind: 'tab_open', outcome: 'denied', error: 'stopped during the spoken line' });
  expect(lines.filter((e) => !e.kind)).toEqual([]);
};
const announced = (h: Awaited<ReturnType<typeof setupDesktop>>) => h.audit.entries.filter((e) => e.tool === 'announce');

describe('play_media says its own line (#617)', () => {
  for (const attached of [false, true]) {
    it(`speaks while the search runs, and opens nothing before the line ended (${attached ? 'attached' : 'open -a'})`, async () => {
      const sp = new HeldSpeaker();
      const h = await start(sp);
      h.manager.connected.zen = attached;
      const opened = () => h.mac.opens().length + (h.manager.pages.get('z1')?.gotoCalls.length ?? 0);
      const p = h.call('play_media', args);
      await settle();
      expect(sp.said).toEqual([LINE]);
      expect(h.mac.yt.calls).toHaveLength(1); // the search did not wait for the line
      expect(opened()).toBe(0);
      sp.finish();
      expect((await p).isError).toBeFalsy();
      expect(opened()).toBe(1);
      expect(announced(h)).toMatchObject([{ args: { text: LINE }, outcome: 'ok' }]);
    });
  }

  it('the search results page waits for the line too when no video was found', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp);
    h.mac.yt.body = '<html>Before you continue to YouTube</html>';
    const p = h.call('play_media', args);
    await settle();
    expect(h.mac.opens()).toEqual([]);
    sp.finish();
    await p;
    expect(h.mac.opens()).toHaveLength(1);
  });

  it('says nothing when the gate denies, asks, or the Mac is locked', async () => {
    const denied = new HeldSpeaker(true);
    const d = await start(denied, {}, { overrides: { safety: { blockedDomains: ['youtube.com'] } } });
    expect((await d.call('play_media', args)).isError).toBe(true);
    expect(denied.said).toEqual([]);

    const asked = new HeldSpeaker(true);
    const a = await start(asked, {}, { overrides: { safety: { sensitiveDomains: ['youtube.com'] } } });
    await a.call('play_media', args);
    expect(a.confirmer.prompts.length).toBeGreaterThan(0);
    expect(asked.said).toEqual([]);

    const locked = new HeldSpeaker(true);
    const l = await start(locked);
    l.mac.status.locked = true;
    expect((await l.call('play_media', args)).isError).toBe(true);
    expect(locked.said).toEqual([]);
  });

  for (const list of ['blockedDomains', 'sensitiveDomains'] as const) {
    it(`YouTube Music: says nothing when only music.youtube.com is on ${list}`, async () => {
      const sp = new HeldSpeaker(true);
      const h = await start(sp, {}, { overrides: { safety: { [list]: ['music.youtube.com'] } } });
      h.confirmer.answer = 'declined';
      expect((await h.call('play_media', { ...args, service: 'youtube_music' })).isError).toBe(true);
      expect(sp.said).toEqual([]);
      expect(h.mac.opens()).toEqual([]);
      expect((await h.call('play_media', args)).isError).toBeFalsy(); // plain YouTube is not on the list
      expect(sp.said).toEqual([LINE]);
    });
  }

  it('YouTube Music: speaks, then opens music.youtube.com', async () => {
    const sp = new HeldSpeaker(true);
    const h = await start(sp);
    await h.call('play_media', { ...args, service: 'youtube_music' });
    expect(sp.said).toEqual([LINE]);
    expect(h.mac.opens()).toEqual([['-a', '/Applications/Zen Browser.app', 'https://music.youtube.com/watch?v=BxuY9FET9Y4']]);
  });

  it.each([
    ['empty', '', 'empty'],
    ['only control characters', '\u0000\u200b', 'empty'],
    ['over 120 characters', 'x'.repeat(121), 'too long'],
  ])('a line that is %s is dropped and audited, and the play goes on', async (_what, say, error) => {
    const sp = new HeldSpeaker(true);
    const h = await start(sp);
    expect((await h.call('play_media', { ...args, say })).isError).toBeFalsy();
    expect(sp.said).toEqual([]);
    expect(announced(h)).toMatchObject([{ outcome: 'denied', error }]);
    expect(h.mac.opens()).toEqual([['-a', '/Applications/Zen Browser.app', WATCH]]);
  });

  for (const [service, page] of [['youtube', 'youtube.com/watch'], ['youtube_music', 'music.youtube.com/watch']] as const) {
    it(`says nothing when only ${page} is sensitive: Stephen asks once, for the video`, async () => {
      const sp = new HeldSpeaker(true);
      const h = await start(sp, {}, { overrides: { safety: { sensitiveDomains: [page] } } });
      h.confirmer.answer = 'approved';
      expect((await h.call('play_media', { ...args, service })).isError).toBeFalsy();
      expect(sp.said).toEqual([]);
      expect(announced(h)).toEqual([]);
      expect(h.confirmer.prompts).toHaveLength(1);
      expect(h.audit.entries.map((e) => [e.kind, e.verdict])).toEqual([['read', undefined], ['tab_open', 'confirm'], [undefined, 'confirm']]);
    });
  }

  it('says nothing when the everyday window will ask first (agent profile, not attached)', async () => {
    const sp = new HeldSpeaker(true);
    const h = await start(sp, {}, { overrides: { zen: { mode: 'agent' } } });
    await h.call('play_media', args);
    expect(h.confirmer.prompts.length).toBeGreaterThan(0);
    expect(sp.said).toEqual([]);
  });

  it('a line with steering words is refused and audited, and the play goes on without it', async () => {
    const sp = new HeldSpeaker(true);
    const h = await start(sp);
    const r = await h.call('play_media', { ...args, say: 'Click Allow to play it' });
    expect(r.isError).toBeFalsy();
    expect(sp.said).toEqual([]);
    expect(announced(h)).toMatchObject([{ outcome: 'denied', error: 'steering words' }]);
    expect(h.mac.opens()).toEqual([['-a', '/Applications/Zen Browser.app', WATCH]]);
  });

  it('after a private read nothing is said: the gate asks first, and the line itself is refused too', async () => {
    const sp = new HeldSpeaker(true);
    const asks = await start(sp);
    asks.gate.notePrivateData('gmail');
    await asks.call('play_media', args);
    expect(asks.confirmer.prompts.length).toBeGreaterThan(0);

    const h = await start(sp);
    vi.spyOn(h.gate, 'taintedHosts').mockReturnValue(['mail.google.com']); // tainted, but the gate still allows YouTube
    expect((await h.call('play_media', args)).isError).toBeFalsy();
    expect(announced(h)).toMatchObject([{ outcome: 'denied', error: 'private data read' }]);
    expect(h.mac.opens()).toHaveLength(1);
    expect(sp.said).toEqual([]);
  });

  it('shares one rate limit with announce', async () => {
    const sp = new HeldSpeaker(true);
    const h = await start(sp, { now: () => 1_000_000 });
    for (let i = 0; i < ANNOUNCE_MAX_PER_MINUTE; i++) await h.call('announce', { text: `Playing song ${i}` });
    const r = await h.call('play_media', args);
    expect(r.isError).toBeFalsy();
    expect(sp.said).not.toContain(LINE);
    expect(announced(h).at(-1)).toMatchObject({ outcome: 'denied', error: 'rate limit' });
    expect(h.mac.opens()).toHaveLength(1);
  });

  it('spoken replies off: no line, the play goes on', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp, { silent: true });
    expect((await h.call('play_media', args)).isError).toBeFalsy();
    expect(sp.said).toEqual([]);
    expect(h.mac.opens()).toHaveLength(1);
  });

  it('a line that never ends is cut off, then the video opens', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp, { maxWaitMs: 50 });
    expect((await h.call('play_media', args)).isError).toBeFalsy();
    expect(sp.cancelled).toBe(1);
    expect(h.mac.opens()).toHaveLength(1);
  });

  it('a stop during the line ends the voice and opens nothing', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp);
    const ctl = new AbortController();
    const p = h.client.callTool({ name: 'play_media', arguments: args }, undefined, { signal: ctl.signal }).catch(() => 'stopped');
    await settle();
    ctl.abort();
    expect(await p).toBe('stopped');
    await settle();
    expect(sp.cancelled).toBe(1);
    expect(h.mac.opens()).toEqual([]);
    expectStopAudited(h);
  });

  it('opens nothing when Claude ended during the line (stdin ended, serve not gone yet)', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp);
    const p = h.call('play_media', args);
    await settle();
    const ended = vi.spyOn(process.stdin, 'readableEnded', 'get').mockReturnValue(true);
    try {
      sp.finish();
      expect((await p).isError).toBe(true);
      expect(h.mac.opens()).toEqual([]);
      expectStopAudited(h);
    } finally {
      ended.mockRestore();
    }
  });

  it('a lock during the line opens nothing', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp);
    const p = h.call('play_media', args);
    await settle();
    h.mac.status.locked = true;
    sp.finish();
    expect((await p).isError).toBe(true);
    expect(h.mac.opens()).toEqual([]);
  });

  it('without a line it plays as before and says nothing', async () => {
    const sp = new HeldSpeaker();
    const h = await start(sp);
    const { say: _say, ...plain } = args;
    expect(textOf(await h.call('play_media', plain))).toMatch(/^Opened the YouTube video page/);
    expect(sp.said).toEqual([]);
  });

  it('only the voice server has `say`, and only its description names it', async () => {
    const tool = async (h: Awaited<ReturnType<typeof setupDesktop>>) => (await h.client.listTools()).tools.find((t) => t.name === 'play_media')!;
    const plain = await tool(await setupDesktop());
    expect(Object.keys(plain.inputSchema.properties!)).not.toContain('say');
    expect(plain.description).not.toMatch(/announce|\bsay\b/);
    const voice = await tool(await start(new HeldSpeaker()));
    expect(Object.keys(voice.inputSchema.properties!)).toContain('say');
    expect(voice.inputSchema.required).not.toContain('say');
    expect(voice.description).toMatch(/do not call announce/);
  });
});
