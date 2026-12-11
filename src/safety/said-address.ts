/**
 * Local addresses the owner said in a command (#713, docs/design/LOCAL-ADDRESSES.md).
 *
 * The local-address rule asks before Stephen opens this Mac or a device on the local network. When the owner
 * names the address in the command ("open localhost:3000"), the question would only repeat what was just said.
 * This file finds those addresses in the owner's own words and compares a URL with them. It is pure: no I/O.
 *
 * An entry is `host` or `host:port`. Only an address that is already local and already in its plain form counts,
 * so a number form like 2130706433 or 127.1 is never taken from a sentence. No port said means the default port.
 */
import { localAddressKind, normalizeHost, type ParsedUrl } from './domains.js';

/** A command names one or two addresses. More than this are ignored. */
export const MAX_SAID_ADDRESSES = 4;
/** Longest entry accepted: a 63 character name, a dot, a suffix and a port fit. */
const MAX_ENTRY_CHARS = 80;

const LEADING = /^[("'“‘<]+/;
const TRAILING = /[.,;:!?)"'”’>]+$/;

interface Said {
  entry: string;
  hasPort: boolean;
}

/** Port as said, '' for the default ports (a URL never shows them), null when it is not a port. */
function portOf(raw: string): string | null {
  if (!/^[0-9]{1,5}$/.test(raw)) return null;
  const n = Number(raw);
  if (n < 1 || n > 65535) return null;
  return n === 80 || n === 443 ? '' : String(n);
}

/** One word of the command as an address entry, or null. `stored`: the word is an entry read back, not speech. */
function entryOf(word: string, stored = false): Said | null {
  let w = word.toLowerCase().replace(LEADING, '').replace(TRAILING, '');
  const scheme = /^https?:\/\//.exec(w);
  if (scheme) w = w.slice(scheme[0].length);
  const authority = w.split(/[/?#]/)[0] ?? '';
  if (authority === '' || authority.length > MAX_ENTRY_CHARS || authority.includes('@')) return null;
  const m = authority.startsWith('[') ? /^(\[[0-9a-f:.]+\])(?::([0-9]+))?$/.exec(authority) : /^([a-z0-9.-]+)(?::([0-9]+))?$/.exec(authority);
  if (!m) return null;
  const host = m[1]!;
  const port = m[2] === undefined ? '' : portOf(m[2]);
  if (port === null) return null;
  // Plain form only: "10.5" and "0x7f.1" are local once folded, but nobody says an address that way.
  if (normalizeHost(host) !== host || !localAddressKind(host)) return null;
  // A name with no dot is an ordinary word unless the owner wrote it as an address (scheme or port).
  const bareWord = !host.includes('.') && !host.startsWith('[') && host !== 'localhost';
  if (bareWord && !stored && !scheme && m[2] === undefined) return null;
  return { entry: port ? `${host}:${port}` : host, hasPort: m[2] !== undefined };
}

/**
 * The local addresses in the owner's words, as `host` or `host:port`. Also reads the spoken forms
 * "localhost 3000", "local host 3000" and "<address> port 3000" / "<address> on port 3000".
 */
export function localAddressesIn(text: string): string[] {
  const words = text.replace(/\blocal host\b/gi, 'localhost').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length && out.length < MAX_SAID_ADDRESSES; i++) {
    const said = entryOf(words[i]!);
    if (!said) continue;
    let entry = said.entry;
    if (!said.hasPort) {
      const next = words.slice(i + 1, i + 4).map((x) => x.toLowerCase().replace(TRAILING, ''));
      const at = next[0] === 'on' && next[1] === 'port' ? 2 : next[0] === 'port' ? 1 : entry === 'localhost' ? 0 : -1;
      const port = at >= 0 && next[at] !== undefined ? portOf(next[at]!) : null;
      if (port) entry = `${entry}:${port}`;
    }
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

/** The entries of a stored list that are well formed, else an empty list. Never throws. */
export function validSaidAddresses(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_SAID_ADDRESSES) return [];
  const ok = v.every((e) => typeof e === 'string' && e.length <= MAX_ENTRY_CHARS && entryOf(e, true)?.entry === e);
  return ok ? [...new Set(v as string[])] : [];
}

/** True when the owner said this URL's address: same host, and the same port (none said means the default port). */
export function saidByOwner(u: ParsedUrl, said: readonly string[]): boolean {
  if (!u.isWeb || u.host === '' || said.length === 0) return false;
  return said.includes(u.port ? `${u.host}:${u.port}` : u.host);
}
