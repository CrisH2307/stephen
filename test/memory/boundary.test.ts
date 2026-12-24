/**
 * Structural guarantees for memory (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 4.6): nothing Claude can reach has a
 * path to the memory store. The MCP server, the safety gate, desktop actions, drivers, the page engine and the eval
 * dry-run server must not import src/memory (directly, or at runtime through other modules), and no MCP tool is
 * named like a memory tool. Later boundaries (src/app) are added to BOUNDARIES.
 */
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { describe, expect, it, vi } from 'vitest';
import { buildServer, type ServerDeps } from '../../src/server/index.js';
import type { ServerDepsWithVoice } from '../../src/voice/announce.js';
import { CLAUDE_REACHABLE, REPO_ROOT, directViolations, importsOf, listTsFiles, scanSrc, staticReach, transitiveViolations, SRC_ROOT, type Boundary } from '../helpers/import-scan.js';
import { FakeAudit, FakeGate, FakeManager, makeEngine, setup } from '../server/fakes.js';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

vi.mock('../../src/safety/index.js', () => import('../server/safety-mock.js'));

const BOUNDARIES: readonly Boundary[] = [
  { target: 'src/memory/', importers: CLAUDE_REACHABLE },
  // The Stephen window's socket (app.sock) can change memory and history: nothing Claude reaches may import it.
  { target: 'src/app/', importers: CLAUDE_REACHABLE },
  // History holds every command and reply and is "never sent to Claude" (review 5, R5-7).
  { target: 'src/history/', importers: CLAUDE_REACHABLE },
  // Timers/reminders are spoken later: Claude-reachable code must not be able to create them.
  { target: 'src/timers/', importers: CLAUDE_REACHABLE },
  // `stephen connect gmail` (OAuth sign-in, Keychain write, config change) is owner-only: no tool may reach it.
  { target: 'src/connect/', importers: CLAUDE_REACHABLE },
  // Background jobs (docs/ADR-004 rule 1): the model never starts one, so nothing it can reach may load src/jobs.
  { target: 'src/jobs/', importers: CLAUDE_REACHABLE },
  // Resume (ADR-007 v2) sends stored turns back to the model: only the owner's click may start it (covered by
  // src/history/ above too; named so a move out of src/history keeps the rule).
  { target: 'src/history/resume.ts', importers: CLAUDE_REACHABLE },
  // Edit and resend (ADR-010) builds a resend's context from the store: only the window's chat.edit may reach it.
  { target: 'src/history/branch.ts', importers: CLAUDE_REACHABLE },
];

/**
 * A job gets no memory, no history, no account data and none of Stephen's tools (ADR-004 rule 3): src/jobs may not
 * load those. One file of src/accounts is allowed: result.ts, the pure text cleaner (reduceLinks) for job output.
 */
const JOB_FORBIDDEN = ['src/memory/', 'src/history/', 'src/app/', 'src/server/', 'src/connect/', 'src/timers/', 'src/desktop/', 'src/drivers/', 'src/page/', 'src/voice/'];
const JOB_ACCOUNTS_OK = 'src/accounts/result.ts';

/** What `stephen serve` loads: src/cli-main.ts at start, then src/server/index.ts, which serve imports on demand (#594). */
const serveReach = () => new Set([...staticReach('src/cli-main.ts'), ...staticReach('src/server/index.ts')]);

const MEMORY_TOOL_RE = /remember|memor|forget/i;

/**
 * Account and sign-in code reads secrets through src/lib/keychain.ts, not through the voice code. One exception:
 * src/connect/voice-key.ts is `stephen voice-key`, the ElevenLabs key CLI, so it uses the voice key lookup.
 */
const NO_VOICE_IMPORT: Boundary = { target: 'src/voice/', importers: ['src/accounts/', 'src/connect/'] };
const VOICE_KEY_CLI = 'src/connect/voice-key.ts';

describe('import boundaries', () => {
  const refs = scanSrc();

  it('the scanner sees static, multi-line, type-only and dynamic imports', () => {
    const tools = importsOf(join(SRC_ROOT, 'server', 'tools.ts'));
    expect(tools).toContainEqual(expect.objectContaining({ resolved: 'src/voice/announce.ts', typeOnly: false }));
    const dry = importsOf(join(SRC_ROOT, 'eval', 'dry-server.ts'));
    expect(dry).toContainEqual(expect.objectContaining({ resolved: 'src/voice/announce.ts', typeOnly: true }));
    expect(refs).toContainEqual(expect.objectContaining({ from: 'src/cli-main.ts', resolved: 'src/memory/cli.ts', typeOnly: false }));
    expect(refs).toContainEqual(expect.objectContaining({ from: 'src/memory/store.ts', resolved: 'src/safety/text.ts' }));
    // The rule itself fires: memory → safety would be a violation if the roles were swapped.
    expect(directViolations({ target: 'src/safety/', importers: ['src/memory/'] }, refs).length).toBeGreaterThan(0);
    expect(transitiveViolations({ target: 'src/server/util.ts', importers: ['src/server/tools.ts'] }, refs)[0]?.at(-1)).toBe('src/server/util.ts');
  });

  it('src/lib/ imports nothing outside src/lib/ (node built-ins and packages only)', () => {
    const fromLib = refs.filter((r) => r.from.startsWith('src/lib/'));
    expect(fromLib.length).toBeGreaterThan(5); // the scan sees src/lib
    expect(fromLib.filter((r) => r.resolved && !r.resolved.startsWith('src/lib/')).map((r) => `${r.from} imports ${r.spec}`)).toEqual([]);
  });

  it('src/lib/ (loaded by serve) holds no Keychain write or config writer; memory is out of reach (CLAUDE_REACHABLE)', () => {
    for (const abs of listTsFiles(join(SRC_ROOT, 'lib'))) {
      const src = readFileSync(abs, 'utf8');
      expect(src, abs).not.toMatch(/add-generic-password|delete-generic-password|\['-i'\]|keychainStore|keychainDelete|updateAccountsConfig|updateConfigSection/);
    }
    expect(CLAUDE_REACHABLE).toContain('src/lib/');
  });

  it('src/accounts/ and src/connect/ do not import src/voice/ (only the voice-key CLI does)', () => {
    expect(directViolations(NO_VOICE_IMPORT, refs).filter((r) => r.from !== VOICE_KEY_CLI).map((r) => `${r.from} imports ${r.spec}`)).toEqual([]);
    const chains = transitiveViolations(NO_VOICE_IMPORT, refs).filter((c) => !c.includes(VOICE_KEY_CLI));
    expect(chains.map((c) => c.join(' -> '))).toEqual([]);
    // The rule fires: the voice-key CLI is the one known importer.
    expect(directViolations(NO_VOICE_IMPORT, refs).map((r) => r.from)).toContain(VOICE_KEY_CLI);
  });

  for (const b of BOUNDARIES) {
    it(`no direct import of ${b.target} from ${b.importers.join(', ')}`, () => {
      expect(directViolations(b, refs).map((r) => `${r.from} imports ${r.spec}`)).toEqual([]);
    });

    it(`no runtime import chain reaches ${b.target} from ${b.importers.join(', ')}`, () => {
      expect(transitiveViolations(b, refs).map((c) => c.join(' -> '))).toEqual([]);
    });
  }
});

describe('src/jobs (docs/ADR-004)', () => {
  const refs = scanSrc();

  it('is loaded only by the listener (src/voice/index.ts, job-rows.ts) and, on demand, by src/cli-main.ts', () => {
    const from = [...new Set(refs.filter((r) => r.resolved?.startsWith('src/jobs/') && !r.from.startsWith('src/jobs/')).map((r) => `${r.from}${r.dynamic ? ' (dynamic)' : ''}`))].sort();
    expect(from).toEqual(['src/cli-main.ts (dynamic)', 'src/voice/index.ts', 'src/voice/job-rows.ts']);
    expect([...serveReach()].filter((f) => f.startsWith('src/jobs/'))).toEqual([]);
  });

  it('no job tool exists: no MCP tool is registered from src/jobs, and no tool name says "job"', () => {
    for (const abs of listTsFiles(join(SRC_ROOT, 'jobs'))) expect(readFileSync(abs, 'utf8'), abs).not.toMatch(/registerTool|McpServer|server\.tool\(/);
    for (const abs of listTsFiles(join(SRC_ROOT, 'server'))) expect(readFileSync(abs, 'utf8'), abs).not.toMatch(/['"`][a-z_]*job[a-z_]*['"`]\s*,\s*\{/i);
  });

  it('loads no memory, history, app, server, timer, voice or account-service code (rule 3)', () => {
    for (const target of JOB_FORBIDDEN) {
      const b: Boundary = { target, importers: ['src/jobs/'] };
      expect(directViolations(b, refs).map((r) => `${r.from} imports ${r.spec}`), target).toEqual([]);
      expect(transitiveViolations(b, refs).map((c) => c.join(' -> ')), target).toEqual([]);
    }
    const accounts = transitiveViolations({ target: 'src/accounts/', importers: ['src/jobs/'] }, refs).filter((c) => c.at(-1) !== JOB_ACCOUNTS_OK);
    expect(accounts.map((c) => c.join(' -> '))).toEqual([]);
  });
});

describe('the stephen serve process (review 5, R5-7)', () => {
  it('src/cli-main.ts loads no memory, app or history code at start-up (listen/memory/history/app load it on demand)', () => {
    const loaded = [...serveReach()];
    expect(loaded).toContain('src/server/index.ts'); // the scan works
    // #594: short commands (--version, help) start without the MCP server or install code.
    expect([...staticReach('src/cli-main.ts')].filter((f) => f === 'src/server/index.ts' || f === 'src/install.ts')).toEqual([]);
    expect(loaded.filter((f) => /^src\/(memory|app|history|timers|connect|jobs)\//.test(f))).toEqual([]);
    // The owner-only CLIs (connect, accounts, voice-key) are reached only through dynamic imports from src/cli-main.ts.
    const fromOutside = scanSrc().filter((r) => r.resolved?.startsWith('src/connect/') && !r.from.startsWith('src/connect/'));
    expect(fromOutside.length).toBeGreaterThanOrEqual(3);
    expect([...new Set(fromOutside.map((r) => `${r.from}${r.dynamic ? ' (dynamic)' : ''}`))]).toEqual(['src/cli-main.ts (dynamic)']);
  });

  it('R7-8: no Keychain write/delete or config writer is in serve\'s start-up graph or anywhere Claude can reach', () => {
    const WRITERS = /export\s+(?:async\s+)?function\s+(keychainStore|keychainDelete|updateAccountsConfig|updateConfigSection|runVoiceKey)\b/;
    const definedIn = listTsFiles()
      .map((abs) => ({ file: relative(REPO_ROOT, abs).split(sep).join('/'), src: readFileSync(abs, 'utf8') }))
      .filter((f) => WRITERS.test(f.src))
      .map((f) => f.file)
      .sort();
    expect(definedIn).toEqual(['src/config-write.ts', 'src/connect/accounts-cli.ts', 'src/connect/keychain-write.ts', 'src/connect/voice-key.ts']);
    const loaded = serveReach();
    expect(definedIn.filter((f) => loaded.has(f))).toEqual([]);
    // Nothing Claude-reachable gets to them at runtime, through any chain (src/connect/ is a boundary target above).
    for (const f of definedIn) expect(transitiveViolations({ target: f, importers: CLAUDE_REACHABLE }, scanSrc()).map((c) => c.join(' -> '))).toEqual([]);
    // The read-only helpers serve does load have no write path left.
    for (const f of ['src/voice/tts/keys.ts', 'src/accounts/secrets.ts', 'src/lib/keychain.ts']) {
      expect(loaded.has(f), f).toBe(true);
      expect(readFileSync(join(REPO_ROOT, f), 'utf8')).not.toMatch(/add-generic-password|delete-generic-password|writeFileSync|renameSync/);
    }
  });
});

describe('MCP tool surface', () => {
  it('no tool is named like a memory tool (every optional tool on, voice server included)', async () => {
    const h = await setup({ overrides: { safety: { allowEvaluate: true } } });
    const names = (await h.client.listTools()).tools.map((t) => t.name);
    expect(names.length).toBeGreaterThan(20);

    const voice = buildServer({
      cfg: h.cfg,
      manager: new FakeManager(),
      engine: makeEngine(),
      safetyFactory: vi.fn(() => ({ gate: new FakeGate(), audit: new FakeAudit() })) as unknown as ServerDeps['safetyFactory'],
      voice: {},
    } as ServerDepsWithVoice);
    const client = new Client({ name: 't', version: '1' }, { capabilities: {} });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([voice.connect(b), client.connect(a)]);
    const voiceNames = (await client.listTools()).tools.map((t) => t.name);
    expect(voiceNames).toContain('announce');

    for (const n of [...names, ...voiceNames]) expect(n, n).not.toMatch(MEMORY_TOOL_RE);
    // ADR-007 v2: no model tool can resume or continue a stored chat.
    for (const n of [...names, ...voiceNames]) expect(n, n).not.toMatch(/resume|continue|conversation/i);
    // ADR-010: no model tool can edit or resend a message.
    for (const n of [...names, ...voiceNames]) expect(n, n).not.toMatch(/edit|resend|version/i);
    // #547: no model tool can read or change the remembered Always allow choices.
    for (const n of [...names, ...voiceNames]) expect(n, n).not.toMatch(/permission|always|remember/i);
  });
});

/**
 * ADR-007 v2 (resume, [DEV REVIEW]): one entry point, the owner's "Open in chat" click in the window. The helper side
 * is checked in test/helper/app-protocol.test.ts; this is the Node side, by source.
 */
describe('resume has one entry point: an owner click in the window', () => {
  const refs = scanSrc();
  const src = (f: string) => readFileSync(join(REPO_ROOT, f), 'utf8');
  const files = listTsFiles().map((abs) => relative(REPO_ROOT, abs).split(sep).join('/'));

  it('src/history/resume.ts is loaded only by the listener (src/voice/index.ts, and app.sock for edit and resend), and nothing model-reachable imports it', () => {
    const from = [...new Set(refs.filter((r) => r.resolved === 'src/history/resume.ts').map((r) => `${r.from}${r.dynamic ? ' (dynamic)' : ''}`))].sort();
    expect(from).toEqual(['src/app/server.ts', 'src/voice/index.ts']);
    const b: Boundary = { target: 'src/history/resume.ts', importers: CLAUDE_REACHABLE };
    expect(transitiveViolations(b, refs).map((c) => c.join(' -> '))).toEqual([]);
    expect([...serveReach()]).not.toContain('src/history/resume.ts');
  });

  it('chat.resume is an app.sock request only: no serve, gate, tool or other code names it', () => {
    expect(files.filter((f) => /['"]chat\.resume/.test(src(f))).sort()).toEqual(['src/app/protocol.ts', 'src/app/server.ts']);
    // The gate's own app.sock client (the only serve code that talks to app.sock) sends confirm.ask and nothing else.
    expect(src('src/safety/app-confirm.ts')).not.toMatch(/resume/i);
    for (const f of files.filter((f) => CLAUDE_REACHABLE.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)))) {
      expect(src(f), f).not.toMatch(/chat\.resume|ResumeArm|resumePrompt|ResumeRequest/);
    }
  });

  it('only a window command can carry a resume: no voice phrase, phone command or --text path reaches it', () => {
    // HandleOptions.resume is set in one place: listenerQueue (app chat.send), from the arm the click set.
    expect(files.filter((f) => /\bResumeRequest\b/.test(src(f))).sort()).toEqual(['src/app/server.ts', 'src/voice/assistant.ts']);
    const server = src('src/app/server.ts');
    // An edit (ADR-010) rides the same option, from the window only.
    expect(server).toMatch(/const armed = o\.window \? \(takeResume\?\.\(\) \?\? null\) : null;\s*const resume = o\.window && o\.edit \? o\.edit : armed;\s*return assistant\.command\(text, \{ source: 'app',[^}]*\.\.\.\(resume \? \{ resume \} : \{\}\) \}\);/);
    // The listener: the arm is taken only in the app queue; every command start clears it unless it came from the window.
    const index = src('src/voice/index.ts');
    expect(index.match(/resumeArm\.take\(\)/g)).toHaveLength(1);
    expect(index).toMatch(/queue: listenerQueue\(l, a, \(\) => \{\s*const conv = resumeArm\.take\(\);/);
    expect(index).toMatch(/const onStart = \(c: [^)]*\) => \{\s*resumeArm\.commandStarted\(c\.source\);/);
    expect(index.match(/resumeArm\.arm\(/g)).toHaveLength(1); // inside the app server's resume.arm (chat.resume)
    // The phone and --text paths call the Assistant without a resume.
    expect(index).toMatch(/a\.command\(text, \{ source: 'phone', raw: text, speak: false \}\)/);
    expect(index).toMatch(/assistant\.handle\(text, \{ source: 'cli', raw: text \}\)/);
    // No voice router or phone code knows about resume.
    for (const f of files.filter((f) => (f.startsWith('src/voice/') || f.startsWith('src/phone/')) && !['src/voice/index.ts', 'src/voice/assistant.ts', 'src/voice/conversation.ts', 'src/voice/claude.ts', 'src/voice/warm-claude.ts', 'src/voice/command-log.ts'].includes(f))) {
      expect(src(f), f).not.toMatch(/ResumeArm|ResumeRequest|resumePrompt|chat\.resume|assumePrivateRead|history\/resume/);
    }
  });
});

/**
 * ADR-010 (edit and resend, [DEV REVIEW]): one entry point, the window's chat.edit (Send in a Conversations row's
 * editor). No MCP tool, voice route, phone route or job can start an edit or a resend. Node side, by source and by
 * behaviour; the helper side is in test/helper/app-protocol.test.ts.
 */
describe('edit and resend has one entry point: the window', () => {
  const refs = scanSrc();
  const src = (f: string) => readFileSync(join(REPO_ROOT, f), 'utf8');
  const files = listTsFiles().map((abs) => relative(REPO_ROOT, abs).split(sep).join('/'));

  it('src/history/branch.ts is loaded only by the listener side (app.sock and src/voice/index.ts), nothing model-reachable', () => {
    const from = [...new Set(refs.filter((r) => r.resolved === 'src/history/branch.ts').map((r) => `${r.from}${r.dynamic ? ' (dynamic)' : ''}`))].sort();
    expect(from).toEqual(['src/app/server.ts', 'src/voice/index.ts']);
    expect(transitiveViolations({ target: 'src/history/branch.ts', importers: CLAUDE_REACHABLE }, refs).map((c) => c.join(' -> '))).toEqual([]);
    expect([...serveReach()]).not.toContain('src/history/branch.ts');
  });

  it('chat.edit and history.deleteVersion are app.sock requests only; the context is built in one place', () => {
    expect(files.filter((f) => /['"]chat\.edit['"]/.test(src(f))).sort()).toEqual(['src/app/protocol.ts', 'src/app/server.ts']);
    expect(files.filter((f) => /['"]history\.deleteVersion['"]/.test(src(f))).sort()).toEqual(['src/app/protocol.ts', 'src/app/server.ts']);
    // editContext (the resend's context) is called only by app.sock's chat.edit; deleteVersion only by its request.
    expect(files.filter((f) => /\beditContext\(/.test(src(f)) && f !== 'src/history/branch.ts')).toEqual(['src/app/server.ts']);
    expect(files.filter((f) => /\.deleteVersion\(/.test(src(f)))).toEqual(['src/app/server.ts']);
    // ResumeRequest.edit is set in one place: AppServer.edit, behind the window check.
    const server = src('src/app/server.ts');
    expect(server.match(/\bedit: \{ \.\.\.first\.editOf, source: first\.source \}/g)).toHaveLength(1);
    expect(server).toMatch(/private edit\(sock: Socket, req: [^)]*\): void \{\s*if \(!this\.isWindow\(sock\)\) \{/);
    expect(server).toMatch(/private isWindow\(sock: Socket\): boolean \{\s*return this\.askBoxes\.has\(sock\) && !this\.gates\.has\(sock\);/);
    // The gate's own app.sock client sends confirm.ask and nothing else.
    expect(src('src/safety/app-confirm.ts')).not.toMatch(/chat\.edit|deleteVersion|history\./);
  });

  it('no MCP tool, voice route, phone route or job names it', () => {
    const owners = ['src/app/', 'src/history/', 'src/voice/index.ts', 'src/voice/assistant.ts', 'src/voice/command-log.ts'];
    const re = /chat\.edit|editContext|EditedMessage|editResendAudit|branchView|versionsOf|deleteVersion|EDIT_DONE_HEAD|history\/branch/;
    const reach = (f: string, p: string) => (p.endsWith('/') ? f.startsWith(p) : f === p);
    expect(files.filter((f) => re.test(src(f)) && !owners.some((p) => reach(f, p)))).toEqual([]);
    for (const f of files.filter((f) => CLAUDE_REACHABLE.some((p) => reach(f, p)) || f.startsWith('src/phone/') || f.startsWith('src/jobs/'))) {
      expect(src(f), f).not.toMatch(re);
    }
    // The phone and --text paths call the Assistant without a resume (so without an edit).
    const index = src('src/voice/index.ts');
    expect(index).toMatch(/a\.command\(text, \{ source: 'phone', raw: text, speak: false \}\)/);
    expect(index).toMatch(/assistant\.handle\(text, \{ source: 'cli', raw: text \}\)/);
  });

  it('listenerQueue drops an edit that does not come from the window', async () => {
    const { listenerQueue } = await import('../../src/app/server.js');
    const seen: unknown[] = [];
    const assistant = {
      busy: false,
      command: async (_t: string, o: unknown) => (seen.push(o), {} as never),
      cancel: () => false,
      endConversation: () => undefined,
      newChat: () => 'now' as const,
    };
    const q = listenerQueue({ idle: true, submit: (run) => run(), cancel: () => false }, assistant);
    const edit = { saved: () => true, prompt: (m: string) => m, edit: { conv: 'c_00112233aabbccdd', id: 'h_1', ts: 1, source: 'app' as const } };
    await q.start('play sara', { id: 'h_2', raw: 'play sara', speak: false, edit });
    await q.start('play sara', { id: 'h_3', raw: 'play sara', speak: false, window: true, edit });
    expect(seen[0]).not.toHaveProperty('resume');
    expect(seen[1]).toMatchObject({ source: 'app', resume: edit });
  });
});

/**
 * ADR-010 Edit request ([DEV REVIEW], threats E4 and E9): one entry point, the window's jobs.edit (Continue in a job
 * row's editor), behind the same isWindow check as chat.edit. The model never creates or edits a job: no MCP tool,
 * voice route, phone route, job or CLI path reaches planEdit or editJob.
 */
describe('job Edit request has one entry point: the window', () => {
  const src = (f: string) => readFileSync(join(REPO_ROOT, f), 'utf8');
  const files = listTsFiles().map((abs) => relative(REPO_ROOT, abs).split(sep).join('/'));
  const users = (re: RegExp) => files.filter((f) => re.test(src(f))).sort();

  it('jobs.edit is an app.sock request only, answered behind the window check', () => {
    expect(users(/['"]jobs\.edit['"]/)).toEqual(['src/app/protocol.ts', 'src/app/server.ts']);
    const server = src('src/app/server.ts');
    expect(server).toMatch(/if \(req\.type === 'jobs\.edit'\) \{\s*void this\.jobEdit\(sock, req\)/);
    expect(server).toMatch(/private async jobEdit\(sock: Socket, req: [^)]*\): Promise<AppMessage> \{\s*if \(!this\.isWindow\(sock\)\) return \{ id: req\.id, type: 'error', message: ONLY_WINDOW_JOB_EDITS_MESSAGE \};/);
    expect(server.match(/\.jobs\.edit\(/g)).toHaveLength(1);
    expect(src('src/safety/app-confirm.ts')).not.toMatch(/jobs\.edit|editJob/);
  });

  it('planEdit is called only by JobRouter.editJob, and editJob only by the window rows (job-rows.ts)', () => {
    expect(users(/\.planEdit\(/)).toEqual(['src/jobs/router.ts']);
    expect(users(/\.editJob\(/)).toEqual(['src/voice/job-rows.ts']);
    // editJob is never part of route(): no spoken, typed, phone or model command reaches it.
    const router = src('src/jobs/router.ts');
    const route = router.match(/async route\([\s\S]*?\n  \}\n/)?.[0] ?? '';
    expect(route.length).toBeGreaterThan(200);
    expect(route).not.toMatch(/edit/i);
    expect(src('src/jobs/intent.ts')).not.toMatch(/editJob|planEdit|kind: 'edit'/);
  });

  it('no MCP tool, voice route, phone route, job runner or CLI path names it', () => {
    const re = /planEdit|editJob|jobs\.edit|jobEdit/;
    const owners = ['src/app/protocol.ts', 'src/app/server.ts', 'src/app/jobs-status.ts', 'src/jobs/manager.ts', 'src/jobs/router.ts', 'src/voice/job-rows.ts'];
    expect(files.filter((f) => re.test(src(f)) && !owners.includes(f))).toEqual([]);
    const reach = (f: string, p: string) => (p.endsWith('/') ? f.startsWith(p) : f === p);
    for (const f of files.filter((f) => CLAUDE_REACHABLE.some((p) => reach(f, p)) || f.startsWith('src/phone/') || ['src/jobs/runner.ts', 'src/jobs/cli.ts', 'src/jobs/finish.ts'].includes(f))) {
      expect(src(f), f).not.toMatch(re);
    }
  });
});

/**
 * #547 (Always allow, [DEV REVIEW]): the remembered choices change only by a click in the window. A page, the voice
 * routes, the phone, a job or the model has no path to the writer. The gate reads the list and never writes it. It
 * may use the write-time floor in one way only: through `offerablePairs` in src/safety/remembered.ts, which decides
 * what a question may offer to remember. Node side by source; the helper side is in test/helper/app-protocol.test.ts.
 */
describe('Always allow choices change only by a window click', () => {
  const src = (f: string) => readFileSync(join(REPO_ROOT, f), 'utf8');
  const files = listTsFiles().map((abs) => relative(REPO_ROOT, abs).split(sep).join('/'));
  const users = (re: RegExp) => files.filter((f) => re.test(src(f))).sort();
  const reach = (f: string, p: string) => (p.endsWith('/') ? f.startsWith(p) : f === p);

  it('the writer and its reader are used only by app.sock, and outside remembered.ts only app.sock names the write-time floor', () => {
    expect(users(/\b(writePermissions|readPermissionsForWrite|canRememberHost)\(|import \{[^}]*\b(writePermissions|readPermissionsForWrite|canRememberHost)\b/)).toEqual(['src/app/server.ts', 'src/safety/remembered.ts']);
    expect(users(/['"]permissions\.(list|set)['"]/)).toEqual(['src/app/protocol.ts', 'src/app/server.ts']);
    // writePrivateJsonFileSync on the permissions file happens only inside writePermissions.
    expect(src('src/safety/remembered.ts').match(/writePrivateJsonFileSync\(/g)).toHaveLength(1);
  });

  it('every write is behind the window check', () => {
    const server = src('src/app/server.ts');
    expect(server).toMatch(/if \(!this\.isWindow\(sock\)\) return \{ id, type: 'error', message: ONLY_WINDOW_PERMISSIONS_MESSAGE \};/);
    expect(server).toMatch(/req\.approve && this\.isWindow\(sock\) \? this\.savePermissions\(c\.rememberable, 'allow'\)/);
    expect(server.match(/this\.savePermissions\(/g)).toHaveLength(2);
    expect(server.match(/writePermissions\(/g)).toHaveLength(1);
  });

  it('the gate, the voice routes, the phone, jobs and anything Claude reaches never name the write path', () => {
    const re = /permissions\.(list|set)|writePermissions|readPermissionsForWrite|canRememberHost|always: true/;
    for (const f of files.filter((f) => CLAUDE_REACHABLE.some((p) => reach(f, p)) || f.startsWith('src/phone/') || f.startsWith('src/jobs/') || f.startsWith('src/voice/'))) {
      if (f === 'src/safety/remembered.ts') continue;
      expect(src(f), f).not.toMatch(re);
    }
    // The gate's own app.sock client asks and never answers.
    expect(src('src/safety/app-confirm.ts')).not.toMatch(/always|permissions\./);
  });

  it('the gate takes three names from remembered.ts: two that read and the one that says what may be offered', () => {
    const gate = src('src/safety/gate.ts');
    // Every way to reach remembered.ts counts: import, import type, import *, import(), export from, any quotes, any path.
    expect(gate.match(/['"`][^'"`\n]*remembered\.js['"`]/g)).toEqual(["'./remembered.js'"]);
    const imports = [...gate.matchAll(/import (?:type )?\{([^}]*)\} from '\.\/remembered\.js';/g)];
    expect(imports).toHaveLength(1);
    const names = imports[0]![1]!.split(',').map((n) => n.trim()).filter(Boolean).sort();
    expect(names).toEqual(['offerablePairs', 'readPermissions', 'rememberedVerdict']);
    // The floor reaches the gate through offerablePairs only, and offerablePairs writes nothing.
    const remembered = src('src/safety/remembered.ts');
    const offer = remembered.slice(remembered.indexOf('export function offerablePairs('), remembered.indexOf('export function rememberedVerdict('));
    expect(offer).toMatch(/canRememberHost\(host, rule, lists\)/);
    expect(offer).not.toMatch(/writePermissions|readPermissionsForWrite|writePrivateJsonFileSync/);
    // No file passes the names of remembered.ts on under another path.
    expect(users(/export\b[^;]*\bfrom\s*['"`][^'"`\n]*remembered\.js['"`]/)).toEqual([]);
  });

  it('what the gate may call in remembered.ts never writes, and the gate holds no file writer of its own', () => {
    // Counted with each definition: nothing inside remembered.ts calls the writer or its reader, so no function the
    // gate imports can reach them, and the floor has one caller there (offerablePairs).
    const remembered = src('src/safety/remembered.ts');
    expect(remembered.match(/\bwritePermissions\(/g)).toHaveLength(1);
    expect(remembered.match(/\breadPermissionsForWrite\(/g)).toHaveLength(1);
    expect(remembered.match(/\bcanRememberHost\(/g)).toHaveLength(2);
    // The gate and the file that builds it import no file module, and the gate uses the list path only to read.
    for (const f of ['src/safety/gate.ts', 'src/safety/index.ts']) expect(src(f), f).not.toMatch(/node:fs|lib\/fs\.js|writePrivateJsonFileSync/);
    const gate = src('src/safety/gate.ts');
    expect(gate.match(/this\.permissionsPath\b/g)).toHaveLength(3);
    expect(gate).toMatch(/const rows = this\.permissionsPath \? readPermissions\(this\.permissionsPath\) : \[\];/);
    // Only the gate reads the list for a decision.
    expect(users(/\breadPermissions\(/)).toEqual(['src/safety/gate.ts', 'src/safety/remembered.ts']);
  });
});
