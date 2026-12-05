import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(new URL(`../../helper/${f}`, import.meta.url), 'utf8');

describe('#572 plain failure words', () => {
  const control = read('StephenControl.swift');
  const onboarding = read('OnboardingSheet.swift');

  it('appRequestOnce fails only with named plain sentences', () => {
    const fn = control.match(/func appRequestOnce\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).not.toBe('');
    expect(fn).not.toMatch(/localError: [^,]*"/);
    for (const name of ['REQUEST_ENCODE_FAILED', 'REQUEST_SEND_FAILED', 'REQUEST_TIMED_OUT', 'REQUEST_CONNECTION_CLOSED']) {
      expect(fn).toContain(name);
      const text = control.match(new RegExp(`^let ${name} = "(.*)"$`, 'm'))?.[1] ?? '';
      expect(text).toMatch(/^[A-Z].*\. Try again\.$/);
    }
  });

  it('the raw words are gone from both files, and the voice download says Try again', () => {
    for (const src of [control, onboarding]) expect(src).not.toMatch(/"timed out"|could not send the request|"Retry"|press Retry/);
    expect(onboarding).toContain('"failed" ? "Try again" : "Download"');
    expect(onboarding).toContain('then press Try again.');
  });
});

describe('#584 AppClient connection failures', () => {
  const client = read('AppClient.swift');
  const control = read('StephenControl.swift');

  it('request() fails only with named plain sentences', () => {
    const fn = client.match(/func request\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(fn).not.toBe('');
    expect(fn).not.toMatch(/localError: [^,]*"/);
    expect(client).not.toMatch(/localError: "/);
    for (const name of ['REQUEST_ENCODE_FAILED', 'REQUEST_SEND_FAILED', 'REQUEST_TIMED_OUT', 'REQUEST_TOO_LARGE']) {
      expect(fn).toContain(name);
      const text = (client + control).match(new RegExp(`^let ${name} = "(.*)"$`, 'm'))?.[1] ?? '';
      expect(text).toMatch(/^[A-Z].*\. Try .*\.$/);
    }
  });

  it('the lost-answer check compares the named sentences, not raw words', () => {
    expect(client).toContain('msg.message == REQUEST_TIMED_OUT || msg.message == REQUEST_SEND_FAILED');
    expect(client).not.toMatch(/"timed out"|"not connected"/);
  });
});
