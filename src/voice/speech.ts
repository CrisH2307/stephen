/** Spoken replies (macOS `say`) and chimes (`afplay`). Both are injectable so tests never need a Mac. */
import { execFile } from 'node:child_process';

export const SPEECH_MAX_CHARS = 300;

/**
 * Make Claude's reply fit for text-to-speech: drop markdown (code, emphasis, headings, lists, tables, links →
 * their text, bare URLs → their host), collapse whitespace and cap at ~300 characters on a sentence or word
 * boundary.
 */
export function stripForSpeech(text: string, max: number = SPEECH_MAX_CHARS): string {
  let s = text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/<[^>]{1,200}>/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/(?:www\.)?([^\s/?#)]+)[^\s)]*/gi, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+•]\s+/gm, '')
    // A number is a list marker only in a reply of several lines: "4. Anything else?" is an answer.
    .replace(/^\s*\d+[.)][ \t]+/gm, (m) => (text.trim().includes('\n') ? '' : m))
    // Even spacing only: in "July 4 *2026*" the star is emphasis.
    .replace(/(\d)( ?)\*\2(?=\d)/g, '$1 times ')
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, ' ')
    .replace(/\|/g, ', ')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?;:]|$)/g, '$1$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/[*_~#]+/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentenceEnd >= max * 0.4) s = cut.slice(0, sentenceEnd + 1);
  else {
    const sp = cut.lastIndexOf(' ');
    s = (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, '') + '…';
  }
  return s;
}

export interface SpeakHandle {
  done: Promise<void>;
  cancel(): void;
}

export interface Speaker {
  speak(text: string): SpeakHandle;
}

export type Chime = 'wake' | 'done';

export interface Chimes {
  play(c: Chime): void;
}

const SOUNDS: Record<Chime, string> = {
  wake: '/System/Library/Sounds/Tink.aiff',
  done: '/System/Library/Sounds/Pop.aiff',
};

/** `afplay` with the macOS system sounds; fire-and-forget, silent when unavailable. */
export class AfplayChimes implements Chimes {
  play(c: Chime): void {
    execFile('afplay', [SOUNDS[c]], { timeout: 5000 }, () => {});
  }
}

export const silentSpeaker: Speaker = { speak: () => ({ done: Promise.resolve(), cancel: () => {} }) };
export const silentChimes: Chimes = { play: () => {} };
