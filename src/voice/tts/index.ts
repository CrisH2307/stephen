/**
 * Voice output. createTts(cfg, deps) returns a Speaker that speaks with the configured provider and falls back
 * down the chain elevenlabs → kokoro → say:
 *   - before speaking: a provider that is unavailable (no API key, Kokoro model not installed) is skipped;
 *   - while speaking: if a provider fails (bad key, out of credits, voice not on the plan, network, timeout,
 *     player missing), the SAME text is spoken with the next one, and the reason is logged once per session.
 *     Failures that won't fix themselves (bad key, no credits, missing voice) disable that provider for the
 *     rest of the session; network errors and timeouts are retried on the next reply.
 * Text is markdown-stripped and capped (stripForSpeech) before it reaches any provider, then spoken one sentence at a
 * time: sentence n+1 is made while sentence n plays, so the first audio starts after one sentence, not the whole reply.
 * After a failure partway, the rest of the reply stays on the fallback voice.
 */
import { join } from 'node:path';
import { stripForSpeech, type SpeakHandle, type Speaker } from '../speech.js';
import type { TtsConfig } from './config.js';
import { kokoroSpeakerId } from './config.js';
import { ElevenLabsSpeaker } from './elevenlabs.js';
import { findApiKey, type FoundKey, type KeyDeps, type KeyLookup } from './keys.js';
import { isKokoroInstalled, KokoroSpeaker, type KokoroEngineFactory } from './kokoro.js';
import { afplayPlayer, TtsFailure, type PlayFn, type PlayHandle, type TtsProvider } from './player.js';
import { redactKey } from './redact.js';
import { SayProvider } from './say.js';
import type { TtsProviderName } from './types.js';

export type { TtsProviderName } from './types.js';
export type { SpeakHandle, Speaker } from '../speech.js';
export { parseTtsConfig, type TtsConfig } from './config.js';
export { findApiKey } from './keys.js';
export { isKokoroInstalled } from './kokoro.js';

export const TTS_CHAIN: readonly TtsProviderName[] = ['elevenlabs', 'kokoro', 'say'];

export const PROVIDER_LABEL: Record<TtsProviderName, string> = {
  elevenlabs: 'ElevenLabs',
  kokoro: 'the local Kokoro voice',
  say: 'macOS say',
};

export interface TtsDeps {
  /** Stephen home; the Kokoro model lives in <home>/models. */
  home: string;
  /** Override the models folder (default <home>/models). */
  modelsRoot?: string;
  /** One line per notable event (fallbacks), at most once per reason per session. Default: stderr. */
  log?: (line: string) => void;
  /** Key lookup environment (exec for `security`, env, user…), or a replacement lookup. */
  keys?: KeyDeps;
  findKey?: () => Promise<KeyLookup>;
  /** ElevenLabs API base URL (tests point it at a local fake). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Audio player (default `afplay`). */
  play?: PlayFn;
  /** Called each time a player process is started (the audio starts now): the latency monitor's `firstAudio`. */
  onAudio?: () => void;
  /** `say` binary (default "say"). */
  sayCommand?: string;
  kokoroEngine?: KokoroEngineFactory;
  /** Where the private temp audio folders go (default os.tmpdir()). */
  tmpRoot?: string;
}

export interface TtsPlan {
  /** Providers that will be tried, in order. */
  providers: TtsProviderName[];
  /** Where the ElevenLabs key was found (never the key itself). */
  key: { source: FoundKey['source']; where: string; redacted: string } | null;
  kokoroInstalled: boolean;
  /** Why a provider was skipped, and key-lookup notes. */
  notes: string[];
}

export interface TtsSpeaker extends Speaker {
  /** Resolves the provider order (key lookup, model check) — done once, then cached. */
  plan(): Promise<TtsPlan>;
  /** Look up the key and load the local model now, so the first reply isn't slower. Rejects if that fails; the caller logs it. */
  warm(): Promise<void>;
  /** The provider that spoke the last finished reply (null before the first one). */
  readonly lastProvider: TtsProviderName | null;
}

/** One sentence on its way: `ready` is true once its audio is made, `failed` holds the provider's error or null. */
interface Job {
  handle: SpeakHandle;
  open: () => void;
  ready: Promise<boolean>;
  failed: Promise<unknown>;
}

const sentences = (s: string): string[] => (s ? s.split(/(?<=[.!?…])\s+/) : []);

/** Build the voice-output Speaker (see the file header). Cheap: nothing runs until the first speak()/plan(). */
export function createTts(cfg: TtsConfig, deps: TtsDeps): TtsSpeaker {
  const log = deps.log ?? ((l: string) => process.stderr.write(`[stephen] ${l}\n`));
  const basePlay = deps.play ?? afplayPlayer();
  const audio = () => {
    try {
      deps.onAudio?.();
    } catch {
      /* a latency hook never breaks speech */
    }
  };
  const play: PlayFn = (file, name) => {
    audio();
    return basePlay(file, name);
  };
  const modelsRoot = deps.modelsRoot ?? join(deps.home, 'models');
  const logged = new Set<string>();
  const logOnce = (k: string, line: string) => {
    if (logged.has(k)) return;
    logged.add(k);
    log(line);
  };
  const dead = new Set<TtsProviderName>();
  const providers = new Map<TtsProviderName, TtsProvider>();
  let planP: Promise<{ plan: TtsPlan; key: string | null }> | null = null;
  let last: TtsProviderName | null = null;

  const resolvePlan = async (): Promise<{ plan: TtsPlan; key: string | null }> => {
    const notes: string[] = [];
    let lookup: KeyLookup;
    try {
      lookup = await (deps.findKey ?? (() => findApiKey(cfg, { home: deps.home, ...deps.keys })))();
    } catch (e) {
      lookup = { found: null, notes: [`key lookup failed: ${(e as Error).message}`] };
    }
    notes.push(...lookup.notes);
    const kokoroInstalled = await isKokoroInstalled(modelsRoot).catch(() => false);
    const available: Record<TtsProviderName, boolean> = { elevenlabs: !!lookup.found, kokoro: kokoroInstalled, say: true };
    const why: Record<TtsProviderName, string> = {
      elevenlabs: 'no ElevenLabs API key was found (run `stephen voice-key set`)',
      kokoro: 'the Kokoro model is not installed (run `stephen voice-setup --tts kokoro`)',
      say: '',
    };
    const start = cfg.tts === 'auto' ? 0 : TTS_CHAIN.indexOf(cfg.tts);
    const order = TTS_CHAIN.slice(start).filter((p) => {
      if (!available[p]) notes.push(`${PROVIDER_LABEL[p]} skipped: ${why[p]}`);
      return available[p];
    });
    if (cfg.tts !== 'auto' && !available[cfg.tts]) {
      logOnce(`unavailable:${cfg.tts}`, `Voice output: voice.tts is "${cfg.tts}" but ${why[cfg.tts]} — using ${PROVIDER_LABEL[order[0]!]}.`);
    }
    for (const n of lookup.notes) logOnce(`note:${n}`, `Voice output: ${n}`);
    const f = lookup.found;
    return {
      plan: { providers: order, key: f ? { source: f.source, where: f.where, redacted: redactKey(f.key) } : null, kokoroInstalled, notes },
      key: f?.key ?? null,
    };
  };
  const getPlan = () => (planP ??= resolvePlan());

  const provider = (name: TtsProviderName, key: string | null): TtsProvider => {
    let p = providers.get(name);
    if (!p) {
      if (name === 'elevenlabs') {
        p = new ElevenLabsSpeaker({
          key: key!,
          voiceId: cfg.elevenlabs.voiceId,
          modelId: cfg.elevenlabs.modelId,
          timeoutMs: cfg.elevenlabs.timeoutSec * 1000,
          play,
          ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}),
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
          ...(deps.tmpRoot ? { tmpRoot: deps.tmpRoot } : {}),
        });
      } else if (name === 'kokoro') {
        p = new KokoroSpeaker({
          modelsRoot,
          sid: kokoroSpeakerId(cfg.kokoro.speaker),
          speed: cfg.kokoro.speed,
          play,
          ...(deps.kokoroEngine ? { engine: deps.kokoroEngine } : {}),
          ...(deps.tmpRoot ? { tmpRoot: deps.tmpRoot } : {}),
        });
      } else {
        const say = new SayProvider(cfg.voice, cfg.rate, deps.sayCommand);
        p = { name: say.name, speak: (t) => (audio(), say.speak(t)) };
      }
      providers.set(name, p);
    }
    return p;
  };

  return {
    plan: async () => (await getPlan()).plan,
    get lastProvider() {
      return last;
    },
    // Rejects when the warm-up fails; the caller logs it. speak() does not depend on a warm-up.
    async warm() {
      const { plan, key } = await getPlan();
      const first = plan.providers.find((p) => !dead.has(p));
      // Kokoro takes 1–2 s to load: do it now when it is first, or the fallback right after ElevenLabs.
      if (plan.providers.includes('kokoro') && (first === 'kokoro' || first === 'elevenlabs')) {
        await (provider('kokoro', key) as KokoroSpeaker).warm();
      }
    },
    speak(text: string): SpeakHandle {
      const parts = sentences(stripForSpeech(text));
      let cancelled = false;
      let cur: Job | null = null;
      let ahead: Job | null = null;
      const dropped: Promise<unknown>[] = [];
      const done = (async () => {
        if (!parts.length) return;
        const { plan, key } = await getPlan();
        const order = plan.providers;
        const alive = (from: number) => order.findIndex((n, j) => j >= from && !dead.has(n));
        const job = (name: TtsProviderName, line: string): Job => {
          let open!: () => void;
          const gate = new Promise<void>((r) => (open = r));
          let made!: () => void;
          const madeP = new Promise<void>((r) => (made = r));
          // The audio waits here until the sentence before it has played, so making it overlaps that playback.
          const held: PlayFn = (file, n) => {
            made();
            let player: PlayHandle | null = null;
            let stopped = false;
            return {
              done: gate.then(() => {
                if (stopped || cancelled) return;
                player = play(file, n);
                return player.done;
              }),
              cancel: () => {
                stopped = true;
                open();
                player?.cancel();
              },
            };
          };
          const handle = provider(name, key).speak(line, held);
          const failed = handle.done.then(() => null, (e: unknown) => e);
          return { handle, open, failed, ready: Promise.race([madeP.then(() => true), failed.then(() => false)]) };
        };
        let p = alive(0);
        let i = 0;
        while (p >= 0 && i < parts.length && !cancelled) {
          const name = order[p]!;
          // `say` makes and plays in one step, so it gets the rest at once instead of a pause per sentence.
          const n = name === 'say' ? parts.length - i : 1;
          cur = ahead ?? job(name, parts.slice(i, i + n).join(' '));
          ahead = null;
          cur.open();
          if (i + n < parts.length && (await cur.ready) && !cancelled) ahead = job(name, parts[i + n]!);
          const e = await cur.failed;
          if (cancelled) return;
          if (e !== null) {
            if (ahead) {
              ahead.handle.cancel();
              dropped.push(ahead.failed);
            }
            ahead = null;
            const f = e instanceof TtsFailure ? e : new TtsFailure(name, 'engine', (e as Error).message);
            if (f.sticky) dead.add(name);
            p = alive(p + 1);
            const next = order[p];
            logOnce(`fail:${name}:${f.reason}`, `Voice output: ${f.message} — ${next ? `using ${PROVIDER_LABEL[next]}` : 'reply not spoken'}.`);
            continue;
          }
          i += n;
          if (i >= parts.length) last = name;
        }
      })().catch((e: unknown) => {
        ahead?.handle.cancel();
        logOnce(`bug:${(e as Error).message}`, `Voice output failed: ${(e as Error).message}`);
      }).finally(() => Promise.all([ahead?.failed, ...dropped])); // a cancelled prefetch still removes its temp folder; done waits for that
      return {
        done,
        cancel: () => {
          cancelled = true;
          cur?.handle.cancel();
          ahead?.handle.cancel();
        },
      };
    },
  };
}
