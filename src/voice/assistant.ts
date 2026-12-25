/**
 * One command end to end after transcription: memory, timer and job routers → Claude → reply → `say` → chime. Shared by the mic,
 * `--text` and the Stephen app's typed chat (src/app/server.ts): call command(text, {source, raw}).
 */
import { newConversationId, newHistoryId } from '../history/store.js';
import { FAILURE_LINES } from '../lib/claude-failure.js';
import { localAddressesIn } from '../safety/said-address.js';
import { claudeFailure, type ClaudeFailure, type ClaudeOutcome, type ModelTimes } from './claude.js';
import { LIMIT_REACHED, LIMIT_WARNING, type DailyLimit } from './daily-limit.js';
import type { CommandSource, MemoryRouter } from './memory-router.js';
import { stripForSpeech, type Chimes, type SpeakHandle, type Speaker } from './speech.js';

/**
 * How far a conversation is trusted (docs/REVIEW-7.md R7-2). `trusted`: push-to-talk (F5 / Fn+Option), typed text,
 * the app chat, `--text`. `wake`: the wake word, which anyone in the room or a video can say. `phone`: the owner's
 * phone through Remote Control (docs/ADR-005): `wake` data rules, and nobody is at the Mac to answer a confirmation,
 * so the serve declines every one. A conversation has one trust level: a command of another level always starts a
 * fresh one, and a `wake` or `phone` conversation's serve runs with `--trust wake` (email shows only who and when).
 */
export type Trust = 'trusted' | 'wake' | 'phone';

/**
 * True for "play / put on / start playing <something new>", decided from the owner's words (never the model's). Not for
 * a bare "play" (resume) or anything that points back into the conversation ("play it", "play the first one"):
 * those need the follow-up's context.
 */
export function freshForPlay(text: string): boolean {
  const m = /^(?:(?:hey )?stephen,?\s+)?(?:please\s+)?(?:play|put on|start playing)\s+(.+)$/i.exec(text.trim());
  if (!m) return false;
  const what = m[1]!.replace(/[.!?]+$/, '').trim().toLowerCase();
  return !/^(?:it|that|this|them|those|again|it again|that again|the (?:first|second|third|next|last|previous|same|other) ?(?:one|song|video|track)?|(?:the )?(?:one|song|video) (?:from|in|you)\b.*|something from (?:that|it)\b.*)$/.test(what);
}

/** The trust of a command from this source. */
export function trustOf(source: CommandSource): Trust {
  return source === 'voice-wake' ? 'wake' : source === 'phone' ? 'phone' : 'trusted';
}

export interface CommandRunner {
  run(prompt: string, hooks?: RunHooks): Promise<ClaudeOutcome>;
  cancel(): boolean;
  /** Follow-ups (ConversationRunner): decide whether the next run (of this trust) resumes the conversation. */
  followUp?(trust?: Trust): boolean;
  /** Esc / "Stephen stop" / any cancel: end the conversation (the next command starts fresh). */
  endConversation?(): void;
  /** The reply is out (spoken or shown): the follow-up window counts from now. */
  commandEnded?(): void;
  /**
   * The user started talking (wake word: `wake`, F5: `trusted`): start Claude now so it is ready when the transcript
   * is (warm runner). A live process of the other trust is ended first.
   */
  prewarm?(trust?: Trust): void;
}

/** Per-run options: the command's trust, and hooks a runner may call during run() (ToolLogRunner). */
export interface RunHooks {
  /** The command's trust (default `wake`, the most cautious). A conversation of another trust is never continued. */
  trust?: Trust;
  /** The command's id (CommandReport.id). ToolLogRunner writes it to the command id file (src/lib/command-id.ts). */
  id?: string;
  /**
   * The local addresses in the owner's own words (#713, src/safety/said-address.ts), set at full trust only.
   * ToolLogRunner writes them next to the id, and the gate does not ask its local-address question about them.
   */
  said?: string[];
  /**
   * Called right before the command goes to Claude. The warm runner calls it once every earlier process group is
   * gone, so nothing of an earlier, cancelled command can still write after this point (docs/REVIEW-7.md R7-10).
   * The one-shot runner calls it right before it starts Claude, without that guarantee.
   */
  beforeSend?: () => void;
  /**
   * A resumed chat (ADR-007 v2): the conversation starts fresh (never `--resume`, never a live process) and its serve
   * starts with `--assume-private-read`. It can only make the gate stricter.
   */
  assumePrivateRead?: boolean;
}

/** A deterministic router that runs before Claude (timers, jobs): a reply, or null when the text isn't its command. */
export interface LocalRouter {
  route(text: string, opts: { source: CommandSource; raw?: string }): Promise<{ reply: string; changed: false; rest?: string; said?: string } | null>;
}

export type Phase = 'idle' | 'running' | 'speaking';
export type CommandResult = 'ok' | 'error' | 'cancelled';

export interface HandleOptions {
  /** Who sent it (memory trust and history). Default 'voice-wake', the most cautious. */
  source?: CommandSource;
  /** The original-case text (ASR transcript or typed text); memory keeps "Dr. Patel" from it. Default: `text`. */
  raw?: string;
  /** Override AssistantOptions.speak for this command (typed app chat is shown, not spoken). */
  speak?: boolean;
  /** History entry id for this command (the app hands it out in chat.accepted). Default: a fresh newHistoryId(). */
  id?: string;
  /**
   * A resumed chat (ADR-007 v2): only the window's next message after the owner's "Open in chat" click carries it
   * (src/app/server.ts listenerQueue). The current conversation ends, a new one starts, and if Claude runs, its prompt
   * is prompt(message, trust) (the wrapper with the old turns, then the message) and its serve gets
   * `--assume-private-read`. Local routers and the history line see only the owner's message.
   */
  resume?: ResumeRequest;
}

/** What HandleOptions.resume needs: builds the first prompt from the owner's message (src/history/resume.ts). */
export interface ResumeRequest {
  /** The conversation still has stored turns. False: nothing is sent and the owner is told (RESUME_GONE_MESSAGE). */
  saved(): boolean;
  prompt(message: string, trust: Trust): string;
  /**
   * Edit and resend (ADR-010): the message this one is a new version of, and that message's source. Only the window's
   * chat.edit sets it (src/app/server.ts listenerQueue). The history line gets editOf; the audit line names it.
   */
  edit?: EditedMessage;
}

/** The message an edit replaces (ADR-010): its conversation, its command id and its source. */
export interface EditedMessage {
  conv: string;
  id: string;
  /** The edited line's time (epoch ms): the new branch cuts the earlier conversation here. */
  ts: number;
  source: CommandSource;
}

/**
 * Said instead of the reply after the wake word once the conversation read private data (Cris, #274, 2026-11-24):
 * a bystander or a video can say the wake word, so the reply is shown, not spoken. Holds no reply text.
 */
export const ON_SCREEN_MESSAGE = 'I put the answer on screen.';

/** A resume whose conversation is gone: the owner's message is not sent anywhere; this is the reply. */
export const RESUME_GONE_MESSAGE = 'That conversation is no longer saved.';
/** A resumed message a local router answered (timer, memory, job): the earlier chat was not used. */
export const RESUME_NOT_USED_MESSAGE = 'The earlier chat was not used for this.';

export { FAILURE_LINES };
/** Said once per listener run, after the first recognized failure: the local routers do not need Claude. */
export const LOCAL_STILL_WORKS = 'Timers and memory still work.';

/** What happened to one command (onDone, and the return value of command()). */
export interface CommandReport {
  /** History entry id (HandleOptions.id or a fresh one). */
  id: string;
  result: CommandResult;
  /** History outcome: 'memory' = a memory command handled locally, Claude never started. */
  outcome: 'ok' | 'error' | 'cancelled' | 'memory';
  source: CommandSource;
  said: string;
  /** The reply as spoken or shown ('' when cancelled before a reply). */
  reply: string;
  /** Claude was started for this command (its tool log belongs to it). */
  ranClaude: boolean;
  /** The Claude run resumed the follow-up conversation. */
  followUp: boolean;
  ms: number;
  /** Claude turns (0 when Claude didn't run or didn't say). */
  turns: number;
  /** Who answered: a local router, or the model (also "remember X and play Y", where the model runs the rest). */
  route: 'memory' | 'timer' | 'job' | 'model';
  /** Milliseconds from the start of the command until the reply text existed (before it was spoken or shown). */
  replyMs: number;
  /** The model run's own times, when the runner measured them (warm process). Numbers only. */
  model?: ModelTimes;
  /** Model run cost in USD (Claude Code's number), when it said. */
  costUsd?: number;
  /** The spoken reply was cut short: ms from the cancel until the speech process ended (a number, for the latency log). */
  silenceMs?: number;
  /** Conversation id (ADR-007): the same for every command of one conversation, a new one when a conversation starts. */
  conv?: string;
  /** Edit and resend (ADR-010): the message this command is a new version of (ResumeRequest.edit). */
  editOf?: EditedMessage;
  /** R5: why the model run failed, a code word only (the incident file gets it, never the text). */
  failure?: ClaudeFailure;
}

export interface AssistantOptions {
  runner: CommandRunner;
  speaker: Speaker;
  chimes: Chimes;
  /** A function: read for every reply, so Settings can turn speaking on and off while Stephen runs. */
  speak: boolean | (() => boolean);
  status: (line: string) => void;
  now?: () => number;
  /** A line with the Mac's local date and time, put in front of each request that goes to Claude (not shown, not logged). */
  localTimeLine?: () => string;
  /** Phase changes (the listener mirrors them in the menu bar). */
  onPhase?: (p: Phase) => void;
  /**
   * Asked once the reply is ready: true = the Mac is playing sound (music or a video Claude just started), so the
   * reply is printed and only the done chime plays. Absent (no helper): always speak.
   */
  soundPlaying?: () => Promise<boolean>;
  /** Memory commands, handled before Claude (absent or memory.enabled false: everything goes to Claude). */
  memory?: MemoryRouter | null;
  /** Timer / reminder commands, handled before Claude like memory (src/timers/router.ts). */
  timers?: LocalRouter | null;
  /**
   * Job commands ("start a job to …", "stop the job"), handled before Claude after memory and timers
   * (src/jobs/router.ts). Claude has no job tool: a start always goes through the router's native dialog.
   */
  jobs?: LocalRouter | null;
  /**
   * Daily cost limit (src/voice/daily-limit.ts). Checked only right before a model run, after the local routers, so
   * memory, timers and jobs always work. Absent: no limit.
   */
  limit?: Pick<DailyLimit, 'allowed' | 'add' | 'warnNow'> | null;
  /** Called once per command with its report (history). A throwing hook is logged, never fails the command. */
  onDone?: (r: CommandReport) => void;
  /** Called when a command starts, before the memory router (the Stephen app shows voice commands live). Same rules. */
  onStart?: (c: { id: string; source: CommandSource; said: string }) => void;
}

export class Assistant {
  private phaseValue: Phase = 'idle';
  private speech: SpeakHandle | null = null;
  private cancelled = false;
  private currentId: string | null = null;
  /** LOCAL_STILL_WORKS was said in this run (R5: once). */
  private localNoteSaid = false;
  /** When a cancel hit a reply being spoken (assistant clock), and how long the speech took to end after it. */
  private silenceFrom: number | null = null;
  private silenceMs: number | undefined;
  /**
   * The open conversation's id (ADR-007), or null when none is open. A Claude run that is not a follow-up starts a new
   * one; a command a local router answers joins the open one (ADR-007 open question 4).
   * ponytail: a local command after the follow-up window ran out still joins the old id; ask the runner if that matters.
   */
  private conv: string | null = null;
  /** command() is running. Not `busy`, which is also true while a timer alert is spoken. */
  private inCommand = false;
  /** New chat came while a command ran: command() ends the conversation when it is over. */
  private endAfterCommand = false;
  constructor(private readonly o: AssistantOptions) {}

  get phase(): Phase {
    return this.phaseValue;
  }

  private set phaseNow(p: Phase) {
    if (p === this.phaseValue) return;
    this.phaseValue = p;
    this.o.onPhase?.(p);
  }

  private get phaseNow(): Phase {
    return this.phaseValue;
  }

  /** True while a command is running or its reply is being spoken. */
  get busy(): boolean {
    return this.phaseValue !== 'idle';
  }

  /** The id of the command running or being spoken, voice or typed; null when idle. */
  get commandId(): string | null {
    return this.busy ? this.currentId : null;
  }

  async handle(text: string, opts: HandleOptions = {}): Promise<CommandResult> {
    return (await this.command(text, opts)).result;
  }

  /**
   * Run one command: a memory command is handled locally (Claude never starts); "remember X and play Y" saves X and
   * runs "play Y" through Claude; anything else goes to Claude. Resolves with the report once the reply is out.
   * Not re-entrant: callers queue (the listener awaits the previous command); `busy` tells whether one is running.
   */
  async command(text: string, opts: HandleOptions = {}): Promise<CommandReport> {
    const now = this.o.now ?? Date.now;
    const t0 = now();
    const source: CommandSource = opts.source ?? 'voice-wake';
    const trust = trustOf(source);
    const id = opts.id ?? newHistoryId();
    this.currentId = id;
    this.inCommand = true;
    this.cancelled = false;
    this.silenceFrom = null;
    this.silenceMs = undefined;
    this.phaseNow = 'running';
    try {
      this.o.onStart?.({ id, source, said: text });
    } catch (e) {
      this.o.status(`Note: could not report the command (${(e as Error).message}).`);
    }
    let said = text;
    let via: CommandReport['route'] = 'model';
    let replyAt = t0;
    let conv = this.conv ?? newConversationId();
    this.conv = conv;
    let editOf: EditedMessage | undefined;
    const report = (r: Omit<CommandReport, 'id' | 'source' | 'said' | 'ms' | 'route' | 'replyMs' | 'conv' | 'editOf'>): CommandReport => {
      // A failed or cancelled Claude run ends the conversation (conversation.ts): the next command gets a new id.
      if (r.ranClaude && r.outcome !== 'ok') this.conv = null;
      const full: CommandReport = { ...r, id, source, said, conv, ms: Math.max(0, now() - t0), route: via, replyMs: Math.max(0, replyAt - t0), ...(editOf ? { editOf } : {}), ...(this.silenceMs !== undefined ? { silenceMs: this.silenceMs } : {}) };
      try {
        this.o.onDone?.(full);
      } catch (e) {
        this.o.status(`Note: could not record the command (${(e as Error).message}).`);
      }
      return full;
    };
    try {
      if (opts.resume) {
        // Never resume silently: a conversation with no stored turns sends nothing, not even the owner's message.
        let saved = false;
        try {
          saved = opts.resume.saved();
        } catch {
          saved = false;
        }
        if (!saved) {
          replyAt = now();
          await this.deliver(RESUME_GONE_MESSAGE, false, opts.speak, t0);
          return report({ result: 'error', outcome: 'error', reply: RESUME_GONE_MESSAGE, ranClaude: false, followUp: false, turns: 0 });
        }
        // A resumed chat (and an edit, ADR-010) starts a new conversation: the old one ends first.
        this.endConversation();
        conv = newConversationId();
        this.conv = conv;
        editOf = opts.resume.edit;
      }
      let prefix = '';
      let prompt = text;
      const local = { source, ...(opts.raw !== undefined ? { raw: opts.raw } : {}) };
      const routers: [CommandReport['route'], (() => ReturnType<LocalRouter['route']> | ReturnType<MemoryRouter['route']>) | null][] = [
        ['memory', this.o.memory ? () => this.o.memory!.route(text, { source, raw: opts.raw }) : null],
        ['timer', this.o.timers ? () => this.o.timers!.route(text, local) : null],
        ['job', this.o.jobs ? () => this.o.jobs!.route(text, local) : null],
      ];
      let route: Awaited<ReturnType<MemoryRouter['route']>> | Awaited<ReturnType<LocalRouter['route']>> = null;
      for (const [name, ask] of routers) {
        route = ask ? await ask() : null;
        if (route) {
          if (!route.rest) via = name;
          break;
        }
      }
      replyAt = now();
      if (route) {
        if (route.said !== undefined) said = route.said;
        // A memory change ends the conversation BEFORE anything else runs: a resumed session would keep the old
        // system prompt (claude's --system-prompt-snapshot), so the next command must start fresh.
        if (route.changed) {
          this.o.runner.endConversation?.();
          this.conv = null; // this command keeps its id; the next one starts a new conversation
        }
        if (this.cancelled) return report({ result: 'cancelled', outcome: 'cancelled', reply: '', ranClaude: false, followUp: false, turns: 0 });
        if (!route.rest) {
          // An armed resume answered locally: say the earlier chat was not used, never drop it silently.
          const reply = opts.resume ? `${route.reply} ${RESUME_NOT_USED_MESSAGE}` : route.reply;
          await this.deliver(reply, true, opts.speak, t0);
          return report({ result: this.cancelled ? 'cancelled' : 'ok', outcome: 'memory', reply, ranClaude: false, followUp: false, turns: 0 });
        }
        this.o.status(`Stephen: ${route.reply}`);
        prefix = route.reply;
        prompt = route.rest;
      }
      // Daily cost limit: at 100% no new model run starts. The routers above already had their turn. Fail open.
      let allowed = true;
      try {
        allowed = this.o.limit?.allowed() ?? true;
      } catch (e) {
        this.o.status(`Note: could not check the daily limit (${(e as Error).message}).`);
      }
      if (!allowed) {
        const reply = [prefix, LIMIT_REACHED].filter(Boolean).join(' ');
        await this.deliver(reply, false, opts.speak, t0);
        return report({ result: 'error', outcome: 'error', reply, ranClaude: false, followUp: false, turns: 0 });
      }
      let followUp = false;
      try {
        followUp = opts.resume ? false : (this.o.runner.followUp?.(trust) ?? false);
        // "Play <something>" starts a fresh conversation (docs/PLAN-WORK-SPLIT.md §13): a conversation that read
        // private data (Canvas, email…) must confirm before opening YouTube with a query, which the phone and an
        // empty room can't answer. A new conversation has read nothing private, so the normal gate lets it through.
        if (followUp && freshForPlay(prompt)) {
          this.o.runner.endConversation?.();
          followUp = false;
        }
      } catch {
        // run() reports it
      }
      if (!followUp || this.conv === null) conv = newConversationId();
      this.conv = conv;
      this.o.status(followUp ? 'Working… (follow-up)' : 'Working…');
      let out: ClaudeOutcome;
      // Taken from the owner's words only, never from the resume wrapper: old turns can hold page text.
      const addresses = trust === 'trusted' ? localAddressesIn(prompt) : [];
      const owner = addresses.length > 0 ? { said: addresses } : {};
      try {
        // A resumed chat: the old turns go in only inside the wrapper, and the serve assumes a private read.
        const timeLine = this.o.localTimeLine?.();
        const toModel = (p: string) => (timeLine ? `${timeLine}\n${p}` : p);
        out = opts.resume
          ? await this.o.runner.run(toModel(opts.resume.prompt(prompt, trust)), { trust, id, assumePrivateRead: true, ...owner })
          : await this.o.runner.run(toModel(prompt), { trust, id, ...owner });
      } catch (e) {
        out = { kind: 'error', message: (e as Error).message, sessionId: null };
      }
      replyAt = now();
      const claude = { ranClaude: true, followUp, turns: out.kind === 'ok' ? (out.turns ?? 0) : 0, ...(out.kind === 'ok' && out.model ? { model: out.model } : {}), ...(out.kind !== 'cancelled' && typeof out.costUsd === 'number' ? { costUsd: out.costUsd } : {}) };
      try {
        this.o.limit?.add(id, claude.costUsd); // also a run cancelled after it finished: its cost was spent
      } catch (e) {
        this.o.status(`Note: could not count the cost (${(e as Error).message}).`);
      }
      if (out.kind === 'cancelled' || this.cancelled) {
        this.o.status('Cancelled.');
        this.o.chimes.play('done');
        return report({ result: 'cancelled', outcome: 'cancelled', reply: '', ...claude });
      }
      // R5: a failed run gets a code word by fixed markers (set from the raw CLI text in claude.ts, else from the message); a recognized one gets its plain line, and the first one
      // in this run also says the local commands still work. claude_other keeps the run's own message.
      const failure = out.kind === 'error' ? (out.failure ?? claudeFailure(out.message)) : undefined;
      let raw = out.kind === 'ok' ? out.text : (failure && FAILURE_LINES[failure]) || out.message;
      if (failure && failure !== 'claude_other' && !this.localNoteSaid) {
        this.localNoteSaid = true;
        raw = `${raw} ${LOCAL_STILL_WORKS}`;
      }
      let warn = false;
      try {
        warn = this.o.limit?.warnNow() ?? false;
      } catch (e) {
        this.o.status(`Note: could not check the daily limit (${(e as Error).message}).`);
      }
      const spoken = [prefix, stripForSpeech(raw) || (out.kind === 'ok' ? 'Done.' : 'Something went wrong.'), warn ? LIMIT_WARNING : ''].filter(Boolean).join(' ');
      // Wake word + private data read in this conversation (or unknown: fail closed): show, never speak, the reply.
      const onScreen = trust === 'wake' && out.privateRead !== false;
      await this.deliver(spoken, out.kind === 'ok', opts.speak, t0, onScreen);
      if (out.kind === 'ok' && !this.cancelled) this.o.runner.commandEnded?.();
      const result: CommandResult = out.kind === 'ok' ? 'ok' : 'error';
      return report({ result, outcome: result, reply: spoken, ...claude, ...(failure ? { failure } : {}) });
    } finally {
      this.inCommand = false;
      if (this.endAfterCommand) {
        this.endAfterCommand = false;
        this.endConversation();
      }
      this.phaseNow = 'idle';
    }
  }

  /**
   * Show the reply, speak it (unless sound is playing or speaking is off), chime, and print the time taken.
   * `onScreen`: the reply is shown only, and ON_SCREEN_MESSAGE is spoken in its place.
   */
  private async deliver(spoken: string, ok: boolean, speakOverride: boolean | undefined, t0: number, onScreen = false): Promise<void> {
    const now = this.o.now ?? Date.now;
    this.o.status(ok ? `Stephen: ${spoken}` : `Problem: ${spoken}`);
    // A per-command override can only switch speaking off (typed chat); the global setting always applies.
    let speak = speakOverride !== false && (typeof this.o.speak === 'function' ? this.o.speak() : this.o.speak);
    if (speak && this.o.soundPlaying) {
      let playing = false;
      try {
        playing = await this.o.soundPlaying();
      } catch {
        // unknown → speak, as without the helper
      }
      if (playing) {
        speak = false;
        this.o.status('Sound is playing — reply shown here instead of spoken.');
      }
    }
    if (speak && onScreen) this.o.status('Private data was read, so the reply is shown here instead of spoken.');
    if (speak && !this.cancelled) {
      this.phaseNow = 'speaking';
      this.speech = this.o.speaker.speak(onScreen ? ON_SCREEN_MESSAGE : spoken);
      await this.speech.done;
      if (this.silenceFrom !== null) this.silenceMs = Math.max(0, now() - this.silenceFrom);
      this.speech = null;
    }
    this.o.chimes.play('done');
    const secs = ((now() - t0) / 1000).toFixed(1);
    this.o.status(this.cancelled ? 'Stopped.' : `Done (${secs} s)`);
  }

  /**
   * Say a timer/reminder alert like a reply (shown, spoken unless sound is playing, done chime). Run it through
   * Listener.submit so it waits for idle and counts as busy while it speaks (no wake word, no recording on top;
   * review 6, R6-5). Not recorded in history.
   */
  async announce(text: string): Promise<CommandReport> {
    const now = this.o.now ?? Date.now;
    const t0 = now();
    this.cancelled = false;
    try {
      await this.deliver(text, true, undefined, t0);
    } finally {
      this.phaseNow = 'idle';
    }
    return { id: newHistoryId(), source: 'cli', said: '', reply: text, result: this.cancelled ? 'cancelled' : 'ok', outcome: 'memory', ranClaude: false, followUp: false, turns: 0, ms: Math.max(0, now() - t0), route: 'timer', replyMs: 0 };
  }

  /** The user started talking: let the runner start Claude now (no-op for the one-shot runner). */
  prewarm(trust: Trust = 'wake'): void {
    this.o.runner.prewarm?.(trust);
  }

  /** End the follow-up conversation: the next command starts a fresh Claude session with a fresh gate. */
  endConversation(): void {
    this.conv = null;
    this.o.runner.endConversation?.();
  }

  /**
   * New chat (#757): end the conversation without cutting anything off. `starting`: a command was accepted and is about
   * to run. It waits for that command: an end now would kill the warm process, and a running model still holds the
   * private reads, so the gate must keep them until it is done.
   */
  newChat(starting = false): 'now' | 'after' {
    if (starting || this.inCommand) {
      this.endAfterCommand = true;
      return 'after';
    }
    this.endConversation();
    return 'now';
  }

  /** Stop whatever is happening: kill the Claude run, or cut the spoken reply short. */
  cancel(): boolean {
    if (this.phaseNow === 'idle') return false;
    this.cancelled = true;
    if (this.phaseNow === 'running') return this.o.runner.cancel();
    if (this.speech) this.silenceFrom = (this.o.now ?? Date.now)();
    this.speech?.cancel();
    return true;
  }
}
