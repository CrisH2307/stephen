import { describe, expect, it } from 'vitest';
import { phoneAccountRow } from '../../src/app/accounts-status.js';

describe('Accounts tab: the phone link row', () => {
  it('on / off / not signed in, with the sign-in date and the next step; never a secret', () => {
    expect(phoneAccountRow({ on: true, loggedIn: true, expiresAt: '2026-12-01T12:00:00Z' })).toEqual({
      id: 'phone', name: 'Phone link', state: 'connected', source: null, detail: 'On · Signed in until 2026-12-01',
      hint: 'Turn it on with: stephen phone on (Ctrl-C or stephen phone off ends it)',
    });
    expect(phoneAccountRow({ on: false, loggedIn: true, expiresAt: null })).toMatchObject({ state: 'off', detail: 'Off · Signed in' });
    expect(phoneAccountRow({ on: false, loggedIn: false, expiresAt: null })).toMatchObject({ state: 'not_set', detail: 'Off · Not signed in', hint: expect.stringMatching(/stephen phone login/) });
  });

  it('the date is the local day, not the day written in the time; an unreadable time shows no date', () => {
    const detail = (expiresAt: string) => phoneAccountRow({ on: true, loggedIn: true, expiresAt }).detail;
    // Written as Dec 2, but it is Dec 1, 13:00 UTC: Dec 1 in Toronto and on a UTC machine alike.
    expect(detail('2026-12-02T03:00:00+14:00')).toBe('On · Signed in until 2026-12-01');
    expect(detail('soon')).toBe('On · Signed in');
  });
});
