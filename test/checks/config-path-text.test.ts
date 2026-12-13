/**
 * Config path text (#709): a message never names a fixed config file. The file Stephen reads can be moved
 * ($STEPHEN_CONFIG, $STEPHEN_HOME, their old names, the legacy ~/.browser-hub), so a message builds the path with
 * configFileDisplay() from src/config.ts. This fails when a fixed path text is added under src/.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const FIXED_PATH = /\.(?:stephen|browser-hub)\/config\.json/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  });
}

export function fixedPathLines(text: string): number[] {
  return text.split('\n').flatMap((line, i) => (FIXED_PATH.test(line) ? [i + 1] : []));
}

describe('config path text', () => {
  it('finds a fixed config path, new name or old', () => {
    expect(fixedPathLines('ok\nset it in ~/.stephen/config.json\nor ~/.browser-hub/config.json')).toEqual([2, 3]);
    expect(fixedPathLines('set it in ${configFileDisplay()} or config.json')).toEqual([]);
  });

  it('no file under src/ names a fixed config path', () => {
    const hits = sourceFiles(join(ROOT, 'src')).flatMap((file) =>
      fixedPathLines(readFileSync(file, 'utf8')).map((line) => `${relative(ROOT, file)}:${line}`),
    );
    expect(hits, 'build the path with configFileDisplay() from src/config.ts').toEqual([]);
  });
});
