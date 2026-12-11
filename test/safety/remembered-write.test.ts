/**
 * Always allow (#547) PR 2: the write side of src/safety/remembered.ts. The window path in `stephen listen` is the
 * only caller (test/memory/boundary.test.ts pins that).
 */
import { describe, expect, it } from 'vitest';
import { compileLists } from '../../src/safety/policy.js';
import { AI_CHAT_HOSTS, canRememberHost } from '../../src/safety/remembered.js';
import { safetyCfg } from './fixtures.js';

const lists = compileLists(safetyCfg());
const mine = (sensitiveDomains: string[]) => compileLists(safetyCfg({ sensitiveDomains }));

describe('canRememberHost (the write-time floor)', () => {
  it('lets Enter be remembered on an ordinary host and on each AI chat host', () => {
    for (const host of ['chat.example.com', ...AI_CHAT_HOSTS]) expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(true);
  });

  it('refuses every rule but high-risk-key', () => {
    for (const rule of ['high-risk-click', 'upload', 'paste', 'evaluate', 'sensitive-domain', 'first-interaction', 'cross-site-typing', 'secret-field']) {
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

  it('accepts a look-alike as an ordinary host (its row never matches the real one)', () => {
    expect(canRememberHost('gemini.google.com.evil.example', 'high-risk-key', lists)).toBe(true);
  });

  it('refuses anything that is not an exact normalized host', () => {
    for (const host of ['Gemini.Google.com', 'gemini.google.com.', 'gemini.google.com:443', 'http://gemini.google.com', 'gemini.google.com/app', 'gëmini.com', '*.example.com', '', 'x'.repeat(254)]) {
      expect(canRememberHost(host, 'high-risk-key', lists), host).toBe(false);
    }
  });
});
