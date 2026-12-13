/**
 * #705: saved page text (`save_to_file`, config `output.saveDir`) is a listed store: `stephen data` shows it, files
 * older than 30 days go at server start, and `stephen data delete --all` removes it, also in a folder set in config.
 * Every test uses temp folders only.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dataLines, deleteAllData, STORES, storeSize, type DataPlaces, type DeleteDeps } from '../../src/app/data-cli.js';
import { exportData, LEFT_OUT } from '../../src/app/data-export.js';
import { purgeSavedOutput, SAVED_OUTPUT_NAME, SAVED_OUTPUT_RETENTION_DAYS, SAVED_OUTPUT_TOOLS, savedOutputTime } from '../../src/lib/saved-output.js';
import { fileTimestamp, saveOutput } from '../../src/server/util.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-saved-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = (name: string) => join(tmp, `${name}${++n}`);

const DAY = 86_400_000;
const NOW = new Date('2026-12-11T12:00:00.000Z');
/** The name `saveOutput` gives a file written `days` days before NOW. */
const saved = (days: number, tab = 'c1', tool = 'read_text') => `${fileTimestamp(new Date(NOW.getTime() - days * DAY))}-${tab}-${tool}.txt`;
const store = () => STORES.find((s) => s.what === 'Saved page text')!;

describe('saved page text: the file name (#705)', () => {
  it('saveOutput writes a name the store knows, with its time in it', async () => {
    const dir = fresh('out');
    const before = Date.now();
    const path = await saveOutput(dir, 'z3', 'snapshot', 'page text');
    expect(SAVED_OUTPUT_NAME.test(basename(path))).toBe(true);
    const t = savedOutputTime(basename(path))!;
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });

  it('other names are not saved page text, also ones that start with the same kind of time', () => {
    const at = '2026-12-11T12-00-00-000Z';
    for (const name of [
      'notes.txt',
      'thesis.docx',
      '2026-12-11.txt',
      `${at}.txt`,
      `${at}-backup.txt`,
      `${at}-c1-notes.txt`,
      `${at}-t1-read_text.txt`,
      `${at}-c0-read_text.txt`,
      `${at}-c1-read_text.md`,
      `x${at}-c1-read_text.txt`,
      `${at}-c1-read_text.txt.bak`,
    ]) {
      expect(savedOutputTime(name)).toBeNull();
    }
    expect(savedOutputTime('2026-99-99T12-00-00-000Z-c1-read_text.txt')).toBeNull(); // not a real date
    expect(savedOutputTime('2026-02-30T12-00-00-000Z-c1-read_text.txt')).toBeNull(); // would parse as 2 March
    expect(savedOutputTime(saved(0))).toBe(NOW.getTime());
    expect(savedOutputTime(saved(0, 'z12', 'snapshot'))).toBe(NOW.getTime());
  });

  it('every tool that saves page text is one the name check knows', () => {
    const tools = [...readFileSync(resolve(__dirname, '../../src/server/tools.ts'), 'utf8').matchAll(/savedOrInline\('([^']+)'/g)].map((m) => m[1]);
    expect(tools.length).toBeGreaterThan(0);
    expect([...new Set(tools)].sort()).toEqual([...SAVED_OUTPUT_TOOLS].sort());
  });
});

describe('saved page text: 30 days (#705)', () => {
  it('a 31 day old file is deleted and a 29 day old file stays', () => {
    const dir = fresh('out');
    mkdirSync(dir);
    for (const name of [saved(31), saved(29), saved(0), saved(400, 'z2', 'snapshot')]) writeFileSync(join(dir, name), 'x');
    expect(SAVED_OUTPUT_RETENTION_DAYS).toBe(30);
    expect(purgeSavedOutput(dir, NOW)).toBe(2);
    expect(readdirSync(dir).sort()).toEqual([saved(29), saved(0)].sort());
  });

  it('exactly 30 days old stays; one millisecond older goes', () => {
    const dir = fresh('out');
    mkdirSync(dir);
    const edge = `${fileTimestamp(new Date(NOW.getTime() - 30 * DAY))}-c1-read_text.txt`;
    const older = `${fileTimestamp(new Date(NOW.getTime() - 30 * DAY - 1))}-c1-read_text.txt`;
    writeFileSync(join(dir, edge), 'x');
    writeFileSync(join(dir, older), 'x');
    expect(purgeSavedOutput(dir, NOW)).toBe(1);
    expect(readdirSync(dir)).toEqual([edge]);
  });

  it('in a folder with the person\'s own files, only old files with Stephen\'s own name go', () => {
    const dir = fresh('docs');
    const outside = fresh('outside');
    mkdirSync(dir);
    mkdirSync(outside);
    writeFileSync(join(outside, 'keep.txt'), 'outside');
    writeFileSync(join(dir, 'thesis.docx'), 'own file');
    writeFileSync(join(dir, 'old-notes.txt'), 'own file');
    writeFileSync(join(dir, saved(90)), 'x');
    mkdirSync(join(dir, saved(91))); // a folder with such a name is not a saved file
    writeFileSync(join(dir, saved(91), 'inside.txt'), 'own file');
    symlinkSync(join(outside, 'keep.txt'), join(dir, saved(92))); // a link is never followed or removed
    expect(purgeSavedOutput(dir, NOW)).toBe(1);
    expect(readdirSync(dir).sort()).toEqual(['old-notes.txt', 'thesis.docx', saved(91), saved(92)].sort());
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('outside');
    expect(existsSync(join(dir, saved(91), 'inside.txt'))).toBe(true);
  });

  it('an old file that another program named by its time stays', () => {
    const dir = fresh('shared');
    mkdirSync(dir);
    const theirs = `${fileTimestamp(new Date(NOW.getTime() - 90 * DAY))}-backup.txt`;
    writeFileSync(join(dir, theirs), 'own file');
    writeFileSync(join(dir, saved(90)), 'x');
    expect(purgeSavedOutput(dir, NOW)).toBe(1);
    expect(readdirSync(dir)).toEqual([theirs]);
  });

  it('the folder is a link to another folder: old saved files there go, as that is where saving writes them', () => {
    const real = fresh('real');
    const link = fresh('link');
    mkdirSync(real);
    symlinkSync(real, link);
    writeFileSync(join(real, saved(31)), 'x');
    writeFileSync(join(real, 'own.txt'), 'own file');
    expect(purgeSavedOutput(link, NOW)).toBe(1);
    expect(readdirSync(real)).toEqual(['own.txt']);
    expect(existsSync(link)).toBe(true);
  });

  it('a folder that is not there: nothing happens', () => {
    expect(purgeSavedOutput(fresh('missing'), NOW)).toBe(0);
  });

  it('stephen serve runs it at start, on the folder from config, after the dry run has returned', () => {
    const cli = readFileSync(resolve(__dirname, '../../src/cli-main.ts'), 'utf8');
    const serve = cli.slice(cli.indexOf('async function serve('), cli.indexOf('const manager = createBrowserManager(cfg);'));
    expect(serve).toContain('purgeSavedOutput(cfg.output.saveDir);');
    expect(serve.indexOf('purgeSavedOutput(')).toBeGreaterThan(serve.indexOf('if (opts.dryRun) {'));
  });
});

describe('saved page text: stephen data (#705)', () => {
  it('shows the row with its size, 30 days and how to remove it', () => {
    const home = fresh('home');
    const p: DataPlaces = { home, jobsRoot: fresh('jobs') };
    mkdirSync(join(home, 'output'), { recursive: true });
    writeFileSync(join(home, 'output', saved(1)), 'x'.repeat(1500));
    writeFileSync(join(home, 'output', saved(2)), 'x'.repeat(548));
    const out = dataLines(p, tmp).join('\n');
    expect(out).toContain(`Saved page text\n  where:  ~/${basename(home)}/output/*.txt (only files Stephen named)\n  size:   2.0 KB\n  kept:   30 days\n  delete: deleted after 30 days, or run stephen data delete --all`);
  });

  it('a folder set in config: only files with Stephen\'s own name count, and the row names that folder', () => {
    const home = fresh('home');
    const saveDir = fresh('Documents');
    const p: DataPlaces = { home, jobsRoot: fresh('jobs'), saveDir };
    mkdirSync(saveDir);
    writeFileSync(join(saveDir, 'thesis.txt'), 'x'.repeat(100_000));
    writeFileSync(join(saveDir, saved(1)), 'x'.repeat(10));
    expect(storeSize(store(), p)).toBe(10);
    expect(dataLines(p, tmp).join('\n')).toContain(`Saved page text\n  where:  ~/${basename(saveDir)}/*.txt (only files Stephen named)\n  size:   10 B`);
  });

  it('no saved file yet: not created yet', () => {
    const p: DataPlaces = { home: fresh('home'), jobsRoot: fresh('jobs') };
    expect(storeSize(store(), p)).toBeNull();
    expect(dataLines(p, tmp).join('\n')).toContain('output/*.txt (only files Stephen named)\n  size:   not created yet');
  });
});

/** A temp world for delete all: a Stephen home with one file, a job folder, fakes for everything outside. */
function world(o: { defaultHome: boolean; saveDir?: (base: string) => string }) {
  const base = fresh('w');
  const userHome = join(base, 'home');
  const home = o.defaultHome ? join(userHome, '.stephen') : join(userHome, 'Stephen Data');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'memory.json'), 'x');
  const out: string[] = [];
  const places: DataPlaces = { home, jobsRoot: join(userHome, 'Stephen Jobs') };
  if (o.saveDir) places.saveDir = o.saveDir(userHome);
  const deps: DeleteDeps = {
    places,
    userHome,
    ask: async () => 'y',
    listenerAnswers: async () => false,
    gmailLabels: [],
    disconnectGmail: async () => 0,
    deleteKeychain: async () => 'missing',
    transcriptDir: join(base, 'transcripts'),
    envFiles: [],
    out: (l) => out.push(l),
    err: (l) => out.push(`ERR ${l}`),
  };
  return { deps, home, userHome, out, saveDir: places.saveDir ?? join(home, 'output') };
}

describe('saved page text: stephen data delete --all (#705)', () => {
  it('a folder set in config, outside the Stephen folder: the saved files and the empty folder go', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Stephen Pages') });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    writeFileSync(join(w.saveDir, saved(40)), 'x');
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(w.saveDir)).toBe(false);
    expect(w.out).toContain('Deleted 2 saved page text files in ~/Stephen Pages.');
    expect(w.out).toContain('Deleted ~/Stephen Pages.');
    expect(w.out.join('\n')).not.toMatch(/Stephen Pages:/); // nothing about it under "Not deleted"
  });

  it('a folder set in config that also holds the person\'s own files: those stay, and it says so plainly', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Documents') });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    writeFileSync(join(w.saveDir, 'thesis.txt'), 'own file');
    mkdirSync(join(w.saveDir, saved(2))); // a folder with such a name is the person's
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(readdirSync(w.saveDir).sort()).toEqual(['thesis.txt', saved(2)].sort());
    expect(w.out).toContain('Deleted 1 saved page text file in ~/Documents.');
    const notDeleted = w.out.slice(w.out.indexOf('Not deleted:'));
    expect(notDeleted.some((l) => l.includes('~/Documents: that folder is set in config.json (output.saveDir), so Stephen deletes only its own saved page text files there.'))).toBe(true);
  });

  it('the usual place in ~/.stephen goes with the Stephen folder', async () => {
    const w = world({ defaultHome: true });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(w.home)).toBe(false);
    expect(w.out.join('\n')).not.toMatch(/saved page text file/);
  });

  it('a Stephen folder set in config: the saved files and the empty output folder go, other files stay', async () => {
    const w = world({ defaultHome: false });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    writeFileSync(join(w.home, 'thesis.docx'), 'own file');
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(w.saveDir)).toBe(false);
    expect(existsSync(join(w.home, 'thesis.docx'))).toBe(true);
    expect(w.out).toContain('Deleted 1 Stephen item in ~/Stephen Data.');
    expect(w.out).toContain('Deleted 1 saved page text file in ~/Stephen Data/output.');
  });

  it('the saved page text folder is the person\'s home folder: only Stephen\'s own files go, the folder is never removed', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => u });
    writeFileSync(join(w.userHome, saved(1)), 'x');
    writeFileSync(join(w.userHome, 'own.txt'), 'own file');
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(join(w.userHome, 'own.txt'))).toBe(true);
    expect(existsSync(join(w.userHome, saved(1)))).toBe(false);
    expect(w.out.some((l) => l.includes('~: that folder is set in config.json (output.saveDir)'))).toBe(true);
  });

  it('the saved page text folder is inside a job folder you keep: the files stay, and it says so plainly', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Stephen Jobs', 'pages') });
    mkdirSync(w.saveDir, { recursive: true });
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    const answers = ['y', 'n'];
    w.deps.ask = async () => answers.shift() ?? 'n';
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(join(w.saveDir, saved(1)))).toBe(true);
    expect(w.out.join('\n')).not.toMatch(/Deleted \d+ saved page text/);
    expect(w.out.slice(w.out.indexOf('Not deleted:'))).toContain('  1 saved page text file in ~/Stephen Jobs/pages: that folder is inside your job folder, which was kept.');
  });

  it('the saved page text folder holds a job folder you keep: the saved files go, the folder stays, and it says so', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Work') });
    w.deps.places.jobsRoot = join(w.userHome, 'Work', 'Jobs');
    mkdirSync(w.deps.places.jobsRoot, { recursive: true });
    writeFileSync(join(w.deps.places.jobsRoot, 'report.txt'), 'job output');
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    const answers = ['y', 'n'];
    w.deps.ask = async () => answers.shift() ?? 'n';
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(readdirSync(w.saveDir)).toEqual(['Jobs']);
    expect(existsSync(join(w.deps.places.jobsRoot, 'report.txt'))).toBe(true);
    expect(w.out).toContain('Deleted 1 saved page text file in ~/Work.');
    expect(w.out.some((l) => l.includes('~/Work: that folder is set in config.json (output.saveDir)'))).toBe(true);
  });

  it('the usual place is a link to another folder: the saved files behind the link go, and it says what stays', async () => {
    const w = world({ defaultHome: true });
    const outside = join(w.userHome, 'Outside');
    mkdirSync(outside);
    symlinkSync(outside, w.saveDir);
    writeFileSync(join(outside, saved(1)), 'x');
    writeFileSync(join(outside, 'own.txt'), 'own file');
    const real = realpathSync(outside); // the temp folder is itself behind a link on a Mac
    const shown = real.startsWith(`${w.userHome}/`) ? `~${real.slice(w.userHome.length)}` : real;
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(w.home)).toBe(false);
    expect(readdirSync(outside)).toEqual(['own.txt']);
    expect(w.out).toContain(`Deleted 1 saved page text file in ${shown}.`);
    expect(w.out.slice(w.out.indexOf('Not deleted:'))).toContain(
      `  ${shown}: your saved page text folder was a link to that folder. Stephen deleted only its own saved page text files there.`,
    );
  });

  it('the usual place is a link into a job folder you keep: the files stay, and it says so', async () => {
    const w = world({ defaultHome: true });
    const pages = join(w.deps.places.jobsRoot, 'pages');
    mkdirSync(pages, { recursive: true });
    symlinkSync(pages, w.saveDir);
    writeFileSync(join(pages, saved(1)), 'x');
    const answers = ['y', 'n'];
    w.deps.ask = async () => answers.shift() ?? 'n';
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(join(pages, saved(1)))).toBe(true);
    expect(w.out.join('\n')).not.toMatch(/Deleted \d+ saved page text/);
    expect(w.out.slice(w.out.indexOf('Not deleted:')).some((l) => l.includes('1 saved page text file in ') && l.endsWith(': that folder is inside your job folder, which was kept.'))).toBe(true);
  });

  it('a Stephen folder that is itself a link is not followed: saved files behind it are not touched', async () => {
    const w = world({ defaultHome: true });
    const elsewhere = join(w.userHome, 'Elsewhere');
    mkdirSync(join(elsewhere, 'output'), { recursive: true });
    writeFileSync(join(elsewhere, 'output', saved(1)), 'x');
    rmSync(w.home, { recursive: true });
    symlinkSync(elsewhere, w.home);
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(w.home)).toBe(false);
    expect(existsSync(join(elsewhere, 'output', saved(1)))).toBe(true);
    expect(w.out.join('\n')).not.toMatch(/saved page text file/);
  });

  it('a name with a date that does not exist is not saved page text: not listed, not deleted', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Documents') });
    const name = '2026-02-30T12-00-00-000Z-c1-read_text.txt';
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, name), 'own file');
    expect(storeSize(store(), w.deps.places)).toBeNull();
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(readdirSync(w.saveDir)).toEqual([name]);
    expect(w.out.join('\n')).not.toMatch(/Deleted \d+ saved page text/);
  });

  it.skipIf(process.getuid?.() === 0)('a saved file that cannot be deleted is said once, without the line about the folder', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Locked') });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    chmodSync(w.saveDir, 0o500);
    try {
      expect(await deleteAllData(w.deps)).toBe(0);
    } finally {
      chmodSync(w.saveDir, 0o700);
    }
    expect(existsSync(join(w.saveDir, saved(1)))).toBe(true);
    const notDeleted = w.out.slice(w.out.indexOf('Not deleted:'));
    expect(notDeleted).toContain('  1 saved page text file in ~/Locked: could not be deleted.');
    expect(notDeleted.some((l) => l.includes('that folder is set in config.json (output.saveDir)'))).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)('the usual place is a link to a folder whose files cannot be deleted: no line says they were deleted', async () => {
    const w = world({ defaultHome: true });
    const outside = join(w.userHome, 'Locked Outside');
    mkdirSync(outside);
    symlinkSync(outside, w.saveDir);
    writeFileSync(join(outside, saved(1)), 'x');
    chmodSync(outside, 0o500);
    try {
      expect(await deleteAllData(w.deps)).toBe(0);
    } finally {
      chmodSync(outside, 0o700);
    }
    expect(existsSync(join(outside, saved(1)))).toBe(true);
    const notDeleted = w.out.slice(w.out.indexOf('Not deleted:'));
    expect(notDeleted.some((l) => l.includes('1 saved page text file in ') && l.endsWith(': could not be deleted.'))).toBe(true);
    expect(w.out.some((l) => l.includes('deleted only its own saved page text files there'))).toBe(false);
  });

  it('a folder set in config that is a link into a job folder you keep: one line, about the job folder', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Pages') });
    const pages = join(w.deps.places.jobsRoot, 'pages');
    mkdirSync(pages, { recursive: true });
    symlinkSync(pages, w.saveDir);
    writeFileSync(join(pages, saved(1)), 'x');
    const answers = ['y', 'n'];
    w.deps.ask = async () => answers.shift() ?? 'n';
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(join(pages, saved(1)))).toBe(true);
    expect(existsSync(w.saveDir)).toBe(true);
    const notDeleted = w.out.slice(w.out.indexOf('Not deleted:'));
    expect(notDeleted.some((l) => l.includes('1 saved page text file in ') && l.endsWith(': that folder is inside your job folder, which was kept.'))).toBe(true);
    expect(notDeleted.some((l) => l.includes('that folder is set in config.json (output.saveDir)'))).toBe(false);
  });

  it('a link named like a saved file is not saved page text: delete all leaves it and what it points to', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Documents') });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.userHome, 'own.txt'), 'own file');
    symlinkSync(join(w.userHome, 'own.txt'), join(w.saveDir, saved(1)));
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(readdirSync(w.saveDir)).toEqual([saved(1)]);
    expect(readFileSync(join(w.userHome, 'own.txt'), 'utf8')).toBe('own file');
    expect(w.out.join('\n')).not.toMatch(/Deleted \d+ saved page text/);
  });

  it('answer no: nothing is deleted', async () => {
    const w = world({ defaultHome: true, saveDir: (u) => join(u, 'Stephen Pages') });
    mkdirSync(w.saveDir);
    writeFileSync(join(w.saveDir, saved(1)), 'x');
    w.deps.ask = async () => 'n';
    expect(await deleteAllData(w.deps)).toBe(0);
    expect(existsSync(join(w.saveDir, saved(1)))).toBe(true);
    expect(w.out).toContain('Nothing was deleted.');
  });
});

describe('saved page text: export and docs (#705)', () => {
  it('stephen data export says that it leaves saved page text out', async () => {
    const home = fresh('home');
    mkdirSync(home);
    const lines: string[] = [];
    const code = await exportData(
      fresh('export'),
      { history: false },
      {
        home,
        configPath: join(home, 'config.json'),
        version: 'test',
        now: () => NOW,
        configSecretKeys: async () => [],
        out: (l) => lines.push(l),
        err: (l) => lines.push(`ERR ${l}`),
      },
    );
    expect(code).toBe(0);
    expect(LEFT_OUT).toMatch(/saved page text/);
    expect(LEFT_OUT).toMatch(/remembered Always allow choices/);
    expect(lines).toContain(LEFT_OUT);
  });

  it('docs/DATA-STORES.md and docs/PRIVACY.md both have the row, with the same 30 days', () => {
    const row = (file: string) =>
      readFileSync(resolve(__dirname, '../../docs', file), 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('| Saved page text |'));
    const stores = row('DATA-STORES.md');
    const privacy = row('PRIVACY.md');
    expect(stores).toHaveLength(1);
    expect(privacy).toHaveLength(1);
    expect(stores[0]).toContain(`\`SAVED_OUTPUT_RETENTION_DAYS\` = ${SAVED_OUTPUT_RETENTION_DAYS}`);
    expect(privacy[0]!.split('|')[2]).toContain(`${SAVED_OUTPUT_RETENTION_DAYS} days`);
    for (const r of [stores[0]!, privacy[0]!]) expect(r).toContain('stephen data delete --all');
  });
});
