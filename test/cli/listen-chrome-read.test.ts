import { describe, expect, it } from 'vitest';
import { listenChromeReadLine } from '../../src/cli-main.js';

const port = { port: 9222, path: '/devtools/browser/x', wsEndpoint: 'ws://127.0.0.1:9222/devtools/browser/x' };
const chrome = (mode: 'real' | 'agent', defaultBrowser: 'chrome' | 'zen' = 'chrome') => ({ defaultBrowser, chrome: { mode, userDataDir: '/chrome-data' } });

describe('listen start: Chrome DevToolsActivePort read error line (#778)', () => {
  it('a refused read gives one line with the code and the shared advice', async () => {
    const line = await listenChromeReadLine(chrome('real'), async () => ({ port: null, readError: 'EPERM' }));
    expect(line).not.toBeNull();
    expect(line!.split('\n')).toHaveLength(1);
    expect(line).toMatch(/macOS refused the read \(EPERM\)\. Remote debugging may already be on/);
    expect(line).toContain('Full Disk Access, and switch on Stephen Helper');
  });

  it('another read error is named too', async () => {
    expect(await listenChromeReadLine(chrome('real'), async () => ({ port: null, readError: 'EISDIR' }))).toMatch(/The read failed \(EISDIR\)/);
  });

  it('a missing file gives no line', async () => {
    expect(await listenChromeReadLine(chrome('real'), async () => ({ port: null }))).toBeNull();
  });

  it('a good read gives no line', async () => {
    expect(await listenChromeReadLine(chrome('real'), async () => ({ port }))).toBeNull();
  });

  it('mode agent gives no line and does not read the file', async () => {
    let reads = 0;
    const read = async () => {
      reads++;
      return { port: null, readError: 'EPERM' };
    };
    expect(await listenChromeReadLine(chrome('agent'), read)).toBeNull();
    expect(reads).toBe(0);
  });

  it('default browser zen gives no line and does not read the file', async () => {
    let reads = 0;
    const read = async () => {
      reads++;
      return { port: null, readError: 'EPERM' };
    };
    expect(await listenChromeReadLine(chrome('real', 'zen'), read)).toBeNull();
    expect(reads).toBe(0);
  });

  it('a read that throws gives no line and never throws', async () => {
    await expect(
      listenChromeReadLine(chrome('real'), async () => {
        throw new Error('boom');
      }),
    ).resolves.toBeNull();
  });
});
