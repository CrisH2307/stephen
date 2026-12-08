import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTts, parseTtsConfig } from '../../../src/voice/tts/index.js';
import { FAKE_KEY, fakeBin, memoryVoice } from './helpers.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** The temp file of one watched sentence. `write` and `remove` hold that step until resolved. */
function tempFile() {
  return { write: deferred(), writing: deferred(), written: deferred(), remove: deferred(), removed: deferred() };
}
const watched = vi.hoisted(() => new Map<string, ReturnType<typeof tempFile>>());
const watch = (sentence: string) => {
  const f = tempFile();
  watched.set(sentence, f);
  return f;
};

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    writeFile: async (...args: Parameters<typeof real.writeFile>) => {
      const f = watched.get(Buffer.from(args[1] as Uint8Array).subarray(3).toString());
      f?.writing.resolve();
      await f?.write.promise;
      await real.writeFile(...args);
      f?.written.resolve();
    },
    rm: async (...args: Parameters<typeof real.rm>) => {
      let f: ReturnType<typeof tempFile> | undefined;
      try {
        f = watched.get(readFileSync(join(String(args[0]), 'speech.mp3')).subarray(3).toString());
      } catch {
        /* not a sentence folder */
      }
      await f?.remove.promise;
      await real.rm(...args);
      f?.removed.resolve();
    },
  };
});
beforeEach(() => watched.clear());

/** True once `done` resolved, looked at after every promise already due has run. */
function ended(done: Promise<void>) {
  let yes = false;
  void done.then(() => (yes = true));
  return async () => {
    await new Promise(setImmediate);
    return yes;
  };
}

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

describe('done resolves only after every temp folder is gone', () => {
  // `betweenSentences`: One. has finished but Two. has not started.
  it.each([{ betweenSentences: false }, { betweenSentences: true }])('cancel with the next sentence ready (%o)', async ({ betweenSentences }) => {
    const v = setup();
    const one = watch('One.');
    const two = watch('Two.');
    one.write.resolve();
    one.remove.resolve();
    two.write.resolve();
    const h = v.t.speak('One. Two. Three.');
    await v.until('play:One.');
    await two.written.promise;
    if (betweenSentences) v.finish('One.');
    h.cancel();
    const isDone = ended(h.done);
    await one.removed.promise;
    expect(await isDone()).toBe(false);
    two.remove.resolve();
    await h.done;
    expect(v.events).not.toContain('play:Two.');
    expect(readdirSync(v.audioTmp)).toEqual([]);
  });

  it('cancel while the next sentence is being written', async () => {
    const v = setup();
    const one = watch('One.');
    const two = watch('Two.');
    one.write.resolve();
    one.remove.resolve();
    two.remove.resolve();
    const h = v.t.speak('One. Two. Three.');
    await v.until('play:One.');
    await two.writing.promise;
    h.cancel();
    const isDone = ended(h.done);
    await one.removed.promise;
    expect(await isDone()).toBe(false);
    two.write.resolve();
    await h.done;
    expect(readdirSync(v.audioTmp)).toEqual([]);
  });

  it.each([{ thenCancel: false }, { thenCancel: true }])('a sentence that fails to play drops the one made ahead (%o)', async ({ thenCancel }) => {
    const v = setup(undefined, join(tmp, 'no-such-say'));
    const one = watch('One.');
    const two = watch('Two.');
    one.write.resolve();
    one.remove.resolve();
    two.write.resolve();
    const h = v.t.speak('One. Two. Three.');
    await v.until('play:One.');
    await two.written.promise;
    v.breakPlay('One.');
    const isDone = ended(h.done);
    // The second line is the fallback giving up: nothing is left to speak.
    await vi.waitFor(() => expect(v.logs).toHaveLength(2));
    if (thenCancel) h.cancel();
    expect(await isDone()).toBe(false);
    two.remove.resolve();
    await h.done;
    expect(v.events).not.toContain('play:Two.');
    expect(readdirSync(v.audioTmp)).toEqual([]);
  });
});
