/**
 * R20 PR 0 (docs/ADR-020-one-gated-tool-registry.md, build order step 2): pins today's tool registry before it moves
 * into one gated wrapper. NFR section 1: every action and private read goes through the gate. A move that changes
 * the order, a schema, or which gate a tool reaches fails here, by tool name.
 */
import { createHash } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { standardMac } from '../desktop/fakes.js';
import { FakeSecurity } from '../voice/tts/helpers.js';
import { ANNOUNCE_PRIVATE_REFUSAL } from '../../src/voice/announce.js';
import { allow, deny, setup, textOf } from './fakes.js';

vi.mock('../../src/safety/index.js', () => import('./safety-mock.js'));

type GateClass = 'action' | 'privateRead' | 'publicRead' | 'selfChecked';

const TOOL_ORDER: string[] = [
  'browser_status',
  'browser_connect',
  'tabs_list',
  'tab_open',
  'tab_focus',
  'tab_close',
  'navigate',
  'history',
  'snapshot',
  'find',
  'read_text',
  'screenshot',
  'click',
  'hover',
  'type',
  'fill_form',
  'select_option',
  'press_key',
  'scroll',
  'wait_for',
  'upload_file',
  'handle_dialog',
  'recent_actions',
  'open_app',
  'open_url',
  'play_media',
  'media_control',
  'volume',
  'desktop_status',
  'canvas_due',
  'canvas_announcements',
  'canvas_inbox',
  'calendar_events',
  'notion_todos',
  'notion_search',
  'gmail_search',
  'gmail_read',
  'weather_now',
  'announce',
];

const SCHEMA_SHA256: Record<string, string> = {
  browser_status: 'ebd334c556a7fe1b0090ef01302f592c621735cd166ca4ceed5e2aed33f3195b',
  browser_connect: 'c48974dd0b5be50eda9a487cb7d3e7403cc90287b1a7c9a5ee2024a274b182eb',
  tabs_list: '27ffc064d45d48cd90679dbdf19534f8b0b22d520d6d418fc6e3c764221ecd90',
  tab_open: 'fe2baded523aca27258a79770a95406a94dea0a7cab4640e0e06489d73345249',
  tab_focus: 'bd949e9e7f6dc09243ff3dcb95c8ad28b42d09e761d70ec44b55c87d42e4ba0b',
  tab_close: 'fc33304ab28b21c2db96e6e3a097550e844f3d57ff1d0eaf78300dd8325a3f1f',
  navigate: '5e292e38e9cde1ff3ea0c9dc4559142d1c51338f9a9eb5c0fb93fd222663e535',
  history: '975e993b110a9b914b43bded84618bde053887e9fcacae38459cc2c01c92734b',
  snapshot: '850949ae9a75b175eb542ad033e65d85b5603b6dae5167c500c2b53eb181d8c2',
  find: '0365863b4b5b206759701fe7ff4326e25b9f2f418328bb12c9b81fd7a943d204',
  read_text: 'cff264078f68d707891eb7922edaae73c8055a68a1b236681cd2d6e731ba7177',
  screenshot: '58560e12a296bd408e419b13a00527e38a8419f441a21767869de4bba1b9f8f9',
  click: '1a00c02a1fc57151732a283c10f6b8a5a5ae0cb34a8f5eabde4cc630811fce2a',
  hover: '393cac897ccce65138785fa51e8454d4b0d169cbe51e1167dbedb53ef2c234d2',
  type: 'a836d3eb1f0bd8c30b26aa45272a302cd5d3705a1a1d4e4fd272bfdc1689ff57',
  fill_form: 'a05b01745df7245bb5f15d85b7aeca12f8b10d4615391c4287278d78975e4403',
  select_option: '78d4c5433831ef35ab93bd2ad507f9843c452a731d7e08cbab8096f1bfc19096',
  press_key: '8b78928e0d9ba78997a9da877a4fd185ee5605ed5b21418ec03df62cea98c7c9',
  scroll: '4dd38accfe9be26a2c5835656727cf6fce55ce645b8520badda7012fbf682536',
  wait_for: 'bb38b1eab2500d381213bae76645390f51e1aa3afee8697ce6754c54607099ed',
  upload_file: 'b32debb435dc1ef3e0afb9400ae331fd847a7530b8dbaf29bcbd4380258f7675',
  handle_dialog: 'a0c5258b921662d40834ad8532d8dc57d099c2ca2c0ce62c92acd125b19fea6d',
  recent_actions: '5594876bfcff0e1db83e014b4578efbf0bf9741efa7d68ff7df4d369c3efb78e',
  open_app: '738441e6592ef91c180d448a3d98e294f4f3c250f1e4bc026c7eccd29c156c36',
  open_url: '8d56d078165fe84f2c4968f8ba0b8b882755daaa7c4f8522c9581e52c5d7258a',
  play_media: 'a9b222ec42b208613f2ae60e8c39a04bb58b94fb855edccc8d457dc44b8def29',
  media_control: 'abdbf57483ba365e8cdd8f3ff94808cfbd0536594637edb1a898f4ef389f4471',
  volume: '56cff3b50a29f97cff6da38c4745e03eed37a174b0472ea30e10089b2a4c2b0c',
  desktop_status: '1ca55c371632fbd8d1cf7d7b146c7abb2b0ea9805d5ef5e746241a2db2308cf8',
  canvas_due: '8f44c2dcc6f379640baf8ea97585d9141a56c74c2160cf0d24036a6ca8817f5c',
  canvas_announcements: '6313c5df1e9b38373cc1da66a72b294c1616ccc97f1ea70954723bb379831b4c',
  canvas_inbox: '78dfd19d7ae1813b344b8719376c06e9699bd52494e119dd7499a0c146d54428',
  calendar_events: 'ff2047c61e8636256b091be427c9bf4198ffcf1b4f02f6a75680b5e869749e75',
  notion_todos: '812a2aff93f74ad55e8cd7e5bcca11c3e2c16381e6768b807f5a6bcb49b35d3d',
  notion_search: '5197c81d6da9b78d336d9f1021d3f4b4bf6d4e0413a81df31d02255157ce87b9',
  gmail_search: 'd75c0a6dedbe209593cd22e050793b883295e4e05fd5cc09f8ddfe84494041c9',
  gmail_read: 'c9d24278b20ed7d46260bc107d55ec8f0564fb2eb9c60e4eeee0a320f404c430',
  weather_now: '9818c60230c5ed8ea5b55156c5271a7b374e87d5f32a7658c2d7217203b38509',
  announce: 'd1829653d54611071419106814ae0c80e7c96d2587fd987b61ec562283cfbe30',
};

const GATE_CLASS: Record<string, GateClass> = {
  browser_status: 'publicRead',
  browser_connect: 'action',
  tabs_list: 'publicRead',
  tab_open: 'action',
  tab_focus: 'action',
  tab_close: 'action',
  navigate: 'action',
  history: 'action',
  snapshot: 'privateRead',
  find: 'privateRead',
  read_text: 'privateRead',
  screenshot: 'privateRead',
  click: 'action',
  hover: 'action',
  type: 'action',
  fill_form: 'action',
  select_option: 'action',
  press_key: 'action',
  scroll: 'action',
  wait_for: 'privateRead',
  upload_file: 'action',
  handle_dialog: 'action',
  recent_actions: 'publicRead',
  open_app: 'action',
  open_url: 'action',
  play_media: 'action',
  media_control: 'action',
  volume: 'action',
  desktop_status: 'publicRead',
  canvas_due: 'privateRead',
  canvas_announcements: 'privateRead',
  canvas_inbox: 'privateRead',
  calendar_events: 'privateRead',
  notion_todos: 'privateRead',
  notion_search: 'privateRead',
  gmail_search: 'privateRead',
  gmail_read: 'privateRead',
  weather_now: 'publicRead',
  announce: 'selfChecked',
};

/** Tools that check the gate's taint themselves instead of calling it (ADR-020 decision 1). */
const SELF_CHECKED = ['announce'];

/** Tools this harness cannot call without real hardware or network, each with why. Empty today: keep it so. */
const UNCALLABLE: Record<string, string> = {};

const intent = 'pin test';
const GMAIL_ID = '18f2a0c4d5e6f701';
const ARGS: Record<string, Record<string, unknown>> = {
  canvas_due: {},
  canvas_announcements: {},
  canvas_inbox: {},
  calendar_events: {},
  notion_todos: {},
  notion_search: { query: 'notes' },
  gmail_search: {},
  gmail_read: { id: GMAIL_ID },
  weather_now: {},
  browser_status: {},
  browser_connect: { browser: 'zen', mode: 'real' },
  tabs_list: {},
  tab_open: { url: 'https://example.com/', intent },
  tab_focus: { tab: 'z1' },
  tab_close: { tab: 'z1', intent },
  navigate: { tab: 'z1', url: 'https://example.com/', intent },
  history: { tab: 'z1', action: 'back', intent },
  snapshot: { tab: 'z1' },
  find: { tab: 'z1', query: 'send' },
  read_text: { tab: 'z1' },
  screenshot: { tab: 'z1' },
  click: { target: 'z1:e1', intent },
  hover: { target: 'z1:e1' },
  type: { target: 'z1:e2', text: 'hi', intent },
  fill_form: { fields: [{ target: 'z1:e2', value: 'hi' }], intent },
  select_option: { target: 'z1:e3', values: ['a'], intent },
  press_key: { tab: 'z1', key: 'Enter', intent },
  scroll: { tab: 'z1', direction: 'down' },
  wait_for: { tab: 'z1', text: 'Inbox' },
  handle_dialog: { tab: 'z1', accept: true, intent },
  recent_actions: {},
  open_app: { app: 'Spotify', intent },
  open_url: { url: 'https://example.com/', intent },
  play_media: { query: 'Say So by Doja Cat', intent },
  media_control: { action: 'pause', intent },
  volume: { action: 'set', level: 30, intent },
  desktop_status: {},
  announce: { text: 'Playing Say So by Doja Cat' },
};

const tmp = mkdtempSync(join(tmpdir(), 'stephen-registry-pins-'));
let server: Server;
let base = '';
const json = (res: ServerResponse, body: unknown) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const META = {
  id: GMAIL_ID,
  labelIds: ['INBOX'],
  snippet: 'hello',
  internalDate: String(Date.parse('2026-11-02T14:14:00Z')),
  payload: { mimeType: 'text/plain', body: { data: Buffer.from('hello').toString('base64url') }, headers: [{ name: 'From', value: 'A <a@example.com>' }, { name: 'Subject', value: 'Hi' }, { name: 'Date', value: 'Mon, 2 Nov 2026 09:14:00 -0500' }] },
};
beforeAll(async () => {
  // One fake for every account API, so each account tool runs its success path (where taint is armed).
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    if (p === '/cal.ics') {
      res.writeHead(200, { 'content-type': 'text/calendar' });
      return res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
    }
    if (p === '/token') return json(res, { access_token: 'ya29.ACCESSsecretACCESSsecret', expires_in: 3599, scope: 'https://www.googleapis.com/auth/gmail.readonly', token_type: 'Bearer' });
    if (p === '/gmail/v1/users/me/messages') return json(res, { messages: [{ id: GMAIL_ID, threadId: 't1' }], resultSizeEstimate: 1 });
    if (p.startsWith('/gmail/v1/users/me/messages/')) return json(res, META);
    if (p === '/api/v1/users/self') return json(res, { id: 1, name: 'Me' });
    if (p.startsWith('/api/v1/')) return json(res, []);
    if (p.startsWith('/v1/') && p !== '/v1/forecast') return json(res, { results: [], has_more: false });
    return json(res, {
      current: { temperature_2m: 7, apparent_temperature: 4, weather_code: 3, wind_speed_10m: 14, time: 'x' },
      daily: { weather_code: [3, 61], temperature_2m_max: [11, 9], temperature_2m_min: [3, 2], precipitation_probability_max: [40, 80] },
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(tmp, { recursive: true, force: true });
});

async function harness() {
  const env = join(tmp, `env-${Math.random()}`);
  writeFileSync(
    env,
    `CANVAS_API=12345~CANVAStokenCANVAStoken\nCANVAS_URL=${base}\nNOTION_API=ntn_SECRETnotionTOKENsecretNOTION\nGOOGLE_CALENDAR_ICS=${base}/cal.ics\nGOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-FAKEclientSECRETfake\n`,
    { mode: 0o600 },
  );
  const sec = new FakeSecurity();
  sec.items.set('stephen-gmail-personal|tester', '1//0gREFRESHsecretREFRESHsecretREFRESH');
  return setup({
    elements: {
      'z1:e2': { role: 'textbox', tag: 'input', inputType: 'text', isEditable: true, text: '' },
      'z1:e3': { role: 'combobox', tag: 'select', text: '' },
      'z1:e4': { role: 'button', tag: 'input', inputType: 'file', text: '' },
    },
    overrides: {
      accounts: {
        timeZone: 'America/Toronto',
        notion: { todoDatabase: '0123456789abcdef0123456789abcdef' },
        gmail: { clientId: 'fake-client-id.apps.googleusercontent.com', accounts: ['personal'] },
      },
    } as never,
    extraDeps: {
      strictGateDecisions: true,
      desktop: standardMac().deps(),
      voice: { speaker: { speak: () => ({ done: Promise.resolve(), cancel() {} }) } },
      accounts: {
        secrets: { platform: 'darwin', exec: sec.exec, user: 'tester', envFile: env },
        allowLoopbackHttp: true,
        notionOrigin: base,
        gmailOrigin: base,
        googleTokenOrigin: base,
        weatherOrigin: base,
        now: () => new Date('2026-11-02T12:00:00Z'),
      },
    },
  });
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

describe('tool registry pins (R20 PR 0)', () => {
  it('lists every tool in the pinned order', async () => {
    const h = await harness();
    const names = (await h.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(TOOL_ORDER);
  });

  it('every tool keeps its name, description, input schema and annotations', async () => {
    const h = await harness();
    const got = Object.fromEntries(
      (await h.client.listTools()).tools.map((t) => [t.name, sha({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })]),
    );
    for (const name of Object.keys({ ...got, ...SCHEMA_SHA256 })) expect(got[name], name).toBe(SCHEMA_SHA256[name]);
  });

  it('every tool reaches the gate its class names, and the class table has no gaps or extras', async () => {
    const names = (await (await harness()).client.listTools()).tools.map((t) => t.name);
    const seen: Record<string, GateClass> = {};
    for (const name of names) {
      if (name in UNCALLABLE) continue;
      // A fresh server per tool: taint and counters from one call must not leak into the next.
      const h = await harness();
      // Reads pass so their success path runs; every other gate kind is denied so nothing acts.
      h.gate.decide = (req) => (req.kind === 'read' ? allow() : deny('pin test'));
      if (name === 'gmail_read') await h.call('gmail_search', {});
      if (name === 'handle_dialog') {
        await h.call('tab_focus', { tab: 'z1' });
        h.page.emitDialog('confirm', 'Leave this page?');
      }
      const before = { checks: h.gate.checks.length, reads: h.gate.reads.length, data: h.gate.dataReads.length };
      if (name === 'upload_file') writeFileSync(join(h.tmp, 'report.pdf'), 'x');
      const args = name === 'upload_file' ? { target: 'z1:e4', paths: [join(h.tmp, 'report.pdf')], intent } : (ARGS[name] ?? {});
      const res = await h.call(name, args);
      const kinds = h.gate.checks.slice(before.checks).map((c) => c.kind);
      const checked = kinds.some((k) => k !== 'read');
      const read = kinds.includes('read') || h.gate.reads.length > before.reads || h.gate.dataReads.length > before.data;
      seen[name] = checked ? 'action' : read ? 'privateRead' : SELF_CHECKED.includes(name) ? 'selfChecked' : 'publicRead';
      if (seen[name] !== 'action') expect(res.isError, `${name}: ${JSON.stringify(res.content).slice(0, 300)}`).toBeFalsy();
    }
    expect(UNCALLABLE).toEqual({});
    expect(Object.keys(GATE_CLASS).sort()).toEqual(names.filter((n) => !(n in UNCALLABLE)).sort());
    expect(seen).toEqual(GATE_CLASS);
  });

  it('announce checks taint itself: after a private read it says nothing (#306)', async () => {
    const h = await harness();
    await h.call('read_text', { tab: 'z1' });
    h.gate.privateHosts.add('mail.example.com');
    const res = await h.call('announce', ARGS.announce!);
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain(ANNOUNCE_PRIVATE_REFUSAL);
  });
});
