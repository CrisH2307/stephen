/**
 * Always allow (#547), [DEV REVIEW]: the page layer's cleaning of the list of submit controls. A wrong shape, a list
 * that is too long, or a label that is too long gives null, so the never check says no. Never an empty list by mistake.
 */
import { describe, expect, it } from 'vitest';
import { formButtons } from '../../src/page/index.js';

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'Send',
  text: 'Send',
  ariaLabel: null,
  title: null,
  nameAttr: null,
  idAttr: null,
  valueAttr: null,
  formAction: null,
  ...over,
});

describe('formButtons', () => {
  it('a good list comes back cleaned, with every field', () => {
    expect(formButtons([raw({ nameAttr: 'op', valueAttr: 'go', formAction: 'https://chatgpt.com/send' })])).toEqual([
      { name: 'Send', text: 'Send', ariaLabel: null, title: null, nameAttr: 'op', idAttr: null, valueAttr: 'go', formAction: 'https://chatgpt.com/send' },
    ]);
    expect(formButtons([])).toEqual([]);
  });

  it('invisible characters inside a word are removed, so the word can be seen', () => {
    expect(formButtons([raw({ text: 'De\u200Blete' })])?.[0]?.text).toBe('Delete');
  });

  it.each<[string, unknown]>([
    ['not an array', 'x'],
    ['null', null],
    ['nothing', undefined],
    ['an object that looks like a list', { 0: raw(), length: 1 }],
    ['13 entries', Array.from({ length: 13 }, () => raw())],
    ['an entry that is not an object', [raw(), 'Send']],
    ['a null entry', [null]],
    ['a number for the address', [raw({ formAction: 7 })]],
    ['an address that does not parse', [raw({ formAction: 'http://[' })]],
    ['a number for a label', [raw({ title: 7 })]],
    ['a number for the value', [raw({ valueAttr: 7 })]],
    ['a label of 201 characters', [raw({ text: 'x'.repeat(201) })]],
    ['a value of 201 characters', [raw({ valueAttr: 'x'.repeat(201) })]],
  ])('null for %s', (_name, v) => {
    expect(formButtons(v)).toBeNull();
  });

  it('12 entries and a label of exactly 200 characters are kept', () => {
    expect(formButtons(Array.from({ length: 12 }, () => raw()))).toHaveLength(12);
    expect(formButtons([raw({ title: 'x'.repeat(200) })])?.[0]?.title).toBe('x'.repeat(200));
  });
});
