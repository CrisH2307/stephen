/**
 * browser.set (issue #575): the browser Stephen uses when a command names none. Saved as config.json's top-level
 * defaultBrowser, which `stephen serve` reads when it starts, so a change applies from the next command.
 * Only the window's request reaches this: nothing Claude can reach imports src/app.
 */
import { updateConfigSection } from '../config-write.js';
import type { BrowserName } from '../types.js';

export const BROWSERS: readonly BrowserName[] = ['zen', 'chrome'];

export const isBrowser = (v: unknown): v is BrowserName => (BROWSERS as readonly unknown[]).includes(v);

export function writeDefaultBrowser(file: string, browser: BrowserName): void {
  updateConfigSection(file, 'defaultBrowser', () => browser);
}
