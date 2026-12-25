// Safety layer entry point — owned by worktree wt-safety. Export signatures are a frozen contract.
import { join } from 'node:path';
import type { ConfirmPrompt, Confirmer, IAuditLog, ISafetyGate, ResolvedConfig } from '../types.js';
import { AuditLog } from './audit.js';
import { buildConfirmer, redactValue as redact } from './confirm.js';
import { SafetyGate } from './gate.js';
import { PERMISSIONS_FILE } from './remembered.js';
import { escapeUntrustedTags } from './text.js';
import type { LandingVerdict } from './policy.js';

export type ElicitFn = (prompt: ConfirmPrompt) => Promise<'accept' | 'decline' | 'cancel'>;

export interface SafetyDeps {
  /** Present when the MCP client advertised the elicitation capability. */
  elicit?: ElicitFn;
  /** Override the confirmer entirely (tests). */
  confirmer?: Confirmer;
  /** Defaults to process.platform; 'darwin' enables the osascript dialog. */
  platform?: NodeJS.Platform;
  /** Clock for rate limiting (tests). */
  now?: () => number;
  /** `serve --trust wake`: written on the private-read audit lines (absent = trusted). */
  trust?: 'wake';
  /**
   * `serve --command-file`: the listener's command id, asked by the audit log for each entry it writes (`cmd`).
   * A label only: it goes to the audit log. The gate gets `questionCommand`.
   */
  commandId?: () => string | undefined;
  /**
   * The command id the asking tool call started with: for the question card's "From:" label (#139), and for the gate,
   * where a Deny counts until that command ends (#769). It can only make the gate refuse more.
   */
  questionCommand?: () => string | undefined;
  /**
   * `serve --command-file`: the local addresses the owner said in the running command (#713). The gate does not ask
   * the local-address question about them. It ignores them under `trust: 'wake'`.
   */
  ownerAddresses?: () => unknown;
  /** Test pages the caller serves itself (selftest, click eval), as `host:port`: the gate does not treat them as local. */
  selfPages?: readonly string[];
}

export function createSafety(cfg: ResolvedConfig, deps?: SafetyDeps): { gate: ISafetyGate; audit: IAuditLog } {
  const audit = new AuditLog({ path: cfg.auditLogPath, ...(deps?.commandId ? { commandId: deps.commandId } : {}) });
  const confirmer =
    deps?.confirmer ?? buildConfirmer(cfg.safety, { elicit: deps?.elicit, platform: deps?.platform, home: cfg.home, commandId: deps?.questionCommand });
  const gate = new SafetyGate({
    safety: cfg.safety,
    confirmer,
    audit,
    now: deps?.now,
    ...(deps?.trust ? { trust: deps.trust } : {}),
    ...(deps?.ownerAddresses ? { ownerAddresses: deps.ownerAddresses } : {}),
    ...(deps?.questionCommand ? { commandId: deps.questionCommand } : {}),
    ...(deps?.selfPages ? { selfPages: deps.selfPages } : {}),
    // Always allow (#547): the gate only reads this file. Only the window path in `stephen listen` writes it.
    permissionsPath: join(cfg.home, PERMISSIONS_FILE),
  });
  return { gate, audit };
}

export type { LandingVerdict };

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Wrap page-derived text so the model treats it as data:
 * <untrusted_web_content source="z1" origin="https://example.com">…</untrusted_web_content>
 * Any occurrence of "</untrusted_web_content" (or an opening tag) inside `text` is neutralized as "&lt;…".
 */
export function wrapUntrusted(source: string, url: string, text: string): string {
  let origin = 'unknown';
  try {
    const u = new URL(url);
    origin = u.origin !== 'null' ? u.origin : u.protocol === 'about:' ? u.href.split(/[?#]/)[0] ?? u.protocol : u.protocol;
  } catch {
    /* unknown */
  }
  const safe = escapeUntrustedTags(text);
  return `<untrusted_web_content source="${escapeAttr(source)}" origin="${escapeAttr(origin)}">\n${safe}\n</untrusted_web_content>`;
}

/** Redact a typed value for logs/prompts: '[23 chars] "Hello Mar…"' — secrets become '[redacted, 12 chars]'. */
export function redactValue(value: string, secret: boolean): string {
  return redact(value, secret);
}

/** Log-safe URL: origin + capped path, query → '?…', fragment → '#…' (for server-side audit args / recent_actions). */
export { redactUrl, digest } from './text.js';
