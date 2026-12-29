/**
 * "Hey Stephen" voice listener: wake word → speech-to-text → Claude Code headless (with this MCP server)
 * → spoken reply. Owned by the voice workstream; see docs/STEPHEN.md and docs/VOICE.md.
 *
 * Contract: `stephen listen [options]` calls runListen(argv) and exits with the returned code.
 * `stephen voice-setup` (or `stephen listen --setup`) calls runVoiceSetup(argv).
 * Config comes from loadConfig().voice — the raw "voice" section of config.json, validated here.
 */
import { createTts, type TtsSpeaker } from './tts/index.js';
import { TalkStore, talkFromConfig } from '../app/talk.js';
import { ModelStore } from '../app/model.js';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isPidAlive, sleep } from '../lib/process.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { AppConfigError, parseAppConfig, type AppConfig } from '../app/config.js';
import { AppServer, listenerQueue } from '../app/server.js';
import { appControl } from '../app/control.js';
import { usageReport } from '../app/usage.js';
import { appSettings } from '../app/settings.js';
import { writeReplaySwitch } from '../app/replay-switch.js';
import { writeDefaultBrowser } from '../app/browser.js';
import { writeEchoSwitch } from '../app/echo.js';
import { configFilePath, loadConfig } from '../config.js';
import { HistoryConfigError, parseHistoryConfig, type HistoryConfig } from '../history/config.js';
import { HistoryStore, localDate } from '../history/store.js';
import { ResumeArm, conversationEntries, quotePrompt } from '../history/resume.js';
import { branchView } from '../history/branch.js';
import { MemoryConfigError, parseMemoryConfig, type MemoryConfig } from '../memory/config.js';
import { buildNameList, plainAppNames } from './names.js';
import { MemoryStore } from '../memory/store.js';
import { ProposalStore } from '../memory/proposals.js';
import { AuditLog } from '../safety/audit.js';
import { compileLists, isPrivateUrl, type PolicyLists } from '../safety/policy.js';
import { PERMISSIONS_FILE } from '../safety/remembered.js';
import { DialogConfirmer } from '../safety/confirm.js';
import { ALREADY_LISTENING, LISTEN_LOCK_FAILED, claimListenLock } from './listen-lock.js';
import { endLeftoverServes } from './leftover-serves.js';
import { newServeInstance, serveLockPath, sweepServeLocks } from '../server/instance.js';
import { commandFilePath, toolLogPath } from '../server/tool-log.js';
import { buildReport, formatReport } from '../telemetry/cli.js';
import { purgeIncidents, recordIncident } from '../telemetry/incidents.js';
import { LatencyMonitor } from '../telemetry/latency.js';
import { DailyLimit } from './daily-limit.js';
import { defaultDesktopDeps } from '../desktop/system.js';
import { listApps } from '../desktop/resolve.js';
import { classify } from './grammar/classify.js';
import { builtinLists } from './grammar/sites.js';
import type { BrowserName, Confirmer } from '../types.js';
import { LISTEN_USAGE, parseListenArgs } from './args.js';
import { localTimeLine } from './local-time.js';
import { Assistant, type CommandReport, type CommandRunner, type Trust } from './assistant.js';
import { echoMicLoader } from './echo-mic.js';
import { HELPER_EXECUTABLE, helperAppPath } from '../helper/paths.js';
import { MicrophoneSource, listInputDevices, resolveDeviceIndex, wavFileSource, type AudioSource } from './audio.js';
import {
  ClaudeRunner,
  memoryForTrust,
  buildClaudeArgs,
  formatTiming,
  mcpConfig,
  stephenCliBuilt,
  stephenCliPath,
  writeMcpConfig,
  type ClaudeOutcome,
  type ClaudeSettings,
  type ServeInstance,
  type SpawnFn,
  type ClaudeFlagProbe,
  PERSONA_FILE,
  removePersonaFile,
  probeClaudeFlags,
  resolvePersonaFile,
  EFFORT_FLAG,
} from './claude.js';
import { ToolLogRunner, editResendAudit, finishCommand, historyRecorder } from './command-log.js';
import { Conversation, ConversationRunner, WarmConversationRunner, memoryKey, settingsText } from './conversation.js';
import { WarmClaude, probeWarmProtocol, type WarmClaudeOptions } from './warm-claude.js';
import { ReplayRecorder } from '../replay/recorder.js';
import { claudeTranscriptDir, purgeTranscripts, removeSessionTranscript } from './transcripts.js';
import { DEFAULT_ASR_MODEL, VoiceConfigError, parseVoiceConfig, type AsrModelId, type VoiceConfig } from './config.js';
import { SherpaSpotter, SherpaTranscriber, SherpaVad, writeKeywordsFile, type Spotter, type Transcriber, type Vad } from './engine.js';
import { soundControl, type SoundControl } from './media-command.js';
import { HELPER_HINT, HelperBridge, PTT_NEEDS_HELPER, assistantHooks, loadHelperClient, type HelperLink } from './helper-link.js';
import { Listener } from './listener.js';
import { MemoryRouter } from './memory-router.js';
import { ensureModels, isInstalled, modelPaths, modelsDir, requiredArchives, resolveAsrModel, type Downloader, type ModelEvent, type ModelPaths } from './models.js';
import { AfplayChimes, silentChimes, silentSpeaker, type Chimes, type Speaker } from './speech.js';
import { cleanTypedCommand } from './transcript.js';
import { ownerZone } from '../accounts/calendar.js';
import { accountsStatus, phoneAccountRow } from '../app/accounts-status.js';
import { personalSummary } from '../app/personal.js';
import { macNotify, macNotifyTitled, type NotifyFn, type NotifyTitledFn } from '../timers/notify.js';
import { TimerRouter } from '../timers/router.js';
import { TimerStore } from '../timers/store.js';
import { JobsConfigError, parseJobsConfig, type JobsConfig } from '../jobs/config.js';
import { appJobs } from './job-rows.js';
import { FinishWatcher } from '../jobs/finish.js';
import { JobManager } from '../jobs/manager.js';
import { purgeJobs } from '../jobs/state.js';
import { JobRouter } from '../jobs/router.js';
import { PhoneServer } from '../phone/server.js';
import { isPhoneOn, phoneAuth, stopPhoneLink, type PhoneAuth } from '../phone/setup.js';
import type { SpawnFn as JobSpawnFn } from '../jobs/runner.js';

export { LISTEN_USAGE } from './args.js';

const ECHO_NEEDS_DEFAULT_MIC = 'Note: echo cancellation works only on a Mac with the default microphone. Using the normal microphone.';
const ECHO_FELL_BACK = 'Note: echo cancellation did not work, so Stephen uses the normal microphone. If it keeps happening, run `stephen install-helper`.';
export const MIC_PERMISSION_HINT =
  'The microphone is sending pure silence. On macOS that usually means your terminal app has no Microphone ' +
  'permission: System Settings → Privacy & Security → Microphone → turn on your terminal (Terminal, iTerm…), then restart it.';

export interface Engines {
  spotter: Spotter;
  vad: Vad;
  transcriber: Transcriber;
}

/** Everything runListen touches outside itself — injectable for tests. */
export interface ListenEnv {
  /** F9b: model download progress as code words (voice-setup --json-progress). */
  onModelEvent?: (e: ModelEvent) => void;
  loadConfig?: () => {
    home: string;
    voice: Record<string, unknown>;
    memory?: Record<string, unknown>;
    history?: Record<string, unknown>;
    app?: Record<string, unknown>;
    accounts?: Record<string, unknown>;
    jobs?: Record<string, unknown>;
    auditLogPath?: string;
    defaultBrowser?: BrowserName;
    /** The owner's safety lists (T6: private fields hidden in audit.recent). Absent = the built-in lists only. */
    safety?: { blockedDomains: string[]; sensitiveDomains: string[] };
  };
  /** Shown in the Stephen window's Settings (default: configFilePath()). */
  configPath?: string;
  out?: (line: string) => void;
  err?: (line: string) => void;
  speaker?: Speaker;
  chimes?: Chimes;
  spawn?: SpawnFn;
  env?: NodeJS.ProcessEnv;
  source?: AudioSource;
  engines?: (paths: ModelPaths, cfg: VoiceConfig, workDir: string) => Promise<Engines>;
  download?: Downloader;
  /** Models folder (default <home>/models). */
  modelsRoot?: string;
  /** Path of dist/cli.js for the MCP config (default: this install's). */
  cliPath?: string;
  /** Install SIGINT/exit handlers (default true). */
  signals?: boolean;
  onTranscript?: (raw: string, command: string, ms: number) => void;
  killGraceMs?: number;
  /**
   * Calls `onEnter` when the user presses Enter (re-arms the wake word during the post-command cooldown);
   * returns an unsubscribe function. Default: watch stdin when it is a terminal and `signals` is on.
   */
  keys?: (onEnter: () => void) => () => void;
  /** Timer/reminder notification (tests); default: macOS notification. */
  notify?: (text: string) => void;
  /** Job-finished notification (tests); default: macOS notification with a title. */
  jobNotify?: NotifyTitledFn;
  /** Notices for phone requests (tests); default macOS notifications. */
  phoneNotify?: NotifyTitledFn;
  /** How often finished jobs are looked for, ms (tests); default 10 s. */
  jobPollMs?: number;
  /**
   * Stephen Helper (push-to-talk, Esc, audio.playing, menu-bar state): returns an un-started link, or null when
   * there is none. Default: the real client from src/helper/client.ts, loaded lazily (missing → null).
   */
  helper?: (home: string) => Promise<HelperLink | null> | HelperLink | null;
  /** Volume and media keys for a wake word over playing sound (tests). Default: the real ones, unless `helper` is a fake. */
  sound?: SoundControl | null;
  /** Clock for the follow-up window (tests). */
  now?: () => number;
  /** Asks before a wake-word "remember …" and "forget everything" (default: a macOS dialog, Deny default, 120 s). */
  confirmer?: Confirmer;
  /** Clock for memory and history (tests). */
  date?: () => Date;
  /** Starts a job's supervisor (tests); default: `node dist/cli.js jobs _run <meta folder>`, detached. */
  jobSpawn?: JobSpawnFn;
}

/** How long the memory dialogs wait before they count as Deny. */
export const MEMORY_DIALOG_TIMEOUT_SEC = 120;

/** Start the helper link; null when unavailable (never throws). */
async function connectHelper(env: ListenEnv, home: string): Promise<{ bridge: HelperBridge } | { reason: string }> {
  let link: HelperLink | null;
  try {
    link = await (env.helper ?? loadHelperClient)(home);
  } catch (e) {
    return { reason: (e as Error).message };
  }
  if (!link) return { reason: 'Stephen Helper is not installed' };
  // A dropped helper connection is an incident (code word only). onConnection(false) never fires on our own close.
  link.onConnection?.((up) => {
    if (!up) recordIncident(home, { part: 'helper', code: 'helper_lost', stage: 'run' });
  });
  return HelperBridge.connect(link);
}

/** 128 + the signal number, the exit code a shell reports for a process a signal ended. */
export const TERMINATE_EXIT_CODE = { SIGTERM: 143, SIGHUP: 129 } as const;

/**
 * SIGTERM or SIGHUP: no second chance like Ctrl-C. Kill Claude first, because `exit` handlers cannot wait for it,
 * then exit so the `exit` handler closes the sockets and removes the lock.
 */
export function terminateNow(signal: keyof typeof TERMINATE_EXIT_CODE, killClaude: () => void, exit: (code: number) => void): void {
  killClaude();
  exit(TERMINATE_EXIT_CODE[signal]);
}

/** Enter on a terminal stdin (line mode, so Ctrl-C still raises SIGINT). No-op when stdin isn't a terminal. */
export function watchEnterKey(onEnter: () => void): () => void {
  const stdin = process.stdin;
  if (!stdin.isTTY) return () => undefined;
  const onData = () => onEnter();
  stdin.on('data', onData);
  stdin.resume();
  return () => {
    stdin.off('data', onData);
    stdin.pause(); // let the process exit once listening ends
  };
}

function spotterOptions(cfg: VoiceConfig, workDir: string) {
  return {
    wakePhrases: cfg.wakePhrases,
    stopPhrase: cfg.stopPhrase,
    threshold: cfg.keywordsThreshold,
    bareThreshold: cfg.bareWakeThreshold,
    score: cfg.keywordsScore,
    workDir,
  };
}

export async function createEngines(paths: ModelPaths, cfg: VoiceConfig, workDir: string): Promise<Engines> {
  const spotter = new SherpaSpotter(paths, spotterOptions(cfg, workDir));
  const vad = new SherpaVad(paths.vad, cfg.silenceSec);
  const transcriber = await SherpaTranscriber.create(paths);
  return { spotter, vad, transcriber };
}

/** `--dry-run`: print the exact claude argv instead of running it. */
class DryRunRunner implements CommandRunner {
  constructor(
    private readonly settings: ClaudeSettings,
    private readonly out: (line: string) => void,
  ) {}
  async run(prompt: string): Promise<ClaudeOutcome> {
    const argv = [this.settings.claudePath, ...buildClaudeArgs(prompt, this.settings)];
    this.out(`claude argv (dry run): ${JSON.stringify(argv)}`);
    return { kind: 'ok', text: 'Dry run: Claude was not started.', sessionId: null, costUsd: null, turns: null };
  }
  cancel(): boolean {
    return false;
  }
}

interface LoadedVoice {
  home: string;
  /** accounts.timeZone if valid, else the Mac's zone (timers, reminders). */
  timeZone: string;
  cfg: VoiceConfig;
  memory: MemoryConfig;
  history: HistoryConfig;
  app: AppConfig;
  jobs: JobsConfig;
  /** Raw "accounts" section (accounts.status). */
  accounts: unknown;
  defaultBrowser: BrowserName;
  auditLogPath: string | null;
  /** The safety lists (built-in plus the owner's), for hiding private fields in audit.recent (T6). */
  lists: PolicyLists;
}

const safetyLists = (c: ReturnType<NonNullable<ListenEnv['loadConfig']>>): PolicyLists =>
  compileLists({ blockedDomains: c.safety?.blockedDomains ?? [], sensitiveDomains: c.safety?.sensitiveDomains ?? [] });

function loadVoice(env: ListenEnv, err: (l: string) => void): LoadedVoice | null {
  try {
    const c = (env.loadConfig ?? loadConfig)();
    return {
      home: c.home,
      timeZone: ownerZone(typeof c.accounts?.timeZone === 'string' ? c.accounts.timeZone : undefined),
      cfg: parseVoiceConfig(c.voice),
      memory: parseMemoryConfig(c.memory),
      history: parseHistoryConfig(c.history),
      app: parseAppConfig(c.app),
      jobs: parseJobsConfig(c.jobs),
      accounts: c.accounts ?? {},
      defaultBrowser: c.defaultBrowser ?? 'zen',
      auditLogPath: c.auditLogPath ?? null,
      lists: safetyLists(c),
    };
  } catch (e) {
    const known = e instanceof VoiceConfigError || e instanceof MemoryConfigError || e instanceof HistoryConfigError || e instanceof AppConfigError || e instanceof JobsConfigError;
    err(known ? (e as Error).message : `Config: ${(e as Error).message}`);
    return null;
  }
}

async function setupModels(
  root: string,
  cfg: VoiceConfig,
  asr: AsrModelId,
  workDir: string,
  env: ListenEnv,
  out: (l: string) => void,
): Promise<ModelPaths> {
  const installed = await ensureModels(root, requiredArchives(asr), { log: out, download: env.download, ...(env.onModelEvent ? { onEvent: env.onModelEvent } : {}) });
  const paths = modelPaths(root, asr);
  // Tokenize the configured phrases now, so a phrase the model can't spot fails here with a clear message.
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  try {
    writeKeywordsFile(paths, spotterOptions(cfg, workDir));
  } catch (e) {
    throw new KeywordsError((e as Error).message);
  }
  if (installed.length) out(`Speech models ready in ${root}.`);
  return paths;
}

/** The models are in place but the wake phrase cannot be used (F9b review: not an internet problem). */
class KeywordsError extends Error {}

/**
 * One voice-setup at a time per models folder (F9b review): `<root>/.voice-setup.lock` holds the pid. A lock whose pid
 * is gone is taken over. Returns a release function, or null when another live run holds it.
 */
function lockModels(root: string): (() => void) | null {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const lock = join(root, '.voice-setup.lock');
  const take = `${lock}.takeover`;
  const create = (path: string): boolean => {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  };
  const holderAlive = (): boolean => {
    try {
      const pid = Number(readFileSync(lock, 'utf8').trim());
      return Number.isInteger(pid) && pid > 0 && pid !== process.pid && isPidAlive(pid);
    } catch {
      return false; // gone, or unreadable: nobody holds it
    }
  };
  const release = () => rmSync(lock, { force: true });
  if (create(lock)) return release;
  if (holderAlive()) return null;
  // A dead run's lock: one taker at a time (O_EXCL on a second file, #401 review), so two runs never both remove it
  // and both go on. The taker checks again under its own lock; the other one says busy.
  if (!create(take)) {
    try {
      if (Date.now() - statSync(take).mtimeMs > 60_000) rmSync(take, { force: true }); // a taker that died
    } catch {
      // already gone
    }
    return null;
  }
  try {
    if (holderAlive()) return null;
    rmSync(lock, { force: true });
    return create(lock) ? release : null;
  } finally {
    rmSync(take, { force: true });
  }
}

/** `stephen voice-setup`: download + verify + extract the speech models (never re-downloads). */
export async function runVoiceSetup(argv: string[], env: ListenEnv = {}): Promise<number> {
  const out = env.out ?? ((l: string) => console.log(l));
  const err = env.err ?? ((l: string) => console.error(l));
  if (argv.includes('--help') || argv.includes('-h')) {
    out('stephen voice-setup   Download the "Hey Stephen" speech models (wake word, VAD, speech-to-text) into <stephen home>/models');
    return 0;
  }
  // F9b: --json-progress prints only code-word JSON lines (the setup sheet's own text goes with each), no free text.
  const json = argv.length === 1 && argv[0] === '--json-progress';
  if (argv.length && !json) {
    err(`Unknown option "${argv[0]}". Usage: stephen voice-setup [--json-progress]`);
    return 2;
  }
  const emit = (e: object) => out(JSON.stringify(e));
  const loaded = loadVoice(env, json ? () => {} : err);
  if (!loaded) {
    if (json) emit({ event: 'failed', reason: 'config' });
    return 2;
  }
  const root = env.modelsRoot ?? modelsDir(loaded.home);
  const release = lockModels(root);
  if (!release) {
    if (json) emit({ event: 'failed', reason: 'busy' });
    else err('Another voice-setup is running for these models. Wait for it to finish, then run this again.');
    return 1;
  }
  try {
    return await voiceSetupLocked(root, loaded, json, emit, env, out, err);
  } finally {
    release();
  }
}

async function voiceSetupLocked(
  root: string,
  loaded: NonNullable<ReturnType<typeof loadVoice>>,
  json: boolean,
  emit: (e: object) => void,
  env: ListenEnv,
  out: (l: string) => void,
  err: (l: string) => void,
): Promise<number> {
  if (json) {
    try {
      const asr = loaded.cfg.asrModel ?? DEFAULT_ASR_MODEL;
      await setupModels(root, loaded.cfg, asr, join(loaded.home, 'voice'), { ...env, onModelEvent: emit }, () => {});
      emit({ event: 'done' });
      return 0;
    } catch (e) {
      emit({ event: 'failed', reason: e instanceof KeywordsError ? 'keywords' : 'download' });
      return 1;
    }
  }
  try {
    const asr = loaded.cfg.asrModel ?? DEFAULT_ASR_MODEL;
    await setupModels(root, loaded.cfg, asr, join(loaded.home, 'voice'), env, out);
    const wakes = loaded.cfg.wakePhrases.map((p) => `"${p}"`).join(', ');
    out(`Models: ${root} (speech-to-text: ${asr}). Wake phrases ${wakes}; stop phrase "${loaded.cfg.stopPhrase}".`);
    out('Next: `stephen listen` (allow Microphone access for your terminal app when macOS asks).');
    return 0;
  } catch (e) {
    err(`voice-setup failed: ${(e as Error).message}`);
    return 1;
  }
}

export async function runListen(argv: string[], env: ListenEnv = {}): Promise<number> {
  const out = env.out ?? ((l: string) => console.log(l));
  const err = env.err ?? ((l: string) => console.error(l));
  const args = parseListenArgs(argv);
  if ('error' in args) {
    err(`${args.error}\n\n${LISTEN_USAGE}`);
    return 2;
  }
  if (args.help) {
    out(LISTEN_USAGE);
    return 0;
  }
  if (args.setup) return runVoiceSetup([], env);
  const loaded = loadVoice(env, err);
  if (!loaded) return 2;
  const { home } = loaded;
  const cfg: VoiceConfig = {
    ...loaded.cfg,
    device: args.device ?? loaded.cfg.device,
    speak: args.speak ?? loaded.cfg.speak,
    chimes: args.chimes ?? loaded.cfg.chimes,
  };

  if (args.listDevices) {
    try {
      const devices = listInputDevices();
      if (!devices.length) out('No microphones found.');
      devices.forEach((d, i) => out(`${i}: ${d}`));
      return 0;
    } catch (e) {
      err((e as Error).message);
      return 1;
    }
  }

  // Two listeners would run every command twice (NFR section 4). A `--text` one-shot runs next to a listener by design.
  if (args.text === null && !args.dryRun) {
    let free: boolean;
    try {
      free = claimListenLock(home);
    } catch (e) {
      console.error(`[stephen] listen lock: ${(e as Error).message}`);
      err(LISTEN_LOCK_FAILED);
      return 1;
    }
    if (!free) {
      err(ALREADY_LISTENING);
      return 1;
    }
  }

  const voiceDir = join(home, 'voice');
  const workDir = join(voiceDir, 'workdir');
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  const cliPath = env.cliPath ?? stephenCliPath();
  // Follow-ups: one constant gate-state path for every server (the Conversation deletes it when a conversation ends).
  // Claude Code's own transcript of each voice session is deleted when the session is dropped and on history
  // purge/clear (review 5, R5-1).
  const transcripts = claudeTranscriptDir(workDir, env.env ?? process.env);
  const settingsNow = settingsText(env.loadConfig ?? loadConfig);
  const conversation = new Conversation({
    dir: voiceDir,
    windowSec: cfg.followUpWindowSec,
    log: err,
    now: env.now,
    onSessionDropped: (id) => void removeSessionTranscript(transcripts, id),
    // Memory or settings changed anywhere (router, app, `stephen memory`, `stephen connect`, a hand edit): don't resume (review 5, R5-2; #68).
    memoryKey: () => memoryKey([settingsNow(), ...(memoryStore ? memoryStore.listSync().map((i) => i.text) : [])]),
  });
  // Always named, also with follow-ups off (window 0: deleted before and after every command), so a serve that Claude
  // Code restarts behind our back still starts with the taint (docs/REVIEW-7.md R7-1).
  const sessionStatePath = conversation.statePath;
  if (!conversation.enabled) conversation.end(); // window 0: no leftovers from an earlier setting
  // History: one entry per command; the tool log (names only) is only written when history is on.
  const history = new HistoryStore({
    home,
    retentionDays: loaded.history.retentionDays,
    now: env.date,
    onPurge: (olderThanMs) => void purgeTranscripts(transcripts, olderThanMs, conversation.current()),
  });
  // Resume (ADR-007 v2): armed only by the owner's "Open in chat" click (app.sock chat.resume); the window's next
  // message takes it, any other command clears it.
  const resumeArm = new ResumeArm({ onChange: (on) => app?.resumeArmed(on) });
  if (!args.dryRun) history.purge(); // drop expired history (and old Claude transcripts) at start, not only on the next command (R5-6)
  const toolLog = history.enabled ? toolLogPath(home) : null;
  // The command id file goes with the tool log (plan A2): the runner that resets the log also writes the id.
  // Not for `--text`: that is a second process next to a running listener, and it must not relabel its command.
  const commandFile = toolLog && args.text === null ? commandFilePath(home) : null;
  // Settings > How Stephen talks: changed live by app.sock settings.set, read at the next command (persona, speak, voice).
  const configPath = env.configPath ?? configFilePath(env.env ?? process.env);
  const talk = new TalkStore(configPath, { ...talkFromConfig(cfg), speak: cfg.speak && !args.dryRun });
  // Spoken replies off (--no-speak or Settings): the serve gets --no-speak, so announce says nothing either (#756).
  const mcpConfigPath = await writeMcpConfig(voiceDir, process.execPath, cliPath, sessionStatePath, toolLog, null, 'trusted', commandFile, false, !cfg.speak);
  // A fresh `serve --instance` per Claude process (R7-1): the config is rewritten before each spawn (one Claude
  // process at a time: the next spawns only after the previous group is gone), and the runner checks the serve's lock.
  // A wake-word conversation's serve also gets `--trust wake` (R7-2: email shows only who and when).
  // A resumed chat's serve also gets `--assume-private-read` (ADR-007 v2, rule 5).
  const serveInstance = async (trust: Trust, assumePrivateRead = false): Promise<ServeInstance> => {
    const id = newServeInstance();
    const speak = talk.get().speak;
    return { id, lockPath: serveLockPath(home, id), speak, mcpConfigPath: await writeMcpConfig(voiceDir, process.execPath, cliPath, sessionStatePath, toolLog, id, trust, commandFile, assumePrivateRead, !speak) };
  };
  if (args.text === null && !args.dryRun) {
    const ended = await endLeftoverServes(home);
    if (ended) console.error(`[stephen] ended ${ended} command(s) a crashed listener left running`);
  }
  if (!args.dryRun) sweepServeLocks(home, Date.now() - 24 * 3600_000); // file times are real time: left behind by a killed listener
  const modelStore = new ModelStore(configPath, { model: cfg.claudeModel, effort: cfg.claudeEffort ?? null });
  let defaultBrowser = loaded.defaultBrowser;
  let echoCancel = cfg.echoCancel; // the saved value; the microphone keeps the one it started with
  const settings: ClaudeSettings = {
    claudePath: cfg.claudePath,
    maxTurns: cfg.maxTurns,
    model: cfg.claudeModel,
    effort: cfg.claudeEffort ?? null,
    modelPrefs: () => modelStore.get(),
    mcpConfigPath,
    followUps: conversation.enabled,
    aboutMe: cfg.aboutMe ?? null,
    talk: () => talk.get(),
    ...(args.dryRun ? {} : { serveInstance }),
  };
  // Check once that this Claude Code knows our lock-down flags: required ones missing → refuse (update Claude Code);
  // optional ones (--no-chrome, --no-session-persistence) missing → leave them out instead of failing every command.
  let probe: ClaudeFlagProbe | null = null;
  if (!args.dryRun && !env.spawn) {
    probe = await probeClaudeFlags(cfg.claudePath);
    if (probe && !probe.ok) {
      err(`Your Claude Code is too old for Stephen's voice lock-down (missing ${probe.missing.join(', ')}). Update it (claude update) and try again.`);
      return 1;
    }
    if (probe?.ok && probe.unsupportedOptional.size) {
      settings.unsupportedOptionalFlags = probe.unsupportedOptional;
      err(`Note: this Claude Code doesn't know ${[...probe.unsupportedOptional].join(', ')}; running without them (update Claude Code for the faster lock-down).`);
    }
    // First-token time for the latency monitor: only when this Claude Code lists the flag (warm process only).
    if (probe?.ok && probe.partialMessages) settings.partialMessages = true;
  }
  // Persona (+ aboutMe + memory) in a 0600 file instead of argv when this Claude Code takes the flag (voice.personaFile).
  if (resolvePersonaFile(cfg.personaFile, probe)) settings.personaFile = join(voiceDir, PERSONA_FILE);
  if (args.dryRun) out(`MCP config (${mcpConfigPath}): ${JSON.stringify(mcpConfig(process.execPath, cliPath, sessionStatePath, toolLog, null, 'trusted', commandFile, false, !cfg.speak))}`);
  else if (!stephenCliBuilt(cliPath)) err(`Note: ${cliPath} does not exist yet — run \`npm run build\` first, or Claude can't start Stephen's tools.`);

  // Memory (memory.enabled): "remember …" / "forget …" are handled before Claude, and the saved texts reach Claude
  // through the persona, read fresh before every run.
  const audit = loaded.auditLogPath ? new AuditLog({ path: loaded.auditLogPath }) : null;
  const memoryStore = loaded.memory.enabled
    ? new MemoryStore({ home, maxItems: loaded.memory.maxItems, audit: audit ?? undefined, now: env.date })
    : null;
  // A dry run changes nothing: no memory commands (they would save), no history.
  const memoryRouter = memoryStore && !args.dryRun
    ? new MemoryRouter({
        store: memoryStore,
        confirmWakeWord: loaded.memory.confirmWakeWord,
        confirmer: env.confirmer ?? new DialogConfirmer({ timeoutSec: MEMORY_DIALOG_TIMEOUT_SEC }),
        now: env.date,
        log: err,
      })
    : null;
  const memoryTexts = memoryStore ? () => memoryStore.listSync().map((i) => i.text) : undefined;
  const claude = args.dryRun
    ? null
    : new ClaudeRunner({
        ...settings,
        cwd: workDir,
        env: env.env,
        spawn: env.spawn,
        killGraceMs: env.killGraceMs,
        onTiming: (t) => out(formatTiming(t)),
        memory: memoryTexts,
      });
  // Phase 3 (voice.warm, docs/ADR-003): the live listener keeps ONE warm Claude Code per conversation, started on the
  // wake word / F5. Checked once here; if the stream protocol doesn't answer, every command uses one claude -p as
  // before. `--text` (one command, follow-ups across processes) and `--dry-run` stay one-shot.
  let warm: WarmConversationRunner | null = null;
  if (claude && cfg.warm && args.text === null) {
    const warmOpts: WarmClaudeOptions = { ...settings, cwd: workDir, env: env.env, spawn: env.spawn, killGraceMs: env.killGraceMs, now: env.now };
    const why = await probeWarmProtocol(warmOpts);
    if (why) err(`Note: Claude Code's stream mode didn't answer (${why}); using one claude -p per command instead. Set "voice": {"warm": false} to skip this check.`);
    else {
      const memoryNow = (): readonly string[] => {
        try {
          return memoryTexts?.() ?? [];
        } catch {
          return [];
        }
      };
      warm = new WarmConversationRunner({
        conversation,
        start: (key, trust, assumePrivateRead) => new WarmClaude(warmOpts, key, memoryForTrust(trust, memoryNow), trust, assumePrivateRead),
        speak: () => talk.get().speak,
        onTiming: (t) => out(formatTiming(t)),
        now: env.now,
        log: err,
      });
    }
  }
  // Dry runs never resume (nothing ran before them); real runs continue a conversation inside the follow-up window.
  const inner: CommandRunner | null = warm ?? (claude ? new ConversationRunner(claude, conversation) : null);
  const toolRunner = inner && toolLog ? new ToolLogRunner(inner, toolLog, err, commandFile) : null;
  const runner: CommandRunner = toolRunner ?? inner ?? new DryRunRunner(settings, out);
  const recordHistory = args.dryRun ? undefined : historyRecorder(history, toolRunner ? () => toolRunner.tools() : null, err);
  // The Stephen window (app.sock): started once the listener exists; until then (and with --text) it stays null.
  let app: AppServer | null = null;
  let phone: PhoneServer | null = null;
  // Latency monitor (plan A2): ids, code words and times only. The listener begins voice triggers; typed, phone and
  // --text commands begin here, when the assistant starts them.
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  const latency = args.dryRun
    ? null
    : new LatencyMonitor({ home, log: err, loop: { reset: () => loopDelay.reset(), p99Ms: () => loopDelay.percentile(99) / 1e6 } });
  try {
    latency?.purge();
    if (!args.dryRun) purgeIncidents(home);
  } catch (e) {
    err(`Note: couldn't clear old latency logs (${(e as Error).message}).`);
  }
  // Shadow mode (plan 2.5, E6a): the classifier only labels the latency row with its tier and reason code. Its text
  // outputs never leave this function, and nothing it says changes what Stephen does. Sites: the code-owned built-in list
  // (no owner aliases exist yet).
  // The same app list feeds name correction (R49). It stays in memory only: never written, logged or sent as a list.
  let ownerApps: string[] = [];
  let appsReadAt = -Infinity;
  const refreshApps = () => {
    if (Date.now() - appsReadAt < 10 * 60_000) return;
    appsReadAt = Date.now();
    void listApps(defaultDesktopDeps()).then((l) => (ownerApps = l.map((a) => a.name))).catch(() => undefined);
  };
  refreshApps();
  const shadowTier = (id: string, said: string) => {
    try {
      const k = classify(said, builtinLists(ownerApps));
      latency?.note(id, k.tier === 1 ? { tier: 1 } : { tier: 2, reason: k.reason });
    } catch (e) {
      err(`Note: could not label the latency row (${(e as Error).message}).`);
    }
  };
  const onStart = (c: { id: string; source: CommandReport['source']; said: string }) => {
    resumeArm.commandStarted(c.source); // wake word, F5, phone, --text: never a resumed chat
    latency?.begin(c.id, c.source === 'voice-ptt' ? 'ptt' : c.source === 'voice-wake' ? 'wake' : c.source);
    latency?.mark(c.id, 'commandStart');
    shadowTier(c.id, c.said);
    speaking = { id: c.id, marked: false };
    // One-shot runs do not wait until the old serve is gone, so a question's "From:" label would not be certain.
    app?.heard(c.said, c.source, warm ? c.id : undefined);
  };
  // The command whose reply is being spoken (one at a time). Its first player start is `firstAudio`.
  let speaking: { id: string; marked: boolean } | null = null;
  const onAudio = () => {
    if (!speaking || speaking.marked) return;
    speaking.marked = true;
    latency?.mark(speaking.id, 'firstAudio');
  };
  let lastTts: () => string | null = () => null;
  /** The last command's finishCommand: --text waits for it, so the history line is on disk before the process exits. */
  let finishing: Promise<void> = Promise.resolve();
  const onDone = (r: CommandReport) => {
    const end = Date.now();
    latency?.mark(r.id, 'replyReady', end - Math.max(0, r.ms - r.replyMs));
    latency?.mark(r.id, 'done', end);
    const heard = speaking?.id === r.id && speaking.marked;
    if (speaking?.id === r.id) speaking = null;
    const calls = r.ranClaude && toolRunner ? toolRunner.tools() : [];
    // Names and times only (ToolCallRecord's cmd, isError and the rest stay out). start: model times exist only for the
    // warm process; a follow-up is --resume; anything else is a fresh one-shot process (inference from what Node sees).
    latency?.end(r.id, r.result, {
      route: r.route,
      followUp: r.followUp,
      turns: r.turns,
      ...(r.model ? { model: r.model } : {}),
      ...(r.ranClaude ? { start: r.model || r.followUp ? 'warm' : 'cold' } : {}),
      ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
      ...(r.failure ? { failure: r.failure } : {}),
      ...(calls.length ? { tools: calls.map((t) => ({ name: t.tool, ms: t.ms })) } : {}),
      ...(r.silenceMs !== undefined ? { silenceMs: r.silenceMs } : {}),
      ...(heard && lastTts() ? { tts: lastTts()! } : {}),
    });
    finishing = finishCommand(r, calls, { audit, record: recordHistory, app, log: err, end, isPrivateUrl: (u) => isPrivateUrl(u, loaded.lists) }).then(() => {
      // ADR-010: one audit line per edit and resend (ids and the old source, no text), after the steps were read.
      const line = editResendAudit(r);
      if (line && audit) return audit.append(line).catch((e: unknown) => err(`Note: could not audit the edit (${(e as Error).message}).`));
    });
  };
  // Voice output: ElevenLabs → Kokoro → say fallback chain (src/voice/tts), starting at the chosen voice (voice.tts).
  // Tests inject env.speaker. The speaker is rebuilt when the voice setting changes, and silent when speak is off.
  let speaker: Speaker = silentSpeaker;
  if (!args.dryRun) {
    if (env.speaker) speaker = env.speaker;
    else {
      let current: { voice: string; tts: TtsSpeaker } | null = null;
      const ttsFor = (): TtsSpeaker => {
        const voice = talk.get().voice;
        if (current?.voice !== voice) current = { voice, tts: createTts({ ...cfg, tts: voice }, { home, log: err, onAudio }) };
        const tts = current.tts;
        lastTts = () => tts.lastProvider;
        return tts;
      };
      if (talk.get().speak) {
        void ttsFor().warm().catch((e: unknown) => err(`Note: the voice could not warm up (${(e as Error).message}).`));
      }
      speaker = { speak: (t) => ttsFor().speak(t) };
    }
  }
  const chimes = cfg.chimes && !args.dryRun ? (env.chimes ?? new AfplayChimes()) : silentChimes;
  // Timers and reminders ("set a timer for 10 minutes", "remind me at 5 to …"): handled before Claude, fired by
  // this process while it listens. A dry run changes nothing.
  let alertTimers: (text: string) => void = () => undefined;
  const timerStore = args.dryRun ? null : new TimerStore({ home, now: env.now, log: err, onFire: (items) => alertTimers(timerRouter!.alertText(items)) });
  const timerRouter = timerStore
    ? new TimerRouter({
        store: timerStore,
        timeZone: loaded.timeZone,
        confirmer: env.confirmer ?? new DialogConfirmer({ timeoutSec: MEMORY_DIALOG_TIMEOUT_SEC }),
        ...(env.now ? { now: env.now } : {}),
      })
    : null;
  // Background jobs ("start a job to …", docs/ADR-004): handled before Claude, and every start asks in a native dialog.
  // A dry run changes nothing.
  const jobManager =
    args.dryRun || !loaded.jobs.enabled
      ? null
      : new JobManager({
          home,
          config: loaded.jobs,
          modelPrefs: () => {
            const p = modelStore.get();
            return settings.unsupportedOptionalFlags?.has(EFFORT_FLAG) ? { ...p, effort: null } : p;
          },
          timeZone: loaded.timeZone,
          claudePath: cfg.claudePath,
          auditLogPath: loaded.auditLogPath,
          audit,
          env: env.env ?? process.env,
          cliPath,
          ...(env.jobSpawn ? { spawn: env.jobSpawn } : {}),
          ...(env.now ? { now: env.now } : {}),
          // The same daily cost limit as a model run (DailyLimit below, read at each start): at 100% no new job.
          dailyLimitUsed: (): boolean => dailyLimit?.allowed() === false,
        });
  if (jobManager) {
    try {
      purgeJobs(home, loaded.jobs.keepDays, env.now?.());
    } catch (e) {
      err(`Note: couldn't clear old job logs (${(e as Error).message}).`);
    }
  }
  const jobRouter = jobManager
    ? new JobRouter({
        jobs: jobManager,
        confirmer: env.confirmer ?? new DialogConfirmer({ timeoutSec: MEMORY_DIALOG_TIMEOUT_SEC }),
        print: out,
        ...(env.now ? { now: env.now } : {}),
      })
    : null;
  // Daily cost limit (docs/NFR-STEPHEN.md section 6). The config is read again on every check, so an edit applies at
  // once; a config that no longer parses keeps the value Stephen started with. A dry run costs nothing: no limit.
  const dailyLimit = latency
    ? new DailyLimit({
        limit: () => {
          try {
            return parseVoiceConfig((env.loadConfig ?? loadConfig)().voice).dailyLimit;
          } catch (e) {
            err(`Note: config could not be read, so the daily limit stays at the start value (${(e as Error).message}).`);
            return cfg.dailyLimit;
          }
        },
        records: () => latency.read(1),
        // A job's cost counts on the day it ended (or started, while it runs). Jobs keep their own budget too.
        jobSpend: (day) => (jobManager?.list() ?? []).reduce((sum, j) => (j.costUsd !== null && localDate(new Date(j.endedAt ?? j.startedAt ?? j.createdAt)) === day ? sum + j.costUsd : sum), 0),
        log: err,
      })
    : null;
  let finishWatcher: FinishWatcher | null = null;
  const makeAssistant = (bridge: HelperBridge | null) => {
    const hooks = assistantHooks(bridge);
    return new Assistant({
      runner,
      localTimeLine: () => localTimeLine(),
      speaker,
      chimes,
      speak: () => talk.get().speak,
      status: out,
      memory: memoryRouter,
      timers: timerRouter,
      jobs: jobRouter,
      limit: dailyLimit,
      onDone,
      onStart,
      ...hooks,
      onPhase: (p) => {
        hooks.onPhase?.(p);
        if (p === 'running') app?.setState('working');
        else if (p === 'speaking') app?.setState('speaking');
      },
    });
  };
  // The phone config's sign-in for the Accounts tab: `claude auth status` takes about a second, so it is cached.
  let signIn: { at: number; value: Promise<PhoneAuth> } | null = null;
  const phoneSignIn = (): Promise<PhoneAuth> => {
    if (!signIn || Date.now() - signIn.at > 5 * 60_000) signIn = { at: Date.now(), value: phoneAuth(home, cfg.claudePath) };
    return signIn.value;
  };
  const allAccounts = async () => {
    let accounts = loaded.accounts;
    try {
      accounts = (env.loadConfig ?? loadConfig)().accounts ?? {};
    } catch {
      /* the settings from the start */
    }
    const s = await accountsStatus(accounts, {}, home);
    return { ...s, accounts: [...s.accounts, phoneAccountRow({ on: isPhoneOn(home), ...(await phoneSignIn()) })] };
  };
  /** Serve <home>/run/app.sock for the Stephen window; null (with a note) when that isn't possible. */
  const startApp = async (l: Listener, a: Assistant, b: HelperBridge | null, rec: { recorder: ReplayRecorder | null; on: () => boolean }): Promise<AppServer | null> => {
    const server = new AppServer({
      home,
      // The window's next message after "Open in chat" takes the armed resume (ADR-007 v2). Stored turns go in only
      // through the one wrapper, under the content rule for that command's trust. An edited branch (ADR-010) sends
      // its branch view: the earlier turns it points to, then its own lines.
      queue: listenerQueue(l, a, () => {
        const conv = resumeArm.take();
        if (!conv) return null;
        const turns = () => branchView(history.all(), conv).lines;
        return { saved: () => turns().length > 0, prompt: (m: string, trust: Trust) => quotePrompt(turns(), trust, m) };
      }),
      resume: {
        arm: (conv: string) => {
          if (!history.enabled) return 'History is off, so there is no earlier chat to continue.';
          if (conversationEntries((o) => history.list(o), conv).length === 0) return 'That conversation is no longer saved.';
          resumeArm.arm(conv);
          return null;
        },
        cancel: () => resumeArm.clear(),
        armed: () => resumeArm.armed,
      },
      listening: () => l.micOn,
      model: () => modelStore.get().model ?? 'default',
      memory: memoryStore,
      ...(memoryStore ? { proposals: new ProposalStore({ home }) } : {}),
      endConversation: () => a.endConversation(),
      history,
      audit,
      isPrivateUrl: (url: string) => isPrivateUrl(url, loaded.lists),
      // Always allow (#547): config.json is read again on every save, so a new sensitiveDomains entry counts at once.
      permissions: { path: join(home, PERMISSIONS_FILE), lists: () => safetyLists((env.loadConfig ?? loadConfig)()) },
      settings: () => appSettings({ voice: cfg, memory: loaded.memory, history: loaded.history, app: loaded.app, configPath, talk: talk.get(), model: modelStore.get(), replay: rec.on(), echoCancel, defaultBrowser }),
      accounts: allAccounts,
      personal: async () => personalSummary({ aboutMe: cfg.aboutMe, accounts: await allAccounts(), jobsOn: jobManager !== null }),
      ...(jobManager && jobRouter ? { jobs: appJobs(jobManager, jobRouter) } : {}),
      speakReplies: loaded.app.speakReplies,
      setTalk: (c) => void talk.set(c),
      setModel: (c) => void modelStore.set(c),
      setBrowser: (b) => {
        writeDefaultBrowser(configPath, b);
        defaultBrowser = b;
      },
      setEcho: (on) => {
        writeEchoSwitch(configPath, on);
        echoCancel = on;
      },
      // The owner's Settings switch (app.sock replay.set / replay.delete, issue #48 PR 2).
      ...(rec.recorder ? { replay: { set: (on: boolean) => writeReplaySwitch(configPath, on), deleteAll: () => rec.recorder!.deleteAll(), on: rec.on } } : {}),
      openWindow: () => (b?.openWindow() ? null : "Stephen Helper isn't connected to stephen listen"),
      mediaKey: async (action) => {
        const r = b ? await b.media(action) : { ok: false as const, reason: "Stephen Helper isn't connected to stephen listen" };
        return r.ok ? null : r.reason;
      },
      control: appControl({ home, cliPath, log: err }),
      usage: async () => usageReport(warm?.contextUsage() ?? null, memoryTexts?.() ?? []),
      ...(latency
        ? {
            latency: (days: number) => {
              const report = buildReport(latency.read(days), days);
              return { triggers: report.triggers, text: formatReport(report) };
            },
          }
        : {}),
      log: err,
    });
    try {
      await server.start();
    } catch (e) {
      err(`Note: the Stephen window can't connect to this listener (${(e as Error).message}).`);
      return null;
    }
    return server;
  };
  /**
   * Serve <home>/run/phone.sock for the phone bridge (docs/ADR-005): phone commands go through the same listener queue
   * as voice and typed ones, as source 'phone'. Requests are refused unless `stephen phone on`. null (with a note)
   * when the socket can't be made.
   */
  const startPhone = async (l: Listener, a: Assistant): Promise<PhoneServer | null> => {
    const server = new PhoneServer({
      home,
      isOn: () => isPhoneOn(home),
      ask: (text) => l.submit(() => a.command(text, { source: 'phone', raw: text, speak: false }))?.then((r) => r.reply) ?? null,
      ...(jobRouter
        ? {
            jobStatus: async () => (await jobRouter.route("how's the job going", { source: 'phone' }))?.reply ?? 'No jobs.',
            startJob: (task: string, web: boolean) => jobRouter.startFromPhone(task, web),
          }
        : {}),
      audit,
      notify: env.phoneNotify ?? macNotifyTitled,
      log: err,
    });
    try {
      await server.start();
    } catch (e) {
      err(`Note: the phone link can't connect to this listener (${(e as Error).message}).`);
      return null;
    }
    return server;
  };
  let assistant = makeAssistant(null);
  let bridge: HelperBridge | null = null;
  let listener: Listener | null = null;
  let lastSigint = 0;
  const onSigint = () => {
    const now = Date.now();
    if (now - lastSigint < 2000) {
      claude?.killNow();
      warm?.killNow();
      process.exit(130);
    }
    lastSigint = now;
    if (listener ? listener.cancel('Ctrl-C') : assistant.cancel()) return;
    if (listener) {
      out('Bye.');
      listener.requestExit();
    } else {
      claude?.killNow();
      warm?.killNow();
      process.exit(130);
    }
  };
  // REVIEW-9 R9-4: a `phone on` from the window runs Remote Control as our child; it must not outlive us.
  const stopOurPhone = () => stopPhoneLink(home, { onlyIfPid: process.pid });
  const onExit = () => {
    stopOurPhone();
    claude?.killNow();
    warm?.killNow();
    app?.closeSync();
    phone?.closeSync();
    if (settings.personaFile) removePersonaFile(settings.personaFile);
  };
  const killClaudeNow = () => {
    claude?.killNow();
    warm?.killNow();
  };
  const onSigterm = () => terminateNow('SIGTERM', killClaudeNow, (code) => process.exit(code));
  const onSighup = () => terminateNow('SIGHUP', killClaudeNow, (code) => process.exit(code));
  const signals = env.signals ?? true;
  if (signals) {
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
    process.on('SIGHUP', onSighup);
    process.on('exit', onExit);
  }
  try {
    if (args.text !== null) {
      const text = cleanTypedCommand(args.text);
      if (!text) {
        err('--text is empty.');
        return 2;
      }
      out(`Heard: "${text}"`);
      const r = await assistant.handle(text, { source: 'cli', raw: text });
      await finishing;  // bounded: finishCommand waits at most the 400 ms audit read, then one sync append
      return r === 'ok' ? 0 : 1;
    }

    // Stephen Helper: push-to-talk, Esc, menu-bar state, and "is the Mac playing sound?". Not with --wav (a file
    // has no keyboard) or --no-helper; without it the wake word falls back to the fixed cooldown.
    const wakeWord = cfg.wakeWord && !args.pttOnly;
    const wantHelper = !args.noHelper && !(args.wav && !env.source);
    if (wantHelper) {
      const h = await connectHelper(env, home);
      if ('bridge' in h) bridge = h.bridge;
      else if (!wakeWord) {
        err(`${PTT_NEEDS_HELPER} (${h.reason})`);
        return 1;
      }
    }
    if (!bridge) {
      if (!wakeWord) {
        err(PTT_NEEDS_HELPER);
        return 1;
      }
      if (!args.noHelper && !args.wav) out(HELPER_HINT);
    }
    assistant = makeAssistant(bridge);

    const root = env.modelsRoot ?? modelsDir(home);
    let engines: Engines;
    try {
      const asr = await resolveAsrModel(root, cfg.asrModel);
      if (asr.note) out(asr.note);
      const paths = await setupModels(root, cfg, asr.id, voiceDir, env, out);
      engines = await (env.engines ?? createEngines)(paths, cfg, voiceDir);
    } catch (e) {
      err(`Could not start the speech engine: ${(e as Error).message}`);
      return 1;
    }
    let source: AudioSource;
    let echoLearned = false;
    try {
      if (env.source) source = env.source;
      else if (args.wav) source = await wavFileSource(args.wav);
      else {
        const device = (): number => resolveDeviceIndex(cfg.device, listInputDevices());
        device(); // a missing named device stops here, before app.sock, the phone and Claude start
        const echo = cfg.echoCancel && cfg.device === null && process.platform === 'darwin';
        if (cfg.echoCancel && !echo) err(ECHO_NEEDS_DEFAULT_MIC);
        const load = echo ? echoMicLoader({ argv: [join(helperAppPath(), 'Contents', 'MacOS', HELPER_EXECUTABLE), '--echo-mic'], onFallback: () => err(ECHO_FELL_BACK), onLearned: (on) => (echoLearned = on) }) : undefined;
        source = new MicrophoneSource(device, () => err(MIC_PERMISSION_HINT), load, { onRetry: err, onMic: (on) => listener?.setMic(on) });
      }
    } catch (e) {
      err((e as Error).message);
      return 1;
    }
    // Replay recorder (issue #48): off unless the owner turned it on, re-read on every F5 press. Saves only while a
    // Stephen window is connected to app.sock to show "Recording on" (issue #208): no app.sock, no recording.
    // start() purges clips older than 30 days even when it is off. Never awaited: it can't delay start-up.
    const replayOn = (): boolean => parseVoiceConfig((env.loadConfig ?? loadConfig)().voice).replay.enabled;
    const replay = args.dryRun
      ? null
      : new ReplayRecorder({
          home,
          enabled: () => app?.recordingAllowed() === true,
          log: (code) => err(`Note: ${code}`),
        });
    void replay?.start();
    listener = new Listener(
      {
        wakePhrase: cfg.wakePhrase,
        wakePhrases: cfg.wakePhrases,
        stopPhrase: cfg.stopPhrase,
        silenceSec: cfg.silenceSec,
        longSilenceSec: cfg.longSilenceSec,
        continueSec: cfg.continueSec,
        maxCommandSec: cfg.maxCommandSec,
        noSpeechTimeoutSec: cfg.noSpeechTimeoutSec,
        verifyWake: cfg.verifyWake,
        once: args.once,
        cooldownSec: cfg.cooldownSec,
        wakeWord,
        duckVolume: cfg.duckVolume,
      },
      {
        source,
        ...engines,
        assistant,
        chimes,
        latency,
        // A wake word over playing sound (issue #205). Tests with a fake helper never touch the real volume.
        audit,
        echoLearned: () => echoLearned,
        sound: env.sound !== undefined ? env.sound : !args.dryRun && !env.helper && process.platform === 'darwin' ? soundControl(defaultDesktopDeps(), () => bridge) : null,
        names: () => {
          refreshApps(); // in the background, never awaited on the command path
          return [...(memoryStore ? buildNameList(memoryStore.listSync().map((m) => m.text)) : []), ...plainAppNames(ownerApps)];
        },
        status: out,
        onTranscript: env.onTranscript,
        helper: bridge,
        onState: (s) => app?.setState(s),
        replay,
      },
    );
    if (loaded.app.enabled) app = await startApp(listener, assistant, bridge, {
        recorder: replay,
        on: () => {
          try {
            return replayOn();
          } catch {
            return false;
          }
        },
      });
    phone = await startPhone(listener, assistant);
    // Fire timers only while listening. The notification shows at once; the spoken alert waits in ONE queue until the
    // listener is idle (not recording, no command, nobody talking) and runs through listener.submit, so it counts as
    // busy while it speaks (review 6, R6-5). Gives up speaking after 10 minutes (the notification already showed).
    const notify: NotifyFn = env.notify ?? macNotify;
    const pending: string[] = [];
    let pumping = false;
    const pump = async (): Promise<void> => {
      if (pumping) return;
      pumping = true;
      try {
        const deadline = Date.now() + 10 * 60_000;
        while (pending.length && Date.now() < deadline) {
          const l = listener;
          const text = pending.join(' '); // read now: submit() runs the callback later, after pending is cleared
          const run = l ? l.submit(() => assistant.announce(text)) : null;
          if (run) {
            pending.length = 0;
            await run.catch(() => undefined);
          } else await sleep(500);
        }
        pending.length = 0;
      } finally {
        pumping = false;
      }
    };
    alertTimers = (text) => {
      out(`Timer: ${text}`);
      notify(text);
      pending.push(text);
      void pump();
    };
    // A job that finished while you were away (or just now): a notification, then the spoken summary when idle. The
    // summary is the job's own words (cleaned, untrusted): shown and spoken only, never given to Claude.
    const jobNotify: NotifyTitledFn = env.jobNotify ?? macNotifyTitled;
    if (jobManager) {
      finishWatcher = new FinishWatcher({
        home,
        list: () => jobManager.listAsync(), // async ps: the audio loop never waits on it (#202 B2)
        notify: jobNotify,
        say: (text) => {
          out(`Job: ${text}`);
          pending.push(text);
          void pump();
        },
        log: err,
        ...(env.now ? { now: env.now } : {}),
        ...(env.jobPollMs ? { pollMs: env.jobPollMs } : {}),
      });
      finishWatcher.start();
    }
    timerStore?.start();
    const keys = env.keys ?? (signals ? watchEnterKey : null);
    const current = listener;
    const unwatch = keys ? keys(() => void current.rearm()) : () => undefined;
    try {
      return await listener.run();
    } finally {
      unwatch();
    }
  } finally {
    stopOurPhone();
    timerStore?.stop();
    finishWatcher?.stop();
    await warm?.shutdown(); // listener exit ends the conversation: kill → close → reset
    if (settings.personaFile) removePersonaFile(settings.personaFile);
    await app?.close();
    app = null;
    await phone?.close();
    phone = null;
    bridge?.close();
    if (signals) {
      process.off('SIGINT', onSigint);
      process.off('SIGTERM', onSigterm);
      process.off('SIGHUP', onSighup);
      process.off('exit', onExit);
    }
  }
}

/** F9: are the speech models for the configured speech-to-text in place? (`stephen setup --status`). Reads only. */
export async function voiceModelsReady(env: ListenEnv = {}): Promise<boolean> {
  const loaded = loadVoice(env, () => {});
  if (!loaded) return false;
  const root = env.modelsRoot ?? modelsDir(loaded.home);
  for (const m of requiredArchives(loaded.cfg.asrModel ?? DEFAULT_ASR_MODEL)) if (!(await isInstalled(root, m))) return false;
  return true;
}
