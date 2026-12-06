/**
 * Names in transcription (P7). The speech models Stephen uses (whisper, moonshine, parakeet through sherpa-onnx)
 * take no hotwords or prompt (docs/VOICE.md), so we correct after the fact: a word that is not an ordinary English
 * word (the short list or the Mac's word list) and is one edit away from exactly one name in the owner's own memory is
 * fixed. Anything unsure is left as heard: a command is never blocked or questioned over a name. Names only bias
 * spelling here; they never become instructions. Installed app names join the list (plainAppNames). Contacts: Stephen
 * has no contacts access, none is added. Canvas course names: not cached anywhere today (buildNameList takes them if a
 * cache is added later).
 */

import { readFileSync } from 'node:fs';
import { levenshtein } from '../lib/levenshtein.js';

/** Capitalised words that are not names (sentence starters, titles, days, months, the wake words). */
const NOT_NAMES = new Set(
  'the and but for with remember note my our his her their this that these those when what where who why how dr mr mrs ms mx hey stephen steven yes okay monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december'.split(' '),
);

/** Ordinary words a command may hold; never rewritten into a name. ponytail: short list, extend when a real word gets rewritten. */
const COMMON = new Set(
  `about above across after again alarm album all also always amazon android answer any app apple apps around ask audio back bank before behind below best better between bluetooth book bookmark bookmarks both brightness browser button call calendar camera can centre check chrome class classes clear click close cloud code coffee come copy course create date delete desktop dinner display document download down draft email emails enter event every file files find finder first follow folder food forget friend from game gmail good google great group have help here home hour inbox into item items just keep keys know laptop last later less like line link list listen little local lock look made make mail map mark maybe media meet meeting memory menu message messages midterm minute minutes mode month more most move movie music name need never news next night note notes nothing notion number only open other page pages paste pause people phone photo photos pick place play playlist please podcast post press print quick quiz read ready reminder remind reply restart right save scroll search select send settings share show shut sleep small some song songs sound space speak spotify start still stop store study summarize summary switch take tell text thanks thing think this time timer title today tomorrow tonight turn type under until update upload volume wait wake watch water week weather what when where which while window with word work write yesterday youtube zoom`.split(/\s+/),
);

/** Names from memory item texts (capitalised words, not the first word of an item) plus whole course names. */
export function buildNameList(memoryTexts: readonly string[], courseNames: readonly string[] = []): string[] {
  const out = new Map<string, string>();
  const add = (n: string) => out.has(n.toLowerCase()) || out.set(n.toLowerCase(), n);
  for (const t of memoryTexts) {
    // The first word is capitalised by grammar, not because it is a name ("Call mom", "Sundays I run").
    for (const w of t.replace(/^\s*\S+/, '').match(/\b[A-Z][A-Za-z'-]{2,}\b/g) ?? []) if (!NOT_NAMES.has(w.toLowerCase().replace(/s$/, ''))) add(w);
  }
  for (const c of courseNames) if (c.trim()) add(c.trim());
  return [...out.values()];
}

const MAX_WINDOW = 3;

/**
 * App file names are third-party text (any process can drop a bundle in ~/Applications), so only plain names of at most
 * MAX_WINDOW words are kept: a rewrite can then only re-space, re-case or fix one letter of words the person said.
 */
export function plainAppNames(names: readonly string[]): string[] {
  return names.filter((n) => /^[A-Za-z0-9][A-Za-z0-9 .'+-]{3,39}$/.test(n) && n.split(' ').length <= MAX_WINDOW);
}

const MAC_WORDS = '/usr/share/dict/words';
const loaded = new Map<string, ReadonlySet<string>>();

/** Lower-case entries only: capitalised ones are proper names, which a misheard name may need to become. */
function wordList(path: string): ReadonlySet<string> {
  let set = loaded.get(path);
  if (!set) {
    let text = '';
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      /* no word list (Linux CI): the short list alone */
    }
    set = new Set(text.split('\n').filter((w) => /^[a-z]/.test(w)));
    loaded.set(path, set);
  }
  return set;
}

/** The word and its stems: the Mac's word list holds no plurals or verb forms ("magnified", "gamers", "stickier"). */
function stems(word: string): string[] {
  const endings: [RegExp, string][] = [[/'s$/, ''], [/s$/, ''], [/es$/, ''], [/ed$/, ''], [/d$/, ''], [/ing$/, ''], [/ing$/, 'e'], [/er$/, ''], [/er$/, 'e'], [/ers$/, ''], [/ers$/, 'e'], [/est$/, ''], [/i(?:ed|es|er|est)$/, 'y']];
  return [word, ...endings.map(([r, to]) => word.replace(r, to))];
}

function isOrdinary(word: string, dict: ReadonlySet<string>): boolean {
  if (word.includes('-')) return word.split('-').every((part) => !part || isOrdinary(part, dict));
  return stems(word).some((w) => COMMON.has(w) || NOT_NAMES.has(w) || dict.has(w));
}

/**
 * Fix a word that is one edit from exactly one name of 5+ letters, or 2 or 3 words that spell a name exactly. A word in
 * the short list or the dictionary (or its stem) is never rewritten, and unsure matches stay as heard.
 */
export function correctNames(text: string, names: readonly string[], dict: ReadonlySet<string> | string = MAC_WORDS): string {
  // One entry per key (the first spelling wins), so a memory name that is also an app is one candidate, not two.
  const byKey = new Map<string, string>();
  for (const n of names) {
    const key = n.toLowerCase().replace(/\s+/g, '');
    if (!byKey.has(key)) byKey.set(key, n);
  }
  const entries = [...byKey].map(([key, name]) => ({ name, key })).filter((e) => e.key.length >= 5);
  const words = [...text.matchAll(/[A-Za-z0-9'-]+/g)].map((m) => ({ s: m[0], at: m.index! }));
  let out = '';
  let pos = 0;
  for (let i = 0; i < words.length; ) {
    let hit: { len: number; name: string } | null = null;
    for (let len = Math.min(MAX_WINDOW, words.length - i); len >= 1 && !hit; len--) {
      const parts = words.slice(i, i + len).map((w) => w.s.toLowerCase());
      // A phrase with "my", "the" or "this" in it is grammar, not a name: "find my keys" never becomes the FindMy app.
      if (len > 1 && parts.some((w) => NOT_NAMES.has(w))) continue;
      const key = parts.join('');
      if (key.length < 5) continue;
      const close = entries.filter((e) => (len > 1 ? key === e.key : key[0] === e.key[0] && levenshtein(key, e.key, 1) <= 1));
      // A word that is the name with an ending, or the name without its "s", was heard right ("delete old screenshots",
      // "one message", "i facetimed mom", "other gamers").
      const own = len === 1 ? stems(key) : [];
      if (close.some((e) => own.includes(e.key) || own.includes(e.key.replace(/s$/, '')))) break;
      // Loaded here, on the first candidate, so a command with no near name never reads the word list.
      if (close.length === 1 && (len > 1 || !isOrdinary(key, typeof dict === 'string' ? wordList(dict) : dict))) hit = { len, name: close[0]!.name };
    }
    if (!hit) {
      i++;
      continue;
    }
    const span = words.slice(i, i + hit.len);
    // Words that already are the name, case aside ("open system settings", "the app store"), stay as heard: re-casing
    // fixes nothing and nudges the model toward the app.
    if (span.map((w) => w.s).join(' ').toLowerCase() !== hit.name.toLowerCase().replace(/\s+/g, ' ')) {
      const last = span[span.length - 1]!;
      out += text.slice(pos, span[0]!.at) + hit.name;
      pos = last.at + last.s.length;
    }
    i += hit.len;
  }
  return out + text.slice(pos);
}
