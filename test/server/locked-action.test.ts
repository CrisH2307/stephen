/**
 * Issue #650, owner 2026-12-10: "stephen only work when unlock". On a locked Mac every page action is refused before
 * anyone is asked; reads still work. A command the lock stopped stays stopped after unlock ("follow your advice"):
 * the action already running finishes, later page actions of that command are refused, a new command acts.
 * The refusal that stops a command says LOCK_STOPPED_LINE when one of its actions already started, and LOCKED_LINE
 * when it did nothing yet. Every later refusal of that command says LOCK_STOPPED_LINE.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { LOCK_UNKNOWN_LINE, LOCKED_LINE } from '../../src/desktop/system.js';
import { SafetyGate } from '../../src/safety/gate.js';
import { writeCommandFile } from '../../src/lib/command-id.js';
import { Hub, LOCK_STOPPED_LINE } from '../../src/server/hub.js';
import type { ServerDeps } from '../../src/server/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ActionKind } from '../../src/types.js';
import { standardMac } from '../desktop/fakes.js';
import { FakeAudit, FakeGate, FakeManager, FakePage, allow, deny, element, makeEngine, setup, textOf, type SetupOptions } from './fakes.js';

const intent = 'reply to the message';
const tmp = mkdtempSync(join(tmpdir(), 'stephen-locked-action-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const ID_A = 'h_00000000000000aa';
const ID_B = 'h_00000000000000bb';

async function lockedSetup(commandId?: string, opts: SetupOptions = {}) {
  const mac = standardMac();
  const cmd = join(tmp, `command-${++n}.json`);
  if (commandId) writeCommandFile(cmd, commandId);
  const h = await setup({ ...opts, extraDeps: { desktop: mac.deps(), ...(commandId ? { commandFile: cmd } : {}) } });
  h.engine.settle = vi.fn(async () => {});
  return { mac, h, cmd };
}

/** Every page action tool, with arguments that pass its own checks. */
const PAGE_ACTIONS: Array<[string, Record<string, unknown>]> = [
  ['navigate', { tab: 'z1', url: 'https://example.com' }],
  ['history', { tab: 'z1', action: 'reload' }],
  ['click', { target: 'z1:e1' }],
  ['hover', { target: 'z1:e1' }],
  ['type', { target: 'z1:e1', text: 'hello' }],
  ['fill_form', { fields: [{ target: 'z1:e1', value: 'hello' }] }],
  ['select_option', { target: 'z1:e1', values: ['a'] }],
  ['press_key', { tab: 'z1', key: 'Enter' }],
  ['scroll', { tab: 'z1', direction: 'down' }],
  ['handle_dialog', { tab: 'z1', accept: false }],
  ['tab_close', { tab: 'z1' }],
];

function engineCalls(h: Awaited<ReturnType<typeof setup>>) {
  const e = h.engine;
  return [e.click, e.hover, e.type, e.selectOption, e.pressKey, e.scroll, e.uploadFile].reduce((s, f) => s + f.mock.calls.length, 0);
}

describe('page actions on a locked Mac (issue #650)', () => {
  it('every page action tool is refused with the locked line, audited as denied, nothing asked or done', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = true;
    for (const [tool, args] of PAGE_ACTIONS) {
      const r = await h.call(tool, { ...args, intent });
      expect(r.isError, tool).toBe(true);
      expect(textOf(r), tool).toBe(LOCKED_LINE);
      expect(h.audit.entries.at(-1), tool).toMatchObject({ tool, outcome: 'denied', error: 'screen locked' });
    }
    expect(engineCalls(h)).toBe(0);
    expect(h.gate.checks).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });

  it('an unknown lock state refuses every page action too (fails closed)', async () => {
    const { mac, h } = await lockedSetup();
    mac.osascriptFails = true;
    mac.ioreg = null;
    for (const [tool, args] of PAGE_ACTIONS) {
      expect(textOf(await h.call(tool, { ...args, intent })), tool).toBe(LOCK_UNKNOWN_LINE);
    }
    expect(engineCalls(h)).toBe(0);
    expect(h.gate.checks).toEqual([]);
  });

  it('reads still work on a locked Mac', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = true;
    for (const [tool, args] of [
      ['snapshot', { tab: 'z1' }],
      ['screenshot', { tab: 'z1' }],
      ['read_text', { tab: 'z1' }],
      ['find', { tab: 'z1', query: 'Send' }],
      ['tabs_list', {}],
    ] as const) {
      const r = await h.call(tool, args);
      expect(r.isError, `${tool}: ${textOf(r)}`).toBeFalsy();
    }
  });

  it('every kind that goes through hub.action is refused there (upload and evaluate included)', async () => {
    const mac = standardMac();
    mac.status.locked = true;
    const cfg = loadConfig({}, { HOME: '/tmp/stephen-unused', STEPHEN_HOME: '/tmp/stephen-unused/hub' });
    const manager = new FakeManager();
    const page = manager.addPage('z1', new FakePage('https://mail.example.com/inbox', 'Inbox'));
    const gate = new FakeGate();
    const audit = new FakeAudit();
    const deps = { cfg, manager, engine: makeEngine(), safetyFactory: () => ({ gate, audit }), desktop: mac.deps() } as unknown as ServerDeps;
    const hub = new Hub(deps, new McpServer({ name: 't', version: '0' }));
    const run = vi.fn(async () => undefined);
    const kinds: ActionKind[] = ['navigate', 'click', 'hover', 'type', 'select', 'press', 'scroll', 'upload', 'evaluate'];
    for (const kind of kinds) {
      const act = hub.action({ tool: kind, kind, tab: 'z1', page: page as never, intent, ref: 'z1:e1', element: element('z1:e1'), run, done: 'done' });
      await expect(act, kind).rejects.toThrow(LOCKED_LINE);
    }
    expect(run).not.toHaveBeenCalled();
    expect(gate.checks).toEqual([]);
  });

  it('an approved extra check reads the lock again too', async () => {
    const mac = standardMac();
    const cfg = loadConfig({}, { HOME: '/tmp/stephen-unused', STEPHEN_HOME: '/tmp/stephen-unused/hub' });
    const manager = new FakeManager();
    const page = manager.addPage('z1', new FakePage('https://mail.example.com/inbox', 'Inbox'));
    const gate = new FakeGate();
    gate.decide = (req) => {
      if (req.tool !== 'extra') return allow();
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    const audit = new FakeAudit();
    const deps = { cfg, manager, engine: makeEngine(), safetyFactory: () => ({ gate, audit }), desktop: mac.deps() } as unknown as ServerDeps;
    const hub = new Hub(deps, new McpServer({ name: 't', version: '0' }));
    const run = vi.fn(async () => undefined);
    const extra = { kind: 'click' as const, tool: 'extra', browser: 'zen' as const, tab: 'z1', pageUrl: 'https://mail.example.com/inbox', intent };
    const act = hub.action({ tool: 'click', kind: 'click', tab: 'z1', page: page as never, intent, extraChecks: [extra], run, done: 'done', verify: async () => {} });
    await expect(act).rejects.toThrow(LOCKED_LINE);
    expect(run).not.toHaveBeenCalled();
    expect(audit.entries.at(-1)).toMatchObject({ tool: 'click', outcome: 'denied', error: 'screen locked', confirmation: 'approved' });
  });

  it('tab_open reads the lock again after an approval: no tab opens', async () => {
    const { mac, h } = await lockedSetup();
    h.gate.decide = () => {
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    for (const args of [{ url: 'https://bank.example.com', new_tab: true }, {}]) {
      mac.status.locked = false;
      expect(textOf(await h.call('tab_open', { ...args, intent }))).toBe(LOCKED_LINE);
      expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'tab_open', outcome: 'denied', error: 'screen locked' });
    }
    expect(h.manager.opened.size).toBe(0);
  });

  it('fill_form, tab_close and handle_dialog (accept) read the lock again after an approval', async () => {
    const { mac, h } = await lockedSetup();
    h.gate.decide = () => {
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    const refusedAfterApproval = async (tool: string, args: Record<string, unknown>) => {
      mac.status.locked = false;
      expect(textOf(await h.call(tool, { ...args, intent })), tool).toBe(LOCKED_LINE);
      expect(h.audit.entries.at(-1), tool).toMatchObject({ tool, outcome: 'denied', error: 'screen locked' });
    };
    h.engine.describe.mockResolvedValueOnce(element('z1:e1', { tag: 'input', role: 'textbox', inputType: 'text', isEditable: true }));
    await refusedAfterApproval('fill_form', { fields: [{ target: 'z1:e1', value: 'hello' }] });
    expect(h.engine.type).not.toHaveBeenCalled();
    await refusedAfterApproval('tab_close', { tab: 'z1' });
    expect(h.manager.closeCalls).toEqual([]);
    await h.call('snapshot', { tab: 'z1' }); // attaches the dialog listener
    const d = h.page.emitDialog('confirm', 'Delete everything?');
    await refusedAfterApproval('handle_dialog', { tab: 'z1', accept: true });
    expect(d.accepted).toBeNull();
    expect(h.gate.checks.map((c) => c.tool)).toEqual(['fill_form', 'tab_close', 'snapshot', 'handle_dialog']);
  });

  it('unlocked, page actions work as before', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    for (const tool of ['click', 'type', 'press_key'] as const) {
      const args = PAGE_ACTIONS.find(([t]) => t === tool)![1];
      const r = await h.call(tool, { ...args, intent });
      expect(r.isError, `${tool}: ${textOf(r)}`).toBeFalsy();
    }
    expect(h.audit.entries.filter((e) => e.outcome === 'denied')).toEqual([]);
  });
});

describe('a command the lock stopped stays stopped (issue #650, owner: "follow your advice")', () => {
  it('the stopped line is the sentence the owner decided for #650', () => {
    expect(LOCK_STOPPED_LINE).toBe('I stopped because your Mac was locked.');
  });

  it('(a) lock after action 1: action 2 is refused with the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('type', { target: 'z1:e1', text: 'hi', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'type', outcome: 'denied', error: 'stopped: screen was locked' });
    expect(h.engine.type).not.toHaveBeenCalled();
  });

  it('(a) the first action of a command, refused while locked, keeps the locked line: nothing was done', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', outcome: 'denied', error: 'screen locked' });
  });

  it('(a) a read before the lock is not an action: the next action keeps the locked line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    expect((await h.call('snapshot', { tab: 'z1' })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCKED_LINE);
  });

  it('(b) after unlock, the same command is refused with the stopped line: nothing done, nobody asked', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    for (const [tool, args] of PAGE_ACTIONS) {
      const r = await h.call(tool, { ...args, intent });
      expect(textOf(r), tool).toBe(LOCK_STOPPED_LINE);
      expect(h.audit.entries.at(-1), tool).toMatchObject({ tool, outcome: 'denied', error: 'stopped: screen was locked' });
    }
    expect(engineCalls(h)).toBe(0);
    expect(h.gate.checks).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });

  it('(b) the stopped line also refuses tab_open and tab_focus', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect(textOf(await h.call('tab_open', { url: 'https://example.com', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(textOf(await h.call('tab_focus', { tab: 'z1' }))).toBe(LOCK_STOPPED_LINE);
  });

  it('(c) a new command after the unlock acts normally', async () => {
    const { mac, h, cmd } = await lockedSetup(ID_A);
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    writeCommandFile(cmd, ID_B);
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect(h.engine.click).toHaveBeenCalledTimes(1);
  });

  it('(d) a read between them still works', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect((await h.call('snapshot', { tab: 'z1' })).isError).toBeFalsy();
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('(e) the action already running when the Mac locks is not cut off', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    h.engine.click.mockImplementation(async () => {
      mac.status.locked = true;
    });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', outcome: 'ok' });
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('a lock met when tab_open reuses a tab stops the command too', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    const gm = h.manager.addPage('z2', new FakePage('https://mail.google.com/mail/u/0/#inbox', 'Inbox'));
    h.gate.decide = () => {
      mac.status.locked = true;
      return allow();
    };
    expect(textOf(await h.call('tab_open', { url: 'https://mail.google.com/', intent }))).toBe(LOCKED_LINE);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'tab_open', tab: 'z2', outcome: 'denied', error: 'screen locked' });
    mac.status.locked = false;
    h.gate.decide = () => allow();
    expect(textOf(await h.call('tab_open', { url: 'https://mail.google.com/', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(gm.gotoCalls).toEqual([]);
  });

  it('a hub with no latch key (selftest, eval) has no latch: unlocked, the next action works', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = true;
    await h.call('click', { target: 'z1:e1', intent });
    mac.status.locked = false;
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
  });
});

describe('a command has acted once one of its actions started (issue #650)', () => {
  it('tab_focus, then the Mac locks: the next action says the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    expect((await h.call('tab_focus', { tab: 'z1' })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('click', { target: 'z1:e1', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('a click that timed out may have partly happened: after the lock the next action says the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A, { actionTimeoutMs: 30 });
    mac.status.locked = false;
    h.engine.click.mockImplementation(() => new Promise<void>((done) => setTimeout(done, 120)));
    const timedOut = await h.call('click', { target: 'z1:e1', intent });
    expect(textOf(timedOut)).toContain('It may have partly happened');
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'click', outcome: 'error' });
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('a type refused by its re-check never ran: after the lock the next action keeps the locked line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    h.engine.describe.mockResolvedValueOnce(element('z1:e1')).mockResolvedValueOnce(element('z1:e1', { name: 'Delete account' }));
    expect((await h.call('type', { target: 'z1:e1', text: 'hi', intent })).isError).toBe(true);
    expect(h.engine.type).not.toHaveBeenCalled();
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCKED_LINE);
  });

  it('a click refused by its re-check had already waited for the page, which can bring its tab to the front: the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    h.engine.describe.mockResolvedValueOnce(element('z1:e1')).mockResolvedValueOnce(element('z1:e1', { name: 'Delete account' }));
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBe(true);
    expect(h.engine.settle).toHaveBeenCalledTimes(1);
    expect(h.engine.click).not.toHaveBeenCalled();
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCK_STOPPED_LINE);
  });

  it('an action that meets the lock while another action of the command still runs says the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    let second = '';
    h.engine.click.mockImplementation(async () => {
      mac.status.locked = true;
      second = textOf(await h.call('volume', { action: 'up', intent }));
    });
    expect((await h.call('click', { target: 'z1:e1', intent })).isError).toBeFalsy();
    expect(second).toBe(LOCK_STOPPED_LINE);
  });
});

type Harness = Awaited<ReturnType<typeof lockedSetup>>['h'];
const GMAIL_INBOX = 'https://mail.google.com/mail/u/0/#inbox';

/** One row per place that starts a page, tab or form action: [name, the action, does it end in an error]. */
const STARTED_ACTIONS: Array<[string, (h: Harness) => Promise<CallToolResult>, boolean]> = [
  ['type (the shared path of every page action)', (h) => h.call('type', { target: 'z1:e5', text: 'hi', intent }), false],
  ['tab_open with no url (a blank tab)', (h) => h.call('tab_open', { intent }), false],
  [
    'tab_open that brings an open tab to the front',
    (h) => {
      h.manager.addPage('z2', new FakePage(GMAIL_INBOX, 'Inbox'));
      return h.call('tab_open', { url: GMAIL_INBOX, intent });
    },
    false,
  ],
  [
    'tab_open whose new tab could not be opened',
    (h) => {
      h.manager.openTab = async () => {
        throw new Error('the browser window is gone');
      };
      return h.call('tab_open', { url: 'https://example.com', new_tab: true, intent });
    },
    true,
  ],
  [
    'tab_close',
    async (h) => {
      const { id } = await h.manager.openTab('zen');
      return h.call('tab_close', { tab: id, intent });
    },
    false,
  ],
  ['fill_form', (h) => h.call('fill_form', { fields: [{ target: 'z1:e5', value: 'hello' }], intent }), false],
  ['browser_connect', (h) => h.call('browser_connect', { browser: 'chrome', intent }), false],
  ['tabs_list that connects a browser', (h) => h.call('tabs_list', { browser: 'chrome' }), false],
];
const TEXTBOX = { role: 'textbox', name: 'Subject', tag: 'input', inputType: 'text', isEditable: true };

describe('each page, tab and form action counts once it starts (issue #650)', () => {
  it.each(STARTED_ACTIONS)('%s, then the Mac locks: the next action says the stopped line', async (_name, act, fails) => {
    const { mac, h } = await lockedSetup(ID_A, { elements: { 'z1:e5': TEXTBOX } });
    mac.status.locked = false;
    const r = await act(h);
    expect(r.isError === true, textOf(r)).toBe(fails);
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.engine.pressKey).not.toHaveBeenCalled();
  });

  it('tab_open that brings an open tab to the front loads nothing (the row above is the focus path)', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    const gm = h.manager.addPage('z2', new FakePage(GMAIL_INBOX, 'Inbox'));
    expect((await h.call('tab_open', { url: GMAIL_INBOX, intent })).isError).toBeFalsy();
    expect(gm.gotoCalls).toEqual([]);
  });

  it('tab_open that connects a browser first has acted: a lock met right after says the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    h.manager.addPage('c1', new FakePage(GMAIL_INBOX, 'Inbox'));
    h.manager.connected.chrome = false;
    const connect = h.manager.connect.bind(h.manager);
    h.manager.connect = async (name, mode) => {
      mac.status.locked = true;
      return connect(name, mode);
    };
    expect(textOf(await h.call('tab_open', { browser: 'chrome', url: GMAIL_INBOX, intent }))).toBe(LOCK_STOPPED_LINE);
    expect(h.manager.connectCalls).toEqual([['chrome', undefined]]);
  });
});

describe('connecting a browser on a locked Mac (issue #698)', () => {
  const REAL_CHROME = { overrides: { chrome: { mode: 'real' as const } } };
  const agentChrome = (h: Harness) => {
    h.manager.connected.chrome = true;
    h.manager.modes.chrome = 'agent';
  };

  it('browser_connect is refused with the locked line before anyone is asked, and connects nothing', async () => {
    const { mac, h } = await lockedSetup(undefined, REAL_CHROME);
    agentChrome(h);
    mac.status.locked = true;
    for (const args of [{ browser: 'zen' }, { browser: 'chrome', mode: 'agent' }, { browser: 'chrome', mode: 'real' }]) {
      const r = await h.call('browser_connect', { ...args, intent });
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(textOf(r), JSON.stringify(args)).toBe(LOCKED_LINE);
      expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'browser_connect', browser: args.browser, outcome: 'denied', error: 'screen locked' });
    }
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.gate.checks).toEqual([]);
    expect(h.confirmer.prompts).toEqual([]);
  });

  it('an unknown lock state refuses browser_connect too (fails closed)', async () => {
    const { mac, h } = await lockedSetup();
    mac.osascriptFails = true;
    mac.ioreg = null;
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', intent }))).toBe(LOCK_UNKNOWN_LINE);
    expect(h.manager.connectCalls).toEqual([]);
  });

  it('the Mac locks while the profile switch question is open: the approved switch does not happen', async () => {
    const { mac, h } = await lockedSetup(undefined, REAL_CHROME);
    agentChrome(h);
    mac.status.locked = false;
    h.confirmer.confirm = async (prompt) => {
      h.confirmer.prompts.push(prompt);
      mac.status.locked = true;
      return 'approved';
    };
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', mode: 'real', intent }))).toBe(LOCKED_LINE);
    expect(h.confirmer.prompts).toHaveLength(1);
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.manager.modes.chrome).toBe('agent');
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'browser_connect', confirmation: 'approved', outcome: 'denied', error: 'screen locked' });
  });

  it('locked Mac, everyday profile configured: a move to Stephen\'s own profile is refused and asks no one', async () => {
    const { mac, h } = await lockedSetup(undefined, REAL_CHROME);
    h.manager.connected.chrome = false;
    mac.status.locked = true;
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', mode: 'agent', intent }))).toBe(LOCKED_LINE);
    expect(h.confirmer.prompts).toEqual([]);
    expect(h.manager.connectCalls).toEqual([]);
  });

  it('the Mac locks while the question about Stephen\'s own profile is open: the approved move does not happen', async () => {
    const { mac, h } = await lockedSetup(undefined, REAL_CHROME);
    h.manager.modes.chrome = 'real';
    mac.status.locked = false;
    h.confirmer.confirm = async (prompt) => {
      h.confirmer.prompts.push(prompt);
      mac.status.locked = true;
      return 'approved';
    };
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', mode: 'agent', intent }))).toBe(LOCKED_LINE);
    expect(h.confirmer.prompts).toHaveLength(1);
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.manager.modes.chrome).toBe('real');
  });

  it('browser_connect reads the lock again after an approval from the gate', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    h.gate.decide = () => {
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', intent }))).toBe(LOCKED_LINE);
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'browser_connect', confirmation: 'approved', outcome: 'denied', error: 'screen locked' });
  });

  it('unlocked, browser_connect connects as before', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    const r = await h.call('browser_connect', { browser: 'chrome', intent });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(h.manager.connectCalls).toEqual([['chrome', 'real']]);
  });

  it('tabs_list with a browser that is not connected is refused: connecting can start a browser', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = true;
    const r = await h.call('tabs_list', { browser: 'chrome' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe(LOCKED_LINE);
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'tabs_list', browser: 'chrome', outcome: 'denied', error: 'screen locked' });
  });

  it('tabs_list of a connected browser stays a read: it works locked and does not stop the command', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    for (const args of [{ browser: 'zen' }, {}]) {
      const r = await h.call('tabs_list', args);
      expect(r.isError, textOf(r)).toBeFalsy();
    }
    expect(h.audit.entries).toEqual([]);
    mac.status.locked = false;
    expect((await h.call('press_key', { tab: 'z1', key: 'Enter', intent })).isError).toBeFalsy();
  });

  it('tabs_list of a connected browser has not acted: a lock met after it says the locked line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    expect((await h.call('tabs_list', { browser: 'zen' })).isError).toBeFalsy();
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCKED_LINE);
  });

  it('a refused browser_connect has not acted: the command hears the locked line, not the stopped line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    expect(textOf(await h.call('browser_connect', { browser: 'chrome', intent }))).toBe(LOCKED_LINE);
    expect(h.manager.connectCalls).toEqual([]);
  });

  it('a declined profile switch has not acted: a lock met after it says the locked line', async () => {
    const { mac, h } = await lockedSetup(ID_A, REAL_CHROME);
    agentChrome(h);
    mac.status.locked = false;
    h.confirmer.answer = 'declined';
    expect((await h.call('browser_connect', { browser: 'chrome', mode: 'real', intent })).isError).toBe(true);
    expect(h.confirmer.prompts).toHaveLength(1);
    expect(h.manager.connectCalls).toEqual([]);
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCKED_LINE);
  });

  it('a refused tabs_list that would connect has not acted: the command hears the locked line', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = true;
    expect(textOf(await h.call('tabs_list', { browser: 'chrome' }))).toBe(LOCKED_LINE);
    expect(h.manager.connectCalls).toEqual([]);
  });
});

describe('tabs_list that connects a browser passes the connect check (#720)', () => {
  const connectChecks = (h: Awaited<ReturnType<typeof setup>>) => h.gate.checks.filter((c) => c.kind === 'connect');

  it('unlocked, it asks the gate as browser_connect does, then connects', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    const r = await h.call('tabs_list', { browser: 'chrome' });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(connectChecks(h)).toEqual([expect.objectContaining({ kind: 'connect', tool: 'tabs_list', browser: 'chrome', tab: 'new', pageUrl: 'about:blank' })]);
    expect(h.manager.connectCalls).toEqual([['chrome', undefined]]);
  });

  it('with the real gate, the connect writes its audit line', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    const real = new SafetyGate({ safety: h.cfg.safety, confirmer: h.confirmer, audit: h.audit });
    h.gate.decide = (req) => real.check(req);
    expect((await h.call('tabs_list', { browser: 'chrome' })).isError).toBeFalsy();
    expect(h.audit.entries).toEqual([expect.objectContaining({ tool: 'tabs_list', browser: 'chrome', kind: 'connect', outcome: 'ok' })]);
  });

  it('a gate refusal connects nothing and has not acted', async () => {
    const { mac, h } = await lockedSetup(ID_A);
    mac.status.locked = false;
    h.gate.decide = (req) => (req.kind === 'connect' ? deny('Stephen is paused.') : allow());
    const r = await h.call('tabs_list', { browser: 'chrome' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('Stephen is paused.');
    expect(h.manager.connectCalls).toEqual([]);
    mac.status.locked = true;
    expect(textOf(await h.call('press_key', { tab: 'z1', key: 'Enter', intent }))).toBe(LOCKED_LINE);
  });

  it('reads the lock again after an approval from the gate', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    h.gate.decide = () => {
      mac.status.locked = true;
      return { ...allow(), confirmation: 'approved' };
    };
    expect(textOf(await h.call('tabs_list', { browser: 'chrome' }))).toBe(LOCKED_LINE);
    expect(h.manager.connectCalls).toEqual([]);
    expect(h.audit.entries.at(-1)).toMatchObject({ tool: 'tabs_list', browser: 'chrome', confirmation: 'approved', outcome: 'denied', error: 'screen locked' });
  });

  it('listing a connected browser, or all connected browsers, asks the gate nothing', async () => {
    const { mac, h } = await lockedSetup();
    mac.status.locked = false;
    for (const args of [{ browser: 'zen' }, {}]) expect((await h.call('tabs_list', args)).isError).toBeFalsy();
    expect(connectChecks(h)).toEqual([]);
    expect(h.manager.connectCalls).toEqual([]);
  });
});
