import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(new URL(`../../helper/${f}`, import.meta.url), 'utf8');

describe('#572 plain failure words', () => {
  const control = read('StephenControl.swift');
  const onboarding = read('OnboardingSheet.swift');

  it('appRequestOnce fails only with named plain sentences', () => {
    const fn = control.match(/func appRequestOnce\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).not.toBe('');
    expect(fn).not.toMatch(/localError: [^,]*"/);
    for (const name of ['REQUEST_ENCODE_FAILED', 'REQUEST_SEND_FAILED', 'REQUEST_TIMED_OUT', 'REQUEST_CONNECTION_CLOSED']) {
      expect(fn).toContain(name);
      const text = control.match(new RegExp(`^let ${name} = "(.*)"$`, 'm'))?.[1] ?? '';
      expect(text).toMatch(/^[A-Z].*\. Try again\.$/);
    }
  });

  it('the raw words are gone from both files, and the voice download says Try again', () => {
    for (const src of [control, onboarding]) expect(src).not.toMatch(/"timed out"|could not send the request|"Retry"|press Retry/);
    expect(onboarding).toContain('"failed" ? "Try again" : "Download"');
    expect(onboarding).toContain('then press Try again.');
  });
});

describe('#584 AppClient connection failures', () => {
  const client = read('AppClient.swift');
  const control = read('StephenControl.swift');

  it('request() fails only with named plain sentences', () => {
    const fn = client.match(/func request\([\s\S]*?\n  \}/)?.[0] ?? '';
    expect(fn).not.toBe('');
    expect(fn).not.toMatch(/localError: [^,]*"/);
    expect(client).not.toMatch(/localError: "/);
    for (const name of ['REQUEST_ENCODE_FAILED', 'REQUEST_SEND_FAILED', 'REQUEST_TIMED_OUT', 'REQUEST_TOO_LARGE']) {
      expect(fn).toContain(name);
      const text = (client + control).match(new RegExp(`^let ${name} = "(.*)"$`, 'm'))?.[1] ?? '';
      expect(text).toMatch(/^[A-Z].*\. Try .*\.$/);
    }
  });

  it('the lost-answer check compares the named sentences, not raw words', () => {
    expect(client).toContain('msg.message == REQUEST_TIMED_OUT || msg.message == REQUEST_SEND_FAILED');
    expect(client).not.toMatch(/"timed out"|"not connected"/);
  });
});

describe('#659 one word list for the listener state', () => {
  const core = read('Core.swift');
  const labelFn = core.match(/enum UIState[\s\S]*?var label: String \{([\s\S]*?)\n  \}/)?.[1] ?? '';
  const stateWords = Object.fromEntries([...labelFn.matchAll(/case \.(\w+): return (\w+|"[^"]+")/g)].map((m) => [m[1], m[2]]));
  const words = Object.fromEntries([...core.matchAll(/^let (WORD_\w+) = "([^"]+)"$/gm)].map((m) => [m[1], m[2]]));
  const resolve = (v: string) => (v.startsWith('"') ? v.slice(1, -1) : words[v]);

  it('every menu bar state gives one word', () => {
    const table = Object.fromEntries(Object.entries(stateWords).map(([k, v]) => [k, resolve(String(v))]));
    expect(table).toEqual({ idle: 'Not listening', listening: 'Ready', recording: 'Recording', working: 'Working', speaking: 'Speaking', micOff: 'Microphone off' });
  });

  it('#799: the window reads the microphone from every state push', () => {
    expect(read('AppClient.swift')).toMatch(/case "state":\s*if let s = msg\.state \{\s*assign\(\\\.state, s\)\s*assign\(\\\.listening, micOnAfter\(s, was: listening\)\)/);
  });

  it('the sidebar and the window use the same word when no listener runs', () => {
    const side = read('MainWindow.swift').match(/func listenerWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(side).toContain('case (_, .stopped): return (WORD_NOT_LISTENING, .idle)');
    expect(side).toContain('listening ? (WORD_READY, .ok)');
    expect(read('AppWindow.swift')).toContain('case .stopped: return WORD_NOT_LISTENING');
  });

  it('a running listener with a connecting or down link still says Connecting and Offline', () => {
    const side = read('MainWindow.swift').match(/func listenerWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(side).toContain('case (.connecting, .running): return ("Connecting", .warn)');
    expect(side).toContain('case (.offline, .running): return ("Offline", .bad)');
    const win = read('AppWindow.swift');
    expect(win).toContain('case .running: return "Can\'t reach Stephen"');
    expect(win).toContain('"Connecting to Stephen…"');
  });

  it('the Ask box uses the sidebar word list off the link, fed the live listener status (#656 step 3)', () => {
    const box = read('AskBox.swift');
    const word = box.match(/func askBoxStateWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(word).toContain('if connection != .online { return listenerWord(connection: connection, listening: listening, listener: listener) }');
    expect(word).not.toMatch(/"Offline"|"Connecting"/);
    expect(box).toContain('listener: control.listener)');
    expect(box).toMatch(/@ObservedObject var control: StephenControl/);
    expect(read('main.swift')).toContain('AskBoxController(model: model, control: stephenControl)');
    expect(box).toContain('control.listener == .stopped ? "\\(WORD_NOT_LISTENING)." : control.listener == .starting ? "Stephen is starting…" : "Can\'t reach Stephen."');
    expect(box).not.toContain("can't tell stopped from unreachable");
  });

  it('Idle, Stopped, Listening and "Stephen is not running" are gone from the three surfaces', () => {
    const shown = [labelFn, read('MainWindow.swift').match(/func listenerWord\([^)]*\)[^{]*\{([\s\S]*?)\n\}/)?.[1] ?? '', read('AppWindow.swift').match(/private var title: String \{([\s\S]*?)\n  \}/)?.[1] ?? ''].join('\n');
    expect(shown).not.toMatch(/"Idle"|"Stopped"|"Listening"|Stephen is not running/);
  });
});

describe('#656 the helper looks by itself', () => {
  const main = read('main.swift');

  it('the 2 s watchdog and a dropped link both look at app.sock', () => {
    const dog = main.match(/watchdog\.setEventHandler \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(dog).toContain('statusMenu?.look()');
    expect(main).toMatch(/core\.onUIState = \{[^\n]*if s == \.idle \{ stephenControl\.refresh\(\) \}/);
    expect(main).toMatch(/func look\(\) \{\s*control\.refresh\(\)\s*render\(\)/);
  });

  it('the words beside the icon come from the notice, and the gave-up line is not shown twice', () => {
    // A problem or a missing permission is the line shown, so the mark beside the icon stays its "!".
    expect(main).toContain('button.title = problem != nil || !granted ? "!" : look.notice != nil ? WORD_NOT_LISTENING : ""');
    expect(main).toContain('gaveUpItem.isHidden = !control.gaveUp || header.title.hasSuffix(LISTEN_GAVE_UP)');
  });
});

describe('#148 the Memory inspector reads the same in Graph and List', () => {
  const inspector = read('MemoryPage.swift').match(/private var inspector: some View \{([\s\S]*?)\n  \}\n/)?.[1] ?? '';

  it('with nothing selected it asks for an item, and never names the graph', () => {
    expect(inspector).toContain('Text(verbatim: "Choose an item to see where it came from.")');
    expect(inspector).not.toMatch(/"[^"\n]*\bgraph\b[^"\n]*"/i);
  });
});

describe('#142 plain words in setup and Settings', () => {
  const sheet = read('OnboardingSheet.swift');

  it('a setup line never names a command; the command sits in its own box with Copy', () => {
    const lines = [...sheet.matchAll(/^ *(?:case "\w+"|default): return "(.*)"$/gm)].map((m) => m[1] ?? '');
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) expect(line).not.toMatch(/\bstephen [a-z]+|type claude|config\.json/);
    for (const [when, cmd] of [
      ['claude == "signed_out"', 'claude'],
      ['claude == "no_launch_info"', 'stephen install-helper'],
      ['progress?.event == "failed" && progress?.reason == "config"', 'stephen doctor'],
    ]) expect(sheet).toContain(`if ${when} { command("${cmd}") }`);
    expect(lines.filter((l) => l.includes('paste the command below'))).toHaveLength(3);
  });

  it('Copied shows only on the command that was copied', () => {
    expect(sheet).toContain('QuietButton(copied == text ? "Copied" : "Copy")');
    expect(sheet).toContain('copied = text');
  });

  it('waiting lines end in one ellipsis character, not three dots', () => {
    for (const f of ['OnboardingSheet.swift', 'JobsPage.swift', 'MemoryPage.swift']) expect(read(f), f).not.toMatch(/"[^"\n]*\.\.\."/);
  });
});
