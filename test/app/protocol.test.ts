/** app.sock protocol v1 request validation (src/app/protocol.ts). */
import { describe, expect, it } from 'vitest';
import {
  APP_CHAT_MAX_CHARS,
  APP_REMEMBERABLE_MAX,
  APP_REQUEST_TYPES,
  encodeAppMessage,
  parseAppRequest,
  userCharCount,
  type ParsedRequest,
} from '../../src/app/protocol.js';

const line = (o: unknown) => JSON.stringify(o);

describe('parseAppRequest', () => {
  const valid: [string, unknown, unknown][] = [
    ['hello', { id: 'a1', type: 'hello', version: '1' }, { id: 'a1', type: 'hello', version: '1' }],
    ['chat.send', { id: 'a2', type: 'chat.send', text: 'open youtube' }, { id: 'a2', type: 'chat.send', text: 'open youtube' }],
    ['chat.send at the cap', { id: 'a', type: 'chat.send', text: 'x'.repeat(APP_CHAT_MAX_CHARS) }, expect.objectContaining({ type: 'chat.send' })],
    ['chat.send: 2000 emoji (grapheme count)', { id: 'a', type: 'chat.send', text: '👍🏽'.repeat(2000) }, expect.objectContaining({ type: 'chat.send' })],
    ['chat.stop', { id: 'a', type: 'chat.stop' }, { id: 'a', type: 'chat.stop' }],
    ['history.list bare', { id: 'a', type: 'history.list' }, { id: 'a', type: 'history.list' }],
    ['history.list nulls dropped', { id: 'a', type: 'history.list', before: null, limit: null }, { id: 'a', type: 'history.list' }],
    [
      'history.list full',
      { id: 'a', type: 'history.list', before: '2026-11-01T09:12:05.000Z', limit: 100 },
      { id: 'a', type: 'history.list', before: '2026-11-01T09:12:05.000Z', limit: 100 },
    ],
    ['history.clear', { id: 'a', type: 'history.clear' }, { id: 'a', type: 'history.clear' }],
    ['memory.list', { id: 'a', type: 'memory.list' }, { id: 'a', type: 'memory.list' }],
    ['memory.update', { id: 'a', type: 'memory.update', memId: 'm3', text: 'x' }, { id: 'a', type: 'memory.update', memId: 'm3', text: 'x' }],
    ['memory.forget', { id: 'a', type: 'memory.forget', memId: 'm3' }, { id: 'a', type: 'memory.forget', memId: 'm3' }],
    ['memory.clear', { id: 'a', type: 'memory.clear' }, { id: 'a', type: 'memory.clear' }],
    ['settings.get', { id: 'a', type: 'settings.get' }, { id: 'a', type: 'settings.get' }],
    ['settings.set', { id: 'a', type: 'settings.set', values: { length: 'detailed', tone: 'formal', speak: false, explain: true, voice: 'say' } }, { id: 'a', type: 'settings.set', values: { length: 'detailed', tone: 'formal', speak: false, explain: true, voice: 'say' } }],
    ['model.set', { id: 'a', type: 'model.set', model: 'haiku', effort: 'low', x: 1 }, { id: 'a', type: 'model.set', model: 'haiku', effort: 'low' }],
    ['model.set effort only', { id: 'a', type: 'model.set', effort: 'default' }, { id: 'a', type: 'model.set', effort: 'default' }],
    ['replay.set', { id: 'a', type: 'replay.set', enabled: true, x: 1 }, { id: 'a', type: 'replay.set', enabled: true }],
    ['echo.set', { id: 'a', type: 'echo.set', enabled: true, x: 1 }, { id: 'a', type: 'echo.set', enabled: true }],
    ['browser.set zen', { id: 'a', type: 'browser.set', browser: 'zen', x: 1 }, { id: 'a', type: 'browser.set', browser: 'zen' }],
    ['browser.set chrome', { id: 'a', type: 'browser.set', browser: 'chrome' }, { id: 'a', type: 'browser.set', browser: 'chrome' }],
    ['replay.delete', { id: 'a', type: 'replay.delete', x: 1 }, { id: 'a', type: 'replay.delete' }],
    ['audit.recent', { id: 'a', type: 'audit.recent', limit: 200 }, { id: 'a', type: 'audit.recent', limit: 200 }],
    ['accounts.status', { id: 'a', type: 'accounts.status', x: 1 }, { id: 'a', type: 'accounts.status' }],
    ['jobs.list', { id: 'a', type: 'jobs.list', x: 1 }, { id: 'a', type: 'jobs.list' }],
    ['jobs.stop', { id: 'a', type: 'jobs.stop', jobId: '2026-11-05-write-my-report', x: 1 }, { id: 'a', type: 'jobs.stop', jobId: '2026-11-05-write-my-report' }],
    ['window.open', { id: 'a', type: 'window.open' }, { id: 'a', type: 'window.open' }],
    ['media.key', { id: 'a', type: 'media.key', action: 'pause', x: 1 }, { id: 'a', type: 'media.key', action: 'pause' }],
    ['history.conversation', { id: 'a', type: 'history.conversation', conv: 'c_0123456789abcdef', x: 1 }, { id: 'a', type: 'history.conversation', conv: 'c_0123456789abcdef' }],
    ['extra fields are dropped', { id: 'a', type: 'chat.stop', text: 'ignored', evil: true }, { id: 'a', type: 'chat.stop' }],
  ];
  it.each(valid)('accepts %s', (_name, msg, req) => {
    expect(parseAppRequest(line(msg))).toEqual({ kind: 'request', req });
  });

  const invalid: [string, string, ParsedRequest][] = [
    ['not JSON', '{oops', { kind: 'invalid', message: 'not JSON' }],
    ['an array', '[1]', { kind: 'invalid', message: 'not a JSON object' }],
    ['null', 'null', { kind: 'invalid', message: 'not a JSON object' }],
    ['no type', line({ id: 'a' }), { kind: 'invalid', id: 'a', message: 'missing "type"' }],
    ['no id', line({ type: 'hello', version: '1' }), { kind: 'invalid', message: expect.stringContaining('needs an "id"') as unknown as string }],
    ['numeric id', line({ id: 7, type: 'chat.stop' }), { kind: 'invalid', message: expect.stringContaining('needs an "id"') as unknown as string }],
    ['over-long id', line({ id: 'x'.repeat(65), type: 'chat.stop' }), { kind: 'invalid', message: expect.stringContaining('needs an "id"') as unknown as string }],
    ['hello without version', line({ id: 'a', type: 'hello' }), { kind: 'invalid', id: 'a', message: 'version must be a string' }],
    ['media.key with a bad action', line({ id: 'a', type: 'media.key', action: 'launch' }), { kind: 'invalid', id: 'a', message: 'action must be play, pause, toggle, next or previous' }],
    ['chat.send without text', line({ id: 'a', type: 'chat.send' }), { kind: 'invalid', id: 'a', message: 'text must be a string' }],
    ['chat.send too long', line({ id: 'a', type: 'chat.send', text: 'x'.repeat(2001) }), { kind: 'invalid', id: 'a', message: 'text is too long (2000 characters at most)' }],
    ['history.list limit 101', line({ id: 'a', type: 'history.list', limit: 101 }), { kind: 'invalid', id: 'a', message: 'limit must be a whole number from 1 to 100' }],
    ['history.list limit 0', line({ id: 'a', type: 'history.list', limit: 0 }), { kind: 'invalid', id: 'a', message: 'limit must be a whole number from 1 to 100' }],
    ['history.list limit 1.5', line({ id: 'a', type: 'history.list', limit: 1.5 }), { kind: 'invalid', id: 'a', message: 'limit must be a whole number from 1 to 100' }],
    ['history.list bad before', line({ id: 'a', type: 'history.list', before: 'yesterday' }), { kind: 'invalid', id: 'a', message: 'before must be an ISO date/time' }],
    ['audit.recent limit 201', line({ id: 'a', type: 'audit.recent', limit: 201 }), { kind: 'invalid', id: 'a', message: 'limit must be a whole number from 1 to 200' }],
    ['audit.recent limit "5"', line({ id: 'a', type: 'audit.recent', limit: '5' }), { kind: 'invalid', id: 'a', message: 'limit must be a whole number from 1 to 200' }],
    ['memory.update without memId', line({ id: 'a', type: 'memory.update', text: 'x' }), { kind: 'invalid', id: 'a', message: 'memId must be a memory id like "m7"' }],
    ['memory.update without text', line({ id: 'a', type: 'memory.update', memId: 'm1' }), { kind: 'invalid', id: 'a', message: 'text must be a string' }],
    ['memory.forget numeric memId', line({ id: 'a', type: 'memory.forget', memId: 7 }), { kind: 'invalid', id: 'a', message: 'memId must be a memory id like "m7"' }],
    ['jobs.stop without jobId', line({ id: 'a', type: 'jobs.stop' }), { kind: 'invalid', id: 'a', message: 'jobId must be a job folder name like 2026-11-05-write-my-report' }],
    ['jobs.stop with a path', line({ id: 'a', type: 'jobs.stop', jobId: '../../etc/passwd' }), { kind: 'invalid', id: 'a', message: 'jobId must be a job folder name like 2026-11-05-write-my-report' }],
    ['settings.set unknown key', line({ id: 'a', type: 'settings.set', values: { evil: true } }), { kind: 'invalid', id: 'a', message: 'unknown setting "evil"' }],
    ['settings.set bad tone', line({ id: 'a', type: 'settings.set', values: { tone: 'pirate' } }), { kind: 'invalid', id: 'a', message: 'tone must be one of casual, friendly, formal' }],
    ['settings.set no values', line({ id: 'a', type: 'settings.set' }), { kind: 'invalid', id: 'a', message: 'values must be an object' }],
    ['replay.set without enabled', line({ id: 'a', type: 'replay.set' }), { kind: 'invalid', id: 'a', message: 'enabled must be true or false' }],
    ['replay.set "true" as text', line({ id: 'a', type: 'replay.set', enabled: 'true' }), { kind: 'invalid', id: 'a', message: 'enabled must be true or false' }],
    ['echo.set "true" as text', line({ id: 'a', type: 'echo.set', enabled: 'true' }), { kind: 'invalid', id: 'a', message: 'enabled must be true or false' }],
    ['browser.set without browser', line({ id: 'a', type: 'browser.set' }), { kind: 'invalid', id: 'a', message: 'browser must be zen or chrome' }],
    ['browser.set safari', line({ id: 'a', type: 'browser.set', browser: 'safari' }), { kind: 'invalid', id: 'a', message: 'browser must be zen or chrome' }],
    ['browser.set "Chrome" with a capital', line({ id: 'a', type: 'browser.set', browser: 'Chrome' }), { kind: 'invalid', id: 'a', message: 'browser must be zen or chrome' }],
    ['browser.set a list', line({ id: 'a', type: 'browser.set', browser: ['zen'] }), { kind: 'invalid', id: 'a', message: 'browser must be zen or chrome' }],
    ['model.set empty', line({ id: 'a', type: 'model.set' }), { kind: 'invalid', id: 'a', message: 'give a model or an effort' }],
    ['model.set bad model', line({ id: 'a', type: 'model.set', model: 'haiku; rm -rf /' }), { kind: 'invalid', id: 'a', message: 'model must be a model alias or name like "haiku"' }],
    ['model.set bad effort', line({ id: 'a', type: 'model.set', effort: 'turbo' }), { kind: 'invalid', id: 'a', message: 'effort must be default or one of low, medium, high, xhigh, max' }],
    ['history.conversation bad conv', line({ id: 'a', type: 'history.conversation', conv: '../x' }), { kind: 'invalid', id: 'a', message: 'conv must be a conversation id like c_0123456789abcdef' }],
    ['memory.update huge text', line({ id: 'a', type: 'memory.update', memId: 'm3', text: 'x'.repeat(5000) }), { kind: 'invalid', id: 'a', message: 'text is too long (2000 characters at most)' }],
  ];
  it.each(invalid)('refuses %s', (_name, raw, expected) => {
    expect(parseAppRequest(raw)).toEqual(expected);
  });

  it('unknown types are ignored, with or without an id', () => {
    expect(parseAppRequest(line({ id: 'a', type: 'shell.exec', cmd: 'rm' }))).toEqual({ kind: 'unknown', type: 'shell.exec' });
    expect(parseAppRequest(line({ type: 'future.thing' }))).toEqual({ kind: 'unknown', type: 'future.thing' });
  });

  it('memory.add is gone: a window or any local process cannot add a memory over app.sock (an unknown type)', () => {
    expect(parseAppRequest(line({ id: 'a', type: 'memory.add', text: 'my gym is goodlife' }))).toEqual({ kind: 'unknown', type: 'memory.add' });
  });

  it('knows every request type of the table plus window.open, the confirm pair and the P2 control requests', () => {
    expect([...APP_REQUEST_TYPES].sort()).toEqual(
      ['audit.recent', 'chat.send', 'chat.stop', 'chat.new', 'accounts.status', 'hello', 'history.clear', 'history.list', 'jobs.list', 'latency.get', 'jobs.stop', 'memory.clear', 'memory.forget', 'memory.list', 'memory.update', 'settings.get', 'settings.set', 'model.set', 'window.open', 'confirm.ask', 'confirm.answer', 'phone.on', 'phone.off', 'zen.open', 'doctor.run', 'usage.get', 'personal.summary', 'memory.graph', 'memory.suggestions', 'memory.propose', 'memory.keep', 'memory.skip', 'memory.usage', 'replay.set', 'replay.delete', 'media.key', 'chat.resume', 'chat.resume.cancel', 'chat.edit', 'history.versions', 'history.conversation', 'history.deleteVersion', 'jobs.edit', 'browser.set', 'echo.set', 'permissions.list', 'permissions.set'].sort(),
    );
  });

  it('confirm.ask / confirm.answer / hello confirms: shapes and caps', () => {
    const id = '0b6f3c1e-7a2d-4c55-9f10-2b8e4d6a9c01';
    expect(parseAppRequest(JSON.stringify({ id: 'h', type: 'hello', version: '1', confirms: true }))).toEqual({ kind: 'request', req: { id: 'h', type: 'hello', version: '1', confirms: true } });
    expect(parseAppRequest(JSON.stringify({ id: 'h', type: 'hello', version: '1', confirms: 'yes' }))).toEqual({ kind: 'request', req: { id: 'h', type: 'hello', version: '1' } });
    expect(parseAppRequest(JSON.stringify({ id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 120000, extra: 1 }))).toEqual({
      kind: 'request',
      req: { id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 120000 },
    });
    expect(parseAppRequest(JSON.stringify({ id: 'g1', type: 'confirm.ask', title: 'x'.repeat(201), body: 'b', timeoutMs: 1000 })).kind).toBe('invalid');
    expect(parseAppRequest(JSON.stringify({ id: 'g1', type: 'confirm.ask', title: 't', body: 'x'.repeat(4001), timeoutMs: 1000 })).kind).toBe('invalid');
    expect(parseAppRequest(JSON.stringify({ id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 999 })).kind).toBe('invalid');
    expect(parseAppRequest(JSON.stringify({ id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 3600001 })).kind).toBe('invalid');
    expect(parseAppRequest(JSON.stringify({ id: 'a', type: 'confirm.answer', confirmId: id, approve: true }))).toEqual({ kind: 'request', req: { id: 'a', type: 'confirm.answer', confirmId: id, approve: true } });
    expect(parseAppRequest(JSON.stringify({ id: 'a', type: 'confirm.answer', confirmId: id, approve: 'yes' })).kind).toBe('invalid');
    expect(parseAppRequest(JSON.stringify({ id: 'a', type: 'confirm.answer', confirmId: 'c1', approve: true })).kind).toBe('invalid');
  });

  it('#139 confirm.ask cmd: a command id is kept; anything else is dropped and the question is still asked', () => {
    const ask = { id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 120000 };
    const cmd = 'h_0123456789abcdef';
    expect(parseAppRequest(JSON.stringify({ ...ask, cmd }))).toEqual({ kind: 'request', req: { ...ask, cmd } });
    for (const bad of ['', 'h_0123456789ABCDEF', `${cmd} `, 'app', 5, null, { id: cmd }, [cmd]]) {
      expect(parseAppRequest(JSON.stringify({ ...ask, cmd: bad })), JSON.stringify(bad)).toEqual({ kind: 'request', req: ask });
    }
  });

  it('#547 confirm.ask rememberable: at most 8 exact {host, rule} pairs; a bad shape makes the whole ask invalid', () => {
    const ask = { id: 'g1', type: 'confirm.ask', title: 't', body: 'b', timeoutMs: 120000 };
    const pair = { host: 'gemini.google.com', rule: 'high-risk-key' };
    expect(parseAppRequest(line({ ...ask, rememberable: [{ ...pair, label: 'x' }] }))).toEqual({ kind: 'request', req: { ...ask, rememberable: [pair] } });
    expect(parseAppRequest(line({ ...ask, rememberable: null }))).toEqual({ kind: 'request', req: ask });
    const eight = Array.from({ length: APP_REMEMBERABLE_MAX }, (_, i) => ({ host: `h${i}.example.com`, rule: 'high-risk-key' }));
    expect(parseAppRequest(line({ ...ask, rememberable: eight }))).toMatchObject({ kind: 'request', req: { rememberable: eight } });
    // A well-formed pair the floor refuses is not a shape error: the listener refuses it when the owner answers.
    expect(parseAppRequest(line({ ...ask, rememberable: [{ host: 'mail.google.com', rule: 'upload' }] }))).toMatchObject({ kind: 'request' });
    const message = `rememberable must be a list of at most ${APP_REMEMBERABLE_MAX} pairs of an exact host and a rule id`;
    for (const bad of [
      [...eight, pair],
      pair,
      'gemini.google.com',
      [{ host: 'Gemini.Google.com', rule: 'high-risk-key' }],
      [{ host: 'gemini.google.com.', rule: 'high-risk-key' }],
      [{ host: 'gemini.google.com:443', rule: 'high-risk-key' }],
      [{ host: 'https://gemini.google.com', rule: 'high-risk-key' }],
      [{ host: 'gëmini.com', rule: 'high-risk-key' }],
      [{ host: 'gemini.google.com', rule: 'High-Risk-Key' }],
      [{ host: 'gemini.google.com' }],
      [pair, null],
      [['gemini.google.com', 'high-risk-key']],
    ]) {
      expect(parseAppRequest(line({ ...ask, rememberable: bad })), JSON.stringify(bad)).toEqual({ kind: 'invalid', id: 'g1', message });
    }
  });

  it('#547 confirm.answer always: only true is kept; anything but a boolean is refused', () => {
    const id = '0b6f3c1e-7a2d-4c55-9f10-2b8e4d6a9c01';
    const answer = { id: 'a', type: 'confirm.answer', confirmId: id, approve: true };
    expect(parseAppRequest(line({ ...answer, always: true }))).toEqual({ kind: 'request', req: { ...answer, always: true } });
    expect(parseAppRequest(line({ ...answer, always: false }))).toEqual({ kind: 'request', req: answer });
    expect(parseAppRequest(line({ ...answer, always: null }))).toEqual({ kind: 'request', req: answer });
    expect(parseAppRequest(line({ ...answer, always: 'yes' }))).toEqual({ kind: 'invalid', id: 'a', message: 'always must be true or false' });
  });

  it('#547 permissions.list takes only an id; permissions.set an exact host, a rule id and ask, allow or block', () => {
    expect(parseAppRequest(line({ id: 'p', type: 'permissions.list', host: 'x' }))).toEqual({ kind: 'request', req: { id: 'p', type: 'permissions.list' } });
    const set = { id: 'p', type: 'permissions.set', host: 'gemini.google.com', rule: 'high-risk-key', choice: 'allow' };
    expect(parseAppRequest(line({ ...set, since: '2020-01-01' }))).toEqual({ kind: 'request', req: set });
    for (const choice of ['ask', 'block']) expect(parseAppRequest(line({ ...set, choice }))).toEqual({ kind: 'request', req: { ...set, choice } });
    const refused: [Record<string, unknown>, string][] = [
      [{ host: 'Gemini.Google.com' }, 'host must be an exact site host like gemini.google.com'],
      [{ host: '*.google.com' }, 'host must be an exact site host like gemini.google.com'],
      [{ host: undefined }, 'host must be an exact site host like gemini.google.com'],
      [{ rule: 'Enter' }, 'rule must be a rule id like high-risk-key'],
      [{ rule: undefined }, 'rule must be a rule id like high-risk-key'],
      [{ choice: 'always' }, 'choice must be ask, allow or block'],
      [{ choice: undefined }, 'choice must be ask, allow or block'],
    ];
    for (const [over, message] of refused) expect(parseAppRequest(line({ ...set, ...over })), JSON.stringify(over)).toEqual({ kind: 'invalid', id: 'p', message });
  });

  it('latency.get: days is 1, 7 or 30, or left out', () => {
    expect(parseAppRequest(line({ id: 'l', type: 'latency.get', cmd: 'x' }))).toEqual({ kind: 'request', req: { id: 'l', type: 'latency.get' } });
    expect(parseAppRequest(line({ id: 'l', type: 'latency.get', days: 30 }))).toEqual({ kind: 'request', req: { id: 'l', type: 'latency.get', days: 30 } });
    for (const days of [0, 2, 7.5, '7', -1, 365]) expect(parseAppRequest(line({ id: 'l', type: 'latency.get', days })), String(days)).toMatchObject({ kind: 'invalid', message: 'days must be 1, 7 or 30' });
  });

  it('control requests take only an id; extra fields are dropped', () => {
    for (const type of ['phone.on', 'phone.off', 'zen.open', 'doctor.run', 'usage.get', 'personal.summary', 'memory.graph', 'memory.suggestions', 'memory.usage']) {
      expect(parseAppRequest(line({ id: 'c', type, cmd: 'rm -rf /' }))).toEqual({ kind: 'request', req: { id: 'c', type } });
      expect(parseAppRequest(line({ type }))).toMatchObject({ kind: 'invalid' });
    }
  });
});

describe('Memory page requests (UI-PLAN v3.1 section 7a)', () => {
  it('memory.propose takes text (capped like memory.update); extra fields such as origin are dropped', () => {
    expect(parseAppRequest(line({ id: 'p', type: 'memory.propose', text: 'I moved to Fit4Less', origin: 'canvas' }))).toEqual({
      kind: 'request',
      req: { id: 'p', type: 'memory.propose', text: 'I moved to Fit4Less' },
    });
    expect(parseAppRequest(line({ id: 'p', type: 'memory.propose' })).kind).toBe('invalid');
    expect(parseAppRequest(line({ id: 'p', type: 'memory.propose', text: 'x'.repeat(2001) })).kind).toBe('invalid');
  });

  it('memory.keep takes a proposal id and optional edited text; memory.skip an id', () => {
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep', propId: 'p3' }))).toEqual({ kind: 'request', req: { id: 'k', type: 'memory.keep', propId: 'p3' } });
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep', propId: 'p3', text: 'I moved to GoodLife' }))).toEqual({
      kind: 'request',
      req: { id: 'k', type: 'memory.keep', propId: 'p3', text: 'I moved to GoodLife' },
    });
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep', propId: 'p3', text: null }))).toEqual({ kind: 'request', req: { id: 'k', type: 'memory.keep', propId: 'p3' } });
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep', propId: 'p3', text: 7 })).kind).toBe('invalid');
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep', propId: 'm3' })).kind).toBe('invalid');
    expect(parseAppRequest(line({ id: 'k', type: 'memory.keep' })).kind).toBe('invalid');
    expect(parseAppRequest(line({ id: 's', type: 'memory.skip', propId: 'p3', text: 'x' }))).toEqual({ kind: 'request', req: { id: 's', type: 'memory.skip', propId: 'p3' } });
    expect(parseAppRequest(line({ id: 's', type: 'memory.skip', propId: 'p0' })).kind).toBe('invalid');
  });
});

describe('helpers', () => {
  it('userCharCount counts grapheme clusters and stops early past the cap', () => {
    expect(userCharCount('abc')).toBe(3);
    expect(userCharCount('👍🏽👍🏽')).toBe(2);
    expect(userCharCount('x'.repeat(10_000), 5)).toBe(6);
  });

  it('encodeAppMessage writes one line', () => {
    const l = encodeAppMessage({ type: 'heard', text: 'a\nb', source: 'voice-ptt' });
    expect(l.endsWith('\n')).toBe(true);
    expect(l.slice(0, -1)).not.toContain('\n');
  });
});
