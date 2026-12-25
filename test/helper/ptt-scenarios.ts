/** The push-to-talk scenarios that swift.int.test.ts runs against the real Swift code (`PushToTalk` in helper/Core.swift). */
export interface Mods {
  fn?: boolean;
  opt?: boolean;
  cmd?: boolean;
  ctrl?: boolean;
  shift?: boolean;
}

export type Step =
  | { flags: Mods }
  | { key: number; repeat?: boolean }
  | { keyup: number }
  | { interrupt: true }
  | { pressOver: true }
  /** Really waits, so keep it short. */
  | { wait: number };

export interface Scenario {
  name: string;
  steps: Step[];
  /** Expected event types, in order. */
  expect: ('ptt_down' | 'ptt_up' | 'esc')[];
}

/** Max hold used by the scenarios (the Swift harness is started with --max-hold-ms 400). */
export const SCENARIO_MAX_HOLD_MS = 400;

export const SCENARIOS: Scenario[] = [
  { name: 'Fn then Option, release Option', steps: [{ flags: { fn: true } }, { flags: { fn: true, opt: true } }, { flags: { fn: true } }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'Option then Fn, release Fn', steps: [{ flags: { opt: true } }, { flags: { fn: true, opt: true } }, { flags: { opt: true } }, { flags: {} }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'Fn alone or Option alone does nothing', steps: [{ flags: { fn: true } }, { flags: {} }, { flags: { opt: true } }, { flags: {} }], expect: [] },
  { name: 'Shift is allowed', steps: [{ flags: { fn: true, opt: true, shift: true } }, { flags: { shift: true } }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'Cmd held → ignored', steps: [{ flags: { cmd: true } }, { flags: { cmd: true, fn: true, opt: true } }, { flags: { cmd: true } }], expect: [] },
  { name: 'Ctrl held → ignored', steps: [{ flags: { ctrl: true, fn: true, opt: true } }, { flags: {} }], expect: [] },
  {
    name: 'Cmd added mid-press ends it; releasing Cmd does not restart it',
    steps: [{ flags: { fn: true, opt: true } }, { flags: { fn: true, opt: true, cmd: true } }, { flags: { fn: true, opt: true } }, { flags: { fn: true } }],
    expect: ['ptt_down', 'ptt_up'],
  },
  {
    name: 'after release of one key, pressing it again starts a new press',
    steps: [{ flags: { fn: true, opt: true } }, { flags: { fn: true } }, { flags: { fn: true, opt: true } }, { flags: {} }],
    expect: ['ptt_down', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
  {
    name: 'max hold sends ptt_up; still held does not restart until a key is released',
    steps: [{ flags: { fn: true, opt: true } }, { wait: SCENARIO_MAX_HOLD_MS + 250 }, { flags: { fn: true, opt: true, shift: true } }, { flags: { fn: true } }, { flags: { fn: true, opt: true } }, { flags: {} }],
    expect: ['ptt_down', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
  {
    name: 'tap disabled mid-press sends ptt_up and latches',
    steps: [{ flags: { fn: true, opt: true } }, { interrupt: true }, { flags: { fn: true, opt: true, shift: true } }, { flags: {} }],
    expect: ['ptt_down', 'ptt_up'],
  },
  {
    name: '#106: window press, listener cancels (press over), then F5 records on the first press',
    steps: [{ key: 96 }, { pressOver: true }, { key: 96 }, { keyup: 96 }],
    expect: ['ptt_down', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
  { name: '#106: press over while idle does nothing', steps: [{ pressOver: true }], expect: [] },
  { name: 'interrupt while idle does nothing', steps: [{ interrupt: true }], expect: [] },
  { name: 'Esc (53) is reported, auto-repeat and other keys are not', steps: [{ key: 53 }, { key: 53, repeat: true }, { key: 0 }, { key: 36 }], expect: ['esc'] },
  { name: 'Esc during a press', steps: [{ flags: { fn: true, opt: true } }, { key: 53 }, { flags: {} }], expect: ['ptt_down', 'esc', 'ptt_up'] },
  // Hold F5 to talk (kVK_F5 = 96).
  { name: 'F5 down/up is one press; auto-repeat ignored', steps: [{ key: 96 }, { key: 96, repeat: true }, { key: 96, repeat: true }, { keyup: 96 }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'Fn+F5 (function keys as media keys): releasing Fn first does not end it', steps: [{ flags: { fn: true } }, { key: 96 }, { flags: {} }, { keyup: 96 }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'F5 key-up with no press, other key-ups: nothing', steps: [{ keyup: 96 }, { keyup: 53 }, { keyup: 0 }], expect: [] },
  { name: 'F5 during a Fn+Option press does nothing extra', steps: [{ flags: { fn: true, opt: true } }, { key: 96 }, { keyup: 96 }, { flags: {} }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'F5 max hold sends ptt_up; repeats while still held do not restart', steps: [{ key: 96 }, { wait: SCENARIO_MAX_HOLD_MS + 250 }, { key: 96, repeat: true }, { keyup: 96 }], expect: ['ptt_down', 'ptt_up'] },
  { name: 'Esc during an F5 press', steps: [{ key: 96 }, { key: 53 }, { keyup: 96 }], expect: ['ptt_down', 'esc', 'ptt_up'] },
  // #86: the window's mic (Ask box, Home's Talk) starts a press through the same F5 key-down (main.swift box.ptt).
  {
    name: 'started from the app, then F5: the F5 release ends it, and the next F5 is a new press',
    steps: [{ key: 96 }, { key: 96 }, { keyup: 96 }, { key: 96 }, { keyup: 96 }],
    expect: ['ptt_down', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
  // Esc in the Ask box goes through the same Esc key-down (main.swift box.cancelTalk), so the press ends after esc
  // and Node cancels it (test/voice/ptt.test.ts: esc then ptt_up sends nothing).
  { name: 'started from the app, then Esc in the box: esc, then the press ends', steps: [{ key: 96 }, { key: 53 }], expect: ['ptt_down', 'esc', 'ptt_up'] },
  {
    name: 'started from the app, then Esc, then F5: Esc ends the press, so F5 is not swallowed',
    steps: [{ key: 96 }, { key: 53 }, { key: 96 }, { keyup: 96 }],
    expect: ['ptt_down', 'esc', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
  // #107: a click outside the Ask box while it listens calls cancelTalk (AskBox.close), the same Esc key-down: nothing is sent.
  { name: '#107: window press, then a click outside the box: esc, then the press ends', steps: [{ key: 96 }, { key: 53 }], expect: ['ptt_down', 'esc', 'ptt_up'] },
  {
    name: 'Esc during a Fn+Option press latches: still holding the keys does not restart it',
    steps: [{ flags: { fn: true, opt: true } }, { key: 53 }, { flags: { fn: true, opt: true, shift: true } }, { flags: {} }, { flags: { fn: true, opt: true } }, { flags: {} }],
    expect: ['ptt_down', 'esc', 'ptt_up', 'ptt_down', 'ptt_up'],
  },
];

/** The harness's stdin line for a step (the caller handles wait steps). */
export function harnessLine(step: Exclude<Step, { wait: number }>): string {
  if ('flags' in step) {
    const f = step.flags;
    return ['flags', f.fn && 'fn', f.opt && 'opt', f.cmd && 'cmd', f.ctrl && 'ctrl', f.shift && 'shift'].filter(Boolean).join(' ');
  }
  if ('key' in step) return `key ${step.key}${step.repeat ? ' repeat' : ''}`;
  if ('keyup' in step) return `keyup ${step.keyup}`;
  if ('pressOver' in step) return 'press_over';
  return 'interrupt';
}
