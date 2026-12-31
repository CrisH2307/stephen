/**
 * The warm process (src/voice/warm-claude.ts) against the fake claude's stream-json mode (fake-claude-stream.mjs):
 * argv, the one-line JSON messages, persona deletion after initialize, MCP readiness, errors (error result,
 * exit mid-turn, malformed output, MCP not connected), per-command differences of the cumulative cost / api time,
 * and kill() taking the whole process group.
 */
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { newServeInstance, pidAlive, readServeLock, serveLockPath } from '../../src/server/instance.js';
import { ALLOWED_TOOLS, DISALLOWED_TOOLS, LOCKDOWN_ARGS, NO_SESSION_PERSISTENCE, buildClaudeArgs, buildWarmArgs, CLAUDE_NOT_FOUND, CLAUDE_START_FAILED, MCP_CONFIG_FAILED, PERSONA_FAILED, checkClaudeFlags, mcpConfig, writeMcpConfig, type ClaudeSettings, type ServeInstance } from '../../src/voice/claude.js';
import { CLAUDE_REFUSED, CLAUDE_STOPPED, WarmClaude, probeWarmProtocol, userMessageLine, type WarmClaudeOptions } from '../../src/voice/warm-claude.js';
import { fakeClaudePath, isAlive, readFakeLog, waitFor } from './helpers.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-warm-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let k = 0;

interface Turn {
  pid: number;
  n: number;
  prompt: string;
  line: string;
  personaExists: boolean | null;
}

function setup(env: Record<string, string> = {}, over: Partial<WarmClaudeOptions> = {}) {
  const dir = join(tmp, `w${++k}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = join(dir, 'claude.log');
  const turnsLog = join(dir, 'turns.log');
  const pids = join(dir, 'pids.json');
  const toolLog = join(dir, 'tool-log.jsonl');
  const mcpConfigPath = join(dir, 'mcp.json');
  writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig('/usr/bin/node', '/x/cli.js', null, toolLog)));
  const o: WarmClaudeOptions = {
    claudePath: fakeClaudePath(),
    maxTurns: 25,
    model: 'sonnet',
    mcpConfigPath,
    followUps: true,
    personaFile: join(dir, 'persona.txt'),
    cwd: dir,
    env: { ...process.env, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_TURNS: turnsLog, FAKE_CLAUDE_PIDS: pids, ...env },
    killGraceMs: 300,
    readyTimeoutMs: 3000,
    mcpPollMs: 20,
    ...over,
  };
  const turns = (): Turn[] => (existsSync(turnsLog) ? readFileSync(turnsLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Turn) : []);
  const procs = (): { claude: number; child: number } => JSON.parse(readFileSync(pids, 'utf8'));
  return { dir, o, log, toolLog, turns, procs };
}

const SETTINGS: ClaudeSettings = { claudePath: 'claude', maxTurns: 25, model: 'sonnet', mcpConfigPath: '/h/voice/mcp-config.json', followUps: true, personaFile: '/h/voice/persona.txt' };

/**
 * A claude inside this test process, on a test clock: between two lines of a real process the gap has no lower bound
 * (#109), because a late read of the first line shortens it. No pid, so nothing is ever signalled.
 */
function scripted() {
  let clock = 1_000_000;
  const session_id = 'sess-scripted';
  const pipe = () => {
    const e = new EventEmitter();
    return Object.assign(e, { setEncoding: () => e });
  };
  const stdout = pipe();
  const line = (o: Record<string, unknown>) => void stdout.emit('data', JSON.stringify({ ...o, session_id }) + '\n');
  let gotCommand: (() => void) | null = null;
  const stdin = Object.assign(new EventEmitter(), {
    write: (l: string) => {
      const msg = JSON.parse(l) as { type: string; request_id?: string; request?: { subtype?: string } };
      if (msg.type === 'control_request') {
        const response = msg.request?.subtype === 'mcp_status' ? { mcpServers: [{ name: 'stephen', status: 'connected' }] } : {};
        queueMicrotask(() => line({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response } }));
      } else gotCommand?.();
      return true;
    },
  });
  const child = Object.assign(new EventEmitter(), { stdout, stderr: pipe(), stdin });
  const delta = (type: string) => line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type, text: 'SECRET-DELTA' } } });
  return {
    spawn: () => child as unknown as ChildProcess,
    line,
    now: () => clock,
    /** Resolves when the next command reaches stdin: from then on the turn's clock runs. */
    command: () => new Promise<void>((r) => (gotCommand = r)),
    wait: (ms: number) => void (clock += ms),
    token: () => delta('text_delta'),
    thinking: () => delta('thinking_delta'),
    toolCall: (id: string) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'mcp__stephen__open_url', input: {} }] } }),
    toolResult: (id: string) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'SECRET-TOOL-RESULT' }] } }),
    message: () => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'SECRET-MESSAGE' }] } }),
    result: () => line({ type: 'result', subtype: 'success', is_error: false, result: 'Done', num_turns: 2, duration_ms: 0, duration_api_ms: 0, total_cost_usd: 0.01 }),
    exit: () => void child.emit('close', 0, null),
  };
}

async function scriptedWarm(over: Partial<WarmClaudeOptions> = {}) {
  const s = scripted();
  const p = new WarmClaude({ ...setup().o, ...over, spawn: s.spawn, now: s.now }, undefined);
  await p.ready();
  const turn = async (play: () => void) => {
    const sent = s.command();
    const outcome = p.turn('open youtube');
    await sent;
    play();
    s.result();
    const out = await outcome;
    if (out.kind !== 'ok') throw new Error('not ok');
    expect(JSON.stringify(out)).not.toContain('SECRET');
    return out.model!;
  };
  const end = async () => {
    s.exit();
    await p.kill();
    expect(p.exited).toBe(true);
  };
  return { p, s, turn, end };
}

describe('#57 onTool: the name of each tool Claude asks for in the running turn', () => {
  // The shape Claude Code 2.1.346 printed for two Stephen tools in one message on 2026-12-25: a line per tool, one message id.
  const toolLine = (name: unknown, input: unknown = {}) => ({ type: 'assistant', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input }] } });

  it('two tools in one message are two calls, the same tool again is one more; only the name is passed on', async () => {
    const calls: unknown[][] = [];
    const { s, turn, end } = await scriptedWarm({ onTool: (...a) => void calls.push(a) });
    await turn(() => {
      s.line(toolLine('mcp__stephen__recent_actions'));
      s.line(toolLine('mcp__stephen__type', { text: 'SECRET-INPUT' }));
      s.toolResult('toolu_1');
      s.line(toolLine('mcp__stephen__type'));
      s.message();
    });
    expect(calls).toEqual([['mcp__stephen__recent_actions'], ['mcp__stephen__type'], ['mcp__stephen__type']]);
    await end();
  });

  it('nothing before the turn, after its result, or once it is being stopped', async () => {
    const calls: string[] = [];
    const { p, s, turn, end } = await scriptedWarm({ onTool: (n) => void calls.push(n) });
    s.line(toolLine('before'));
    await turn(() => undefined);
    s.line(toolLine('after'));
    const sent = s.command();
    const stopped = p.turn('open youtube');
    await sent;
    void p.kill();
    s.line(toolLine('killed'));
    await end();
    expect((await stopped).kind).toBe('cancelled');
    expect(calls).toEqual([]);
  });

  it('a bad shape is ignored, and a callback that throws does not end the turn', async () => {
    const calls: string[] = [];
    const { s, turn, end } = await scriptedWarm({
      onTool: (n) => {
        calls.push(n);
        throw new Error('boom');
      },
    });
    await turn(() => {
      for (const message of [undefined, null, 'x', {}, { content: 'tool_use' }, { content: { type: 'tool_use', name: 'x' } }, { content: [null, 1, 'x', { type: 'text', name: 'x' }] }]) s.line({ type: 'assistant', message });
      s.line(toolLine(7));
      s.line(toolLine('mcp__stephen__click'));
    });
    expect(calls).toEqual(['mcp__stephen__click']);
    await end();
  });
});

describe('buildWarmArgs', () => {
  it('stream-json in and out, the same lock-down as the one-shot argv, no prompt, no --resume', () => {
    const a = buildWarmArgs(SETTINGS);
    expect(a.slice(0, 6)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
    // Everything after the output format is identical to the one-shot run's (review-style: nothing changes).
    expect(a.slice(6)).toEqual(buildClaudeArgs('open youtube', SETTINGS).slice(4));
    expect(a.slice(6)).toEqual([
      '--mcp-config',
      '/h/voice/mcp-config.json',
      ...LOCKDOWN_ARGS,
      '--allowedTools',
      ALLOWED_TOOLS.join(','),
      '--disallowedTools',
      DISALLOWED_TOOLS.join(','),
      '--append-system-prompt-file',
      '/h/voice/persona.txt',
      '--max-turns',
      '25',
      '--model',
      'sonnet',
    ]);
    expect(a).not.toContain('--resume');
    expect(a).not.toContain('--include-partial-messages');
    expect(a).not.toContain(NO_SESSION_PERSISTENCE); // follow-ups on: same rule as one-shot
    expect(buildWarmArgs({ ...SETTINGS, followUps: false })).toContain(NO_SESSION_PERSISTENCE);
  });

  it('argv-persona mode puts the memory in --append-system-prompt like the one-shot runner', () => {
    const a = buildWarmArgs({ ...SETTINGS, personaFile: null }, ['my gym is goodlife']);
    expect(a[a.indexOf('--append-system-prompt') + 1]).toContain('my gym is goodlife');
  });

  it('userMessageLine: one JSON line, whatever the prompt holds', () => {
    const prompt = 'say "hi"\nthen {"type":"user"} \\ and   done';
    const line = userMessageLine(prompt);
    expect(line.endsWith('\n')).toBe(true);
    expect(line.slice(0, -1)).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null });
  });
});

describe('WarmClaude against the fake stream-json claude', () => {
  it('two commands on one process: one valid line each, same session, per-command api time and cost', async () => {
    const t = setup({ FAKE_CLAUDE_DURATION_MS: '30', FAKE_CLAUDE_API_MS: '250' });
    const p = new WarmClaude(t.o, 'key-1', ['my gym is goodlife']);
    await p.ready();
    const prompt = 'play "one call away"\nby charlie puth';
    const a = await p.turn(prompt);
    const b = await p.turn('now pause it');
    expect(a).toMatchObject({ kind: 'ok', turns: 2, durationMs: 30, apiMs: 250 });
    expect(b).toMatchObject({ kind: 'ok', turns: 2, durationMs: 30, apiMs: 250 }); // cumulative 500 → 250 for this one
    expect(a.kind === 'ok' && a.costUsd).toBeCloseTo(0.01);
    expect(b.kind === 'ok' && b.costUsd).toBeCloseTo(0.01);
    expect(a.kind === 'ok' && a.sessionId).toBe(b.kind === 'ok' && b.sessionId);
    const turns = t.turns();
    expect(turns.map((x) => x.prompt)).toEqual([prompt, 'now pause it']);
    expect(turns.every((x) => x.pid === turns[0]!.pid)).toBe(true);
    expect(JSON.parse(turns[0]!.line)).toEqual({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null });
    // One process for both, with the warm argv and the persona (memory included) at start-up.
    const runs = readFakeLog(t.log);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.argv).toEqual(buildWarmArgs(t.o));
    expect(runs[0]!.persona?.text).toContain('my gym is goodlife');
    expect(runs[0]!.persona?.mode).toBe(0o600);
    await p.kill();
  });

  it('a real stream gives every model time, and never the text', async () => {
    const t = setup({ FAKE_CLAUDE_DURATION_MS: '60', FAKE_CLAUDE_STEPS: '80' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const a = await p.turn('open youtube');
    const b = await p.turn('and pause');
    for (const out of [a, b]) {
      if (out.kind !== 'ok') throw new Error('not ok');
      const m = out.model!;
      expect(Object.keys(m).sort()).toEqual(['firstTokenMs', 'modelMs', 'tailMs', 'toolMs']);
      // Only what holds on any machine. The first token counts from this process's own stamp at the send, and the fake
      // waits 60 ms before its first line. The gaps between two lines are checked on the scripted stream below (#109).
      expect(m.firstTokenMs).toBeGreaterThanOrEqual(50);
      expect(m.modelMs).toBeGreaterThanOrEqual(m.firstTokenMs!);
      expect(m.toolMs).toBeGreaterThanOrEqual(0);
      expect(m.tailMs).toBeGreaterThanOrEqual(0);
      expect(m.tailMs!).toBeLessThanOrEqual(m.modelMs);
      expect(JSON.stringify(out)).not.toContain('SECRET');
    }
    await p.kill();
  });

  it('model times come from when the stream lines arrive: model wait, tool wait, first token, stream tail', async () => {
    const { s, turn, end } = await scriptedWarm();
    const first = await turn(() => {
      s.wait(60);
      s.token();
      s.toolCall('t1');
      s.wait(80);
      s.toolResult('t1');
      s.thinking();
      s.wait(30);
      s.token();
      s.wait(50);
      s.message(); // 30 + 50 ms more of model after the tool result; the tail is the 50 ms since the reply's first text
    });
    expect(first).toStrictEqual({ modelMs: 140, toolMs: 80, firstTokenMs: 60, tailMs: 50 });
    // The next command on the same process starts from zero.
    const second = await turn(() => {
      s.wait(7);
      s.token();
      s.message(); // one model message as two lines: the wait for the tool starts at the first
      s.wait(4);
      s.toolCall('t2');
      s.wait(11);
      s.toolResult('t2');
      s.token();
      s.wait(13);
      s.message();
    });
    expect(second).toStrictEqual({ modelMs: 20, toolMs: 15, firstTokenMs: 7, tailMs: 13 });
    await end();
  });

  it('times are gaps between arrivals, not the waits of the other side: a tool call read late, with its result, is 0 ms of tool', async () => {
    const { s, turn, end } = await scriptedWarm();
    const m = await turn(() => {
      s.wait(60);
      s.token();
      s.wait(80); // this process was busy for the whole tool wait, so the call and its result arrive together
      s.toolCall('t1');
      s.toolResult('t1');
      s.token();
      s.wait(80);
      s.message();
    });
    expect(m).toStrictEqual({ modelMs: 220, toolMs: 0, firstTokenMs: 60, tailMs: 80 });
    await end();
  });

  it('the stream tail counts from the last tool result only, not from text after an earlier tool', async () => {
    const { s, turn, end } = await scriptedWarm();
    const m = await turn(() => {
      s.token();
      s.toolCall('t1');
      s.wait(100);
      s.toolResult('t1');
      s.token();
      s.wait(7);
      s.toolCall('t2'); // the next message 7 ms later: not the reply, so its tail is dropped
      s.wait(100);
      s.toolResult('t2');
      s.wait(5);
      s.token();
      s.wait(100);
      s.message();
    });
    expect(m).toStrictEqual({ modelMs: 112, toolMs: 200, firstTokenMs: 0, tailMs: 100 });
    await end();
  });

  it('only a text delta starts the stream tail: thinking after the last tool gives no tail', async () => {
    const { s, turn, end } = await scriptedWarm();
    const m = await turn(() => {
      s.wait(10);
      s.token();
      s.toolCall('t1');
      s.wait(20);
      s.toolResult('t1');
      s.thinking();
      s.wait(20);
      s.message();
    });
    expect(m).toStrictEqual({ modelMs: 30, toolMs: 20, firstTokenMs: 10 });
    await end();
  });

  it('without tool lines or partial messages: all the time is model time, and there is no first token', async () => {
    const t = setup({ FAKE_CLAUDE_DURATION_MS: '40' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const a = await p.turn('hello');
    expect(a.kind === 'ok' && a.model).toMatchObject({ toolMs: 0 });
    expect(a.kind === 'ok' && a.model!.modelMs).toBeGreaterThanOrEqual(30);
    expect(a.kind === 'ok' && 'firstTokenMs' in a.model!).toBe(false);
    expect(a.kind === 'ok' && 'tailMs' in a.model!).toBe(false);
    await p.kill();
  });

  it('--include-partial-messages only when the settings ask for it (the help probe found it)', () => {
    expect(buildWarmArgs(SETTINGS)).not.toContain('--include-partial-messages');
    const args = buildWarmArgs({ ...SETTINGS, partialMessages: true });
    expect(args.slice(0, 7)).toEqual(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']);
    expect(args.slice(7)).toEqual(buildWarmArgs(SETTINGS).slice(6));
    expect(checkClaudeFlags('claude --print\n  --include-partial-messages  x')).toMatchObject({ ok: false }); // required flags still decide
  });

  it('the persona file is deleted after initialize answers, not before', async () => {
    const t = setup({ FAKE_CLAUDE_INIT_MS: '300' });
    const p = new WarmClaude(t.o, undefined, []);
    await waitFor(() => readFakeLog(t.log).length === 1, 5000, 'spawn');
    expect(existsSync(t.o.personaFile!)).toBe(true); // still there while initialize is pending
    await p.initialized;
    expect(existsSync(t.o.personaFile!)).toBe(false);
    await p.ready();
    await p.turn('hi');
    expect(t.turns()[0]!.personaExists).toBe(false);
    expect(readFakeLog(t.log)[0]!.persona?.text).toContain('You are Stephen');
    await p.kill();
  });

  it('waits while stephen is pending, then is ready', async () => {
    const t = setup({ FAKE_CLAUDE_MCP: 'slow' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect((await p.turn('hi')).kind).toBe('ok');
    await p.kill();
  });

  // Each case waits for its own event, not a race against one short clock (#376): a reply (MCP failed, initialize
  // refused) comes as soon as the fake sends it, under setup's 3 s guard that also covers a slow spawn. Only the two
  // timeout cases use the clock: 'no-init' times out initialize itself (a slow spawn gives the same error), and
  // 'pending' moves the clock past the connect deadline once initialize has answered.
  it.each([
    ['MCP failed', { FAKE_CLAUDE_MCP: 'failed' }, /MCP status: failed/, 'event'],
    ['MCP never connects', { FAKE_CLAUDE_MCP: 'pending' }, /didn't connect in time/, 'deadline'],
    ['initialize refused', { FAKE_CLAUDE_MODE: 'init-error' }, CLAUDE_REFUSED, 'event'],
    ['initialize never answered', { FAKE_CLAUDE_MODE: 'no-init' }, /didn't answer initialize/, 'init-timeout'],
  ] as const)('%s: not ready, fails closed (process group killed, persona deleted)', async (_what, env, why, wait) => {
    let skew = 0;
    const t = setup(env, wait === 'init-timeout' ? { readyTimeoutMs: 400 } : { now: () => Date.now() + skew });
    const p = new WarmClaude(t.o, undefined);
    const ready = p.ready();
    if (wait === 'deadline') {
      // initialize answered: boot has already set the connect deadline and sent the first mcp_status (both run
      // synchronously before this line), so its 'pending' answer finds the clock past the deadline.
      await p.initialized;
      skew = 60_000;
    }
    await expect(ready).rejects.toThrow(why);
    const turn = await p.turn('hi');
    expect(turn.kind).not.toBe('ok');
    await p.kill();
    const { claude, child } = t.procs();
    expect(isAlive(claude)).toBe(false);
    expect(isAlive(child)).toBe(false);
    expect(existsSync(t.o.personaFile!)).toBe(false);
    expect(t.turns()).toEqual([]); // nothing was sent
  });

  it('an error result is an error outcome', async () => {
    const t = setup({ FAKE_CLAUDE_MODE: 'error' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect(await p.turn('do a lot')).toMatchObject({ kind: 'error', message: 'I ran out of steps before finishing.' });
    await p.kill();
  });

  it('error turns carry their own cost: cumulative 0.02 is 0.01 per turn, so no money is skipped (review-B M2)', async () => {
    // The fake runs one mode for the whole process, so this pins two error turns, not an ok and error mix.
    const t = setup({ FAKE_CLAUDE_MODE: 'error' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const a = await p.turn('one');
    const b = await p.turn('two');
    expect(a.kind === 'error' && a.costUsd).toBeCloseTo(0.01);
    expect(b.kind === 'error' && b.costUsd).toBeCloseTo(0.01);
    await p.kill();
  });

  it('an exit mid-turn is an error with a fixed line; the stderr text goes to the log only (R7)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup({ FAKE_CLAUDE_MODE: 'exit-mid-turn' });
      const p = new WarmClaude(t.o, undefined);
      const exits: number[] = [];
      p.onExit(() => exits.push(1));
      await p.ready();
      const out = await p.turn('hi');
      expect(out).toEqual({ kind: 'error', message: CLAUDE_STOPPED, sessionId: null });
      expect(JSON.stringify(out)).not.toContain('exited mid-turn');
      expect(spy.mock.calls.flat().join('\n')).toContain('exited mid-turn');
      expect(p.exited).toBe(true);
      expect(exits).toEqual([1]);
      // A turn after the exit gets the same fixed line, not the stderr text.
      expect(await p.turn('again')).toEqual({ kind: 'error', message: CLAUDE_STOPPED, sessionId: null });
      await p.kill();
    } finally {
      spy.mockRestore();
    }
  });

  it('an exit mid-turn on a plan limit says the plan limit line (with the reset time), not "say it again"', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup({ FAKE_CLAUDE_MODE: 'exit-mid-turn', FAKE_CLAUDE_STDERR: 'Usage limit reached · limit resets 3pm' });
      const p = new WarmClaude(t.o, undefined);
      await p.ready();
      expect(await p.turn('hi')).toEqual({ kind: 'error', message: "You've reached your Claude plan limit. It resets at 3pm.", failure: 'claude_usage_limit', sessionId: null });
      await p.kill();
    } finally {
      spy.mockRestore();
    }
  });

  it('a refused control request: a fixed line, Claude Code\'s error text in the log only (R7)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup({ FAKE_CLAUDE_MODE: 'init-error' });
      const p = new WarmClaude(t.o, undefined);
      const err = await p.ready().then(() => null, (e: Error) => e.message);
      expect(err).toBe(CLAUDE_REFUSED);
      expect(spy.mock.calls.flat().join('\n')).toContain('initialize refused');
      const turn = await p.turn('hi');
      expect(JSON.stringify(turn)).not.toContain('initialize refused');
      await p.kill();
    } finally {
      spy.mockRestore();
    }
  });

  it('an MCP config that cannot be written: a fixed line, the error text (with its path) in the log only (R7)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup();
      t.o.serveInstance = async () => {
        throw new Error('EACCES: permission denied, open /Users/someone/secret/mcp.json');
      };
      const p = new WarmClaude(t.o, undefined);
      const err = await p.ready().then(() => null, (e: Error) => e.message);
      expect(err).toBe(MCP_CONFIG_FAILED);
      expect(spy.mock.calls.flat().join('\n')).toContain('/Users/someone/secret/mcp.json');
      expect(p.exited).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('a persona file that cannot be written: a fixed line, the error text (with its path) in the log only (R7)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup();
      const blocker = join(t.dir, 'blocker');
      mkdirSync(join(blocker, 'persona.txt'), { recursive: true }); // a folder where the file should go
      t.o.personaFile = join(blocker, 'persona.txt');
      const p = new WarmClaude(t.o, undefined);
      const err = await p.ready().then(() => null, (e: Error) => e.message);
      expect(err).toBe(PERSONA_FAILED);
      expect(err).not.toContain(blocker);
      expect(spy.mock.calls.flat().join('\n')).toContain(blocker);
      expect(t.turns()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('a line that is not JSON is an error and the process is killed', async () => {
    const t = setup({ FAKE_CLAUDE_MODE: 'garbage' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect(await p.turn('hi')).toMatchObject({ kind: 'error', message: expect.stringMatching(/isn't stream-json/) });
    await waitFor(() => p.exited, 5000, 'exit');
    expect(isAlive(t.procs().child)).toBe(false);
  });

  it('MCP gone before a later command: that command errors, nothing is sent', async () => {
    const t = setup({ FAKE_CLAUDE_MCP: 'drop' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect((await p.turn('one')).kind).toBe('ok');
    expect(await p.turn('two')).toMatchObject({ kind: 'error', message: expect.stringMatching(/not connected \(MCP status: failed\)/) });
    expect(t.turns().map((x) => x.prompt)).toEqual(['one']);
    await p.kill();
  });

  it('kill() during a turn: the turn is cancelled and claude AND its serve child are gone when kill resolves', async () => {
    const t = setup({ FAKE_CLAUDE_MODE: 'hang' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const turn = p.turn('play a long podcast');
    await waitFor(() => t.turns().length === 1, 5000, 'turn sent');
    await p.kill();
    expect(await turn).toEqual({ kind: 'cancelled' });
    const { claude, child } = t.procs();
    expect(isAlive(claude)).toBe(false);
    expect(isAlive(child)).toBe(false);
  });

  it('a claude that ignores SIGTERM is SIGKILLed after the grace period', async () => {
    const t = setup({ FAKE_CLAUDE_MODE: 'hang-stubborn' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const turn = p.turn('x');
    await waitFor(() => t.turns().length === 1, 5000, 'turn sent');
    const t0 = Date.now();
    await p.kill();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(await turn).toEqual({ kind: 'cancelled' });
    expect(isAlive(t.procs().claude)).toBe(false);
  });

  it('a missing claude binary: not ready, with the install hint; the path is in the log only (R7)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup({}, { claudePath: join(tmp, 'no-such-claude') });
      const p = new WarmClaude(t.o, undefined);
      const err = await p.ready().then(() => null, (e: Error) => e.message);
      expect(err).toBe(CLAUDE_NOT_FOUND);
      expect(err).not.toContain('no-such-claude');
      expect(p.exited).toBe(true);
      expect(spy.mock.calls.flat().join('\n')).toContain('no-such-claude');
    } finally {
      spy.mockRestore();
    }
  });

  it('R7: a spawn that throws says one plain sentence; the raw reason is in the log only', async () => {
    const raw = 'EACCES: permission denied, /Users/x/secret';
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = setup({}, {
        spawn: () => {
          throw new Error(raw);
        },
      });
      const p = new WarmClaude(t.o, undefined);
      await expect(p.ready()).rejects.toThrow(CLAUDE_START_FAILED);
      expect(spy.mock.calls.flat().join('\n')).toContain(raw);
    } finally {
      spy.mockRestore();
    }
  });

  it('probeWarmProtocol: null when initialize answers, else the reason; the probe process is killed', async () => {
    const ok = setup();
    expect(await probeWarmProtocol(ok.o)).toBeNull();
    expect(isAlive(ok.procs().claude)).toBe(false);
    const bad = setup({ FAKE_CLAUDE_MODE: 'init-error' });
    expect(await probeWarmProtocol(bad.o)).toBe(CLAUDE_REFUSED); // the CLI's own words go to the log only (R7)
  });
});

// ───────────── serve instance (docs/REVIEW-7.md R7-1) and the session id from system/init (R7-3) ─────────────

/** Like the listener: a fresh `serve --instance` per process, the config in <home>/voice, the lock in <home>/run. */
function instanceSetup(env: Record<string, string> = {}) {
  const t = setup(env);
  const home = join(t.dir, 'home');
  const voice = join(home, 'voice');
  mkdirSync(voice, { recursive: true, mode: 0o700 });
  const made: ServeInstance[] = [];
  const serveLog = join(t.dir, 'serve.log');
  t.o.env = { ...t.o.env, FAKE_CLAUDE_SERVE_LOG: serveLog };
  t.o.serveInstance = async () => {
    const id = newServeInstance();
    const inst = { id, lockPath: serveLockPath(home, id), mcpConfigPath: await writeMcpConfig(voice, '/usr/bin/node', '/x/cli.js', null, t.toolLog, id) };
    made.push(inst);
    return inst;
  };
  const serves = (): { pid: number; claim: string }[] => (existsSync(serveLog) ? readFileSync(serveLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { ...t, home, made, serves };
}

describe('WarmClaude with a serve instance (R7-1)', () => {
  it('each process gets its own instance; the serve pid comes from the lock; kill() deletes the lock', async () => {
    // The serve writes its claim line 100 ms after the lock, like a busy CI runner (#109): ready() must wait for it.
    const t = instanceSetup({ FAKE_CLAUDE_SERVE_LOG_DELAY_MS: '100' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const inst = t.made[0]!;
    const run = readFakeLog(t.log)[0]!;
    expect(run.argv).toEqual(buildWarmArgs({ ...t.o, mcpConfigPath: inst.mcpConfigPath }));
    const serveArgs = JSON.parse(readFileSync(inst.mcpConfigPath, 'utf8')).mcpServers.stephen.args as string[];
    expect(serveArgs.slice(serveArgs.indexOf('--instance'), serveArgs.indexOf('--instance') + 2)).toEqual(['--instance', inst.id]);
    expect(readServeLock(inst.lockPath)).toBe(t.procs().child);
    expect((await p.turn('one')).kind).toBe('ok');
    expect((await p.turn('two')).kind).toBe('ok');
    await p.kill();
    expect(existsSync(inst.lockPath)).toBe(false);
    const q = new WarmClaude(t.o, undefined);
    await q.ready();
    expect(t.made[1]!.id).not.toBe(inst.id);
    await q.kill();
    expect(t.serves().map((x) => x.claim)).toEqual(['first', 'first']);
  });

  it('serve died between commands (Claude Code would restart it silently): the next command errors and is not sent', async () => {
    const t = instanceSetup();
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect((await p.turn('read my email')).kind).toBe('ok');
    process.kill(t.procs().child, 'SIGKILL'); // after the command, so the result is never read with the serve gone
    await waitFor(() => !pidAlive(t.procs().child), 5000, 'serve dies and is reaped');
    expect(await p.turn('now open that link')).toMatchObject({ kind: 'error', message: expect.stringMatching(/tools stopped since the last command \(its process is gone\)/) });
    expect(t.turns().map((x) => x.prompt)).toEqual(['read my email']);
    await p.kill();
    expect(existsSync(t.made[0]!.lockPath)).toBe(false);
  });

  it('serve restarted inside a command: the restarted one finds the lock taken, and the command is an error', async () => {
    const t = instanceSetup({ FAKE_CLAUDE_SERVE_DIES: 'midturn-1', FAKE_CLAUDE_SERVE_LOG_DELAY_MS: '150' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    const out = await p.turn('read my email and open the link in it');
    expect(out).toMatchObject({ kind: 'error', message: expect.stringMatching(/tools stopped during that command \(its process is gone\)/), sessionId: expect.stringMatching(/^sess-/) });
    expect(t.serves().map((x) => x.claim)).toEqual(['first', 'restarted']);
    await p.kill();
  });

  it('no lock once the tools are connected: not ready (fail closed)', async () => {
    const t = instanceSetup();
    t.o.serveInstance = async () => {
      const id = newServeInstance();
      // The config names no instance, so the serve takes no lock.
      return { id, lockPath: serveLockPath(t.home, id), mcpConfigPath: await writeMcpConfig(join(t.home, 'voice'), '/usr/bin/node', '/x/cli.js', null, null) };
    };
    const p = new WarmClaude(t.o, undefined);
    await expect(p.ready()).rejects.toThrow(/no serve instance lock/);
    await p.kill();
    expect(isAlive(t.procs().child)).toBe(false);
  });

  it('the session id is known from system/init, before any result (R7-3)', async () => {
    const t = setup({ FAKE_CLAUDE_MODE: 'hang' });
    const p = new WarmClaude(t.o, undefined);
    await p.ready();
    expect(p.sessionId).toBeNull();
    const turn = p.turn('read my email');
    await waitFor(() => p.sessionId !== null, 5000, 'system/init');
    expect(p.sessionId).toBe(`sess-${t.procs().claude}`);
    await p.kill();
    expect(await turn).toEqual({ kind: 'cancelled' });
  });
});
