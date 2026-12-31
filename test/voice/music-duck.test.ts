/**
 * Issue #205: "Hey Stephen" while sound plays lowers the volume, takes only a media command (decided by the grammar
 * classifier, never the model) and restores the volume on every path. "Stephen stop" with nothing running pauses.
 */
import { describe, expect, it } from 'vitest';
import { encodeCommand, parseHelperLine } from '../../src/helper/framing.js';
import { Assistant } from '../../src/voice/assistant.js';
import type { KeywordHit, Transcriber } from '../../src/voice/engine.js';
import { CANNOT_TELL, HelperBridge, MAKING_SOUND, assistantHooks } from '../../src/voice/helper-link.js';
import { Listener, type ListenerOptions } from '../../src/voice/listener.js';
import { HOLD_F5, mediaCommand, soundControl, type MediaCommand, type SoundControl } from '../../src/voice/media-command.js';
import { PLAYERS_JXA, VOLUME_JXA } from '../../src/desktop/sound.js';
import { LOCKED_LINE } from '../../src/desktop/system.js';
import { standardMac, type FakeMac } from '../desktop/fakes.js';
import { FakeHelper, FakeRunner, FakeTranscriber, FakeVad, FRAME, ScriptedSource, ScriptedSpotter, frames } from './fakes.js';
import { RecordingChimes, RecordingSpeaker } from './helpers.js';

const OPTS: ListenerOptions = { wakePhrase: 'hey stephen', stopPhrase: 'stephen stop', silenceSec: 0.8, maxCommandSec: 12, noSpeechTimeoutSec: 2, verifyWake: true, once: false };
const MS_PER_FRAME = (FRAME / 16000) * 1000;

class FakeSound implements SoundControl {
  volume = 60;
  readonly log: string[] = [];
  mediaError: string | null = null;
  async duck(level: number) {
    this.log.push(`duck:${level}`);
    if (this.volume <= level) return null;
    const saved = this.volume;
    this.volume = level;
    return saved;
  }
  async restore(v: number) {
    this.log.push(`restore:${v}`);
    this.volume = v;
  }
  async media(c: MediaCommand) {
    this.log.push(`media:${c.verb}${'arg' in c ? `:${c.arg}` : ''}`);
    if (this.mediaError) throw new Error(this.mediaError);
    if (c.verb === 'volume' && typeof c.arg === 'number') this.volume = c.arg;
    return 'Done.';
  }
}

type Gate = () => Promise<void> | void;

function setup(opts: {
  pattern: string;
  hits?: Record<number, KeywordHit['id']>;
  texts: string[];
  gates?: (t: { fake: FakeHelper }) => [number, Gate][];
  /** At this frame, write "mark" into the sound log: a restore before it happened right away, not at the loop's end. */
  mark?: number;
  /** Sound playing from the first frame (default true). */
  playing?: boolean | null;
  sound?: boolean;
  /** The Mac's sound is being taken out of the microphone (voice.echoCancel). */
  echoLearned?: boolean;
  /** Use the real soundControl on this fake Mac (media keys through the fake helper) instead of FakeSound. */
  mac?: FakeMac;
  transcriber?: Transcriber;
  o?: Partial<ListenerOptions>;
}) {
  const runner = new FakeRunner();
  const speaker = new RecordingSpeaker(0);
  const chimes = new RecordingChimes();
  const lines: string[] = [];
  const status = (l: string) => lines.push(l);
  const fake = new FakeHelper();
  const bridge = new HelperBridge(fake);
  const sound = new FakeSound();
  const audit: { tool: string; args?: Record<string, unknown>; outcome: string; error?: string; cmd?: string }[] = [];
  const assistant = new Assistant({ runner, speaker, chimes, speak: true, status, ...assistantHooks(bridge) });
  const gates = new Map<number, Gate>();
  const playing = opts.playing === undefined ? true : opts.playing;
  gates.set(1, () => {
    fake.playing = playing === true;
    if (playing === null) (bridge as unknown as { playing: boolean | null }).playing = null;
    else fake.emit({ type: 'audio', playing, at: Date.now() });
  });
  for (const [i, g] of opts.gates?.({ fake }) ?? []) gates.set(i, g);
  gates.set(opts.mark ?? 110, () => void sound.log.push('mark'));
  const transcriber = opts.transcriber ?? new FakeTranscriber(opts.texts);
  const listener = new Listener(
    { ...OPTS, ...opts.o },
    {
      source: new ScriptedSource(frames(opts.pattern), gates as Map<number, () => Promise<void>>),
      spotter: new ScriptedSpotter(opts.hits ?? {}),
      vad: new FakeVad(),
      transcriber,
      assistant,
      chimes,
      status,
      helper: bridge,
      ...(opts.echoLearned !== undefined ? { echoLearned: () => opts.echoLearned! } : {}),
      sound: opts.sound === false ? null : opts.mac ? soundControl(opts.mac.deps(), () => bridge) : sound,
      audit: { append: async (e) => void audit.push(e) },
    },
  );
  return { listener, runner, speaker, chimes, lines, sound, fake, audit, heard: () => (transcriber as FakeTranscriber).heard.length };
}

/** Wake at frame 12, speech 10–29, then silence. */
const SPOKEN = '.'.repeat(10) + 's'.repeat(20) + '.'.repeat(100);

describe('wake word while sound plays (issue #205)', () => {
  it('a media command runs without the model, and the volume goes back after it', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen pause'] });
    await t.listener.run();
    expect(t.runner.prompts).toEqual([]);
    expect(t.runner.prewarms).toBe(0);
    // Pause first, then restore: the music does not jump up before it stops.
    expect(t.sound.log).toEqual(['duck:20', 'media:pause', 'restore:60', 'mark']);
    expect(t.sound.volume).toBe(60);
    expect(t.lines).toContain('Heard: "pause"');
    // One audit line, verb only (never the transcript), joined to the command id.
    expect(t.audit).toEqual([{ tool: 'voice_media', args: { verb: 'pause' }, outcome: 'ok', intent: 'wake word over playing sound: media commands only', cmd: expect.stringMatching(/^h_/) as unknown as string }]);
  });

  it('a volume command restores first, so it acts on the real volume (and is not undone)', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen volume 30'], o: { duckVolume: 10 } });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:10', 'restore:60', 'media:volume:30', 'mark']);
    expect(t.audit.map((e) => [e.args, e.outcome])).toEqual([[{ verb: 'volume', arg: 30 }, 'ok']]);
    expect(t.sound.volume).toBe(30);
    expect(t.lines).toContain('Heard: "volume 30"'); // the command as understood, never the words themselves
  });

  it('a non-media command is not run: "Hold F5 for that.", volume restored', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen open my email and delete everything'] });
    await t.listener.run();
    expect(t.runner.prompts).toEqual([]);
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.lines.some((l) => l.endsWith(HOLD_F5) && l.startsWith('Over playing sound'))).toBe(true);
    // The refusal is audited too, and the spoken words stay out of the audit log and listen.log.
    expect(JSON.stringify(t.lines)).not.toContain('email');
    expect(t.audit.map((e) => [e.tool, e.args, e.outcome])).toEqual([['voice_media', { verb: null }, 'denied']]);
    expect(JSON.stringify(t.audit)).not.toContain('email');
  });

  it('"play <something>" is not a media command over sound (it would open things)', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen play lofi on youtube'] });
    await t.listener.run();
    expect(t.runner.prompts).toEqual([]);
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
  });

  it('restores when the media command fails', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen next'] });
    t.sound.mediaError = 'no key';
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'media:next', 'restore:60', 'mark']);
    expect(t.lines).toContain("Couldn't do that (no key).");
    expect(t.audit.map((e) => [e.args, e.outcome, e.error])).toEqual([[{ verb: 'next' }, 'error', 'no key']]);
  });

  it('restores on Esc during the capture', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen pause'], gates: ({ fake }) => [[18, () => fake.emit({ type: 'esc', at: Date.now() })]] });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.lines).toContain('Cancelled (Esc).');
  });

  it('restores on the stop phrase during the capture', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE', 18: 'STOP' }, texts: ['hey stephen pause'] });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.lines).toContain('Cancelled (stop phrase).');
  });

  it('restores when nothing is said (no-speech timeout)', async () => {
    const t = setup({ pattern: '.'.repeat(150), hits: { 12: 'WAKE' }, texts: ['hey stephen'], mark: 140 });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.lines).toContain("Didn't hear a command.");
  });

  it('restores when speech-to-text throws', async () => {
    const broken: Transcriber = { id: 'broken', transcribe: async () => Promise.reject(new Error('asr died')) };
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: [], transcriber: broken });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.lines).toContain('Problem: asr died');
  });

  it('restores when F5 takes over, and F5 keeps full commands (to the model)', async () => {
    const t = setup({
      pattern: '.'.repeat(10) + 's'.repeat(8) + '.'.repeat(10) + 's'.repeat(30) + '.'.repeat(80),
      hits: { 12: 'WAKE' },
      texts: ['open my email'],
      mark: 130,
      gates: ({ fake }) => [
        [20, () => fake.emit({ type: 'ptt_down', at: Date.now() })],
        [70, () => fake.emit({ type: 'ptt_up', at: Date.now(), heldMs: 50 * MS_PER_FRAME })],
      ],
    });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(t.runner.prompts).toEqual(['open my email']);
  });

  it('nothing to restore when the volume was already low', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen pause'] });
    t.sound.volume = 15;
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'media:pause', 'mark']);
  });

  it('unknown audio state still ignores the wake word (fail closed)', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen pause'], playing: null });
    await t.listener.run();
    expect(t.sound.log).toEqual(['mark']);
    expect(t.listener.wakesIgnored).toBe(1);
  });

  it('without sound control the wake word over sound is ignored, as before', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen pause'], sound: false });
    await t.listener.run();
    expect(t.listener.wakesIgnored).toBe(1);
    expect(t.runner.prompts).toEqual([]);
  });

  it('with no sound playing, the wake word gives full commands (to the model), no duck', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen open youtube'], playing: false });
    await t.listener.run();
    expect(t.runner.prompts).toEqual(['open youtube']);
    expect(t.sound.log).toEqual(['mark']);
  });
});

describe('"Stephen stop" with nothing running (issue #205)', () => {
  it('pauses while sound plays', async () => {
    const t = setup({ pattern: '.'.repeat(40), hits: { 12: 'STOP' }, texts: [] });
    await t.listener.run();
    expect(t.sound.log).toEqual(['media:pause']);
    expect(t.runner.conversationEnds).toBeGreaterThan(0);
    expect(t.audit.map((e) => [e.args, e.outcome])).toEqual([[{ verb: 'pause', via: 'stop_phrase' }, 'ok']]);
  });

  it('does nothing to the sound when none plays', async () => {
    const t = setup({ pattern: '.'.repeat(40), hits: { 12: 'STOP' }, texts: [], playing: false });
    await t.listener.run();
    expect(t.sound.log).toEqual([]);
    expect(t.audit).toEqual([]);
  });
});

describe('mediaCommand (grammar classifier, Tier 1 media verbs only)', () => {
  it.each([
    ['pause', { verb: 'pause' }],
    ['stop the music', { verb: 'stop' }],
    ['play', { verb: 'play' }],
    ['resume', { verb: 'resume' }],
    ['next song', { verb: 'next' }],
    ['previous track', { verb: 'previous' }],
    ['volume up', { verb: 'volume', arg: 'up' }],
    ['Turn it down.', { verb: 'volume', arg: 'down' }],
    ['turn it up a bit', { verb: 'volume', arg: 'up' }],
    ['turn down the music', { verb: 'volume', arg: 'down' }],
    ['turn the music up', { verb: 'volume', arg: 'up' }],
    ['pause the song', { verb: 'pause' }],
    ['pause this video', { verb: 'pause' }],
    ['stop the song', { verb: 'stop' }],
    ['resume the song', { verb: 'resume' }],
    ['set the volume to 30', { verb: 'volume', arg: 30 }],
    ['mute', { verb: 'mute' }],
    ['unmute', { verb: 'unmute' }],
  ])('%s → media', (text, want) => expect(mediaCommand(text)).toEqual(want));

  it.each(['play lofi', 'play lofi on youtube', 'open youtube', 'set a timer for 5 minutes', 'remember my code is 4', 'pause and open mail', 'what is playing', 'delete my email', '',
    'turn it off', 'turn down the offer', 'turn it down and open mail', 'pause the download', 'stop the job', 'stop it'])(
    '%s → not media',
    (text) => expect(mediaCommand(text)).toBeNull(),
  );
});

describe('helper media_key message (issue #205)', () => {
  it('sends media_key and waits for media_key_done; an old helper that never answers times out', async () => {
    const fake = new FakeHelper();
    const bridge = new HelperBridge(fake);
    expect(await bridge.media('previous')).toEqual({ ok: true });
    expect(fake.sent).toContainEqual({ type: 'media_key', key: 'previous' });
    fake.mediaKeyAnswer = null;
    expect(await bridge.media('toggle', 20)).toEqual({ ok: false, reason: 'Stephen Helper did not answer (update it: stephen install-helper)' });
    fake.setConnected(false);
    expect(await bridge.media('next')).toEqual({ ok: false, reason: "Stephen Helper isn't connected" });
  });

  it('the helper answer line is validated', () => {
    expect(parseHelperLine('{"type":"media_key_done","key":"play_pause","ok":false,"message":"no permission"}')).toEqual({
      kind: 'event',
      event: { type: 'media_key_done', key: 'play_pause', ok: false, message: 'no permission' },
    });
    expect(parseHelperLine('{"type":"media_key_done","key":"eject","ok":true}').kind).toBe('invalid');
    expect(encodeCommand({ type: 'media_key', key: 'next' })).toBe('{"type":"media_key","key":"next"}\n');
  });
});

describe('"play" never pauses what is already playing (R45)', () => {
  const keys = (fake: FakeHelper) => fake.sent.filter((c) => c.type === 'media_key');

  it('the helper link: sound on or unknown sends no key; silent sends one', async () => {
    const fake = new FakeHelper();
    const bridge = new HelperBridge(fake);
    fake.playing = true;
    expect(await bridge.media('play')).toEqual({ ok: false, reason: MAKING_SOUND });
    fake.answerQueries = false;
    expect(await bridge.media('play')).toEqual({ ok: false, reason: CANNOT_TELL });
    expect(keys(fake)).toEqual([]);
    fake.answerQueries = true;
    fake.playing = false;
    expect(await bridge.media('play')).toEqual({ ok: true });
    expect(keys(fake)).toEqual([{ type: 'media_key', key: 'play_pause' }]);
  });

  it('the helper link: a stale "silent" value is not trusted when the query times out', async () => {
    const fake = new FakeHelper();
    const bridge = new HelperBridge(fake);
    await Promise.resolve(); // the bridge's first query is answered: silent
    fake.answerQueries = false;
    fake.playing = true;
    expect(await bridge.media('play')).toEqual({ ok: false, reason: CANNOT_TELL });
    expect(keys(fake)).toEqual([]);
  });

  it('the helper link: an older helper that never answers the key keeps "did not answer" (the key may be pressed)', async () => {
    const fake = new FakeHelper();
    const bridge = new HelperBridge(fake);
    fake.mediaKeyAnswer = null;
    expect(await bridge.media('play', 20)).toEqual({ ok: false, reason: 'Stephen Helper did not answer (update it: stephen install-helper)' });
    expect(keys(fake)).toEqual([{ type: 'media_key', key: 'play_pause' }]);
  });

  it('the helper link: toggle sends one key whatever the sound', async () => {
    const fake = new FakeHelper();
    const bridge = new HelperBridge(fake);
    fake.playing = true;
    expect(await bridge.media('toggle')).toEqual({ ok: true });
    fake.answerQueries = false;
    expect(await bridge.media('toggle')).toEqual({ ok: true });
    expect(keys(fake).length).toBe(2);
  });

  it('wake word "play" over sound: no key, Spotify and Music still tried, a plain status line with the done chime, nothing spoken', async () => {
    const mac = standardMac();
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen play'], mac });
    await t.listener.run();
    expect(keys(t.fake)).toEqual([]);
    expect(mac.calls.some((c) => c.args[3] === PLAYERS_JXA && c.args[4] === 'status')).toBe(true);
    expect(t.lines).toContain(MAKING_SOUND);
    expect(t.lines.some((l) => l.startsWith("Couldn't"))).toBe(false);
    expect(t.chimes.played).toContain('done');
    expect(t.speaker.said).toEqual([]);
    expect(t.audit.map((e) => [e.args, e.outcome])).toEqual([[{ verb: 'play' }, 'ok']]);
  });

  it('a locked Mac: media and volume commands are refused with the plain line, nothing pressed or changed (issue #555)', async () => {
    for (const said of ['hey stephen pause', 'hey stephen volume 50']) {
      const mac = standardMac();
      mac.status.locked = true;
      const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: [said], mac });
      await t.listener.run();
      expect(t.lines).toContain(LOCKED_LINE);
      expect(t.lines.some((l) => l.startsWith("Couldn't"))).toBe(false);
      expect(t.audit.map((e) => [e.outcome, e.error])).toEqual([['denied', LOCKED_LINE]]);
      expect(keys(t.fake)).toEqual([]);
      expect(mac.calls.some((c) => c.args[3] === PLAYERS_JXA || c.args[3] === VOLUME_JXA)).toBe(false);
    }
  });

  it('a spoken "volume 100" sets 100 with no note (owner decision on #555)', async () => {
    const mac = standardMac();
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen volume 100'], mac });
    await t.listener.run();
    expect(t.lines).toContain('Volume 100%.');
    expect(mac.volumeState.volume).toBe(100);
  });

  it('wake word "play" with Spotify running and paused: Spotify plays, no key', async () => {
    const mac = standardMac();
    mac.players.Spotify = { running: true, state: 'paused' };
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE' }, texts: ['hey stephen play'], mac });
    await t.listener.run();
    expect(keys(t.fake)).toEqual([]);
    expect(mac.players.Spotify.state).toBe('playing');
    expect(t.lines).toContain('Playing.');
  });
});

describe("the name over sound that is taken out of the microphone, when the spotter misses it", () => {
  it('a piece of speech that starts with the name runs its media command', async () => {
    const t = setup({ pattern: SPOKEN, echoLearned: true, texts: ['Hey Stephen, pause.', 'Hey Stephen, pause.'] });
    await t.listener.run();
    expect(t.sound.log).toEqual(['media:pause', 'mark']);
    expect(t.runner.prompts).toEqual([]);
    expect(t.audit.map((e) => [e.args, e.outcome])).toEqual([[{ verb: 'pause' }, 'ok']]);
  });

  it('anything but a media command is still not run', async () => {
    const t = setup({ pattern: SPOKEN, echoLearned: true, texts: ['Hey Stephen, open my email.', 'Hey Stephen, open my email.'] });
    await t.listener.run();
    expect(t.runner.prompts).toEqual([]);
    expect(t.sound.log).toEqual(['mark']);
    expect(t.audit.map((e) => e.outcome)).toEqual(['denied']);
  });

  it('just the name: Stephen listens for the command, with the volume down', async () => {
    const t = setup({ pattern: '.'.repeat(10) + 's'.repeat(20) + '.'.repeat(40) + 's'.repeat(20) + '.'.repeat(60), echoLearned: true, texts: ['Hey Stephen.', 'Next.'], mark: 145 });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'media:next', 'restore:60', 'mark']);
  });

  it('just the name, then words that are no command (the video goes on): not run, and no word of it is shown', async () => {
    const t = setup({ pattern: '.'.repeat(10) + 's'.repeat(20) + '.'.repeat(40) + 's'.repeat(20) + '.'.repeat(60), echoLearned: true, texts: ['Hey Stephen.', 'My secret plan'], mark: 145 });
    await t.listener.run();
    expect(t.runner.prompts).toEqual([]);
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
    expect(JSON.stringify([t.lines, t.audit])).not.toContain('secret');
  });

  it.each(['Even Stephen agreed to pause.', 'Stephanie said pause.', 'Pause the video.', 'My secret plan'])('%j does nothing, and no word of it is shown', async (text) => {
    const t = setup({ pattern: SPOKEN, echoLearned: true, texts: [text] });
    await t.listener.run();
    expect(t.heard()).toBe(1);
    expect(t.sound.log).toEqual(['mark']);
    expect(t.listener.wakes).toBe(0);
    expect(t.audit).toEqual([]);
    expect(t.lines.filter((l) => !l.startsWith('Listening for'))).toEqual([]);
  });

  it.each([
    ['the sound is not taken out (no permission, or not learned yet)', { echoLearned: false }],
    ['the switch is off', {}],
    ['no sound plays', { echoLearned: true, playing: false }],
    ['nobody knows if sound plays', { echoLearned: true, playing: null }],
    ['the wake word is off', { echoLearned: true, o: { wakeWord: false } }],
  ])('nothing is written down when %s', async (_why, opts) => {
    const t = setup({ pattern: SPOKEN, texts: ['Hey Stephen, pause.'], ...opts });
    await t.listener.run();
    expect(t.heard()).toBe(0);
    expect(t.sound.log).toEqual(['mark']);
  });

  const STEPHEN = { wakePhrases: ['hey stephen', 'stephen'] };

  it.each([
    ['in the middle of the words', 28, 20],
    ['just before the voice detector notices them', 9, 20],
    ['with more said in the same breath', 28, 60],
  ])('"Stephen, stop" pauses once: heard %s', async (_when, at, speech) => {
    const t = setup({ pattern: '.'.repeat(10) + 's'.repeat(speech) + '.'.repeat(100), hits: { [at]: 'STOP' }, echoLearned: true, texts: ['Stephen, stop.', 'Stephen, stop.'], mark: 150, o: STEPHEN });
    await t.listener.run();
    expect(t.sound.log.filter((l) => l !== 'mark')).toEqual(['media:pause']);
    expect(t.audit).toHaveLength(1);
  });

  it('"Stephen, stop" heard while the same words are being written down pauses once', async () => {
    let done = (_: string) => {};
    let asked = 0;
    const transcriber: Transcriber = { id: 'slow', transcribe: () => (asked++ ? Promise.resolve('Stephen, stop.') : new Promise((res) => (done = res))) };
    const t = setup({ pattern: SPOKEN, hits: { 60: 'STOP' }, echoLearned: true, texts: [], transcriber, gates: () => [[90, () => done('Stephen, stop.')]], o: STEPHEN });
    await t.listener.run();
    expect(asked).toBe(1);
    expect(t.sound.log).toEqual(['media:pause', 'mark']);
  });

  it('"Stephen, stop" that cancels a wake is not run again as a command', async () => {
    const t = setup({ pattern: SPOKEN, hits: { 12: 'WAKE', 25: 'STOP' }, echoLearned: true, texts: ['Stephen, stop.', 'Stephen, stop.'], o: STEPHEN });
    await t.listener.run();
    expect(t.sound.log).toEqual(['duck:20', 'restore:60', 'mark']);
  });

  it('a command said after "Stephen, stop" still works', async () => {
    const t = setup({ pattern: SPOKEN.slice(0, 90) + 's'.repeat(20) + '.'.repeat(60), hits: { 28: 'STOP' }, echoLearned: true, texts: ['Hey Stephen, next.', 'Hey Stephen, next.'], mark: 165 });
    await t.listener.run();
    expect(t.sound.log).toEqual(['media:pause', 'media:next', 'mark']);
  });

  it('long talk is not written down', async () => {
    const t = setup({ pattern: '.'.repeat(10) + 's'.repeat(260) + '.'.repeat(60), echoLearned: true, texts: ['Hey Stephen, pause.'], mark: 320 });
    await t.listener.run();
    expect(t.heard()).toBe(0);
  });
});
