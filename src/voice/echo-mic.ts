/**
 * The echo-cancelled microphone (voice.echoCancel): Stephen Helper run as `--echo-mic` (helper/EchoMic.swift) writes
 * 16 kHz mono 16-bit samples to stdout, and on fd 3 a "1" while it knows the Mac's sound well enough to take it out, a
 * "0" when not. Shaped like PvRecorder, so MicrophoneSource keeps its retries.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { loadPvRecorder, type PvRecorderCtor, type PvRecorderLike } from './audio.js';
import { SAMPLE_RATE } from './wav.js';

/** Also what catches an older helper, which does not know --echo-mic and never sends a sample. */
const STALL_MS = 5_000;
/** Opens in a row without about 3 s of sound before the normal microphone takes over. */
const MAX_BAD_OPENS = 2;
const HEALTHY_FRAMES = 94;

export interface EchoMicOptions {
  /** Program and arguments to run. */
  argv: readonly [string, ...string[]];
  onFallback: () => void;
  /** Is the Mac's sound really being taken out right now? False until the helper says so, and once it is gone. */
  onLearned?: (on: boolean) => void;
  stallMs?: number;
  fallback?: () => PvRecorderCtor;
}

export function echoMicLoader(o: EchoMicOptions): () => PvRecorderCtor {
  let badOpens = 0;
  let gaveUp = false;

  class EchoRecorder implements PvRecorderLike {
    readonly sampleRate = SAMPLE_RATE;
    private child: ChildProcess | null = null;
    private chunks: Buffer[] = [];
    private bytes = 0;
    private error: Error | null = null;
    private wake: (() => void) | null = null;
    private frames = 0;
    private readonly need: number;
    private readonly maxBytes: number;

    constructor(frameLength: number, _device?: number, bufferedFrames = 250) {
      this.need = frameLength * 2;
      this.maxBytes = this.need * bufferedFrames;
    }

    start(): void {
      badOpens++;
      const [cmd, ...args] = o.argv;
      // stdin stays open: the helper ends when it closes, so it never outlives a listener that crashed.
      const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore', 'pipe'] });
      this.child = child;
      child.stdin!.on('error', () => {});
      const learned = child.stdio[3] as Readable;
      learned.on('error', () => {});
      learned.on('data', (b: Buffer) => {
        if (!this.error) o.onLearned?.(b[b.length - 1] === 0x31); // "1"
      });
      const sound = child.stdout!;
      sound.on('data', (b: Buffer) => {
        this.chunks.push(b);
        this.bytes += b.length;
        // Full: leave the rest in the pipe. read() resumes it.
        if (this.bytes >= this.maxBytes) sound.pause();
        this.wake?.();
      });
      child.on('error', () => this.fail());
      child.on('close', () => this.fail());
    }

    private fail(why = 'The echo-cancelled microphone stopped.'): void {
      this.error ??= new Error(why);
      o.onLearned?.(false);
      this.wake?.();
    }

    async read(): Promise<Int16Array> {
      while (this.bytes < this.need) {
        if (this.error) throw this.error;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => this.fail('The echo-cancelled microphone sent no sound.'), o.stallMs ?? STALL_MS);
          this.wake = () => {
            clearTimeout(timer);
            this.wake = null;
            resolve();
          };
        });
      }
      const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks);
      this.chunks = all.length > this.need ? [all.subarray(this.need)] : [];
      this.bytes -= this.need;
      this.child?.stdout?.resume();
      if (++this.frames === HEALTHY_FRAMES) badOpens = 0;
      const out = new Int16Array(this.need / 2);
      for (let i = 0; i < out.length; i++) out[i] = all.readInt16LE(i * 2);
      return out;
    }

    stop(): void {
      this.fail();
      this.child?.kill('SIGKILL');
    }
    release(): void {
      this.stop();
    }
    getSelectedDevice(): string {
      return 'default microphone, echo cancelled';
    }
    static getAvailableDevices(): string[] {
      return [];
    }
  }

  return () => {
    if (!gaveUp && badOpens >= MAX_BAD_OPENS) {
      gaveUp = true;
      o.onFallback();
    }
    return gaveUp ? (o.fallback ?? loadPvRecorder)() : EchoRecorder;
  };
}
