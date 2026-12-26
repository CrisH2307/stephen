/** B9: a PR touching a safety path needs [DEV REVIEW] in its title (scripts/safety-paths.mjs, safety-paths.yml). */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script, no types
import { SAFETY_PATHS, safetyFiles, safetyProblem } from '../../scripts/safety-paths.mjs';
import { SAFETY_PATHS as LADDER_PATHS } from '../../src/telemetry/incident-ladder.js';

const ROOT = join(import.meta.dirname, '..', '..');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

describe('safety paths check', () => {
  it('a safety file without the tag fails and names the file; with the tag it passes', () => {
    const p = safetyProblem('jobs: tidy', ['README.md', 'src/safety/gate.ts']);
    expect(p).toContain('[DEV REVIEW]');
    expect(p).toContain('  src/safety/gate.ts');
    expect(p).not.toContain('README.md');
    expect(safetyProblem('[DEV REVIEW] jobs: tidy', ['src/safety/gate.ts'])).toBeNull();
    expect(safetyProblem('NEEDS_CRIS_REVIEW | [DEV REVIEW] ci: x', ['.github/workflows/ci.yml'])).toBeNull();
  });

  it('no safety file: passes without the tag', () => {
    expect(safetyProblem('docs: x', ['docs/README.md', 'src/voice/claude.ts'])).toBeNull();
  });

  it('folders match by prefix, files only exactly', () => {
    expect(safetyFiles(['src/safety/text.ts', 'src/safetyish.ts', 'src/lib/fs.ts', 'src/lib/fs.ts.bak', '.github/workflows/new.yml'])).toEqual([
      'src/safety/text.ts',
      'src/lib/fs.ts',
      '.github/workflows/new.yml',
    ]);
  });

  it.each([
    'src/memory/cli.ts',
    'src/memory/config.ts',
    'src/timers/notify.ts',
    'src/jobs/cli.ts',
    'src/jobs/config.ts',
    'src/jobs/finish.ts',
    'src/lib/owner-only.ts',
    'helper/AskBox.swift',
    'helper/Components/ChatThread.swift',
    'package.json',
  ])('%s is a safety path (whole memory, timer and job folders; Allow and Deny views; the owner-only check)', (f) => {
    expect(safetyFiles([f])).toEqual([f]);
  });

  it('the script is the one list: AGENT-LOOP.md points to it and names no path of its own', () => {
    const doc = readFileSync(join(ROOT, 'docs/AGENT-LOOP.md'), 'utf8');
    const section = doc.split('## Always Claude-only')[1]?.split('\n## ')[0] ?? '';
    expect(section).toContain('scripts/safety-paths.mjs');
    expect(section.match(/`(src|helper|\.github|docs)\/[^`]*`/g) ?? []).toEqual([]);
  });

  it('the incident ladder list is the same list as the script', () => {
    expect([...LADDER_PATHS]).toEqual(SAFETY_PATHS);
  });

  it.each(['src/app/data-export.ts', 'src/app/data-cli.ts'])('%s is a safety path (import writes memory, timers, config)', (f) => {
    expect(safetyFiles([f])).toEqual([f]);
  });

  it.each(['src/server/hub.ts', 'src/server/tools.ts', 'src/server/instance.ts', 'src/serve-args.ts', 'src/desktop/index.ts', 'src/accounts/index.ts', 'src/voice/announce.ts'])(
    '%s is a safety path (tools are registered and reach the gate here)',
    (f) => {
      expect(safetyFiles([f])).toEqual([f]);
    },
  );

  it.each([
    ['secrets and private sockets', 'src/lib/keychain.ts'],
    ['secrets and private sockets', 'src/lib/private-socket.ts'],
    ['secrets and private sockets', 'src/lib/secret-fields.ts'],
    ['account sign-in', 'src/connect/keychain-write.ts'],
    ['account sign-in', 'src/connect/gmail-oauth.ts'],
    ['the config file', 'src/config.ts'],
    ['the config file', 'src/config-write.ts'],
    ['the helper socket', 'helper/Core.swift'],
    ['the whole accounts folder', 'src/accounts/secrets.ts'],
    ['the whole accounts folder', 'src/accounts/gmail.ts'],
  ])('%s: a diff that touches %s without the tag fails (#710)', (_group, f) => {
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
  });

  it('the new single files match exactly, not by prefix (#710)', () => {
    expect(safetyFiles(['src/config.test.ts', 'src/config-writer.ts', 'src/lib/keychain.ts.bak', 'helper/CoreTests.swift', 'src/connected.ts'])).toEqual([]);
  });

  it('the file that deletes saved page text is a safety path, by its exact name (#705)', () => {
    const f = 'src/lib/saved-output.ts';
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles(['src/lib/saved-output.ts.bak', 'src/lib/saved-outputs.ts', 'test/lib/saved-output.test.ts'])).toEqual([]);
  });

  it.each(['helper/RememberedList.swift', 'helper/SettingsPage.swift'])('%s is a safety path, by its exact name: the saved Always allow list in Settings (#547)', (f) => {
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles([`${f}.bak`, f.replace('.swift', 'Tests.swift'), f.replace('helper/', 'helper/Components/'), f.replace('helper/', 'test/helper/')])).toEqual([]);
  });

  it.each(['src/helper/install.ts', 'src/helper/paths.ts'])('%s is a safety path, by its exact name: how the helper is signed (#818)', (f) => {
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles([`${f}.bak`, f.replace('.ts', 'er.ts'), f.replace('src/', 'test/'), 'src/helper/doctor.ts'])).toEqual([]);
  });

  it('src/desktop/system.ts is a safety path, by its exact name: the Mac lock rule and the app signature check (#820)', () => {
    const f = 'src/desktop/system.ts';
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles([`${f}.bak`, 'src/desktop/systems.ts', 'test/desktop/system.test.ts'])).toEqual([]);
  });

  it.each(['src/desktop/apps.ts', 'src/desktop/url.ts', 'src/desktop/media.ts', 'src/voice/media-command.ts'])('%s is a safety path, by its exact name: it decides what Stephen refuses', (f) => {
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles([`${f}.bak`, f.replace('.ts', 's.ts'), f.replace('src/', 'test/').replace('.ts', '.test.ts')])).toEqual([]);
  });

  it('src/voice/memory-router.ts is a safety path, by its exact name: which channel may change memory', () => {
    const f = 'src/voice/memory-router.ts';
    expect(safetyProblem('fix: tidy', ['README.md', f])).toContain(`  ${f}`);
    expect(safetyProblem('[DEV REVIEW] fix: tidy', [f])).toBeNull();
    expect(safetyFiles([`${f}.bak`, 'src/voice/memory-routers.ts', 'test/voice/memory-router.test.ts', 'src/voice/listener.ts'])).toEqual([]);
  });

  it('every listed path exists, so a rename cannot drop a file from the check', () => {
    expect((SAFETY_PATHS as string[]).filter((p) => !existsSync(join(ROOT, p)))).toEqual([]);
  });

  it.each([
    ['moved out of src/safety/ (#386 review)', (d: string) => (mkdirSync(join(d, 'src/other'), { recursive: true }), git(d, 'mv', 'src/safety/gate.ts', 'src/other/gate.ts'))],
    ['deleted', (d: string) => git(d, 'rm', '-q', 'src/safety/gate.ts')],
  ])('end to end: a safety file %s without the tag fails', (_name, change) => {
    const d = mkdtempSync(join(tmpdir(), 'safety-paths-'));
    try {
      git(d, 'init', '-q');
      mkdirSync(join(d, 'src/safety'), { recursive: true });
      writeFileSync(join(d, 'src/safety/gate.ts'), 'export const gate = 1;\n'.repeat(20));
      git(d, 'add', '.');
      git(d, 'commit', '-qm', 'base');
      const base = git(d, 'rev-parse', 'HEAD').trim();
      change(d);
      git(d, 'commit', '-qm', 'change');
      const run = (title: string) => spawnSync(process.execPath, [join(ROOT, 'scripts/safety-paths.mjs')], { cwd: d, env: { PATH: process.env.PATH, TITLE: title, BASE: base }, encoding: 'utf8' });
      const bad = run('cleanup');
      expect(bad.status).toBe(1);
      expect(bad.stdout).toContain('  src/safety/gate.ts');
      expect(run('[DEV REVIEW] cleanup').status).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('the workflow runs the script on title edits too, and the title comes in through env: only', () => {
    const wf = readFileSync(join(ROOT, '.github/workflows/safety-paths.yml'), 'utf8');
    expect(wf).toMatch(/types: \[opened, synchronize, reopened, edited\]/);
    expect(wf).toContain('TITLE: ${{ github.event.pull_request.title }}');
    expect(wf).toContain('run: node scripts/safety-paths.mjs');
    expect(wf).not.toMatch(/^\s*pull_request_target:/m);
  });
});
