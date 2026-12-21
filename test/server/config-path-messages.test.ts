/**
 * Messages name the config file Stephen really reads (#709), not a fixed ~/.stephen/config.json.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canvasUrlMissing, canvasUrlSteps } from '../../src/accounts/canvas.js';
import { zenIframeHint } from '../../src/selftest/checks.js';
import { decideConnect } from '../../src/server/connect.js';

const off = { connected: false, mode: null };

function refusal(...args: Parameters<typeof decideConnect>): string {
  const decision = decideConnect(...args);
  if (decision.verdict !== 'refuse') throw new Error('expected a refusal');
  return decision.message;
}

describe('messages name the config file in use', () => {
  let moved: string;
  beforeEach(() => {
    moved = join(mkdtempSync(join(tmpdir(), 'bh-msg-')), 'my-config.json');
    vi.stubEnv('STEPHEN_CONFIG', moved);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('browser_connect refusals name it and still tell the model not to edit it', () => {
    const real = refusal('zen', 'agent', 'real', off);
    expect(real).toContain(`in ${moved} themselves`);
    expect(real).toContain('Do not edit that file yourself.');
    const attachOnly = refusal('zen', 'real', 'agent', off, { attachOnly: true });
    expect(attachOnly).toContain(`Do not edit ${moved} yourself.`);
    for (const message of [real, attachOnly]) expect(message).not.toContain('.stephen/config.json');
  });

  it('the Canvas setup steps and the Zen selftest hint name it', () => {
    for (const message of [canvasUrlSteps(), canvasUrlMissing(), zenIframeHint()]) {
      expect(message).toContain(moved);
      expect(message).not.toContain('.stephen/config.json');
    }
  });

  it('with nothing moved, a message names the default file', () => {
    vi.stubEnv('STEPHEN_CONFIG', '');
    vi.stubEnv('BROWSER_HUB_CONFIG', '');
    vi.stubEnv('STEPHEN_HOME', '');
    vi.stubEnv('BROWSER_HUB_HOME', '');
    vi.stubEnv('HOME', mkdtempSync(join(tmpdir(), 'bh-home-')));
    expect(canvasUrlSteps()).toContain('in ~/.stephen/config.json (or CANVAS_URL');
  });
});
