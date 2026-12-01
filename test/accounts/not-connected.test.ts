import { describe, expect, it } from 'vitest';
import { notConnected } from '../../src/accounts/result.js';

describe('notConnected', () => {
  it('starts with the what, carries the how after "If they ask how: ", and ends with "Do not <instead> instead."', () => {
    const text = notConnected('Canvas is not connected yet.', 'they put CANVAS_API=<token> in the .env file.', 'try the Canvas website');
    expect(text.startsWith('Canvas is not connected yet.')).toBe(true);
    expect(text).toContain('If they ask how: they put CANVAS_API=<token> in the .env file.');
    expect(text.endsWith('Do not try the Canvas website instead.')).toBe(true);
  });
});
