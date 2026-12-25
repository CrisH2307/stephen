/**
 * The command id file (plan A2, issue #43): `<home>/voice/command.json` holds `{"id":"h_<16 hex>"}`, the id of the
 * command the listener is sending to Claude right now. `stephen serve --command-file` reads it per tool call and puts
 * the id on its tool-log records and audit entries as `cmd`, so one id joins history, latency, tool log and audit.
 *
 * The lock latch (Hub.lockedNow), the Stop check after a send (Hub.chatKey, #774) and the safety gate (a Deny counts
 * until the command ends, #769) read the id, only to refuse more, never to allow. A question carries it too, for the "From:" label on its card (#139).
 * Reading never throws. A missing, unreadable, oversized, symlinked, foreign or malformed file gives no id, and the
 * record is written without `cmd`.
 *
 * `local` (#713, docs/design/LOCAL-ADDRESSES.md) is the one field that relaxes the gate: the local addresses the
 * owner said in this command, written at full trust only. The gate does not ask its local-address question about
 * them. The file is private to the user (0600), like the config that sets the gate's rules. A file without a valid
 * id gives no addresses, and the gate checks every entry again.
 */
import { unlinkSync } from 'node:fs';
import { readPrivateJsonFile, writePrivateJsonFileSync } from './fs.js';

/** The only shape accepted as a command id (newHistoryId in src/history/store.ts). */
export const COMMAND_ID_RE = /^h_[0-9a-f]{16}$/;
/** A command file larger than this is not read (27 bytes with the id alone, under 400 with four addresses). */
export const MAX_COMMAND_FILE_BYTES = 1024;

/** `v` when it is a valid command id, else undefined. */
export function validCommandId(v: unknown): string | undefined {
  return typeof v === 'string' && COMMAND_ID_RE.test(v) ? v : undefined;
}

/**
 * Write `{id}` atomically and privately (0600, temp file + rename). Throws on a bad id or a failed write.
 * `local`: the local addresses the owner said in this command (src/safety/said-address.ts), left out when empty.
 */
export function writeCommandFile(path: string, id: string, local: readonly string[] = []): void {
  if (!validCommandId(id)) throw new Error('not a command id');
  writePrivateJsonFileSync(path, local.length > 0 ? { id, local } : { id });
}

/** Remove the command file (no command is going out). Missing is fine. Throws on anything else. */
export function clearCommandFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

function readCommand(path: string): { id?: unknown; local?: unknown } | undefined {
  try {
    const r = readPrivateJsonFile(path, MAX_COMMAND_FILE_BYTES);
    if (!('state' in r) || !r.state || typeof r.state !== 'object' || Array.isArray(r.state)) return undefined;
    return r.state as { id?: unknown; local?: unknown };
  } catch {
    return undefined;
  }
}

/** The id in the command file, or undefined. Never throws. */
export function readCommandId(path: string): string | undefined {
  return validCommandId(readCommand(path)?.id);
}

/**
 * The `local` field of a command file with a valid id, unchecked (the gate validates every entry), else undefined.
 * Never throws.
 */
export function readCommandAddresses(path: string): unknown {
  const c = readCommand(path);
  return c && validCommandId(c.id) ? c.local : undefined;
}
