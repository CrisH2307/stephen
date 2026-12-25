/** #656: the notification when listening stops by itself (helper/StephenControl.swift), run by a Swift harness that shows none. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES } from '../../src/helper/install.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SWIFTC = process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc';
const work = mkdtempSync(join(tmpdir(), 'stephen-notice-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('the notification when listening stops by itself (#656)', () => {
  it.runIf(process.platform === 'darwin')('once per stop, never after Stop, never with a sound', () => {
    const bin = join(work, 'stop-notice');
    const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(ROOT, 'helper', f));
    const args = ['-swift-version', '5', '-o', bin, ...sources, join(ROOT, 'test', 'helper', 'swift', 'stop-notice', 'main.swift'), ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])];
    const c = spawnSync(SWIFTC, args, { encoding: 'utf8', timeout: 600_000 });
    expect(c.stderr + c.stdout).not.toMatch(/error:/);
    const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 30_000 });
    expect(r.stdout.trim()).toBe('ok');
    expect(r.status).toBe(0);
  }, 600_000);

  it('only the built app shows it: a control in a test program stays quiet', () => {
    expect(readFileSync(join(ROOT, 'helper', 'StephenControl.swift'), 'utf8')).toContain('notify = Bundle.main.bundleIdentifier == nil ? { _ in } : { showStopNotice($0, log: log) }');
    expect(readFileSync(join(ROOT, 'helper', 'Info.plist'), 'utf8')).toContain('<key>CFBundleIdentifier</key>');
  });
});
