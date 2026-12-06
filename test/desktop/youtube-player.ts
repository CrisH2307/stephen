/**
 * A fake YouTube player for play_media tests. It has one button (e7): "Play (k)" while paused, "Pause (k)" while
 * playing; clicking it or pressing `k` toggles, like the real player (checked in headless Chrome, 2026-12-01).
 */
import type { Page } from 'puppeteer-core';
import { HubError } from '../../src/errors.js';
import { element } from '../server/fakes.js';
import type { setupDesktop } from './fakes.js';

type Setup = Awaited<ReturnType<typeof setupDesktop>>;
export type PlayerState = 'playing' | 'paused' | 'none' | 'replay' | 'gone';

export interface PlayerOpts {
  /** The first N clicks on the button do nothing (the player was not ready). */
  ignoreClicks?: number;
  /** After two paused readings the video starts by itself, right after the next page action, as this state. */
  autostart?: 'playing' | 'replay' | 'gone';
  /** Wait this long before answering the first Play search (a slow page). */
  slowFirstReadMs?: number;
  frameUrl?: string;
}

export function youtubePlayer(h: Setup, start: PlayerState, opts: PlayerOpts = {}) {
  const p = { state: start, clicks: 0, keys: [] as string[], pausedReads: 0, ignore: opts.ignoreClicks ?? 0, slow: opts.slowFirstReadMs ?? 0 };
  const frameUrl = opts.frameUrl ?? 'https://www.youtube.com/watch?v=BxuY9FET9Y4';
  const nameOf = () => (p.state === 'playing' ? 'Pause (k)' : p.state === 'replay' ? 'Replay' : 'Play (k)');
  const autostart = () => {
    if (opts.autostart && p.state === 'paused' && p.pausedReads >= 2) p.state = opts.autostart;
  };
  const toggle = () => {
    if (p.state === 'playing') p.state = 'paused';
    else if (p.state === 'paused') p.state = 'playing';
  };
  h.engine.find.mockImplementation(async (_page: Page, tab: string, query: string) => {
    if (query === 'pause') return p.state === 'playing' ? [{ ref: `${tab}:e7`, role: 'button', name: 'Pause (k)', context: '' }] : [];
    if (query !== 'play') return [];
    if (p.slow) {
      const ms = p.slow;
      p.slow = 0;
      await new Promise((r) => setTimeout(r, ms));
    }
    if (p.state === 'replay') return [{ ref: `${tab}:e7`, role: 'button', name: 'Replay', context: '' }];
    if (p.state !== 'paused') return [];
    p.pausedReads++;
    return [
      { ref: `${tab}:e3`, role: 'link', name: 'Play all', context: '' },
      { ref: `${tab}:e7`, role: 'button', name: 'Play (k)', context: '' },
    ];
  });
  h.engine.describe.mockImplementation(async (_p: Page, ref: string) => {
    if (p.state === 'gone') throw new HubError('STALE_REF', `${ref} is gone`);
    const el = element(ref, { role: 'button', name: nameOf(), text: null, frameUrl });
    autostart();
    return el;
  });
  h.engine.describeFocused.mockImplementation(async () => {
    autostart();
    return null;
  });
  h.engine.pressKey.mockImplementation(async (_p: Page, key: string) => {
    p.keys.push(key);
    if (key === 'k') toggle();
  });
  h.engine.click.mockImplementation(async (_p: Page, ref: string) => {
    if (!ref.endsWith(':e7')) return;
    p.clicks++;
    if (p.ignore > 0) p.ignore--;
    else toggle();
  });
  return p;
}
