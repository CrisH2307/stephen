/**
 * What Stephen did for one command, as short lines for the chat's action chain (UI-PLAN v3.2, "3 steps · 9.8 s"):
 * browser actions from the audit log that happened while the command ran, oldest first, refusals named in words, then
 * the other tools from the tool log ("Searched your mail").
 *
 * Only fields the audit already redacts are used (kind, element, error), never arguments, URLs or typed text. An
 * element label can still be page text, so the helper shows every line with Text(verbatim:). The model sees stored
 * lines only after an edit, inside the untrusted wrapper (quotePrompt in src/history/resume.ts).
 *
 * Entries are matched by time. An entry that carries this command's id (`cmd`, written by `serve --command-file`)
 * is also shown when it was written outside that time. An entry labelled with another valid command id is left out,
 * so one command's refusal never shows under the next. An entry with no id (or an invalid one) is matched by time
 * only, so a refusal never goes missing. A background job acting in the same seconds can still add a line.
 */
import { MAX_CHAT_STEPS, MAX_STEP_CHARS, type ChatStep } from '../history/store.js';
import { validCommandId } from '../lib/command-id.js';
import { compileLists, isPrivateUrl } from '../safety/policy.js';
import { truncate } from '../safety/text.js';
import type { ToolCallRecord } from '../server/tool-log.js';
import type { LatencyToolName } from '../telemetry/latency.js';
import type { ActionKind, AuditEntry } from '../types.js';
import { MCP_SERVER_NAME } from '../voice/claude.js';

export { MAX_CHAT_STEPS, MAX_STEP_CHARS, type ChatStep };

/** Audit entries read to build one command's steps (newest first; a command makes far fewer). */
const STEPS_AUDIT_LIMIT = 100;
/** The steps wait at most this long for the audit read; after that the command has none (R10a-9). */
export const STEPS_AUDIT_WAIT_MS = 400;
/** Audit lines up to this long before the command's start or after its end still count (clock and write slack). */
const SLACK_MS = 1000;

/** Private sites from the built-in lists only (used when the owner's lists are not passed). */
const BUILTIN_LISTS = compileLists({ blockedDomains: [], sensitiveDomains: [] });
export const BUILTIN_PRIVATE = (url: string): boolean => isPrivateUrl(url, BUILTIN_LISTS);

/** A URL cut to its origin (no path, query or hash); undefined when it does not parse to one. */
function originOf(u: string | undefined): string | undefined {
  if (u === undefined) return undefined;
  try {
    const o = new URL(u).origin;
    return o === 'null' ? undefined : o;
  } catch {
    return undefined;
  }
}

/**
 * T6 step 3 (docs/design/STOP-AND-ACTIVITY.md): an audit entry on a private site loses its element label, intent,
 * error and args, and its URLs are cut to the origin. A Gmail row label can hold a code. Used for audit.recent and
 * for the steps that chat.done sends and the history file stores.
 */
export function hidePrivateFields(e: AuditEntry, isPrivate: (url: string) => boolean): AuditEntry {
  if (![e.urlBefore, e.urlAfter].some((u) => u !== undefined && isPrivate(u))) return e;
  const out = { ...e };
  delete out.element;
  delete out.intent;
  delete out.error;
  delete out.args;
  for (const k of ['urlBefore', 'urlAfter'] as const) {
    if (out[k] === undefined) continue;
    const o = originOf(out[k]);
    if (o === undefined) delete out[k];
    else out[k] = o;
  }
  return out;
}

/**
 * Why a denied line was refused, in words for people (#791, #800). The answer and the verdict come before `error`: the
 * error text of a question or a rule is written for the model. An unanswered question is also written as declined.
 * helper/ConversationsPage.swift has the same rule.
 */
function refusalReason(a: AuditEntry): string {
  if (a.confirmation === 'unavailable') return 'Stephen could not ask you';
  if (a.confirmation === 'declined' || (a.verdict === 'confirm' && !a.confirmation)) return 'you did not allow it';
  return (a.verdict !== 'deny' && a.error) || "Stephen's safety rules";
}

/** "Tried to <do>, it failed" and "Refused: <do>", "<done>" for a step that worked. */
type Words = readonly [doIt: string, done: string];

/** Mostly the words of activityText in helper/ActivityPage.swift. An element label follows `join`; `bare` stands in without one. */
const KINDS: Record<ActionKind, { words: Words; join?: string; bare?: string }> = {
  navigate: { words: ['open a page', 'Opened a page'] },
  click: { words: ['click', 'Clicked'], bare: 'something' },
  hover: { words: ['point at', 'Pointed at'], bare: 'something' },
  type: { words: ['type into', 'Typed into'], bare: 'a field' },
  select: { words: ['choose an option in', 'Chose an option in'], bare: 'a list' },
  press: { words: ['press a key', 'Pressed a key'], join: 'on' },
  scroll: { words: ['scroll', 'Scrolled'], join: 'on' },
  // The page has the file; many sites send it only with the form.
  upload: { words: ['add a file to the page', 'Added a file to the page'], join: 'with' },
  dialog: { words: ['answer a dialog', 'Answered a dialog'] },
  evaluate: { words: ['run a script', 'Ran a script'] },
  tab_open: { words: ['open a tab', 'Opened a tab'] },
  tab_close: { words: ['close a tab', 'Closed a tab'] },
  tab_focus: { words: ['switch tabs', 'Switched tabs'] },
  connect: { words: ['connect a browser', 'Connected a browser'] },
  read: { words: ['read a page', 'Read a page'] },
};

const READ_TOOLS = {
  browser_status: ['check your browsers', 'Checked your browsers'],
  tabs_list: ['look at your tabs', 'Looked at your tabs'],
  snapshot: ['read a page', 'Read a page'],
  find: ['read a page', 'Read a page'],
  read_text: ['read a page', 'Read a page'],
  screenshot: ['take a screenshot', 'Took a screenshot'],
  wait_for: ['wait for the page', 'Waited for the page'],
  recent_actions: ['check its recent actions', 'Checked its recent actions'],
  desktop_status: ['check your Mac', 'Checked your Mac'],
  canvas_due: ['check what is due', 'Checked what is due'],
  canvas_announcements: ['check Canvas announcements', 'Checked Canvas announcements'],
  canvas_inbox: ['check your Canvas inbox', 'Checked your Canvas inbox'],
  calendar_events: ['check your calendar', 'Checked your calendar'],
  notion_todos: ['check your Notion to-dos', 'Checked your Notion to-dos'],
  notion_search: ['search Notion', 'Searched Notion'],
  gmail_search: ['search your mail', 'Searched your mail'],
  gmail_read: ['read an email', 'Read an email'],
  weather_now: ['check the weather', 'Checked the weather'],
} as const satisfies Record<string, Words>;

/** Controls with no page. Their gate line says tab_open only because the rate limit needs a kind (Desktop.rateRequest). */
const DESKTOP_TOOLS = {
  open_app: ['open an app', 'Opened an app'],
  media_control: ['control playback', 'Controlled playback'],
  volume: ['change the volume', 'Changed the volume'],
} as const satisfies Record<string, Words>;

/** Back and forward are "ok" with no page to go to, so never "Went back". */
const HISTORY: Words = ['use back, forward or reload', 'Used back, forward or reload'];

/** Typed by the tool list, so a new tool without words does not compile. */
const TOOLS: Record<Exclude<LatencyToolName, 'other'>, Words> = {
  ...READ_TOOLS,
  ...DESKTOP_TOOLS,
  browser_connect: KINDS.connect.words,
  tab_open: KINDS.tab_open.words,
  tab_focus: KINDS.tab_focus.words,
  tab_close: KINDS.tab_close.words,
  navigate: KINDS.navigate.words,
  history: HISTORY,
  click: ['click something', 'Clicked something'],
  hover: ['point at something', 'Pointed at something'],
  type: ['type into a field', 'Typed into a field'],
  fill_form: ['fill a form', 'Filled a form'],
  select_option: ['choose an option', 'Chose an option'],
  press_key: KINDS.press.words,
  scroll: KINDS.scroll.words,
  upload_file: KINDS.upload.words,
  handle_dialog: KINDS.dialog.words,
  evaluate: KINDS.evaluate.words,
  open_url: ['open a page', 'Opened a page'],
  play_media: ['play something', 'Played something'],
  // Also "ok" when spoken replies are off, so never "Said".
  announce: ['say a short line', 'Wrote a short line to say'],
};

/** Audit lines that no model tool writes. */
const AUDIT_ONLY: Record<string, Words> = {
  voice_media: DESKTOP_TOOLS.media_control,
  memory: ['change your memory', 'Changed your memory'],
  edit_resend: ['send an edited request', 'Sent an edited request'],
  job_start: ['start a job', 'Started a job'],
  job_stop: ['stop a job', 'Stopped a job'],
  job_end: ['finish a job', 'Finished a job'],
};

const toolTable = new Map<string, Words>(Object.entries({ ...TOOLS, ...AUDIT_ONLY }));
const toolWords = (tool: string): Words => toolTable.get(tool) ?? ['do a step', 'Did a step'];

const STEPHEN_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

/**
 * The words for the tool Claude just asked for (#57). Fixed words only: no input, label or raw name. The gate, the lock
 * and the tool come later, so this never says that a step was allowed or done. null: show nothing (`announce` is the
 * spoken line itself).
 */
export function liveStep(name: string): string | null {
  const tool = name.startsWith(STEPHEN_PREFIX) ? name.slice(STEPHEN_PREFIX.length) : '';
  if (tool === 'announce') return null;
  return Object.hasOwn(TOOLS, tool) ? TOOLS[tool as keyof typeof TOOLS][0] : 'do a step';
}

function actionWords(a: AuditEntry): Words {
  // A click or a song can carry a "read" line of its own; only a tool that reads names what it read.
  const toolSaysMore = (a.kind === 'read' && Object.hasOwn(READ_TOOLS, a.tool)) || (a.kind === 'tab_open' && Object.hasOwn(DESKTOP_TOOLS, a.tool)) || a.tool === 'history';
  const k = !toolSaysMore && a.kind && Object.hasOwn(KINDS, a.kind) ? KINDS[a.kind] : undefined;
  if (!k) return toolWords(a.tool);
  const tail = a.element ? ` ${k.join ? `${k.join} ` : ''}${a.element}` : k.bare ? ` ${k.bare}` : '';
  return [k.words[0] + tail, k.words[1] + tail];
}

/**
 * The gate's line for an allowed action. It is written before the action runs, so it never says that something was done.
 * Only the gate writes a list of rules on an ok line with a kind.
 */
const isGateLine = (a: AuditEntry): boolean => a.outcome === 'ok' && !!a.kind && Array.isArray(a.args?.rules);

/** Tools that write no line of their own when they work. */
const SILENT_TOOLS = new Set(['browser_connect', 'tab_focus']);

/**
 * Whether later lines of the same tool settle this gate line. Every other tool writes a line for each outcome, and one
 * call can have several gate lines (each field of fill_form, a type that also presses Enter).
 */
function isSettled(gate: AuditEntry, later: AuditEntry[]): boolean {
  const same = later.filter((b) => b.tool === gate.tool);
  const next = same[0];
  if (!SILENT_TOOLS.has(gate.tool) || !next) return same.length > 0;
  if (isGateLine(next)) return false;
  // A refusal with an answer and no kind is this call's (the tool's own question, or the lock after a yes). Any other is a later call's.
  return next.outcome !== 'denied' || (next.kind === undefined && next.confirmation !== undefined);
}

/**
 * The steps of command `id` that ran from `startMs` to `endMs` (epoch ms). `audit` may be in any order,
 * except that lines with the same time must be oldest first.
 * Without `id` every entry is matched by time only. `hide` runs on a line only when its words are made: which lines
 * show depends on `args`, which hidePrivateFields drops.
 */
export function commandSteps(
  audit: AuditEntry[],
  calls: ToolCallRecord[],
  startMs: number,
  endMs: number,
  id?: string,
  hide: (a: AuditEntry) => AuditEntry = (a) => a,
): ChatStep[] {
  const steps: ChatStep[] = [];
  const auditTools = new Set<string>();
  const inside = audit
    .map((a) => ({ a, t: Date.parse(a.ts) }))
    .filter(({ a, t }) => {
      if (!Number.isFinite(t)) return false;
      if (id !== undefined && a.cmd === id) return true;
      // Another command's valid id drops the entry. No id, or an invalid one, falls back to time only.
      if (id !== undefined && validCommandId(a.cmd) !== undefined) return false;
      return t >= startMs - SLACK_MS && t <= endMs + SLACK_MS;
    })
    .sort((x, y) => x.t - y.t)
    .map(({ a }) => a);
  const shown = inside.filter((a, k) => !isGateLine(a) || !isSettled(a, inside.slice(k + 1)));
  // A gate line that is left had no outcome: a silent tool that worked, or a call that was stopped. The tool log knows.
  const worked = (tool: string): boolean => {
    const left = shown.filter((a) => a.tool === tool && isGateLine(a)).length;
    const okLines = shown.filter((a) => a.tool === tool && a.outcome === 'ok' && !isGateLine(a)).length;
    return SILENT_TOOLS.has(tool) && calls.filter((c) => c.tool === tool && !c.isError).length - okLines >= left;
  };
  for (const a of shown) {
    auditTools.add(a.tool);
    const safe = hide(a);
    const [doIt, done] = actionWords(safe);
    if (a.outcome === 'denied') {
      steps.push({ text: `Refused: ${doIt}. ${refusalReason(safe)}`, status: 'refused' });
    } else if (a.outcome === 'error') {
      steps.push({ text: `Tried to ${doIt}, it failed`, status: 'failed' });
    } else if (isGateLine(a) && !worked(a.tool)) {
      steps.push({ text: `Allowed to ${doIt}, result not known`, status: 'ok' });
    } else if (a.args?.dialogOpened !== undefined) {
      // The dialog may be the page asking to stay: a tab_close or a page load is then not done.
      steps.push({ text: `Started to ${doIt}, then the page showed a dialog`, status: 'ok' });
    } else {
      steps.push({ text: done, status: 'ok' });
    }
  }
  for (const c of calls) {
    if (auditTools.has(c.tool)) continue;
    const [doIt, done] = toolWords(c.tool);
    steps.push(c.isError ? { text: `Tried to ${doIt}, it failed`, status: 'failed' } : { text: done, status: 'ok' });
  }
  return steps.slice(0, MAX_CHAT_STEPS).map((s) => ({ ...s, text: truncate(s.text, MAX_STEP_CHARS) }));
}

/**
 * One audit read, then the steps of command `id` that took `ms` and ended at `end` (ADR-007 point 6): the same list
 * goes to the history line and to chat.done. A failed or slow (STEPS_AUDIT_WAIT_MS) read gives undefined, so nothing
 * is stored or sent; no steps at all also gives undefined. Never rejects.
 */
export async function readCommandSteps(
  audit: { recent(limit: number): Promise<AuditEntry[]> } | null,
  calls: ToolCallRecord[],
  id: string,
  ms: number,
  end: number,
  isPrivate: (url: string) => boolean = BUILTIN_PRIVATE,
): Promise<ChatStep[] | undefined> {
  let entries: AuditEntry[] | null = [];
  if (audit && ms > 0) {
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<null>((r) => (timer = setTimeout(() => r(null), STEPS_AUDIT_WAIT_MS)));
    const read = Promise.resolve()
      .then(() => audit.recent(STEPS_AUDIT_LIMIT))
      .catch(() => null);
    entries = await Promise.race([read, slow]).finally(() => clearTimeout(timer));
  }
  if (entries === null) return undefined;
  // recent() gives the newest line first. Lines of the same millisecond keep the order given, so turn the list round.
  const steps = commandSteps(entries.toReversed(), calls, end - ms, end, id, (e) => hidePrivateFields(e, isPrivate));
  return steps.length > 0 ? steps : undefined;
}
