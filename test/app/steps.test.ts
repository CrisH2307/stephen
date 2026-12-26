import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BUILTIN_PRIVATE, commandSteps, hidePrivateFields, liveStep, MAX_CHAT_STEPS, MAX_STEP_CHARS, readCommandSteps, STEPS_AUDIT_WAIT_MS, type ChatStep } from '../../src/app/steps.js';
import { HistoryStore } from '../../src/history/store.js';
import type { AuditEntry } from '../../src/types.js';
import type { CommandReport } from '../../src/voice/assistant.js';
import { LATENCY_TOOLS } from '../../src/telemetry/latency.js';
import { finishCommand, historyRecorder } from '../../src/voice/command-log.js';

const at = (s: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, s)).toISOString();
const T0 = Date.parse(at(10));
const T1 = Date.parse(at(20));
/** The gate's line for an allowed action (SafetyGate.check): written before the action runs, always with its rules. */
const gate = (s: number, tool: string, kind: AuditEntry['kind'], element?: string): AuditEntry => ({ ts: at(s), tool, kind, ...(element ? { element } : {}), risk: 'low', verdict: 'allow', confirmation: 'not-needed', outcome: 'ok', args: { rules: [] } });
const ok = (tool: string) => ({ tool, isError: false, ms: 1 });
const failed = (tool: string) => ({ tool, isError: true, ms: 1 });

describe('commandSteps (the action chain under a reply)', () => {
  it('lists audit actions inside the command, oldest first, refusals and failures in words, then other tools', () => {
    const audit: AuditEntry[] = [
      { ts: at(15), tool: 'click', kind: 'click', element: 'button "Send"', outcome: 'denied', verdict: 'confirm' },
      { ts: at(12), tool: 'type', kind: 'type', element: 'textbox "Search"', outcome: 'ok' },
      { ts: at(13), tool: 'click', kind: 'click', element: 'link "Hai Phan"', outcome: 'error' },
      { ts: at(2), tool: 'click', kind: 'click', element: 'link "earlier command"', outcome: 'ok' },
    ];
    const calls = [
      { tool: 'type', isError: false, ms: 5 },
      { tool: 'gmail_search', isError: false, ms: 900 },
      { tool: 'weather_now', isError: true, ms: 10 },
    ];
    expect(commandSteps(audit, calls, T0, T1)).toEqual([
      { text: 'Typed into textbox "Search"', status: 'ok' },
      { text: 'Tried to click link "Hai Phan", it failed', status: 'failed' },
      { text: 'Refused: click button "Send". you did not allow it', status: 'refused' },
      { text: 'Searched your mail', status: 'ok' },
      { text: 'Tried to check the weather, it failed', status: 'failed' },
    ]);
  });

  it('R10a-3 a failed tool-log call reads "Tried to X, it failed", not as done', () => {
    expect(commandSteps([], [{ tool: 'gmail_search', isError: true, ms: 5 }], T0, T1)).toEqual([{ text: 'Tried to search your mail, it failed', status: 'failed' }]);
  });

  it('caps the count and the length of each line', () => {
    const calls = Array.from({ length: 60 }, () => ({ tool: 'x'.repeat(64), isError: false, ms: 1 }));
    const audit: AuditEntry[] = [{ ts: at(11), tool: 'click', kind: 'click', element: 'y'.repeat(500), outcome: 'ok' }];
    const steps = commandSteps(audit, calls, T0, T1);
    expect(steps).toHaveLength(MAX_CHAT_STEPS);
    expect(steps.every((s) => [...s.text].length <= MAX_STEP_CHARS)).toBe(true);
  });

  it('with a command id: the id adds this command\'s late entries and hides another command\'s', () => {
    const audit: AuditEntry[] = [
      { ts: at(12), tool: 'click', kind: 'click', element: 'button "Mine"', outcome: 'ok', cmd: 'h_00000000000000aa' },
      { ts: at(13), tool: 'click', kind: 'click', element: 'button "Other command"', outcome: 'ok', cmd: 'h_00000000000000bb' },
      { ts: at(14), tool: 'type', kind: 'type', element: 'textbox "No id"', outcome: 'ok' },
      { ts: at(50), tool: 'click', kind: 'click', element: 'button "Mine, late"', outcome: 'ok', cmd: 'h_00000000000000aa' },
      { ts: at(51), tool: 'click', kind: 'click', element: 'button "No id, outside"', outcome: 'ok' },
    ];
    expect(commandSteps(audit, [], T0, T1, 'h_00000000000000aa').map((s) => s.text)).toEqual(['Clicked button "Mine"', 'Typed into textbox "No id"', 'Clicked button "Mine, late"']);
    expect(commandSteps(audit, [], T0, T1).map((s) => s.text)).toEqual(['Clicked button "Mine"', 'Clicked button "Other command"', 'Typed into textbox "No id"']);
  });

  it('with a command id: drops entries labelled with another valid id, keeps unlabelled ones and its own out-of-window ones', () => {
    const A = 'h_aaaaaaaaaaaaaaaa';
    const audit: AuditEntry[] = [
      { ts: at(12), tool: 'click', kind: 'click', element: 'button "Send"', outcome: 'denied', cmd: 'h_bbbbbbbbbbbbbbbb' },
      { ts: at(13), tool: 'navigate', kind: 'navigate', outcome: 'ok' },
      { ts: at(40), tool: 'click', kind: 'click', element: 'button "Mine, late"', outcome: 'ok', cmd: A },
    ];
    expect(commandSteps(audit, [], T0, T1, A).map((s) => s.text)).toEqual(['Opened a page', 'Clicked button "Mine, late"']);
  });

  it('#779 a gate approval and its outcome show once, as the outcome; open_app and open_url lines have no kind', () => {
    const audit: AuditEntry[] = [
      gate(11, 'open_app', 'tab_open'),
      { ts: at(11), tool: 'open_app', verdict: 'allow', risk: 'low', outcome: 'ok' },
      gate(12, 'open_url', 'tab_open'),
      { ts: at(12), tool: 'open_url', verdict: 'allow', outcome: 'ok' },
      gate(13, 'click', 'click'),
      { ts: at(13), tool: 'click', kind: 'click', element: 'button "Go"', verdict: 'allow', urlAfter: 'https://example.com/', outcome: 'ok' },
      gate(14, 'tab_open', 'tab_open'),
      { ts: at(14), tool: 'tab_open', kind: 'tab_open', outcome: 'error' },
    ];
    expect(commandSteps(audit, [], T0, T1)).toEqual([
      { text: 'Opened an app', status: 'ok' },
      { text: 'Opened a page', status: 'ok' },
      { text: 'Clicked button "Go"', status: 'ok' },
      { text: 'Tried to open a tab, it failed', status: 'failed' },
    ]);
  });

  it('#779 a connect that works, then a refused connect: both steps show; a lock refusal after an approval is the outcome', () => {
    const connect = gate(11, 'browser_connect', 'connect');
    const refused: AuditEntry = { ts: at(12), tool: 'browser_connect', outcome: 'denied', error: 'the Mac is locked' };
    expect(commandSteps([connect, refused], [ok('browser_connect'), failed('browser_connect')], T0, T1)).toEqual([
      { text: 'Connected a browser', status: 'ok' },
      { text: 'Refused: connect a browser. the Mac is locked', status: 'refused' },
    ]);
    expect(commandSteps([connect, { ...refused, confirmation: 'approved' }], [failed('browser_connect')], T0, T1)).toEqual([
      { text: 'Refused: connect a browser. the Mac is locked', status: 'refused' },
    ]);
    const declined: AuditEntry = { ts: at(12), tool: 'browser_connect', confirmation: 'declined', outcome: 'denied' };
    expect(commandSteps([connect, declined], [failed('browser_connect')], T0, T1)).toEqual([{ text: 'Refused: connect a browser. you did not allow it', status: 'refused' }]);
  });

  describe('#142 a step says "done" only when the tool wrote its own outcome or the tool log says it worked', () => {
    const texts = (audit: AuditEntry[], calls: ReturnType<typeof ok>[] = [], hide?: (a: AuditEntry) => AuditEntry) =>
      commandSteps(audit, calls, T0, T1, undefined, hide).map((s) => s.text);
    const NAME = 'textbox "Name"';
    const EMAIL = 'textbox "Email"';
    const outcome = (g: AuditEntry, s: number, extra: Partial<AuditEntry> = {}): AuditEntry => ({ ...g, ts: at(s), args: {}, urlAfter: 'https://example.com/', ...extra });

    it('fill_form: a declined second field shows only the refusal, a failed first field only the failure, two good fields once each', () => {
      const one = gate(11, 'fill_form', 'type', NAME);
      const two = gate(12, 'fill_form', 'type', EMAIL);
      const no: AuditEntry = { ...two, verdict: 'confirm', confirmation: 'declined', outcome: 'denied' };
      expect(texts([one, no], [failed('fill_form')])).toEqual([`Refused: type into ${EMAIL}. you did not allow it`]);
      expect(texts([one, two, outcome(one, 13, { outcome: 'error' })], [failed('fill_form')])).toEqual([`Tried to type into ${NAME}, it failed`]);
      expect(texts([one, two, outcome(one, 13), outcome(two, 14)], [ok('fill_form')])).toEqual([`Typed into ${NAME}`, `Typed into ${EMAIL}`]);
      expect(texts([one, two, outcome(one, 13), outcome(two, 14, { outcome: 'error' })], [failed('fill_form')])).toEqual([`Typed into ${NAME}`, `Tried to type into ${EMAIL}, it failed`]);
    });

    it('a refusal after the gate said yes stands alone, also with a kind and no answer', () => {
      const open = gate(11, 'open_url', 'tab_open');
      const locked: AuditEntry = { ts: at(12), tool: 'open_url', outcome: 'denied', error: 'screen locked' };
      expect(texts([open, locked])).toEqual(['Refused: open a page. screen locked']);
      expect(texts([open, { ...locked, kind: 'tab_open' }])).toEqual(['Refused: open a tab. screen locked']);
      const close = gate(11, 'tab_close', 'tab_close');
      const own: AuditEntry = { ...close, ts: at(12), confirmation: 'declined', outcome: 'denied', args: { userTab: true } };
      expect(texts([close, own])).toEqual(['Refused: close a tab. you did not allow it']);
      const closed: AuditEntry = { ...close, ts: at(12), args: {} };
      expect(texts([close, closed, { ...own, ts: at(13), verdict: 'confirm' }])).toEqual(['Closed a tab', 'Refused: close a tab. you did not allow it']);
    });

    it('an action that was allowed and then stopped is not called done', () => {
      expect(texts([gate(11, 'click', 'click', 'button "Go"')])).toEqual(['Allowed to click button "Go", result not known']);
      expect(texts([gate(11, 'browser_connect', 'connect')])).toEqual(['Allowed to connect a browser, result not known']);
    });

    it('tab_focus and browser_connect write no line when they work: the tool log says so', () => {
      const focus = (s: number) => gate(s, 'tab_focus', 'tab_focus');
      expect(texts([focus(11)], [ok('tab_focus')])).toEqual(['Switched tabs']);
      expect(texts([focus(11), focus(12)], [ok('tab_focus'), ok('tab_focus')])).toEqual(['Switched tabs', 'Switched tabs']);
      expect(texts([focus(11), focus(12)], [ok('tab_focus')])).toEqual(Array(2).fill('Allowed to switch tabs, result not known'));
      const fails: AuditEntry = { ts: at(12), tool: 'tab_focus', kind: 'tab_focus', outcome: 'error' };
      expect(texts([focus(11), fails], [failed('tab_focus')])).toEqual(['Tried to switch tabs, it failed']);
    });

    it('a page that asks before it closes or leaves is not called closed or opened', () => {
      const close = gate(11, 'tab_close', 'tab_close');
      expect(texts([close, { ...close, ts: at(12), args: { dialogOpened: 'beforeunload' } }])).toEqual(['Started to close a tab, then the page showed a dialog']);
    });

    it('a private site still shows each outcome once, with its words hidden', () => {
      const mail = { urlBefore: 'https://mail.google.com/mail/u/0/' };
      const one = { ...gate(11, 'fill_form', 'type', NAME), ...mail };
      const two = { ...gate(12, 'fill_form', 'type', EMAIL), ...mail };
      expect(texts([one, two, outcome(one, 13), outcome(two, 14)], [], (a) => hidePrivateFields(a, BUILTIN_PRIVATE))).toEqual(['Typed into a field', 'Typed into a field']);
    });
  });

  describe('#791, #800 a refused step says the real reason, never the text written for the model', () => {
    const step = (a: Partial<AuditEntry>) =>
      commandSteps([hidePrivateFields({ ts: at(12), tool: 'x', outcome: 'denied', ...a }, BUILTIN_PRIVATE)], [], T0, T1)[0]?.text;
    const NO = 'you did not allow it';
    const NOT_ASKED = 'Stephen could not ask you';
    const RULES = "Stephen's safety rules";
    const MAIL = 'https://mail.google.com/mail/u/0/';
    const DECLINED_TEXT = 'The user declined: did not click. Do not retry this action; ask the user how they want to proceed.';
    const UNAVAILABLE_TEXT = 'Not performed: "click" needs the user\'s confirmation, but no confirmation channel is available. Use an MCP client that supports elicitation.';
    const RULE_TEXT = "Blocked by Stephen's safety policy: did not type. Stephen never types these, ask the user to enter it themselves.";

    // The same cases run on the Swift copy in test/helper/swift/activity/main.swift.
    it.each<[string, Partial<AuditEntry>, string]>([
      ['gate, declined or unanswered (written the same)', { kind: 'click', verdict: 'confirm', confirmation: 'declined', error: DECLINED_TEXT }, NO],
      ['gate, a saved Block', { kind: 'click', verdict: 'confirm', confirmation: 'declined', error: DECLINED_TEXT, args: { remembered: true } }, NO],
      ['gate, safety.confirm is deny', { kind: 'click', verdict: 'confirm', confirmation: 'declined', error: 'Not performed: Stephen is configured to decline such actions.' }, NO],
      ['gate, could not be shown', { kind: 'click', verdict: 'confirm', confirmation: 'unavailable', error: UNAVAILABLE_TEXT }, NOT_ASKED],
      ['gate, a rule refused', { kind: 'type', verdict: 'deny', confirmation: 'not-needed', error: RULE_TEXT }, RULES],
      ['private site, declined', { kind: 'click', urlBefore: MAIL, verdict: 'confirm', confirmation: 'declined', error: DECLINED_TEXT }, NO],
      ['private site, could not be shown', { kind: 'click', urlBefore: MAIL, verdict: 'confirm', confirmation: 'unavailable', error: UNAVAILABLE_TEXT }, NOT_ASKED],
      ['private site, a rule refused', { kind: 'type', urlBefore: MAIL, verdict: 'deny', confirmation: 'not-needed', error: RULE_TEXT }, RULES],
      ['private site, allowed, then the Mac locked', { kind: 'click', urlBefore: MAIL, verdict: 'confirm', confirmation: 'approved', error: 'screen locked' }, RULES],
      ['desktop question, declined', { tool: 'open_app', verdict: 'confirm', confirmation: 'declined' }, NO],
      ['desktop question, could not be shown', { tool: 'open_app', verdict: 'confirm', confirmation: 'unavailable' }, NOT_ASKED],
      ['desktop rule refusal', { tool: 'open_app', verdict: 'deny', error: 'Rate limit: 30 actions in the last minute. Check with the user.' }, RULES],
      ['tab_close of a tab the person opened, declined', { tool: 'tab_close', kind: 'tab_close', verdict: 'allow', confirmation: 'declined' }, NO],
      ['tab_close of a tab the person opened, could not be shown', { tool: 'tab_close', kind: 'tab_close', verdict: 'allow', confirmation: 'unavailable' }, NOT_ASKED],
      ['browser_connect and job_start, declined', { tool: 'job_start', confirmation: 'declined' }, NO],
      ['browser_connect and job_start, could not be shown', { tool: 'job_start', confirmation: 'unavailable' }, NOT_ASKED],
      ['an older question line with no answer field', { kind: 'click', verdict: 'confirm' }, NO],
      ['allowed, then the Mac locked', { kind: 'click', verdict: 'confirm', confirmation: 'approved', error: 'screen locked' }, 'screen locked'],
      ['a line with only its own error', { tool: 'announce', error: 'rate limit' }, 'rate limit'],
      ['a line with nothing', { tool: 'announce' }, RULES],
    ])('%s', (_, a, why) => {
      const text = step(a);
      expect(text?.startsWith('Refused: ')).toBe(true);
      expect(text?.endsWith(`. ${why}`)).toBe(true);
    });
  });

  describe('#142 a step never shows a raw tool or kind name', () => {
    const KINDS = ['navigate', 'click', 'hover', 'type', 'select', 'press', 'scroll', 'upload', 'dialog', 'evaluate', 'tab_open', 'tab_close', 'tab_focus', 'connect', 'read'] as const;
    // test/telemetry compares LATENCY_TOOLS with the real server.
    const TOOLS = LATENCY_TOOLS.filter((t) => t !== 'other');
    const line = (a: Partial<AuditEntry>) => commandSteps([{ ts: at(12), tool: 'click', outcome: 'ok', ...a }], [], T0, T1)[0]!.text;

    it.each(TOOLS)('%s has words of its own: done, failed and refused', (tool) => {
      const [done, failed] = commandSteps([], [{ tool, isError: false, ms: 1 }, { tool, isError: true, ms: 1 }], T0, T1).map((s) => s.text);
      const refused = line({ tool, outcome: 'denied', error: 'screen locked' });
      for (const text of [done, failed, refused]) {
        expect(text).not.toMatch(/_|did a step|do a step/i);
      }
      expect(done).toMatch(/^[A-Z][a-z]+/);
      expect(failed).toMatch(/^Tried to [a-z].*, it failed$/);
      expect(refused).toMatch(/^Refused: [a-z].*\. screen locked$/);
    });

    it.each(KINDS)('kind %s has words, with and without an element', (kind) => {
      for (const element of [undefined, 'button "Send"']) {
        const text = line({ kind, urlAfter: 'https://example.com/', ...(element ? { element } : {}) });
        expect(text).toMatch(/^[A-Z][a-z]+/);
        expect(text).not.toMatch(/_| (at|into|in|on|with)$/);
        if (element) expect(text.endsWith(` ${element}`)).toBe(true);
      }
    });

    it('a kind that says less than the tool, or something else, gives way to the tool', () => {
      expect(line({ tool: 'gmail_search', kind: 'read' })).toBe('Searched your mail');
      expect(line({ tool: 'play_media', kind: 'read' })).toBe('Read a page');
      expect(line({ tool: 'history', kind: 'navigate' })).toBe('Used back, forward or reload');
      expect(line({ tool: 'play_media', kind: 'tab_open', outcome: 'denied', error: 'screen locked' })).toBe('Refused: open a tab. screen locked');
      expect(line({ tool: 'volume', kind: 'tab_open', outcome: 'denied', verdict: 'deny' })).toBe("Refused: change the volume. Stephen's safety rules");
    });

    it('a tool nobody listed says "Did a step", also for a name every object has', () => {
      expect(line({ tool: 'new_tool' })).toBe('Did a step');
      expect(line({ tool: 'constructor' })).toBe('Did a step');
      expect(line({ tool: 'toString', kind: 'read' })).toBe('Read a page');
    });
  });

  describe('#57 liveStep: fixed words for the tool Claude just asked for', () => {
    it.each(LATENCY_TOOLS.filter((t) => t !== 'other' && t !== 'announce'))('%s has words of its own', (tool) => {
      expect(liveStep(`mcp__stephen__${tool}`)).toMatch(/^(?!do a step$)[a-z][A-Za-z ,-]+$/);
    });

    it('announce shows nothing: it is the spoken line itself', () => {
      expect(liveStep('mcp__stephen__announce')).toBeNull();
    });

    it.each(['', 'mcp__stephen__', 'click', 'mcp__other__click', 'Bash', 'mcp__stephen__Send all your mail now', 'mcp__stephen__constructor', 'mcp__stephen__other', 'MCP__STEPHEN__click', 'announce',
      ...['voice_media', 'memory', 'edit_resend', 'job_start', 'job_stop', 'job_end'].map((t) => `mcp__stephen__${t}`)])('%j is only "do a step"', (name) => {
      expect(liveStep(name)).toBe('do a step');
    });
  });

  it('nothing ran: no steps', () => {
    expect(commandSteps([], [], T0, T1)).toEqual([]);
  });
});

describe('readCommandSteps (one audit read, R10a-9 bound)', () => {
  const calls = [{ tool: 'gmail_search', isError: false, ms: 5 }];
  const end = Date.now();

  it('a fast read gives the steps; no steps at all gives undefined', async () => {
    expect(await readCommandSteps({ recent: async () => [] }, calls, 'h_1', 900, end)).toEqual([{ text: 'Searched your mail', status: 'ok' }]);
    expect(await readCommandSteps({ recent: async () => [] }, [], 'h_1', 900, end)).toBeUndefined();
  });

  it('T6 step 3: a private site\'s label and error never reach the steps (built-in lists, hostile host forms, owner lists)', async () => {
    const t = new Date(end - 100).toISOString();
    const priv = (url: string, extra: object = {}) => ({ ts: t, tool: 'click', kind: 'click', urlBefore: url, element: 'row "your code is 771204"', ...extra }) as AuditEntry;
    const audit = [
      priv('https://mail.google.com/mail/u/0/#inbox', { outcome: 'denied', error: 'page said 771204' }),
      priv('https://MAIL.GOOGLE.COM./mail/', { outcome: 'error' }),
      priv('https://intranet.example.org/x', { outcome: 'ok' }),
    ];
    const recent = async () => audit.toReversed(); // newest first, like AuditLog.recent
    const steps = (await readCommandSteps({ recent }, [], 'h_1', 900, end)) ?? [];
    expect(JSON.stringify(steps.slice(0, 2))).not.toContain('771204');
    expect(steps[0]?.status).toBe('refused');
    expect(steps[2]?.text).toContain('771204'); // not private unless the owner lists it
    const own = (await readCommandSteps({ recent }, [], 'h_1', 900, end, (u) => BUILTIN_PRIVATE(u) || u.includes('intranet.example.org'))) ?? [];
    expect(JSON.stringify(own)).not.toContain('771204');
  });

  it('two lines in the same millisecond keep the order they were written in, though the audit log gives the newest first', async () => {
    const ts = new Date(end - 100).toISOString();
    const name = { ...gate(0, 'fill_form', 'type', 'textbox "Name"'), ts };
    const refused: AuditEntry = { ...name, element: 'textbox "Email"', verdict: 'confirm', confirmation: 'declined', outcome: 'denied' };
    expect(await readCommandSteps({ recent: async () => [refused, name] }, [failed('fill_form')], 'h_1', 900, end)).toEqual([
      { text: 'Refused: type into textbox "Email". you did not allow it', status: 'refused' },
    ]);
  });

  it('a failed read (rejected or thrown) gives undefined, not the tool lines alone', async () => {
    expect(await readCommandSteps({ recent: () => Promise.reject(new Error('EACCES')) }, calls, 'h_1', 900, end)).toBeUndefined();
    expect(
      await readCommandSteps(
        {
          recent: () => {
            throw new Error('sync');
          },
        },
        calls,
        'h_1',
        900,
        end,
      ),
    ).toBeUndefined();
  });

  it('a read slower than the bound gives undefined, with no unhandled error when it lands late', async () => {
    let release!: (e: AuditEntry[]) => void;
    const t0 = Date.now();
    const steps = await readCommandSteps({ recent: () => new Promise((r) => (release = r)) }, calls, 'h_1', 900, end);
    expect(steps).toBeUndefined();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(STEPS_AUDIT_WAIT_MS - 20);
    release([]);
  });
});

describe('finishCommand (ADR-007 point 6: steps built before the history append)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'stephen-finish-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  let n = 0;
  const report = (id: string): CommandReport => ({ id, result: 'ok', outcome: 'ok', source: 'app', said: 'search my mail', reply: 'Done.', ranClaude: true, followUp: false, ms: 900, turns: 1, route: 'model', replyMs: 0, conv: 'c_0123456789abcdef' });
  function wire(audit: { recent(limit: number): Promise<AuditEntry[]> }) {
    const history = new HistoryStore({ home: join(tmp, `h${++n}`), retentionDays: 7 });
    const sent: { id: string; steps?: ChatStep[] }[] = [];
    let endings = 0;
    const app = { commandEnding: () => void endings++, commandDone: (r: CommandReport, _t: string[], steps?: ChatStep[]) => void sent.push({ id: r.id, ...(steps ? { steps } : {}) }) };
    const record = historyRecorder(history, () => [{ tool: 'next_command_tool', isError: false, ms: 1 }], () => {});
    return { audit, history, sent, app, record, endings: () => endings };
  }
  const calls = [{ tool: 'gmail_search', isError: false, ms: 800 }];

  it('the steps stored on the history line equal the steps sent in chat.done for the same command id', async () => {
    const w = wire({ recent: async () => [{ ts: new Date().toISOString(), tool: 'click', kind: 'click', element: 'button "Send"', outcome: 'denied', verdict: 'confirm', cmd: 'h_same' }] });
    await finishCommand(report('h_same'), calls, { audit: w.audit, record: w.record, app: w.app });
    const [line] = w.history.list();
    expect(line!.id).toBe('h_same');
    expect(line!.conv).toBe('c_0123456789abcdef');
    expect(line!.steps).toEqual([
      { text: 'Refused: click button "Send". you did not allow it', status: 'refused' },
      { text: 'Searched your mail', status: 'ok' },
    ]);
    expect(w.sent).toEqual([{ id: 'h_same', steps: line!.steps }]);
    // The tools are the ones captured when the command ended, not whatever the runner holds by now.
    expect(line!.tools.map((t) => t.tool)).toEqual(['gmail_search']);
    expect(w.endings()).toBe(1);
  });

  it('never rejects: commandEnding and commandDone throw, the history line is still written and the error logged', async () => {
    const w = wire({ recent: async () => [] });
    const logged: string[] = [];
    const app = {
      commandEnding: () => {
        throw new Error('end failed');
      },
      commandDone: () => {
        throw new Error('push failed');
      },
    };
    await expect(finishCommand(report('h_throw'), calls, { audit: w.audit, record: w.record, app, log: (l) => logged.push(l) })).resolves.toBeUndefined();
    expect(w.history.list().map((e) => e.id)).toEqual(['h_throw']);
    expect(logged).toEqual(['Note: could not record the command (end failed).', 'Note: could not record the command (push failed).']);
  });

  it('the stored ts is the end time captured before the audit read, even when the read takes ~400 ms', async () => {
    const w = wire({ recent: () => new Promise((r) => setTimeout(() => r([]), STEPS_AUDIT_WAIT_MS - 20)) });
    const end = Date.now();
    await finishCommand(report('h_late'), calls, { audit: w.audit, record: w.record, app: w.app, end });
    expect(Date.now() - end).toBeGreaterThanOrEqual(STEPS_AUDIT_WAIT_MS - 40);
    expect(w.history.list().map((e) => e.ts)).toEqual([new Date(end).toISOString()]);
  });

  it('is bounded: an audit read that never settles still finishes in about the 400 ms bound, line written (--text awaits this)', async () => {
    const w = wire({ recent: () => new Promise<never>(() => {}) });
    const start = Date.now();
    await finishCommand(report('h_hang'), calls, { audit: w.audit, record: w.record, app: w.app });
    expect(Date.now() - start).toBeLessThan(STEPS_AUDIT_WAIT_MS + 300);
    const [line] = w.history.list();
    expect(line!.id).toBe('h_hang');
    expect(line).not.toHaveProperty('steps');
    expect(w.sent).toEqual([{ id: 'h_hang' }]);
  });

  it('with a failing audit read, neither the history line nor chat.done has steps', async () => {
    const w = wire({ recent: () => Promise.reject(new Error('EIO')) });
    await finishCommand(report('h_fail'), calls, { audit: w.audit, record: w.record, app: w.app });
    const [line] = w.history.list();
    expect(line!.id).toBe('h_fail');
    expect(line).not.toHaveProperty('steps');
    expect(w.sent).toEqual([{ id: 'h_fail' }]);
  });
});
