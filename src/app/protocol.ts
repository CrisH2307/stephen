/**
 * app.sock protocol v1: `stephen listen` (server) ⇄ the Stephen window in Stephen Helper.app (client, see
 * helper/AppClient.swift). Design: docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13; example lines shared with the Swift
 * side in test/fixtures/app-protocol-v1.jsonl.
 *
 * Newline-delimited JSON, UTF-8, one object per line, at most APP_MAX_LINE_BYTES per line in both directions.
 * Every request carries a client `id` (echoed in its response); pushes carry none. Unknown request types are ignored
 * (no response); a malformed request gets `{id?, type:"error", message}`. Extra fields are ignored.
 *
 * Additive: `{id, type:"accounts.status"}` → `{id, type:"accounts", accounts:[{id,name,state,source,detail?,hint}], note?}`
 * (which accounts are connected; never a secret value; state: connected | sign_in_again | not_set | off).
 * Additive: `{id, type:"jobs.list"}` → `{id, type:"jobs", jobs:[JobRow]}` (newest first, summaries cleaned and capped) and
 * `{id, type:"jobs.stop", jobId}` → `{id, type:"job", job:JobRow}` or an error (unknown job, jobs are off). Stopping
 * from the window is the owner's own click, so it needs no dialog.
 * Additive (ADR-010 Edit request, [DEV REVIEW]): `{id, type:"jobs.edit", jobId, text}` → `{id, type:"job", job:JobRow}`
 * (the NEW job) or an error. Only the window socket may send it; the old job must be stopped, finished or failed;
 * nothing starts until the owner approves the job dialog (ADR-004), so the answer can take up to two minutes.
 * Additive (ROADMAP P2, src/app/control.ts), the owner's own clicks, so no dialog:
 *   `{id, type:"phone.on"}` / `{id, type:"phone.off"}` → `{id, type:"phone", on, lines}` (what `stephen phone on|off`
 *   printed; same checks and kill switch), `{id, type:"zen.open"}` → `{id, type:"zen", ok, message}`,
 *   `{id, type:"doctor.run"}` → `{id, type:"doctor", checks:[{ok,label,detail?,fix?,blocking?,info?}], problems, blocking}`.
 *   phone.on, zen.open and doctor.run can take up to a minute or more (the lock-down check starts Claude Code).
 * Additive (ROADMAP P2, src/app/usage.ts): `{id, type:"usage.get"}` → `{id, type:"usage", context:{percent, warn, tokens,
 *   window} | null, memory:{percent, warn, bytes, budget}}` (warn at 80%; context null when unknown).
 * Additive (plan A2, src/telemetry/cli.ts): `{id, type:"latency.get", days?}` (days 1, 7 or 30; default 7) →
 *   `{id, type:"latency", days, triggers, text}`: the `stephen latency` report as plain text (ids, code words and
 *   numbers only), for Settings > Speed.
 * Additive to the table in the plan: `{id, type:"window.open"}` → `{id, type:"ok"}`, used by `stephen app` to ask
 * the running listener to forward `{type:"open_window"}` to Stephen Helper.
 * Additive (issue #205): `{id, type:"media.key", action:"play"|"pause"|"toggle"|"next"|"previous"}` → `{id, type:"ok"}`
 * or an error with the reason. media_control (src/desktop/media-key.ts) uses it to press a Mac media key through the
 * listener's Stephen Helper when no browser tab or music app can be controlled. "pause" presses only while sound plays.
 * Additive (Ask box "Needs your OK", UI-PLAN v3.1 section 5; threat model in docs/SYSTEM-DESIGN-STEPHEN.md section 5):
 *  - `hello` may carry `confirms: true` (this client shows questions: the Ask box), and the hello answer carries
 *    `confirms: true` (this listener relays them).
 *  - `{id, type:"confirm.ask", title, body, timeoutMs}` (from the safety gate, src/safety/app-confirm.ts) →
 *    `{id, type:"confirm.result", outcome:"approved"|"declined"|"unavailable"}` once answered, timed out (declined)
 *    or when no Ask box is connected (unavailable, so the gate falls back to the dialog).
 *  - push `{type:"confirm", confirmId, title, body}` to Ask box clients only; push `{type:"confirm.end", confirmId,
 *    reason}` when that question is gone: reason "answered", "timeout" (settled as declined) or "gone" (the asker
 *    left, or no Ask box is left). Optional: an older listener sends none (docs/design/CONFIRM-END-REASON.md).
 *  - `{id, type:"confirm.answer", confirmId, approve}` → `{id, type:"ok"}`, or an error when that exact id is not
 *    waiting. It answers only that one question, and never from the connection that asked.
 *  - #139, labels only: `confirm.ask` may carry `cmd`, the asking command's id. A malformed one is dropped, never an
 *    error: an error would send the question to the macOS dialog. The `confirm` push carries `source` (the `heard`
 *    words) only when `cmd` is the last command this listener started.
 * Additive (Personal page, UI-PLAN v3.1 section 7, src/app/personal.ts), read-only: `{id, type:"personal.summary"}` →
 *   `{id, type:"personal", about:{name?, school?, work?, notes, timeZone},
 *   routines:[{id, name, uses, say, state:"ready"|"needs_setup"|"off", missing?}],
 *   permissions:{columns:[string], rows:[{action, cells:[{level:"allowed"|"asks"|"never", rule}]}]}}`.
 * Additive (Memory page, UI-PLAN v3.1 section 7a; threat model in docs/SYSTEM-DESIGN-STEPHEN.md "Memory proposals").
 *   The model never writes memory: proposals wait until the owner clicks Keep or Skip here.
 *  - `{id, type:"memory.graph"}` → `{id, type:"graph", nodes:[{id, text, kind, new}], links:[{a, b}]}` (kind people |
 *    school | places | habits | projects | other, by fixed rules in src/app/memory-graph.ts; new = a waiting proposal).
 *  - `{id, type:"memory.suggestions"}` → `{id, type:"suggestions", suggestions:[{id, text, origin, untrusted, createdAt}]}`
 *    (newest first; origin is always you; untrusted is always false).
 *  - `{id, type:"memory.propose", text}` (the Tell Stephen box; origin "you") → `suggestions`, or an error (secret …).
 *  - `{id, type:"memory.keep", propId, text?}` → `{id, type:"memory", items}` (saved through MemoryStore.add with the
 *    proposal's origin; `text` = the owner's edit). A refused keep leaves the proposal waiting.
 *  - `{id, type:"memory.skip", propId}` → `suggestions`.
 *  - `{id, type:"memory.usage"}` → `{id, type:"memory.usage", memory:{percent, warn, bytes, budget}}` (usage.get's memory bar).
 * Additive (replay recorder switch, issue #48 PR 2), sent only by Settings > Privacy and permissions, the owner's own clicks:
 *  - `{id, type:"replay.set", enabled}` → `settings` (config.replay.enabled is the saved value). The only message that
 *    writes `voice.replay.enabled`: settings.set and model.set refuse it.
 *  - `{id, type:"replay.delete"}` → `{id, type:"ok"}`: every saved clip, the same code as `stephen replay delete --all`.
 *  - push `{type:"replay", on}` (issue #208): whether the recorder would save an F5 command now. Sent after hello, when
 *    it changes (config.json is re-read every 2 s and on every F5), and after replay.set. Drives the "Recording on"
 *    sign. Read only: nothing the window sends back changes it except replay.set.
 * Additive (ADR-007 v2, resume), sent only by the window, the owner's own clicks; refused from any other connection:
 *  - `{id, type:"chat.resume", conv}` (the owner's first Send in the window after opening an earlier chat, sent just
 *    before that `chat.send` on the same socket) → `{id, type:"ok"}` or an error. It only arms: nothing goes to the
 *    model. That `chat.send` continues the conversation (a new Claude process, `--assume-private-read`, the old turns
 *    quoted in one wrapper; src/history/resume.ts). Any other command, `chat.resume.cancel` and RESUME_ARM_MS clear
 *    the arm.
 *  - `{id, type:"chat.resume.cancel"}` (New chat, or a refused first Send) → `{id, type:"ok"}`.
 *  - push `{type:"resume", armed}`: after hello and whenever the arm changes, so New chat can drop a stale arm.
 * Additive (#757, docs/design/NEW-CHAT.md), sent only by the window, the owner's own New chat click; refused from any other connection:
 *  - `{id, type:"chat.new"}` → `{id, type:"ok", ended}`: the conversation and its private reads end together, `now`, or
 *    `after` the running command. It never cancels a command and never answers a waiting question.
 * Additive, read only, from any connection like history.list (opening an earlier chat on Home):
 *  - `{id, type:"history.conversation", conv}` → `{id, type:"history", entries}`: that conversation's branch view,
 *    oldest first, the same lines a resume quotes. The oldest are dropped to fit one line.
 * Additive (ADR-010, edit and resend), sent only by the window, the owner's own clicks; refused from any other connection:
 *  - `{id, type:"chat.edit", oldId, oldHash, conv, text}` (Send in the editor under your message in an opened chat, or
 *    Return in its field; `conv` is the version on screen, and the old line must be in that branch's view) → `chat.accepted` then a `chat.done` push, like chat.send; or an error: "busy", "This conversation
 *    changed. Open it again." (the old line is gone or `oldHash`, SHA-256 hex of its stored text, does not match),
 *    "Too many versions of this message. Start a new conversation instead.". Nothing else is taken from the app: the
 *    listener builds the earlier turns from the store and sends them through the resume path (src/history/branch.ts).
 *  - `{id, type:"history.versions", entryId}` → `{id, type:"versions", entries:[HistoryEntry], expired}`: the versions
 *    of that message, oldest first, and whether the earlier part of its branch has expired. Read only.
 *  - `{id, type:"history.deleteVersion", entryId}` ("Delete this version", behind a confirm in the helper) →
 *    `{id, type:"ok"}`: deletes that version's own lines (that message and what followed it in its conversation).
 * Additive (issue #575, choose browser part 1), sent only by the window, the owner's own click; refused from any other connection:
 *  - `{id, type:"browser.set", browser}` (zen or chrome) → `settings` (config.defaultBrowser is the saved value). Saved to
 *    config.json's defaultBrowser and used from the next command; a browser named in the command still wins.
 * Additive (hear Stephen over a video), sent only by the window, the owner's own click; refused from any other connection:
 *  - `{id, type:"echo.set", enabled}` → `settings` (config.voice.echoCancel is the saved value). The listener opens the
 *    microphone once, so it applies when Stephen starts again.
 * Additive (#547 Always allow, docs/design/ALWAYS-ALLOW.md), [DEV REVIEW]; `<home>/permissions.json` is written only here:
 *  - `confirm.ask` may carry `rememberable:[{host, rule}]` (at most APP_REMEMBERABLE_MAX; a bad shape makes the ask
 *    invalid), and the `confirm` push carries it on. The listener does not trust it: it runs canRememberHost itself.
 *  - `confirm.answer` may carry `always:true`, honoured only from the window with `approve:true`. The reply is then
 *    `{id, type:"ok", saved:true}` or `{id, type:"ok", saved:false, reason}`; the question is settled approved anyway.
 *  - `{id, type:"permissions.list"}` and `{id, type:"permissions.set", host, rule, choice:"ask"|"allow"|"block"}` →
 *    `{id, type:"permissions", rows:[{host, rule, choice, since}]}` (the whole list) or an error. Window only; `ask`
 *    removes the row, `allow` must pass canRememberHost.
 */
import type { ChatStep } from './steps.js';
import { MEDIA_KEY_ACTIONS, type MediaKeyAction } from '../helper/protocol.js';
import type { HistoryEntry } from '../history/store.js';
import type { MemoryItem } from '../memory/store.js';
import { isProposalId, type MemoryProposal } from '../memory/proposals.js';
import type { MemoryGraph } from './memory-graph.js';
import type { AuditEntry, BrowserName } from '../types.js';
import type { AccountRow } from './accounts-status.js';
import type { DoctorCheck } from './control.js';
import type { PersonalSummary } from './personal.js';
import type { UsageReport } from './usage.js';
import { checkTalkChanges, type TalkState } from '../voice/talk.js';
import { checkModelChange, type ModelChanges } from './model.js';
import { isBrowser } from './browser.js';
import { APP_JOB_ID_RE, APP_JOB_REQUEST_MAX, type JobRow } from './jobs-status.js';
import { validCommandId } from '../lib/command-id.js';
import { isRowHost, isRowRule, type RememberedRow } from '../safety/remembered.js';

export const APP_PROTOCOL_VERSION = '1';
/** Longest line in bytes, without its newline (both directions; AppProtocol.swift APP_MAX_LINE_BYTES). */
export const APP_MAX_LINE_BYTES = 256 * 1024;
/** chat.send text limit in characters (grapheme clusters, like Swift's String.count; APP_CHAT_MAX_CHARS). */
export const APP_CHAT_MAX_CHARS = 2000;
/** memory.update / memory.propose text sent on to the store (which allows 200 and explains a refusal). */
export const APP_MEMORY_TEXT_MAX_CHARS = 2000;
export const APP_HISTORY_LIMIT_MAX = 100;
export const APP_AUDIT_LIMIT_MAX = 200;
export const APP_AUDIT_LIMIT_DEFAULT = 100;
/** Client ids: short strings ("a12"). */
export const APP_ID_MAX_CHARS = 64;
/** confirm.ask caps: the same as the macOS dialog (DIALOG_BODY_MAX in src/safety/confirm.ts). */
export const APP_CONFIRM_TITLE_MAX = 200;
export const APP_CONFIRM_BODY_MAX = 4000;
export const APP_CONFIRM_TIMEOUT_MAX_MS = 3600 * 1000;
/** confirm.ask rememberable: one pair per fired confirm rule, so a few at most. */
export const APP_REMEMBERABLE_MAX = 8;
/** confirmIds are randomUUID() strings. */
const CONFIRM_ID_RE = /^[0-9a-f-]{36}$/;
const MEM_ID_MAX_CHARS = 32;
/** Conversation ids (newConversationId in src/history/store.ts). */
const APP_CONV_RE = /^c_[0-9a-f]{16}$/;
/** History entry ids (ID_RE in src/history/store.ts). */
const APP_ENTRY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** chat.edit oldHash: SHA-256 hex (textHash in src/history/branch.ts). */
const APP_HASH_RE = /^[0-9a-f]{64}$/;

/** A (host, rule) a remembered choice is keyed on (src/safety/remembered.ts). */
export interface RememberPair {
  host: string;
  rule: string;
}
export type PermissionChoice = 'ask' | 'allow' | 'block';

export type AppRequest =
  | { id: string; type: 'hello'; version: string; confirms?: boolean }
  | { id: string; type: 'chat.send'; text: string }
  | { id: string; type: 'chat.stop' }
  | { id: string; type: 'chat.new' }
  | { id: string; type: 'history.list'; before?: string; limit?: number }
  | { id: string; type: 'history.clear' }
  | { id: string; type: 'memory.list' }
  | { id: string; type: 'memory.update'; memId: string; text: string }
  | { id: string; type: 'memory.forget'; memId: string }
  | { id: string; type: 'memory.clear' }
  | { id: string; type: 'settings.get' }
  | { id: string; type: 'settings.set'; values: Partial<TalkState> }
  | { id: string; type: 'model.set'; model?: string; effort?: string }
  | { id: string; type: 'audit.recent'; limit?: number }
  | { id: string; type: 'accounts.status' }
  | { id: string; type: 'jobs.list' }
  | { id: string; type: 'jobs.stop'; jobId: string }
  | { id: string; type: 'jobs.edit'; jobId: string; text: string }
  | { id: string; type: 'window.open' }
  | { id: string; type: 'media.key'; action: MediaKeyAction }
  | { id: string; type: 'confirm.ask'; title: string; body: string; timeoutMs: number; rememberable?: RememberPair[]; cmd?: string }
  | { id: string; type: 'confirm.answer'; confirmId: string; approve: boolean; always?: true }
  | { id: string; type: 'phone.on' }
  | { id: string; type: 'phone.off' }
  | { id: string; type: 'zen.open' }
  | { id: string; type: 'doctor.run' }
  | { id: string; type: 'usage.get' }
  | { id: string; type: 'latency.get'; days?: number }
  | { id: string; type: 'personal.summary' }
  | { id: string; type: 'memory.graph' }
  | { id: string; type: 'memory.suggestions' }
  | { id: string; type: 'memory.propose'; text: string }
  | { id: string; type: 'memory.keep'; propId: string; text?: string }
  | { id: string; type: 'memory.skip'; propId: string }
  | { id: string; type: 'memory.usage' }
  | { id: string; type: 'replay.set'; enabled: boolean }
  | { id: string; type: 'replay.delete' }
  | { id: string; type: 'chat.resume'; conv: string }
  | { id: string; type: 'chat.resume.cancel' }
  | { id: string; type: 'chat.edit'; oldId: string; oldHash: string; conv: string; text: string }
  | { id: string; type: 'history.versions'; entryId: string }
  | { id: string; type: 'history.conversation'; conv: string }
  | { id: string; type: 'history.deleteVersion'; entryId: string }
  | { id: string; type: 'browser.set'; browser: BrowserName }
  | { id: string; type: 'echo.set'; enabled: boolean }
  | { id: string; type: 'permissions.list' }
  | { id: string; type: 'permissions.set'; host: string; rule: string; choice: PermissionChoice };

export type AppRequestType = AppRequest['type'];

export const APP_REQUEST_TYPES: readonly AppRequestType[] = [
  'hello',
  'chat.send',
  'chat.stop',
  'chat.new',
  'history.list',
  'history.clear',
  'memory.list',
  'memory.update',
  'memory.forget',
  'memory.clear',
  'settings.get',
  'settings.set',
  'model.set',
  'audit.recent',
  'accounts.status',
  'jobs.list',
  'jobs.stop',
  'jobs.edit',
  'window.open',
  'media.key',
  'confirm.ask',
  'confirm.answer',
  'phone.on',
  'phone.off',
  'zen.open',
  'doctor.run',
  'usage.get',
  'latency.get',
  'personal.summary',
  'memory.graph',
  'memory.suggestions',
  'memory.propose',
  'memory.keep',
  'memory.skip',
  'memory.usage',
  'replay.set',
  'replay.delete',
  'chat.resume',
  'chat.resume.cancel',
  'chat.edit',
  'history.versions',
  'history.conversation',
  'history.deleteVersion',
  'browser.set',
  'echo.set',
  'permissions.list',
  'permissions.set',
];

export type AppState = 'idle' | 'listening' | 'recording' | 'working' | 'speaking' | 'mic_off';
export type ChatOutcome = 'ok' | 'error' | 'cancelled' | 'memory';
export type ConfirmResult = 'approved' | 'declined' | 'unavailable';
/** Why a waiting question ended: the Ask box shows its timed out line only for 'timeout'. */
export type ConfirmEndReason = 'answered' | 'timeout' | 'gone';

/** node → app: responses (with the request's id) and pushes (no id). */
export type AppMessage =
  | { id: string; type: 'hello'; version: string; listening: boolean; model: string; confirms: true }
  | { id: string; type: 'chat.accepted'; entryId: string }
  | { id: string; type: 'ok' }
  | { id: string; type: 'ok'; ended: 'now' | 'after' }
  | { id: string; type: 'ok'; saved: true }
  | { id: string; type: 'ok'; saved: false; reason: string }
  | { id: string; type: 'permissions'; rows: RememberedRow[] }
  | { id: string; type: 'history'; entries: HistoryEntry[] }
  | { id: string; type: 'versions'; entries: HistoryEntry[]; expired: boolean }
  | { id: string; type: 'memory'; items: MemoryItem[] }
  | { id: string; type: 'settings'; config: Record<string, unknown>; configPath: string }
  | { id: string; type: 'audit'; entries: AuditEntry[] }
  | { id: string; type: 'accounts'; accounts: AccountRow[]; note?: string }
  | { id: string; type: 'jobs'; jobs: JobRow[] }
  | { id: string; type: 'job'; job: JobRow }
  | { id: string; type: 'confirm.result'; outcome: ConfirmResult }
  | { id: string; type: 'phone'; on: boolean; lines: string[] }
  | { id: string; type: 'zen'; ok: boolean; message: string }
  | { id: string; type: 'doctor'; checks: DoctorCheck[]; problems: number; blocking: number }
  | ({ id: string; type: 'usage' } & UsageReport)
  | { id: string; type: 'latency'; days: number; triggers: number; text: string }
  | ({ id: string; type: 'personal' } & PersonalSummary)
  | ({ id: string; type: 'graph' } & MemoryGraph)
  | { id: string; type: 'suggestions'; suggestions: MemoryProposal[] }
  | { id: string; type: 'memory.usage'; memory: UsageReport['memory'] }
  | { id?: string; type: 'error'; message: string }
  | { type: 'confirm'; confirmId: string; title: string; body: string; rememberable?: RememberPair[]; source?: string }
  | { type: 'confirm.end'; confirmId: string; reason?: ConfirmEndReason }
  | { type: 'state'; state: AppState }
  | { type: 'replay'; on: boolean }
  | { type: 'resume'; armed: boolean }
  | { type: 'heard'; text: string; source: string }
  /** `steps`: what Stephen did (src/app/steps.ts), only when there is at least one; an older helper ignores it. */
  | { type: 'chat.done'; entryId: string; reply: string; outcome: ChatOutcome; tools: string[]; ms: number; steps?: ChatStep[] };

export type ParsedRequest =
  | { kind: 'request'; req: AppRequest }
  /** A JSON object with a `type` this server does not know: ignored. */
  | { kind: 'unknown'; type: string }
  /** Answer with `{id?, type:"error", message}`. */
  | { kind: 'invalid'; id?: string; message: string };

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Characters as the user sees them (grapheme clusters), counting no further than `max + 1`. */
export function userCharCount(s: string, max = Number.MAX_SAFE_INTEGER): number {
  if (s.length <= max) return [...segmenter.segment(s)].length; // ≤ s.length, so within the cap already
  let n = 0;
  for (const _ of segmenter.segment(s)) if (++n > max) break;
  return n;
}

type Fields = Record<string, unknown>;
type Check = { ok: true } | { ok: false; message: string };

const ok: Check = { ok: true };
const bad = (message: string): Check => ({ ok: false, message });
const switchValue = (o: Record<string, unknown>): Check => (typeof o.enabled === 'boolean' ? ok : bad('enabled must be true or false'));

function text(o: Fields, key: string, max: number, what: string): Check {
  const v = o[key];
  if (typeof v !== 'string') return bad(`${what} must be a string`);
  if (userCharCount(v, max) > max) return bad(`${what} is too long (${max} characters at most)`);
  return ok;
}

function optionalLimit(o: Fields, max: number): Check {
  const v = o.limit;
  if (v === undefined || v === null) return ok;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) return bad(`limit must be a whole number from 1 to ${max}`);
  return ok;
}

function memId(o: Fields): Check {
  const v = o.memId;
  if (typeof v !== 'string' || !v || v.length > MEM_ID_MAX_CHARS) return bad('memId must be a memory id like "m7"');
  return ok;
}

function entryId(o: Fields): Check {
  return typeof o.entryId === 'string' && APP_ENTRY_ID_RE.test(o.entryId) ? ok : bad('entryId must be a history entry id');
}

function conv(o: Fields): Check {
  return typeof o.conv === 'string' && APP_CONV_RE.test(o.conv) ? ok : bad('conv must be a conversation id like c_0123456789abcdef');
}

function rememberable(v: unknown): Check {
  const pairs = v === undefined || v === null ? [] : v;
  const isPair = (p: unknown) => typeof p === 'object' && p !== null && !Array.isArray(p) && isRowHost((p as Fields).host) && isRowRule((p as Fields).rule);
  return Array.isArray(pairs) && pairs.length <= APP_REMEMBERABLE_MAX && pairs.every(isPair)
    ? ok
    : bad(`rememberable must be a list of at most ${APP_REMEMBERABLE_MAX} pairs of an exact host and a rule id`);
}

const PERMISSION_CHOICES: readonly string[] = ['ask', 'allow', 'block'];

function propId(o: Fields): Check {
  return isProposalId(o.propId) ? ok : bad('propId must be a proposal id like "p3"');
}

const CHECKS: Record<AppRequestType, (o: Fields) => Check> = {
  hello: (o) => (typeof o.version === 'string' && o.version.length <= 16 ? ok : bad('version must be a string')),
  'chat.send': (o) => text(o, 'text', APP_CHAT_MAX_CHARS, 'text'),
  'chat.stop': () => ok,
  'chat.new': () => ok,
  'history.list': (o) => {
    if (o.before !== undefined && o.before !== null && (typeof o.before !== 'string' || o.before.length > 40 || Number.isNaN(Date.parse(o.before)))) {
      return bad('before must be an ISO date/time');
    }
    return optionalLimit(o, APP_HISTORY_LIMIT_MAX);
  },
  'history.clear': () => ok,
  'memory.list': () => ok,
  'memory.update': (o) => {
    const m = memId(o);
    return m.ok ? text(o, 'text', APP_MEMORY_TEXT_MAX_CHARS, 'text') : m;
  },
  'memory.forget': memId,
  'memory.clear': () => ok,
  'settings.get': () => ok,
  'settings.set': (o) => {
    const c = checkTalkChanges(o.values);
    return c.ok ? ok : bad(c.message);
  },
  'model.set': (o) => {
    const c = checkModelChange(o);
    return c.ok ? ok : bad(c.message);
  },
  'audit.recent': (o) => optionalLimit(o, APP_AUDIT_LIMIT_MAX),
  'accounts.status': () => ok,
  'jobs.list': () => ok,
  'jobs.stop': (o) => (typeof o.jobId === 'string' && APP_JOB_ID_RE.test(o.jobId) ? ok : bad('jobId must be a job folder name like 2026-11-05-write-my-report')),
  'jobs.edit': (o) => (typeof o.jobId === 'string' && APP_JOB_ID_RE.test(o.jobId) ? text(o, 'text', APP_JOB_REQUEST_MAX, 'text') : bad('jobId must be a job folder name like 2026-11-05-write-my-report')),
  'window.open': () => ok,
  'media.key': (o) => (typeof o.action === 'string' && (MEDIA_KEY_ACTIONS as readonly string[]).includes(o.action) ? ok : bad('action must be play, pause, toggle, next or previous')),
  'confirm.ask': (o) => {
    const t = text(o, 'title', APP_CONFIRM_TITLE_MAX, 'title');
    if (!t.ok) return t;
    const b = text(o, 'body', APP_CONFIRM_BODY_MAX, 'body');
    if (!b.ok) return b;
    const ms = o.timeoutMs;
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1000 || ms > APP_CONFIRM_TIMEOUT_MAX_MS) {
      return bad(`timeoutMs must be a whole number from 1000 to ${APP_CONFIRM_TIMEOUT_MAX_MS}`);
    }
    return rememberable(o.rememberable);
  },
  'confirm.answer': (o) =>
    typeof o.confirmId !== 'string' || !CONFIRM_ID_RE.test(o.confirmId)
      ? bad('confirmId must be the id from a confirm push')
      : typeof o.approve !== 'boolean'
        ? bad('approve must be true or false')
        : o.always !== undefined && o.always !== null && typeof o.always !== 'boolean'
          ? bad('always must be true or false')
          : ok,
  'phone.on': () => ok,
  'phone.off': () => ok,
  'zen.open': () => ok,
  'doctor.run': () => ok,
  'usage.get': () => ok,
  'latency.get': (o) => (o.days === undefined || o.days === null || o.days === 1 || o.days === 7 || o.days === 30 ? ok : bad('days must be 1, 7 or 30')),
  'personal.summary': () => ok,
  'memory.graph': () => ok,
  'memory.suggestions': () => ok,
  'memory.propose': (o) => text(o, 'text', APP_MEMORY_TEXT_MAX_CHARS, 'text'),
  'memory.keep': (o) => {
    const p = propId(o);
    if (!p.ok || o.text === undefined || o.text === null) return p;
    return text(o, 'text', APP_MEMORY_TEXT_MAX_CHARS, 'text');
  },
  'memory.skip': propId,
  'memory.usage': () => ok,
  'replay.set': switchValue,
  'echo.set': switchValue,
  'replay.delete': () => ok,
  'chat.resume': conv,
  'chat.resume.cancel': () => ok,
  'chat.edit': (o) =>
    typeof o.oldId !== 'string' || !APP_ENTRY_ID_RE.test(o.oldId)
      ? bad('oldId must be a history entry id')
      : typeof o.oldHash !== 'string' || !APP_HASH_RE.test(o.oldHash)
        ? bad('oldHash must be the SHA-256 of the old text, in hex')
        : typeof o.conv !== 'string' || !APP_CONV_RE.test(o.conv)
          ? bad('conv must be a conversation id like c_0123456789abcdef')
          : text(o, 'text', APP_CHAT_MAX_CHARS, 'text'),
  'history.versions': entryId,
  'history.conversation': conv,
  'history.deleteVersion': entryId,
  'browser.set': (o) => (isBrowser(o.browser) ? ok : bad('browser must be zen or chrome')),
  'permissions.list': () => ok,
  'permissions.set': (o) =>
    !isRowHost(o.host)
      ? bad('host must be an exact site host like gemini.google.com')
      : !isRowRule(o.rule)
        ? bad('rule must be a rule id like high-risk-key')
        : typeof o.choice === 'string' && PERMISSION_CHOICES.includes(o.choice)
          ? ok
          : bad('choice must be ask, allow or block'),
};

/** The request with only the fields its type uses (nulls dropped). */
function pick(type: AppRequestType, id: string, o: Fields): AppRequest {
  const has = (k: string) => o[k] !== undefined && o[k] !== null;
  switch (type) {
    case 'hello':
      return { id, type, version: o.version as string, ...(o.confirms === true ? { confirms: true } : {}) };
    case 'confirm.ask': {
      const pairs = has('rememberable') ? (o.rememberable as Fields[]).map((p) => ({ host: p.host as string, rule: p.rule as string })) : null;
      const cmd = validCommandId(o.cmd);
      return { id, type, title: o.title as string, body: o.body as string, timeoutMs: o.timeoutMs as number, ...(pairs ? { rememberable: pairs } : {}), ...(cmd ? { cmd } : {}) };
    }
    case 'confirm.answer':
      return { id, type, confirmId: o.confirmId as string, approve: o.approve as boolean, ...(o.always === true ? { always: true as const } : {}) };
    case 'chat.send':
    case 'memory.propose':
      return { id, type, text: o.text as string };
    case 'memory.keep':
      return { id, type, propId: o.propId as string, ...(has('text') ? { text: o.text as string } : {}) };
    case 'memory.skip':
      return { id, type, propId: o.propId as string };
    case 'settings.set':
      return { id, type, values: (checkTalkChanges(o.values) as { changes: Partial<TalkState> }).changes };
    case 'model.set':
      return { id, type, ...(checkModelChange(o) as { changes: ModelChanges }).changes };
    case 'memory.update':
      return { id, type, memId: o.memId as string, text: o.text as string };
    case 'jobs.stop':
      return { id, type, jobId: o.jobId as string };
    case 'jobs.edit':
      return { id, type, jobId: o.jobId as string, text: o.text as string };
    case 'media.key':
      return { id, type, action: o.action as MediaKeyAction };
    case 'memory.forget':
      return { id, type, memId: o.memId as string };
    case 'history.list':
      return { id, type, ...(has('before') ? { before: o.before as string } : {}), ...(has('limit') ? { limit: o.limit as number } : {}) };
    case 'audit.recent':
      return { id, type, ...(has('limit') ? { limit: o.limit as number } : {}) };
    case 'latency.get':
      return { id, type, ...(has('days') ? { days: o.days as number } : {}) };
    case 'replay.set':
    case 'echo.set':
      return { id, type, enabled: o.enabled as boolean };
    case 'chat.resume':
    case 'history.conversation':
      return { id, type, conv: o.conv as string };
    case 'chat.edit':
      return { id, type, oldId: o.oldId as string, oldHash: o.oldHash as string, conv: o.conv as string, text: o.text as string };
    case 'history.versions':
    case 'history.deleteVersion':
      return { id, type, entryId: o.entryId as string };
    case 'browser.set':
      return { id, type, browser: o.browser as BrowserName };
    case 'permissions.set':
      return { id, type, host: o.host as string, rule: o.rule as string, choice: o.choice as PermissionChoice };
    default:
      return { id, type } as AppRequest;
  }
}

/** Parse and validate one line from a client. */
export function parseAppRequest(line: string): ParsedRequest {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return { kind: 'invalid', message: 'not JSON' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'invalid', message: 'not a JSON object' };
  const o = raw as Fields;
  const id = typeof o.id === 'string' && o.id.length > 0 && o.id.length <= APP_ID_MAX_CHARS ? o.id : undefined;
  if (typeof o.type !== 'string') return { kind: 'invalid', ...(id ? { id } : {}), message: 'missing "type"' };
  if (!(APP_REQUEST_TYPES as readonly string[]).includes(o.type)) return { kind: 'unknown', type: o.type.slice(0, 64) };
  const type = o.type as AppRequestType;
  if (!id) return { kind: 'invalid', message: `"${type}" needs an "id" (a string of 1 to ${APP_ID_MAX_CHARS} characters)` };
  const c = CHECKS[type](o);
  if (!c.ok) return { kind: 'invalid', id, message: c.message };
  return { kind: 'request', req: pick(type, id, o) };
}

/** One message as a protocol line (JSON + "\n"). */
export function encodeAppMessage(msg: AppMessage): string {
  return `${JSON.stringify(msg)}\n`;
}
