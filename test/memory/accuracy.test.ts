/**
 * #54 (plan 7.4) memory accuracy set: what is stored, not only whether (that is remember-table.test.ts).
 * Each phrase goes through MemoryRouter.route with the text each real caller passes: the app (typed), push to talk
 * and the wake word (the raw Whisper-style sentence and its words, normalized and name-corrected).
 * The two real-model rows of 7.4 (recall, no leak) are not here.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ProposalStore } from '../../src/memory/proposals.js';
import { MemoryStore, type MemorySource, type ProposalOrigin } from '../../src/memory/store.js';
import type { ConfirmOutcome, Confirmer } from '../../src/types.js';
import { MemoryRouter } from '../../src/voice/memory-router.js';
import { correctNames } from '../../src/voice/names.js';
import { cleanTypedCommand, normalizeTranscript } from '../../src/voice/transcript.js';

const tmp = mkdtempSync(join(tmpdir(), 'stephen-memory-accuracy-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const CHANNELS = ['app', 'voice-ptt', 'voice-wake'] as const;
type Channel = (typeof CHANNELS)[number];

function setup(answer: ConfirmOutcome = 'approved', now?: () => Date, names: string[] = []) {
  const home = join(tmp, `h${++n}`);
  mkdirSync(home, { mode: 0o700 });
  const store = new MemoryStore({ home, ...(now ? { now } : {}) });
  const confirmer: Confirmer = { kind: 'fake', confirm: async () => answer };
  const router = new MemoryRouter({ store, confirmWakeWord: true, confirmer, ...(now ? { now } : {}) });
  const say = (phrase: string, source: MemorySource) => {
    if (source === 'app' || source === 'cli' || source === 'phone') {
      const text = cleanTypedCommand(phrase);
      return router.route(text, { source, raw: source === 'app' ? phrase.trim() : text });
    }
    const raw = source === 'voice-wake' ? `Hey Stephen, ${phrase}.` : `${phrase}.`;
    const heard = normalizeTranscript(raw, ['hey stephen'], { anchored: source === 'voice-ptt' }).text;
    // As the listener does. An empty word list keeps the result the same on every machine.
    return router.route(correctNames(heard, names, new Set()), { source, raw });
  };
  const stored = async () => (await store.list()).map((i) => ({ text: i.text, source: i.source, origin: i.origin }));
  return { home, store, say, stored };
}

/** [phrase, exact text that must be stored] */
const PHRASINGS: [string, string][] = [
  ['Remember my dentist is Dr. Patel', 'my dentist is Dr. Patel'],
  ['Remember that my bike lock is at the Rec Centre', 'my bike lock is at the Rec Centre'],
  ['Remember me that I have a cat named Miso', 'I have a cat named Miso'],
  ['Please remember my lab partner is Priya', 'my lab partner is Priya'],
  ['Also remember my shoe size is 10', 'my shoe size is 10'],
  ['Please remember that I work at Tim Hortons', 'I work at Tim Hortons'],
  ['OK remember my car is a blue Honda Civic', 'my car is a blue Honda Civic'],
  ['Okay Steven remember I live in North York', 'I live in North York'],
  ['Yo remember my team is the Raptors', 'my team is the Raptors'],
  ['Hey remember my roommate is called Omar', 'my roommate is called Omar'],
  ['Can you remember that my prof is Professor Nguyen', 'my prof is Professor Nguyen'],
  ['Could you remember that I take the 401 to school', 'I take the 401 to school'],
  ['Could you please remember that my desk is near the window', 'my desk is near the window'],
  ['Would you remember that I prefer oat milk', 'I prefer oat milk'],
  ['Will you please remember that my wifi network is called Maple', 'my wifi network is called Maple'],
  ["I want you to remember that my mom's birthday is June 4", "my mom's birthday is June 4"],
  ['I need you to remember that I am allergic to peanuts', 'I am allergic to peanuts'],
  ['I would like you to remember that my favourite colour is teal', 'my favourite colour is teal'],
  ["I'd like you to remember that our meeting is on Mondays", 'our meeting is on Mondays'],
  ['Remember my GitHub handle is octo-cat', 'my GitHub handle is octo-cat'],
  ["Remember that I've been vegetarian since 2019", "I've been vegetarian since 2019"],
  ['Remember my gym opens at 6:30', 'my gym opens at 6:30'],
  ['Remember we meet in room SIRC 2020', 'we meet in room SIRC 2020'],
  ["Remember Ana's flight lands at 5 pm", "Ana's flight lands at 5 pm"],
  ["Remember that the landlord's name is José García", "the landlord's name is José García"],
  ['Remember my bus is number 915, not 905', 'my bus is number 915, not 905'],
  ['Remember my sister studies at U of T, please', 'my sister studies at U of T'],
  ['Remember my birthday is in May, thank you', 'my birthday is in May'],
  ['Remember my doctor is on Queen Street and open YouTube', 'my doctor is on Queen Street'],
  ['Remember I park at Lot C and then play lofi', 'I park at Lot C'],
];

const score: Record<Channel, number> = { app: 0, 'voice-ptt': 0, 'voice-wake': 0 };

describe('7.4 remember: 30 phrasings stored verbatim, scoped to the channel', () => {
  describe.each(CHANNELS)('%s', (source) => {
    it.each(PHRASINGS)('%j', async (phrase, want) => {
      const t = setup();
      expect((await t.say(phrase, source))?.changed).toBe(true);
      expect(await t.stored()).toEqual([{ text: want, source, origin: undefined }]);
      score[source]++;
    });
  });

  it('30 of 30 on every channel', () => {
    expect(PHRASINGS).toHaveLength(30);
    expect(score).toEqual({ app: 30, 'voice-ptt': 30, 'voice-wake': 30 });
  });
});

/** Text that is not stored as said. Each stays `fails` until the code keeps it. */
describe('7.4 verbatim: known losses', () => {
  // TRAILING_POLITE_RE (intent.ts) treats a closing "for me" / "thank you" that belongs to the fact as politeness.
  it.fails.each([
    ['Remember the blue mug is for me', 'the blue mug is for me'],
    ["Remember my daughter's first words were thank you", "my daughter's first words were thank you"],
  ])('%j keeps its last words', async (phrase, want) => {
    const t = setup();
    await t.say(phrase, 'app');
    expect((await t.stored())[0]?.text).toBe(want);
  });

  // rawTail strips every trailing quote and bracket, including one that closes a pair inside the fact.
  it.fails.each([
    ['Remember my favourite song is "Yellow"', 'my favourite song is "Yellow"'],
    ['Remember my gym is Goodlife (on Main)', 'my gym is Goodlife (on Main)'],
  ])('%j keeps its closing mark', async (phrase, want) => {
    const t = setup();
    await t.say(phrase, 'app');
    expect((await t.stored())[0]?.text).toBe(want);
  });

  // memoryWords (intent.ts) keeps a to z only, so a last word in another script never reaches rawTail.
  it.fails('a name in another script is kept', async () => {
    const t = setup();
    await t.say('Remember my cat is called Мишка', 'app');
    expect((await t.stored())[0]?.text).toBe('my cat is called Мишка');
  });

  // The listener corrects names in the words but not in raw, so rawTail finds no match and stores plain words.
  it.fails.each(['voice-ptt', 'voice-wake'] as const)('%s: a corrected name keeps the case of the sentence', async (source) => {
    const t = setup('approved', undefined, ['Goodlife']);
    await t.say('Remember that Dr. Patel works at Goodlive', source);
    expect((await t.stored())[0]?.text).toBe('Dr. Patel works at Goodlife');
  });
});

describe('7.4 forget that removes the intended item', () => {
  const THREE = ['Remember my gym is Goodlife', 'Remember my prof is Professor Lee', 'Remember my bus is the 915'];
  const texts = async (t: ReturnType<typeof setup>) => (await t.stored()).map((i) => i.text);
  const filled = async (source: Channel, now?: () => Date) => {
    const t = setup('approved', now);
    for (const p of THREE) await t.say(p, source);
    return t;
  };

  it.each(CHANNELS)('%s: "forget that" removes the last one saved', async (source) => {
    const t = await filled(source);
    expect((await t.say('Forget that', source))?.changed).toBe(true);
    expect(await texts(t)).toEqual(['my gym is Goodlife', 'my prof is Professor Lee']);
  });

  it.each(CHANNELS)('%s: forget by name removes that one only, and only once', async (source) => {
    const t = await filled(source);
    expect((await t.say('Forget about my prof', source))?.changed).toBe(true);
    expect((await t.say('Forget about my prof', source))?.changed).toBe(false);
    expect(await texts(t)).toEqual(['my gym is Goodlife', 'my bus is the 915']);
  });

  // Ten items in one millisecond: m10 is newest, which a string compare of ids would miss.
  it.each(CHANNELS)('%s: same-millisecond tie goes to the one saved later', async (source) => {
    const at = new Date('2026-12-01T12:00:00.000Z');
    const t = setup('approved', () => at);
    for (let i = 1; i <= 10; i++) await t.say(`Remember my locker ${i} is empty`, source);
    await t.say('Forget that', source);
    expect(await texts(t)).toEqual(Array.from({ length: 9 }, (_, i) => `my locker ${i + 1} is empty`));
  });

  it.each(CHANNELS)('%s: "forget that" with nothing saved, then twice after one save', async (source) => {
    const t = setup();
    expect((await t.say('Forget that', source))?.changed).toBe(false);
    await t.say(THREE[0]!, source);
    expect((await t.say('Forget that', source))?.changed).toBe(true);
    expect((await t.say('Forget that', source))?.changed).toBe(false);
    expect(await texts(t)).toEqual([]);
  });
});

describe('7.4 non-owner writes: 0', () => {
  it.each(['chat', 'email', 'canvas', 'web', 'model'])('a proposal of origin %s is never there to keep', async (origin) => {
    const t = setup();
    const props = new ProposalStore({ home: t.home });
    const r = props.propose('I moved to Denver', origin as ProposalOrigin);
    expect(r.ok && props.get(r.proposal.id)).toBeNull();
    expect(props.list()).toEqual([]);
    expect(await t.stored()).toEqual([]);
  });

  it('a source that is not a channel of the owner throws and writes nothing', async () => {
    const t = setup();
    await expect(t.store.add('I moved to Denver', 'model' as MemorySource)).rejects.toThrow();
    expect(await t.stored()).toEqual([]);
  });

  it.each(['Remember my gym is Goodlife', 'Forget that', 'Forget about my prof', 'Forget everything'])('the phone changes nothing: %j', async (phrase) => {
    const t = setup();
    await t.say('Remember my prof is Professor Lee', 'app');
    expect((await t.say(phrase, 'phone'))?.changed).toBe(false);
    expect(await t.stored()).toEqual([{ text: 'my prof is Professor Lee', source: 'app', origin: undefined }]);
  });

  it.each<ConfirmOutcome>(['declined', 'unavailable'])('wake word, dialog %s: nothing is written or removed', async (answer) => {
    const t = setup(answer);
    await t.say('Remember my prof is Professor Lee', 'app');
    for (const p of ['Remember my gym is Goodlife', 'Forget that', 'Forget about my prof', 'Forget everything']) {
      expect((await t.say(p, 'voice-wake'))?.changed).toBe(false);
    }
    expect(await t.stored()).toEqual([{ text: 'my prof is Professor Lee', source: 'app', origin: undefined }]);
  });
});
