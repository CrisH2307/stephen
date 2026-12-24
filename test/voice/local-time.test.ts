/** #776: every request to the model starts with a line holding the Mac's local date and time. */
import { describe, expect, it } from 'vitest';
import { Assistant, type CommandReport, type CommandRunner, type RunHooks } from '../../src/voice/assistant.js';
import { localTimeLine } from '../../src/voice/local-time.js';
import { RecordingChimes, RecordingSpeaker } from './helpers.js';

describe('localTimeLine', () => {
  it('names the weekday, date, time and zone', () => {
    expect(localTimeLine(new Date('2026-12-21T22:42:00Z'), 'America/Toronto')).toBe('Local time now: Monday 21 December 2026, 5:42 PM (America/Toronto).');
  });

  it('just after midnight the date is the new day', () => {
    expect(localTimeLine(new Date('2026-12-22T05:05:00Z'), 'America/Toronto')).toBe('Local time now: Tuesday 22 December 2026, 12:05 AM (America/Toronto).');
  });

  it('a half hour zone keeps its half hour and its own date', () => {
    expect(localTimeLine(new Date('2026-12-21T23:30:00Z'), 'Asia/Kolkata')).toBe('Local time now: Tuesday 22 December 2026, 5:00 AM (Asia/Kolkata).');
    expect(localTimeLine(new Date('2026-12-21T12:00:00Z'), 'Asia/Kolkata')).toBe('Local time now: Monday 21 December 2026, 5:30 PM (Asia/Kolkata).');
  });
});

class Recorder implements CommandRunner {
  readonly seen: { prompt: string; hooks: RunHooks }[] = [];
  async run(prompt: string, hooks: RunHooks = {}) {
    this.seen.push({ prompt, hooks });
    return { kind: 'ok' as const, text: 'It is late.', sessionId: 's', costUsd: 0, turns: 1, privateRead: false };
  }
  cancel() {
    return false;
  }
}

const LINE = 'Local time now: Monday 21 December 2026, 5:42 PM (America/Toronto).';

function make(withLine: boolean) {
  const runner = new Recorder();
  const reports: CommandReport[] = [];
  const assistant = new Assistant({
    runner,
    speaker: new RecordingSpeaker(),
    chimes: new RecordingChimes(),
    speak: false,
    status: () => {},
    onDone: (r) => reports.push(r),
    ...(withLine ? { localTimeLine: () => LINE } : {}),
  });
  return { runner, assistant, reports };
}

describe('Assistant: the time line goes to the model only', () => {
  it.each([
    ['a typed request', 'app'],
    ['a spoken request', 'voice-wake'],
    ['a phone request', 'phone'],
  ] as const)('%s gets the line in front', async (_n, source) => {
    const { runner, assistant } = make(true);
    await assistant.command('what time is it', { source });
    expect(runner.seen[0]!.prompt).toBe(`${LINE}\nwhat time is it`);
  });

  it('without the option the prompt is the request as before', async () => {
    const { runner, assistant } = make(false);
    await assistant.command('what time is it', { source: 'app' });
    expect(runner.seen[0]!.prompt).toBe('what time is it');
  });

  it('the history report keeps the owner words and the reply, without the line', async () => {
    const { assistant, reports } = make(true);
    await assistant.command('what time is it', { source: 'app' });
    expect(JSON.stringify(reports)).not.toContain('Local time now');
    expect(JSON.stringify(reports)).toContain('what time is it');
  });

  it('the address check reads the raw request: same said list with and without the line', async () => {
    const a = make(true);
    const b = make(false);
    for (const x of [a, b]) await x.assistant.command('open localhost:3000 for me', { source: 'app' });
    expect(a.runner.seen[0]!.hooks.said).toEqual(b.runner.seen[0]!.hooks.said);
    expect(a.runner.seen[0]!.hooks.said).toEqual(['localhost:3000']);
  });

  it('a resumed chat gets the line in front of the wrapper, not inside it', async () => {
    const { runner, assistant } = make(true);
    await assistant.command('and now', { source: 'app', resume: { saved: () => true, prompt: (m) => `OLD TURNS\n${m}` } });
    expect(runner.seen[0]!.prompt).toBe(`${LINE}\nOLD TURNS\nand now`);
  });
});
