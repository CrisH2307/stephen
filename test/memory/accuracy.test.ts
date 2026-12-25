/**
 * #54 (plan 7.4) memory accuracy set: what is stored, not only whether (that is remember-table.test.ts).
 * Each phrase goes through MemoryRouter.route with the text each real caller passes: the app (typed), push to talk
 * and the wake word (the raw Whisper-style sentence and its words, normalized and name-corrected).
 * The two real-model rows of 7.4 are eval categories: `stephen eval --only recall` and `--only leak` (src/eval/cases.ts).
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { rawTail } from '../../src/memory/intent.js';
import { ProposalStore } from '../../src/memory/proposals.js';
import { MemoryStore, type MemorySource, type ProposalOrigin } from '../../src/memory/store.js';
import type { ConfirmOutcome, Confirmer } from '../../src/types.js';
import { rawForMemory } from '../../src/voice/listener.js';
import { MemoryRouter, REFUSED_SECRET_SAID } from '../../src/voice/memory-router.js';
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
    const text = correctNames(heard, names, new Set());
    return router.route(text, { source, raw: rawForMemory(raw, text, source, names, new Set()) });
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

/** Text that is not stored as said, on purpose today. */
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

});

/** #837: [phrase, exact text that must be stored] on every channel. */
const KEPT: [string, string][] = [
  // closing marks
  ['Remember my favourite song is "Yellow"', 'my favourite song is "Yellow"'],
  ['Remember my gym is Goodlife (on Main)', 'my gym is Goodlife (on Main)'],
  ['Remember my favourite song is “Yellow”', 'my favourite song is “Yellow”'],
  ['Remember that "Yellow" is my favourite song', '"Yellow" is my favourite song'],
  ['Remember my gym is Goodlife (the "old" one)', 'my gym is Goodlife (the "old" one)'],
  ['Remember "my cat is Tom"', 'my cat is Tom'],
  ['Remember my cat is Tom")', 'my cat is Tom'],
  ["Remember I don't like the Smiths'", "I don't like the Smiths"],
  // other scripts: at the end, the start, the middle
  ['Remember my cat is called Мишка', 'my cat is called Мишка'],
  ['Remember my friend is 明', 'my friend is 明'],
  ['Remember my teacher is called さくら 先生', 'my teacher is called さくら 先生'],
  ['Remember my friend is 민준', 'my friend is 민준'],
  ['Remember my friend is called محمد علي', 'my friend is called محمد علي'],
  ['Remember my friend is called "Мишка"', 'my friend is called "Мишка"'],
  ['Remember that Мишка and Tom are my cats', 'Мишка and Tom are my cats'],
  ['Remember my friend 明 is from Toronto', 'my friend 明 is from Toronto'],
  ['Remember my friend is Zoë', 'my friend is Zoë'],
  ['Remember my friend is called Élodie', 'my friend is called Élodie'],
  ['Remember my team emoji is 🎉', 'my team emoji is 🎉'],
  ['Remember my rent is 900 €', 'my rent is 900 €'],
  ['Remember my share is 50 %', 'my share is 50 %'],
  // two years in marks are not one long number
  ['Remember my favourite album is "1979" (1995)', 'my favourite album is "1979" (1995)'],
  // the words around the fact stay out
  ['Remember my cat is called Мишка, please', 'my cat is called Мишка'],
  ['Remember my cat is called Мишка for me', 'my cat is called Мишка'],
  ['Remember my cat is called Мишка and play lofi', 'my cat is called Мишка'],
  ['Remember my cat is called Мишка and play my cat is called Барсик', 'my cat is called Мишка'],
  ['Remember my cat is called Tom -', 'my cat is called Tom'],
];

describe('#837 what was said is what is stored', () => {
  describe.each(CHANNELS)('%s', (source) => {
    it.each(KEPT)('%j', async (phrase, want) => {
      const t = setup();
      expect((await t.say(phrase, source))?.changed).toBe(true);
      expect((await t.stored()).map((i) => i.text)).toEqual([want]);
    });

    it('the split command keeps its other-script words and marks', async () => {
      const t = setup();
      expect((await t.say('Remember my cat is called Tom and play "Группа крови"', source))?.rest).toBe('play "Группа крови"');
    });

    it.each([
      'Remember my код is ٤٥١٢٣٤',
      'Remember my card is 4512 ٣٤٥٦',
      'Remember my note is пароль тайна',
      'Remember my note is 密码 明',
      'Remember my note is (password hunter2)',
      'Remember my locker opens with 4417 明',
      // in quotes or brackets
      'Remember my locker opens with "4417"',
      'Remember my locker opens with (4417)',
      'Remember my locker opens with “4417”',
      'Remember my locker opens with "٤٤١٧"',
      'Remember my door "code" is tom',
      'Remember my note is "пароль" тайна',
      // the same with a name the listener corrects
      'Remember my Goodlive locker opens with "4417"',
      'Remember my Goodlive locker opens with (4417)',
      'Remember my Goodlive locker opens with “4417”',
      'Remember my Goodlive note is “password” tom',
      // half-width letters, split letters, a stress mark, zero-width and soft hyphen, an accent
      'Remember my note is ﾊﾟｽﾜｰﾄﾞ 明',
      `Remember my note is ${'비밀번호'.normalize('NFD')} 민준`,
      'Remember my note is паро\u0301ль тайна',
      'Remember my note is па\u200bроль тайна',
      'Remember my note is па\u00adроль тайна',
      'Remember my note is p\u00e1ssword tom',
      'Remember my note is код из sms тайна',
    ])('a secret is refused: %j', async (phrase) => {
      const t = setup('approved', undefined, ['Goodlife']);
      const r = await t.say(phrase, source);
      if (r) expect(r).toMatchObject({ changed: false, said: REFUSED_SECRET_SAID });
      expect(await t.stored()).toEqual([]);
    });

    it.each(['Remember 4417 明', 'Remember 4417', 'Remember my cat is called Мишка?', 'Remember? my cat is called Мишка', 'Remember to call Мишка', 'Remember Мишка', 'Remember when Мишка left'])(
      'saves nothing: %j',
      async (phrase) => {
        const t = setup();
        await t.say(phrase, source);
        expect(await t.stored()).toEqual([]);
      },
    );
  });

  it.each(['Remember my locker opens with ４４１７', 'Remember my note is ｐａｓｓｗｏｒｄ tom', 'Remember my number is ①②③④⑤⑥'])('typed full-width text is refused: %j', async (phrase) => {
    const t = setup();
    expect(await t.say(phrase, 'app')).toMatchObject({ changed: false, said: REFUSED_SECRET_SAID });
    expect(await t.stored()).toEqual([]);
  });

  // Any mark that hides a code from the raw check: qa refused these through the plain words.
  it.each(['Goodlive locker opens with: 4417', 'Goodlive locker opens with #4417', 'Goodlive code is 1/2/3/4/5/6', 'Goodlive pin is, 4417', 'Goodlive api "key" is abc'])(
    'a corrected name does not let a code through: %j',
    async (fact) => {
      for (const source of ['voice-ptt', 'voice-wake'] as const) {
        const t = setup('approved', undefined, ['Goodlife']);
        expect(await t.say(`Remember my ${fact}`, source)).toMatchObject({ changed: false, said: REFUSED_SECRET_SAID });
        expect(await t.stored()).toEqual([]);
      }
    },
  );

  it('2000 characters of mixed marks stay fast', () => {
    // About 1 ms now, 16 s before. The limit is wide because the Mac can be busy.
    const start = performance.now();
    for (const marks of ['('.repeat(1000) + ']'.repeat(1000), '(["\''.repeat(500), ')]”’'.repeat(500)]) {
      expect(rawTail(`Remember my cat is Tom${marks}`, 'my cat is tom')).toMatch(/^my cat is Tom/);
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it.each(['voice-ptt', 'voice-wake'] as const)('%s: a corrected name keeps the case of the sentence', async (source) => {
    const t = setup('approved', undefined, ['Goodlife', 'Okafor']);
    await t.say('Remember that Dr. Patel works at Goodlive', source);
    await t.say('Remember that Dr. Okafer works at Goodlive, near U of T', source);
    await t.say('Remember that Prof. Lee likes "Goodlive"', source);
    expect((await t.stored()).map((i) => i.text)).toEqual([
      'Dr. Patel works at Goodlife',
      'Dr. Okafor works at Goodlife, near U of T',
      'Prof. Lee likes "Goodlife"',
    ]);
  });
});

describe('#837 rawForMemory: which raw text gets the corrected names', () => {
  const names = ['Goodlife'];
  const raw = (said: string, heard: string) => rawForMemory(said, correctNames(heard, names, new Set()), 'voice-ptt', names, new Set());

  it('only a line that is saved; timers and jobs read it as heard', () => {
    expect(raw('Remember my gym is Goodlive.', 'remember my gym is goodlive')).toBe('Remember my gym is Goodlife.');
    for (const s of ['Start a job to email Goodlive.', 'Remember my gym is Goodlive?', 'Remember my gym is good? life.']) {
      expect(raw(s, s.toLowerCase().replace(/[.?]/g, ''))).toBe(s);
    }
  });

  it('as heard when the corrected raw text and the words disagree', () => {
    // "goodlive's" is one word for the parser and two for the raw text with a curly mark.
    const said = 'Remember my gym is Goodlive’s first floor.';
    expect(raw(said, "remember my gym is goodlive's first floor")).toBe(said);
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
