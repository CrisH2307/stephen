import { defaultDesktopDeps, lockRefusal, LOCKED_LINE } from '../../src/desktop/system.js';

/**
 * A real server refuses tab_open on a locked Mac (#651), so tests that drive one skip while the owner's Mac is
 * locked. Only a known lock skips: an unknown state still runs and fails, so a CI runner that cannot read it shows.
 */
export const REAL_MAC_LOCKED = (await lockRefusal(defaultDesktopDeps()))?.line === LOCKED_LINE;
