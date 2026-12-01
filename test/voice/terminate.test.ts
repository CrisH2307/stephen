import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { terminateNow } from '../../src/voice/index.js';

describe('terminateNow (R6: SIGTERM and SIGHUP kill Claude, then exit)', () => {
  it('SIGTERM kills Claude once, then exits with 143', () => {
    const calls: string[] = [];
    terminateNow('SIGTERM', () => calls.push('kill'), (code) => calls.push(`exit:${code}`));
    expect(calls).toEqual(['kill', 'exit:143']);
  });

  it('SIGHUP kills Claude once, then exits with 129', () => {
    const calls: string[] = [];
    terminateNow('SIGHUP', () => calls.push('kill'), (code) => calls.push(`exit:${code}`));
    expect(calls).toEqual(['kill', 'exit:129']);
  });
});

// The handlers only help if runListen registers them and removes them again.
describe('runListen wiring for SIGTERM and SIGHUP', () => {
  const source = readFileSync(join(import.meta.dirname, '../../src/voice/index.ts'), 'utf8');

  it('registers both handlers', () => {
    expect(source).toContain("process.on('SIGTERM', onSigterm)");
    expect(source).toContain("process.on('SIGHUP', onSighup)");
  });

  it('removes both handlers in the finally block', () => {
    expect(source).toMatch(/process\.off\('SIGTERM', onSigterm\)/);
    expect(source).toMatch(/process\.off\('SIGHUP', onSighup\)/);
  });
});
