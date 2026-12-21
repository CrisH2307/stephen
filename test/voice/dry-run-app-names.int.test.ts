/** #644: a dry run fixes a misheard app name the way a live run does. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { listApps } from '../../src/desktop/resolve.js';
import { defaultDesktopDeps } from '../../src/desktop/system.js';
import { runListen, type ListenEnv } from '../../src/voice/index.js';
import { ASR_ARCHIVES, KWS_MODEL, VAD_MODEL } from '../../src/voice/models.js';
import { FakeTranscriber, FakeVad, ScriptedSource, ScriptedSpotter, frames } from './fakes.js';
import { fakeInstall, prepareKwsModel, RecordingChimes, RecordingSpeaker } from './helpers.js';

const kws = await prepareKwsModel();
const tmp = mkdtempSync(join(tmpdir(), 'stephen-dry-names-'));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(!kws.ok)('stephen listen --dry-run: app names (#644)', () => {
  it('rewrites a misheard app name from the Applications folder', async () => {
    const root = join(tmp, 'models');
    mkdirSync(root);
    symlinkSync(join(kws.ok ? kws.root : '', KWS_MODEL.dir), join(root, KWS_MODEL.dir));
    fakeInstall(root, VAD_MODEL);
    fakeInstall(root, ASR_ARCHIVES['whisper-small.en']);
    // The app list is read from the real folders, so the made-up app goes in a home folder of its own.
    const userHome = join(tmp, 'user');
    mkdirSync(join(userHome, 'Applications', 'Quillpad.app'), { recursive: true });
    vi.stubEnv('HOME', userHome);

    const out: string[] = [];
    const transcripts: { raw: string; command: string }[] = [];
    // The app list loads in the background at start. A second read started here ends after it, so the list is in.
    const appListRead = async () => {
      await listApps(defaultDesktopDeps());
    };
    const e: ListenEnv = {
      loadConfig: () => ({ home: join(tmp, 'home'), voice: {}, app: { enabled: false } }),
      out: (l) => out.push(l),
      err: (l) => out.push(`ERR ${l}`),
      speaker: new RecordingSpeaker(),
      chimes: new RecordingChimes(),
      signals: false,
      cliPath: '/opt/stephen/dist/cli.js',
      modelsRoot: root,
      download: () => Promise.reject(new Error('must not download')),
      helper: () => null,
      source: new ScriptedSource(frames('.'.repeat(60) + 's'.repeat(30) + '.'.repeat(40)), new Map([[0, appListRead]])),
      engines: async () => ({ spotter: new ScriptedSpotter({ 65: 'WAKE' }), vad: new FakeVad(), transcriber: new FakeTranscriber(['Hey Stephen, open quilpad.']) }),
      onTranscript: (raw, command) => transcripts.push({ raw, command }),
    };

    expect(await runListen(['--dry-run', '--no-helper'], e)).toBe(0);

    expect(transcripts).toEqual([{ raw: 'Hey Stephen, open quilpad.', command: 'open Quillpad' }]);
    expect(out).toContain('Heard: "open Quillpad"');
    expect(out.filter((l) => l.includes('claude argv (dry run)')).join('\n')).toContain('open Quillpad');
  });
});
