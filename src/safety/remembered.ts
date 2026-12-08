/**
 * Always allow (#547, docs/design/ALWAYS-ALLOW.md): remembered choices per (exact host, rule), and the pure matcher
 * the gate runs before it asks. Only `stephen listen` writes the file, on a click in the Stephen window (PR 2); this
 * module only reads it. Every doubt ends in "ask": a missing or malformed file, a host or rule on the never list, an
 * element that is not a message editor outside a form.
 */
import type { ActionRequest, ElementInfo, PolicyDecision } from '../types.js';
import { readPrivateJsonFile } from '../lib/fs.js';
import { isEnterKey, isMultilineEditor, isPaymentFrame, neverRememberWords, parseKey } from './classify.js';
import { type DomainPattern, findMatch, hostMatches, isIpHost, normalizeHost, parseUrl } from './domains.js';
import type { PolicyLists } from './policy.js';

export const PERMISSIONS_FILE = 'permissions.json';
export const PERMISSIONS_VERSION = 1;
export const MAX_REMEMBERED_ROWS = 200;
const MAX_PERMISSIONS_BYTES = 64 * 1024;

/**
 * Rules a person may Always allow. Cris, 2026-12-08: Enter in a text box only at first (`high-risk-key`).
 * `high-risk-click` (Send and Post buttons) is a later PR once this one is used.
 */
export const REMEMBERABLE_RULES: ReadonlySet<string> = new Set(['high-risk-key']);

/**
 * Private hosts that may still get a row: AI chats, where sending what you typed is the whole point (the #547 case).
 * Exact hosts only. Text read on mail or another private site and typed here still asks (`cross-site-typing`).
 */
export const AI_CHAT_HOSTS: ReadonlySet<string> = new Set(['gemini.google.com', 'chatgpt.com', 'chat.openai.com', 'claude.ai']);

export type RememberedChoice = 'allow' | 'block';

export interface RememberedRow {
  host: string;
  rule: string;
  choice: RememberedChoice;
  /** YYYY-MM-DD, shown in Settings so old rows are easy to spot. */
  since: string;
}

export interface RememberKey {
  host: string;
  rule: string;
}

export type RememberedVerdict = 'allow' | 'block' | 'ask';

const RULE_RE = /^[a-z][a-z-]{0,39}$/;
/** A normalized DNS name (IDN already punycode). No IP literals, ports or wildcards. */
const HOST_RE = /^(?=.{1,253}$)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/;

function isExactHost(host: string): boolean {
  return HOST_RE.test(host) && !isIpHost(host) && normalizeHost(host) === host;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRow(v: unknown): v is RememberedRow {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  if (Object.keys(r).sort().join(',') !== 'choice,host,rule,since') return false;
  return (
    typeof r.host === 'string' &&
    isExactHost(r.host) &&
    typeof r.rule === 'string' &&
    RULE_RE.test(r.rule) &&
    (r.choice === 'allow' || r.choice === 'block') &&
    typeof r.since === 'string' &&
    DATE_RE.test(r.since)
  );
}

/**
 * Strict: the whole file or nothing. `{ "version": 1, "rows": [...] }`, every row exactly {host, rule, choice, since},
 * at most MAX_REMEMBERED_ROWS, no two rows for one (host, rule). Anything else is null, and the caller asks.
 */
export function parsePermissions(state: unknown): RememberedRow[] | null {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null;
  const s = state as Record<string, unknown>;
  if (Object.keys(s).sort().join(',') !== 'rows,version') return null;
  if (s.version !== PERMISSIONS_VERSION || !Array.isArray(s.rows)) return null;
  if (s.rows.length > MAX_REMEMBERED_ROWS || !s.rows.every(isRow)) return null;
  const rows = s.rows as RememberedRow[];
  const keys = new Set(rows.map((r) => `${r.host} ${r.rule}`));
  return keys.size === rows.length ? rows : null;
}

/** The rows in `path`, or [] when the file is missing, unsafe (link, mode, owner) or malformed. Never throws. */
export function readPermissions(path: string): RememberedRow[] {
  const r = readPrivateJsonFile(path, MAX_PERMISSIONS_BYTES);
  if (!('state' in r)) return [];
  return parsePermissions(r.state) ?? [];
}

/**
 * Why (host, rule) can never get an Allow row, or null. Pure and request-free, so the app server can run it on a
 * window's `confirm.answer` without trusting what the gate sent. Private and sensitive hosts are on the list because
 * typing on the mail site just read does not fire the cross-site rules: a remembered Enter there would let an
 * injected email send the inbox out with no click.
 */
export function neverAllowReason(host: string, rule: string, lists: PolicyLists): string | null {
  if (!REMEMBERABLE_RULES.has(rule)) return 'rule';
  if (!isExactHost(host)) return 'host';
  // Host only, path ignored: x.com/messages makes all of x.com a never host, since a row is per host.
  const listed = (patterns: readonly DomainPattern[]) => patterns.some((p) => hostMatches(host, p));
  if (listed(lists.blocked)) return 'blocked host';
  if (listed(lists.sensitive)) return 'sensitive host';
  if (listed(lists.privateSources) && !AI_CHAT_HOSTS.has(host)) return 'private host';
  return null;
}

/**
 * The element Enter goes into, when it can be remembered: a message editor (textarea or editable area) that is not
 * in a form, not in a payment frame, has no never word in its labels and lives in the page's own frame. Enter in a
 * single-line field or a form field asks every time: Stephen sees the field, not the button Enter presses.
 */
function rememberableEditor(req: ActionRequest, pageHost: string): ElementInfo | null {
  if (req.kind !== 'press' && req.kind !== 'type') return null;
  if (!req.key || !isEnterKey(parseKey(req.key).key)) return null;
  if (parseKey(req.key).modifiers.has('shift') || parseKey(req.key).modifiers.has('alt')) return null;
  if (req.kind === 'press' && req.focus !== 'element') return null;
  const el = req.element;
  if (!el || !isMultilineEditor(el) || el.inForm) return null;
  if (isPaymentFrame(el.frameUrl)) return null;
  const frame = parseUrl(el.frameUrl);
  // ponytail: only the element's own frame is compared; a same-host frame nested in a cross-host frame passes.
  // Upgrade path: the driver reports the frame chain.
  if (!frame?.isWeb || frame.host !== pageHost) return null;
  if (neverRememberWords(el).length > 0) return null;
  return el;
}

/** The page's host, when it is a web page; '' otherwise. */
function pageHostOf(req: ActionRequest): string {
  const u = parseUrl(req.pageUrl);
  return u?.isWeb ? u.host : '';
}

/**
 * The (host, rule) keys the Ask box may offer "Always allow" for, or null when any confirm rule that fired cannot be
 * remembered for this step. Never for a deny or an allow verdict.
 */
export function rememberableKeys(req: ActionRequest, decision: PolicyDecision, lists: PolicyLists): RememberKey[] | null {
  if (decision.verdict !== 'confirm' || decision.rules.length === 0) return null;
  const host = pageHostOf(req);
  if (!host) return null;
  for (const rule of decision.rules) {
    if (neverAllowReason(host, rule, lists) !== null) return null;
  }
  if (decision.rules.includes('high-risk-key') && !rememberableEditor(req, host)) return null;
  return decision.rules.map((rule) => ({ host, rule }));
}

/**
 * What the remembered rows say about a confirm decision. 'block' when any fired rule has a Block row for the page's
 * host (safe for any rule). 'allow' only when every fired rule can be remembered for this step and has an Allow row.
 * 'ask' otherwise, and always for a deny or allow verdict: a row never changes a deny.
 */
export function matchRemembered(
  req: ActionRequest,
  decision: PolicyDecision,
  rows: readonly RememberedRow[],
  lists: PolicyLists,
): RememberedVerdict {
  if (decision.verdict !== 'confirm') return 'ask';
  const host = pageHostOf(req);
  if (!host) return 'ask';
  const choiceOf = (rule: string) => rows.find((r) => r.host === host && r.rule === rule)?.choice;
  if (decision.rules.some((rule) => choiceOf(rule) === 'block')) return 'block';
  const keys = rememberableKeys(req, decision, lists);
  if (keys && keys.every((k) => choiceOf(k.rule) === 'allow')) return 'allow';
  return 'ask';
}
