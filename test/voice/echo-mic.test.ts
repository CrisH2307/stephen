import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPidAlive } from '../../src/lib/process.js';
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

  it('a helper that dies mid-stream is started again and listening goes on', async () => {
    const r = rig(`${SAMPLES}process.stdout.write(b,()=>process.exit(1))`);
    await r.src.start();
    for (let i = 0; i < 6; i++) expect(await r.src.read()).toHaveLength(FRAME);
    expect(r.lines).toHaveLength(1);
    expect(r.fellBack()).toBe(0);
    await r.src.stop();
  });

  it('the stalled helper is gone before the normal microphone opens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stephen-echo-'));
    const log = join(dir, 'pids');
    let alive: boolean[] = [];
    class Checked extends NormalMic {
      constructor() {
        super();
        alive = readFileSync(log, 'utf8').trim().split('\n').map((p) => isPidAlive(Number(p)));
      }
    }
    const load = echoMicLoader({
      argv: child(`require("fs").appendFileSync(${JSON.stringify(log)},process.pid+"\\n");${UNTIL_STDIN_ENDS}`),
      stallMs: 500, onFallback: () => {}, fallback: () => Checked as PvRecorderCtor,
    });
    const src = new MicrophoneSource(() => -1, () => {}, load, { waitsMs: [200, 200] });
    await src.start();
    await src.read();
    await src.stop();
    rmSync(dir, { recursive: true, force: true });
    expect(alive).toEqual([false, false]);
  });

  it("passes on when the Mac's sound is taken out, and says no as soon as the helper is gone", async () => {
    const told: boolean[] = [];
    const js = `${SAMPLES}const w=(s)=>require("fs").writeSync(3,s);w("0");setTimeout(()=>{w("1");process.stdout.write(b)},50);${UNTIL_STDIN_ENDS}`;
    const load = echoMicLoader({ argv: child(js), onFallback: () => {}, onLearned: (on) => told.push(on), fallback: () => NormalMic as PvRecorderCtor });
    const src = new MicrophoneSource(() => -1, () => {}, load);
    await src.start();
    await src.read();
    await expect.poll(() => told).toEqual([false, true]);
    await src.stop();
    expect(told.at(-1)).toBe(false);
  });

  it('stop during a read ends it at once', async () => {
    const r = rig(UNTIL_STDIN_ENDS);
    await r.src.start();
    const reading = r.src.read();
    await r.src.stop();
    expect(await reading).toBeNull();
  });
});
