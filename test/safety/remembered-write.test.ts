/**
 * Always allow (#547) PR 2: the write side of src/safety/remembered.ts. The window path in `stephen listen` is the
 * only caller (test/memory/boundary.test.ts pins that).
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compileLists } from '../../src/safety/policy.js';
import {
  AI_CHAT_HOSTS,
  canRememberHost,
  MAX_PERMISSION_ROWS,
  MAX_PERMISSIONS_BYTES,
  readPermissions,
  readPermissionsForWrite,
  writePermissions,
  type RememberedRow,
} from '../../src/safety/remembered.js';
import { safetyCfg } from './fixtures.js';

const lists = compileLists(safetyCfg());
const mine = (sensitiveDomains: string[]) => compileLists(safetyCfg({ sensitiveDomains }));

describe('canRememberHost (the write-time floor)', () => {
  it('lets Enter be remembered on an ordinary host and on each AI chat host', () => {
    for (const host of ['chat.example.com', ...AI_CHAT_HOSTS]) expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(true);
  });

  it('accepts the Send click only on the four AI chat hosts, and not with a sensitive entry (#547)', () => {
    for (const host of AI_CHAT_HOSTS) {
      expect(canRememberHost(host, 'high-risk-click', lists), host).toBe(true);
      expect(canRememberHost(host, 'high-risk-click', mine([host])), host).toBe(false);
    }
    for (const host of ['chat.example.com', 'shop.example.com', 'mail.google.com', 'x.gemini.google.com', 'localhost']) {
      expect(canRememberHost(host, 'high-risk-click', lists), host).toBe(false);
    }
  });

  it('refuses every rule but high-risk-key and the Send click', () => {
    expect(canRememberHost('chat.example.com', 'high-risk-click', lists)).toBe(false);
    for (const rule of ['upload', 'paste', 'evaluate', 'sensitive-domain', 'first-interaction', 'cross-site-typing', 'secret-field']) {
      expect(canRememberHost('chat.example.com', rule, lists), rule).toBe(false);
      expect(canRememberHost('gemini.google.com', rule, lists), rule).toBe(false);
    }
  });

  it('refuses mail, other private apps and built-in sensitive sites', () => {
    for (const host of ['mail.google.com', 'docs.google.com', 'notebooklm.google.com', 'x.sharepoint.com', 'paypal.com', 'www.paypal.com']) {
      expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(false);
    }
  });

  it("refuses a host the user's sensitiveDomains names as the host, a parent domain or a path on it", () => {
    for (const host of ['gemini.google.com', 'intranet.example.org']) {
      const parent = host.split('.').slice(-2).join('.');
      for (const entry of [host, parent, `${host}/settings`]) expect(canRememberHost(host, 'high-risk-key', mine([entry])), entry).toBe(false);
    }
  });

  it('accepts a look-alike as an ordinary host', () => {
    expect(canRememberHost('gemini.google.com.evil.example', 'high-risk-key', lists)).toBe(true);
  });

  it('refuses a host on this Mac or the local network, which the gate never uses a saved Allow on (#713)', () => {
    for (const host of ['192.168.1.1', '127.0.0.1', '10.0.0.5', 'localhost', 'router', 'nas.local', '10.0.0.5.nip.io']) {
      expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(false);
    }
  });

  it('refuses anything that is not an exact normalized host', () => {
    for (const host of ['Gemini.Google.com', 'gemini.google.com.', 'gemini.google.com:443', 'http://gemini.google.com', 'gemini.google.com/app', 'gëmini.com', '*.example.com', '', 'x'.repeat(254)]) {
      expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(false);
    }
  });
});

describe('readPermissionsForWrite and writePermissions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stephen-permw-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const path = () => join(dir, `p${n++}.json`);
  const file = (body: string, mode = 0o600): string => {
    const p = path();
    writeFileSync(p, body);
    chmodSync(p, mode);
    return p;
  };
  const row = (host: string, rule = 'high-risk-key', choice: 'allow' | 'block' = 'allow'): RememberedRow => ({ host, rule, choice, since: '2026-12-11' });
  const good = [row('gemini.google.com'), row('mail.google.com', 'upload', 'block')];
  /** The longest row isRow allows: a 253-character host and a 40-character rule. */
  const longRow = (i: number): RememberedRow => {
    const head = `h${String(i).padStart(3, '0')}`;
    const host = [head + 'a'.repeat(63 - head.length), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
    return row(host, 'a'.repeat(40));
  };

  it('reads a missing file as an empty list and a valid file as its rows', () => {
    expect(readPermissionsForWrite(join(dir, 'nope.json'))).toEqual({ rows: [] });
    expect(readPermissionsForWrite(file(JSON.stringify(good)))).toEqual({ rows: good });
  });

  it.each([
    ['bad JSON', () => file('[{"host":')],
    ['not a list', () => file(JSON.stringify({ rows: good }))],
    ['an unknown key', () => file(JSON.stringify([{ ...good[0], note: 'x' }]))],
    ['a file others can read', () => file(JSON.stringify(good), 0o644)],
    ['too many rows', () => file(JSON.stringify(Array.from({ length: MAX_PERMISSION_ROWS + 1 }, (_, i) => row(`h${i}.example.com`))))],
    ['a too large file', () => file(`[${' '.repeat(MAX_PERMISSIONS_BYTES)}]`)],
    ['a symlink', () => {
      const p = path();
      symlinkSync(file(JSON.stringify(good)), p);
      return p;
    }],
  ])('refuses %s, so a save never overwrites it', (_what, make) => {
    expect(readPermissionsForWrite(make())).toEqual({ error: expect.any(String) });
  });

  it('writes 0600, and the strict reader reads back the same rows', () => {
    const p = path();
    expect(writePermissions(p, good)).toBe('saved');
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(readPermissions(p)).toEqual(good);
    expect(writePermissions(p, [])).toBe('saved');
    expect(readPermissions(p)).toEqual([]);
  });

  it('refuses a row the reader would refuse, and writes nothing', () => {
    const p = file(JSON.stringify(good));
    const before = readFileSync(p);
    for (const bad of [{ ...good[0], host: 'Gemini.Google.com' }, { ...good[0], rule: 'BAD' }, { ...good[0], choice: 'ask' }, { ...good[0], note: 'x' }]) {
      expect(writePermissions(p, [bad as RememberedRow]), JSON.stringify(bad)).toBe('bad-row');
    }
    expect(readFileSync(p)).toEqual(before);
  });

  it('refuses more than MAX_PERMISSION_ROWS rows', () => {
    const rows = Array.from({ length: MAX_PERMISSION_ROWS }, (_, i) => row(`h${i}.example.com`));
    const p = path();
    expect(writePermissions(p, rows)).toBe('saved');
    const before = readFileSync(p);
    expect(writePermissions(p, [...rows, row('one-more.example.com')])).toBe('full');
    expect(readFileSync(p)).toEqual(before);
    expect(readPermissions(p)).toHaveLength(MAX_PERMISSION_ROWS);
  });

  it('refuses a list whose bytes on disk would pass MAX_PERMISSIONS_BYTES, below the row cap', () => {
    let fit = 0;
    while (Buffer.byteLength(`${JSON.stringify(Array.from({ length: fit + 1 }, (_, i) => longRow(i)))}\n`) <= MAX_PERMISSIONS_BYTES) fit++;
    expect(fit).toBeLessThan(MAX_PERMISSION_ROWS);
    const rows = Array.from({ length: fit }, (_, i) => longRow(i));
    const p = path();
    expect(writePermissions(p, rows)).toBe('saved');
    const before = readFileSync(p);
    expect(writePermissions(p, [...rows, longRow(fit)])).toBe('full');
    expect(readFileSync(p)).toEqual(before);
    expect(readPermissions(p)).toHaveLength(fit);
  });
});
