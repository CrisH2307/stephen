import { describe, expect, it } from 'vitest';
import { MicrophoneSource } from '../../src/voice/audio.js';
import { Assistant } from '../../src/voice/assistant.js';
import { HelperBridge } from '../../src/voice/helper-link.js';
import { Listener } from '../../src/voice/listener.js';
import { FakeHelper, FakeRunner, FakeTranscriber, FakeVad, FRAME, ScriptedSpotter } from './fakes.js';
import { RecordingChimes, RecordingSpeaker, waitFor } from './helpers.js';

const READ_ERROR = 'PvRecorder failed to read audio data frame.';

/** A fake PvRecorder class. `plan` says, read by read across every recorder, whether that read fails. */
function fakeRecorder(plan: { failReads?: (n: number) => boolean; failOpen?: (n: number) => boolean; frame?: (n: number) => number } = {}) {
  const s = { opened: [] as number[], released: 0, reads: 0, opens: 0 };
  class Rec {
    readonly sampleRate = 16000;
    constructor(_len: number, idx = -1) {
      if (plan.failOpen?.(s.opens++)) throw new Error('PvRecorder failed to initialize.');
      s.opened.push(idx);
    }
    start() {}
    stop() {}
    release() {
      s.released++;
    }
    getSelectedDevice() {
      return 'fake mic';
    }
    async read() {
      const n = s.reads++;
      await new Promise((r) => setImmediate(r));
      if (plan.failReads?.(n)) throw new Error(READ_ERROR);
      return new Int16Array(FRAME).fill(plan.frame?.(n) ?? 100);
    }
    static getAvailableDevices() {
      return ['fake mic'];
    }
  }
  return { s, load: () => Rec };
}

function mic(f: ReturnType<typeof fakeRecorder>, o: { waitsMs?: number[]; now?: () => number; device?: () => number; silent?: () => void } = {}) {
  const lines: string[] = [];
  const src = new MicrophoneSource(o.device ?? (() => -1), o.silent ?? (() => {}), f.load, {
    waitsMs: o.waitsMs ?? [1, 1, 1, 1],
    onRetry: (l) => lines.push(l),
    ...(o.now ? { now: o.now } : {}),
  });
  return { src, lines };
}

describe('MicrophoneSource: comes back after a microphone error (#790)', () => {
  it('a read that fails 3 times and then works returns a frame, with one line per try', async () => {
    const f = fakeRecorder({ failReads: (n) => n < 3 });
    let silent = 0;
    const { src, lines } = mic(f, { silent: () => silent++ });
    await src.start();
    const frame = await src.read();
    expect(frame).toHaveLength(FRAME);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(`Microphone stopped: ${READ_ERROR} Trying again in 0.001 s.`);
    expect(f.s.opened).toHaveLength(4);
    expect(f.s.released).toBe(3);
    for (let i = 0; i < 120; i++) await src.read();
    expect(silent).toBe(0);
    await src.stop();
    expect(f.s.released).toBe(4);
  });

  it('a read that never comes back throws after the last wait, so the listener exits as before', async () => {
    const f = fakeRecorder({ failReads: () => true });
    const { src, lines } = mic(f);
    await src.start();
    await expect(src.read()).rejects.toThrow(READ_ERROR);
    expect(lines).toHaveLength(4);
    await src.stop(); // the listener's own finally
    expect(f.s.released).toBe(f.s.opened.length);
  });

  it('a failure to open at start still throws at once, with no retry', async () => {
    const f = fakeRecorder({ failOpen: () => true });
    const { src, lines } = mic(f);
    await expect(src.start()).rejects.toThrow('PvRecorder failed to initialize.');
    expect(lines).toEqual([]);
  });

  it('a failure to open again counts as a try and the next wait follows', async () => {
    const f = fakeRecorder({ failReads: (n) => n === 0, failOpen: (n) => n === 1 });
    const { src, lines } = mic(f);
    await src.start();
    expect(await src.read()).toHaveLength(FRAME);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('Microphone stopped: PvRecorder failed to initialize. Trying again in 0.001 s.');
  });

  it('an open error that is not the library\'s own names nothing private', async () => {
    let n = 0;
    const f = fakeRecorder({ failReads: (r) => r === 0 });
    const device = () => {
      if (n++ === 1) throw new Error('No input device matching "My Private Mic".');
      return -1;
    };
    const { src, lines } = mic(f, { device });
    await src.start();
    expect(await src.read()).toHaveLength(FRAME);
    expect(lines.join('\n')).not.toContain('Private');
  });

  it('stop during a wait returns null at once and opens nothing new', async () => {
    const f = fakeRecorder({ failReads: () => true });
    const { src } = mic(f, { waitsMs: [60_000] });
    await src.start();
    const reading = src.read();
    await new Promise((r) => setTimeout(r, 20));
    await src.stop();
    expect(await reading).toBeNull(); // a 60 s wait that stop did not end would time the test out
    expect(f.s.opened).toHaveLength(1);
    expect(f.s.released).toBe(1);
  });

  it('the device is resolved again on each open', async () => {
    const f = fakeRecorder({ failReads: (n) => n === 0 });
    let i = 0;
    const { src } = mic(f, { device: () => [2, 5][i++] ?? 5 });
    await src.start();
    await src.read();
    expect(f.s.opened).toEqual([2, 5]);
  });

  it('a Mac sleep during a wait starts the count again, and every try still waits', async () => {
    let clock = 0;
    const f = fakeRecorder({ failReads: (n) => n < 10 });
    const { src, lines } = mic(f, { waitsMs: [5, 5], now: () => (clock += 600_000) });
    await src.start();
    expect(await src.read()).toHaveLength(FRAME);
    expect(lines).toHaveLength(10);
    expect(f.s.opened).toHaveLength(11); // one open per wake, no tight loop
  });

  it('a microphone that gives one good frame and fails again still gives up after the last wait', async () => {
    const f = fakeRecorder({ failReads: (n) => n % 2 === 0 });
    const { src, lines } = mic(f);
    await src.start();
    let thrown: unknown = null;
    for (let i = 0; i < 20 && !thrown; i++) await src.read().catch((e: unknown) => (thrown = e));
    expect(String(thrown)).toContain(READ_ERROR);
    expect(lines).toHaveLength(4);
  });

  it('a run of good frames after a reopen starts the count again', async () => {
    const f = fakeRecorder({ failReads: (n) => n < 4 || n === 204 });
    const { src, lines } = mic(f);
    await src.start();
    for (let i = 0; i < 202; i++) expect(await src.read()).toHaveLength(FRAME);
    expect(lines).toHaveLength(5);
  });
});

describe('Listener with a microphone that fails for a moment (#790)', () => {
  it('keeps listening and still runs a command after the gap', async () => {
    // The first two reads fail; then 40 silent frames, 30 speech, then silence until the test asks it to exit.
    const pattern = '.'.repeat(40) + 's'.repeat(30);
    const f = fakeRecorder({ failReads: (n) => n < 2, frame: (n) => (pattern[n - 2] === 's' ? 16384 : 1) });
    const { src, lines: micLines } = mic(f, { waitsMs: [1, 1] });
    const runner = new FakeRunner();
    const chimes = new RecordingChimes();
    const lines: string[] = [];
    const assistant = new Assistant({ runner, speaker: new RecordingSpeaker(0), chimes, speak: true, status: (l) => lines.push(l) });
    const listener = new Listener(
      { wakePhrase: 'hey stephen', silenceSec: 0.8, maxCommandSec: 12, noSpeechTimeoutSec: 5, verifyWake: true, once: false },
      { source: src, spotter: new ScriptedSpotter({ 43: 'WAKE' }), vad: new FakeVad(), transcriber: new FakeTranscriber(['Hey Stephen, open YouTube.']), assistant, chimes, status: (l) => lines.push(l) },
    );
    const run = listener.run();
    await waitFor(() => runner.prompts.length === 1 && !assistant.busy, 10_000, 'the command');
    listener.requestExit();
    expect(await run).toBe(0);
    expect(micLines).toHaveLength(2);
    expect(runner.prompts).toEqual(['open youtube']);
  });
});

describe('the menu and the window say when the microphone is gone (#799)', () => {
  /** A listener on a fake recorder: `gone` makes every read and open fail. `states` is what app.sock gets, the helper's own are `fake.states`. */
  function rig(waitsMs: number[], say: { frame?: number; texts?: string[] } = {}) {
    const at = { gone: false };
    const f = fakeRecorder({ failReads: () => at.gone, failOpen: () => at.gone, frame: () => say.frame ?? 1 });
    const runner = new FakeRunner();
    const fake = new FakeHelper();
    const states: string[] = [];
    const chimes = new RecordingChimes();
    const lines: string[] = [];
    const status = (l: string) => lines.push(l);
    let listener: Listener | null = null;
    const source = new MicrophoneSource(() => -1, () => {}, f.load, { waitsMs, onMic: (on) => listener?.setMic(on) });
    listener = new Listener(
      { wakePhrase: 'hey stephen', silenceSec: 0.8, maxCommandSec: 12, noSpeechTimeoutSec: 5, verifyWake: true, once: false, pttMaxHoldMs: 3_600_000 },
      {
        source, spotter: new ScriptedSpotter({}), vad: new FakeVad(), transcriber: new FakeTranscriber(say.texts ?? []), chimes, status,
        assistant: new Assistant({ runner, speaker: new RecordingSpeaker(0), chimes, speak: true, status }),
        helper: new HelperBridge(fake), onState: (s) => states.push(s),
      },
    );
    return { at, rec: f.s, runner, fake, states, chimes, lines, listener };
  }
  const retries = Array<number>(2000).fill(2);
  const last = (r: ReturnType<typeof rig>, want: string) => waitFor(() => r.fake.states.at(-1) === want && r.states.at(-1) === want, 5000, want);

  it('an ordinary start and stop never say it', async () => {
    const r = rig(retries);
    const run = r.listener.run();
    await last(r, 'listening');
    r.listener.requestExit();
    await run;
    expect(r.fake.states).toEqual(['listening', 'idle']);
    expect(r.states).toEqual(['listening', 'idle']);
  });

  it('says it once during the gap and goes back to listening by itself', async () => {
    const r = rig(retries);
    const run = r.listener.run();
    await last(r, 'listening');
    r.at.gone = true;
    await last(r, 'mic_off');
    expect(r.listener.micOn).toBe(false);
    r.at.gone = false;
    await last(r, 'listening');
    expect(r.listener.micOn).toBe(true);
    r.listener.requestExit();
    await run;
    expect(r.fake.states).toEqual(['listening', 'mic_off', 'listening', 'idle']);
  });

  it('F5 during the gap does not claim to record, until the microphone is back', async () => {
    const r = rig(retries);
    const run = r.listener.run();
    await last(r, 'listening');
    r.at.gone = true;
    await last(r, 'mic_off');
    r.fake.emit({ type: 'ptt_down', at: Date.now() });
    expect(r.fake.states.at(-1)).toBe('mic_off');
    expect(r.states).not.toContain('recording');
    expect(r.chimes.played).toEqual([]);
    expect(r.lines.at(-1)).toBe('The microphone is off. Trying to get it back…');
    r.at.gone = false;
    await last(r, 'recording');
    r.fake.emit({ type: 'ptt_up', at: Date.now(), heldMs: 10 });
    await last(r, 'listening');
    r.listener.requestExit();
    await run;
  });

  it('words said before the gap are sent when the press ends in the gap', async () => {
    const r = rig(retries, { frame: 16384, texts: ['Open YouTube.'] });
    const run = r.listener.run();
    await last(r, 'listening');
    r.fake.emit({ type: 'ptt_down', at: Date.now() });
    const before = r.rec.reads;
    await waitFor(() => r.rec.reads > before + 5, 5000, 'some words');
    r.at.gone = true;
    await last(r, 'mic_off');
    r.fake.emit({ type: 'ptt_up', at: Date.now(), heldMs: 900 });
    await waitFor(() => r.runner.prompts.length === 1, 5000, 'the command');
    expect(r.runner.prompts).toEqual(['open youtube']);
    await last(r, 'mic_off');
    r.listener.requestExit();
    await run;
  });

  it('a running command keeps Working; the word comes when it ends', async () => {
    const r = rig(retries);
    const run = r.listener.run();
    await last(r, 'listening');
    let end = () => {};
    void r.listener.submit(() => new Promise((res) => (end = () => res({} as never))));
    r.at.gone = true;
    await waitFor(() => !r.listener.micOn, 5000, 'the gap');
    expect(r.fake.states.at(-1)).toBe('working');
    end();
    await last(r, 'mic_off');
    r.listener.requestExit();
    await run;
    expect(r.fake.states.at(-1)).toBe('idle');
  });

  it('giving up still ends the listener with the error, and the state is idle', async () => {
    const r = rig([1, 1]);
    const run = r.listener.run();
    await last(r, 'listening');
    r.at.gone = true;
    await expect(run).rejects.toThrow('PvRecorder failed');
    expect(r.fake.states).toEqual(['listening', 'mic_off', 'idle']);
  });
});
