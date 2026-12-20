/**
 * Who may choose a browser's profile mode.
 *
 * The profile is the person's choice. The real profile holds their logins, so the model (which may be
 * prompt-injected by a web page) must never escalate to it; and moving off the profile they chose to the
 * not signed-in agent profile is theirs to decide too (#778, owner decision 2026-12-20). Rules for browser_connect:
 *   - the model may connect in the mode configured in config.json without asking;
 *   - asking for 'real' when the config says 'agent' is refused: only the user can change the config;
 *   - when the config says 'real', SWITCHING a connected browser from 'agent' to 'real', or moving to 'agent',
 *     needs the human's approval (a plain connect in the configured mode does not: that is exactly what other
 *     tools do lazily);
 *   - attach-only Zen (`zen.launch: "never"`): only the configured mode; a "downgrade" to agent would
 *     start a separate Zen window, which attach-only never does.
 */
import { configFileDisplay } from '../config.js';
import { ZEN_ATTACH_ONLY_LABEL } from '../drivers/zen.js';
import type { BrowserName, BrowserStatus, ProfileMode } from '../types.js';

export type ConnectDecision =
  | { verdict: 'connect'; mode: ProfileMode; confirm: false }
  | { verdict: 'confirm'; mode: ProfileMode; confirm: true; from: ProfileMode }
  | { verdict: 'refuse'; message: string };

const NICE: Record<BrowserName, string> = { chrome: 'Chrome', zen: 'Zen' };

export function decideConnect(
  browser: BrowserName,
  configured: ProfileMode,
  requested: ProfileMode | undefined,
  current: Pick<BrowserStatus, 'connected' | 'mode'>,
  opts: { attachOnly?: boolean } = {},
): ConnectDecision {
  const mode = requested ?? configured;
  if (opts.attachOnly && mode !== configured) {
    return {
      verdict: 'refuse',
      message:
        `Refused: ${NICE[browser]} is ${ZEN_ATTACH_ONLY_LABEL}. Stephen only uses the ${NICE[browser]} the user opened for Stephen ` +
        `(the configured ${configured} profile) and never starts a separate ${NICE[browser]} window. Connect without "mode" and work in the ` +
        `user's ${NICE[browser]} (tab_open opens a new tab there), or use Chrome. Do not edit ${configFileDisplay()} yourself.`,
    };
  }
  if (mode === 'agent') {
    if (configured === 'agent' || (current.connected && current.mode === 'agent')) return { verdict: 'connect', mode, confirm: false };
    return { verdict: 'confirm', mode: 'agent', confirm: true, from: 'real' };
  }
  if (configured !== 'real') {
    return {
      verdict: 'refuse',
      message:
        `Refused: ${browser} is configured to use the separate Stephen (agent) profile, and Stephen never switches to ` +
        `the user's real ${NICE[browser]} profile on Claude's request. Tell the user: if they want Stephen to use their everyday ` +
        `${NICE[browser]} profile, they can set "${browser}": {"mode": "real"} in ${configFileDisplay()} themselves and restart Claude Code. ` +
        `Do not edit that file yourself.`,
    };
  }
  if (current.connected && current.mode !== null && current.mode !== 'real') {
    return { verdict: 'confirm', mode: 'real', confirm: true, from: current.mode };
  }
  return { verdict: 'connect', mode: 'real', confirm: false };
}

export function switchPrompt(browser: BrowserName, intent: string | undefined, to: ProfileMode = 'real'): { title: string; body: string } {
  const claude = intent ? [`Claude says (unverified): ${intent.replace(/\s+/g, ' ').slice(0, 300)}`] : [];
  if (to === 'agent') {
    const what = browser === 'zen' ? 'Stephen will start its own separate Zen window.' : 'Stephen will open its own separate Chrome.';
    return {
      title: `Stephen wants to use its own ${NICE[browser]} profile, where you are not signed in`,
      body: [
        `${what} It has none of your logins, cookies or history, so sites will not know you.`,
        `Only allow this if you want Stephen to work outside your everyday ${NICE[browser]}.`,
        ...claude,
      ].join('\n'),
    };
  }
  const what =
    browser === 'zen'
      ? 'Zen will be relaunched on your everyday profile with remote control enabled (Zen must be quit first).'
      : 'Stephen will attach to your everyday Chrome (Chrome may ask you to click Allow).';
  return {
    title: `Stephen wants to use your everyday ${NICE[browser]} profile, where you are signed in`,
    body: [
      `Your real ${NICE[browser]} profile has your logins, cookies and history. ${what}`,
      'Only allow this if you asked Stephen to work in your everyday browser.',
      ...claude,
    ].join('\n'),
  };
}
