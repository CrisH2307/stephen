/**
 * Always allow for the Send click (#547), [DEV REVIEW]: the page layer's check of the chat box the runtime reports.
 * A wrong shape or a label too long to keep whole gives null, so the never check says no.
 */
import { describe, expect, it } from 'vitest';
import { composerFacts } from '../../src/page/index.js';
import type { RtElementInfo } from '../../src/page/runtime.js';

const FRAME = 'https://gemini.google.com/app';
const info = (over: Partial<RtElementInfo> = {}): RtElementInfo => ({
  role: 'button', name: 'Send message', tag: 'button', inputType: null, autocomplete: null, nameAttr: null, idAttr: null,
  placeholder: null, labelText: null, ariaLabel: 'Send message', text: null, href: null, isEditable: false, isDisabled: false,
  isSubmit: false, inForm: false, formAction: null, formSummary: null, formSendButtons: null, secretHint: '', composer: null,
  ...over,
});
const box = (over: Partial<RtElementInfo> = {}) => info({ role: 'textbox', name: 'Prompt', tag: 'div', ariaLabel: 'Prompt', isEditable: true, ...over });
const withBox = (composer: unknown, button: Partial<RtElementInfo> = {}) => info({ ...button, composer: composer as RtElementInfo['composer'] });

describe('composerFacts', () => {
  it('a good report gives the box with its ref in the same frame and tab', () => {
    expect(composerFacts('z1:f2e7', withBox({ n: 4, tie: 'near', info: box() }), FRAME)).toMatchObject({
      tie: 'near',
      element: { ref: 'z1:f2e4', name: 'Prompt', isEditable: true, frameUrl: FRAME, composer: null },
    });
  });

  it.each([
    ['nothing', null],
    ['a string', 'z1:e4'],
    ['a number of zero', { n: 0, tie: 'near', info: box() }],
    ['a number that is not whole', { n: 4.5, tie: 'near', info: box() }],
    ['the button itself', { n: 7, tie: 'near', info: box() }],
    ['a wrong tie', { n: 4, tie: 'parent', info: box() }],
    ['no facts', { n: 4, tie: 'near' }],
    ['a box that is not editable', { n: 4, tie: 'near', info: box({ isEditable: false }) }],
    ['a box label too long', { n: 4, tie: 'near', info: box({ ariaLabel: 'x'.repeat(201) }) }],
  ])('%s gives null', (_why, composer) => {
    expect(composerFacts('z1:e7', withBox(composer), FRAME)).toBeNull();
  });

  it('a button label too long to keep whole gives null', () => {
    expect(composerFacts('z1:e7', withBox({ n: 4, tie: 'near', info: box() }, { ariaLabel: `Send ${'x'.repeat(240)}` }), FRAME)).toBeNull();
  });
});
