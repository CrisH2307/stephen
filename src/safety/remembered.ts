/**
 * Always allow (#547, docs/design/ALWAYS-ALLOW.md): the remembered choices in `<home>/permissions.json` and the pure
 * matcher that says whether a `confirm` step is allowed, blocked or asked. writePermissions has one caller, the
 * window path in `stephen listen` (src/app/server.ts), which runs canRememberHost before it saves an allow row.
 */
import type { ActionRequest, ComposerInfo, ElementInfo, FormButtonInfo, PolicyDecision, RememberablePair, TypedRecord } from '../types.js';
import { readPrivateJsonFile, writePrivateJsonFileSync } from '../lib/fs.js';
import { textLooksSecret, wordsOf } from '../lib/secret-fields.js';
import {
  firesOnlyOnSendWords,
  HIGH_RISK_CJK_NEVER,
  HIGH_RISK_NEVER,
  isEnterKey,
  isMultilineEditor,
  isPaymentFrame,
  keyRisk,
  parseKey,
  secretFieldReason,
  substringRe,
  wordsRe,
} from './classify.js';
import { AI_CHAT_HOSTS, hostMatches, localAddressKind, normalizeHost, parseUrl, type ParsedUrl } from './domains.js';
import { taintFromOtherHosts } from './egress.js';
import { isPrivateUrl, type PolicyLists, type PrivateRead } from './policy.js';
import { stripUnsafe } from './text.js';

export const PERMISSIONS_FILE = 'permissions.json';
export const MAX_PERMISSION_ROWS = 200;
/** 200 rows of about 120 bytes each fit with room to spare. */
export const MAX_PERMISSIONS_BYTES = 64 * 1024;

export type RememberedChoice = 'allow' | 'block';

export interface RememberedRow {
  host: string;
  rule: string;
  choice: RememberedChoice;
  /** YYYY-MM-DD, shown in Settings. */
  since: string;
}

export type RememberedVerdict = 'allow' | 'block' | 'ask';

/**
 * Owner answers 2026-12-06 and 2026-12-16: Enter in a message editor, and a click on the chat box's own Send button
 * right after Stephen typed into that box (its own row).
 */
export const REMEMBERABLE_RULES: ReadonlySet<string> = new Set(['high-risk-key', 'high-risk-click']);

export { AI_CHAT_HOSTS };

/** Money words missing from HIGH_RISK_WORDS. Only the never check uses them, so what asks today does not change. */
export const MONEY_WORDS: readonly string[] = [
  'money', 'send money', 'wire', 'wire transfer', 'payment', 'payments',
  'argent', 'virement', 'paiement', "envoyer de l'argent",
  'dinero', 'transferencia', 'pago', 'enviar dinero',
  'dinheiro', 'transferência', 'pagamento', 'enviar dinheiro',
  'denaro', 'soldi', 'bonifico', 'invia denaro',
  'geld', 'überweisung', 'zahlung', 'geld senden',
  'overschrijving', 'betaling', 'geld sturen', 'geld overmaken',
  'деньги', 'перевод', 'платёж', 'платеж', 'оплата', 'отправить деньги',
];
export const MONEY_CJK: readonly string[] = ['送金', '振込', '汇款', '转账', '付款', '匯款', '轉帳', '송금', '이체'];

const NEVER_RE = wordsRe([...HIGH_RISK_NEVER, ...MONEY_WORDS]);
const NEVER_CJK_RE = substringRe([...HIGH_RISK_CJK_NEVER, ...MONEY_CJK]);

function anyNeverWord(labels: ReadonlyArray<string | null | undefined>): boolean {
  for (const v of labels) {
    if (!v) continue;
    const flat = stripUnsafe(v);
    if (NEVER_RE.test(flat) || NEVER_CJK_RE.test(flat) || textLooksSecret(flat)) return true;
  }
  return false;
}

/** True when any label field holds a never word anywhere ("Send money" has "money"), or reads like a secret. */
export function hasNeverWord(el: ElementInfo): boolean {
  return anyNeverWord([el.name, el.text, el.ariaLabel, el.labelText, el.placeholder, wordsOf(el.nameAttr), wordsOf(el.idAttr)]);
}

/** The same check for one submit control of a form. */
function buttonHasNeverWord(b: FormButtonInfo): boolean {
  return anyNeverWord([b.name, b.text, b.ariaLabel, b.title, wordsOf(b.nameAttr), wordsOf(b.idAttr), b.valueAttr, wordsOf(b.valueAttr)]);
}

const isHttpsDefaultPort = (u: ParsedUrl | null): u is ParsedUrl => u?.protocol === 'https:' && u.port === '' && u.host !== '';

/**
 * The exact host a row for this step is keyed on, or null when the step has none: not https on the default port
 * (parseUrl drops scheme and port, so http and :8443 would share the https row), or an element in a frame from
 * another host (that frame's page chose the labels, so it is never rememberable).
 */
export function rowHost(req: ActionRequest): string | null {
  const page = parseUrl(req.pageUrl);
  if (!isHttpsDefaultPort(page)) return null;
  if (req.element) {
    const frame = parseUrl(req.element.frameUrl);
    if (!isHttpsDefaultPort(frame) || frame.host !== page.host) return null;
  }
  return page.host;
}

/**
 * Private hosts are never rememberable, except an AI chat host that no sensitive list names and whose session has
 * read no private source on another host (reads carry their host; scope would split two chats on one site).
 */
function isNeverHost(req: ActionRequest, host: string, lists: PolicyLists, reads: readonly PrivateRead[]): boolean {
  // A host on this Mac or the local network is never rememberable (#713), also on one of Stephen's own test pages.
  if (localAddressKind(host) !== null) return true;
  if (!isPrivateUrl(req.pageUrl, lists)) return false;
  if (!AI_CHAT_HOSTS.has(host)) return true;
  if (lists.sensitive.some((p) => hostMatches(host, p))) return true;
  return taintFromOtherHosts(reads, host).length > 0;
}

/**
 * Owner decision 2026-12-13: a message box inside a form may be remembered on an AI chat host only, and only when
 * the page listed the form's submit controls (the buttons Enter can press there), there is at least one, each has
 * a label Stephen can read and no never word, and the form posts to this same host over https. A submit control
 * with an address of its own (`formaction`) must post to this same host too.
 */
function formSendIsPlain(el: ElementInfo, host: string): boolean {
  if (!AI_CHAT_HOSTS.has(host)) return false;
  const buttons: unknown = el.formSendButtons;
  if (!Array.isArray(buttons) || buttons.length === 0) return false;
  if (!postsToHost(el.formAction, host)) return false;
  return (buttons as unknown[]).every((b) => isFormButton(b) && formButtonIsPlain(b, host));
}

const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

/** A list entry of the shape the page layer makes. Anything else makes the rule say no instead of throwing. */
function isFormButton(b: unknown): b is FormButtonInfo {
  if (typeof b !== 'object' || b === null) return false;
  const o = b as Record<string, unknown>;
  return (
    typeof o.name === 'string' &&
    strOrNull(o.text) &&
    strOrNull(o.ariaLabel) &&
    strOrNull(o.title) &&
    strOrNull(o.nameAttr) &&
    strOrNull(o.idAttr) &&
    strOrNull(o.valueAttr) &&
    strOrNull(o.formAction)
  );
}

function formButtonIsPlain(b: FormButtonInfo, host: string): boolean {
  return (
    (stripUnsafe(b.name).trim() !== '' || stripUnsafe(b.text ?? '').trim() !== '') &&
    !buttonHasNeverWord(b) &&
    (b.formAction === null || postsToHost(b.formAction, host))
  );
}

/** True when `url` is an https address on exactly `host`, default port, no user name. */
function postsToHost(url: string | null | undefined, host: string): boolean {
  const u = url ? parseUrl(url) : null;
  return isHttpsDefaultPort(u) && !u.hasCredentials && u.host === host;
}

/** Enter or Cmd/Ctrl+Enter, nothing else held. */
function isSendKey(key: string | undefined): boolean {
  if (!key) return false;
  const p = parseKey(key);
  return isEnterKey(p.key) && [...p.modifiers].every((m) => m === 'meta' || m === 'control');
}

/**
 * The never check: may an Allow row for `rule` apply to this step? Pure. `reads` is the session's private reads.
 * The gate runs it on the live request at every use (#547). The window writer has no request it can trust,
 * so it runs canRememberHost instead.
 */
export function canRemember(
  req: ActionRequest,
  rule: string,
  lists: PolicyLists,
  reads: readonly PrivateRead[],
  typed: TypedRecord | null = null,
): boolean {
  if (!REMEMBERABLE_RULES.has(rule)) return false;
  const host = rowHost(req);
  if (host === null || isNeverHost(req, host, lists, reads)) return false;
  const el = req.element;
  if (!el || isPaymentFrame(req.pageUrl) || isPaymentFrame(el.frameUrl)) return false;
  if (rule === 'high-risk-click') return canRememberSendClick(req, el, host, lists, reads, typed);
  if (req.kind === 'press' ? req.focus !== 'element' : req.kind !== 'type') return false;
  if (!isSendKey(req.key)) return false;
  if (!isMultilineEditor(el) || el.isSubmit) return false;
  // Stephen sees the focused field, not the button Enter presses: in a form that button may say "Delete".
  if (el.inForm && !formSendIsPlain(el, host)) return false;
  return secretFieldReason(el) === null && !hasNeverWord(el);
}

/**
 * Owner decision 2026-12-16 (docs/design/ALWAYS-ALLOW-SEND-CLICK.md): a click on the chat box's own Send button, on an AI chat host,
 * right after Stephen typed into that same box with no other step on that tab between. The box must pass the very
 * check Enter into it passes.
 */
function canRememberSendClick(
  req: ActionRequest,
  el: ElementInfo,
  host: string,
  lists: PolicyLists,
  reads: readonly PrivateRead[],
  typed: TypedRecord | null,
): boolean {
  if (req.kind !== 'click' || !AI_CHAT_HOSTS.has(host) || el.isEditable) return false;
  if (!firesOnlyOnSendWords(el) || hasNeverWord(el) || secretFieldReason(el) !== null) return false;
  const c: unknown = el.composer;
  if (!isComposer(c)) return false;
  const box = c.element;
  if (box.frameUrl !== el.frameUrl || isPaymentFrame(box.frameUrl)) return false;
  if (c.tie === 'form') {
    if (!el.isSubmit || !el.inForm || !box.inForm || !postsToHost(el.formAction, host)) return false;
  } else if (el.inForm || box.inForm) return false;
  if (!typed || typed.tab !== req.tab || typed.ref !== box.ref || typed.pageUrl !== req.pageUrl) return false;
  const enter: ActionRequest = { ...req, kind: 'type', key: 'Enter', element: box };
  delete enter.text;
  delete enter.focus;
  return canRemember(enter, 'high-risk-key', lists, reads);
}

/** A composer of the shape the page layer makes. Anything else makes the rule say no instead of throwing. */
function isComposer(c: unknown): c is ComposerInfo {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  if (o.tie !== 'form' && o.tie !== 'near') return false;
  const e = o.element;
  if (typeof e !== 'object' || e === null) return false;
  const b = e as Record<string, unknown>;
  return (
    typeof b.ref === 'string' &&
    typeof b.tag === 'string' &&
    typeof b.role === 'string' &&
    typeof b.name === 'string' &&
    typeof b.frameUrl === 'string' &&
    typeof b.isEditable === 'boolean' &&
    typeof b.inForm === 'boolean' &&
    typeof b.isSubmit === 'boolean' &&
    strOrNull(b.formAction) &&
    ['inputType', 'autocomplete', 'nameAttr', 'idAttr', 'placeholder', 'labelText', 'ariaLabel', 'text'].every((k) => strOrNull(b[k])) &&
    (b.composer === undefined || b.composer === null)
  );
}

/**
 * The write-time floor for an allow row: the host and rule only. It takes no request facts, because the gate that
 * sent them could lie. Stricter than isNeverHost: a sensitiveDomains entry with a path makes the whole host never.
 * Like isNeverHost, it refuses a host on this Mac or the local network (#713).
 * It does not replace canRemember, which the gate runs on the live request at every use (#547).
 */
export function canRememberHost(host: string, rule: string, lists: PolicyLists): boolean {
  if (!REMEMBERABLE_RULES.has(rule) || !isRowHost(host) || localAddressKind(host) !== null) return false;
  const sensitive = lists.sensitive.some((p) => hostMatches(host, p));
  // A Send click row is for the four AI chat hosts only, whatever the private list says (#547).
  if (rule === 'high-risk-click') return AI_CHAT_HOSTS.has(host) && !sensitive;
  if (!lists.privateSources.some((p) => hostMatches(host, p))) return true;
  return AI_CHAT_HOSTS.has(host) && !sensitive;
}

/**
 * What a question may offer to remember: one pair per fired rule, and only when every fired rule passes the never
 * check on the live request and the write-time floor below it. So the offer is never wider than what the window
 * can save: a pair the window would refuse, or a host the list cannot hold, offers nothing. Pure, reads no file.
 */
export function offerablePairs(
  req: ActionRequest,
  decision: PolicyDecision,
  lists: PolicyLists,
  reads: readonly PrivateRead[],
  typed: TypedRecord | null = null,
): RememberablePair[] {
  const host = rowHost(req);
  if (host === null || decision.rules.length === 0) return [];
  if (!decision.rules.every((rule) => canRemember(req, rule, lists, reads, typed) && canRememberHost(host, rule, lists))) return [];
  return decision.rules.map((rule) => ({ host, rule }));
}

/**
 * Which send row on Block also refuses this step (#769): a person reads Block as "Stephen does not send here", by Enter
 * or by click. Narrow on purpose: Submit or Post, and Enter in a single-line field such as a new name, are not sends.
 */
function otherSendRow(req: ActionRequest, rules: readonly string[]): string | null {
  const el = req.element;
  if (rules.includes('high-risk-click') && el && firesOnlyOnSendWords(el)) return 'high-risk-key';
  if (rules.includes('high-risk-key') && (keyRisk(req.key ?? '') === 'high' || (el && isMultilineEditor(el)))) return 'high-risk-click';
  return null;
}

/**
 * Allow, block or ask for a policy decision. Only a `confirm` changes: a block row on any fired rule refuses it, and
 * so does one on the other way to send;
 * an allow row on every fired rule, each passing the never check, skips the ask. Anything else asks as today.
 */
export function rememberedVerdict(
  req: ActionRequest,
  decision: PolicyDecision,
  rows: readonly RememberedRow[],
  lists: PolicyLists,
  reads: readonly PrivateRead[],
  typed: TypedRecord | null = null,
): RememberedVerdict {
  if (decision.verdict !== 'confirm' || decision.rules.length === 0) return 'ask';
  const host = rowHost(req);
  if (host === null) return 'ask';
  const has = (rule: string, choice: RememberedChoice) => rows.some((r) => r.host === host && r.rule === rule && r.choice === choice);
  const other = otherSendRow(req, decision.rules);
  if (decision.rules.some((rule) => has(rule, 'block')) || (other && has(other, 'block'))) return 'block';
  return decision.rules.every((rule) => has(rule, 'allow') && canRemember(req, rule, lists, reads, typed)) ? 'allow' : 'ask';
}

const ROW_KEYS = 'choice,host,rule,since';

/** An exact normalized host: no wildcard, path, port, scheme, trailing dot or upper case. */
export function isRowHost(host: unknown): host is string {
  return typeof host === 'string' && host.length <= 253 && /^[a-z0-9.-]+$/.test(host) && normalizeHost(host) === host;
}

export function isRowRule(rule: unknown): rule is string {
  return typeof rule === 'string' && /^[a-z][a-z-]{0,39}$/.test(rule);
}

function isRow(v: unknown): v is RememberedRow {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== ROW_KEYS) return false;
  const { host, rule, choice, since } = o;
  if (!isRowHost(host) || !isRowRule(rule) || typeof since !== 'string') return false;
  if (choice !== 'allow' && choice !== 'block') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(since);
}

/**
 * Strict reader: the whole file or nothing. Missing, too large, not 0600, a link, bad JSON, an unknown key, a
 * wrong type or more than MAX_PERMISSION_ROWS rows all read as no rows, so Stephen asks.
 */
export function readPermissions(path: string): RememberedRow[] {
  const r = readPrivateJsonFile(path, MAX_PERMISSIONS_BYTES);
  if (!('state' in r)) return [];
  const rows = r.state;
  if (!Array.isArray(rows) || rows.length > MAX_PERMISSION_ROWS || !rows.every(isRow)) return [];
  return rows;
}

export type PermissionsRead = { rows: RememberedRow[] } | { error: string };

/**
 * The writer's reader. A missing file is an empty list. Anything readPermissions reads as no rows is an error, so a
 * damaged file, and the Block rows in it, is never overwritten by a save.
 */
export function readPermissionsForWrite(path: string): PermissionsRead {
  const r = readPrivateJsonFile(path, MAX_PERMISSIONS_BYTES);
  if ('missing' in r) return { rows: [] };
  if ('error' in r) return { error: r.error };
  const rows = r.state;
  if (!Array.isArray(rows) || rows.length > MAX_PERMISSION_ROWS || !rows.every(isRow)) return { error: 'is not a valid list' };
  return { rows };
}

export type PermissionsWrite = 'saved' | 'full' | 'bad-row';

/**
 * Writes only a list readPermissions reads back whole: valid rows, at most MAX_PERMISSION_ROWS, and at most
 * MAX_PERMISSIONS_BYTES as written (a bigger file would read as no rows). Throws when the write itself fails.
 */
export function writePermissions(path: string, rows: readonly RememberedRow[]): PermissionsWrite {
  if (!rows.every(isRow)) return 'bad-row';
  if (rows.length > MAX_PERMISSION_ROWS) return 'full';
  if (Buffer.byteLength(`${JSON.stringify(rows)}\n`) > MAX_PERMISSIONS_BYTES) return 'full';
  writePrivateJsonFileSync(path, rows);
  return 'saved';
}
