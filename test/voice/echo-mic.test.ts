import { describe, expect, it } from 'vitest';
import { FRAME, MicrophoneSource, type PvRecorderCtor } from '../../src/voice/audio.js';
import { echoMicLoader } from '../../src/voice/echo-mic.js';

/** A stand-in for the helper: a node one-liner that writes samples the same way. */
const child = (js: string): [string, ...string[]] => [process.execPath, '-e', js];
const SAMPLES = 'const b=Buffer.alloc(2048*2);for(let i=0;i<2048;i++)b.writeInt16LE(i,i*2);';
const UNTIL_STDIN_ENDS = 'process.stdin.resume();process.stdin.on("end",()=>process.exit());';

class NormalMic {
  readonly sampleRate = 16000;
  start() {}
  stop() {}
  release() {}
  getSelectedDevice() {
    return 'normal mic';
  }
  async read() {
    return new Int16Array(FRAME).fill(7);
  }
  static getAvailableDevices() {
    return ['normal mic'];
  }
}

function rig(js: string, stallMs = 5_000) {
  let fellBack = 0;
  const load = echoMicLoader({ argv: child(js), stallMs, onFallback: () => fellBack++, fallback: () => NormalMic as PvRecorderCtor });
  const lines: string[] = [];
  const src = new MicrophoneSource(() => -1, () => {}, load, { waitsMs: [1, 1, 1, 1], onRetry: (l) => lines.push(l) });
  return { src, lines, fellBack: () => fellBack };
}

describe('the echo-cancelled microphone', () => {
  it('gives frames in order, also when the samples arrive cut in odd places', async () => {
    const r = rig(`${SAMPLES}process.stdout.write(b.subarray(0,1001));setTimeout(()=>process.stdout.write(b.subarray(1001)),50);${UNTIL_STDIN_ENDS}`);
    await r.src.start();
    const got: number[] = [];
    for (let i = 0; i < 4; i++) got.push(...(await r.src.read())!);
    expect(got.map((v) => Math.round(v * 32768))).toEqual(Array.from({ length: 2048 }, (_, i) => i));
    expect(r.src.label).toContain('echo cancelled');
    await r.src.stop();
    expect(r.fellBack()).toBe(0);
  });

  it.each([
    ['a helper that ends at once', 'process.exit(1)', 5_000],
    ['an older helper that never sends sound', UNTIL_STDIN_ENDS, 100],
  ])('%s: the normal microphone takes over, said once', async (_name, js, stallMs) => {
    const r = rig(js, stallMs);
    await r.src.start();
    for (let i = 0; i < 3; i++) expect((await r.src.read())![0]).toBeCloseTo(7 / 32768);
    expect(r.src.label).toBe('normal mic');
    expect(r.lines).toHaveLength(2);
    expect(r.fellBack()).toBe(1);
    await r.src.stop();
  });

  it('a program that is not there ends in the normal microphone too', async () => {
    const load = echoMicLoader({ argv: ['/nonexistent/Stephen Helper', '--echo-mic'], onFallback: () => {}, fallback: () => NormalMic as PvRecorderCtor });
    const src = new MicrophoneSource(() => -1, () => {}, load, { waitsMs: [1, 1] });
    await src.start();
    expect((await src.read())![0]).toBeCloseTo(7 / 32768);
    await src.stop();
  });

  it('stop during a read ends it at once', async () => {
    const r = rig(UNTIL_STDIN_ENDS);
    await r.src.start();
    const reading = r.src.read();
    await r.src.stop();
    expect(await reading).toBeNull();
  });
});
