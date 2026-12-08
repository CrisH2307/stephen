import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTts, parseTtsConfig } from '../../../src/voice/tts/index.js';
import { FAKE_KEY, fakeBin, memoryVoice, sleep } from './helpers.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-tts-sentences-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function setup(fail?: (text: string) => boolean, sayCommand?: string) {
  const v = memoryVoice(fail ? { fail } : {});
  const say = fakeBin('say');
  const audioTmp = mkdtempSync(join(tmp, 'audio-'));
  const logs: string[] = [];
  const t = createTts(parseTtsConfig({}), {
    home: mkdtempSync(join(tmp, 'home-')),
    findKey: async () => ({ found: { key: FAKE_KEY, source: 'keychain', where: 'k' }, notes: [] }),
    fetch: v.fetch,
    play: v.play,
    sayCommand: sayCommand ?? say.path,
    log: (l) => logs.push(l),
    tmpRoot: audioTmp,
  });
  return { ...v, t, say, logs, audioTmp };
}

describe('a reply is spoken sentence by sentence', () => {
  it('plays the sentences in order and makes sentence n+1 while sentence n plays', async () => {
    const v = setup();
    const h = v.t.speak('One. Two! Three?');
    await v.until('make:Two!');
    expect(v.events).toEqual(['make:One.', 'play:One.', 'make:Two!']);
    v.finish('One.');
    await v.until('make:Three?');
    v.finish('Two!');
    await v.until('play:Three?');
    v.finish('Three?');
    await h.done;
    expect(v.events).toEqual(['make:One.', 'play:One.', 'make:Two!', 'end:One.', 'play:Two!', 'make:Three?', 'end:Two!', 'play:Three?', 'end:Three?']);
    expect(v.t.lastProvider).toBe('elevenlabs');
    expect(readdirSync(v.audioTmp)).toEqual([]);
  });

  it('one cancel stops the playing sentence and the rest', async () => {
    const v = setup();
    const h = v.t.speak('One. Two. Three.');
    await v.until('make:Two.');
    h.cancel();
    await h.done;
    expect(v.events.filter((e) => !e.startsWith('make:'))).toEqual(['play:One.', 'cancel:One.']);
    expect(v.events).not.toContain('make:Three.');
    expect(v.say.log()).toEqual([]);
    expect(v.logs).toEqual([]);
    expect(readdirSync(v.audioTmp)).toEqual([]);
  });

  // The temp folder races `done` only for some cancel timings, so one run of the test above rarely sees a leak.
  it('cancel at any point while the next sentence is made leaves no temp folder', async () => {
    for (let i = 0; i < 100; i++) {
      const v = setup();
      const h = v.t.speak('One. Two. Three.');
      await v.until('make:Two.');
      await sleep(i % 4);
      h.cancel();
      await h.done;
      expect(readdirSync(v.audioTmp), `run ${i}`).toEqual([]);
    }
  });

  it('a sentence that fails to play drops the one made ahead, and done waits for its temp folder', async () => {
    for (let i = 0; i < 50; i++) {
      const v = setup(undefined, join(tmp, 'no-such-say'));
      const h = v.t.speak('One. Two. Three.');
      await v.until('make:Two.');
      await sleep(i % 4);
      v.breakPlay('One.');
      await h.done;
      expect(v.events, `run ${i}`).not.toContain('play:Two.');
      expect(readdirSync(v.audioTmp), `run ${i}`).toEqual([]);
    }
  });

  it('a failure partway speaks the rest with the fallback voice, then the next reply tries ElevenLabs again', async () => {
    const v = setup((text) => text === 'Two.');
    const h = v.t.speak('One. Two. Three.');
    await v.until('make:Two.');
    v.finish('One.');
    await h.done;
    expect(v.events).toEqual(['make:One.', 'play:One.', 'make:Two.', 'end:One.']);
    expect(v.say.log().map((l) => l.stdin)).toEqual(['Two. Three.']);
    expect(v.logs).toEqual([expect.stringMatching(/^Voice output: ElevenLabs error HTTP 500 \(boom\) . using macOS say\.$/)]);
    expect(v.t.lastProvider).toBe('say');
    const again = v.t.speak('Four.');
    await v.until('play:Four.');
    v.finish('Four.');
    await again.done;
    expect(v.t.lastProvider).toBe('elevenlabs');
  });
});
