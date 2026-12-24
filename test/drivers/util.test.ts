import { describe, expect, it } from 'vitest';
import { errText } from '../../src/drivers/util.js';

const refused = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9222'), { code: 'ECONNREFUSED' });

describe('errText never says [object Object] (#809)', () => {
  it('reads an Error, with its code and cause', () => {
    expect(errText(new Error('boom'))).toBe('boom');
    const e = Object.assign(new Error('boom', { cause: new Error('why') }), { code: 'E1' });
    expect(errText(e)).toBe('E1 boom (why)');
  });

  it('reads an event object with a message', () => {
    expect(errText({ type: 'error', message: 'socket hang up' })).toBe('socket hang up');
  });

  it('prefers the inner error of an event object, with its code', () => {
    const want = 'ECONNREFUSED connect ECONNREFUSED 127.0.0.1:9222';
    expect(errText({ type: 'error', message: 'other', error: refused() })).toBe(want);
    expect(errText({ type: 'error', error: { message: 'inner' } })).toBe('inner');
    expect(errText({ type: 'error', error: 'inner string' })).toBe('inner string');
  });

  it('keeps a plain string and other primitives', () => {
    expect(errText('plain')).toBe('plain');
    expect(errText(42)).toBe('42');
  });

  it('says "unknown error" when there is nothing to read', () => {
    for (const e of [{}, { type: 'error' }, { message: '' }, { error: {} }, Object.create(null), new Error('')]) {
      expect(errText(e)).toBe('unknown error');
    }
  });
});
