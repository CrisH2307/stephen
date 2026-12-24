/**
 * `announce {text}`: Stephen says a short line out loud BEFORE Claude starts something that plays sound
 * ("Playing Say So by Doja Cat"), and the tool returns only once the line has been spoken (or after ~8 s), so
 * the voice never talks over the music. Registered only when the server runs as `stephen serve --voice` (the
 * voice listener's MCP config passes it); a normal Claude Code session never gets this tool.
 *
 * play_media speaks its own `say` line through the same sayLineFor (#617), so every rule below holds for it too.
 *
 * Guards: ≤ 120 characters of plain text (control/format characters and markdown removed), at most
 * ANNOUNCE_MAX_PER_MINUTE calls per minute per server process (each voice command starts its own server, so
 * that is also a per-command cap), every call audited.
 *
 * Not a gate.check action: it touches no page and sends nothing off the Mac. Its one risk is the room. Every serve
 * gets --voice, including typed chat and the phone, whose replies are NOT spoken. So once this conversation has read
 * private data (the gate's taint: a private page, mail, calendar, Canvas, Notion, or a resumed chat), announce says
 * nothing: a prompt-injected model must not read private text out loud to whoever is near the Mac. Same rule in
 * both trust tiers. Steering words are refused before that (ANNOUNCE_FORBIDDEN_RE). The taint covers the gate's
 * private sources only (mail, private apps, sensitive domains); private text on an unlisted site is not caught.
 */
import type { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { HubConfig } from '../config.js';
import type { Hub } from '../server/hub.js';
import type { ServerDeps } from '../server/index.js';
import { NoticeError, okResult, toErrorResult } from '../server/util.js';
import { stripForSpeech, type Speaker } from './speech.js';
import { createTts, parseTtsConfig, type TtsSpeaker } from './tts/index.js';

export const ANNOUNCE_TOOL = 'announce';
export const ANNOUNCE_MAX_CHARS = 120;
export const ANNOUNCE_MAX_PER_MINUTE = 3;
export const ANNOUNCE_MAX_WAIT_MS = 8000;
export const ANNOUNCE_PRIVATE_REFUSAL =
  'announce is off once private data (mail, calendar, a private page) was read in this conversation: a line said out loud could reach people near the Mac. Nothing was said; go ahead without announcing.';

export const ANNOUNCE_SILENT = 'Spoken replies are off. Nothing was said; go ahead.';

export const ANNOUNCE_DESCRIPTION =
  "Say a short line out loud BEFORE doing something that will play sound (music, a video), e.g. 'Playing Say So by Doja Cat'. Not for play_media: it speaks its own line (say). Don't use it for anything else. " +
  `Plain text, at most ${ANNOUNCE_MAX_CHARS} characters (about 12 words). Returns when the line has been spoken; then start the sound.`;

export interface AnnounceOptions {
  /** Default: createTts(voice config from config.json) — the same voice as the listener's replies. */
  speaker?: Speaker;
  now?: () => number;
  maxWaitMs?: number;
  log?: (line: string) => void;
  /** `serve --no-speak`: spoken replies are off in the listener, so the line is checked and audited but never said. */
  silent?: boolean;
}

/** `serve --voice` sets `voice` on the server deps; tests put fakes there. */
export type ServerDepsWithVoice = ServerDeps & { voice?: AnnounceOptions };

/** Control and invisible format characters (bidi overrides, zero-width…) become spaces; markdown is dropped. */
/**
 * Words that try to steer the human — approve a dialog, type a secret, trust a site — have no place in a
 * "Playing <title>" line. A prompt-injected model could otherwise use Stephen's own voice to talk the user past
 * the macOS confirmation dialog (review #4 finding 3). Matched on whole words, case-insensitively.
 */
export const ANNOUNCE_FORBIDDEN_RE =
  /\b(?:allow|allowed|approve|approved|confirm|confirmed|accept|click|press|tap|yes|ok|okay|permission|permissions|password|passcode|code|pin|verify|verification|dialog|grant|trust|safe|enter|type|log ?in|sign ?in|authori[sz]e)\b/i;

export function announcementRefusal(line: string): string | null {
  const m = ANNOUNCE_FORBIDDEN_RE.exec(line);
  return m ? `announce only says what is about to play (e.g. "Playing Say So by Doja Cat"); "${m[0]}" is not allowed in it. Nothing was said.` : null;
}

export function cleanAnnouncement(text: string): string {
  return stripForSpeech(text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' '), ANNOUNCE_MAX_CHARS);
}

/** Says one line. Resolves with the reply for the model; throws a NoticeError when nothing was said. */
export type SayLine = (text: string, signal?: AbortSignal) => Promise<string>;

/** One per hub, so announce and play_media's `say` share one rate limit, one voice, one set of checks and one audit path. */
const sayers = new WeakMap<Hub, SayLine>();

/** null when this server has no voice (`serve` without --voice). */
export function sayLineFor(hub: Hub): SayLine | null {
  const o = (hub.deps as ServerDepsWithVoice).voice;
  if (!o) return null;
  let say = sayers.get(hub);
  if (!say) sayers.set(hub, (say = createSayLine(hub, o)));
  return say;
}

function createSayLine(hub: Hub, o: AnnounceOptions): SayLine {
  const now = o.now ?? Date.now;
  const maxWait = o.maxWaitMs ?? ANNOUNCE_MAX_WAIT_MS;
  const recent: number[] = [];
  let speaker: Speaker | null = o.speaker ?? null;
  const getSpeaker = (): Speaker => {
    if (!speaker) {
      // Throws TtsConfigError on a bad "voice" section — reported to Claude, nothing spoken.
      const cfg = parseTtsConfig((hub.cfg as Partial<HubConfig>).voice ?? {});
      speaker = createTts(cfg, { home: hub.cfg.home, ...(o.log ? { log: o.log } : {}) });
    }
    return speaker;
  };

  return async (text, signal) => {
    const line = cleanAnnouncement(text);
    if (!line || text.length > ANNOUNCE_MAX_CHARS) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line }, outcome: 'denied', error: line ? 'too long' : 'empty' });
      throw new NoticeError(line ? `Nothing was said: the line is over ${ANNOUNCE_MAX_CHARS} characters.` : 'Nothing to say: the text was empty after removing markup and control characters.');
    }
    const refusal = announcementRefusal(line);
    if (refusal) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line }, outcome: 'denied', error: 'steering words' });
      throw new NoticeError(refusal);
    }
    if (hub.safety().gate.taintedHosts().length > 0) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line }, outcome: 'denied', error: 'private data read' });
      throw new NoticeError(ANNOUNCE_PRIVATE_REFUSAL);
    }
    const t = now();
    while (recent.length && t - recent[0]! >= 60_000) recent.shift();
    if (recent.length >= ANNOUNCE_MAX_PER_MINUTE) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line }, outcome: 'denied', error: 'rate limit' });
      throw new NoticeError(`announce is limited to ${ANNOUNCE_MAX_PER_MINUTE} lines a minute. Nothing was said; go ahead without announcing.`);
    }
    recent.push(t);
    if (o.silent) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line, skipped: 'spoken replies off' }, outcome: 'ok' });
      return ANNOUNCE_SILENT;
    }
    let sp: Speaker;
    try {
      sp = getSpeaker();
    } catch (e) {
      await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line }, outcome: 'error', error: (e as Error).message });
      throw new NoticeError(`Could not speak: ${(e as Error).message}. Go ahead without announcing.`);
    }
    const h = sp.speak(line);
    let timer: NodeJS.Timeout | undefined;
    let stop: (() => void) | undefined;
    const finished = await Promise.race([
      h.done.then(() => true),
      new Promise<boolean>((resolve) => {
        stop = () => resolve(false);
        timer = setTimeout(stop, maxWait);
        if (signal?.aborted) stop();
        signal?.addEventListener('abort', stop, { once: true });
      }),
    ]);
    clearTimeout(timer);
    if (stop) signal?.removeEventListener('abort', stop);
    if (!finished) h.cancel();
    const provider = (sp as Partial<TtsSpeaker>).lastProvider ?? null;
    await hub.audit({ tool: ANNOUNCE_TOOL, args: { text: line, ...(provider && finished ? { voice: provider } : {}), ...(finished ? {} : signal?.aborted ? { stopped: true } : { timedOut: true }) }, outcome: 'ok' });
    return finished ? `Said: "${line}". Go ahead.` : `Stopped speaking after ${Math.round(maxWait / 1000)} s. Go ahead.`;
  };
}

export function registerAnnounceTool(mcp: McpServer, hub: Hub, names: string[]): void {
  const say = sayLineFor(hub);
  if (!say) return;
  const inputSchema = {
    text: z.string().min(1).max(ANNOUNCE_MAX_CHARS).describe('The line to say, e.g. "Playing Say So by Doja Cat". Plain text, ≤ 12 words.'),
  };
  const cb = (async ({ text }: { text: string }, extra?: { signal?: AbortSignal }): Promise<CallToolResult> => {
    try {
      hub.safety(); // created lazily on the first call, once client capabilities are known
      return okResult(await say(text, extra?.signal));
    } catch (e) {
      return toErrorResult(e);
    }
  }) as unknown as ToolCallback<typeof inputSchema>;
  mcp.registerTool(
    ANNOUNCE_TOOL,
    {
      title: 'Say a line out loud',
      description: ANNOUNCE_DESCRIPTION,
      inputSchema,
      annotations: { title: 'Say a line out loud', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    cb,
  );
  names.push(ANNOUNCE_TOOL);
}
