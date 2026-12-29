/**
 * app.sock server (src/app/server.ts) over a real Unix socket in a temp home, with a fake command queue, a fake
 * audit log and the real memory / history stores.
 */
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { parseAppConfig } from '../../src/app/config.js';
import { APP_MAX_LINE_BYTES } from '../../src/app/protocol.js';
import {
  AppServer,
  ONLY_WINDOW_NEW_CHAT_MESSAGE,
  listenerQueue,
  MEMORY_GONE_MESSAGE,
  MEMORY_OFF_MESSAGE,
  ONLY_WINDOW_PERMISSIONS_MESSAGE,
  PERMISSION_MESSAGES,
  PROPOSAL_GONE_MESSAGE,
  appSocketPath,
  type AppCommandQueue,
  type AppServerOptions,
} from '../../src/app/server.js';
import { writeEchoSwitch } from '../../src/app/echo.js';
import { appSettings } from '../../src/app/settings.js';
import type { AppControl } from '../../src/app/control.js';
import { accountsStatus } from '../../src/app/accounts-status.js';
import { personalSummary } from '../../src/app/personal.js';
import { parseHistoryConfig } from '../../src/history/config.js';
import { HistoryStore, localDate } from '../../src/history/store.js';
import { parseMemoryConfig } from '../../src/memory/config.js';
import { MEMORY_MESSAGES, MemoryStore } from '../../src/memory/store.js';
import { ProposalStore } from '../../src/memory/proposals.js';
import type { AuditEntry } from '../../src/types.js';
import { Assistant, type CommandReport } from '../../src/voice/assistant.js';
import type { MemoryRouter } from '../../src/voice/memory-router.js';
import { parseVoiceConfig } from '../../src/voice/config.js';
import { TalkStore, talkFromConfig } from '../../src/app/talk.js';
import { ModelStore } from '../../src/app/model.js';
import { writeDefaultBrowser } from '../../src/app/browser.js';
import { loadConfig } from '../../src/config.js';
import { AppConfirmer } from '../../src/safety/app-confirm.js';
import { buildConfirmer } from '../../src/safety/confirm.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { compileLists, type PolicyLists } from '../../src/safety/policy.js';
import { MAX_PERMISSION_ROWS, MAX_PERMISSIONS_BYTES, PERMISSIONS_FILE, readPermissions, type RememberedRow } from '../../src/safety/remembered.js';
import { el, req, safetyCfg } from '../safety/fixtures.js';
import { TestClient, sleep, type Msg } from './helpers.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-app-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

class FakeQueue implements AppCommandQueue {
  isBusy = false;
  readonly started: { text: string; opts: { id: string; raw: string; speak: boolean } }[] = [];
  stops = 0;
  private finishRun: ((r: CommandReport) => void) | null = null;
  busy(): boolean {
    return this.isBusy;
  }
  start(text: string, opts: { id: string; raw: string; speak: boolean }): Promise<CommandReport> | null {
    if (this.isBusy) return null;
    this.isBusy = true;
    this.started.push({ text, opts });
    return new Promise((r) => (this.finishRun = r));
  }
  stop(): void {
    this.stops++;
  }
  newChat(): 'now' | 'after' {
    return this.isBusy ? 'after' : 'now';
  }
  /** End the running command like the Assistant would: report it, then push chat.done (onDone). */
  finish(server: AppServer, r: Partial<CommandReport> = {}, tools: string[] = []): CommandReport {
    const last = this.started.at(-1)!;
    const report: CommandReport = {
      id: last.opts.id,
      result: 'ok',
      outcome: 'ok',
      source: 'app',
      said: last.text,
      reply: 'Done.',
      route: 'model',
      replyMs: 0,
      ranClaude: true,
      followUp: false,
      ms: 1234,
      turns: 2,
      ...r,
    };
    this.isBusy = false;
    server.commandDone(report, tools);
    this.finishRun?.(report);
    this.finishRun = null;
    return report;
  }
}

const AUDIT: AuditEntry[] = [
  { ts: '2026-11-01T14:03:20.500Z', tool: 'read_page', browser: 'zen', kind: 'read', urlBefore: 'https://weather.gc.ca/', outcome: 'ok' },
  { ts: '2026-11-01T13:10:02.000Z', tool: 'click', browser: 'zen', kind: 'click', verdict: 'confirm', outcome: 'denied', intent: 'send the email' },
] as AuditEntry[];

const VOICE_RAW = {
  claudeModel: 'sonnet',
  claudePath: '/Users/cris/.local/bin/claude',
  elevenlabs: { apiKeyFile: '/Users/cris/.stephen/elevenlabs-key.txt', voiceId: 'YEBbZ0itqHW31uoXSBns' },
  aboutMe: { school: 'I study software engineering in Toronto.', home: '1 Secret St' },
};

const settingsFor = (configPath = '/Users/cris/.stephen/config.json') =>
  appSettings({
    voice: parseVoiceConfig(VOICE_RAW),
    memory: parseMemoryConfig({}),
    history: parseHistoryConfig({}),
    app: parseAppConfig({}),
    configPath,
  });

/** The fixture's answers (src/app/control.ts is tested on its own in control.test.ts). */
const FAKE_CONTROL: AppControl = {
  phoneOn: async () => ({ on: true, lines: ['✓ Locked: the phone session can use only Stephen phone tools.'] }),
  phoneOff: async () => ({ on: false, lines: ['Phone link off: phone requests are refused, Remote Control stopped.'] }),
  openZen: async () => ({ ok: true, message: 'Zen is ready for Stephen (pid 4242).' }),
  doctor: async () => ({ checks: [{ ok: false, label: 'Chrome installed' }], problems: 1, blocking: 0 }),
};

const servers: AppServer[] = [];
const clients: TestClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const s of servers.splice(0)) await s.close();
});

let ids = 0;
async function harness(o: Partial<AppServerOptions> = {}, home = mkdtempSync(join(tmp, 'h-'))) {
  const queue = new FakeQueue();
  const calls = { ends: 0, opens: 0 };
  const memory = new MemoryStore({ home });
  const talk = new TalkStore(join(home, 'config.json'), talkFromConfig(parseVoiceConfig(VOICE_RAW)));
  const proposals = new ProposalStore({ home });
  const history = new HistoryStore({ home, retentionDays: 1 });
  const server = new AppServer({
    home,
    queue,
    listening: () => true,
    model: 'sonnet',
    memory,
    proposals,
    endConversation: () => calls.ends++,
    history,
    audit: { recent: async (n) => AUDIT.slice(0, n) },
    settings: () => appSettings({ voice: parseVoiceConfig(VOICE_RAW), memory: parseMemoryConfig({}), history: parseHistoryConfig({}), app: parseAppConfig({}), configPath: '/Users/cris/.stephen/config.json', talk: talk.get(), defaultBrowser: 'zen' }),
    setTalk: (c) => void talk.set(c),
    setModel: (c) => void new ModelStore(join(home, 'config.json'), { model: 'sonnet', effort: null }).set(c),
    setBrowser: (b) => writeDefaultBrowser(join(home, 'config.json'), b),
    setEcho: () => {},
    replay: { set: () => {}, deleteAll: async () => 0, on: () => false },
    accounts: () => accountsStatus({ canvas: { enabled: false } }, { platform: 'linux', envFile: null }),
    jobs: {
      list: () => [],
      stop: async (id) => {
        if (id !== '2026-11-05-write-my-lab-report') return { refused: `There's no job ${id}.` };
        return { id, task: 'write my lab report draft', status: 'stopped', folder: `/Users/cris/Stephen Jobs/${id}`, createdAt: 1, startedAt: 2, endedAt: 3, turns: 9, costUsd: 0.25, summary: '', error: 'Stopped by the owner.', request: 'write my lab report draft', version: 1, versions: 1 };
      },
      edit: async () => ({ refused: 'Stop the job first to change its request.' }),
    },
    speakReplies: false,
    openWindow: () => (calls.opens++, null),
    control: FAKE_CONTROL,
    usage: async () => ({ context: null, memory: { bytes: 6800, budget: 8192, percent: 83, warn: true } }),
    latency: () => ({ triggers: 2, text: 'Latency, last 7 days: 2 triggers' }),
    personal: async () =>
      personalSummary({ aboutMe: { name: 'Cris' }, accounts: await accountsStatus({ canvas: { enabled: false } }, { platform: 'linux', envFile: null }), jobsOn: true, timeZone: 'America/Toronto' }),
    newId: () => `h_test${++ids}`,
    resume: { arm: () => null, cancel: () => {}, armed: () => false },
    ...o,
  });
  await server.start();
  servers.push(server);
  const connect = async () => {
    const c = await TestClient.connect(server.socketPath);
    clients.push(c);
    return c;
  };
  return { home, queue, calls, talk, memory, proposals, history, server, connect, client: await connect() };
}

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'app-protocol-v1.jsonl');
type FixtureLine = { from: 'app' | 'node'; kind: 'request' | 'response' | 'push'; msg: Msg };

describe('protocol fixture (test/fixtures/app-protocol-v1.jsonl) against the real server', () => {
  it('answers every request in the fixture with the response type the fixture expects', async () => {
    const home = mkdtempSync(join(tmp, 'fixture-'));
    // memory.json as in the fixture: m7 saved by push-to-talk, m8 by a typed "remember".
    writeFileSync(
      join(home, 'memory.json'),
      JSON.stringify({
        version: 1,
        nextId: 9,
        items: [
          { id: 'm7', text: 'my prof for sofe 3980 is dr patel', source: 'voice-ptt', createdAt: '2026-11-01T09:12:05.000Z', updatedAt: '2026-11-01T09:12:05.000Z' },
          { id: 'm8', text: 'I take the 7:40 GO train on weekdays', source: 'app', createdAt: '2026-11-01T15:00:00.000Z', updatedAt: '2026-11-01T15:00:00.000Z' },
        ],
      }),
      { mode: 0o600 },
    );
    let settingsCalls = 0;
    let openCalls = 0;
    const h = await harness(
      {
        settings: () => {
          if (++settingsCalls === 2) throw new Error('config.json went away');
          return settingsFor();
        },
        openWindow: () => (++openCalls === 1 ? null : "Stephen Helper isn't connected to stephen listen"),
        permissions: { path: join(home, PERMISSIONS_FILE), lists: () => compileLists(safetyCfg()) },
      },
      home,
    );
    h.history.append({ source: 'voice-ptt', said: 'remember my prof', reply: 'Saved', outcome: 'memory', tools: [], followUp: false, ms: 40, turns: 0 });
    // The fixture's waiting proposal p1 (from Canvas); a32 proposes p2.
    h.proposals.propose('Lab 4 for SOFE 3980 is due Friday', 'you');

    const lines = readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as FixtureLine);
    const expected = new Map(lines.filter((l) => l.kind === 'response').map((l) => [l.msg.id!, l.msg]));
    const requests = lines.filter((l) => l.kind === 'request').map((l) => l.msg);
    expect(requests.length).toBeGreaterThan(15);
    // The fixture's client also sent confirm.ask (a gate), so the window's resume and edit requests go on a window connection
    // (opened only then: an earlier Ask box would take the fixture's confirm.ask).
    let win: TestClient | null = null;
    let gate: TestClient | null = null;
    const pushes = new Map(lines.filter((l) => l.kind === 'push' && l.msg.type === 'confirm').map((l) => [l.msg.confirmId as string, l.msg]));
    for (let req of requests) {
      const always = req.type === 'confirm.answer' && req.always === true;
      const windowOnly =
        req.type.startsWith('chat.resume') || req.type === 'chat.new' || req.type === 'chat.edit' || req.type === 'history.deleteVersion' || req.type === 'browser.set' || req.type === 'echo.set' || req.type.startsWith('permissions.') || always;
      if (windowOnly && !win) {
        win = await h.connect();
        await win.request({ id: 'w0', type: 'hello', version: '1', confirms: true });
      }
      // The fixture's question ids are made up, so a gate asks the same question again and the window answers the real id.
      if (always) {
        const { title, body, rememberable } = pushes.get(req.confirmId as string)!;
        gate ??= await h.connect();
        gate.send({ id: `g-${req.id}`, type: 'confirm.ask', title, body, timeoutMs: 60_000, rememberable });
        const q = await win!.waitFor((m) => m.type === 'confirm' && m.title === title && !win!.messages.some((x) => x.type === 'confirm.end' && x.confirmId === m.confirmId));
        req = { ...req, confirmId: q.confirmId };
      }
      const got = await (windowOnly ? win! : h.client).request(req);
      if (always) expect((await gate!.waitFor((m) => m.id === `g-${req.id}`)).outcome).toBe('approved');
      const want = expected.get(req.id!)!;
      expect({ id: got.id, type: got.type }, JSON.stringify(req)).toEqual({ id: want.id, type: want.type });
      if (want.type === 'error' && ['busy', MEMORY_MESSAGES.secret, MEMORY_GONE_MESSAGE].includes(want.message as string)) {
        expect(got.message).toBe(want.message);
      }
      if (want.type === 'ok' && 'saved' in want) expect({ saved: got.saved, reason: got.reason }).toEqual({ saved: want.saved, reason: want.reason });
      if (want.type === 'error' && want.message === PERMISSION_MESSAGES.cannotRemember) expect(got.message).toBe(want.message);
      if (want.type === 'memory') expect((got.items as { text: string }[]).map((i) => i.text)).toEqual((want.items as { text: string }[]).map((i) => i.text));
      // The fixture's flow: the first chat command keeps running while the next one is refused, then finishes.
      if (req.type === 'chat.send' && got.type === 'chat.accepted') continue;
      if (req.type === 'chat.send' && got.type === 'error') h.queue.finish(h.server, { reply: "It's 8 degrees." }, ['web_search', 'read_page']);
      if (req.type === 'history.list' && req.before === undefined) expect((got.entries as unknown[]).length).toBeGreaterThan(0);
    }
    const done = await h.client.waitFor((m) => m.type === 'chat.done');
    expect(done).toMatchObject({ reply: "It's 8 degrees.", outcome: 'ok', tools: ['web_search', 'read_page'] });
  });
});

describe('socket file', () => {
  it('folder 0700 (fixed if looser), socket 0600, removed on close', async () => {
    const home = mkdtempSync(join(tmp, 'perm-'));
    mkdirSync(join(home, 'run'), { mode: 0o755 });
    chmodSync(join(home, 'run'), 0o755);
    const h = await harness({}, home);
    expect(statSync(join(home, 'run')).mode & 0o777).toBe(0o700);
    expect(statSync(appSocketPath(home)).mode & 0o777).toBe(0o600);
    expect(statSync(appSocketPath(home)).isSocket()).toBe(true);
    await h.server.close();
    expect(existsSync(appSocketPath(home))).toBe(false);
  });

  it('closeSync (process exit) removes the socket too', async () => {
    const h = await harness();
    h.server.closeSync();
    expect(existsSync(h.server.socketPath)).toBe(false);
  });

  it('a stale socket (nobody answers) is replaced', async () => {
    const home = mkdtempSync(join(tmp, 'stale-'));
    mkdirSync(join(home, 'run'), { mode: 0o700 });
    // A socket file nobody listens on: listen elsewhere, move the file into place, stop listening.
    const other = join(home, 'run', 'other.sock');
    const srv = createServer();
    await new Promise<void>((r) => srv.listen(other, () => r()));
    renameSync(other, appSocketPath(home));
    await new Promise<void>((r) => srv.close(() => r()));
    expect(statSync(appSocketPath(home)).isSocket()).toBe(true);
    const h = await harness({}, home);
    expect((await h.client.request({ id: 'x', type: 'hello', version: '1' })).type).toBe('hello');
  });

  it('a live socket (another listener answers) is left alone and start() refuses', async () => {
    const h = await harness();
    const second = new AppServer({ ...((h.server as unknown as { o: AppServerOptions }).o) });
    await expect(second.start()).rejects.toThrow(/already serving/);
    expect((await h.client.request({ id: 'x', type: 'hello', version: '1' })).type).toBe('hello');
  });

  it('something that is not a socket is never removed', async () => {
    const home = mkdtempSync(join(tmp, 'file-'));
    mkdirSync(join(home, 'run'), { mode: 0o700 });
    writeFileSync(appSocketPath(home), 'keep me');
    const s = new AppServer({ ...(await harnessOptions(home)) });
    await expect(s.start()).rejects.toThrow(/not a socket/);
    expect(readFileSync(appSocketPath(home), 'utf8')).toBe('keep me');
  });

  it('a socket path that is too long for macOS is refused', async () => {
    const s = new AppServer({ ...(await harnessOptions(tmp)), socketPath: join(tmp, 'x'.repeat(120), 'app.sock') });
    await expect(s.start()).rejects.toThrow(/too long/);
  });
});

async function harnessOptions(home: string): Promise<AppServerOptions> {
  return {
    home,
    queue: new FakeQueue(),
    listening: () => true,
    model: 'sonnet',
    memory: null,
    endConversation: () => undefined,
    history: null,
    audit: null,
    settings: () => settingsFor(),
    speakReplies: false,
    openWindow: () => null,
  };
}

describe('framing and caps', () => {
  it('a line over 256 KiB gets an error and the connection keeps working', async () => {
    const h = await harness();
    h.client.send(JSON.stringify({ id: 'big', type: 'memory.update', memId: 'm1', text: 'x'.repeat(APP_MAX_LINE_BYTES) }));
    const e = await h.client.waitFor((m) => m.type === 'error');
    expect(e.message).toMatch(/line too long/);
    expect(e.id).toBeUndefined();
    expect((await h.client.request({ id: 'after', type: 'hello', version: '1' })).type).toBe('hello');
    expect(await h.memory.list()).toEqual([]);
  });

  it('chat text over 2000 characters is refused and nothing runs', async () => {
    const h = await harness();
    const r = await h.client.request({ id: 'c', type: 'chat.send', text: 'a'.repeat(2001) });
    expect(r).toEqual({ id: 'c', type: 'error', message: 'text is too long (2000 characters at most)' });
    expect(h.queue.started).toEqual([]);
  });

  it('malformed lines get an error (with the id when there is one); unknown types are ignored', async () => {
    const h = await harness();
    h.client.send('{nope');
    h.client.send({ id: 'u1', type: 'shell.run', cmd: 'ls' });
    expect(await h.client.request({ id: 'h1', type: 'history.list', limit: 500 })).toEqual({ id: 'h1', type: 'error', message: 'limit must be a whole number from 1 to 100' });
    expect(h.client.messages[0]).toEqual({ type: 'error', message: 'not JSON' });
    expect(h.client.messages.some((m) => m.id === 'u1')).toBe(false);
  });

  it('a big history page is trimmed (oldest dropped) to fit one line', async () => {
    const h = await harness();
    for (let i = 0; i < 100; i++) {
      h.history.append({ source: 'app', said: `s${i} ${'x'.repeat(1990)}`, reply: 'y'.repeat(3990), outcome: 'ok', tools: [], followUp: false, ms: 1, turns: 1 });
    }
    const r = await h.client.request({ id: 'h', type: 'history.list', limit: 100 });
    const entries = r.entries as { said: string }[];
    expect(entries.length).toBeGreaterThan(10);
    expect(entries.length).toBeLessThan(100);
    expect(entries[0]!.said.startsWith('s99 ')).toBe(true); // newest kept
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(APP_MAX_LINE_BYTES);
  });
});

describe('chat', () => {
  it('chat.accepted comes first, then chat.done with the reply and the tool names (deduplicated)', async () => {
    const h = await harness();
    const accepted = await h.client.request({ id: 'c1', type: 'chat.send', text: "  what's the weather\u0007 in Toronto  " });
    expect(accepted).toEqual({ id: 'c1', type: 'chat.accepted', entryId: expect.stringMatching(/^h_test\d+$/) });
    expect(h.queue.started).toEqual([{ text: "what's the weather in Toronto", opts: { id: accepted.entryId, raw: "what's the weather\u0007 in Toronto", speak: false, window: false } }]);
    h.queue.finish(h.server, { reply: "It's 8 degrees and cloudy." }, ['web_search', 'read_page', 'web_search']);
    const done = await h.client.waitFor((m) => m.type === 'chat.done');
    expect(done).toEqual({ type: 'chat.done', entryId: accepted.entryId, reply: "It's 8 degrees and cloudy.", outcome: 'ok', tools: ['web_search', 'read_page'], ms: 1234 });
    expect(h.client.messages.indexOf(accepted)).toBeLessThan(h.client.messages.indexOf(done));
  });

  it('app.speakReplies is passed to the command', async () => {
    const h = await harness({ speakReplies: true });
    await h.client.request({ id: 'c1', type: 'chat.send', text: 'hi' });
    expect(h.queue.started[0]!.opts.speak).toBe(true);
  });

  it('busy: a second command while one runs gets {type:"error",message:"busy"}', async () => {
    const h = await harness();
    expect((await h.client.request({ id: 'c1', type: 'chat.send', text: 'one' })).type).toBe('chat.accepted');
    expect(await h.client.request({ id: 'c2', type: 'chat.send', text: 'two' })).toEqual({ id: 'c2', type: 'error', message: 'busy' });
    expect(h.queue.started.map((s) => s.text)).toEqual(['one']);
  });

  it('empty text after cleaning is refused', async () => {
    const h = await harness();
    expect(await h.client.request({ id: 'c', type: 'chat.send', text: ' \n\t ' })).toEqual({ id: 'c', type: 'error', message: 'Type a command first.' });
  });

  it('chat.stop cancels through the queue', async () => {
    const h = await harness();
    expect(await h.client.request({ id: 's', type: 'chat.stop' })).toEqual({ id: 's', type: 'ok' });
    expect(h.queue.stops).toBe(1);
  });

  it('a command that fails to start still ends with chat.done (outcome error)', async () => {
    const queue: AppCommandQueue = { busy: () => false, start: () => Promise.reject(new Error('boom')), stop: () => undefined, newChat: () => 'now' };
    const h = await harness({ queue });
    const a = await h.client.request({ id: 'c', type: 'chat.send', text: 'x' });
    const done = await h.client.waitFor((m) => m.type === 'chat.done');
    expect(done).toMatchObject({ entryId: a.entryId, outcome: 'error', reply: 'Something went wrong: boom' });
  });

});

describe('chat.new: New chat starts a new conversation (#757)', () => {
  /** The real queue and Assistant over a runner that waits. `idle` false: the listener is capturing or speaking an alert. */
  async function newChatHarness(o: { memory?: MemoryRouter } = {}) {
    const calls = { prompts: [] as string[], convs: [] as (string | undefined)[], ends: 0, cancels: 0 };
    let release: (() => void) | null = null;
    let endSpeech: (() => void) | null = null;
    const listener = {
      idle: true,
      submit: (run: () => Promise<CommandReport>) => (listener.idle ? Promise.resolve().then(run) : null),
      cancel: () => (calls.cancels++, true),
    };
    const assistant = new Assistant({
      runner: {
        run: async (p) => {
          calls.prompts.push(p);
          await new Promise<void>((r) => (release = r));
          return { kind: 'ok', text: 'Sure.', sessionId: 's', costUsd: 0, turns: 1 };
        },
        cancel: () => (calls.cancels++, true),
        endConversation: () => void calls.ends++,
        followUp: () => calls.ends === 0 && calls.prompts.length > 0,
      },
      speaker: { speak: () => ({ done: new Promise<void>((r) => (endSpeech = r)), cancel: () => endSpeech?.() }) },
      chimes: { play: () => undefined },
      speak: true,
      status: () => undefined,
      memory: o.memory ?? null,
      onDone: (r) => {
        calls.convs.push(r.conv);
        h.server.commandDone(r, []);
      },
    });
    const h = await harness({ queue: listenerQueue(listener, assistant), endConversation: () => assistant.endConversation() });
    const win = await h.connect();
    await win.request({ id: 'w0', type: 'hello', version: '1', confirms: true });
    const waitRun = async (n: number) => {
      while (calls.prompts.length < n || !release) await sleep(1);
    };
    const finish = async () => {
      const n = win.messages.filter((m) => m.type === 'chat.done').length;
      release!();
      release = null;
      while (win.messages.filter((m) => m.type === 'chat.done').length === n) await sleep(1);
    };
    const command = async (id: string, text: string) => {
      const n = calls.prompts.length + 1;
      expect((await win.request({ id, type: 'chat.send', text })).type).toBe('chat.accepted');
      await waitRun(n);
      await finish();
    };
    return { ...h, win, calls, listener, assistant, waitRun, finish, command, endSpeech: () => endSpeech!() };
  }

  it('idle: ends once, answers now, and the next message has a new conversation id', async () => {
    const t = await newChatHarness();
    await t.command('c1', 'one');
    expect(await t.win.request({ id: 'n', type: 'chat.new' })).toEqual({ id: 'n', type: 'ok', ended: 'now' });
    expect(t.calls.ends).toBe(1);
    await t.command('c2', 'two');
    expect(t.calls.convs[1]).not.toBe(t.calls.convs[0]);
  });

  it('without New chat the next message stays in the same conversation', async () => {
    const t = await newChatHarness();
    await t.command('c1', 'one');
    await t.command('c2', 'two');
    expect(t.calls.convs[1]).toBe(t.calls.convs[0]);
    expect(t.calls.ends).toBe(0);
  });

  it('during a command: answers after, cancels nothing, ends when the command is over; twice is fine', async () => {
    const t = await newChatHarness();
    await t.win.request({ id: 'c1', type: 'chat.send', text: 'one' });
    await t.waitRun(1);
    expect(await t.win.request({ id: 'n1', type: 'chat.new' })).toEqual({ id: 'n1', type: 'ok', ended: 'after' });
    expect(await t.win.request({ id: 'n2', type: 'chat.new' })).toEqual({ id: 'n2', type: 'ok', ended: 'after' });
    expect(t.calls).toMatchObject({ ends: 0, cancels: 0 });
    await t.finish();
    expect(t.win.messages.find((m) => m.type === 'chat.done')).toMatchObject({ outcome: 'ok', reply: 'Sure.' });
    expect(t.calls).toMatchObject({ ends: 1, cancels: 0 });
    await t.command('c2', 'two');
    expect(t.calls.convs[1]).not.toBe(t.calls.convs[0]);
    expect(t.calls.ends).toBe(1); // the flag did not stay set
  });

  it('Stop while New chat waits: the command is cancelled, the conversation ends, and the next message is fresh', async () => {
    const t = await newChatHarness();
    await t.win.request({ id: 'c1', type: 'chat.send', text: 'one' });
    await t.waitRun(1);
    expect(await t.win.request({ id: 'n', type: 'chat.new' })).toEqual({ id: 'n', type: 'ok', ended: 'after' });
    expect(t.calls).toMatchObject({ ends: 0, cancels: 0 });
    expect(await t.win.request({ id: 's', type: 'chat.stop' })).toEqual({ id: 's', type: 'ok' });
    expect(t.calls.cancels).toBe(1);
    await t.finish();
    const ends = t.calls.ends;
    expect(ends).toBeGreaterThan(0);
    await t.command('c2', 'two');
    expect(t.calls.convs[1]).not.toBe(t.calls.convs[0]);
    expect(t.calls.ends).toBe(ends); // the flag did not stay set
  });

  it('sent in one write with a message: the message was first, so its conversation ends after it', async () => {
    const t = await newChatHarness();
    t.win.send(`${JSON.stringify({ id: 'c1', type: 'chat.send', text: 'one' })}\n${JSON.stringify({ id: 'n', type: 'chat.new' })}`);
    expect(await t.win.waitFor((m) => m.id === 'n')).toEqual({ id: 'n', type: 'ok', ended: 'after' });
    await t.waitRun(1);
    await t.finish();
    expect(t.calls).toMatchObject({ prompts: ['one'], ends: 1, cancels: 0 });
  });

  it('during a spoken timer alert, and during a capture: ends now, and the alert goes on', async () => {
    const t = await newChatHarness();
    await t.command('c1', 'one');
    const alert = t.assistant.announce('Your timer is done.');
    await sleep(1);
    t.listener.idle = false;
    expect(await t.win.request({ id: 'n1', type: 'chat.new' })).toEqual({ id: 'n1', type: 'ok', ended: 'now' });
    t.endSpeech();
    expect((await alert).result).toBe('ok');
    expect(await t.win.request({ id: 'n2', type: 'chat.new' })).toEqual({ id: 'n2', type: 'ok', ended: 'now' }); // a capture with no result
    t.listener.idle = true;
    await t.command('c2', 'two');
    expect(t.calls.convs[1]).not.toBe(t.calls.convs[0]);
    expect(t.calls).toMatchObject({ ends: 2, cancels: 0 });
  });

  it('a command that throws before its report still ends the conversation', async () => {
    let fail: (() => void) | null = null;
    const memory = { route: () => new Promise((_, r) => (fail = () => r(new Error('boom')))) } as unknown as MemoryRouter;
    const t = await newChatHarness({ memory });
    await t.win.request({ id: 'c1', type: 'chat.send', text: 'one' });
    while (!fail) await sleep(1);
    expect(await t.win.request({ id: 'n', type: 'chat.new' })).toEqual({ id: 'n', type: 'ok', ended: 'after' });
    (fail as () => void)();
    await t.win.waitFor((m) => m.type === 'chat.done' && m.outcome === 'error');
    expect(t.calls.ends).toBe(1);
    expect(await t.win.request({ id: 'n2', type: 'chat.new' })).toEqual({ id: 'n2', type: 'ok', ended: 'now' });
  });

  it('only the window may send it: a plain client and a gate connection are refused, and nothing ends', async () => {
    const t = await newChatHarness();
    const refused = { type: 'error', message: ONLY_WINDOW_NEW_CHAT_MESSAGE };
    expect(await t.client.request({ id: 'n1', type: 'chat.new' })).toEqual({ id: 'n1', ...refused });
    const gate = await t.connect();
    await gate.request({ id: 'g0', type: 'hello', version: '1', confirms: true });
    gate.send({ id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 60_000 });
    await t.win.waitFor((m) => m.type === 'confirm');
    expect(await gate.request({ id: 'n2', type: 'chat.new' })).toEqual({ id: 'n2', ...refused });
    expect(t.calls.ends).toBe(0);
  });

  it('a waiting question stays and can still be answered; memory is not touched', async () => {
    const t = await newChatHarness();
    await t.memory.add('my gym is goodlife', 'cli');
    const gate = await t.connect();
    gate.send({ id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 60_000 });
    const q = await t.win.waitFor((m) => m.type === 'confirm');
    await t.win.request({ id: 'n', type: 'chat.new' });
    expect(t.win.messages.some((m) => m.type === 'confirm.end')).toBe(false);
    await t.win.request({ id: 'a', type: 'confirm.answer', confirmId: q.confirmId, approve: true });
    expect((await gate.waitFor((m) => m.id === 'g1')).outcome).toBe('approved');
    expect((await t.memory.list()).map((i) => i.text)).toEqual(['my gym is goodlife']);
  });

  it('nothing else in the source sends chat.new: no tool, voice intent or phone path', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
    const hits = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && readFileSync(join(src, f), 'utf8').includes('chat.new'));
    expect(hits.sort()).toEqual([join('app', 'protocol.ts'), join('app', 'server.ts')]);
  });
});

describe('memory, history, settings, audit, window', () => {
  it('every successful memory change ends the conversation; reads, duplicates and refusals do not', async () => {
    const h = await harness();
    await h.memory.add('I take the 7:40 GO train on weekdays', 'cli');
    await h.client.request({ id: 'm4', type: 'memory.list' });
    expect(h.calls.ends).toBe(0);
    const upd = await h.client.request({ id: 'm5', type: 'memory.update', memId: 'm1', text: 'I take the 7:50 GO train' });
    expect(upd).toMatchObject({ type: 'memory', items: [{ id: 'm1', text: 'I take the 7:50 GO train' }] });
    expect(h.calls.ends).toBe(1);
    expect(await h.client.request({ id: 'm3', type: 'memory.update', memId: 'm1', text: 'my bank pin is 4821' })).toEqual({ id: 'm3', type: 'error', message: MEMORY_MESSAGES.secret });
    expect(await h.client.request({ id: 'm6', type: 'memory.forget', memId: 'm99' })).toEqual({ id: 'm6', type: 'error', message: MEMORY_GONE_MESSAGE });
    expect(h.calls.ends).toBe(1);
    await h.client.request({ id: 'm7', type: 'memory.forget', memId: 'm1' });
    await h.client.request({ id: 'm8', type: 'memory.clear' });
    expect(h.calls.ends).toBe(3);
  });

  it('memory.add gets the normal unknown-type answer: ignored, nothing saved, the connection keeps working', async () => {
    const h = await harness();
    h.client.send({ id: 'add', type: 'memory.add', text: 'my gym is goodlife' });
    expect(await h.client.request({ id: 'l', type: 'memory.list' })).toEqual({ id: 'l', type: 'memory', items: [] });
    expect(h.client.messages.some((m) => m.id === 'add')).toBe(false);
    expect(await h.memory.list()).toEqual([]);
    expect(h.calls.ends).toBe(0);
  });

  it('a memory change while a command runs ends the conversation again once it is done', async () => {
    const h = await harness();
    await h.memory.add('my gym is goodlife', 'cli');
    await h.client.request({ id: 'c', type: 'chat.send', text: 'open youtube' });
    await h.client.request({ id: 'm', type: 'memory.forget', memId: 'm1' });
    expect(h.calls.ends).toBe(1);
    h.queue.finish(h.server);
    expect(h.calls.ends).toBe(2);
    h.server.commandDone({ ...({} as CommandReport), id: 'h_x', reply: '', outcome: 'ok', ms: 1 }, []);
    expect(h.calls.ends).toBe(2); // only once
  });

  it('memory off: memory requests explain it', async () => {
    const h = await harness({ memory: null });
    expect(await h.client.request({ id: 'm', type: 'memory.list' })).toEqual({ id: 'm', type: 'error', message: MEMORY_OFF_MESSAGE });
    expect(await h.client.request({ id: 'n', type: 'memory.clear' })).toEqual({ id: 'n', type: 'error', message: MEMORY_OFF_MESSAGE });
  });

  it('an unreadable memory.json is reported, not thrown', async () => {
    const home = mkdtempSync(join(tmp, 'badmem-'));
    writeFileSync(join(home, 'memory.json'), '{not json', { mode: 0o600 });
    const h = await harness({}, home);
    expect(await h.client.request({ id: 'm', type: 'memory.list' })).toEqual({ id: 'm', type: 'error', message: MEMORY_MESSAGES.unreadable });
  });

  it('history.list and history.clear use the HistoryStore', async () => {
    const h = await harness();
    h.history.append({ source: 'app', said: 'one', reply: 'r1', outcome: 'ok', tools: [{ tool: 'open_url', isError: false, ms: 5 }], followUp: false, ms: 9, turns: 1 });
    const r = await h.client.request({ id: 'h', type: 'history.list', limit: 10 });
    expect(r.entries).toEqual([expect.objectContaining({ said: 'one', tools: [{ tool: 'open_url', isError: false, ms: 5 }] })]);
    expect(await h.client.request({ id: 'c', type: 'history.clear' })).toEqual({ id: 'c', type: 'ok' });
    expect(h.history.list()).toEqual([]);
  });

  it('settings.get: allow-listed values only; no key file, binary path or other secret-looking keys', async () => {
    const h = await harness();
    const r = await h.client.request({ id: 's', type: 'settings.get' });
    expect(r.type).toBe('settings');
    expect(r.configPath).toBe('/Users/cris/.stephen/config.json');
    const config = r.config as Record<string, Record<string, unknown>>;
    expect(config.voice).toMatchObject({ model: 'sonnet', wakeWord: true, aboutMe: { school: 'I study software engineering in Toronto.' } });
    expect(JSON.stringify(config)).not.toContain('Secret St'); // R9-12: the home address stays out of the window
    expect(config.memory).toEqual({ enabled: true, confirmWakeWord: true, maxItems: 30 });
    expect(config.history).toEqual({ enabled: true, retentionDays: 7 });
    expect(config.app).toEqual({ enabled: true, speakReplies: false });
    expect(config.defaultBrowser).toBe('zen');
    const text = JSON.stringify(config);
    for (const leak of ['"elevenlabs":', 'apiKeyFile', 'elevenlabs-key', 'claudePath', '/.local/bin/claude', 'YEBbZ0itqHW31uoXSBns']) expect(text).not.toContain(leak);
    const keys: string[] = [];
    const walk = (v: unknown) => {
      if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (keys.push(k), walk(x));
    };
    walk(config);
    for (const k of keys) expect(k).not.toMatch(/key|token|secret|password|path|file/i);
  });

  it('settings.get shows how Stephen talks: defaults, current values and the preview sentences', async () => {
    const h = await harness();
    const r = await h.client.request({ id: 's', type: 'settings.get' });
    const talk = (r.config as { talk: Record<string, unknown> }).talk;
    expect(talk).toMatchObject({ length: 'brief', tone: 'casual', speak: true, explain: false, voice: 'elevenlabs' });
    expect(Object.keys(talk.samples as object)).toEqual(['brief', 'balanced', 'detailed']);
  });

  it('settings.set saves to config.json (0600, other keys kept) and the next settings.get shows it', async () => {
    const home = mkdtempSync(join(tmp, 'set-'));
    writeFileSync(join(home, 'config.json'), JSON.stringify({ voice: { wakeWord: false, tts: 'auto' }, memory: { enabled: true } }), { mode: 0o644 });
    const h = await harness({}, home);
    const r = await h.client.request({ id: 's', type: 'settings.set', values: { tone: 'formal', explain: true } });
    expect(r.type).toBe('settings');
    expect((r.config as { talk: object }).talk).toMatchObject({ tone: 'formal', explain: true, length: 'brief' });
    const saved = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
    expect(saved).toEqual({ voice: { wakeWord: false, tts: 'auto', tone: 'formal', explain: true }, memory: { enabled: true } });
    expect(statSync(join(home, 'config.json')).mode & 0o777).toBe(0o600);
    expect(h.talk.get()).toMatchObject({ tone: 'formal', explain: true });
    await h.client.request({ id: 's2', type: 'settings.set', values: { voice: 'say', speak: false } });
    expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).voice).toMatchObject({ tts: 'say', speak: false });
    // what was saved loads back as the voice config
    expect(parseVoiceConfig(saved.voice)).toMatchObject({ tone: 'formal', explain: true, length: 'brief' });
  });

  it('model.set saves the model and effort to config.json, applies them live and ends the warm conversation', async () => {
    const home = mkdtempSync(join(tmp, 'model-'));
    writeFileSync(join(home, 'config.json'), JSON.stringify({ voice: { wakeWord: false }, memory: { enabled: true } }), { mode: 0o644 });
    const store = new ModelStore(join(home, 'config.json'), { model: 'sonnet', effort: null });
    const h = await harness({ setModel: (c) => void store.set(c) }, home);
    const r = await h.client.request({ id: 'm', type: 'model.set', model: 'haiku', effort: 'low' });
    expect(r.type).toBe('settings');
    expect(store.get()).toEqual({ model: 'haiku', effort: 'low' });
    expect(h.calls.ends).toBeGreaterThan(0);
    const saved = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
    expect(saved).toEqual({ voice: { wakeWord: false, claudeModel: 'haiku', claudeEffort: 'low' }, memory: { enabled: true } });
    expect(parseVoiceConfig(saved.voice)).toMatchObject({ claudeModel: 'haiku', claudeEffort: 'low' });
    // "default" clears: no --model, no --effort
    await h.client.request({ id: 'm2', type: 'model.set', model: 'default', effort: 'default' });
    expect(store.get()).toEqual({ model: null, effort: null });
    const cleared = parseVoiceConfig(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).voice);
    expect(cleared.claudeModel).toBeNull();
    expect(cleared.claudeEffort ?? null).toBeNull();
    // refused without a store
    const none = await harness({ setModel: undefined }, mkdtempSync(join(tmp, 'model2-')));
    expect(await none.client.request({ id: 'm', type: 'model.set', model: 'haiku' })).toEqual({ id: 'm', type: 'error', message: 'not available in this listener' });
  });

  it('browser.set from the window saves defaultBrowser (other keys kept), ends the warm conversation, and the next serve reads it', async () => {
    const home = mkdtempSync(join(tmp, 'browser-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ defaultBrowser: 'zen', voice: { wakeWord: false } }), { mode: 0o644 });
    let current: 'zen' | 'chrome' = 'zen';
    const settings = () => appSettings({ voice: parseVoiceConfig(VOICE_RAW), memory: parseMemoryConfig({}), history: parseHistoryConfig({}), app: parseAppConfig({}), configPath: file, defaultBrowser: current });
    const h = await harness({ settings, setBrowser: (b) => (writeDefaultBrowser(file, b), (current = b)) }, home);
    expect(await h.client.request({ id: 'g', type: 'settings.get' })).toMatchObject({ config: { defaultBrowser: 'zen' } });
    const win = await h.connect();
    await win.request({ id: 'w', type: 'hello', version: '1', confirms: true });
    const r = await win.request({ id: 'b', type: 'browser.set', browser: 'chrome' });
    expect(r).toMatchObject({ id: 'b', type: 'settings', config: { defaultBrowser: 'chrome' } });
    expect(h.calls.ends).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ defaultBrowser: 'chrome', voice: { wakeWord: false } });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // The next command's `stephen serve` loads config.json at its start: it gets the new default.
    expect(loadConfig(undefined, { HOME: home, STEPHEN_HOME: home }).defaultBrowser).toBe('chrome');
    await win.request({ id: 'b2', type: 'browser.set', browser: 'zen' });
    expect(loadConfig(undefined, { HOME: home, STEPHEN_HOME: home }).defaultBrowser).toBe('zen');
  });

  it('echo.set saves only voice.echoCancel, from the window only', async () => {
    const home = mkdtempSync(join(tmp, 'echo-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ voice: { wakeWord: false } }));
    const settings = () => appSettings({ voice: parseVoiceConfig(JSON.parse(readFileSync(file, 'utf8')).voice), memory: parseMemoryConfig({}), history: parseHistoryConfig({}), app: parseAppConfig({}), configPath: file });
    const h = await harness({ settings, setEcho: (on) => writeEchoSwitch(file, on) }, home);
    expect(await h.client.request({ id: 'e', type: 'echo.set', enabled: true })).toEqual({ id: 'e', type: 'error', message: 'Only the Stephen window can change this setting.' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ voice: { wakeWord: false } });
    const win = await h.connect();
    await win.request({ id: 'w', type: 'hello', version: '1', confirms: true });
    expect(await win.request({ id: 'e2', type: 'echo.set', enabled: true })).toMatchObject({ type: 'settings', config: { voice: { echoCancel: true } } });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ voice: { wakeWord: false, echoCancel: true } });
  });

  it('browser.set is refused from a non-window connection, for a bad value, and without a setter; config.json is not touched', async () => {
    const home = mkdtempSync(join(tmp, 'browser-no-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ defaultBrowser: 'zen' }));
    const h = await harness({}, home);
    expect(await h.client.request({ id: 'b', type: 'browser.set', browser: 'chrome' })).toEqual({ id: 'b', type: 'error', message: 'Only the Stephen window can change the browser.' });
    const win = await h.connect();
    await win.request({ id: 'w', type: 'hello', version: '1', confirms: true });
    expect(await win.request({ id: 'b2', type: 'browser.set', browser: 'safari' })).toEqual({ id: 'b2', type: 'error', message: 'browser must be zen or chrome' });
    expect(h.calls.ends).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ defaultBrowser: 'zen' });
    const none = await harness({ setBrowser: undefined }, mkdtempSync(join(tmp, 'browser2-')));
    expect(await none.client.request({ id: 'b', type: 'browser.set', browser: 'chrome' })).toEqual({ id: 'b', type: 'error', message: 'not available in this listener' });
  });

  it('replay.set writes only voice.replay.enabled; settings.get shows it; replay.delete runs the delete', async () => {
    const home = mkdtempSync(join(tmp, 'replay-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ voice: { wakeWord: false, replay: { enabled: false } }, memory: { enabled: true } }), { mode: 0o600 });
    const { writeReplaySwitch } = await import('../../src/app/replay-switch.js');
    let deletes = 0;
    const on = () => parseVoiceConfig(JSON.parse(readFileSync(file, 'utf8')).voice).replay.enabled;
    const h = await harness(
      {
        replay: { set: (e) => writeReplaySwitch(file, e), deleteAll: async () => ++deletes, on },
        settings: () => appSettings({ voice: parseVoiceConfig(VOICE_RAW), memory: parseMemoryConfig({}), history: parseHistoryConfig({}), app: parseAppConfig({}), configPath: file, replay: on() }),
      },
      home,
    );
    const r = await h.client.request({ id: 'r', type: 'replay.set', enabled: true });
    expect(r).toMatchObject({ type: 'settings', config: { replay: { enabled: true } } });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ voice: { wakeWord: false, replay: { enabled: true } }, memory: { enabled: true } });
    expect(await h.client.request({ id: 'g', type: 'settings.get' })).toMatchObject({ config: { replay: { enabled: true } } });
    await h.client.request({ id: 'r2', type: 'replay.set', enabled: false });
    expect(on()).toBe(false);
    expect(await h.client.request({ id: 'd', type: 'replay.delete' })).toEqual({ id: 'd', type: 'ok' });
    expect(deletes).toBe(1);
    // A failed delete says so; no recorder (dry run) refuses both.
    const bad = await harness({ replay: { set: () => {}, deleteAll: async () => Promise.reject(new Error('EPERM')), on: () => false } });
    expect(await bad.client.request({ id: 'd', type: 'replay.delete' })).toEqual({ id: 'd', type: 'error', message: 'could not delete the recordings' });
    const none = await harness({ replay: undefined }, mkdtempSync(join(tmp, 'replay2-')));
    expect(await none.client.request({ id: 'r', type: 'replay.set', enabled: true })).toEqual({ id: 'r', type: 'error', message: 'not available in this listener' });
    expect(await none.client.request({ id: 'd', type: 'replay.delete' })).toEqual({ id: 'd', type: 'error', message: 'not available in this listener' });
  });

  it('#208: replay.set writes only {enabled}, so a stray key under replay cannot make the switch snap back off', async () => {
    const home = mkdtempSync(join(tmp, 'replay-stray-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ voice: { wakeWord: false, replay: { enabled: false, keepDays: 400 } } }), { mode: 0o600 });
    const { writeReplaySwitch } = await import('../../src/app/replay-switch.js');
    writeReplaySwitch(file, true);
    const voice = JSON.parse(readFileSync(file, 'utf8')).voice;
    expect(voice).toEqual({ wakeWord: false, replay: { enabled: true } });
    expect(parseVoiceConfig(voice).replay.enabled).toBe(true);
  });

  it('#208: the replay push follows config.json (a hand edit too), and recording needs a window to show the sign', async () => {
    const home = mkdtempSync(join(tmp, 'replay-push-'));
    const file = join(home, 'config.json');
    writeFileSync(file, JSON.stringify({ voice: { replay: { enabled: false } } }), { mode: 0o600 });
    const { writeReplaySwitch } = await import('../../src/app/replay-switch.js');
    const on = () => parseVoiceConfig(JSON.parse(readFileSync(file, 'utf8')).voice).replay.enabled;
    const h = await harness({ replay: { set: (e) => writeReplaySwitch(file, e), deleteAll: async () => 0, on }, replayPollMs: 20 }, home);
    const isReplay = (want: boolean) => (m: Record<string, unknown>) => m.type === 'replay' && m.on === want;
    // No window connected: even with the switch on, nothing may record.
    writeFileSync(file, JSON.stringify({ voice: { replay: { enabled: true } } }), { mode: 0o600 });
    expect(h.server.recordingAllowed()).toBe(false);
    writeFileSync(file, JSON.stringify({ voice: { replay: { enabled: false } } }), { mode: 0o600 });
    // The window says hello: it gets the switch at once.
    expect((await h.client.request({ id: 'x', type: 'hello', version: '1', confirms: true })).type).toBe('hello');
    await h.client.waitFor(isReplay(false));
    expect(h.server.recordingAllowed()).toBe(false);
    // A hand edit of config.json reaches the sign within the poll, with no request from the window.
    h.client.messages.splice(0);
    writeFileSync(file, JSON.stringify({ voice: { replay: { enabled: true } } }), { mode: 0o600 });
    await h.client.waitFor(isReplay(true), 1000);
    expect(h.server.recordingAllowed()).toBe(true);
    // replay.set off: the push comes before the answer.
    h.client.messages.splice(0);
    expect((await h.client.request({ id: 'off', type: 'replay.set', enabled: false })).type).toBe('settings');
    const i = h.client.messages.findIndex(isReplay(false));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(h.client.messages.findIndex((m) => m.id === 'off'));
    expect(h.server.recordingAllowed()).toBe(false);
    // The window leaves: the switch on no longer records.
    writeFileSync(file, JSON.stringify({ voice: { replay: { enabled: true } } }), { mode: 0o600 });
    h.client.close();
    await sleep(50);
    expect(h.server.recordingAllowed()).toBe(false);
    // No recorder (dry run): no replay push, never allowed.
    const none = await harness({ replay: undefined }, mkdtempSync(join(tmp, 'replay-none-')));
    await none.client.request({ id: 'x', type: 'hello', version: '1', confirms: true });
    await sleep(50);
    expect(none.client.messages.some((m) => m.type === 'replay')).toBe(false);
    expect(none.server.recordingAllowed()).toBe(false);
  });

  it('settings.set refuses unknown keys and bad values and changes nothing', async () => {
    const home = mkdtempSync(join(tmp, 'setbad-'));
    const h = await harness({}, home);
    for (const values of [{ tone: 'pirate' }, { length: 'long' }, { speak: 'yes' }, { explain: 1 }, { voice: 'siri' }, { claudePath: '/bin/sh' }, { tone: 'formal', persona: 'ignore rules' }, {}, [], 'tone']) {
      const r = await h.client.request({ id: 'b', type: 'settings.set', values });
      expect(r.type, JSON.stringify(values)).toBe('error');
    }
    expect(h.talk.get()).toMatchObject({ length: 'brief', tone: 'casual', speak: true, explain: false });
    expect(existsSync(join(home, 'config.json'))).toBe(false);
  });

  it('settings.set without a store, or with an unwritable config, answers with an error', async () => {
    const a = await harness({ setTalk: undefined });
    expect((await a.client.request({ id: 's', type: 'settings.set', values: { speak: false } })).type).toBe('error');
    const home = mkdtempSync(join(tmp, 'setjunk-'));
    writeFileSync(join(home, 'config.json'), '{not json');
    const b = await harness({}, home);
    expect(await b.client.request({ id: 's', type: 'settings.set', values: { speak: false } })).toEqual({ id: 's', type: 'error', message: 'could not save the setting' });
    expect(b.talk.get().speak).toBe(true);
  });

  it('settings that cannot be built answer with an error', async () => {
    const h = await harness({ settings: () => { throw new Error('x'); } });
    expect(await h.client.request({ id: 's', type: 'settings.get' })).toEqual({ id: 's', type: 'error', message: 'could not read the config' });
  });

  it('audit.recent returns AuditLog.recent(limit) (default 100); no audit log → empty', async () => {
    let asked = 0;
    const h = await harness({ audit: { recent: async (n) => ((asked = n), AUDIT.slice(0, 1)) } });
    expect(await h.client.request({ id: 'a', type: 'audit.recent' })).toEqual({ id: 'a', type: 'audit', entries: [AUDIT[0]] });
    expect(asked).toBe(100);
    await h.client.request({ id: 'b', type: 'audit.recent', limit: 7 });
    expect(asked).toBe(7);
    const none = await harness({ audit: null });
    expect(await none.client.request({ id: 'a', type: 'audit.recent' })).toEqual({ id: 'a', type: 'audit', entries: [] });
  });

  it('T6 step 3: audit.recent drops the label, intent, error and args of private-site entries (built-in lists by default)', async () => {
    const secret = { element: 'row "your code is 771204"', intent: 'open the code', error: 'page said 771204', args: { text: '[6 chars] "771204"' } };
    const entries = [
      { ts: '2026-11-01T14:03:20.000Z', tool: 'click', kind: 'click', urlBefore: 'https://mail.google.com/mail/u/0/', outcome: 'error', ...secret },
      { ts: '2026-11-01T14:03:21.000Z', tool: 'click', kind: 'click', urlAfter: 'https://outlook.live.com/mail/', outcome: 'ok', ...secret },
      { ts: '2026-11-01T14:03:22.000Z', tool: 'click', kind: 'click', urlBefore: 'https://intranet.example.org/', outcome: 'ok', ...secret },
      { ts: '2026-11-01T14:03:23.000Z', tool: 'click', kind: 'click', urlBefore: 'https://www.youtube.com/', outcome: 'ok', ...secret },
    ] as AuditEntry[];
    const h = await harness({ audit: { recent: async () => entries } });
    const a = (await h.client.request({ id: 'a', type: 'audit.recent' })) as unknown as { entries: AuditEntry[] };
    expect(a.entries[0]).toEqual({ ts: '2026-11-01T14:03:20.000Z', tool: 'click', kind: 'click', urlBefore: 'https://mail.google.com', outcome: 'error' }); // URL cut to the origin
    expect(JSON.stringify(a.entries.slice(0, 2))).not.toContain('771204');
    expect(a.entries[2]).toEqual(entries[2]); // not built in: kept, unless the owner lists it
    expect(a.entries[3]).toEqual(entries[3]);
    const own = await harness({ audit: { recent: async () => entries }, isPrivateUrl: (u) => u.includes('intranet.example.org') });
    const b = (await own.client.request({ id: 'b', type: 'audit.recent' })) as unknown as { entries: AuditEntry[] };
    expect(b.entries[2]).not.toHaveProperty('element');
    expect(b.entries[3]).toEqual(entries[3]);
    expect(entries[0]?.element).toBe(secret.element); // the log's own entries are not changed
  });

  it('phone.on / phone.off / zen.open / doctor.run answer from the control; errors and a missing control say why', async () => {
    const h = await harness();
    expect(await h.client.request({ id: 'p', type: 'phone.on' })).toEqual({ id: 'p', type: 'phone', on: true, lines: ['✓ Locked: the phone session can use only Stephen phone tools.'] });
    expect(await h.client.request({ id: 'q', type: 'phone.off' })).toMatchObject({ id: 'q', type: 'phone', on: false });
    expect(await h.client.request({ id: 'z', type: 'zen.open' })).toEqual({ id: 'z', type: 'zen', ok: true, message: 'Zen is ready for Stephen (pid 4242).' });
    expect(await h.client.request({ id: 'd', type: 'doctor.run' })).toEqual({ id: 'd', type: 'doctor', checks: [{ ok: false, label: 'Chrome installed' }], problems: 1, blocking: 0 });
    const failing = await harness({ control: { ...FAKE_CONTROL, phoneOn: async () => Promise.reject(new Error('The phone link is already turning on.')) } });
    expect(await failing.client.request({ id: 'p', type: 'phone.on' })).toEqual({ id: 'p', type: 'error', message: 'The phone link is already turning on.' });
    const none = await harness({ control: undefined });
    expect(await none.client.request({ id: 'd', type: 'doctor.run' })).toEqual({ id: 'd', type: 'error', message: 'not available in this listener' });
  });

  it('latency.get answers with the report text for the asked days (default 7); without it, an error', async () => {
    const asked: number[] = [];
    const h = await harness({ latency: (days: number) => (asked.push(days), { triggers: 3, text: `report ${days}` }) });
    expect(await h.client.request({ id: 'l', type: 'latency.get' })).toEqual({ id: 'l', type: 'latency', days: 7, triggers: 3, text: 'report 7' });
    expect(await h.client.request({ id: 'l2', type: 'latency.get', days: 30 })).toEqual({ id: 'l2', type: 'latency', days: 30, triggers: 3, text: 'report 30' });
    expect(await h.client.request({ id: 'l3', type: 'latency.get', days: 2 })).toMatchObject({ id: 'l3', type: 'error' });
    expect(asked).toEqual([7, 30]);
    const none = await harness({ latency: undefined });
    expect(await none.client.request({ id: 'l', type: 'latency.get' })).toEqual({ id: 'l', type: 'error', message: 'not available in this listener' });
  });

  it('usage.get answers from the listener; without it, an error', async () => {
    const h = await harness();
    expect(await h.client.request({ id: 'u', type: 'usage.get' })).toEqual({ id: 'u', type: 'usage', context: null, memory: { bytes: 6800, budget: 8192, percent: 83, warn: true } });
    const none = await harness({ usage: undefined });
    expect(await none.client.request({ id: 'u', type: 'usage.get' })).toEqual({ id: 'u', type: 'error', message: 'not available in this listener' });
  });

  it('Memory page: propose → suggestions → keep (origin recorded) / skip; nothing is saved without keep', async () => {
    const h = await harness();
    const p1 = await h.client.request({ id: 'a', type: 'memory.propose', text: 'I moved to Fit4Less' });
    expect(p1).toMatchObject({ id: 'a', type: 'suggestions', suggestions: [{ id: 'p1', text: 'I moved to Fit4Less', origin: 'you', untrusted: false }] });
    expect(await h.memory.list()).toEqual([]);
    expect(h.calls.ends).toBe(0);
    h.proposals.propose('Lab 4 is due Friday', 'you');
    const list = await h.client.request({ id: 'b', type: 'memory.suggestions' });
    expect((list.suggestions as { id: string; untrusted: boolean }[]).map((s) => [s.id, s.untrusted])).toEqual([['p2', false], ['p1', false]]);
    // a secret is refused before it is ever stored as a proposal
    expect(await h.client.request({ id: 'c', type: 'memory.propose', text: 'my password is hunter2' })).toEqual({ id: 'c', type: 'error', message: MEMORY_MESSAGES.secret });
    // keep with edited text: saved through the memory store, origin recorded, proposal gone, conversation ended
    const kept = await h.client.request({ id: 'd', type: 'memory.keep', propId: 'p2', text: 'Lab 4 is due Thursday' });
    expect(kept).toMatchObject({ id: 'd', type: 'memory', items: [{ id: 'm1', text: 'Lab 4 is due Thursday', source: 'app', origin: 'you' }] });
    expect(h.calls.ends).toBe(1);
    expect(h.proposals.list().map((p) => p.id)).toEqual(['p1']);
    // a refused keep leaves the proposal waiting
    expect(await h.client.request({ id: 'e', type: 'memory.keep', propId: 'p1', text: 'my bank pin is 4821' })).toEqual({ id: 'e', type: 'error', message: MEMORY_MESSAGES.secret });
    expect(h.proposals.list().map((p) => p.id)).toEqual(['p1']);
    expect(await h.client.request({ id: 'f', type: 'memory.skip', propId: 'p1' })).toEqual({ id: 'f', type: 'suggestions', suggestions: [] });
    expect(await h.client.request({ id: 'g', type: 'memory.skip', propId: 'p1' })).toEqual({ id: 'g', type: 'error', message: PROPOSAL_GONE_MESSAGE });
    expect(await h.client.request({ id: 'h', type: 'memory.keep', propId: 'p9' })).toEqual({ id: 'h', type: 'error', message: PROPOSAL_GONE_MESSAGE });
    expect((await h.memory.list()).map((i) => i.text)).toEqual(['Lab 4 is due Thursday']);
  });

  it('memory.graph and memory.usage', async () => {
    const h = await harness();
    await h.memory.add('my gym is Fit4Less', 'cli');
    h.proposals.propose('I go to Fit4Less every morning', 'you');
    expect(await h.client.request({ id: 'g', type: 'memory.graph' })).toEqual({
      id: 'g',
      type: 'graph',
      nodes: [
        { id: 'm1', text: 'my gym is Fit4Less', kind: 'places', new: false },
        { id: 'p1', text: 'I go to Fit4Less every morning', kind: 'habits', new: true },
      ],
      links: [{ a: 'm1', b: 'p1' }],
    });
    expect(await h.client.request({ id: 'u', type: 'memory.usage' })).toEqual({ id: 'u', type: 'memory.usage', memory: { bytes: 6800, budget: 8192, percent: 83, warn: true } });
    const off = await harness({ memory: null });
    for (const type of ['memory.graph', 'memory.suggestions']) {
      expect(await off.client.request({ id: 'x', type })).toEqual({ id: 'x', type: 'error', message: MEMORY_OFF_MESSAGE });
    }
    expect(await off.client.request({ id: 'y', type: 'memory.propose', text: 'I like tea' })).toEqual({ id: 'y', type: 'error', message: MEMORY_OFF_MESSAGE });
    const noUsage = await harness({ usage: undefined });
    expect(await noUsage.client.request({ id: 'u', type: 'memory.usage' })).toEqual({ id: 'u', type: 'error', message: 'not available in this listener' });
  });

  it('personal.summary answers from the listener (read-only); without it, an error', async () => {
    const h = await harness();
    const got = await h.client.request({ id: 'p', type: 'personal.summary' });
    expect(got).toMatchObject({ id: 'p', type: 'personal', about: { name: 'Cris', notes: [], timeZone: 'America/Toronto' } });
    expect((got.permissions as { columns: string[] }).columns).toEqual(['F5', 'Hey Stephen', 'Phone']);
    const none = await harness({ personal: undefined });
    expect(await none.client.request({ id: 'p', type: 'personal.summary' })).toEqual({ id: 'p', type: 'error', message: 'not available in this listener' });
    const broken = await harness({ personal: async () => { throw new Error('boom'); } });
    expect(await broken.client.request({ id: 'p', type: 'personal.summary' })).toEqual({ id: 'p', type: 'error', message: 'could not read the personal summary' });
  });

  it('window.open forwards to the helper, or says why it could not', async () => {
    const h = await harness();
    expect(await h.client.request({ id: 'w', type: 'window.open' })).toEqual({ id: 'w', type: 'ok' });
    expect(h.calls.opens).toBe(1);
    const off = await harness({ openWindow: () => 'no helper' });
    expect(await off.client.request({ id: 'w', type: 'window.open' })).toEqual({ id: 'w', type: 'error', message: 'no helper' });
  });
});

describe('pushes', () => {
  it('hello answers, then pushes the current state; state changes and heard reach every client', async () => {
    const h = await harness({ listening: () => false, model: 'haiku' });
    h.server.setState('listening');
    expect(await h.client.request({ id: 'h', type: 'hello', version: '1' })).toEqual({ id: 'h', type: 'hello', version: '1', listening: false, model: 'haiku', confirms: true });
    const helloAt = h.client.messages.findIndex((m) => m.id === 'h');
    await h.client.waitFor((m) => m.type === 'state' && h.client.messages.indexOf(m) > helloAt);
    expect(h.client.messages[helloAt + 1]).toEqual({ type: 'state', state: 'listening' });

    const second = await h.connect();
    await h.client.request({ id: 'sync', type: 'chat.stop' }); // both connected before pushing
    expect(h.server.clientCount).toBe(2);
    h.server.setState('recording');
    h.server.setState('recording'); // duplicate: not re-sent
    h.server.heard('play some lo-fi on youtube music', 'voice-ptt');
    for (const c of [h.client, second]) {
      await c.waitFor((m) => m.type === 'heard');
      expect(c.messages.filter((m) => m.type === 'state' && m.state === 'recording')).toHaveLength(1);
      expect(c.messages.find((m) => m.type === 'heard')).toEqual({ type: 'heard', text: 'play some lo-fi on youtube music', source: 'voice-ptt' });
    }
  });

  it('voice commands get chat.done too (from commandDone)', async () => {
    const h = await harness();
    h.server.commandDone({ id: 'h_v', result: 'cancelled', outcome: 'cancelled', source: 'voice-ptt', said: 'x', reply: '', ranClaude: true, followUp: false, ms: 900, turns: 0, route: 'model', replyMs: 0 }, []);
    expect(await h.client.waitFor((m) => m.type === 'chat.done')).toEqual({ type: 'chat.done', entryId: 'h_v', reply: '', outcome: 'cancelled', tools: [], ms: 900 });
  });

  it('chat.done carries the steps it is given (readCommandSteps builds them), and none when there are none', async () => {
    const h = await harness();
    const steps = [{ text: 'Used gmail_search', status: 'ok' as const }, { text: 'Tried weather_now, it failed', status: 'failed' as const }];
    h.server.commandDone({ id: 'h_s', result: 'ok', outcome: 'ok', source: 'app', said: 'x', reply: 'Done.', ranClaude: true, followUp: false, ms: 900, turns: 1, route: 'model', replyMs: 0 }, ['gmail_search', 'weather_now'], steps);
    expect((await h.client.waitFor((m) => m.type === 'chat.done' && m.entryId === 'h_s')).steps).toEqual(steps);
    h.server.commandDone({ id: 'h_n', result: 'ok', outcome: 'ok', source: 'app', said: 'x', reply: 'Done.', ranClaude: true, followUp: false, ms: 900, turns: 1, route: 'model', replyMs: 0 }, [], []);
    expect((await h.client.waitFor((m) => m.type === 'chat.done' && m.entryId === 'h_n')).steps).toBeUndefined();
  });

  it('closing the server disconnects clients', async () => {
    const h = await harness();
    await h.server.close();
    await sleep(20);
    expect(h.client.closed).toBe(true);
  });
});

describe('Ask box confirmations (confirm.ask / confirm / confirm.answer / confirm.end)', () => {
  const ASK = { type: 'confirm.ask', title: 'mail.google.com — Stephen wants to click a button', body: 'Site: https://mail.google.com', timeoutMs: 60_000 };
  async function withBox() {
    const h = await harness();
    const box = h.client;
    await box.request({ id: 'hb', type: 'hello', version: '1', confirms: true });
    const gate = await h.connect();
    return { h, box, gate };
  }

  it('no Ask box connected: unavailable at once (the gate shows the dialog)', async () => {
    const h = await harness();
    await h.client.request({ id: 'h', type: 'hello', version: '1' }); // a window/CLI that did not opt in
    const gate = await h.connect();
    expect(await gate.request({ id: 'g1', ...ASK })).toEqual({ id: 'g1', type: 'confirm.result', outcome: 'unavailable' });
    expect(h.client.messages.some((m) => m.type === 'confirm')).toBe(false);
  });

  it('the box gets the question; its click with the exact id settles it once, and confirm.end follows', async () => {
    const { box, gate } = await withBox();
    gate.send({ id: 'g1', ...ASK });
    const q = await box.waitFor((m) => m.type === 'confirm');
    expect(q).toMatchObject({ type: 'confirm', title: ASK.title, body: ASK.body });
    expect(gate.messages.some((m) => m.type === 'confirm')).toBe(false); // never sent back to the asker
    const confirmId = q.confirmId as string;
    expect(await box.request({ id: 'b1', type: 'confirm.answer', confirmId, approve: true })).toEqual({ id: 'b1', type: 'ok' });
    expect(await gate.waitFor((m) => m.id === 'g1')).toEqual({ id: 'g1', type: 'confirm.result', outcome: 'approved' });
    expect(await box.waitFor((m) => m.type === 'confirm.end')).toEqual({ type: 'confirm.end', confirmId, reason: 'answered' });
    // A second answer (replay) or another id answers nothing.
    expect(await box.request({ id: 'b2', type: 'confirm.answer', confirmId, approve: false })).toMatchObject({ id: 'b2', type: 'error' });
    expect(gate.messages.filter((m) => m.id === 'g1')).toHaveLength(1);
  });

  it('an answer naming another id, or from the asking connection, does not settle the question', async () => {
    const { box, gate } = await withBox();
    gate.send({ id: 'g1', ...ASK });
    const q = await box.waitFor((m) => m.type === 'confirm');
    const other = '00000000-0000-4000-8000-000000000000';
    expect(await box.request({ id: 'b1', type: 'confirm.answer', confirmId: other, approve: true })).toMatchObject({ type: 'error' });
    expect(await gate.request({ id: 'g2', type: 'confirm.answer', confirmId: q.confirmId, approve: true })).toMatchObject({ type: 'error' });
    expect(gate.messages.some((m) => m.id === 'g1')).toBe(false);
    await box.request({ id: 'b2', type: 'confirm.answer', confirmId: q.confirmId, approve: false });
    expect(await gate.waitFor((m) => m.id === 'g1')).toMatchObject({ outcome: 'declined' });
  });

  it('unanswered: declined after timeoutMs; the last box leaving: unavailable; the asker leaving: confirm.end', async () => {
    const { h, box, gate } = await withBox();
    gate.send({ id: 'g1', ...ASK, timeoutMs: 1000 });
    expect(await gate.waitFor((m) => m.id === 'g1', 3000)).toMatchObject({ outcome: 'declined' });
    expect(await box.waitFor((m) => m.type === 'confirm.end')).toMatchObject({ reason: 'timeout' });

    gate.send({ id: 'g2', ...ASK });
    const q2 = await box.waitFor((m) => m.type === 'confirm' && box.messages.filter((x) => x.type === 'confirm').length === 2);
    const gate2 = await h.connect();
    gate2.send({ id: 'g3', ...ASK });
    await box.waitFor((m) => m.type === 'confirm' && m.confirmId !== q2.confirmId && box.messages.filter((x) => x.type === 'confirm').length === 3);
    gate2.close();
    await box.waitFor((m) => m.type === 'confirm.end' && box.messages.filter((x) => x.type === 'confirm.end').length === 2);
    expect(box.messages.filter((x) => x.type === 'confirm.end')[1]).toMatchObject({ reason: 'gone' });
    // The last box leaving lets the dialog take the question, so it must end as gone, never timeout. No box is left to
    // get the push, so the reason handed to settle() is what is checked.
    const settle = vi.spyOn(h.server as unknown as { settle: (...a: unknown[]) => void }, 'settle');
    box.close();
    expect(await gate.waitFor((m) => m.id === 'g2')).toMatchObject({ outcome: 'unavailable' });
    expect(settle.mock.calls).toEqual([[expect.any(String), 'unavailable', 'gone']]);
  });

  it('a box that connects late gets the waiting question', async () => {
    const h = await harness();
    const gate = h.client;
    const early = await h.connect();
    await early.request({ id: 'e', type: 'hello', version: '1', confirms: true });
    gate.send({ id: 'g1', ...ASK });
    await early.waitFor((m) => m.type === 'confirm');
    const late = await h.connect();
    await late.request({ id: 'l', type: 'hello', version: '1', confirms: true });
    expect(await late.waitFor((m) => m.type === 'confirm')).toMatchObject({ title: ASK.title });
  });

  it('AppConfirmer (the gate side): approved / declined from the box, unavailable without a box or a listener', async () => {
    const { h, box } = await withBox();
    const c = new AppConfirmer(h.server.socketPath, 60_000);
    const answer = (approve: boolean) =>
      box.waitFor((m) => m.type === 'confirm' && !box.messages.some((x) => x.type === 'confirm.end' && x.confirmId === m.confirmId)).then((q) =>
        box.send({ id: `b${approve}`, type: 'confirm.answer', confirmId: q.confirmId, approve }),
      );
    let p = c.confirm({ title: 'T', body: 'B' });
    await answer(true);
    expect(await p).toBe('approved');
    await box.waitFor((m) => m.type === 'confirm.end');
    p = c.confirm({ title: 'T', body: 'B' });
    await answer(false);
    expect(await p).toBe('declined');
    box.close();
    await sleep(20);
    expect(await new AppConfirmer(h.server.socketPath, 60_000).confirm({ title: 'T', body: 'B' })).toBe('unavailable');
    expect(await new AppConfirmer(join(h.home, 'run', 'nobody.sock'), 60_000).confirm({ title: 'T', body: 'B' })).toBe('unavailable');
  });

  it("AppConfirmer: the line on the missing Always allow sits above the model's words (#769)", async () => {
    const { h, box } = await withBox();
    const p = new AppConfirmer(h.server.socketPath, 60_000).confirm({
      title: 'T',
      body: 'Why you are asked: r\nClaude says (unverified): «$& hi»\nPage says (unverified):\n  Element label: «x»',
      noOffer: 'Always allow is not offered, because $&.',
    });
    const q = await box.waitFor((m) => m.type === 'confirm');
    expect((q.body as string).split('\n')).toEqual([
      'Why you are asked: r',
      'Always allow is not offered, because $&.',
      'Claude says (unverified): «$& hi»',
      'Page says (unverified):',
      '  Element label: «x»',
    ]);
    box.send({ id: 'b1', type: 'confirm.answer', confirmId: q.confirmId, approve: false });
    expect(await p).toBe('declined');
  });

  it('AppConfirmer: an older listener (hello without confirms) is unavailable, not a silent wait', async () => {
    const home = mkdtempSync(join(tmp, 'old-'));
    const path = join(home, 'old.sock');
    const old = createServer((s) =>
      s.on('data', (d) => {
        for (const line of d.toString().split('\n').filter(Boolean)) {
          const m = JSON.parse(line) as Msg;
          if (m.type === 'hello') s.write(`${JSON.stringify({ id: m.id, type: 'hello', version: '1', listening: true, model: 'x' })}\n`);
        }
      }),
    );
    await new Promise<void>((r) => old.listen(path, r));
    try {
      expect(await new AppConfirmer(path, 60_000).confirm({ title: 'T', body: 'B' })).toBe('unavailable');
    } finally {
      old.close();
    }
  });

  it("buildConfirmer 'auto' on macOS: elicit, then the Ask box, then the dialog; 'dialog' mode never uses the box", () => {
    const safety = { confirm: 'auto' as const, confirmTimeoutSec: 120 };
    const kinds = (c: ReturnType<typeof buildConfirmer>) => ('confirmers' in c ? (c.confirmers as { kind: string }[]).map((x) => x.kind) : [c.kind]);
    expect(kinds(buildConfirmer(safety, { platform: 'darwin', home: '/h', elicit: async () => 'accept' }))).toEqual(['elicit', 'app', 'dialog']);
    expect(kinds(buildConfirmer(safety, { platform: 'linux', home: '/h' }))).toEqual(['dialog']);
    expect(kinds(buildConfirmer(safety, { platform: 'darwin' }))).toEqual(['dialog']);
    expect(kinds(buildConfirmer({ ...safety, confirm: 'dialog' }, { platform: 'darwin', home: '/h' }))).toEqual(['dialog']);
  });

  it("R9-2 buildConfirmer 'app' (listener-started serves): the Ask box, then the dialog; never elicit", () => {
    const safety = { confirm: 'app' as const, confirmTimeoutSec: 120 };
    const kinds = (c: ReturnType<typeof buildConfirmer>) => ('confirmers' in c ? (c.confirmers as { kind: string }[]).map((x) => x.kind) : [c.kind]);
    expect(kinds(buildConfirmer(safety, { platform: 'darwin', home: '/h', elicit: async () => 'accept' }))).toEqual(['app', 'dialog']);
    expect(kinds(buildConfirmer(safety, { platform: 'linux', home: '/h' }))).toEqual(['dialog']);
  });

  it('R9-7 confirm.answer is accepted only from an Ask box (hello with confirms: true)', async () => {
    const { h, box, gate } = await withBox();
    const plain = await h.connect();
    await plain.request({ id: 'p0', type: 'hello', version: '1' });
    gate.send({ id: 'g1', ...ASK });
    const q = await box.waitFor((m) => m.type === 'confirm');
    expect(await plain.request({ id: 'p1', type: 'confirm.answer', confirmId: q.confirmId, approve: true })).toMatchObject({ type: 'error' });
    expect(gate.messages.some((m) => m.id === 'g1')).toBe(false);
    await box.request({ id: 'b1', type: 'confirm.answer', confirmId: q.confirmId, approve: true });
    expect(await gate.waitFor((m) => m.id === 'g1')).toMatchObject({ outcome: 'approved' });
  });

  it('R9-7 a gate connection (sent confirm.ask) gets no heard / chat.done / state pushes', async () => {
    const { h, box, gate } = await withBox();
    gate.send({ id: 'g0', type: 'hello', version: '1' });
    gate.send({ id: 'g1', ...ASK });
    await box.waitFor((m) => m.type === 'confirm');
    h.server.heard('read my email', 'voice-ptt');
    h.server.setState('working');
    h.server.commandDone({ id: 'h_x', reply: 'You have 3 new emails', outcome: 'ok', ms: 5 } as never, []);
    await box.waitFor((m) => m.type === 'chat.done');
    await sleep(20);
    expect(gate.messages.filter((m) => m.type === 'heard' || m.type === 'chat.done' || m.type === 'state')).toEqual([]);
  });

  it('R9-7 AppConfirmer applies the 4096-byte cap per line, not to several lines read at once', async () => {
    const home = mkdtempSync(join(tmp, 'cap-'));
    const path = join(home, 'cap.sock');
    const filler = `${JSON.stringify({ type: 'heard', text: 'x'.repeat(3000), source: 'voice-ptt' })}\n`;
    const srv = createServer((s) =>
      s.on('data', (d) => {
        for (const line of d.toString().split('\n').filter(Boolean)) {
          const m = JSON.parse(line) as Msg;
          if (m.type === 'hello') s.write(`${JSON.stringify({ id: m.id, type: 'hello', version: '1', confirms: true })}\n`);
          if (m.type === 'confirm.ask') s.write(filler + filler + `${JSON.stringify({ id: m.id, type: 'confirm.result', outcome: 'approved' })}\n`);
        }
      }),
    );
    await new Promise<void>((r) => srv.listen(path, r));
    try {
      expect(await new AppConfirmer(path, 60_000).confirm({ title: 'T', body: 'B' })).toBe('approved');
    } finally {
      srv.close();
    }
  });

  it('#547 AppConfirmer sends what may be remembered; a question without it goes out byte for byte as before', async () => {
    const home = mkdtempSync(join(tmp, 'raw-'));
    const path = join(home, 'raw.sock');
    const asks: string[] = [];
    const srv = createServer((s) =>
      s.on('data', (d) => {
        for (const line of d.toString().split('\n').filter(Boolean)) {
          const m = JSON.parse(line) as Msg;
          if (m.type === 'hello') s.write(`${JSON.stringify({ id: m.id, type: 'hello', version: '1', confirms: true })}\n`);
          if (m.type !== 'confirm.ask') continue;
          asks.push(line);
          s.write(`${JSON.stringify({ id: m.id, type: 'confirm.result', outcome: 'approved' })}\n`);
        }
      }),
    );
    await new Promise<void>((r) => srv.listen(path, r));
    try {
      const pair = { host: 'gemini.google.com', rule: 'high-risk-key' };
      const c = new AppConfirmer(path, 60_000);
      expect(await c.confirm({ title: 'T', body: 'B' })).toBe('approved');
      expect(await c.confirm({ title: 'T', body: 'B', rememberable: [pair] })).toBe('approved');
      expect(await c.confirm({ title: 'T', body: 'B', rememberable: [] })).toBe('approved');
      // Only the host and the rule go on the wire.
      expect(await c.confirm({ title: 'T', body: 'B', rememberable: [{ ...pair, extra: 'x' } as typeof pair] })).toBe('approved');
      const plain = '{"id":"g1","type":"confirm.ask","title":"T","body":"B","timeoutMs":60000}';
      const withPair = '{"id":"g1","type":"confirm.ask","title":"T","body":"B","timeoutMs":60000,"rememberable":[{"host":"gemini.google.com","rule":"high-risk-key"}]}';
      expect(asks).toEqual([plain, withPair, plain, withPair]);
      // #139: the asking command's id goes along when there is one.
      const id = 'h_0123456789abcdef';
      for (const cmd of [id, undefined]) expect(await new AppConfirmer(path, 60_000, () => cmd).confirm({ title: 'T', body: 'B' })).toBe('approved');
      expect(asks.slice(4)).toEqual([`${plain.slice(0, -1)},"cmd":"${id}"}`, plain]);
    } finally {
      srv.close();
    }
  });

  describe('#139 the source on a question', () => {
    const A = 'h_00000000000000aa';
    const B = 'h_00000000000000bb';
    const NONE = 'no source key';

    /** The source on the push for one question that carries `cmd`. */
    async function asked(t: Awaited<ReturnType<typeof withBox>>, cmd?: string): Promise<unknown> {
      const before = t.box.messages.length;
      t.gate.send({ id: `g${before}`, ...ASK, ...(cmd ? { cmd } : {}) });
      const q = await t.box.waitFor((m) => m.type === 'confirm' && t.box.messages.indexOf(m) >= before);
      return 'source' in q ? q.source : NONE;
    }

    it('is there only when the question carries the id of the last started command', async () => {
      const t = await withBox();
      expect(await asked(t, A), 'no command yet').toBe(NONE);
      t.h.server.heard('open the page', 'app', A);
      expect(await asked(t, A)).toBe('app');
      expect(await asked(t), 'another client: no id').toBe(NONE);
      expect(await asked(t, B), 'another id').toBe(NONE);
      t.h.server.heard('and now this', 'voice-wake', B);
      expect(await asked(t, A), 'a slow call of the command before').toBe(NONE);
      expect(await asked(t, B)).toBe('voice-wake');
      t.h.server.heard('one-shot run', 'voice-ptt');
      expect(await asked(t, B), 'a command without an id').toBe(NONE);
    });

    it('stays on an open question when the next command starts, also for a window that connects later; heard never carries the id', async () => {
      const { h, box, gate } = await withBox();
      h.server.heard('open the page', 'app', A);
      gate.send({ id: 'g1', ...ASK, cmd: A });
      const q = await box.waitFor((m) => m.type === 'confirm');
      h.server.heard('and now this', 'voice-wake', B);
      const late = await h.connect();
      await late.request({ id: 'l', type: 'hello', version: '1', confirms: true });
      expect(await late.waitFor((m) => m.type === 'confirm')).toEqual(q);
      expect(q.source).toBe('app');
      await box.waitFor((m) => m.type === 'heard' && m.text === 'and now this');
      expect(JSON.stringify(box.messages)).not.toMatch(/h_0{14}/);
    });
  });

  it('the gate and the listener agree on the socket path', async () => {
    const { appSocketFor } = await import('../../src/safety/app-confirm.js');
    expect(appSocketFor('/Users/cris/.stephen')).toBe(appSocketPath('/Users/cris/.stephen'));
  });
});

/**
 * Always allow (#547) PR 2, [DEV REVIEW]: only the window writes `<home>/permissions.json`, through confirm.answer
 * always or permissions.set. The listener trusts no fact from the gate: it runs canRememberHost on the host and rule.
 */
describe('Always allow: confirm.answer always, permissions.list and permissions.set (#547)', () => {
  const ASK = { type: 'confirm.ask', title: 'gemini.google.com: press Enter to send', body: 'Site: https://gemini.google.com/app', timeoutMs: 60_000 };
  const GEMINI = { host: 'gemini.google.com', rule: 'high-risk-key' };
  const today = () => localDate(new Date());
  const row = (host: string, rule: string, choice: 'allow' | 'block', since = today()): RememberedRow => ({ host, rule, choice, since });

  async function withWindow(o: { lists?: () => PolicyLists; path?: string } = {}) {
    const home = mkdtempSync(join(tmp, 'perm-'));
    const path = o.path ?? join(home, PERMISSIONS_FILE);
    const h = await harness({ permissions: { path, lists: o.lists ?? (() => compileLists(safetyCfg())) } }, home);
    const win = h.client;
    await win.request({ id: 'w0', type: 'hello', version: '1', confirms: true });
    const gate = await h.connect();
    let n = 0;
    /** The gate asks; the window answers; returns the window's reply and the gate's outcome. */
    const answer = async (rememberable: unknown, a: { approve?: boolean; always?: boolean } = {}, by = win) => {
      const gid = `g${++n}`;
      gate.send({ id: gid, ...ASK, ...(rememberable === undefined ? {} : { rememberable }) });
      const q = await by.waitFor((m) => m.type === 'confirm' && !by.messages.some((x) => x.type === 'confirm.end' && x.confirmId === m.confirmId));
      const reply = await by.request({ id: `a${n}`, type: 'confirm.answer', confirmId: q.confirmId, approve: a.approve ?? true, ...(a.always === false ? {} : { always: true }) });
      const outcome = (await gate.waitFor((m) => m.id === gid)).outcome;
      await by.waitFor((m) => m.type === 'confirm.end' && m.confirmId === q.confirmId);
      return { q, reply, outcome };
    };
    const set = (host: string, rule: string, choice: string, by = win) => by.request({ id: `s${++n}`, type: 'permissions.set', host, rule, choice });
    const list = (by = win) => by.request({ id: `l${++n}`, type: 'permissions.list' });
    return { h, home, path, win, gate, answer, set, list };
  }

  it('1: the window\'s Always allow saves one allow row (0600) before the gate hears approved', async () => {
    const t = await withWindow();
    const server = t.h.server as unknown as { settle: (...a: unknown[]) => void };
    const settle = server.settle.bind(server);
    const fileAtSettle: boolean[] = [];
    server.settle = (...a: unknown[]) => {
      fileAtSettle.push(existsSync(t.path));
      settle(...a);
    };
    const r = await t.answer([GEMINI]);
    expect(r.q).toMatchObject({ type: 'confirm', rememberable: [GEMINI] });
    expect(r.reply).toEqual({ id: 'a1', type: 'ok', saved: true });
    expect(r.outcome).toBe('approved');
    expect(fileAtSettle).toEqual([true]);
    expect(statSync(t.path).mode & 0o777).toBe(0o600);
    expect(readPermissions(t.path)).toEqual([row('gemini.google.com', 'high-risk-key', 'allow')]);
    // The same pair again changes nothing; the list has one row.
    expect((await t.answer([GEMINI, GEMINI])).reply).toMatchObject({ saved: true });
    expect(readPermissions(t.path)).toHaveLength(1);
  });

  it('2: a never host, a never rule, the user\'s sensitiveDomains (also a parent domain or a path entry) or one bad pair saves nothing; the gate still gets approved', async () => {
    for (const [rememberable, sensitiveDomains] of [
      [[{ host: 'mail.google.com', rule: 'high-risk-key' }], []],
      [[{ host: 'gemini.google.com', rule: 'upload' }], []],
      [[GEMINI], ['gemini.google.com']],
      [[GEMINI], ['google.com']],
      [[GEMINI], ['gemini.google.com/settings']],
      [[{ host: 'intranet.example.org', rule: 'high-risk-key' }], ['example.org']],
      [[{ host: 'intranet.example.org', rule: 'high-risk-key' }], ['intranet.example.org/hr']],
      [[GEMINI, { host: 'mail.google.com', rule: 'high-risk-key' }], []],
    ] as [unknown[], string[]][]) {
      const t = await withWindow({ lists: () => compileLists(safetyCfg({ sensitiveDomains })) });
      const r = await t.answer(rememberable);
      expect(r.reply, JSON.stringify(rememberable)).toEqual({ id: 'a1', type: 'ok', saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
      expect(r.outcome).toBe('approved');
      expect(existsSync(t.path)).toBe(false);
    }
  });

  it('3: always with Deny, or with nothing to remember, saves nothing; a bad rememberable makes the ask a protocol error', async () => {
    const t = await withWindow();
    const denied = await t.answer([GEMINI], { approve: false });
    expect(denied.reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
    expect(denied.outcome).toBe('declined');
    for (const none of [undefined, []]) {
      const r = await t.answer(none);
      expect(r.q).not.toHaveProperty('rememberable');
      expect(r.reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
      expect(r.outcome).toBe('approved');
    }
    // Without always the reply is the plain ok, as before.
    expect((await t.answer([GEMINI], { always: false })).reply).toEqual({ id: expect.any(String), type: 'ok' });
    expect(existsSync(t.path)).toBe(false);
    const nine = Array.from({ length: 9 }, (_, i) => ({ host: `h${i}.example.com`, rule: 'high-risk-key' }));
    for (const bad of [nine, [{ host: 'Gemini.Google.com', rule: 'high-risk-key' }]]) {
      expect(await t.gate.request({ id: 'bad', ...ASK, rememberable: bad })).toMatchObject({ id: 'bad', type: 'error' });
      t.gate.messages.length = 0;
    }
    expect(t.win.messages.filter((m) => m.type === 'confirm')).toHaveLength(4);
  });

  it('4: a connection that is both a gate and an Ask box, or a plain client, cannot write', async () => {
    const t = await withWindow();
    t.win.close();
    await sleep(20);
    const both = await t.h.connect();
    await both.request({ id: 'b0', type: 'hello', version: '1', confirms: true });
    expect(await both.request({ id: 'b1', ...ASK })).toMatchObject({ type: 'confirm.result', outcome: 'unavailable' }); // now also a gate
    const r = await t.answer([GEMINI], {}, both);
    expect(r.reply).toEqual({ id: expect.any(String), type: 'ok', saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
    expect(r.outcome).toBe('approved');
    const plain = await t.h.connect();
    await plain.request({ id: 'p0', type: 'hello', version: '1' });
    for (const c of [both, plain, t.gate]) {
      expect(await t.list(c)).toMatchObject({ type: 'error', message: ONLY_WINDOW_PERMISSIONS_MESSAGE });
      expect(await t.set('chat.example.com', 'high-risk-key', 'allow', c)).toMatchObject({ type: 'error', message: ONLY_WINDOW_PERMISSIONS_MESSAGE });
      expect(await t.set('chat.example.com', 'upload', 'block', c)).toMatchObject({ type: 'error', message: ONLY_WINDOW_PERMISSIONS_MESSAGE });
    }
    expect(existsSync(t.path)).toBe(false);
  });

  it('5: permissions.set: allow passes the floor, block takes any pair, ask removes; the list says each', async () => {
    const t = await withWindow();
    expect(await t.list()).toEqual({ id: expect.any(String), type: 'permissions', rows: [] });
    for (const [host, rule] of [['mail.google.com', 'high-risk-key'], ['chat.example.com', 'upload'], ['paypal.com', 'high-risk-key']]) {
      expect(await t.set(host!, rule!, 'allow')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.cannotRemember });
    }
    expect(existsSync(t.path)).toBe(false);
    expect(await t.set('mail.google.com', 'upload', 'block')).toMatchObject({ type: 'permissions', rows: [row('mail.google.com', 'upload', 'block')] });
    expect(await t.set('gemini.google.com', 'high-risk-key', 'allow')).toMatchObject({ rows: [row('mail.google.com', 'upload', 'block'), row('gemini.google.com', 'high-risk-key', 'allow')] });
    // A pair has one row: block replaces the allow in place.
    expect(await t.set('gemini.google.com', 'high-risk-key', 'block')).toMatchObject({ rows: [row('mail.google.com', 'upload', 'block'), row('gemini.google.com', 'high-risk-key', 'block')] });
    expect(await t.set('mail.google.com', 'upload', 'ask')).toMatchObject({ rows: [row('gemini.google.com', 'high-risk-key', 'block')] });
    expect(await t.list()).toMatchObject({ rows: [row('gemini.google.com', 'high-risk-key', 'block')] });
    expect(readPermissions(t.path)).toEqual([row('gemini.google.com', 'high-risk-key', 'block')]);
  });

  it('6: a damaged, 0644 or 201-row file is never overwritten: every write is refused and the bytes stay', async () => {
    const tooMany = JSON.stringify(Array.from({ length: MAX_PERMISSION_ROWS + 1 }, (_, i) => row(`h${i}.example.com`, 'upload', 'block')));
    for (const [body, mode] of [['[{"host":', 0o600], [JSON.stringify([row('mail.google.com', 'upload', 'block')]), 0o644], [tooMany, 0o600]] as [string, number][]) {
      const t = await withWindow();
      writeFileSync(t.path, body);
      chmodSync(t.path, mode);
      const before = readFileSync(t.path);
      expect(await t.list()).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.unreadable });
      for (const choice of ['allow', 'block', 'ask']) expect(await t.set('gemini.google.com', 'high-risk-key', choice)).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.unreadable });
      const r = await t.answer([GEMINI]);
      expect(r.reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.unreadable });
      expect(r.outcome).toBe('approved');
      expect(readFileSync(t.path)).toEqual(before);
      expect(statSync(t.path).mode & 0o777).toBe(mode);
    }
  });

  it('7: a new row past 200 rows, or past the byte cap, is refused; changing a row that is there is fine', async () => {
    const t = await withWindow();
    writeFileSync(t.path, JSON.stringify(Array.from({ length: MAX_PERMISSION_ROWS }, (_, i) => row(`h${i}.example.com`, 'upload', 'block'))), { mode: 0o600 });
    let before = readFileSync(t.path);
    expect(await t.set('new.example.com', 'upload', 'block')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.full });
    expect((await t.answer([GEMINI])).reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.full });
    expect(readFileSync(t.path)).toEqual(before);
    expect(await t.set('h7.example.com', 'upload', 'ask')).toMatchObject({ type: 'permissions' });
    expect(readPermissions(t.path)).toHaveLength(MAX_PERMISSION_ROWS - 1);

    const long = (i: number) => {
      const head = `h${String(i).padStart(3, '0')}`;
      return [head + 'a'.repeat(63 - head.length), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
    };
    const rule = 'a'.repeat(40);
    let fit = 0;
    while (Buffer.byteLength(`${JSON.stringify(Array.from({ length: fit + 1 }, (_, i) => row(long(i), rule, 'block')))}\n`) <= MAX_PERMISSIONS_BYTES) fit++;
    expect(fit).toBeLessThan(MAX_PERMISSION_ROWS);
    writeFileSync(t.path, JSON.stringify(Array.from({ length: fit }, (_, i) => row(long(i), rule, 'block'))), { mode: 0o600 });
    before = readFileSync(t.path);
    expect(await t.set(long(fit), rule, 'block')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.full });
    expect(readFileSync(t.path)).toEqual(before);
    expect(readPermissions(t.path)).toHaveLength(fit);
  });

  it('8: the safety lists are read on every write, so a sensitiveDomains entry added after start refuses at once', async () => {
    let sensitiveDomains: string[] = [];
    let broken = false;
    const t = await withWindow({
      lists: () => {
        if (broken) throw new Error('config.json is not valid JSON');
        return compileLists(safetyCfg({ sensitiveDomains }));
      },
    });
    expect(await t.set('intranet.example.org', 'high-risk-key', 'allow')).toMatchObject({ type: 'permissions', rows: [row('intranet.example.org', 'high-risk-key', 'allow')] });
    expect(await t.set('intranet.example.org', 'high-risk-key', 'ask')).toMatchObject({ rows: [] });
    sensitiveDomains = ['intranet.example.org'];
    expect(await t.set('intranet.example.org', 'high-risk-key', 'allow')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.cannotRemember });
    expect((await t.answer([{ host: 'intranet.example.org', rule: 'high-risk-key' }])).reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
    broken = true;
    const before = readFileSync(t.path);
    expect(await t.set('chat.example.com', 'high-risk-key', 'allow')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.noLists });
    const r = await t.answer([{ host: 'chat.example.com', rule: 'high-risk-key' }]);
    expect(r.reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.noLists });
    expect(r.outcome).toBe('approved');
    expect(readFileSync(t.path)).toEqual(before);
    // A block needs no safety list.
    expect(await t.set('chat.example.com', 'upload', 'block')).toMatchObject({ type: 'permissions' });
  });

  it('a write that fails saves nothing and says so; without the option nothing is available', async () => {
    const home = mkdtempSync(join(tmp, 'perm-nodir-'));
    const t = await withWindow({ path: join(home, 'gone', PERMISSIONS_FILE) });
    expect(await t.set('chat.example.com', 'upload', 'block')).toMatchObject({ type: 'error', message: PERMISSION_MESSAGES.unsaved });
    expect((await t.answer([GEMINI])).reply).toMatchObject({ saved: false, reason: PERMISSION_MESSAGES.unsaved });

    const h = await harness();
    await h.client.request({ id: 'w', type: 'hello', version: '1', confirms: true });
    expect(await h.client.request({ id: 'l', type: 'permissions.list' })).toEqual({ id: 'l', type: 'error', message: 'not available in this listener' });
    const gate = await h.connect();
    gate.send({ id: 'g', ...ASK, rememberable: [GEMINI] });
    const q = await h.client.waitFor((m) => m.type === 'confirm');
    expect(await h.client.request({ id: 'a', type: 'confirm.answer', confirmId: q.confirmId, approve: true, always: true })).toEqual({ id: 'a', type: 'ok', saved: false, reason: 'not available in this listener' });
    expect(await gate.waitFor((m) => m.id === 'g')).toMatchObject({ outcome: 'approved' });
  });

  /** PR 3: the real gate, the real Ask box confirmer and the real listener, with the window answering. */
  describe('end to end with the gate (#547 PR 3)', () => {
    const CHAT = 'https://gemini.google.com/app/1';
    const enter = () =>
      req({
        kind: 'press',
        tool: 'press_key',
        key: 'Enter',
        focus: 'element',
        pageUrl: CHAT,
        element: el({ tag: 'div', role: 'textbox', inputType: null, isEditable: true, ariaLabel: 'Message', frameUrl: CHAT }),
      });

    async function withGate(trust?: 'wake') {
      const t = await withWindow();
      const entries: Omit<AuditEntry, 'ts'>[] = [];
      const gate = new SafetyGate({
        safety: safetyCfg(),
        confirmer: new AppConfirmer(t.h.server.socketPath, 60_000),
        audit: { append: async (e) => void entries.push(e), recent: async () => [] },
        permissionsPath: t.path,
        ...(trust ? { trust } : {}),
      });
      const questions = () => t.win.messages.filter((m) => m.type === 'confirm');
      /** Run one check; the window answers the question it gets. */
      const checkAndAnswer = async (a: { approve: boolean; always?: boolean }) => {
        const before = questions().length;
        const result = gate.check(enter());
        const q = await t.win.waitFor((m) => m.type === 'confirm' && questions().indexOf(m) >= before);
        const reply = await t.win.request({ id: `e${before}`, type: 'confirm.answer', confirmId: q.confirmId, approve: a.approve, ...(a.always ? { always: true } : {}) });
        return { q, reply, result: await result };
      };
      return { ...t, gate, entries, questions, checkAndAnswer };
    }

    it('Always allow in the window saves the row, the next Enter there is not asked, and removing the row asks again', async () => {
      const t = await withGate();
      const first = await t.checkAndAnswer({ approve: true, always: true });
      expect(first.q).toMatchObject({ type: 'confirm', rememberable: [GEMINI] });
      expect(first.reply).toMatchObject({ type: 'ok', saved: true });
      expect(first.result).toMatchObject({ allowed: true, confirmation: 'approved' });
      expect(readPermissions(t.path)).toEqual([row('gemini.google.com', 'high-risk-key', 'allow')]);

      const second = await t.gate.check(enter());
      expect(second).toMatchObject({ allowed: true, confirmation: 'approved' });
      expect(t.questions()).toHaveLength(1);
      expect(t.entries.map((e) => (e.args as Record<string, unknown>).remembered)).toEqual([undefined, true]);

      expect(await t.set('gemini.google.com', 'high-risk-key', 'ask')).toMatchObject({ type: 'permissions', rows: [] });
      const third = await t.checkAndAnswer({ approve: false });
      expect(third.q).toMatchObject({ rememberable: [GEMINI] });
      expect(third.result).toMatchObject({ allowed: false, confirmation: 'declined' });
      expect(t.questions()).toHaveLength(2);
    });

    it('a Block saved in the window refuses the next Enter there without a question', async () => {
      const t = await withGate();
      expect(await t.set('gemini.google.com', 'high-risk-key', 'block')).toMatchObject({ type: 'permissions' });
      expect(await t.gate.check(enter())).toMatchObject({ allowed: false, confirmation: 'declined' });
      expect(t.questions()).toHaveLength(0);
    });

    it('a wake word or phone gate offers nothing to remember, so Always allow saves nothing, and a saved row is not used', async () => {
      const t = await withGate('wake');
      const first = await t.checkAndAnswer({ approve: true, always: true });
      expect(first.q).not.toHaveProperty('rememberable');
      expect(first.reply).toMatchObject({ type: 'ok', saved: false, reason: PERMISSION_MESSAGES.cannotRemember });
      expect(first.result).toMatchObject({ allowed: true, confirmation: 'approved' });
      expect(existsSync(t.path)).toBe(false);

      expect(await t.set('gemini.google.com', 'high-risk-key', 'allow')).toMatchObject({ type: 'permissions' });
      const second = await t.checkAndAnswer({ approve: true });
      expect(second.result).toMatchObject({ allowed: true, confirmation: 'approved' });
      expect(t.questions()).toHaveLength(2);
      expect(t.entries.every((e) => !('remembered' in (e.args as Record<string, unknown>)))).toBe(true);
    });
  });
});
