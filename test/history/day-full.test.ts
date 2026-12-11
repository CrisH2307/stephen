/** #711: a full history day file is said plainly: one log line with a code word, and a row in `stephen doctor`. */
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { doctor } from '../../src/cli-main.js';
import { HISTORY_DAY_FULL, HISTORY_DAY_HEADROOM_BYTES, HistoryStore, MAX_DAY_FILE_BYTES, historyDayFullCheck, localDate } from '../../src/history/store.js';
import type { CommandReport } from '../../src/voice/assistant.js';
import { historyRecorder } from '../../src/voice/command-log.js';

// doctor here is only read for its history row: no Swift toolchain and no Keychain (as test/compat.test.ts).
vi.mock('../../src/helper/doctor.js', () => ({ helperDoctorChecks: async () => [] }));
vi.mock('../../src/voice/tts/doctor.js', () => ({ voiceOutputChecks: async () => [] }));

const tmp = mkdtempSync(join(tmpdir(), 'stephen-day-full-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const ENV = { STEPHEN_HOME: process.env.STEPHEN_HOME, STEPHEN_CONFIG: process.env.STEPHEN_CONFIG };
afterEach(() => {
  for (const [k, v] of Object.entries(ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

let n = 0;
const freshHome = () => {
  const h = join(tmp, `home-${++n}`);
  mkdirSync(h, { recursive: true, mode: 0o700 });
  return h;
};
/** Write `<home>/history/<day>.jsonl` with exactly `bytes` bytes. */
function dayFile(home: string, day: Date, bytes: number): string {
  mkdirSync(join(home, 'history'), { recursive: true, mode: 0o700 });
  const file = join(home, 'history', `${localDate(day)}.jsonl`);
  writeFileSync(file, 'x'.repeat(bytes), { mode: 0o600 });
  return file;
}
const report = (said: string): CommandReport => ({
  id: `h_${String(++n).padStart(16, '0')}`,
  result: 'ok',
  outcome: 'ok',
  source: 'app',
  said,
  reply: `re: ${said}`,
  ranClaude: false,
  followUp: false,
  ms: 5,
  turns: 1,
  route: 'model',
  replyMs: 3,
});

describe('#711: a write to a full day file logs the code word', () => {
  it('one line with the code word, in plain words, and only once while the day stays full', () => {
    const home = freshHome();
    let now = new Date(2026, 10, 26, 12);
    const store = new HistoryStore({ home, retentionDays: 7, now: () => now });
    const file = dayFile(home, now, MAX_DAY_FILE_BYTES);
    const lines: string[] = [];
    const record = historyRecorder(store, null, (l) => lines.push(l));
    record(report('first'));
    record(report('second'));
    record(report('third'));
    expect(statSync(file).size).toBe(MAX_DAY_FILE_BYTES);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(HISTORY_DAY_FULL);
    expect(HISTORY_DAY_FULL).toBe('history_day_full');
    expect(HISTORY_DAY_HEADROOM_BYTES).toBe(64 * 1024);
    expect(lines[0]).toMatch(/history file has no room for this conversation \(limit 5 MB\)/);
    expect(lines[0]).toMatch(/not saved/);
    // What was said never reaches the log line.
    expect(lines[0]).not.toMatch(/first|second|third/);

    // The next day has a new file: the line is written, nothing is logged.
    now = new Date(2026, 10, 27, 9);
    record(report('next day'));
    expect(store.list().map((e) => e.said)).toEqual(['next day']);
    expect(lines).toHaveLength(1);

    // That day fills up too: the code word is logged again, once.
    dayFile(home, now, MAX_DAY_FILE_BYTES);
    record(report('again'));
    record(report('and again'));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(HISTORY_DAY_FULL);
  });

  it('the same day: a long line that does not fit is logged, a short one is still saved, the next long one is logged again', () => {
    const home = freshHome();
    const now = new Date(2026, 10, 26, 12);
    const store = new HistoryStore({ home, retentionDays: 7, now: () => now });
    mkdirSync(join(home, 'history'), { recursive: true, mode: 0o700 });
    // Room for a short line (about 250 bytes), not for one with a 1900 letter question.
    writeFileSync(join(home, 'history', `${localDate(now)}.jsonl`), `${'x'.repeat(MAX_DAY_FILE_BYTES - 801)}\n`, { mode: 0o600 });
    const lines: string[] = [];
    const record = historyRecorder(store, null, (l) => lines.push(l));
    const long = 'q'.repeat(1900);
    record(report(long));
    expect(lines).toHaveLength(1);
    record(report('short'));
    expect(lines).toHaveLength(1);
    expect(store.list().map((e) => e.said)).toEqual(['short']);
    record(report(long));
    record(report(long));
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.includes(HISTORY_DAY_FULL) && !l.includes('qqq'))).toBe(true);
  });

  it('a day file with room logs nothing', () => {
    const home = freshHome();
    const store = new HistoryStore({ home, retentionDays: 7, now: () => new Date(2026, 10, 26, 12) });
    const lines: string[] = [];
    historyRecorder(store, null, (l) => lines.push(l))(report('hello'));
    expect(lines).toEqual([]);
    expect(store.list()).toHaveLength(1);
  });

  it('history turned off logs nothing: nothing is meant to be saved', () => {
    const home = freshHome();
    const now = new Date(2026, 10, 26, 12);
    dayFile(home, now, MAX_DAY_FILE_BYTES);
    const store = new HistoryStore({ home, retentionDays: 0, now: () => now });
    const lines: string[] = [];
    historyRecorder(store, null, (l) => lines.push(l))(report('hello'));
    expect(lines).toEqual([]);
  });
});

describe('#711: historyDayFullCheck (the doctor row)', () => {
  const now = new Date(2026, 10, 26, 12);

  it('no row without a day file, or with room left', () => {
    const home = freshHome();
    expect(historyDayFullCheck(home, now)).toBeNull();
    dayFile(home, now, MAX_DAY_FILE_BYTES - HISTORY_DAY_HEADROOM_BYTES);
    expect(historyDayFullCheck(home, now)).toBeNull();
  });

  it('a row in plain words once the largest line may no longer fit', () => {
    const home = freshHome();
    dayFile(home, now, MAX_DAY_FILE_BYTES - HISTORY_DAY_HEADROOM_BYTES + 1);
    const row = historyDayFullCheck(home, now);
    expect(row).toMatchObject({ ok: false, label: 'Conversation history' });
    expect(row).not.toHaveProperty('blocking');
    expect(row?.detail).toContain(HISTORY_DAY_FULL);
    expect(row?.detail).toMatch(/Today's history file is full or almost full \(limit 5 MB\)/);
    expect(row?.detail).toMatch(/may not be saved until tomorrow/);
    expect(row?.fix).toMatch(/stephen history clear/);
  });

  it("only today's file counts: a full file of another day gives no row", () => {
    const home = freshHome();
    dayFile(home, new Date(2026, 10, 25, 12), MAX_DAY_FILE_BYTES);
    expect(historyDayFullCheck(home, now)).toBeNull();
  });

  it('a link in the place of the day file is never followed', () => {
    const home = freshHome();
    const big = join(tmp, 'elsewhere.jsonl');
    writeFileSync(big, 'x'.repeat(MAX_DAY_FILE_BYTES), { mode: 0o600 });
    mkdirSync(join(home, 'history'), { recursive: true, mode: 0o700 });
    symlinkSync(big, join(home, 'history', `${localDate(now)}.jsonl`));
    expect(historyDayFullCheck(home, now)).toBeNull();
  });
});

describe('#711: stephen doctor shows the full day', () => {
  type Row = { label: string; ok: boolean; info?: boolean; blocking?: boolean; detail?: string };
  /** doctor's rows for a home whose file for today has `bytes` bytes. null: midnight passed in between, so "today" moved. */
  async function doctorChecks(bytes: number, config?: object): Promise<Row[] | null> {
    const home = freshHome();
    const day = new Date();
    dayFile(home, day, bytes);
    process.env.STEPHEN_HOME = home;
    const cfgPath = join(home, 'config.json');
    writeFileSync(cfgPath, JSON.stringify(config ?? {}), { mode: 0o600 });
    process.env.STEPHEN_CONFIG = cfgPath;
    const printed: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void printed.push(a.map(String).join(' ')));
    try {
      await doctor(false, true);
    } finally {
      spy.mockRestore();
    }
    if (localDate(new Date()) !== localDate(day)) return null;
    return (JSON.parse(printed.join('\n')) as { checks: Row[] }).checks;
  }
  const rows = <T extends { label: string }>(checks: T[]) => checks.filter((c) => c.label === 'Conversation history');

  it('a full file for today: one row that is not ok, names the code word, and does not block', async () => {
    const checks = await doctorChecks(MAX_DAY_FILE_BYTES);
    if (!checks) return;
    const found = rows(checks);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ ok: false });
    expect(found[0]?.blocking).toBeUndefined();
    expect(found[0]?.detail).toContain(HISTORY_DAY_FULL);
  }, 60_000);

  it('room left: no row', async () => {
    const checks = await doctorChecks(1000);
    if (checks) expect(rows(checks)).toEqual([]);
  }, 60_000);

  it('history turned off: no row, also over a full file', async () => {
    const checks = await doctorChecks(MAX_DAY_FILE_BYTES, { history: { retentionDays: 0 } });
    if (checks) expect(rows(checks)).toEqual([]);
  }, 60_000);
});
