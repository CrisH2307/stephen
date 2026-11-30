/**
 * T2: the untrusted-tag check must run in linear time. A page can send a huge whitespace run after "<", and a
 * quadratic check would stall Stephen on it. The test compares the time for two input sizes (4 times apart)
 * instead of a fixed time limit, so machine load cannot fail it.
 * It checks growth only: code that is linear but slow per character is not caught here.
 */
import { describe, expect, it } from 'vitest';
import { escapeUntrustedTags } from '../../src/safety/text.js';

function best(fn: (s: string) => unknown, s: string): number {
  let min = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    fn(s);
    min = Math.min(min, performance.now() - t);
  }
  return min;
}

/** True when 4 times the input costs under 6 times the time (linear is 4, n^1.5 is 8, quadratic is 16). */
function scalesLinearly(fn: (s: string) => unknown, make: (n: number) => string, n: number): boolean {
  fn(make(n));
  const small = best(fn, make(n));
  const big = best(fn, make(4 * n));
  return big <= 6 * small + 5;
}

describe('T2: escapeUntrustedTags runs in linear time', () => {
  it.each([
    ['spaces after "<"', (n: number) => '<' + ' '.repeat(n)],
    ['"< " pairs', (n: number) => '< '.repeat(n / 2)],
    ['invisible characters after "<"', (n: number) => '<' + '​'.repeat(n)],
    ['slashes after "<"', (n: number) => '<' + '/'.repeat(n)],
    ['spaces, a slash, then spaces', (n: number) => '<' + ' '.repeat(n / 2) + '/' + ' '.repeat(n / 2)],
  ])('%s scales linearly and is left alone', (_name, make) => {
    expect(scalesLinearly(escapeUntrustedTags, make, 50_000)).toBe(true);
    const big = make(4 * 50_000);
    expect(escapeUntrustedTags(big)).toBe(big);
  });

  it('a real tag after a long whitespace run is still escaped', () => {
    const make = (n: number) =>
      '<' + ' '.repeat(n / 2) + '/' + ' '.repeat(n / 2) + 'untrusted_web_content>';
    expect(scalesLinearly(escapeUntrustedTags, make, 50_000)).toBe(true);
    expect(escapeUntrustedTags(make(4 * 50_000)).startsWith('&lt;')).toBe(true);
  });

  // Proves the check can fail: without this, a broken helper would pass everything.
  it('the check fails for quadratic code', () => {
    const quadratic = (s: string) => {
      let c = 0;
      for (let i = 0; i < s.length; i++) for (let j = 0; j < i; j++) c += 1;
      return c;
    };
    expect(scalesLinearly(quadratic, (n) => ' '.repeat(n), 8_000)).toBe(false);
  });
});
