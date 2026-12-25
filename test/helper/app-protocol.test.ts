/**
 * app.sock protocol v1 (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13): the shared fixture
 * test/fixtures/app-protocol-v1.jsonl, which the Node server (src/app) tests run against too, is well formed and
 * covers every message in the table. Plus cheap source checks on the Swift window, which can only be compiled on the
 * Mac: it sends every request type, handles every response and push type, shows untrusted text verbatim, and is
 * reachable from the menu, `--open-window` and the helper.sock `open_window` command.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PERMISSION_MESSAGES } from '../../src/app/server.js';
import { HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';
import { EDIT_REQUEST_MAX } from '../../src/jobs/spec.js';
import { REMEMBERABLE_RULES } from '../../src/safety/remembered.js';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'app-protocol-v1.jsonl');
const MAX_LINE_BYTES = 256 * 1024;

/** Request type → the response types it may get. */
const RESPONSES: Record<string, string[]> = {
  hello: ['hello', 'error'],
  'chat.send': ['chat.accepted', 'error'],
  'chat.stop': ['ok', 'error'],
  // #757: the owner's own New chat click ends the listener's conversation. Window only.
  'chat.new': ['ok', 'error'],
  'history.list': ['history', 'error'],
  'history.clear': ['ok', 'error'],
  'memory.list': ['memory', 'error'],
  'memory.update': ['memory', 'error'],
  'memory.forget': ['memory', 'error'],
  'memory.clear': ['memory', 'error'],
  'settings.get': ['settings', 'error'],
  // Settings > How Stephen talks: length, tone, speak, explain, voice; answers with the new settings snapshot.
  'settings.set': ['settings', 'error'],
  'model.set': ['settings', 'error'],
  'audit.recent': ['audit', 'error'],
  'accounts.status': ['accounts', 'error'],
  'jobs.list': ['jobs', 'error'],
  'jobs.stop': ['job', 'error'],
  // Sent by `stephen app` (src/app/cli.ts), not by the window: the listener forwards open_window to the helper.
  'window.open': ['ok', 'error'],
  // Sent by the safety gate (src/safety/app-confirm.ts), not by the window; answered by the Ask box's click.
  'confirm.ask': ['confirm.result', 'error'],
  'confirm.answer': ['ok', 'error'],
  // ROADMAP P2 control (src/app/control.ts).
  'phone.on': ['phone', 'error'],
  'phone.off': ['phone', 'error'],
  'zen.open': ['zen', 'error'],
  'doctor.run': ['doctor', 'error'],
  'usage.get': ['usage', 'error'],
  // Settings > Speed (src/telemetry/cli.ts): the latency report as text.
  'latency.get': ['latency', 'error'],
  // Personal page (src/app/personal.ts), read-only.
  'personal.summary': ['personal', 'error'],
  // Memory page (UI-PLAN v3.1 section 7a): proposals are kept or skipped only by the owner's click.
  'memory.graph': ['graph', 'error'],
  'memory.suggestions': ['suggestions', 'error'],
  'memory.propose': ['suggestions', 'error'],
  'memory.keep': ['memory', 'error'],
  'memory.skip': ['suggestions', 'error'],
  'memory.usage': ['memory.usage', 'error'],
  // Settings > Privacy and permissions (issue #48 PR 2): the replay recorder switch and its Delete; only the owner's click.
  'replay.set': ['settings', 'error'],
  'replay.delete': ['ok', 'error'],
  // ADR-007 rule 1 (#548): the first Send after opening an earlier chat arms; New chat drops it. Window only.
  'chat.resume': ['ok', 'error'],
  'chat.resume.cancel': ['ok', 'error'],
  // ADR-010 edit and resend: Send in a row's inline editor; the versions switch (read only); Delete this version. Window only.
  'chat.edit': ['chat.accepted', 'error'],
  'history.versions': ['versions', 'error'],
  // #548: opening an earlier chat on Home reads its branch view. Read only.
  'history.conversation': ['history', 'error'],
  'history.deleteVersion': ['ok', 'error'],
  // Issue #575: the default browser. Window only; sent by the "Browser Stephen uses" picker (#576).
  'browser.set': ['settings', 'error'],
  // #547: the remembered Always allow choices. Window only; no button sends them yet.
  'permissions.list': ['permissions', 'error'],
  'permissions.set': ['permissions', 'error'],
};
const REQUEST_TYPES = Object.keys(RESPONSES);
/** Request types only the CLI sends. */
const CLI_ONLY_REQUESTS = ['window.open', 'confirm.ask'];
/** Responses only the gate reads. */
const GATE_ONLY_RESPONSES = ['confirm.result'];
const RESPONSE_TYPES = [...new Set(Object.values(RESPONSES).flat())];
// replay (#208): the "Recording on" sign follows the listener's push, not a cached settings answer.
// resume (ADR-007 v2): New chat drops a stale arm.
const PUSH_TYPES = ['state', 'heard', 'chat.step', 'chat.done', 'confirm', 'confirm.end', 'replay', 'resume'];
const STATES = ['idle', 'listening', 'recording', 'working', 'speaking', 'mic_off'];
/** Where a proposal (and a kept item) came from; email, canvas and web are third-party text. */
const ORIGINS = ['you', 'chat', 'email', 'canvas', 'web'];
const KINDS = ['people', 'school', 'places', 'habits', 'projects', 'other'];
const PAIR_KEYS = ['host', 'rule'];
const isPair = (p: Record<string, unknown>) =>
  Object.keys(p).sort().join() === PAIR_KEYS.join() && /^[a-z0-9.-]{1,253}$/.test(p.host as string) && /^[a-z][a-z-]{0,39}$/.test(p.rule as string);

type Msg = Record<string, unknown> & { type: string; id?: string };
interface Line {
  from: 'app' | 'node';
  kind: 'request' | 'response' | 'push';
  msg: Msg;
}

function readFixture(): Line[] {
  const text = readFileSync(FIXTURE, 'utf8');
  expect(text.endsWith('\n')).toBe(true);
  return text
    .split('\n')
    .filter((l) => l.length > 0)
    .map((raw, i) => {
      expect(Buffer.byteLength(raw), `line ${i + 1} size`).toBeLessThanOrEqual(MAX_LINE_BYTES);
      let parsed: unknown;
      expect(() => (parsed = JSON.parse(raw)), `line ${i + 1} is JSON`).not.toThrow();
      const l = parsed as Line;
      expect(l && typeof l === 'object' && !Array.isArray(l), `line ${i + 1} is an object`).toBe(true);
      expect(Object.keys(l).sort(), `line ${i + 1} keys`).toEqual(['from', 'kind', 'msg']);
      expect(typeof l.msg.type, `line ${i + 1} msg.type`).toBe('string');
      // The wire line itself is one JSON object without raw newlines.
      expect(JSON.stringify(l.msg)).not.toContain('\n');
      return l;
    });
}

describe('app.sock protocol v1 fixture', () => {
  const lines = readFixture();
  const requests = lines.filter((l) => l.kind === 'request');
  const responses = lines.filter((l) => l.kind === 'response');
  const pushes = lines.filter((l) => l.kind === 'push');

  it('every line is a request from the app, or a response / push from node', () => {
    expect(lines.length).toBe(requests.length + responses.length + pushes.length);
    for (const l of requests) expect(l.from).toBe('app');
    for (const l of [...responses, ...pushes]) expect(l.from).toBe('node');
  });

  it('requests have unique client ids and known types; responses echo an earlier id with an allowed type', () => {
    const seen = new Map<string, string>();
    for (const l of lines) {
      if (l.kind === 'request') {
        expect(typeof l.msg.id).toBe('string');
        expect(seen.has(l.msg.id!), `duplicate id ${l.msg.id}`).toBe(false);
        expect(REQUEST_TYPES).toContain(l.msg.type);
        seen.set(l.msg.id!, l.msg.type);
      } else if (l.kind === 'response') {
        const reqType = seen.get(l.msg.id ?? '');
        expect(reqType, `response ${JSON.stringify(l.msg)} answers no earlier request`).toBeDefined();
        expect(RESPONSES[reqType!]).toContain(l.msg.type);
      } else {
        expect(l.msg.id, 'pushes carry no id').toBeUndefined();
        expect(PUSH_TYPES).toContain(l.msg.type);
      }
    }
  });

  it('covers every type in the table, every state, and an error for a request', () => {
    expect(new Set(requests.map((l) => l.msg.type))).toEqual(new Set(REQUEST_TYPES));
    expect(new Set(responses.map((l) => l.msg.type))).toEqual(new Set(RESPONSE_TYPES));
    expect(new Set(pushes.map((l) => l.msg.type))).toEqual(new Set(PUSH_TYPES));
    expect(new Set(pushes.filter((l) => l.msg.type === 'state').map((l) => l.msg.state))).toEqual(new Set(STATES));
    expect(responses.some((l) => l.msg.type === 'error' && l.msg.message === 'busy')).toBe(true);
  });

  it('fields match the table: caps, shapes of history entries, memory items, chat.done, settings', () => {
    for (const { msg } of requests) {
      if (msg.type === 'hello') expect(msg.version).toBe('1');
      if (msg.type === 'chat.send' || msg.type === 'memory.update') {
        expect(typeof msg.text).toBe('string');
        expect((msg.text as string).length).toBeLessThanOrEqual(2000);
      }
      if (msg.type === 'memory.update' || msg.type === 'memory.forget') expect(typeof msg.memId).toBe('string');
      if (msg.type === 'history.list') {
        if (msg.limit !== undefined) expect(msg.limit).toBeLessThanOrEqual(100);
        if (msg.before !== undefined) expect(Number.isNaN(Date.parse(msg.before as string))).toBe(false);
      }
      if (msg.type === 'audit.recent' && msg.limit !== undefined) expect(msg.limit).toBeLessThanOrEqual(200);
      if (msg.type === 'confirm.ask' && msg.rememberable !== undefined) {
        expect((msg.rememberable as unknown[]).length).toBeLessThanOrEqual(8);
        for (const p of msg.rememberable as Record<string, unknown>[]) expect(isPair(p), JSON.stringify(p)).toBe(true);
      }
      if (msg.type === 'confirm.answer' && msg.always !== undefined) expect(msg.always).toBe(true);
      if (msg.type === 'permissions.set') {
        expect(isPair({ host: msg.host, rule: msg.rule })).toBe(true);
        expect(['ask', 'allow', 'block']).toContain(msg.choice);
      }
    }
    expect(requests.some(({ msg }) => msg.type === 'confirm.ask' && Array.isArray(msg.rememberable))).toBe(true);
    expect(requests.some(({ msg }) => msg.type === 'confirm.answer' && msg.always === true)).toBe(true);
    expect(requests.some(({ msg }) => msg.type === 'confirm.ask' && /^h_[0-9a-f]{16}$/.test(String(msg.cmd)))).toBe(true);
    expect(pushes.some(({ msg }) => msg.type === 'confirm' && msg.source === 'app')).toBe(true);
    expect(responses.filter(({ msg }) => msg.type === 'ok' && typeof msg.saved === 'boolean').map(({ msg }) => msg.saved)).toEqual([true, false]);
    for (const { msg } of [...responses, ...pushes]) {
      switch (msg.type) {
        case 'hello':
          expect(msg).toMatchObject({ version: '1' });
          expect(typeof msg.listening).toBe('boolean');
          expect(typeof msg.model).toBe('string');
          break;
        case 'chat.accepted':
          expect(typeof msg.entryId).toBe('string');
          break;
        case 'chat.step':
          expect(Object.keys(msg).sort()).toEqual(['text', 'type']);
          expect(typeof msg.text).toBe('string');
          break;
        case 'chat.done':
          expect(typeof msg.entryId).toBe('string');
          expect(typeof msg.reply).toBe('string');
          expect(['ok', 'error', 'cancelled', 'memory']).toContain(msg.outcome);
          expect((msg.tools as unknown[]).every((t) => typeof t === 'string')).toBe(true);
          expect(typeof msg.ms).toBe('number');
          if (msg.steps !== undefined) {
            for (const st of msg.steps as Record<string, unknown>[]) {
              expect(Object.keys(st).sort()).toEqual(['status', 'text']);
              expect(['ok', 'refused', 'failed']).toContain(st.status);
              expect((st.text as string).length).toBeLessThanOrEqual(160);
            }
          }
          break;
        case 'error':
          expect(typeof msg.message).toBe('string');
          break;
        case 'history':
          for (const e of msg.entries as Record<string, unknown>[]) {
            // conv and steps (ADR-007) are optional: an older line has neither.
            expect(Object.keys(e).filter((k) => k !== 'conv' && k !== 'steps').sort()).toEqual(['followUp', 'id', 'ms', 'outcome', 'reply', 'said', 'source', 'tools', 'ts', 'turns']);
            if (e.conv !== undefined) expect(e.conv).toMatch(/^c_[0-9a-f]{16}$/);
            for (const st of (e.steps ?? []) as Record<string, unknown>[]) expect(Object.keys(st).sort()).toEqual(['status', 'text']);
            expect(['voice-ptt', 'voice-wake', 'app', 'cli']).toContain(e.source);
            for (const t of e.tools as Record<string, unknown>[]) expect(Object.keys(t).sort()).toEqual(['isError', 'ms', 'tool']);
          }
          break;
        case 'memory':
          for (const m of msg.items as Record<string, unknown>[]) {
            expect(Object.keys(m).filter((k) => k !== 'origin').sort()).toEqual(['createdAt', 'id', 'source', 'text', 'updatedAt']);
            if (m.origin !== undefined) expect(ORIGINS).toContain(m.origin);
            expect((m.text as string).length).toBeLessThanOrEqual(200);
          }
          expect((msg.items as unknown[]).length).toBeLessThanOrEqual(30);
          break;
        case 'settings':
          expect(typeof msg.config).toBe('object');
          expect(typeof msg.configPath).toBe('string');
          break;
        case 'accounts':
          for (const a of msg.accounts as Record<string, unknown>[]) {
            expect(['connected', 'sign_in_again', 'not_set', 'off']).toContain(a.state);
            expect([null, 'keychain', '.env']).toContain(a.source);
            expect(typeof a.name).toBe('string');
            expect(typeof a.hint).toBe('string');
          }
          break;
        case 'jobs':
          for (const j of msg.jobs as Record<string, unknown>[]) {
            expect(Object.keys(j).sort()).toEqual(['costUsd', 'createdAt', 'endedAt', 'error', 'folder', 'id', 'startedAt', 'status', 'summary', 'task', 'turns']);
            expect(['queued', 'running', 'done', 'failed', 'stopped', 'timeout']).toContain(j.status);
            expect((j.summary as string).length).toBeLessThanOrEqual(1500);
            expect((j.task as string).length).toBeLessThanOrEqual(120);
          }
          break;
        case 'job':
          expect(typeof (msg.job as Record<string, unknown>).id).toBe('string');
          break;
        case 'audit':
          for (const a of msg.entries as Record<string, unknown>[]) {
            expect(typeof a.ts).toBe('string');
            expect(typeof a.tool).toBe('string');
            expect(['ok', 'denied', 'error']).toContain(a.outcome);
          }
          break;
        case 'phone':
          expect(typeof msg.on).toBe('boolean');
          expect((msg.lines as unknown[]).every((l) => typeof l === 'string')).toBe(true);
          break;
        case 'zen':
          expect(typeof msg.ok).toBe('boolean');
          expect(typeof msg.message).toBe('string');
          break;
        case 'doctor':
          for (const c of msg.checks as Record<string, unknown>[]) {
            expect(typeof c.ok).toBe('boolean');
            expect(typeof c.label).toBe('string');
          }
          expect(typeof msg.problems).toBe('number');
          expect(typeof msg.blocking).toBe('number');
          break;
        case 'usage': {
          const m = msg.memory as Record<string, unknown>;
          expect(Object.keys(m).sort()).toEqual(['budget', 'bytes', 'percent', 'warn']);
          expect(m.budget).toBe(8192);
          if (msg.context !== null) expect(Object.keys(msg.context as object).sort()).toEqual(['percent', 'tokens', 'warn', 'window']);
          break;
        }
        case 'latency':
          expect(Object.keys(msg).sort()).toEqual(['days', 'id', 'text', 'triggers', 'type']);
          expect([1, 7, 30]).toContain(msg.days);
          expect(typeof msg.triggers).toBe('number');
          expect(typeof msg.text).toBe('string');
          break;
        case 'memory.usage': {
          const m = msg.memory as Record<string, unknown>;
          expect(Object.keys(m).sort()).toEqual(['budget', 'bytes', 'percent', 'warn']);
          break;
        }
        case 'suggestions':
          for (const p of msg.suggestions as Record<string, unknown>[]) {
            expect(Object.keys(p).sort()).toEqual(['createdAt', 'id', 'origin', 'text', 'untrusted']);
            expect(p.id).toMatch(/^p[1-9]\d*$/);
            expect(ORIGINS).toContain(p.origin);
            expect(p.untrusted).toBe(['email', 'canvas', 'web'].includes(p.origin as string));
            expect((p.text as string).length).toBeLessThanOrEqual(200);
          }
          expect((msg.suggestions as unknown[]).length).toBeLessThanOrEqual(20);
          break;
        case 'graph': {
          const ids = new Set<string>();
          for (const n of msg.nodes as Record<string, unknown>[]) {
            expect(Object.keys(n).sort()).toEqual(['id', 'kind', 'new', 'text']);
            expect(KINDS).toContain(n.kind);
            expect(n.new).toBe((n.id as string).startsWith('p'));
            ids.add(n.id as string);
          }
          for (const l of msg.links as Record<string, unknown>[]) {
            expect(Object.keys(l).sort()).toEqual(['a', 'b']);
            expect(ids.has(l.a as string) && ids.has(l.b as string)).toBe(true);
          }
          break;
        }
        case 'heard':
          expect(typeof msg.text).toBe('string');
          expect(typeof msg.source).toBe('string');
          break;
        case 'state':
          expect(STATES).toContain(msg.state);
          break;
        case 'confirm.result':
          expect(['approved', 'declined', 'unavailable']).toContain(msg.outcome);
          break;
        case 'confirm':
          expect(msg.confirmId).toMatch(/^[0-9a-f-]{36}$/);
          expect((msg.title as string).length).toBeLessThanOrEqual(200);
          expect((msg.body as string).length).toBeLessThanOrEqual(4000);
          if (msg.rememberable !== undefined) {
            expect((msg.rememberable as unknown[]).length).toBeGreaterThan(0);
            expect((msg.rememberable as unknown[]).length).toBeLessThanOrEqual(8);
            for (const p of msg.rememberable as Record<string, unknown>[]) expect(isPair(p), JSON.stringify(p)).toBe(true);
          }
          if (msg.source !== undefined) expect(typeof msg.source).toBe('string');
          break;
        case 'ok':
          if (msg.saved !== undefined) {
            expect(Object.keys(msg).sort()).toEqual(msg.saved ? ['id', 'saved', 'type'] : ['id', 'reason', 'saved', 'type']);
            if (!msg.saved) expect(typeof msg.reason).toBe('string');
          }
          break;
        case 'permissions':
          expect(Object.keys(msg).sort()).toEqual(['id', 'rows', 'type']);
          for (const r of msg.rows as Record<string, unknown>[]) {
            expect(Object.keys(r).sort()).toEqual(['choice', 'host', 'rule', 'since']);
            expect(isPair({ host: r.host, rule: r.rule })).toBe(true);
            expect(['allow', 'block']).toContain(r.choice);
            expect(r.since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          }
          expect((msg.rows as unknown[]).length).toBeLessThanOrEqual(200);
          break;
        case 'confirm.end':
          expect(typeof msg.confirmId).toBe('string');
          if (msg.reason !== undefined) expect(['answered', 'timeout', 'gone']).toContain(msg.reason);
          break;
      }
    }
  });
});

describe('Stephen window Swift sources (compiled only on the Mac)', () => {
  const read = (f: string) => readFileSync(join(helperSourceDir(), f), 'utf8');
  // The app.sock client, split into five files (no behaviour change): types, transport, model, Allow / Deny, control.
  const CLIENT_FILES = ['AppProtocol.swift', 'AppConnection.swift', 'AppClient.swift', 'AppConfirm.swift', 'StephenControl.swift'];
  const client = CLIENT_FILES.map(read).join('\n');
  // The window's sources: frame and router, Home, the palette, Settings (Personal's parts since UI v4) and Memory.
  const window = ['AppWindow.swift', 'MainWindow.swift', 'HomeView.swift', 'Palette.swift', 'SettingsPage.swift', 'MemoryPage.swift'].map(read).join('\n');

  it('AppClient sends every request type and handles every response and push type', () => {
    const windowRequests = REQUEST_TYPES.filter((t) => !CLI_ONLY_REQUESTS.includes(t));
    const windowResponses = RESPONSE_TYPES.filter((t) => !GATE_ONLY_RESPONSES.includes(t));
    for (const t of [...windowRequests, ...windowResponses, ...PUSH_TYPES]) expect(client, t).toContain(`"${t}"`);
    expect(client).toContain('APP_MAX_LINE_BYTES = 256 * 1024');
    expect(client).toContain('APP_CHAT_MAX_CHARS = 2000');
    expect(read('main.swift')).toContain('home + "/run/app.sock"');
  });

  it('#547: encoders and decoding for Always allow and the permissions list', () => {
    expect(client).toContain('return AppRequest(id: id, type: "confirm.answer", confirmId: confirmId, approve: true, always: true)');
    expect(client).toContain('return AppRequest(id: id, type: "permissions.list")');
    expect(client).toContain('return AppRequest(id: id, type: "permissions.set", host: host, rule: rule, choice: choice)');
    expect(client).toMatch(/struct RememberedRow: Decodable, Equatable \{\s*let host: String\s*let rule: String[\s\S]*let choice: String[\s\S]*let since: String\s*\}/);
    expect(client).toContain('if type == "permissions" { rememberedRows = try? c.decodeIfPresent([RememberedRow].self, forKey: .rows) }');
    expect(client).toContain('saved = try? c.decodeIfPresent(Bool.self, forKey: .saved)');
    // The plain answer never says always.
    expect(client).toMatch(/static func confirmAnswer\([^)]*\) -> AppRequest \{\s*return AppRequest\(id: id, type: "confirm\.answer", confirmId: confirmId, approve: approve\)\s*\}/);
  });

  it('#547 PR 4a: "Always allow" is one click on the question card, built from the pairs, with fixed lines', () => {
    const confirm = read('AppConfirm.swift');
    const swift = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    expect(swift.length).toBeGreaterThan(10);
    // Only AppConfirm.swift sends always, in one place, and only for a waiting question whose offer can be shown.
    expect(swift.filter((f) => /\.confirmAlwaysAllow\(/.test(read(f)))).toEqual(['AppConfirm.swift']);
    expect(confirm.match(/\.confirmAlwaysAllow\(/g)).toHaveLength(1);
    const click = confirm.match(/func answerConfirmAlways\(_ confirmId: String\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    const guard = 'guard let q = confirms.first(where: { $0.id == confirmId }), rememberOffer(q.rememberable) != nil else { return }';
    expect(click).toContain(guard);
    expect(click.indexOf(guard)).toBeLessThan(click.indexOf('confirms.removeAll'));
    expect(click.indexOf(guard)).toBeLessThan(click.indexOf('request(AppRequest.confirmAlwaysAllow('));
    // The line after the click is chosen here; the listener's reason only picks it and is never shown.
    expect(click).toContain('self?.confirmNote(rememberResultLine(saved: msg.saved, reason: msg.reason))');
    expect(click).not.toMatch(/confirmNote\((?!rememberResultLine\()/);
    // A refused answer (the question is gone) logs and stops: no line says the step was allowed.
    expect(click).toMatch(/if msg\.type == "error" \{\n\s+self\?\.log\([^\n]*\)\n\s+return\n\s+\}\n\s+self\?\.confirmNote\(/);
    // A saved Always allow reads the list again, so an open Settings page shows the row and Remove all reaches it.
    expect(click).toContain('self?.confirmNote(rememberResultLine(saved: msg.saved, reason: msg.reason))\n      // An open Settings page must show the new row, and its "Remove all" must reach it.\n      if msg.saved == true { self?.refreshRemembered() }');
    const result = confirm.match(/func rememberResultLine\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(result).toContain('if saved == true { return REMEMBER_SAVED_LINE }');
    expect(result.match(/\breturn\b[^\n]*/g)).toEqual(['return REMEMBER_SAVED_LINE }', 'return line }', 'return REMEMBER_NOT_SAVED_LINE']);
    // Every reason the listener can give has its own fixed line, and every rule that can be remembered has plain words.
    for (const reason of Object.values(PERMISSION_MESSAGES)) expect(confirm, reason).toContain(`  "${reason}": "Allowed this time. `);
    const words = confirm.match(/let REMEMBER_RULE_WORDS: \[String: String\] = \[([^\n]*)\]/)?.[1] ?? '';
    expect([...words.matchAll(/"([a-z-]+)": "/g)].map((m) => m[1]).sort()).toEqual([...REMEMBERABLE_RULES].sort());
    // The offer is built from the structured pairs only: never the title or the body, which hold page text.
    const offer = confirm.match(/func rememberOffer\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(offer).toContain('guard !pairs.isEmpty, pairs.count <= REMEMBER_OFFER_MAX else { return nil }');
    expect(offer).toContain('guard let words = REMEMBER_RULE_WORDS[p.rule], rememberHostShown(p.host), p.host.utf8.count <= REMEMBER_OFFER_HOST_MAX else { return nil }');
    // The limits themselves, pinned here too: the Swift checks that run them only run on a Mac.
    for (const limit of ['let REMEMBER_OFFER_MAX = 3', 'let REMEMBER_BUTTON_HOST_MAX = 24', 'let REMEMBER_OFFER_HOST_MAX = 63']) expect(confirm).toContain(`\n${limit}\n`);
    const shown = confirm.match(/func rememberHostShown\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(shown).toContain('guard !bytes.isEmpty, bytes.count <= 253 else { return false }');
    for (const line of ['let letter = b >= 97 && b <= 122', 'let digit = b >= 48 && b <= 57', 'let mark = b == 46 || b == 45', 'if !(letter || digit || mark) { return false }']) expect(shown).toContain(`    ${line}\n`);
    expect(shown.match(/\breturn\b[^\n]*/g)).toEqual(['return false }', 'return false }', 'return true']);
    expect(confirm).toContain('  var rememberable: [RememberPair] = []\n');
    expect(offer).not.toMatch(/title|body|question/);
    // The push's pairs reach the question whole or not at all, and only a confirm push has them.
    expect(client).toContain('if type == "confirm" { rememberable = try? c.decodeIfPresent([RememberPair].self, forKey: .rememberable) }');
    expect(client).toContain('confirms.append(PendingConfirm(id: id, title: msg.title ?? "", body: msg.body ?? "", rememberable: msg.rememberable ?? [], source: msg.source))');
    // The card: Deny, Allow, then Always allow. One delay and one off switch cover all three; no key reaches any.
    const buttons = read('AskBox.swift').match(/struct ConfirmButtons: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const order = ['QuietButton("Deny", minWidth: 76) { answer(false) }', 'PrimaryButton("Allow", minWidth: 76) { answer(true) }', 'QuietButton(offer.button, action: always)'];
    expect(order.map((b) => buttons.indexOf(b)).every((at, i, all) => at > -1 && (i === 0 || at > all[i - 1]!))).toBe(true);
    expect(buttons).toContain('let offer = rememberOffer(question.rememberable)');
    expect(buttons.indexOf('if let offer = offer {')).toBeLessThan(buttons.indexOf(order[2]!));
    expect(buttons.match(/\.disabled\(/g)).toEqual(['.disabled(']);
    // The off switch closes the outer stack, after the Always allow row, so it covers all three buttons.
    const off = '\n    }\n    .disabled(!live || paletteOpen).opacity(live ? 1 : 0.5)\n    .task(id: wait) {\n';
    expect(buttons).toContain(off);
    expect(buttons.indexOf(off)).toBeGreaterThan(buttons.indexOf(order[2]!));
    // The delay: live only for the question and the count of palette closes the timer armed, and only the timer arms.
    expect(buttons).toContain('\n    let wait = "\\(paletteCloses) \\(question.id)"\n    let live = armed == wait\n');
    expect(buttons.match(/\barmed = [^\n]*/g)).toEqual(['armed = nil', 'armed = wait }']);
    expect(buttons).toContain('try? await Task.sleep(nanoseconds: 750_000_000)\n      if !Task.isCancelled { armed = wait }');
    // Nothing but the one button calls the click: no appear, exit, move or other hook.
    expect(buttons.match(/\balways\b/g)).toHaveLength(2);
    expect(buttons).toContain('  let always: () -> Void\n');
    expect(buttons.match(/\banswer\b/g)).toHaveLength(3);
    expect(buttons).not.toMatch(/\.on[A-Z]\w*\(|\.gesture\(|\.simultaneousGesture\(|\.highPriorityGesture\(/);
    expect(buttons.match(/\b\w*Button\(/g)).toEqual(['QuietButton(', 'PrimaryButton(', 'QuietButton(']);
    expect(buttons).not.toMatch(/keyboardShortcut|defaultAction|onKeyPress|onSubmit|focusable|FocusState/);
    expect(buttons.match(/\bText\((?!verbatim:)/g)).toBeNull();
    // Only the card's own button calls the click; Esc still only denies.
    expect(swift.filter((f) => /\banswerConfirmAlways\(/.test(read(f))).sort()).toEqual(['AppConfirm.swift', 'Components/ChatThread.swift']);
    const chat = read('Components/ChatThread.swift');
    expect(chat.match(/answerConfirmAlways\(/g)).toHaveLength(1);
    expect(chat).toContain('always: { model.answerConfirmAlways(q.id) }');
    expect(chat).toContain('ConfirmButtons(question: question, waiting: waiting, answer: answer, always: always)');
  });

  it('#547: around the Always allow button; the card adds no key, the off switch has no way round, and page text is not shown under it', () => {
    const confirm = read('AppConfirm.swift');
    const controls = read('Components/Controls.swift');
    const swift = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    // The card that holds the buttons only passes the click on: no button, key or hook of its own.
    const card = read('Components/ChatThread.swift').match(/struct ConfirmMessage: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(card.match(/\balways\b/g)).toHaveLength(3);
    expect(card).toContain('  let always: () -> Void\n');
    expect(card).toContain('ConfirmButtons(question: question, waiting: waiting, answer: answer, always: always)');
    expect(card.match(/\banswer\b/g)).toHaveLength(3);
    expect(card.match(/\b\w*Button\(/g)).toBeNull();
    expect(card).not.toMatch(/\.on[A-Z]\w*\(|Gesture|keyboardShortcut|defaultAction|onKeyPress|onSubmit|\.task\(/);
    expect(card).not.toMatch(/\.environment\(|isEnabled|allowsHitTesting/);
    // The two button kinds on the card take no key themselves.
    for (const kind of ['PrimaryButton', 'QuietButton']) {
      const view = controls.match(new RegExp(`struct ${kind}: View \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      expect(view, kind).toContain('Button(action: action) {');
      expect(view, kind).not.toMatch(/keyboardShortcut|defaultAction|onKeyPress|onSubmit|\.on[A-Z]\w*\(/);
    }
    // Nothing on the button row turns the off switch or the delay back on for one button.
    const buttons = read('AskBox.swift').match(/struct ConfirmButtons: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(buttons).not.toMatch(/\.environment\(|isEnabled|allowsHitTesting/);
    // What the card writes under the button: the fixed lead line, then the lines built from the pairs. Never the title or the body.
    expect([...buttons.matchAll(/\bText\(verbatim: (.*?)\)\.font\(/g)].map((m) => m[1])).toEqual(['"1 of \\(waiting)"', 'REMEMBER_LEAD', 'item.element']);
    expect(buttons.match(/\bText\(/g)).toHaveLength(3);
    expect(buttons).toContain('ForEach(Array(offer.lines.enumerated()), id: \\.offset) { item in');
    expect([...new Set(buttons.match(/\bquestion\.\w+/g))].sort()).toEqual(['question.id', 'question.rememberable']);
    expect(confirm).toContain('\nlet REMEMBER_LEAD = "Always allow means Stephen does this without asking next time:"\n');
    // Plain Allow and Deny cannot say always: one encoder sets it, and AppConfirm.swift builds no request by hand.
    expect(swift.filter((f) => /\balways: true\b/.test(read(f)))).toEqual(['AppProtocol.swift']);
    expect(read('AppProtocol.swift').match(/\balways: true\b/g)).toHaveLength(1);
    expect(confirm).not.toMatch(/AppRequest\(|\balways:/);
    expect(confirm.match(/AppRequest\.\w+\(/g)).toEqual(['AppRequest.confirmAnswer(', 'AppRequest.confirmAlwaysAllow(']);
    // A second push with the id of a waiting question does not replace it (its pairs stay as first sent).
    expect(client).toMatch(/case "confirm":\n\s+if let id = msg\.confirmId, !confirms\.contains\(where: \{ \$0\.id == id \}\) \{\n\s+confirms\.append\(PendingConfirm\(/);
    expect(client.match(/confirms\.append\(/g)).toHaveLength(1);
  });

  it('#547 PR 4b: the saved list in Settings; one file sends the list requests, and Remove all asks first', () => {
    const list = read('RememberedList.swift');
    const settings = read('SettingsPage.swift');
    const swift = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    expect(swift.length).toBeGreaterThan(10);
    // One file sends permissions.list and permissions.set (the encoders themselves are in AppProtocol.swift).
    expect(swift.filter((f) => /\.(permissionsList|permissionsSet)\(/.test(read(f)))).toEqual(['RememberedList.swift']);
    expect(list.match(/\.permissionsList\(/g)).toHaveLength(1);
    expect(list.match(/\.permissionsSet\(/g)).toHaveLength(2);
    // A pick: only for a row in the list now, one of the three choices, a choice that differs, one change at a time.
    const set = list.match(/func setRemembered\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(set).toContain('guard !rememberedBusy, REMEMBERED_CHOICES.contains(choice), let rows = remembered,');
    expect(set).toContain('let row = rows.first(where: { $0.host == host && $0.rule == rule }), row.choice != choice');
    expect(set.indexOf('else { return }')).toBeGreaterThan(-1);
    expect(set.indexOf('else { return }')).toBeLessThan(set.indexOf('request('));
    expect(list).toContain('let REMEMBERED_CHOICES = ["ask", "allow", "block"]');
    // Remove all can only remove: its one request says ask as a literal, and nothing is sent for an empty list.
    const remove = list.match(/private func removeRemembered\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(remove).toContain('request(AppRequest.permissionsSet(newId(), host: row.host, rule: row.rule, choice: "ask"))');
    expect(remove).toContain('if msg.type == "permissions", msg.rememberedRows != nil {');
    const removeAll = list.match(/func removeAllRemembered\(\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
    expect(removeAll).toContain('guard !rememberedBusy, let rows = remembered, !rows.isEmpty else { return }');
    expect(removeAll).not.toMatch(/request\(/);
    // The list state changes only in RememberedList.swift: rows only from a permissions answer, the line only fixed text.
    for (const f of swift.filter((x) => x !== 'RememberedList.swift')) expect(read(f), f).not.toMatch(/(?<!var )\b(remembered|rememberedNotice|rememberedBusy) = /);
    const answer = list.match(/private func rememberedAnswer\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(answer).toContain('if msg.type == "permissions", let rows = msg.rememberedRows {');
    expect(list.match(/\bremembered = [^\n]*/g)).toEqual(['remembered = rows', 'remembered = nil }']);
    expect(list.match(/\brememberedNotice = [^\n]*/g)).toEqual(['rememberedNotice = nil', 'rememberedNotice = rememberedProblemLine(msg.message, fallback)']);
    // Every refusal the listener can give has its own fixed line. The wire text only picks the line.
    for (const reason of Object.values(PERMISSION_MESSAGES)) expect(list, reason).toContain(`  "${reason}": "`);
    const problem = list.match(/func rememberedProblemLine\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(problem.match(/\breturn\b[^\n]*/g)).toEqual(['return line }', 'return fallback']);
    // A row is drawn only with the same plain words as the button, a site name that can be shown, and allow or block.
    const shown = list.match(/func rememberedShown\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(shown).toContain('guard let words = REMEMBER_RULE_WORDS[r.rule], rememberHostShown(r.host), r.host.utf8.count <= REMEMBER_OFFER_HOST_MAX,\n      r.choice == "allow" || r.choice == "block"\n    else {\n      hidden += 1\n      continue\n    }');
    // The section sits under the permission table and is read again when Settings opens or Stephen comes online.
    const pane = settings.match(/private struct PrivacySettingsPane: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(pane.indexOf('PermissionsSection(model: model)')).toBeGreaterThan(-1);
    expect(pane.indexOf('PermissionsSection(model: model)')).toBeLessThan(pane.indexOf('RememberedSection(model: model)'));
    expect(pane).toContain('.onChange(of: model.connection) { if $0 == .online { model.refreshRemembered() } }');
    expect(settings).toContain('model.refreshRemembered()  // Privacy and permissions: the saved Always allow and Always block choices');
    // Rows come from rememberedShown; the control offers Ask, Allow, Block and sends the pick for its own row.
    const section = settings.match(/private struct RememberedSection: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(section).toContain('let list = rememberedShown(all)');
    expect(section).toContain('ForEach(list.rows) { row in');
    expect(section).toContain('set: { model.setRemembered(host: row.host, rule: row.rule, choice: $0) }');
    expect([...section.matchAll(/\.tag\("([a-z]+)"\)/g)].map((m) => m[1])).toEqual(['ask', 'allow', 'block']);
    expect(section.match(/\bText\((?!verbatim:)/g)).toBeNull();
    // Remove all: the button only opens the question. Only the question's own button removes, and the source binds no key.
    expect(section).toContain('QuietButton("Remove all") { askRemoveAll = true }');
    expect(section).toContain('Button("Remove all", role: .destructive) { model.removeAllRemembered() }');
    expect(section).toContain('Button("Cancel", role: .cancel) {}');
    expect(section.match(/removeAllRemembered\(\)/g)).toHaveLength(1);
    expect(section).not.toMatch(/keyboardShortcut|defaultAction|onSubmit/);
    // Counted and in order: one question, opened in one place, and both controls are off while a change is on its way.
    expect(section.match(/\baskRemoveAll = [^\n]*/g)).toEqual(['askRemoveAll = false', 'askRemoveAll = true }']);
    expect(section.match(/\.alert\(/g)).toHaveLength(1);
    expect(section.match(/\.disabled\(model\.rememberedBusy\)/g)).toHaveLength(2);
    expect(section).toContain('.pickerStyle(.segmented).labelsHidden().frame(width: 200).disabled(model.rememberedBusy)');
    expect(section).toContain('QuietButton("Remove all") { askRemoveAll = true }\n            .disabled(model.rememberedBusy)\n            .alert("Remove all saved choices?", isPresented: $askRemoveAll) {\n');
    expect(section).not.toMatch(/\.on[A-Z]\w*\(|Gesture/);
    expect(swift.filter((f) => /\b(setRemembered|removeAllRemembered)\(/.test(read(f))).sort()).toEqual(['RememberedList.swift', 'SettingsPage.swift']);
    expect(settings.match(/\bsetRemembered\(/g)).toHaveLength(1);
    expect(settings.match(/\bremoveAllRemembered\(/g)).toHaveLength(1);
  });

  it('#547 PR 4b: the saved list, line by line; what a read, a pick and Remove all send, and what the section draws', () => {
    const list = read('RememberedList.swift');
    const settings = read('SettingsPage.swift');
    const swift = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    // The code lines of a block, trimmed. A line counts as a comment only when it is a comment to its end.
    const commentOnly = (l: string) => l.startsWith('//') || (/^(\/\*|\*)/.test(l) && (!l.includes('*/') || l.indexOf('*/') === l.length - 2));
    const code = (block: string) => block.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !commentOnly(l));
    // The requests. A read only reads. A pick sends its own site, rule and choice. Remove all sends ask, one row
    // at a time, and stops at the first answer that is not the list. A failed read clears the rows.
    const requests = list.match(/\nextension AppModel \{\n([\s\S]*?)\n\}\n/)?.[1] ?? '';
    expect(code(requests)).toEqual([
      'func refreshRemembered() {',
      'request(AppRequest.permissionsList(newId())) { [weak self] msg in',
      'self?.rememberedAnswer(msg, fallback: REMEMBERED_READ_FAILED, keepRows: false)',
      '}',
      '}',
      'func setRemembered(host: String, rule: String, choice: String) {',
      'guard !rememberedBusy, REMEMBERED_CHOICES.contains(choice), let rows = remembered,',
      'let row = rows.first(where: { $0.host == host && $0.rule == rule }), row.choice != choice',
      'else { return }',
      'rememberedBusy = true',
      'request(AppRequest.permissionsSet(newId(), host: host, rule: rule, choice: choice)) { [weak self] msg in',
      'self?.rememberedBusy = false',
      'self?.rememberedAnswer(msg, fallback: REMEMBERED_CHANGE_FAILED, keepRows: true)',
      '}',
      '}',
      'func removeAllRemembered() {',
      'guard !rememberedBusy, let rows = remembered, !rows.isEmpty else { return }',
      'rememberedBusy = true',
      'removeRemembered(rows)',
      '}',
      'private func removeRemembered(_ left: [RememberedRow]) {',
      'guard let row = left.first else {',
      'rememberedBusy = false',
      'return',
      '}',
      'request(AppRequest.permissionsSet(newId(), host: row.host, rule: row.rule, choice: "ask")) { [weak self] msg in',
      'guard let self = self else { return }',
      'self.rememberedAnswer(msg, fallback: REMEMBERED_CHANGE_FAILED, keepRows: true)',
      'if msg.type == "permissions", msg.rememberedRows != nil {',
      'self.removeRemembered(Array(left.dropFirst()))',
      '} else {',
      'self.rememberedBusy = false',
      '}',
      '}',
      '}',
      'private func rememberedAnswer(_ msg: AppMessage, fallback: String, keepRows: Bool) {',
      'if msg.type == "permissions", let rows = msg.rememberedRows {',
      'remembered = rows',
      'rememberedNotice = nil',
      '} else {',
      'if !keepRows { remembered = nil }',
      'rememberedNotice = rememberedProblemLine(msg.message, fallback)',
      '}',
      '}',
    ]);
    expect(list.match(/\bextension\b/g)).toHaveLength(1);
    expect(list.match(/\bsetRemembered\(/g)).toHaveLength(1);
    expect(list.match(/\bremoveAllRemembered\(/g)).toHaveLength(1);
    expect(list.match(/\bremoveRemembered\(/g)).toHaveLength(3);
    expect(list.match(/\brememberedAnswer\(/g)).toHaveLength(4);
    // The section. Every text is fixed or comes from rememberedShown; the raw rows are only counted.
    const section = settings.match(/private struct RememberedSection: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(code(section)).toEqual([
      '@Environment(\\.stephenTheme) var t',
      '@ObservedObject var model: AppModel',
      '@State private var askRemoveAll = false',
      'var body: some View {',
      'let all = model.remembered ?? []',
      'let list = rememberedShown(all)',
      'Section {',
      'if model.connection != .online {',
      'Note(REMEMBERED_OFFLINE)',
      '} else if model.remembered == nil {',
      'Note(model.rememberedNotice ?? REMEMBERED_READING)',
      '} else {',
      'if all.isEmpty { Note(REMEMBERED_EMPTY) }',
      'ForEach(list.rows) { row in',
      'FormRow(row.host, detail: row.detail) {',
      'Picker(row.label, selection: Binding(get: { row.choice }, set: { model.setRemembered(host: row.host, rule: row.rule, choice: $0) })) {',
      'Text(verbatim: "Ask").tag("ask")',
      'Text(verbatim: "Allow").tag("allow")',
      'Text(verbatim: "Block").tag("block")',
      '}',
      '.pickerStyle(.segmented).labelsHidden().frame(width: 200).disabled(model.rememberedBusy)',
      '}',
      '}',
      'if list.hidden > 0 { Note(rememberedHiddenLine(list.hidden)) }',
      'if let n = model.rememberedNotice { Text(verbatim: n).font(TypeScale.secondary).foregroundColor(t.bad) }',
      'if !all.isEmpty {',
      'QuietButton("Remove all") { askRemoveAll = true }',
      '.disabled(model.rememberedBusy)',
      '.alert("Remove all saved choices?", isPresented: $askRemoveAll) {',
      'Button("Remove all", role: .destructive) { model.removeAllRemembered() }',
      'Button("Cancel", role: .cancel) {}',
      '} message: {',
      'Text(verbatim: rememberedRemoveAllLine(all.count))',
      '}',
      '}',
      '}',
      '} header: {',
      'header("Things Stephen always allows or blocks").accessibilityAddTraits(.isHeader)',
      '} footer: {',
      'Note(REMEMBERED_FOOTER)',
      '}',
      '}',
    ]);
    // The fixed lines the section and the requests name.
    expect(list).toContain('let REMEMBERED_OFFLINE = "Start Stephen to see this list."');
    expect(list).toContain('let REMEMBERED_READING = "Reading the list."');
    expect(list).toContain('let REMEMBERED_EMPTY = "Nothing remembered yet. When Stephen asks and you click Always allow, it shows up here."');
    expect(list).toContain('let REMEMBERED_READ_FAILED = "Stephen could not read the saved list right now."');
    expect(list).toContain('let REMEMBERED_CHANGE_FAILED = "That change was not saved."');
    expect(list).toContain(
      'let REMEMBERED_FOOTER =\n  "Allow: Stephen does that step on that site without asking. Block: Stephen refuses it without asking. Ask removes the choice, so Stephen asks again."',
    );
    // No other file reaches into the rows: it may only read them whole.
    for (const f of swift.filter((x) => x !== 'RememberedList.swift')) expect(read(f), f).not.toMatch(/(?<![\/\w])remembered(\?|!)?\.\w/);
  });

  it('#576: "Browser Stephen uses" in Settings > Connected and the setup sheet, saved only by the picker click', () => {
    const settings = read('SettingsPage.swift');
    const sheet = read('OnboardingSheet.swift');
    expect(client).toContain('return AppRequest(id: id, type: "browser.set", browser: browser)');
    expect(settings).toContain('Picker("Browser Stephen uses", selection: Binding(get: { pending ?? (offline ? "" : saved) }, set: { pick($0) }))');
    // Offline or not loaded: nothing selected, no click, and the replay switch's sentence.
    expect(settings).toContain('let offline = model.connection != .online || model.configJSON == nil');
    expect(settings).toContain('.pickerStyle(.segmented).disabled(pending != nil || offline)');
    expect(settings).toContain('Text("Zen").tag("zen")');
    expect(settings).toContain('Text("Chrome").tag("chrome")');
    // The saved value in plain words; a failure replaces it with one sentence.
    expect(settings).toContain('problem ?? (offline ? "Start Stephen to change this." : "Stephen opens pages in \\(saved == "chrome" ? "Chrome" : "Zen"), unless you name another browser."))');
    expect(settings.match(/BrowserPicker\(model: model\)/g)).toHaveLength(1);
    expect(sheet).toContain('BrowserSetupStep(model: model)');
    expect(sheet).toContain('BrowserPicker(model: model)');
    // Only the picker sends it.
    expect([window, sheet].join('\n').match(/saveBrowser\(/g)).toHaveLength(1);
  });

  it('Settings > About > Speed (UI v4 step c: an accordion): sends latency.get and shows the report text verbatim', () => {
    expect(client).toContain('type: "latency.get"');
    expect(client).toContain('msg.type == "latency"');
    const settings = read('SettingsPage.swift');
    expect(settings).toContain('Accordion("Speed, last 7 days", key: "acc.settings.about.speed") { SpeedSection(control: control) }');
    expect(settings).toMatch(/struct SpeedSection[\s\S]*control\.latency \{ report = latencyText\(\$0\) \}/);
    expect(settings).toMatch(/struct SpeedSection[\s\S]*Text\(verbatim: report\)/);
  });

  it('Ask box usage lines: sends usage.get and decodes the P2 shape (PR #18) without importing it', () => {
    // {id,type:"usage",context:{percent,warn,tokens,window}|null,memory:{percent,warn,bytes,budget}}
    expect(client).toContain('type: "usage.get"');
    expect(client).toContain('msg.type == "usage"');
    // P2's UsageBar (percent is a rounded whole number in src/app/usage.ts).
    expect(client).toMatch(/struct UsageBar: Decodable[\s\S]*let percent: Int[\s\S]*let warn: Bool/);
    expect(client).toContain('decodeIfPresent(UsageBar.self, forKey: .context)');
    expect(client).toContain('decodeIfPresent(UsageBar.self, forKey: .memory)');
    const box = read('AskBox.swift');
    expect(box).toContain('if let m = model.usage?.context');
    // The ⋯ menu is a pop-up menu over the chat (2026-11-09); "almost full" is said in words, not color.
    expect(box).toMatch(/Menu \{[\s\S]*usageLine\("This chat"/);
    expect(box).toContain('", almost full"');
  });

  // R7: loading, error and empty in words. A failed read never reads as "Nothing saved yet", and never shows raw "error".
  it('Memory shows loading, error with Try again, and empty only after a good read', () => {
    const mem = read('MemoryPage.swift');
    expect(client).toContain('@Published private(set) var graphListOk: Bool? = nil');
    const refresh = client.slice(client.indexOf('func refreshMemoryPage()'), client.indexOf('refreshSuggestions()', client.indexOf('func refreshMemoryPage()')));
    expect(refresh).toContain('self.assign(\\.graphListOk, true)');
    expect(refresh).toContain('self.assign(\\.graphListOk, false)');
    expect(refresh).not.toContain('msg.message');
    // memory.list failing is not a raw notice either; a failed change still says why.
    expect(client).toContain('self.assign(\\.memoryNotice, plainFailure(msg.message, MEMORY_CHANGE_FAILED))');
    expect(mem).toContain('if nodes.isEmpty && model.graphListOk == nil {');
    expect(mem).toMatch(/graphListOk == false \{[\s\S]*MEMORY_LIST_FAILED[\s\S]*QuietButton\("Try again"[^\n]*model\.refreshMemoryPage\(\)/);
    expect(mem).toContain('let MEMORY_LIST_FAILED = "Couldn\'t load your memory right now."');
    // Both empty lines (graph and list) go through memoryEmptyLine; no other "Nothing saved yet".
    // The graph's local `nodes` is the filtered list, so its total must be the page's (#148).
    expect(mem).toContain('memoryEmptyLine(total: self.nodes.count, listOk: model.graphListOk, graph: true)');
    expect(mem).toContain('memoryEmptyLine(total: nodes.count, listOk: model.graphListOk, graph: false)');
    expect(mem.match(/"Nothing saved yet/g)).toHaveLength(2);
    const fn = mem.match(/func memoryEmptyLine\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).toContain('if total > 0 { return "Nothing matches." }');
    expect(fn).toContain('guard listOk == true else { return nil }');
  });

  // #148: Undo after Forget delays the send; it never re-adds (that would be a memory write that skips Keep).
  it('Forget is held for the Undo window, sent once after it, dropped on Undo', () => {
    const mem = read('MemoryPage.swift');
    expect(mem).toContain('let FORGET_UNDO_SECONDS = 5.0');
    // The page's only forget is the owner's Forget click, and it only holds the item.
    expect(mem.match(/model\.forgetMemory\(/g)).toHaveLength(1);
    expect(mem).toMatch(/QuietButton\("Forget", destructive: true\) \{\s*model\.forgetMemory\(n\)\s*selected = nil\s*\}/);
    expect(mem).toMatch(/Text\(verbatim: "Forgot \\\(h\.text\)"\)[\s\S]*QuietButton\("Undo"[^\n]*\{ model\.undoForget\(\) \}/);
    expect(mem).toContain('model.graphNodes.filter { $0.id != model.heldForget?.id }');
    expect(mem).toMatch(/\.id\(h\.id\)\s*\.onAppear \{ AccessibilityNotification\.Announcement\("Forgot \\\(h\.text\)\. Undo/);
    expect(mem.match(/model\.graphNodes/g)).toHaveLength(1);
    const body = (name: string) => client.slice(client.indexOf(`func ${name}(`), client.indexOf('\n  }\n', client.indexOf(`func ${name}(`)));
    const forget = body('forgetMemory');
    expect(forget).not.toContain('memoryForget');
    expect(forget).toMatch(/sendHeldForget\(\)[\s\S]*asyncAfter\(deadline: \.now\(\) \+ FORGET_UNDO_SECONDS/);
    const undo = body('undoForget');
    expect(undo).toContain('forgetTimer?.cancel()');
    expect(undo).not.toContain('memoryForget');
    expect(undo).not.toContain('memoryRequest');
    // Sent once: the timer and the slot are cleared before the request goes out.
    const send = body('sendHeldForget');
    expect(send).toMatch(/forgetTimer\?\.cancel\(\)\s*forgetTimer = nil\s*guard let n = heldForget else \{ return \}\s*assign\(\\\.heldForget, nil\)/);
    expect(send.match(/AppRequest\.memoryForget/g)).toHaveLength(1);
    expect(send).toContain('!self.graphNodes.contains(where: { $0.id == n.id })');
    expect(client.match(/AppRequest\.memoryForget/g)).toHaveLength(1);
    // Closing the window doesn't drop a held forget; the link closes once it is answered.
    expect(client).toContain('if users.isEmpty && heldForget == nil { link.close() }');
  });

  // R7: loading, error and empty in words. A failed list never reads as "Nothing yet", and never shows raw "error".
  it('Conversations shows loading, error with Refresh, and empty only after a good list', () => {
    const conv = read('ConversationsPage.swift');
    expect(client).toContain('@Published private(set) var historyListOk: Bool? = nil');
    const refresh = client.slice(client.indexOf('func refreshHistory('), client.indexOf('func loadOlderHistory('));
    expect(refresh).toContain('self.assign(\\.historyListOk, true)');
    expect(refresh).toContain('self.assign(\\.historyListOk, false)');
    expect(refresh).not.toContain('msg.message ?? "error"');
    // Clearing the history is a good empty list, not a failed one.
    const clear = client.slice(client.indexOf('func clearHistory()'), client.indexOf('var conversations: [Conversation]'));
    expect(clear).toContain('self.historyListOk = true');
    // Loading only before the first answer with no rows; error with Refresh (ADR-007: no "Try again" on this page, it
    // could read as re-running a command); empty only after a good list.
    expect(conv).toContain('if model.history.isEmpty && model.historyListOk == nil {');
    expect(conv).toMatch(/historyListOk == false \{[\s\S]*CONVERSATIONS_LIST_FAILED[\s\S]*QuietButton\("Refresh"[^\n]*model\.refreshHistory\(\)/);
    expect(conv).toMatch(/if model\.historyListOk == true \{\s*Text\(verbatim: CONVERSATIONS_EMPTY\)/);
    expect(conv).toContain('let CONVERSATIONS_LIST_FAILED = "Couldn\'t load your conversations right now."');
    expect(conv).not.toMatch(/if model\.history\.isEmpty \{\s*Text\(verbatim: CONVERSATIONS_EMPTY\)/);
  });

  // R7 follow-up: every other failed Conversations action says what failed in a plain sentence, never a raw "error".
  // The listener's own sentence ("This conversation changed. Open it again.") is kept; the rows stay.
  describe('Conversations failures in plain words', () => {
    const fnBody = (name: string) => client.match(new RegExp(`func ${name}\\([\\s\\S]*?\\n  \\}`))?.[0] ?? '';
    const conv = read('ConversationsPage.swift');
    it.each([
      ['editMessage', 'CONVERSATIONS_EDIT_FAILED', "Couldn't send your edit right now."],
      ['loadOlderHistory', 'CONVERSATIONS_OLDER_FAILED', "Couldn't load older conversations right now."],
      ['clearHistory', 'CONVERSATIONS_CLEAR_FAILED', "Couldn't clear your history right now."],
      ['deleteVersion', 'CONVERSATIONS_DELETE_FAILED', "Couldn't delete that version right now."],
      ['refreshAudit', 'RECENT_ACTIONS_FAILED', "Couldn't load recent actions right now."],
    ])('%s says %s, never raw "error"', (fn, name, text) => {
      const body = fnBody(fn);
      expect(body).toContain(`plainFailure(msg.message, ${name})`);
      expect(body).not.toContain('?? "error"');
      expect(body).not.toMatch(/Notice\s*=\s*msg\.message|Notice, msg\.message\)/);
      expect(conv).toContain(`let ${name} = "${text}"`);
    });
    it('the rows stay when load older or clear fails', () => {
      for (const fn of ['loadOlderHistory', 'clearHistory']) {
        const failed = fnBody(fn).split('} else {')[1] ?? '';
        expect(failed).toContain('plainFailure(');
        expect(failed).not.toMatch(/self\.history\s*=|historyListOk/);
      }
    });
    it('a failed edit says it in the chat bubble and the notice; busy keeps its own line', () => {
      const body = fnBody('editMessage');
      expect(body).toContain('if msg.message == "busy" {');
      expect(body).toMatch(/let m = plainFailure\(msg\.message, CONVERSATIONS_EDIT_FAILED\)\s*self\.addBubble\(\.problem, m, detail: ""\)\s*self\.historyNotice = m/);
    });
    it('a failed Home chat send says CHAT_SEND_FAILED, never raw "error"; busy keeps its own line', () => {
      const body = fnBody('sendChat');
      expect(body).toContain('if msg.message == "busy" {');
      expect(body).toContain('self.addBubble(.problem, plainFailure(msg.message, CHAT_SEND_FAILED), detail: "")');
      expect(body).not.toContain('?? "error"');
      expect(body).not.toMatch(/addBubble\(\.problem, (m|msg\.message)\b/);
      expect(client).toContain(`let CHAT_SEND_FAILED = "Couldn't send that right now."`);
    });
    // R7: the other pages too. No raw "error" fallback is left anywhere in AppClient.swift.
    it('AppClient.swift has no raw "error" fallback left', () => {
      expect(read('AppClient.swift')).not.toMatch(/\?\?\s*"error"/);
    });
    it.each([
      ['memoryRequest', 'MEMORY_CHANGE_FAILED', "Couldn't change your memory right now."],
      ['keepProposal', 'MEMORY_KEEP_FAILED', "Couldn't keep that memory right now."],
      ['takeSuggestions', 'MEMORY_SUGGESTIONS_FAILED', "Couldn't update your memory suggestions right now."],
      ['refreshSettings', 'SETTINGS_LOAD_FAILED', "Couldn't load your settings right now."],
      ['saveTalk', 'SETTINGS_SAVE_FAILED', "Couldn't save your settings right now."],
      ['saveModel', 'SETTINGS_SAVE_FAILED', "Couldn't save your settings right now."],
      ['saveReplay', 'SETTINGS_SAVE_FAILED', "Couldn't save your settings right now."],
      ['saveBrowser', 'BROWSER_SAVE_FAILED', "Couldn't save your browser choice right now."],
      ['deleteRecordings', 'RECORDINGS_DELETE_FAILED', "Couldn't delete your recordings right now."],
      ['refreshAccounts', 'ACCOUNTS_FAILED', "Couldn't check your accounts right now."],
      ['stopJob', 'JOBS_STOP_FAILED', "Couldn't stop that job right now."],
      ['editJob', 'JOBS_EDIT_FAILED', "Couldn't start the edited job right now."],
    ])('%s says %s, never raw "error"', (fn, name, text) => {
      const body = fnBody(fn);
      expect(body).toContain(`plainFailure(msg.message, ${name})`);
      expect(body).not.toMatch(/msg\.message \?\?/);
      expect(client).toContain(`let ${name} = "${text}"`);
    });
    it('plainFailure keeps only a sentence, else the fallback', () => {
      const fn = client.match(/func plainFailure\([\s\S]*?\n\}/)?.[0] ?? '';
      expect(fn).toContain('m.first?.isUppercase == true, m.hasSuffix(".") else { return fallback }');
    });
  });

  it('R10a-2 (#94): Try again re-sends only a typed bubble, by its source field, never its text or detail', () => {
    const chat = read('Components/ChatThread.swift');
    // The one guard: the last said bubble, and only when its source is .typed. No fallback to an older typed one.
    expect(chat).toContain(
      'guard let last = thread.last(where: { $0.kind == .said }), last.source == .typed else { return nil }',
    );
    const retry = chat.match(/func retryableText\([^)]*\) -> String\? \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(retry).not.toContain('detail');
    // retry() reaches sendChat only through that guard; it is the file's only sendChat.
    expect(chat).toContain('if let typed = retryableText(model.thread) { model.sendChat(typed) }');
    expect(chat.match(/sendChat\(/g)).toHaveLength(1);
    // The button exists only when the guard passes (nil retry, no button).
    expect(chat).toContain('retry: canRetry ? { retry() } : nil');
    expect(chat).toContain('let canRetry = retryableText(thread) != nil');
    expect(chat).toContain('if isLast, let retry = retry { QuietButton("Try again", action: retry) }');
  });

  it('R10a-2 siblings: spoken, wake word, phone, cli, unknown and stored bubbles are never typed; typed and edited ones are', () => {
    // Every .said bubble names its source. Typed paths (sendChat, editMessage) are .typed; nothing else is.
    const said = [...client.matchAll(/addBubble\(\.said, [^\n]*/g)].map((m) => m[0]);
    expect(said).toHaveLength(4);
    expect(said.filter((l) => l.endsWith('source: .typed)'))).toHaveLength(2);
    expect(said).toContain('addBubble(.said, text, detail: "", source: heardSource(msg.source))');
    // #548: an opened earlier chat's turns.
    expect(said).toContain('addBubble(.said, e.said, detail: "", source: .stored, entry: e)');
    // Heard sources map to their own case; unknown or missing maps to .other. No path returns .typed.
    const map = client.match(/func heardSource\(_ source: String\?\) -> ChatBubble\.Source \{([\s\S]*?)\n\}/)?.[1] ?? '';
    for (const [s, c] of [['voice-ptt', 'spoken'], ['voice-wake', 'wakeWord'], ['phone', 'phone'], ['cli', 'cli']]) {
      expect(map).toContain(`case "${s}": return .${c}`);
    }
    expect(map).toContain('default: return .other');
    expect(map).not.toContain('.typed');
    // The source is optional: Stephen's bubbles (reply, problem, info) are nil, which is never .typed.
    expect(client).toContain('var source: Source? = nil');
    expect(client).toContain('case typed, spoken, wakeWord, phone, cli');
  });

  describe('#548 rename: the name stays in the helper', () => {
    const fn = (src: string, name: string) => src.match(new RegExp(`func ${name}\\([\\s\\S]*?\\n  \\}`))?.[0] ?? '';

    it('no app.sock request carries a conversation name', () => {
      const proto = read('AppProtocol.swift');
      const request = proto.match(/struct AppRequest[\s\S]*?\n\}/)?.[0] ?? '';
      const fields = request.split('\n').filter((l) => /^\s*(var|let) /.test(l));
      expect(fields.length).toBeGreaterThan(3);
      for (const f of fields) expect(f).not.toMatch(/name/i);
      expect(proto).not.toMatch(/conversationNames|ConversationNames|namedConv/);
      // Every place the model touches names: none builds a request.
      for (const f of ['renameThread', 'clean', 'rename', 'copy']) expect(fn(client, f), f).not.toContain('AppRequest');
      expect(client).toMatch(/self\.names\.copy\(from: c\.from, to: new\)/);
    });

    it('Clear history clears the names, only after the listener said ok', () => {
      const ok = fn(client, 'clearHistory').split('} else {')[0];
      expect(ok).toContain('if msg.type == "ok"');
      expect(ok).toContain('self.names.clear()');
    });

    it('Esc puts the old name back; Return and a click elsewhere save; the title stays verbatim', () => {
      const main = read('MainWindow.swift');
      expect(main).toContain('.onExitCommand { nav.nameDraft = nil }');
      expect(main).toContain('.onSubmit { saveName() }');
      expect(main).toContain('if nav.nameDraft != nil { NSApp.keyWindow?.makeFirstResponder(nil) }');
      expect(main).toContain('nameBefore = model.nameForEditing');
      expect(main).toContain('.onChange(of: nameFocused) { focused in if !focused { saveName() } }');
      const save = fn(main, 'saveName');
      expect(save).toContain('guard let draft = nav.nameDraft else { return }');
      expect(save.indexOf('nav.nameDraft = nil')).toBeLessThan(save.indexOf('model.renameThread'));
      expect(main).toContain('Text(verbatim: title(online: online))');
      // Only an opened conversation (it has a conv) can be renamed.
      expect(fn(main, 'canRename')).toContain('model.namedConv != nil');
      expect(fn(client, 'openConversation')).toContain('namedConv = conv.isEmpty ? nil : conv');
    });
  });

  it('owner 2026-11-26: no source label under a said bubble ("From: F5" is gone), typed or spoken', () => {
    const chat = read('Components/ChatThread.swift');
    const said = chat.match(/case \.said:([\s\S]*?)case \.reply:/)?.[1] ?? '';
    expect(said).toContain('Text(verbatim: bubble.text)');
    expect(said).not.toContain('bubble.detail');
    expect(said).not.toContain('bubble.source');
    expect(said).toContain('.accessibilityLabel(Text(verbatim: "You: " + bubble.text))');
    expect(client).not.toContain('heardLabel');
    expect(client).not.toContain('From: F5');
  });

  it('U7, U31: the Allow card title is never cut, and spoken labels read page and model text as is', () => {
    const chat = read('Components/ChatThread.swift');
    expect(chat).not.toMatch(/\.accessibilityLabel\("[^\n]*\\\(/);
    const title = chat.split('\n').find((l) => l.includes('Text(verbatim: question.title)')) ?? '';
    expect(title).not.toBe('');
    expect(title).not.toContain('.lineLimit(');
  });

  it('R10a-5: Esc with a waiting question denies the first one (Ask box panel, Ask box view, main window Home)', () => {
    // One shared function: first question, approve false, nothing else.
    const deny = client.match(/func denyFirstConfirm\(\) -> Bool \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(deny).toContain('guard let q = confirms.first else { return false }');
    expect(deny).toContain('answerConfirm(q.id, approve: false)');
    expect(deny).not.toContain('approve: true');
    const box = read('AskBox.swift');
    // Panel path (cancelOperation -> onEscape): the question before the recording and close.
    const onEscape = box.match(/p\.onEscape = \{([\s\S]*?)\n    \}/)?.[1] ?? '';
    expect(onEscape.indexOf('if self.model.denyFirstConfirm() { return }')).toBeGreaterThan(-1);
    expect(onEscape.indexOf('denyFirstConfirm')).toBeLessThan(onEscape.indexOf('cancelTalk'));
    expect(onEscape.indexOf('denyFirstConfirm')).toBeLessThan(onEscape.indexOf('close()'));
    expect(box).toContain('override func cancelOperation(_ sender: Any?) { onEscape() }');
    // SwiftUI path: question, then recording, then running chat, then close.
    const esc = box.match(/private func escape\(_ mode: AskBoxMode\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    const order = ['model.denyFirstConfirm()', 'actions.micCancel()', 'model.stopChat()', 'actions.close()'].map((s) => esc.indexOf(s));
    expect(order.every((i) => i >= 0), esc).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The question card (Ask box and Home both show ChatThreadView): Esc is a key equivalent on it, so it works while
    // the text field has focus. It only denies, and it sits outside the delayed Allow/Deny buttons.
    const chat = read('Components/ChatThread.swift');
    expect(chat).toMatch(/if let q = model\.confirms\.first \{[\s\S]*?Button\(""\) \{ model\.denyFirstConfirm\(\) \}\.keyboardShortcut\(\.cancelAction\)/);
    expect(chat.match(/\.cancelAction/g)).toHaveLength(1);
    // Same thread view in both (UI v4 step b adds navigation-only links after the model: ChatLinks).
    expect(read('HomeView.swift')).toMatch(/ChatThreadView\(model: model(, links: ChatLinks\(|\))/);
    expect(box).toMatch(/ChatThreadView\(model: model(, links: ChatLinks\(|\))/);
    // Nothing on the keyboard approves: Allow is only a click.
    for (const src of [chat, box, read('HomeView.swift')]) expect(src).not.toMatch(/approve: true|answer\(true\)[^\n]*keyboardShortcut/);
  });

  it('#88: Return in the ask field sends or adds a line, never answers a waiting question', () => {
    const controls = read('Components/Controls.swift');
    const field = controls.match(/struct AskField: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(field).toContain('axis: .vertical).lineLimit(1...5)');
    // Shift+Return: a new line in the field. Plain Return: falls through to onSubmit.
    expect(field).toMatch(/onKeyPress\(keys: \[\.return\][\s\S]*?modifiers\.contains\(\.shift\) else \{ return \.ignored \}[\s\S]*?insertNewlineIgnoringFieldEditor/);
    expect(field).toContain('.onSubmit(onSubmit)');
    expect(field).not.toMatch(/confirm|approve|answer|Allow/i);
    // What Return calls in the Ask box and on Home only sends the draft, or (box, while listening) ends listening.
    for (const file of ['AskBox.swift', 'HomeView.swift']) {
      const src = read(file);
      expect(src).toMatch(/AskField\([^)]*onSubmit: (listening \? \{ if box\.micHeld \{ actions\.stop\(\) \} \} : )?send\)/);
      const send = src.match(/private func send\(\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
      expect(send.trim()).toMatch(/^if model\.sendChat\((box\.)?draft\) \{ (box\.)?draft = "" \}/);
    }
  });

  it('#144: offline view uses the theme, says it in words, and has Start in the window and the Ask box', () => {
    const offline = read('AppWindow.swift').match(/struct OfflineView: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(offline).toContain('@Environment(\\.stephenTheme) var t');
    expect(offline).not.toMatch(/foregroundColor\(\.secondary\)|\.title3|`|Button\("Retry"\)/);
    expect(offline).toContain('case .stopped: return WORD_NOT_LISTENING');
    expect(offline).toContain('PrimaryButton("Start") { problem = nil; control.start { problem = $0 } }');
    expect(offline).toMatch(/DisclosureGroup \{[\s\S]*?model\.offlineReason|offlineReason[\s\S]*?DisclosureGroup/);
    // Settings keeps Appearance while offline.
    expect(window).toMatch(/if model\.connection != \.online \{\s*if nav\.page == \.settings \{[\s\S]*?AppearanceSettings\(\)/);
    // The Ask box: the same Start, StephenControl.start.
    const box = read('AskBox.swift');
    expect(box).toContain('PrimaryButton("Start") { box.startProblem = nil; actions.start { box.startProblem = $0 } }');
    expect(box).toContain('start: { [weak self] done in self?.control.start(done) }');
  });

  it('#777: the offline view is one centered column, and closed Details centers under the message', () => {
    const offline = read('AppWindow.swift').match(/struct OfflineView: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    // The column caps the whole stack, so the gave-up and problem lines wrap to the same width as Details.
    expect(offline).toMatch(/\n    \}\n(\s*\/\/.*\n)*    \.frame\(maxWidth: 420\)\n    \.padding\(Space\.xl\)/);
    expect(offline.match(/maxWidth: 420/g)).toHaveLength(1);
    expect(offline).toContain('DisclosureGroup(isExpanded: $detailsOpen) {');
    expect(offline).toContain('.fixedSize(horizontal: !detailsOpen, vertical: false)');
  });

  it('#138: a waiting question shows a banner on every page that only opens the card, and a badge on Home', () => {
    const main = read('MainWindow.swift');
    // Above the page switch, so every page (and the offline view) gets it.
    expect(main).toMatch(/if !model\.confirms\.isEmpty \{ questionBanner \}\s*detail\.frame/);
    const banner = main.match(/private var questionBanner: some View \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(banner).toContain('"Stephen is waiting for your OK"');
    // Safety: the one action opens the Ask box. No Allow, no answer, no keyboard shortcut, no third-party text.
    expect(banner.match(/\{ [^{}]*\(\) \}/g)).toEqual(['{ actions.ask() }']);
    expect(banner).not.toMatch(/Allow|approve|answer|denyFirstConfirm|keyboardShortcut|onSubmit|\.prompt|\.text\b|\.title\b/);
    // Badge: Home's row counts the waiting questions; the sidebar row says it in words for VoiceOver.
    expect(main).toContain('badge: p == .home ? model.confirms.count : 0');
    expect(read('Components/Sidebar.swift')).toContain('"1 question waiting"');
    // The dead Home branch is gone (a waiting question makes the chat non-empty, so the line never showed).
    expect(read('HomeView.swift')).not.toContain('"Answer"');
  });

  it('#147: Cmd+comma opens Settings on the last pane, one large title, captions over the choices', () => {
    const settings = read('SettingsPage.swift');
    expect(settings).toContain('@AppStorage("settingsPane") private var item: SettingsItem = .voice');
    // The toolbar and the palette read the same key, so all three agree on the pane.
    for (const f of ['MainWindow.swift', 'Palette.swift']) expect(read(f)).toContain('@AppStorage("settingsPane") private var pane: SettingsItem = .voice');
    // A pane stored before step c opens its new home (not the default).
    const init = settings.match(/init\?\(rawValue: String\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(init).toContain('case "connected", "phone", "accounts", "browsers": self = .connected');
    expect(init).toContain('case "voice", "talk", "wake": self = .voice');
    expect(init).toContain('case "about", "speed": self = .about');
    for (const c of ['aboutYou', 'privacy', 'routines', 'model', 'appearance']) expect(init).toContain(`case "${c}": self = .${c}`);
    expect(init).toContain('default: return nil');
    // UI v4 step c: the sub-list's labels are its group names (You, Stephen, App), not a second "Settings".
    expect(settings).toContain('Text(verbatim: g.title).sectionLabelStyle(t)');
    expect(settings).not.toContain('Text(verbatim: "Settings")');
    expect(settings).not.toMatch(/"Settings"\)\.font\(TypeScale\.pageTitle\)/);
    // #189: the choices are system Pickers with the label above them (Caption), segmented for 2 to 3, menu for more.
    for (const label of ['Length', 'Tone']) {
      expect(settings).toMatch(new RegExp(`Caption\\("${label}"\\)[\\s\\S]*?Picker\\("${label}", selection: bind[^\\n]*\\n[\\s\\S]*?\\.pickerStyle\\(\\.segmented\\)`));
    }
    for (const label of ['Model', 'Effort']) {
      expect(settings).toMatch(new RegExp(`Caption\\("${label}"\\)[\\s\\S]*?Picker\\("${label}", selection:[\\s\\S]*?\\.pickerStyle\\(\\.menu\\)`));
    }
    expect(settings).not.toContain('Segmented(');
    expect(settings).toContain('private struct Caption: View');
    const app = read('AppWindow.swift');
    expect(app).toContain('NSMenuItem(title: "Settings…", action: #selector(settingsClicked(_:)), keyEquivalent: ",")');
    expect(app).toContain('@objc func settingsClicked(_ sender: Any?) { show(page: .settings) }');
    // ⌘, only opens Settings: nothing on that path picks a pane, so the last one used shows (#147).
    expect(app).not.toMatch(/settingsClicked[^\n]*(selectSettingsPane|settingsPane)/);
    expect(settings.match(/selectSettingsPane\(/g)).toHaveLength(1);  // only its definition
  });

  it('#145 (now part): job and voice rows are real buttons; small controls have 24 pt targets', () => {
    const jobs = read('JobsPage.swift'), lists = read('Components/Lists.swift');
    // Tab (Full Keyboard Access) reaches buttons, not tap gestures.
    for (const src of [jobs, lists]) expect(src).not.toContain('onTapGesture');
    expect(jobs).toContain('Button(action: toggle) {');
    expect(jobs).toMatch(/Image\(systemName: "chevron\.right"\)[\s\S]*?frame\(width: 24, height: 24\)/);
    expect(lists).toContain('Button(action: onSelect) {');
    expect(lists).toMatch(/"play\.circle"[\s\S]*?frame\(width: 24, height: 24\)/);
    expect(read('Components/Controls.swift')).toMatch(/Image\(systemName: listening \? "stop\.fill" : "mic"\)[^\n]*\n\s*\.frame\(width: 24, height: 24\)/);
    expect(read('Components/ChatThread.swift')).toContain('.foregroundColor(t.ink2).frame(minHeight: 24)');
    const memory = read('MemoryPage.swift');
    // The ⋯ menu and the Related links (the "‹ Personal" back link, the third one, went in UI v4 step d).
    expect(memory).toContain('.menuStyle(.borderlessButton).fixedSize().frame(minWidth: 24, minHeight: 24)');
    expect(memory).toMatch(/Text\(verbatim: r\.text\)[^\n]*\n\s*\.frame\(minHeight: 24\)/);
  });

  it('#545: one mic button turns into Stop while listening, in the Ask box and on Home', () => {
    const controls = read('Components/Controls.swift'), box = read('AskBox.swift'), home = read('HomeView.swift');
    // The icon changes in place, animated only without Reduce Motion, and VoiceOver names what a click does.
    expect(controls).toMatch(/\.contentTransition\(\.symbolEffect\(\.replace\)\)\s*\.stephenAnimation\(value: listening\)/);
    expect(controls).toContain('.accessibilityLabel(listening ? "Stop listening" : "Start listening")');
    // The box keeps one field in both modes. Stop ends listening; Return ends only the box's own press (stop() runs in activity/main.swift).
    expect(box).toContain('case .chat, .listening:');
    expect(box).toContain('onMic: listening ? actions.stop : actions.micDown, listening: listening,');
    expect(box).toContain('onSubmit: listening ? { if box.micHeld { actions.stop() } } : send)');
    expect(box).not.toContain('Activate to send');
    // Home's mic shows Stop while recording, and its click then stops even when F5 started the recording.
    expect(home).toContain('onMic: actions.talk, listening: model.state == "recording"');
    expect(box).toContain('if box.micHeld || model.state == "recording" { return stop() }');
    // #623: the listener's state reaches the box, and its end of a press goes the press_over way (never a key-up or Esc).
    expect(box).toContain('stateWatch = model.$state.sink { [weak self] s in MainActor.assumeIsolated { self?.listenerState(s) } }');
    expect(read('main.swift')).toContain('box.pressOver = { core.handle(.pressOver) }');
  });

  it('#587, #190: Conversations, Jobs and Memory draw their rows with the one shared list row', () => {
    const lists = read('Components/Lists.swift'), memory = read('MemoryPage.swift');
    const conv = read('ConversationsPage.swift').match(/struct ConversationRow: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const row = lists.match(/struct GroupedRow<Trailing: View>: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const text = lists.match(/struct ListRowText: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(row).toContain('.padding(.horizontal, Space.l).padding(.vertical, Space.m)');
    expect(row).toContain('HStack(alignment: .top, spacing: Space.m)');
    expect(row).toContain('ListRowText(eyebrow: eyebrow, title: title, details: detail.map { [$0] } ?? [])');
    expect(row).toContain('if let s = status { StatusPill(s.word, kind: s.kind) }');
    expect(row).toContain('.accessibilityElement(children: .combine)');
    // Stored text: every line of the row is verbatim; the title wraps to two lines.
    expect(text).toMatch(/Text\(verbatim: title\)[^\n]*\.lineLimit\(titleLines\)\s*\.fixedSize\(horizontal: false, vertical: true\)/);
    for (const v of ['e', 'd']) expect(text).toContain(`Text(verbatim: ${v})`);
    expect(text).not.toMatch(/Text\((?!verbatim:)/);
    // Conversations and Jobs use the same row; no row of their own.
    expect(conv).toContain('GroupedRow(name, eyebrow: eyebrow, status: status, first: first)');
    expect(conv).not.toMatch(/Text\((?!verbatim:)|\.padding\(/);
    expect(read('JobsPage.swift')).toContain('ListRowText(title: job.task, details: [facts, jobVersionText(job) ?? ""], titleLines: expanded ? nil : 2)');
    // The list draws memory text only through that row; no row of its own.
    const list = memory.match(/private var list: some View \{([\s\S]*?)\n  \}\n/)?.[1] ?? '';
    expect(list).toContain('GroupedRow(n.text, eyebrow: n.new ? nil : sourceLine(n), detail:');
    expect(list).toMatch(/\.buttonStyle\(\.plain\)\s*\.help\(n\.text\)/);
    expect(list).not.toMatch(/Text\((?!verbatim:)/);
    expect(list).not.toMatch(/RoundedRectangle|\.padding\(/);
  });

  // Any write to the questions list: =, +=, subscript, or a mutating method. Any confirm.answer request, with or
  // without the AppRequest. prefix.
  const CONFIRMS_WRITE = /\bconfirms\s*(=[^=]|\+=|\[|\.(append|insert|remove\w*|popLast|swapAt|sort|reverse|shuffle)\b)/;
  const CONFIRM_ANSWER = /\.confirmAnswer\(/;

  it('the confirm guard catches each kind of write it is meant to catch', () => {
    for (const bad of [
      'model.confirms = []', 'confirms += [q]', 'confirms[0] = q', 'confirms.swapAt(0, 1)', 'confirms.append(q)',
      'confirms.removeAll { _ in true }', 'confirms.removeFirst()',
    ]) expect(bad, bad).toMatch(CONFIRMS_WRITE);
    for (const ok of ['if confirms == [] {}', 'confirms.isEmpty', 'confirms.first', 'confirms.count']) expect(ok, ok).not.toMatch(CONFIRMS_WRITE);
    for (const bad of ['request(AppRequest.confirmAnswer(id, confirmId: c, approve: true))', 'model.request(.confirmAnswer(a, confirmId: b, approve: true))'])
      expect(bad, bad).toMatch(CONFIRM_ANSWER);
  });

  it('AppClient split: Allow / Deny live in AppConfirm.swift, and only the model and that file change the questions', () => {
    const confirm = read('AppConfirm.swift');
    expect(confirm).toContain('func answerConfirm(_ confirmId: String, approve: Bool) {');
    expect(confirm).toContain('func denyFirstConfirm() -> Bool {');
    // confirms is no longer private(set) (the extension needs it), so check the writers by hand: no other helper file
    // assigns it or changes it in place, and only AppConfirm.swift sends confirm.answer.
    const others = readdirSync(helperSourceDir(), { recursive: true }).map(String)
      .filter((f) => f.endsWith('.swift') && f !== 'AppClient.swift' && f !== 'AppConfirm.swift');
    expect(others.length).toBeGreaterThan(10);
    for (const f of others) {
      const src = read(f);
      expect(src, f).not.toMatch(CONFIRMS_WRITE);
      expect(src, f).not.toMatch(CONFIRM_ANSWER);
    }
    expect(read('AppClient.swift')).not.toMatch(CONFIRM_ANSWER);
  });

  it('untrusted text is never rendered as Markdown: every Text(...) with a non-literal is Text(verbatim:)', () => {
    for (const src of [window, client, read('AskBox.swift'), read('Components/ChatThread.swift')]) {
      const bad = src.match(/\bText\((?!verbatim:|")[^)]*\)/g) ?? [];
      expect(bad).toEqual([]);
    }
  });

  it('Personal is gone (UI v4): its parts (personal.summary, accounts) are read-only Settings panes; Home sends only from Send', () => {
    expect(window).not.toContain('PersonalView');
    const settings = read('SettingsPage.swift');
    expect(settings).toContain('model.refreshPersonal()');
    expect(settings).toContain('case .aboutYou: AboutYouSettingsPane(model: model)');
    expect(settings).toContain('case .routines: RoutinesSettingsPane(model: model)');
    expect(settings).toContain('case .connected: ConnectedSettingsPane(model: model, control: control)');
    expect(settings).toMatch(/struct PrivacySettingsPane[\s\S]*?PermissionsSection\(model: model\)/);
    expect(client).toContain('AppRequest.personalSummary(newId())');
    expect(client).toContain('if type == "personal" { personal = try? PersonalSummary(from: decoder) }');
    // View only: the moved parts never write.
    const moved = settings.slice(settings.indexOf('// MARK: From Personal'));
    expect(moved.length).toBeGreaterThan(100);
    expect(moved).not.toMatch(/model\.(add|update|clear|forget|stop|send|save|delete)\w*\(/);
    expect(moved).toContain('PermissionTable(');
    expect(window).toContain('model.refreshAccounts()');
    // Home sends only from its composer's Send.
    const home = read('HomeView.swift');
    expect(home).not.toContain('APP_TODAY_PROMPT');
    expect(home.match(/sendChat\(/g)).toHaveLength(1);
    expect(home).toContain('if model.sendChat(draft) { draft = "" }');
    expect(client).toContain('AppRequest.accountsStatus(newId())');
    // Only system colours.
    expect(window).not.toMatch(/Color\((red|green|blue|white|black):/);
  });

  it('Memory page (UI-V4-IA-PLAN 6.3): intro, graph, list alternative, inspector, proposals, Tell Stephen', () => {
    const page = read('MemoryPage.swift');
    expect(window).toContain('case .memory: MemoryPage(model: model)');
    // #202 C8: only opening the page, Try again and Refresh load it from here. A change loads it when it is answered.
    expect(page.match(/^.*model\.refreshMemoryPage\(\).*$/gm)?.map((l) => l.trim())).toEqual([
      'QuietButton("Try again", symbol: "arrow.clockwise") { model.refreshMemoryPage() }',
      '.onAppear { model.refreshMemoryPage() }',
      'Button("Refresh") { model.refreshMemoryPage() }',
    ]);
    expect(page).toContain('Text(verbatim: "Things Stephen remembers about you. It only saves what you tell it or keep.")');
    // Keep and Skip happen only on a click; Tell Stephen only proposes. The page never calls memory.add.
    expect(page).not.toContain('addMemory');
    // No Swift file can build a memory.add request (the listener no longer has it either): fewer memory write paths.
    for (const f of HELPER_SOURCES) expect(read(f)).not.toContain('"memory.add"');
    expect(page).toContain('model.proposeMemory(text)');
    expect(page).toMatch(/PrimaryButton\("Keep"\) \{ model\.keepProposal\(/);
    expect(page).toContain('model.skipProposal(');
    // Search (⌘F), the usage chip only over 80% (R10: no usage line in the ⋯ menu), ⋯ with Forget all….
    expect(page).toContain('if let u = model.memoryUsage, u.warn');
    expect(page).not.toContain('% of 8 KB per chat")');
    expect(page).toContain('Button("Forget all…") { confirmClear = true }');
    expect(page).toContain('.keyboardShortcut("f", modifiers: .command)');
    expect(page).toContain('Segmented("Show memory as"');
    expect(page).toContain('.accessibilityLabel(nodeLabel(n))');
    // Third-party proposals say so.
    expect(page).toContain('third-party text');
    expect(client).toContain('func originLabel(_ origin: String) -> String');
    expect(client).toContain('if let o = item.origin');
  });

  it('Memory step d [DEV REVIEW]: New from your chats comes first, verbatim, Keep/Edit/Skip only on a click', () => {
    const page = read('MemoryPage.swift');
    const body = page.match(/struct MemoryPage: View \{[\s\S]*?\n  var body: some View \{([\s\S]*?)\n  \}\n/)?.[1] ?? '';
    const order = ['if !model.suggestions.isEmpty { proposals }', 'header', 'chips', 'Segmented("Show memory as"', 'graphOrList', 'tellBox', 'aboutMemory'];
    const at = order.map((s) => body.indexOf(s));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    // Selected beside the graph (wide) or under it (narrow, #148).
    expect(body).toMatch(/ViewThatFits\(in: \.horizontal\) \{\s*HStack[\s\S]*?graphOrList\s*inspector[\s\S]*?VStack[\s\S]*?graphOrList\s*inspector/);
    const block = page.slice(page.indexOf('  private var proposals: some View {'), page.indexOf('  // MARK: about'));
    expect(block).toContain('Text(verbatim: p.text)');
    expect(block).toContain('" · third-party text, check it"');
    // #551 item 3: "From your chats" repeats the heading; any other origin and third-party text are still named.
    expect(block).toContain('if p.origin != "chat" || p.untrusted {');
    expect(block).toMatch(/PrimaryButton\("Keep"\) \{ model\.keepProposal\(p\.id\) \}/);
    expect(block).toContain('QuietButton("Edit")');
    expect(block).toContain('QuietButton("Skip") { model.skipProposal(p.id) }');
    // Nothing saves on its own: no Return, appear or timer path in the block.
    expect(block).not.toMatch(/onSubmit|onAppear|\.task|onChange|onReceive/);
    // The inspector's edit field: Return never keeps a suggestion (n.new); Keep stays a click.
    const mem = read('MemoryPage.swift');
    expect(mem).toContain('.onSubmit { if !n.new { saveEdit(n) } }');
    expect(mem.match(/\.onSubmit/g)).toHaveLength(1);
    // Keep on an empty edit says so and keeps the field open; it never closes silently.
    const keepEdited = mem.match(/private func keepEdited\(_ p: MemoryProposal\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(keepEdited).toContain('if text.isEmpty { emptyNote = "Empty, nothing kept."; return }');
    expect(keepEdited.indexOf('if text.isEmpty')).toBeLessThan(keepEdited.indexOf('editingProposal = nil'));
    expect(block).toContain('if let e = emptyNote { Text(verbatim: e)');
    // The old place under the graph is gone: one proposals block, no "Nothing new" row.
    expect(page.match(/GroupedList\("New from your chats"\)/g)).toHaveLength(1);
    expect(page).not.toContain('"Nothing new"');
    // About memory: closed accordion with what counts toward the 8 KB.
    expect(page).toContain('Accordion("About memory", key: "acc.memory.about")');
    expect(page).toMatch(/Accordion\("About memory"[\s\S]*?up to 8 KB/);
  });

  it('Personal routes are gone (UI v4 step d, [DEV REVIEW]): no back link, no Page.personal, Esc stays on Memory', () => {
    const all = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift')).map(read).join('\n');
    expect(all).not.toMatch(/[\s(=,\[]\.personal\b/);  // a page value; model.personal (Settings data) stays
    expect(all).not.toContain('‹ Personal');
    expect(all).not.toContain('Back to Personal');
    const main = read('MainWindow.swift');
    expect(main).toContain('case home, conversations, activity, jobs, memory, settings\n');
    const page = read('MemoryPage.swift');
    expect(page).not.toContain('nav.');
    expect(page).toContain('.onExitCommand { editing = false; editingProposal = nil }');
    // An old stored "personal" page can't route anywhere: the window stores no page, and any future restore must fall
    // back with `Page(rawValue:) ?? .<page>`.
    expect(all).not.toMatch(/@AppStorage\("(page|lastPage|windowPage)"\)/);
    for (const m of all.matchAll(/Page\(rawValue:[^\n]*/g)) expect(m[0]).toMatch(/\?\? \.\w+/);
  });

  it('Jobs page is wired to the protocol, shows job text verbatim', () => {
    const jobs = read('JobsPage.swift');
    expect(window).toContain('case .jobs: JobsView(model: model)');
    expect(jobs).toContain('model.refreshJobs()');
    expect(jobs).toContain('model.stopJob(');
    expect(client).toContain('AppRequest.jobsList(newId())');
    expect(client).toContain('AppRequest.jobsStop(newId(), jobId:');
    expect(jobs).toContain('NSWorkspace.shared.activateFileViewerSelecting');
    // Refresh on appear, then every 5 s only while a job runs (#202): no always-on timer.
    expect(jobs).not.toContain('Timer.publish');
    expect(jobs).toContain('.task(id: !running.isEmpty)');
    expect(jobs).toMatch(/while !Task\.isCancelled && model\.jobs\.contains\(where: \{ \$0\.isRunning \}\)/);
    expect(jobs).toContain('Task.sleep(nanoseconds: 5_000_000_000)');
    // Stop only for a job that has not ended; status is a word (not color alone).
    expect(jobs).toMatch(/if job\.isRunning \{ QuietButton\("Stop"/);
    // Facts line: "Started 2:10 PM · 3 min · $0.12 spent".
    expect(jobs).toContain('parts.append("Started " + ');
    expect(jobs).toContain('return parts.joined(separator: " · ")');
  });

  // R7d: loading, error and empty in words. A failed list never reads as "No jobs yet", and never shows raw "error".
  it('Jobs page shows loading, error with Try again, and empty only after a good list', () => {
    const jobs = read('JobsPage.swift');
    expect(client).toContain('@Published private(set) var jobsListOk: Bool? = nil');
    const refresh = client.slice(client.indexOf('func refreshJobs()'), client.indexOf('func refreshPersonal()'));
    expect(refresh).toContain('self.assign(\\.jobsListOk, true)');
    expect(refresh).toContain('self.assign(\\.jobsListOk, false)');
    expect(refresh).not.toContain('msg.message ?? "error"');
    expect(jobs).toContain('switch model.jobsListOk');
    expect(jobs).toMatch(/case nil:[\s\S]*JOBS_LOADING[\s\S]*case false\?:[\s\S]*JOBS_LIST_FAILED[\s\S]*QuietButton\("Try again"[\s\S]*model\.refreshJobs\(\)[\s\S]*case true\?:[\s\S]*JOBS_EMPTY/);
    expect(jobs).toContain('let JOBS_LIST_FAILED = "Couldn\'t load your jobs right now."');
    // Activity lists jobs too: a failed list is said there as well, never silent.
    expect(read('ActivityPage.swift')).toContain('model.jobsListOk == false ? JOBS_LIST_FAILED : nil');
  });

  // ADR-010 Edit request ([DEV REVIEW]): hidden while queued or running (Stop alone then), the editor only sends the text,
  // the listener shows the job dialog; "Version N of M"; all verbatim; the palette never reaches it.
  it('ADR-010 Jobs: Edit request button, the editor, the version label, Text(verbatim:), not in the palette', () => {
    const jobs = read('JobsPage.swift');
    const item = jobs.match(/private struct JobItem: View \{([\s\S]*?)\n\}\n/)?.[1] ?? '';
    expect(item.length).toBeGreaterThan(1000);
    expect(item.match(/QuietButton\("Edit request"/g)).toHaveLength(1);
    expect(item).toMatch(/if job\.isRunning \{ QuietButton\("Stop"[^\n]*\n(\s*\/\/[^\n]*\n)?\s*else \{\s*QuietButton\("Edit request", symbol: "pencil"\) \{ draft = job\.request; editing = true \}/);
    expect(jobs).not.toContain('JOB_EDIT_STOP_FIRST');
    expect(item).toContain('if editing && !job.isRunning { editor }');
    // The editor: prefilled with the old request; Continue (off while running or empty) and Cancel; it only sends.
    expect(item).toMatch(/TextField\("Edit the request", text: \$draft\)/);
    expect(item).toMatch(/QuietButton\("Continue", symbol: "arrow\.right"\) \{ sendDraft\(\) \}\s*\.disabled\(job\.isRunning \|\|/);
    expect(item).toContain('QuietButton("Cancel") { editing = false }');
    expect(item).toMatch(/private func sendDraft\(\) \{\s*guard !job\.isRunning, [^\n]*\n\s*edit\(draft\)\s*editing = false\s*\}/);
    expect(item).toContain('nothing starts until you allow it');
    // Wired once: the row's edit goes to model.editJob, which sends jobs.edit with the control timeout (the dialog).
    expect(jobs.match(/model\.editJob\(/g)).toHaveLength(1);
    expect(jobs).toContain('edit: { model.editJob(job.id, request: $0) })');
    const all = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    const uses = (re: RegExp) => all.flatMap((f) => (read(f).match(re) ?? []).map(() => f));
    expect(uses(/"jobs\.edit"/g)).toEqual(['AppProtocol.swift']);
    expect(uses(/AppRequest\.jobsEdit\(/g)).toEqual(['AppClient.swift']);
    expect(uses(/\beditJob\(/g).sort()).toEqual(['AppClient.swift', 'JobsPage.swift']);
    expect(client).toContain('request(AppRequest.jobsEdit(newId(), jobId: jobId, text: text), timeout: APP_CONTROL_TIMEOUT_SECONDS)');
    // The edited request is capped as the listener caps it (EDIT_REQUEST_MAX), with a counter; Continue is off over it.
    expect(jobs).toContain(`let JOB_EDIT_MAX = ${EDIT_REQUEST_MAX}\n`);
    expect(item).toContain('Text(verbatim: "\\(jobEditCount(draft)) of \\(JOB_EDIT_MAX) characters")');
    expect(item).toMatch(/QuietButton\("Continue"[^\n]*\n\s*\.disabled\([^\n]*\|\| jobEditCount\(draft\) > JOB_EDIT_MAX\)/);
    expect(item).toMatch(/guard [^\n]*jobEditCount\(draft\) <= JOB_EDIT_MAX else \{ return \}/);
    // The real id (an edited job's -v<N>) shows only once the job started: the started line and the open row.
    expect(client).toContain('if msg.type == "job", let row = msg.job { self.jobsNotice = nil; self.jobStarted = "Started the edited job. Its name is \\(row.id)." }');
    expect(jobs).toContain('if let s = model.jobStarted { Text(verbatim: s)');
    expect(item).toMatch(/if expanded \{[\s\S]*Text\(verbatim: "Name: \\\(job\.id\)"\)/);
    // jobFailReason itself is checked in test/helper/swift/activity/main.swift.
    // Each kept reason start is still a line the listener writes, so a reworded line falls back, never leaks.
    const listener = readFileSync('src/jobs/runner.ts', 'utf8') + readFileSync('src/lib/claude-failure.ts', 'utf8');
    const starts = [...(jobs.match(/let JOB_PLAIN_REASONS = \[([^\]]*)\]/)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => (m[1] ?? '').replace(/\\\$/, '$'));
    expect(starts.length).toBe(8);
    for (const st of starts) expect(listener).toContain(st);
    expect(item).not.toMatch(/job\.turns/);
    expect(item).toContain('let reason = jobFailReason(job)');
    expect(item).toContain('if let r = reason { Text(verbatim: r)');
    // Version N of M, verbatim, only when there is more than one version.
    expect(jobs).toContain('return job.versions > 1 ? "Version \\(job.version) of \\(job.versions)" : nil');
    expect(item).toContain('details: [facts, jobVersionText(job) ?? ""]');
    expect(read('AppProtocol.swift')).toContain('case id, task, status, createdAt, startedAt, endedAt, turns, costUsd, folder, summary, error, request, version, versions');
    // All text on the page stays verbatim.
    expect(jobs.match(/\bText\((?!verbatim:)[^)]*\)/g) ?? []).toEqual([]);
    // Cancel in the editor sends nothing: it only closes the editor. The row's edit (jobs.edit) runs only in sendDraft,
    // which only Continue reaches; opening the editor sends nothing either.
    expect(item.match(/\bedit\(/g)).toHaveLength(1);
    expect(item.match(/\bsendDraft\(\)/g)).toHaveLength(2); // called by Continue, defined once
    expect(item).not.toMatch(/onSubmit/);
    expect(item.match(/QuietButton\("Cancel"\) \{([^}]*)\}/)?.[1]?.trim()).toBe('editing = false');
    expect(item.match(/QuietButton\("Edit request", symbol: "pencil"\) \{([^}]*)\}/)?.[1]?.trim()).toBe('draft = job.request; editing = true');
    // The palette never reaches it.
    expect(read('Palette.swift')).not.toMatch(/editJob|jobsEdit|jobs\.edit|Edit request/);
    expect(PALETTE_MEMBERS).not.toContain('editJob');
  });

  it('Jobs step d (plan 6.4): caution intro, Running open, Failed open [DEV REVIEW], Earlier accordion, Stop on running only', () => {
    const jobs = read('JobsPage.swift');
    // R9: the caution once, in the intro; the summary keeps its label.
    expect(jobs).toContain('Each summary is written by the job: check it before you rely on it.');
    expect(jobs).not.toContain('The summary is written by the job itself');
    expect(jobs).toContain('Text(verbatim: "Summary, written by the job")');
    expect(jobs).toContain('ListRowText(title: job.task,');
    const body = jobs.match(/struct JobsView: View \{[\s\S]*?\n  var body: some View \{([\s\S]*?)\n  \}\n/)?.[1] ?? '';
    expect(body).toContain('if !running.isEmpty { GroupedList("Running") { rows(running) } }');
    // A failed job is never hidden: its group is open, and not inside any Accordion.
    const failedLine = body.split('\n').find((l) => l.includes('GroupedList("Failed")')) ?? '';
    expect(failedLine).toContain('if !failed.isEmpty { GroupedList("Failed") { rows(failed) } }');
    // #190: no status word on a job row (the Failed heading says it); Waiting and Stopped are said in the facts line.
    expect(body).toContain('GroupedList { rows(earlier) }');
    expect(jobs).not.toContain('StatusPill(');
    expect(jobs).toContain('let state = job.status == "queued" || job.status == "stopped" ? jobStatusWord(job.status).word : ""');
    expect(body.match(/Accordion\(/g)).toHaveLength(1);
    const accordion = body.slice(body.indexOf('Accordion('));
    expect(accordion).not.toContain('"Failed"');
    expect(body.indexOf('GroupedList("Failed')).toBeLessThan(body.indexOf('Accordion('));
    // Every failed job, however old, is in Failed; Earlier (a closed accordion) never holds one (#254 review).
    expect(body).toContain('let failed = model.jobs.filter(jobFailed)');
    expect(body).toContain('let earlier = model.jobs.filter { !$0.isRunning && !jobFailed($0) }');
    expect(jobs).not.toContain('jobFailedRecently');
    expect(jobs).not.toMatch(/24 \* 3600/);
    expect(body).toContain('Accordion(jobsEarlierTitle(earlier), key: "acc.jobs.earlier") { GroupedList { rows(earlier) } }');
    expect(jobs).toContain('func jobsEarlierTitle(_ jobs: [JobRow]) -> String { return "Earlier (\\(jobs.count))" }');
    // Stop: exactly one, on running rows only.
    expect(jobs.match(/QuietButton\("Stop"/g)).toHaveLength(1);
    expect(jobs).toMatch(/if job\.isRunning \{ QuietButton\("Stop", destructive: true, action: stop\)/);
  });

  it('Conversations page replaces History and Audit: one list, joined by time, refusals in words, search', () => {
    const conv = read('ConversationsPage.swift');
    expect(window).toContain('case .conversations: ConversationsPage(model: model, nav: nav)');
    // Clear all moved to the toolbar's ⋯ menu (UI v4); it still asks first, on the page.
    expect(conv).toContain('.alert("Clear all conversations?", isPresented: $nav.confirmClearAll)');
    expect(read('MainWindow.swift')).toContain('Button("Clear all…", role: .destructive) { nav.confirmClearAll = true }');
    expect(window).not.toContain('AuditView');
    expect(window).not.toContain('HistoryView');
    expect(conv).toContain('model.refreshHistory(); model.refreshAudit()');
    expect(conv).toContain('Refused: ');
    expect(conv).toContain('Clear all conversations?');
  });

  it('T6 step 4: Activity reads only, shows every string verbatim, and never uses args, intent or error text', () => {
    const act = read('ActivityPage.swift');
    expect(read('MainWindow.swift')).toContain('case .activity: ActivityPage(model: model, nav: nav)');
    expect(act.match(/\bText\((?!verbatim:)[^)]*\)/g) ?? []).toEqual([]);
    expect(act).toContain('Text(verbatim: row.text)');
    // Only reads and refreshes.
    const calls = [...new Set(act.match(/model\.\w+(?=\()/g) ?? [])].sort();
    expect(calls).toEqual(['model.refreshAudit', 'model.refreshHistory', 'model.refreshJobs']);
    expect(act).not.toMatch(/AppRequest|\.send\(|chatSend|stopJob/);
    // Never shown: args (not decoded at all), the model's intent, error text. URLs only through activityHost.
    expect(read('AppProtocol.swift')).not.toMatch(/struct AuditEntry[\s\S]*?\bargs\b[\s\S]*?\n\}/);
    expect(act).not.toMatch(/\.(intent|error|args)\b/);
    expect(act.match(/\.url(Before|After)\b(?!\.isEmpty)/g)?.length).toBe(act.match(/activityHost\([^)]*\.url(Before|After)\)/g)?.length);
    expect(read('AppProtocol.swift')).toContain('case ts, tool, outcome, kind, intent, element, urlBefore, urlAfter, verdict, error, confirmation, cmd, tab }');
    expect(read('AppClient.swift')).toContain('static let auditLimit = 200');
  });

  it('ADR-007 recents: history strings in Conversations are Text(verbatim:); no send or retry; #548 adds only opening on Home', () => {
    const conv = read('ConversationsPage.swift');
    // Every Text in the view is verbatim (the name is the owner's or the first message, third-party-shaped text).
    expect(conv.match(/\bText\((?!verbatim:)[^)]*\)/g) ?? []).toEqual([]);
    expect(conv).toContain('.accessibilityLabel(Text(verbatim: [eyebrow, name, status?.word ?? ""]');
    // Stored steps become the same step lines (shown by the verbatim ForEach above).
    expect(conv).toContain('if !entry.steps.isEmpty { return entry.steps.map { DoneLine(text: $0.text, status: StepStatus($0.status)) } }');
    // Only reads, Load older, Clear all and (#548) opening a chat on Home: nothing sends stored text anywhere. Edit and
    // the versions moved into the opened chat (#548 PR 3), so the page has no editMessage, loadVersions or deleteVersion.
    const calls = [...new Set(conv.match(/model\.\w+(?=\()/g) ?? [])].sort();
    expect(calls).toEqual(['model.clearHistory', 'model.conversationName', 'model.loadOlderHistory', 'model.openRow', 'model.parseDate', 'model.refreshAudit', 'model.refreshHistory', 'model.timeText']);
    expect(conv).not.toMatch(/AppRequest|\.send\(|chatSend/);
    expect(conv).not.toMatch(/(Button|QuietButton)\("(Retry|Try again|Continue|Resume|Resend|Ask again)/i);
    expect(conv).not.toMatch(/(Button|QuietButton)\("Send"/);
    // The protocol decodes conv, steps and (ADR-010) editOf.
    expect(read('AppProtocol.swift')).toContain('case id, ts, source, said, reply, outcome, tools, followUp, ms, conv, steps, editOf }');
  });

  // ADR-007 rule 1, #548 ([DEV REVIEW]): opening an earlier chat only reads; the owner's first Send there arms the resume.
  it('#548: opening sends no chat.send and no chat.resume; only the first Send after it sends chat.resume, then chat.send', () => {
    const all = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    const uses = (re: RegExp) => all.flatMap((f) => (read(f).match(re) ?? []).map(() => f));
    // The wire types are built in one place, and each builder is called in one place.
    expect(uses(/"chat\.resume"/g)).toEqual(['AppProtocol.swift']);
    expect(uses(/"history\.conversation"/g)).toEqual(['AppProtocol.swift']);
    expect(uses(/AppRequest\.chatResume\(/g)).toEqual(['AppClient.swift']);
    expect(uses(/AppRequest\.historyConversation\(/g)).toEqual(['AppClient.swift']);
    const app = read('AppClient.swift');
    expect(app.match(/AppRequest\.chatResume\(/g)).toHaveLength(1);
    // Opening: newChat first (it hides everything before it), then the read. No send, no resume, nothing armed.
    const open = app.match(/func openConversation\(_ conv: String\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(open).toMatch(/^\s*newChat\(\)\s*openedConv = conv\s*namedConv = conv\.isEmpty \? nil : conv\s*let id = newId\(\)\s*openRequest = id\s*\/\/[^\n]*\n\s*request\(AppRequest\.historyConversation\(id, conv: conv\)\)/);
    // Only the latest open shows: a double click or New chat during the read drops the older answer.
    expect(open).toContain('guard let self = self, self.openRequest == id, self.openedConv == conv else { return }');
    expect(app.match(/func newChat\(\) \{([\s\S]*?)\n  \}/)?.[1]).toContain('openRequest = nil');
    // A palette or Activity jump on a cold open scrolls once history loads, then lets go.
    const page = read('ConversationsPage.swift');
    expect(page).toContain('.onChange(of: model.history.count) { _ in jump(proxy) }');
    expect(page.match(/private func jump\(_ proxy: ScrollViewProxy\) \{([\s\S]*?)\n  \}/)?.[1]).toContain('nav.conversationOpen = nil');
    expect(open).not.toMatch(/chatSend|sendChat|chatResume|chatEdit/);
    // Its turns are .stored, never .typed: Try again never re-sends them.
    expect(open).toContain('self.showStored(msg.historyEntries ?? [])');
    const stored = app.match(/private func showStored\(_ entries: \[HistoryEntry\]\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(stored).toContain('addBubble(.said, e.said, detail: "", source: .stored, entry: e)');
    expect(stored).not.toMatch(/\.typed|request\(/);
    // A late answer after New chat, a heard command or the first Send adds nothing.
    expect(open).toContain('self.openedConv == conv else { return }');
    // The first Send: chatResume, then chatSend, in that order, and openedConv cleared so later Sends send no resume.
    const send = app.match(/func sendChat\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(send).toMatch(/let resumed = openedConv\s*let since = chatSince\s*if let conv = resumed \{\s*openedConv = nil\s*request\(AppRequest\.chatResume\(newId\(\), conv: conv\)\)/);
    expect(send.indexOf('AppRequest.chatResume(')).toBeLessThan(send.indexOf('AppRequest.chatSend('));
    // A refused first Send drops the arm and keeps the chat open, unless New chat or a heard command came first.
    expect(send).toMatch(/if let conv = resumed \{\s*self\.cancelResume\(\)\s*if self\.chatSince == since \{\s*if msg\.message == "busy" \{ self\.openedConv = conv \} else if self\.namedConv == conv \{ self\.namedConv = nil \}\s*\}\s*\}/);
    // openedConv is set only by openConversation (and kept by a refused first Send); cleared by the first Send, New chat and a heard command.
    expect(app.match(/(^|\s)openedConv = conv\b/gm)).toHaveLength(1);
    // New chat before the first reply does not drop the name copy to the continued conv.
    expect(app.match(/continuing = nil/g)).toHaveLength(1);
    // The title moves to the continued conv, unless the old chat was opened again meanwhile.
    expect(app).toContain('if self.namedConv == c.from && self.openedConv != c.from { self.namedConv = new }');
    expect(app).toMatch(/func newChat\(\) \{\s*chatSince = chat\.last\?\.id \?\? 0\s*openedConv = nil\s*namedConv = nil\s*openRequest = nil\s*if resumeArmed \{ cancelResume\(\) \}\s*\}/);
    expect(app).toMatch(/if let text = msg\.text, msg\.source != "app" \{\s*(\/\/[^\n]*\n\s*)*if openedConv != nil \|\| namedConv != nil \{ newChat\(\) \}\s*addBubble\(\.said, text, detail: "", source: heardSource\(msg\.source\)\)/);
    // #757 [DEV REVIEW]: only the owner's New chat click ends the listener's conversation (and its private reads); a heard
    // command, openConversation and openRow (pinned here) clear the view only. A failure is logged, never shown.
    expect(uses(/AppRequest\.chatNew\(/g)).toEqual(['AppClient.swift']);
    expect(app).toMatch(/func startNewChat\(\) \{\s*newChat\(\)\s*request\(AppRequest\.chatNew\(newId\(\)\)\) \{ \[weak self\] msg in\s*if msg\.type == "error" \{ self\?\.log\("[^"]*"\) \}\s*\}\s*\}/);
    expect(uses(/\bmodel\.startNewChat\b/g).sort()).toEqual(['AskBox.swift', 'MainWindow.swift', 'Palette.swift']);
    expect(uses(/\bmodel\.newChat\b/g)).toEqual([]);
    expect(read('MainWindow.swift')).toMatch(/QuietButton\("New chat", symbol: "plus"\) \{ nav\.draft = ""; model\.startNewChat\(\) \}\s*\.keyboardShortcut\("n"\)/);
    const ask = read('AskBox.swift');
    expect(ask).toMatch(/private func newChat\(\) \{\s*box\.draft = ""\s*model\.startNewChat\(\)\s*\}/);
    expect(ask).toContain('Button("New chat  ⌘N") { newChat() }');
    expect(ask).toContain('Button("") { newChat() }.keyboardShortcut("n")');
    expect(ask.match(/\bnewChat\(\)/g)).toHaveLength(3);
    // #548 PR 4: the one caller is openRow, which a Conversations row click runs. A line with no conv
    // opens read only: no request, no openedConv, no name.
    expect(uses(/\bopenConversation\(/g)).toEqual(['AppClient.swift', 'AppClient.swift']);
    expect(app).toMatch(/func openRow\(_ c: Conversation\) \{\s*if !c\.conv\.isEmpty \{ return openConversation\(c\.conv\) \}\s*newChat\(\)\s*showStored\(c\.entries\)\s*\}/);
    expect(uses(/\bopenRow\(/g).sort()).toEqual(['AppClient.swift', 'ConversationsPage.swift']);
    const conv = read('ConversationsPage.swift');
    expect(conv).toMatch(/private func open\(_ c: Conversation\) \{\s*model\.openRow\(c\)\s*nav\.page = \.home\s*\}/);
    expect(conv).toContain('first: i == 0) { open(c) }');
    // New chat drops a stale arm; the Continuing lines and Home's Cancel are gone.
    expect(uses(/AppRequest\.chatResumeCancel\(/g)).toEqual(['AppClient.swift']);
    expect(uses(/Continuing an earlier chat/g)).toEqual([]);
    expect(uses(/cancelResume\(/g)).toEqual(['AppClient.swift', 'AppClient.swift', 'AppClient.swift']);
    expect(app).toContain('case "resume":\n      resumeArmed = msg.armed ?? false');
    // The palette never reaches it: not in its source, and its allow list stays as it is (checked by the tests below).
    const pal = read('Palette.swift');
    expect(pal).not.toMatch(/resume|chatResume/i);
    expect(PALETTE_MEMBERS).not.toContain('openConversation');
    expect(PALETTE_MEMBERS).not.toContain('openRow');
    expect(PALETTE_MEMBERS).not.toContain('cancelResume');
  });

  // ADR-010 ([DEV REVIEW]): edit and resend has one entry point, Send (or Return) in an open Conversations row's editor.
  it('ADR-010: the voice-source lines stay word for word (the opened chat\'s editor shows them)', () => {
    const conv = read('ConversationsPage.swift');
    expect(conv).toContain('case "voice-ptt": return "You said this with F5. Check the words before you send."');
    expect(conv).toContain('case "voice-wake": return "Heard by the wake word. It may not have been you. Check the words before you send."');
    expect(conv).toContain('case "phone": return "Sent from your phone. Check the words before you send."');
  });

  it('ADR-010: the helper sends chat.edit only from the editor\'s Send; opening, searching or switching never sends; the palette cannot', () => {
    const all = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    const uses = (re: RegExp) => all.flatMap((f) => (read(f).match(re) ?? []).map(() => f));
    expect(uses(/"chat\.edit"/g)).toEqual(['AppProtocol.swift']);
    expect(uses(/AppRequest\.chatEdit\(/g)).toEqual(['AppClient.swift']);
    expect(uses(/AppRequest\.historyDeleteVersion\(/g)).toEqual(['AppClient.swift']);
    // editMessage is called only by the opened chat's editor (#548 PR 3, checked below); the Conversations row lost Edit.
    expect(uses(/\beditMessage\(/g).sort()).toEqual(['AppClient.swift', 'Components/ChatThread.swift']);
    expect(read('ConversationsPage.swift')).not.toMatch(/editMessage|sendEdit|loadVersions|deleteVersion|versions/);
    // The app model: the text, the old id and the hash of the stored text, nothing else; refused while working.
    const app = read('AppClient.swift');
    const fn = app.match(/func editMessage\(_ old: HistoryEntry, viewing conv: String, text raw: String\) -> Bool \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(fn).toContain('guard !trimmed.isEmpty, connection == .online, !isWorking, !conv.isEmpty else { return false }');
    // ADR-010 review: it also names the conversation of the version on screen.
    expect(fn).toContain('request(AppRequest.chatEdit(newId(), oldId: old.id, oldHash: textHash(old.said), conv: conv, text: text))');
    expect(app).toContain('return SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined()');
    expect(app.match(/func sendChat\([\s\S]*?\n  \}/)?.[0] ?? '').not.toMatch(/chatEdit/);
    // The palette never reaches it, and its allow list stays as it is.
    const pal = read('Palette.swift');
    expect(pal).not.toMatch(/editMessage|chatEdit|deleteVersion|loadVersions|versions/);
    for (const m of ['editMessage', 'deleteVersion', 'loadVersions', 'versions']) expect(PALETTE_MEMBERS).not.toContain(m);
    for (const m of ['editMessage', 'deleteVersion', 'loadVersions', 'versions']) expect(PALETTE_READS).not.toContain(m);
  });

  it('#548: the thread pencil is reachable by Tab and Space, shown on hover or keyboard focus', () => {
    const said = read('Components/ChatThread.swift').match(/case \.said:([\s\S]*?)\n    case \.reply:/)?.[1] ?? '';
    expect(said).toMatch(/\.focusable\(interactions: \.activate\)\.focused\(\$pencilFocused\)\s*\.onKeyPress\(\.space\) \{ editing = true; return \.handled \}\s*\.opacity\(hovering \|\| pencilFocused \? 1 : 0\)/);
    // VoiceOver keeps its one Edit action; the editor takes focus so the keyboard user can type at once.
    expect(said).toContain('.help("Edit this message").accessibilityHidden(true)');
    expect(read('Components/ChatThread.swift')).toContain('.onAppear { model.loadVersions(entry.id); DispatchQueue.main.async { fieldFocused = true } }');
    // Hover alone no longer adds the pencil, or Tab could never reach it.
    expect(said).not.toMatch(/if [^{]*hovering[^{]*\{/);
  });

  it('#548 PR 3: Edit in an opened chat only on a saved message, the source line first, sends only through chat.edit', () => {
    const chat = read('Components/ChatThread.swift');
    // The pencil and the VoiceOver action exist only for editableEntry (a stored .said bubble with a conv).
    expect(chat).toContain('let editable = model == nil ? nil : editableEntry(bubble)');
    expect(chat).toContain('if editable != nil && !editing {');
    expect(chat).toContain('.modifier(EditAction(on: editable != nil && !editing) { editing = true })');
    expect(chat).toContain('if editing, let e = editable, let model = model {');
    const said = chat.match(/case \.said:([\s\S]*?)\n    case \.reply:/)?.[1] ?? '';
    expect(said.match(/editing = true/g)).toHaveLength(3);
    expect(chat.match(/StoredMessageEdit\(model:/g)).toHaveLength(1);
    const edit = chat.match(/struct StoredMessageEdit: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const body = edit.match(/var body: some View \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    // A heard message says where it came from before anything else in the editor.
    expect(body).toMatch(/^\s*VStack\(alignment: \.leading, spacing: Space\.s\) \{\s*if let line = editSourceLine\(shown\.source\) \{\s*Text\(verbatim: line\)/);
    // The one send: the owner's draft, for the shown version and its conv. Return and the Send button reach it.
    expect(edit.replace(/\/\/[^\n]*/g, '').match(/model\.\w+\(/g)?.sort()).toEqual(['model.deleteVersion(', 'model.editMessage(', 'model.loadVersions(']);
    expect(edit).toContain('if model.editMessage(shown, viewing: shown.conv, text: draft) { close() }');
    expect(edit.match(/\bsendDraft\(\)/g)).toHaveLength(3);
    // Delete only from its confirm alert; the version switch and opening only read.
    expect(edit).toMatch(/\.alert\("Delete this version\?", isPresented: \$confirmDelete\) \{\s*(\/\/[^\n]*\n\s*)*Button\("Delete", role: \.destructive\) \{ model\.deleteVersion\(shown\.id\); close\(\) \}/);
    expect(edit).toContain('QuietButton("Delete this version", destructive: true) { confirmDelete = true }');
    expect(edit).toContain('.onAppear { model.loadVersions(entry.id); DispatchQueue.main.async { fieldFocused = true } }');
    // A version with no conv can't be edited, so Send is off rather than silent.
    expect(edit).toContain('.disabled(model.isWorking || shown.conv.isEmpty || ');
    expect(edit.match(/private var versionSwitch: some View \{([\s\S]*?)\n  \}/)?.[1]).not.toMatch(/send|edit\(|delete/i);
    expect(chat.match(/sendChat\(/g)).toHaveLength(1);
    expect(chat.match(/\bText\((?!verbatim:)[^)]*\)/g) ?? []).toEqual([]);
    // The model: only a stored .said bubble with a conv is editable, and an edit leaves the opened state.
    const app = read('AppClient.swift');
    expect(app).toContain('guard b.kind == .said, b.source == .stored, let e = b.entry, !e.conv.isEmpty else { return nil }');
    const fn = app.match(/func editMessage\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(fn).toMatch(/let opened = openedConv\s*let since = chatSince\s*openedConv = nil\s*request\(AppRequest\.chatEdit\(/);
    expect(fn).toMatch(/\} else if msg\.type == "error" \{\s*(\/\/[^\n]*\n\s*)*let lost = msg\.message == REQUEST_TIMED_OUT \|\| msg\.message == REQUEST_SEND_FAILED\s*if self\.chatSince == since && self\.openedConv == nil \{\s*if !lost \{ self\.openedConv = opened \} else if let o = opened, self\.namedConv == o \{ self\.namedConv = nil \}\s*\}\s*if msg\.message == "busy" \{/);
    // An edit in a named opened chat carries the name to the new conversation, like the first Send.
    expect(fn).toContain('if let o = opened, self.namedConv == o { self.continuing = (entryId, o) }');
  });

  it('main window (UI v4 shell): two sidebar groups, shortcuts, remembered collapse, Start/Stop at the bottom left, Home', () => {
    const main = read('MainWindow.swift');
    expect(main).toContain('static let talk: [Page] = [.home, .conversations, .activity, .jobs]');
    expect(main).toContain('static let control: [Page] = [.memory, .settings]');
    expect(main).toContain('SidebarSection("Talk", collapsed: collapsed) { rows(Page.talk) }');
    expect(main).toContain('SidebarSection("Control", collapsed: collapsed) { rows(Page.control) }');
    expect(main).toContain('.keyboardShortcut(p.key!, modifiers: .command)');
    // #549: no shortcut label on the row; the shortcut lives in the tooltip.
    const row = read('Components/Sidebar.swift');
    expect(row).not.toContain('Text(verbatim: shortcut)');
    expect(row).toContain('.help(shortcut.map { "\\(title) (\\($0))" } ?? title)');
    expect(main).toContain('.keyboardShortcut("\\\\", modifiers: .command)');
    // The state row sits at the bottom left (owner, 2026-11-21): after both groups and the spacer, the last view in the
    // sidebar's column.
    const sidebar = main.match(/private struct SidebarView: View \{[\s\S]*?\n  var body: some View \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(sidebar).toMatch(/SidebarSection\("Control"[^\n]*\n\s*\}\n\s*Spacer\(minLength: 0\)\n\s*\/\/[^\n]*\n\s*StatusRow\(model: model, control: control, collapsed: collapsed\)\n    \}/);
    expect(sidebar.match(/StatusRow\(/g)).toHaveLength(1);
    // R2: the fake "Ask Stephen" field is gone. The Ask box stays one click away: the banner, the palette, the app menu.
    expect(main).not.toContain('askField');
    expect(main).not.toContain('Button(action: nav.askHere)');
    // The Ask Stephen menu item still opens the Ask box, without ⌘K (⌘K is the palette since UI v4).
    expect(read('AppWindow.swift')).toContain('@objc func askClicked(_ sender: Any?) { actions.ask() }');
    expect(main).not.toContain('askHere');
    expect(read('main.swift')).toContain('WindowActions(ask: { askBox?.show(focus: true) }');
    expect(main).toContain('@AppStorage("sidebarCollapsed")');
    // Start/Stop go through the helper's StephenControl (one owner of the listener), not a second launcher.
    expect(main).toContain('control.start { problem = $0 }');
    expect(main).toContain('control.stop { problem = $0 }');
    expect(main).toContain('.stephenThemedBySettings()');
    const home = read('HomeView.swift');
    // A waiting question makes the chat non-empty, so Home shows the card (#138 banner covers the other pages).
    expect(home).toContain('model.thread.isEmpty && model.confirms.isEmpty');
    expect(read('AskBox.swift')).toContain('reviewMemory: { [weak self] in self?.openWindow(.memory) }');
  });

  it('Recording on sign (UI v4, [DEV REVIEW]): solid, words unchanged, right next to the state row at the bottom left', () => {
    const row = read('MainWindow.swift').match(/private struct StatusRow: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const sign = row.match(/if model\.recordingOn \{([\s\S]*?)\n      \}/)?.[1] ?? '';
    expect(sign).toContain('Text(verbatim: "Recording on")');
    expect(sign).toContain('Image(systemName: "waveform")');
    // Solid in the glass sidebar: surface fill and a lineStrong outline, no material.
    expect(sign).toContain('.background(RoundedRectangle(cornerRadius: Corner.row).fill(t.surface))');
    expect(sign).toContain('.overlay(RoundedRectangle(cornerRadius: Corner.row).stroke(t.lineStrong, lineWidth: 1))');
    expect(sign).not.toMatch(/glass|Material|opacity/i);
    expect(sign).toContain('.help("Your F5 commands are saved on this Mac for 30 days. Turn it off in Settings, Privacy and permissions.")');
    expect(sign).toContain('.accessibilityLabel("Recording on. F5 commands are saved on this Mac for 30 days.")');
    // Right next to the state row: the sign's block ends and the state row's HStack starts, nothing in between.
    expect(row).toMatch(/if model\.recordingOn \{[\s\S]*?\n      \}\n      let pill = StatusPill\(s\.word/);
    // Not inside an accordion, and not hidden when the sidebar is collapsed (the waveform stays).
    expect(row).not.toMatch(/Accordion|DisclosureGroup/);
    expect(sign).not.toMatch(/if !collapsed \{[^\n]*waveform/);
  });

  it('#649 B: the timeout line is only said about a question this window was shown, and the shown list empties on disconnect', () => {
    const client = read('AppClient.swift');
    const onConfirm = client.match(/case "confirm":([\s\S]*?)case "confirm\.end":/)?.[1] ?? '';
    expect(onConfirm).toContain('shownConfirms.insert(id)');
    const onEnd = client.match(/case "confirm\.end":([\s\S]*?)default:/)?.[1] ?? '';
    expect(onEnd).toContain('let shown = msg.confirmId.map { shownConfirms.remove($0) != nil } ?? false');
    expect(onEnd).toContain('confirmEndLine(reason: msg.reason, shown: shown)');
    const onDrop = client.match(/confirms = \[\]\n([^\n]*)/)?.[1] ?? '';
    expect(onDrop.trim()).toBe('shownConfirms = []');
  });

  it('#649 D: the sidebar status row says Ready when Stephen is on and idle; Listening is only for the Ask box while it records', () => {
    const fn = read('MainWindow.swift').match(/func listenerWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(fn).toContain('listening ? (WORD_READY, .ok) : ("Microphone off", .warn)');
    expect(fn).not.toContain('"Listening"');
  });

  it('#649 F: a connected account says only Connected, wherever its secret is', () => {
    const fn = read('AppWindow.swift').match(/func accountStateWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(fn).toContain('case "connected": return ("Connected", .ok)');
    expect(fn).toContain('case "sign_in_again": return ("Sign in again", .warn)');
    expect(fn).not.toMatch(/Keychain|source/);
  });

  it('Settings (UI v4 step c, plan 6.5): 8 panes in 3 labelled groups, each a grouped Form, rare things in accordions', () => {
    const settings = read('SettingsPage.swift');
    expect(settings).toContain('case aboutYou, connected, privacy, routines, voice, model, appearance, about');
    expect(settings).toContain('("You", [.aboutYou, .connected, .privacy, .routines]),');
    expect(settings).toContain('("Stephen", [.voice, .model]),');
    expect(settings).toContain('("App", [.appearance, .about]),');
    const titles = [...(settings.match(/var title: String \{([\s\S]*?)\n  \}/)?.[1] ?? '').matchAll(/case \.(\w+): return "([^"]+)"/g)].map((m) => m[2]);
    expect(titles).toEqual(['About you', 'Connected', 'Privacy and permissions', 'Routines', 'Voice', 'Model and effort', 'Appearance', 'About']);
    // The sub-list is built from the groups only.
    expect(settings).toContain('ForEach(SettingsItem.groups, id: \\.title) { g in');
    expect(settings).not.toContain('SettingsItem.allCases');
    // Every pane is a grouped Form (S7): the 7 here plus Appearance; the pane is not wrapped in a ScrollView.
    expect(settings).toContain('func settingsForm() -> some View { return formStyle(.grouped).scrollContentBackground(.hidden) }');
    const appearance = read('AppearanceSettings.swift');
    for (const pane of ['AboutYouSettingsPane', 'ConnectedSettingsPane', 'PrivacySettingsPane', 'RoutinesSettingsPane', 'VoiceSettingsPane', 'ModelSettingsPane', 'AboutSettingsPane']) {
      const body = settings.match(new RegExp(`struct ${pane}: View \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      expect(body, pane).toMatch(/\bForm \{/);
      expect(body, pane).toContain('.settingsForm()');
    }
    expect(appearance).toMatch(/Form \{[\s\S]*\.settingsForm\(\)/);
    expect(settings.match(/struct SettingsView: View \{([\s\S]*?)\n\}/)?.[1]).not.toMatch(/ScrollView \{/);
    // A table goes straight into its section: the permission table has no box of its own.
    const table = read('Components/Lists.swift').match(/struct PermissionTable: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(table).not.toMatch(/\.background\(|\.overlay\(RoundedRectangle/);
    // The plan's accordions, closed by default (Accordion's AppStorage default), one key each.
    for (const [title, key] of [
      ['Where this comes from', 'acc.settings.aboutYou.source'], ['How to connect (Terminal)', 'acc.settings.connected.terminal'],
      ['Where these rules come from', 'acc.settings.privacy.rules'], ['Voices and fallback order', 'acc.settings.voice.voices'],
      ['Wake word and F5', 'acc.settings.voice.wake'], ['What the models cost and do', 'acc.settings.model.about'],
      ['Speed, last 7 days', 'acc.settings.about.speed'],
    ]) expect(settings).toContain(`Accordion("${title}", key: "${key}")`);
    expect(settings).toContain('Accordion("Doctor", key: Self.doctorKey)');
    // Connected: accounts, Zen and Chrome, and the phone link in one list, each with its state; one button each.
    const connected = settings.match(/struct ConnectedSettingsPane: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(connected).toContain('ForEach(model.accounts, id: \\.id)');
    expect(connected).toContain('FormRow("Zen and Chrome"');
    expect(connected).toContain('FormRow("Phone link"');
    expect(connected.match(/QuietButton\(/g)).toHaveLength(2);
    expect(connected).toContain('if phoneOn { control.phoneOff(done) } else { control.phoneOn(done) }');
    expect(read('StephenControl.swift')).toContain('func phoneLinkOn() -> Bool {');
    // Offline (#144): Settings still shows Appearance, with no ScrollView around the Form.
    const main = read('MainWindow.swift');
    const offline = main.match(/if nav\.page == \.settings \{([\s\S]*?)\n      \} else \{/)?.[1] ?? '';
    expect(offline).toContain('AppearanceSettings()');
    expect(offline).not.toMatch(/ScrollView \{/);
    // Personal is gone for good, and the old pane names with it.
    for (const old of ['AccountsSettingsPane', 'BrowsersSettingsPane', 'PhoneSettingsPane', 'WakeSettingsPane', 'TalkSettingsPane', 'SpeedSettingsPane', '"Privacy and safety"', '"How Stephen talks"']) {
      expect(window, old).not.toContain(old);
    }
  });

  it('Settings > Privacy and permissions ([DEV REVIEW]): the table, then the recording switch with the same words and behaviour', () => {
    const settings = read('SettingsPage.swift');
    const pane = settings.match(/private struct PrivacySettingsPane: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    // Order: the read-only table, the switch, then the rules accordion.
    const order = ['PermissionsSection(model: model)', 'Toggle(Self.label, isOn:', 'RulesSourceSection(model: model)'].map((x) => pane.indexOf(x));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The switch's words and behaviour are unchanged.
    expect(pane).toContain('private static let label = "Save my F5 commands to measure mistakes"');
    expect(pane).toContain('Toggle(Self.label, isOn: Binding(get: { model.recordingOn }, set: { change($0) }))');
    // #189: the switch shows its label (no labelsHidden), on the theme's accent.
    expect(pane).toContain('.tint(t.accent).disabled(model.connection != .online)');
    expect(pane).not.toContain('FormRow(Self.label)');
    expect(pane).toContain('Note("Saves the audio and the words of commands you start with F5 (or the Ask box mic) on this Mac for 30 days. Never sent anywhere. The wake word never records.")');
    expect(pane).toContain('if model.connection != .online { Note("Start Stephen to change this.") }');
    expect(pane).toContain('.alert("Delete the saved recordings too?", isPresented: $askDelete)');
    expect(pane).toContain('Button("Keep", role: .cancel) { done = "Kept. They are deleted after 30 days." }');
    expect(pane).toMatch(/model\.saveReplay\(on\) \{ err in[\s\S]*?if err == nil && !on \{ askDelete = true \}/);
    // Only this pane sends the switch's requests.
    expect(window.match(/saveReplay\(/g)).toHaveLength(1);
    expect(window.match(/deleteRecordings\b/g)).toHaveLength(1);
    // The one honest sentence about the table (R5), and no "change them in Settings" claim.
    expect(settings).toContain('Note("Read only. These come from Stephen\'s safety rules.")');
    expect(settings).not.toMatch(/[Cc]hange them in Settings/);
    // The "proposes, you keep" promise shows even with no permissions data: outside the `if let`, in its own Section.
    const perms = settings.match(/private struct PermissionsSection: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const promise = 'Section { Note("Stephen never saves memory, sets timers or starts jobs on its own: it proposes, you keep.") }';
    expect(perms).toContain(promise);
    const ifBlock = perms.slice(perms.indexOf('if let p = model.personal?.permissions'), perms.indexOf('} else if let n = model.personalNotice'));
    expect(ifBlock).not.toContain('it proposes, you keep');
    expect(perms.indexOf(promise)).toBeGreaterThan(perms.indexOf('Section { Note(n) }'));
    // Links to it use the new pane (the refusal's "See what Stephen may do").
    expect(settings).toContain('case .privacy: return "Privacy and permissions"');
  });

  it('sidebar drag-to-resize (owner): clamped width kept in AppStorage, resize cursor, rail unchanged', () => {
    const theme = read('Theme.swift');
    const num = (name: string) => Number(theme.match(new RegExp(`static let ${name}: CGFloat = (\\d+)`))?.[1]);
    expect(num('minWidth')).toBeLessThan(num('expanded'));
    expect(num('expanded')).toBeLessThan(num('maxWidth'));
    expect(num('rail')).toBe(40);
    expect(theme).toContain('static func clamp(_ width: CGFloat) -> CGFloat { return width.isNaN ? expanded : min(max(width, minWidth), maxWidth) }');
    // Collapsed is the rail whatever the stored width; expanded is always clamped.
    expect(theme).toContain('static func content(_ collapsed: Bool, _ width: CGFloat = expanded) -> CGFloat { return collapsed ? rail : clamp(width) }');
    const main = read('MainWindow.swift');
    expect(main).toContain('@AppStorage("sidebarWidth") private var sidebarWidth = Double(SidebarMetrics.expanded)');
    expect(main).toContain('let width = SidebarMetrics.clamp(CGFloat(sidebarWidth))');
    expect(main).toContain('.frame(width: SidebarMetrics.column(collapsed, width), alignment: .leading).clipped()');
    // The handle is on the divider, only when expanded; the drag clamps; the cursor is the system resize cursor.
    expect(main).toContain('.overlay { if !collapsed { SidebarResizeHandle(width: $sidebarWidth) } }');
    const handle = main.match(/private struct SidebarResizeHandle: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(handle).toContain('NSCursor.resizeLeftRight.push()');
    expect(handle).toContain('width = Double(SidebarMetrics.clamp(CGFloat(from) + v.translation.width))');
    // A stored width out of range (or NaN) must not make the first drag jump: it starts from the clamped width.
    expect(handle).toContain('let from = start ?? Double(SidebarMetrics.clamp(CGFloat(width)))');
    expect(handle).not.toContain('start ?? width');
    expect(handle).toContain('DragGesture(');
    // A wider sidebar widens the window's minimum, so pages keep their measured room (#154).
    expect(main).toContain('.frame(minWidth: WindowMetrics.minContent.width + (collapsed ? 0 : max(0, width - SidebarMetrics.expanded)),');
    // Every sidebar width reads the dragged width (no fixed-width call left).
    for (const f of ['MainWindow.swift', 'Components/Sidebar.swift']) expect(read(f)).not.toMatch(/SidebarMetrics\.content\(collapsed\)/);
  });

  it('Home (#567): no Next up line and no Recent list', () => {
    const home = read('HomeView.swift');
    for (const gone of ['Next up', 'Nothing waiting', 'See jobs', 'recentChats', 'acc.home.recent', 'View all', 'model.jobs', 'StatusPill']) {
      expect(home, gone).not.toContain(gone);
    }
  });

  it('T6 step 1: Stop next to Working, a Stop menu item while working, and an honest stopped line', () => {
    const chat = read('Components/ChatThread.swift');
    // Ask box and Home share the thread: one Stop button, it sends chat.stop only (jobs keep running).
    expect(chat).toContain('QuietButton("Stop", symbol: "stop.fill") { model.stopChat() }.accessibilityLabel("Stop Stephen")');
    const main = read('main.swift');
    expect(main).toContain('stopItem.isHidden = !working()');
    expect(main).toContain('working: { appModel?.canStop ?? false }, stopWork: { appModel?.stopChat() },');
    // A stopped command is a grey info line; once a tool ran, it says the step may already have happened.
    const client = read('AppClient.swift');
    expect(client).toContain('addBubble(.info, stoppedLine(tools: msg.tools ?? [], steps: msg.steps ?? []), detail: "", steps: msg.steps ?? [])');
    const line = client.match(/func stoppedLine\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(line).toContain('tools.isEmpty && steps.isEmpty ? "Stopped." : "Stopped. The last browser step may already have happened."');
  });

  it('#808: every file that stops a command has its own name in the helper.log line', () => {
    const client = read('AppClient.swift');
    const line = client.match(/func commandStopLine\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const named = [...line.matchAll(/case "([^"]+)": button = "[^"]+"/g)].map((m) => m[1]).sort();
    const callers = HELPER_SOURCES.filter((f) => /\.stopChat\(/.test(read(f))).map((f) => f.split('/').at(-1)).sort();
    expect(callers).toEqual(['AskBox.swift', 'ChatThread.swift', 'main.swift']);
    expect(named).toEqual(callers);
    const stop = client.match(/func stopChat\(file: String = #fileID\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    // Read before the request: the state can change before the answer.
    expect(stop.indexOf('let running = canStop')).toBeGreaterThan(-1);
    expect(stop.indexOf('let running = canStop')).toBeLessThan(stop.indexOf('request('));
    expect(stop).toContain('log(commandStopLine(file: file, running: running, answer: msg.type))');
  });

  it('T6 step 2: Stop leaves jobs alone, then offers Stop them too under the stopped line; Stop also while speaking', () => {
    const client = read('AppClient.swift');
    // The cancelled path marks its line and reads jobs.list; Stop them too sends jobs.stop per running job.
    expect(client).toMatch(/stoppedLine\(tools:[^\n]*\n\s*stoppedBubble = chat\.last\?\.id\n\s*refreshJobs\(\)/);
    expect(client).toContain('for j in jobs where j.isRunning { stopJob(j.id) }');
    expect(client).toContain('n == 1 ? "1 job is still running." : "\\(n) jobs are still running."');
    expect(client).toContain('var canStop: Bool { return isWorking || state == "speaking" }');
    const chat = read('Components/ChatThread.swift');
    expect(chat).toContain('if thread.last?.id == model.stoppedBubble && running > 0 {');
    expect(chat).toContain('QuietButton("Stop them too", destructive: true) { model.stopRunningJobs() }');
    expect(chat).toContain('} else if model.canStop {');
    expect(read('main.swift')).toContain('working: { appModel?.canStop ?? false }');
    expect(read('AskBox.swift')).toContain('case .chat where model.canStop: model.stopChat()');
  });

  it('Ask box strip (S9, R7): the state word with its dot; the chat title only in the ⋯ menu, verbatim', () => {
    const box = read('AskBox.swift');
    const strip = box.match(/private var topStrip: some View \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(strip).toContain('StatusPill(s.word, kind: s.kind)');
    expect(strip).not.toContain('threadTitle');
    expect(box).toMatch(/Menu \{\s*\/\/[^\n]*\n\s*Text\(verbatim: model\.threadTitle\)/);
    // R6: the menu opens the Memory page by its name.
    expect(box).toContain('Button("Open Memory") { actions.reviewMemory() }');
    expect(box).not.toContain('Review memory');
    // Offline never claims more than the box knows; every state is a word.
    const word = box.match(/func askBoxStateWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    for (const w of ['Listening', 'Working', 'Speaking', 'Ready', 'Microphone off']) expect(word).toContain(`"${w}"`);
    expect(word).toContain('return listenerWord(');
  });

  it('L1 ([DEV REVIEW]): a refused step shows "See what Stephen may do", outside the folded chain; it only navigates', () => {
    const chat = read('Components/ChatThread.swift');
    expect(chat).toContain('private var refused: Bool { return bubble.steps.contains { StepStatus($0.status) == .refused } }');
    // On replies and on problem messages, gated on a refusal; never inside ActionChain (folded by default).
    expect(chat.match(/if refused, let open = links\.permissions \{ link\("See what Stephen may do", open\) \}/g)).toHaveLength(2);
    const chain = chat.match(/struct ActionChain: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(chain).not.toContain('See what Stephen may do');
    // The refusal label and the steps keep their place and look.
    expect(chat).toContain('Text(verbatim: problemLabel(bubble.steps)).safetyLabelStyle(t)');
    // The link button only runs its closure; the closures only navigate (no model call, no answer, no send).
    expect(chat).toMatch(/private func link\(_ title: String, _ action: @escaping \(\) -> Void\) -> some View \{\s*Button\(action: action\)/);
    expect(read('HomeView.swift')).toContain('ChatLinks(permissions: { selectSettingsPane(.privacy); nav.page = .settings }');
    const box = read('AskBox.swift');
    expect(box).toContain('ChatLinks(permissions: actions.openPermissions)');
    expect(box).toContain('openPermissions: { [weak self] in selectSettingsPane(.privacy); self?.openWindow(.settings) }');
    expect(read('SettingsPage.swift')).toContain('func selectSettingsPane(_ item: SettingsItem) { UserDefaults.standard.set(item.rawValue, forKey: "settingsPane") }');
  });

  // R7 leftovers: Start, Report and the helper's own start failure say a fixed plain line. The raw reason (errno,
  // exception text) and any home path go to helper.log only. Settings > Privacy shows the plain sentence once.
  it('R7: Start, Report and the helper start failure never show raw errors or paths', () => {
    const control = read('StephenControl.swift');
    // What `done` (or launch's return) shows: no exception text, errno or path. The `log(...)` lines (helper.log) may keep them.
    expect(control).not.toMatch(/(done\(|return )"[^"\n]*\\\((error\.localizedDescription|String\(cString: strerror|launchInfoPath|logPath|home)/);
    for (const [name, text] of [
      ['LAUNCH_INFO_MISSING', "Stephen Helper doesn't know where Stephen is yet. To fix it, run this command in Terminal, then try again:\\nstephen install-helper"],
      ['LISTEN_START_FAILED', "Couldn't start Stephen right now. Try again in a moment."],
      ['REPORT_RUN_FAILED', "Couldn't make the problem report right now."],
    ]) {
      expect(control).toContain(`let ${name} = "${text}"`);
      expect(control).toMatch(new RegExp(`(done\\(|return )${name}\\b`));
    }
    const main = read('main.swift');
    expect(main).not.toContain('setProblem("error:');
    expect(main).toContain('statusMenu?.setProblem(HELPER_START_FAILED)');
    expect(main).toMatch(/let HELPER_START_FAILED = "[^"\\]*"/); // a fixed line: no interpolation, no path
    const settings = read('SettingsPage.swift');
    expect(settings).not.toContain('"Could not delete them: \\(');
    expect(settings).not.toContain('"Could not change it: \\(');
  });

  // R7: a failed menu or doctor request (phone link, Zen, speed, doctor) says what failed in a plain sentence.
  it('StephenControl has no raw "error" fallback; each menu and doctor failure has its own plain line', () => {
    const control = read('StephenControl.swift');
    expect(control).not.toContain('?? "error"');
    for (const [fn, name, text] of [
      ['phoneText', 'PHONE_LINK_FAILED', "Couldn't change the phone link right now."],
      ['zenProblem', 'ZEN_OPEN_FAILED', "Couldn't open Zen for Stephen right now."],
      ['latencyText', 'SPEED_FAILED', "Couldn't load the speed report right now."],
      ['doctorText', 'DOCTOR_FAILED', "Couldn't run the doctor checks right now."],
    ]) {
      expect(control.match(new RegExp(`func ${fn}\\([\\s\\S]*?\\n\\}`))?.[0] ?? '').toContain(`plainFailure(msg.message, ${name})`);
      expect(control).toContain(`let ${name} = "${text}"`);
    }
  });

  it('F9a: the setup sheet shows only fixed lines by code word, never runs the install command, and the status parser keeps an allow-list', () => {
    const sheet = read('OnboardingSheet.swift');
    const control = read('StephenControl.swift');
    expect(sheet).not.toMatch(/Process\(|\.run\(\)|NSAppleScript|launchPath/); // the sheet runs nothing
    expect(sheet).toContain('let CLAUDE_CODE_PAGE = "https://claude.com/claude-code"'); // the link only, as stephen setup and the guide
    expect(sheet).not.toMatch(/npm install|curl |install\.sh|brew install/);
    for (const w of ['missing', 'signed_out', 'ok', 'checking', 'no_launch_info']) expect(sheet).toContain(`case "${w}": return "`);
    expect(sheet).toContain('Text(verbatim: claudeSetupLine(claude))');
    expect(control).toContain('p.arguments = [info.cli, "setup", "--status"]');
    expect(control).toContain('p.standardError = FileHandle.nullDevice');
    expect(control).toContain('let SETUP_CLAUDE_WORDS: Set<String> = ["missing", "signed_out", "ok"]');
    expect(read('MainWindow.swift')).toContain('@AppStorage("onboarded") private var onboarded = false');
  });

  it('F9b: the models step streams code-word progress only and shows fixed lines', () => {
    const sheet = read('OnboardingSheet.swift');
    const control = read('StephenControl.swift');
    expect(control).toContain('p.arguments = [info.cli, "voice-setup", "--json-progress"]');
    expect(control).toContain('let MODEL_EVENTS: Set<String> = ["downloading", "extracting", "installed", "done", "failed"]');
    expect(control.match(/p\.standardError = FileHandle\.nullDevice/g)?.length).toBeGreaterThanOrEqual(2);
    for (const e of ['downloading', 'extracting', 'installed']) expect(sheet).toContain(`case "${e}": return "`);
    expect(sheet).toContain('default: return "The download stopped. Check the internet, then press Try again.');
    expect(sheet).toContain('Text(verbatim: modelSetupLine(models, progress))');
    expect(sheet).toContain('PrimaryButton(progress?.event == "failed" ? "Try again" : "Download")');
    expect(sheet).toContain('.frame(width: 560, height: 560'); // fits the 860 x 640 minimum window (scrolls inside)
  });

  it('F9c: permissions are read from macOS, Run setup again reopens the sheet, one download per helper, its own line per failure', () => {
    const sheet = read('OnboardingSheet.swift');
    const control = read('StephenControl.swift');
    for (const k of ['Privacy_Microphone', 'Privacy_ListenEvent', 'Privacy_Accessibility']) expect(sheet).toContain(k);
    expect(sheet).toContain('AVCaptureDevice.authorizationStatus(for: .audio) == .authorized');
    expect(sheet).toContain('case "input": return CGPreflightListenEventAccess()');
    for (const r of ['keywords', 'busy', 'config']) expect(sheet).toContain(`case "${r}": return "`);
    expect(control).toContain('let MODEL_FAIL_REASONS: Set<String> = ["download", "keywords", "busy", "config"]');
    expect(control).toContain('if setupWatchers.count > 1 {');
    expect(read('SettingsPage.swift')).toContain('QuietButton("Run setup again") { UserDefaults.standard.set(false, forKey: "onboarded") }');
    expect(read('MainWindow.swift')).toContain('.onChange(of: onboarded) { if !$0 { showSetup = true } }');
    expect(read('Info.plist')).toContain('NSMicrophoneUsageDescription'); // requestAccess needs it, or the app quits
    expect(sheet).toContain('Microphone: press Ask now (macOS adds apps to that list only when they ask).'); // no + for the mic list
  });

  it('#189: Settings uses the Mac controls: every switch shows its label on the theme accent, no StephenSwitch', () => {
    const settings = read('SettingsPage.swift');
    const appearance = read('AppearanceSettings.swift');
    expect(settings).toContain('Toggle("Speak replies out loud", isOn: bind(\\.speak)).tint(t.accent)');
    expect(settings).toContain('Toggle("Explain steps as you go", isOn: bind(\\.explain)).tint(t.accent)');
    expect(settings).toContain('Toggle("Start Stephen at login", isOn: on).tint(t.accent)'); // F5
    expect(appearance).toContain('.tint(t.accent)');
    expect(appearance).toContain('Text(verbatim: "Follow the Mac")');
    expect(appearance).toContain('Text(verbatim: "Light by day, Dark at night. The window and the Ask box change together.")');
    for (const src of [settings, appearance]) expect(src).not.toContain('labelsHidden().toggleStyle');
    expect(settings).not.toContain('FormRow("Speak replies out loud")');
    expect(read('Components/Controls.swift')).not.toContain('StephenSwitch');
    // Segmented stays for the memory page (Show memory as); Settings no longer uses it.
    expect(read('MemoryPage.swift')).toContain('Segmented("Show memory as"');
  });

  it('Settings > Model and effort sends model.set (alias or name, and an effort level)', () => {
    expect(client).toContain('type: "model.set", model: model, effort: effort');
    expect(read('SettingsPage.swift')).toContain('model.saveModel(model: name, effort: effort)');
  });

  it('P2 control: the helper owns the listener (not the window), refuses duplicates and a Terminal listener, has the permissions it needs', () => {
    const main = read('main.swift');
    expect(main).toContain('let stephenControl = StephenControl(home: home, log: log)');
    expect(main).toContain('"Start Stephen"');
    expect(main).toContain('control.start(report)');
    expect(client).toContain('if case .running = listener { return pressed(button, "already running", "Stephen is already running.", done) }');
    expect(client).toContain('LOCAL_PEERPID');
    expect(client).toContain('p.arguments = [info.cli, "listen"]');
    expect(client).toContain('st.st_mode & 0o022 == 0');
    for (const r of ['.phoneOn(', '.phoneOff(', '.zenOpen(', '.doctorRun(']) expect(client).toContain(r);
    const plist = read('Info.plist');
    expect(plist).toContain('NSMicrophoneUsageDescription');
    expect(plist).toContain('NSAppleEventsUsageDescription');
  });

  it('#202 C1: app.sock reconnect backs off to 10 s and goes back to 3 s on Start, Retry, open and app.sock', () => {
    // The body of one Swift func: from its signature to the first line that closes it (two-space indent).
    const body = (src: string, sig: string) => {
      const i = src.indexOf(sig);
      expect(i, sig).toBeGreaterThanOrEqual(0);
      return src.slice(i, src.indexOf('\n  }\n', i));
    };
    const appClient = read('AppClient.swift');
    expect(read('Core.swift')).toContain('let APP_RETRY_MAX_SECONDS = 10.0');
    for (const sig of ['func opened(_ who: String) {', 'func retry() {', 'func resetRetry() {']) {
      expect(body(appClient, sig), sig).toContain('retryDelay = APP_RETRY_SECONDS');
    }
    expect(body(read('StephenControl.swift'), 'private func launch() -> String? {')).toContain('onStart?()');
    expect(read('main.swift')).toMatch(/stephenControl\.onStart = \{[^}\n]*resetRetry\(\)[^}\n]*\}/);
    // While offline: a file check every 3 s at most; app.sock newly there means connect now.
    const retry = body(appClient, 'private func scheduleRetry() {');
    expect(retry).toContain('min(APP_RETRY_SECONDS, retryTarget - retryWaited)');
    expect(retry).toContain('FileManager.default.fileExists(atPath: self.socketPath)');
    expect(retry).toContain('if appeared || self.retryWaited >= self.retryTarget { self.connect() }');
  });

  it('the window opens from the menu, --open-window and the open_window command', () => {
    const main = read('main.swift');
    expect(main).toContain('"Open Stephen…"');
    expect(main).toContain('"--open-window"');
    expect(main).toContain('core.onOpenWindow');
    expect(window).toContain('NSApp.activate(ignoringOtherApps: true)');
    expect(window).toContain('setFrameAutosaveName');
    expect(window).toContain('isReleasedWhenClosed = false');
    expect(read('Core.swift')).toContain('case "open_window": return .openWindow');
  });

  // The palette's allow list (plan 7.3, review of #246). Any member of model or control (any spacing, line breaks,
  // trailing closures), any free function call, raw requests and rebinding model or control to another name.
  const PALETTE_MEMBERS = ['startNewChat', 'refreshHistory', 'refreshJobs', 'refreshMemoryPage', 'loadOlderHistory', 'runDoctor', 'confirms', 'configPath'];
  // Step e's Conversations source reads the loaded history (both private(set) in AppModel) and formats it. Reads only:
  // none sends a request or changes state (checked in the Conversations source test).
  const PALETTE_READS = ['history', 'audit', 'parseDate', 'sourceLabel', 'timeText'];
  const PALETTE_FREE_CALLS = ['openConfigFile', 'doctorText', 'conversationRows'];
  function paletteCallProblems(src: string): string[] {
    const code = src.replace(/\/\/[^\n]*/g, '');  // comments say "model" too
    const bad: string[] = [];
    const allowed = [...PALETTE_MEMBERS, ...PALETTE_READS];
    for (const m of code.matchAll(/\b(model|control)\s*\.\s*(\w+)/g)) if (!allowed.includes(m[2] ?? '')) bad.push(`${m[1]}.${m[2]}`);
    for (const m of code.matchAll(/(?<![.\w@])([a-z]\w*)\s*\(/g)) {
      const name = m[1] ?? '';
      const swiftOrLocal = ['if', 'for', 'switch', 'guard', 'return', 'init', 'min', 'max', 'move', 'run', 'close', 'items', 'filter', 'contains', 'lowercased', 'map', 'zip'];
      if (PALETTE_FREE_CALLS.includes(name) || swiftOrLocal.includes(name)) continue;
      if (new RegExp(`func ${name}\\b`).test(code)) continue;  // the palette's own private helpers
      bad.push(`${name}(`);
    }
    for (const m of code.matchAll(/appRequestOnce|AppRequest\.|\brequest\(/g)) bad.push(m[0]);
    for (const m of code.matchAll(/=\s*(model|control)\b(?!\s*\.)/g)) bad.push(`rebinds ${m[1]}`);
    return bad;
  }

  it('review of #246: the two safety labels keep the old look; a held Return sends once', () => {
    const chat = read('Components/ChatThread.swift');
    expect(chat).toContain('Text(verbatim: "Needs your OK").safetyLabelStyle(t)');
    expect(chat).toContain('Text(verbatim: problemLabel(bubble.steps)).safetyLabelStyle(t)');
    // #185: the eyebrow role is 12 pt regular ink-2, and the safety labels never use it.
    const theme = read('Theme.swift');
    expect(theme).toContain('static var eyebrow: Font { return Font.system(size: 12 + bump) }');
    expect(theme).toContain('return self.font(TypeScale.eyebrow).foregroundColor(t.ink2)');
    expect(chat).not.toMatch(/"Needs your OK"\)\.eyebrowStyle|problemLabel\(bubble\.steps\)\)\.eyebrowStyle/);
    // UI v4 step b (#139, [DEV REVIEW]): the question card has a 1.5 pt warn outline all round, solid fill, no glass.
    const card = chat.match(/struct ConfirmMessage: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(card).toContain('.overlay(RoundedRectangle(cornerRadius: Corner.list).stroke(t.warn, lineWidth: 1.5))');
    expect(card).toContain('.background(RoundedRectangle(cornerRadius: Corner.list).fill(t.surface2))');
    expect(card).not.toMatch(/glass|Material|shadow|stephenAnimation|withAnimation|transition/);
    // #139: the question appears without animation: the Ask box card height, the scroll to it, and Home's glide.
    const follow = read('AskBox.swift').match(/private func follow\(_ h: CGFloat\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    expect(follow).toContain('if cardHeight == 0 || reduceMotion || !model.confirms.isEmpty { cardHeight = h; return }');
    expect(follow.indexOf('!model.confirms.isEmpty')).toBeLessThan(follow.indexOf('withAnimation'));
    expect(chat).toContain('.onChange(of: model.confirms.first?.id) { _ in proxy.scrollTo("end", anchor: .bottom) }');
    const home = read('HomeView.swift');
    expect(home).toContain('private var glide: Bool { return model.thread.isEmpty && !model.isWorking }');
    // The glide never reads the questions, so a question arriving mid-chat cannot start an animation (review of #252).
    expect(home.match(/private var glide: Bool \{([^\n]*)\}/)?.[1]).not.toContain('confirms');
    expect(home).toContain('.stephenAnimation(Motion.bar, value: glide)');
    expect(home).not.toContain('value: empty)');
    expect(read('Theme.swift')).toContain('.font(TypeScale.size(11, weight: .medium)).tracking(0.88).textCase(.uppercase)');
    const field = read('Components/Controls.swift').match(/struct AskField: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(field).toMatch(/onKeyPress\(keys: \[\.return\], phases: \.repeat\) \{ press in\s*press\.modifiers\.contains\(\.shift\) \? \.ignored : \.handled/);
  });

  it('⌘K palette allow-list test catches planted calls', () => {
    for (const planted of [
      'control.start { _ in }', 'control.phoneOn { _ in }', 'appRequestOnce(appSocketPath, .phoneOn("p")) { _ in }',
      'model\n  .clearHistory()', 'let m = model; m.forgetMemory("x")', 'model . sendChat("x")', 'model.openConversation(r.entry.conv)', 'model.editAndResend(q)', 'model.request(.confirmAnswer("a", confirmId: "b", approve: true)) { _ in }',
    ]) expect(paletteCallProblems(`struct P { func go() { ${planted} } }`), planted).not.toEqual([]);
    expect(paletteCallProblems('struct P { func go() { control.runDoctor { nav.doctor = doctorText($0) }; model.startNewChat() } }')).toEqual([]);
  });

  // UI v4 step a, docs/research/UI-V4-IA-PLAN.md section 7.5.6: the palette is an allow list, not a block list.
  it('⌘K palette: only allow-listed calls, never an answer, no default button, rows verbatim', () => {
    const pal = read('Palette.swift');
    expect(paletteCallProblems(pal)).toEqual([]);
    for (const m of pal.matchAll(/\bactions\.(\w+)/g)) expect(['ask'], m[0]).toContain(m[1]);
    for (const m of pal.matchAll(/\bnav\.(\w+)\s*=[^=]/g)) expect(['page', 'draft', 'paletteOpen', 'doctor', 'conversationQuery', 'conversationOpen'], m[0]).toContain(m[1]);
    for (const m of pal.matchAll(/ThemeStore\.shared\.(\w+)/g)) expect(['pick', 'setFollowMac'], m[0]).toContain(m[1]);
    // No answer, no Allow (not even disabled), nothing sent to the model, no shortcut that could reach the card.
    expect(pal).not.toMatch(/\bAllow\b|\bDeny\b|approve|answerConfirm|denyFirstConfirm|confirmAnswer|sendChat|confirms\.first|keyboardShortcut|\.defaultAction/);
    // Results are data: every Text is Text(verbatim:).
    expect(pal.match(/\bText\((?!verbatim:)/g)).toBeNull();
    // Return runs only the selected row; Esc only closes the palette; a row closes the palette before it runs.
    expect(pal).toContain('.onSubmit { run(items) }');
    expect(pal).toContain('.onKeyPress(.escape) { close(); return .handled }');
    expect(pal).toContain('private func close() { nav.paletteOpen = false }');
    expect(pal).toMatch(/let item = items\[selected\]\s*close\(\)\s*item\.run\(\)/);
    // The Ask row only fills Home's composer.
    expect(pal).toContain('if !q.isEmpty { nav.draft = q }');
  });

  // UI v4 step e, plan 7.2 and 7.5.3 ([DEV REVIEW]): the palette's Conversations source.
  it('⌘K palette Conversations source: the page\'s rows and search, at most 5, verbatim, navigate only', () => {
    const pal = read('Palette.swift');
    const conv = pal.match(/private func conversations\(_ q: String\) -> \[PaletteItem\] \{([\s\S]*?)\n  \}/)?.[1] ?? '';
    // Only for typed words, local over the loaded history, the same rows and search as the page, never more than 5.
    expect(conv).toContain('guard !q.isEmpty else { return [] }');
    expect(conv).toContain('conversationRows(model.history, audit: model.audit, parse: model.parseDate, query: q).prefix(5)');
    expect(conv.match(/prefix\(/g)).toHaveLength(1);
    expect(pal).toContain('return list + matching(goTo, q) + conversations(q) + matching(appActions, q)');
    // What you said, verbatim, one line; source · time under it.
    expect(conv).toContain('title: r.entry.said');
    expect(conv).toContain('detail: "\\(model.sourceLabel(r.entry.source)) · \\(model.timeText(r.entry.ts))"');
    expect(pal).toContain('Text(verbatim: item.title).font(TypeScale.body).foregroundColor(t.ink).lineLimit(1).truncationMode(.tail)');
    expect(pal).toContain('if let d = item.detail { Text(verbatim: d)');
    // A result only navigates: the query, the open row, the page. Nothing else.
    const run = conv.match(/\) \{\n([\s\S]*?)\n      \}/)?.[1] ?? '';
    expect(run.split('\n').map((l) => l.trim())).toEqual([
      'nav.conversationQuery = q', 'nav.conversationOpen = r.entry.id', 'nav.page = .conversations',
    ]);
    // The reads it uses send nothing and change nothing.
    const appClient = read('AppClient.swift');
    for (const sig of ['func parseDate(_ iso: String) -> Date? {', 'func timeText(_ iso: String) -> String {', 'func sourceLabel(_ source: String) -> String {']) {
      const i = appClient.indexOf(sig);
      expect(i, sig).toBeGreaterThanOrEqual(0);
      expect(appClient.slice(i, appClient.indexOf('\n  }\n', i)), sig).not.toMatch(/request\(|assign\(|self\.\w+ =/);
    }
    for (const v of ['history', 'audit']) expect(appClient).toContain(`@Published private(set) var ${v}:`);
    expect(read('MainWindow.swift')).toContain('@Published var conversationQuery = ""\n  @Published var conversationOpen: String? = nil');
  });

  // UI v4 step e, plan 6.2.
  it('Conversations (step e): intro, chips on top of conversationMatches, S5 rows, verbatim, Load older', () => {
    // The row's VoiceOver label is verbatim, never a literal with third-party text (LocalizedStringKey).
    const convPage = read('ConversationsPage.swift');
    expect(convPage).toContain('.accessibilityLabel(Text(verbatim: [eyebrow, name, status?.word ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")))');
    // Sidebar and ⌘2 clear the palette's query and open row; the palette jump sets them (#255 review).
    expect(read('MainWindow.swift')).toContain('if p == .conversations { nav.conversationQuery = ""; nav.conversationOpen = nil }');
    expect(convPage).not.toMatch(/accessibilityLabel\("[^"]*\\\(/);
    const conv = read('ConversationsPage.swift');
    expect(conv).toContain('Text(verbatim: "The list is saved on this Mac.")');
    expect(conv).toContain('let CONVERSATIONS_EMPTY = "Nothing yet. Ask Stephen something and it shows here."');
    // Chips: All, Refused, Failed, drawn with Memory's Tag.
    expect(conv).toMatch(/let CONVERSATION_FILTERS = \[\s*MemoryFilter\(id: "all", title: "All"\), MemoryFilter\(id: "refused", title: "Refused"\), MemoryFilter\(id: "failed", title: "Failed"\),\s*\]/);
    expect(conv).toContain('ForEach(CONVERSATION_FILTERS) { f in Tag(f.title, selected: filter == f.id) { filter = f.id }.fixedSize() }');
    // The filter is a pure filter on top of conversationMatches: the search runs first, for every row.
    const rows = conv.match(/func conversationRows\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(rows).toMatch(/\.filter \{ r in\s*guard conversationMatches\(r\.entry, lines: r\.lines, query: query\) else \{ return false \}/);
    expect(rows).toContain('case "refused": return r.lines.contains { $0.status == .refused }');
    expect(rows).toContain('case "failed": return r.entry.outcome == "error" || r.lines.contains { $0.status == .failed }');
    const page = conv.match(/struct ConversationsPage: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(page).toContain('conversationsShown(model.conversations, audit: model.audit, parse: model.parseDate, query: nav.conversationQuery,');
    // #548: a conversation is shown when any of its turns passes the same search and chip.
    const shown = conv.match(/func conversationsShown\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(shown).toContain('conversationRows(all.flatMap { $0.entries }, audit: audit, parse: parse, query: query, filter: filter)');
    expect(shown).toContain('return all.filter { c in c.entries.contains { hits.contains($0.id) } }');
    expect(page).not.toMatch(/\.filter \{/);
    expect(page).toContain('TextField("Search conversations", text: $nav.conversationQuery)');
    expect(page).toContain('QuietButton("Load older") { model.loadOlderHistory() }');
    // All conversation text is data: no Markdown, no links.
    expect(conv.match(/\bText\((?!verbatim:)/g)).toBeNull();
    expect(conv).not.toMatch(/AttributedString|LocalizedStringKey|Link\(/);
  });

  it('#190: day headings; the row holds source and time, the name, and Refused or Failed only', () => {
    const conv = read('ConversationsPage.swift');
    const row = conv.match(/struct ConversationRow: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    // One Button, no chevron, no step line, no other button. The status is the shared one: Refused or Failed, else none.
    expect(row.match(/Button\(/g)).toHaveLength(1);
    expect(row).not.toMatch(/chevron|StepMark|QuietButton|Image\(/);
    expect(read('Components/Lists.swift')).toMatch(/if refused \{ return \("Refused", \.warn\) \}\s*if failed \{ return \("Failed", \.bad\) \}\s*return nil/);
    const page = conv.match(/struct ConversationsPage: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(page).toContain('ForEach(dayGroups(rows, date: { model.parseDate($0.newest.ts) }, now: Date()), id: \\.title) { day in');
    expect(page).toContain('GroupedList(day.title) {');
    // The opened chat shows each turn's steps, refusals included, where they happened.
    const stored = read('AppClient.swift').match(/private func showStored[\s\S]*?\n  \}/)?.[0] ?? '';
    expect(stored).toContain('conversationLines(entry: e, audit: audit, parse: parseDate)');
    expect(stored).toContain('if !e.reply.isEmpty || !steps.isEmpty {');
  });

  it('⌘K palette: while open, the question card buttons and its Esc are off; the banner stays above it', () => {
    const box = read('AskBox.swift');
    const buttons = box.match(/struct ConfirmButtons: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(buttons).toContain('@Environment(\\.paletteOpen) var paletteOpen');
    expect(buttons).toContain('.disabled(!live || paletteOpen)');
    expect(buttons).toContain('try? await Task.sleep(nanoseconds: 750_000_000)');  // the 0.75 s delay is unchanged
    expect(buttons).not.toContain('keyboardShortcut');
    const chat = read('Components/ChatThread.swift');
    expect(chat).toContain('@Environment(\\.paletteOpen) var paletteOpen');
    expect(chat).toContain('Button("") { model.denyFirstConfirm() }.keyboardShortcut(.cancelAction).disabled(paletteOpen)');
    // Off by default (the Ask box never sets it); only the main window sets it, from nav.paletteOpen.
    expect(read('Palette.swift')).toMatch(/struct PaletteOpenKey: EnvironmentKey \{\s*static let defaultValue = false/);
    const setters = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'))
      .filter((f) => read(f).includes('.environment(\\.paletteOpen'));
    expect(setters).toEqual(['MainWindow.swift']);
    const main = read('MainWindow.swift');
    expect(main).toContain('.environment(\\.paletteOpen, nav.paletteOpen)');
    // Layout: toolbar, banner, then the page with the palette in its overlay. The banner is not in the overlay.
    expect(main).toMatch(/WindowToolbar\(model: model, nav: nav\)\s*if !model\.confirms\.isEmpty \{ questionBanner \}\s*detail\.frame/);
    const overlay = main.match(/\.overlay\(alignment: \.top\) \{([\s\S]*?)\n          \}/)?.[1] ?? '';
    expect(overlay).toContain('CommandPalette(');
    expect(overlay).not.toContain('questionBanner');
    // No view in the window gives the palette a default button.
    for (const f of ['Palette.swift', 'MainWindow.swift', 'HomeView.swift']) expect(read(f), f).not.toContain('.defaultAction');
    // App menu (plan 5.3): ⌘K is "Search and actions…", which brings the main window forward first. Ask Stephen stays.
    const app = read('AppWindow.swift');
    expect(app).toContain('NSMenuItem(title: "Search and actions…", action: #selector(paletteClicked(_:)), keyEquivalent: "k")');
    expect(app).toContain('NSMenuItem(title: "Ask Stephen", action: #selector(askClicked(_:)), keyEquivalent: " ")');
    expect(app).toContain('ask.keyEquivalentModifierMask = [.control, .option, .command]');
    expect(app).toMatch(/func paletteClicked\(_ sender: Any\?\) \{\s*show\(\)\s*nav\.paletteOpen = true/);
  });

  it('glass (UI v4 section 8): sidebar, toolbar and palette only; tints and alphas are the checked ones; solid fallbacks', () => {
    const script = join(helperSourceDir(), '..', 'scripts', 'glass-contrast.mjs');
    execFileSync(process.execPath, [script], { stdio: 'pipe' });  // throws if any text pair is under 4.5:1
    const src = readFileSync(script, 'utf8');
    const theme = read('Theme.swift');
    const alpha = src.match(/export const ALPHA = \{([^}]*)\}/)?.[1] ?? '';
    const pairs = [...alpha.matchAll(/(\w+): \[([\d.]+), ([\d.]+)\]/g)];
    expect(pairs.map((m) => m[1])).toEqual(['sidebar', 'toolbar', 'palette']);
    for (const [, k, light, dark] of pairs) expect(theme).toContain(`case .${k}: return (${light}, ${dark})`);
    for (const [name, sidebar, ground] of [...src.matchAll(/(\w+): \{ dark: \w+, sidebar: '(\w+)', ground: '(\w+)'/g)].map((m) => [m[1], m[2], m[3]])) {
      expect(theme, name).toMatch(new RegExp(`case \\.${name}:[\\s\\S]*?ground: Color\\(hex: 0x${ground}\\)[\\s\\S]*?sidebar: Color\\(hex: 0x${sidebar}\\)`));
    }
    expect(theme).toContain('if reduceTransparency || contrast == .increased {');
    const uses = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'))
      .flatMap((f) => [...read(f).matchAll(/\.glassBackground\(\.(\w+)\)/g)].map((m) => `${f}:${m[1]}`));
    expect(uses.sort()).toEqual(['MainWindow.swift:sidebar', 'MainWindow.swift:toolbar', 'Palette.swift:palette']);
    // The question card, the banner and the Recording on sign stay solid.
    expect(read('Components/ChatThread.swift')).not.toContain('glassBackground');
    expect(read('AskBox.swift')).not.toContain('glassBackground');
  });
});
