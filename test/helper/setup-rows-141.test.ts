/**
 * #141, step 5 of the setup sheet: Stephen, Zen and the accounts. On a Mac the row rules run and Start gets a real click
 * in a window that is off every screen; the source checks also run on Linux.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

const HARNESS = String.raw`
import AppKit
import SwiftUI

func check(_ ok: Bool, _ what: String) { if !ok { print("FAILED: " + what) } }
func run(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }

func stephen(_ c: AppConnectionState, _ l: ListenerStatus, mic: Bool = true, can: Bool = true) -> ConnectionRow {
  return setupStephenRow(connection: c, listening: mic, listener: l, canStart: can)
}
let up = stephen(.online, .running(fromApp: true))
check(up.on && up.word == "Ready" && up.button == nil, "Stephen on: \(up)")
let down = stephen(.offline, .stopped)
check(!down.on && down.word == "Not listening" && down.button == "Start", "Stephen stopped: \(down)")
let early = stephen(.offline, .stopped, can: false)
check(early.button == nil && early.why.contains("Finish steps 1 and 2 first."), "Start waits for steps 1 and 2: \(early)")
for l in [ListenerStatus.starting, .running(fromApp: false)] {
  let r = stephen(.connecting, l)
  check(!r.on && r.button == nil && (r.word == "Starting" || r.word == "Connecting"), "not known yet, no Start: \(r)")
}
let mute = stephen(.online, .running(fromApp: true), mic: false)
check(!mute.on && mute.word == "Microphone off" && mute.button == nil, "running with no microphone: \(mute)")
check(stephen(.online, .stopped).button == nil, "a listener that answers gets no Start")

let zenNew = setupZenRow(online: true, problem: nil, opening: false)
check(!zenNew.on && zenNew.word == "Not checked" && zenNew.button == "Open Zen for Stephen", "Zen not checked: \(zenNew)")
check(!zenNew.why.contains("you have open"), "a normal Zen window can't connect: \(zenNew)")
let zenOk = setupZenRow(online: true, problem: "", opening: false)
check(zenOk.on && zenOk.word == "Ready" && zenOk.button == nil, "Zen ready: \(zenOk)")
func answer(_ json: String) -> AppMessage { return try! JSONDecoder().decode(AppMessage.self, from: Data(json.utf8)) }
for (json, why) in [
  (#"{"type":"zen","ok":false,"message":"Quit Zen, then try again."}"#, "Quit Zen, then try again."),
  (#"{"type":"zen","ok":false}"#, ZEN_OPEN_FAILED),
  (#"{"type":"error","message":"\#(REQUEST_TIMED_OUT)"}"#, REQUEST_TIMED_OUT),
] {
  let bad = setupZenRow(online: true, problem: zenProblem(answer(json)), opening: false)
  check(!bad.on && bad.word == "Not ready" && bad.button != nil && bad.why.hasSuffix(" " + why), "Zen failed, with the reason: \(bad)")
}
let zenBad = setupZenRow(online: true, problem: ZEN_OPEN_FAILED, opening: false)
check(setupZenRow(online: true, problem: ZEN_OPEN_FAILED, opening: true).button == nil, "no second click while Zen opens")
let zenOff = setupZenRow(online: false, problem: "", opening: false)
check(!zenOff.on && zenOff.word == "Not checked" && zenOff.button == nil, "Zen while Stephen is off: \(zenOff)")

func acc(_ id: String, _ name: String, _ state: String) -> AccountRow {
  let row = ["id": id, "name": name, "state": state, "detail": "private-label", "hint": "HINT"]
  return try! JSONDecoder().decode(AccountRow.self, from: JSONEncoder().encode(row))
}
let weather = acc("weather", "Weather", "connected"), phone = acc("phone", "Phone link", "connected")
let some = setupAccountsRow(online: true, [acc("canvas", "Canvas", "connected"), weather, phone, acc("notion", "Notion", "not_set"), acc("calendar", "Calendar", "off"), acc("gmail:1", "Gmail", "not_set"), acc("gmail:2", "Gmail", "connected")], notice: nil)
check(some.on && some.word == "2 connected" && some.why.hasSuffix(" Connected: Canvas, Gmail. Not set up: Notion, Gmail. Turned off: Calendar. See Settings, Connected."), "one Gmail of two, and one turned off: \(some)")
let again = setupAccountsRow(online: true, [acc("notion", "Notion", "not_set"), acc("gmail:1", "Gmail", "sign_in_again")], notice: nil)
check(!again.on && again.why.hasSuffix(" Sign in again: Gmail. Not set up: Notion. See Settings, Connected."), "a refused sign-in is not called not set up: \(again)")
let two = setupAccountsRow(online: true, [acc("gmail:1", "Gmail", "connected"), acc("gmail:2", "Gmail", "connected"), acc("notion", "Notion", "off")], notice: nil)
check(two.word == "2 connected" && two.why.hasSuffix(" Connected: Gmail. Turned off: Notion."), "turned off on purpose is nothing left to do: \(two)")
let failed = setupAccountsRow(online: true, [acc("notion", "Notion", "connected")], notice: ACCOUNTS_FAILED)
check(!failed.on && failed.word == "Not checked" && failed.why.hasSuffix(" " + ACCOUNTS_FAILED), "a failed check says so and keeps no old answer: \(failed)")
for raw in [#"config.json "accounts": timeZone "Mars/Base" is not a known time zone"#, "could not read the accounts config"] {
  let broken = setupAccountsRow(online: true, [acc("notion", "Notion", "not_set")], notice: raw)
  check(!broken.on && broken.word == "Not checked" && broken.why == "Optional. So Stephen can read your mail, calendar and notes. " + ACCOUNTS_PART_BROKEN, "a broken accounts part in plain words, never the raw error: \(broken)")
}
check(!some.why.contains("private-label") && !some.why.contains("HINT") && !some.why.contains("Weather") && !some.why.contains("Phone"), "names of accounts only: \(some)")
let none = setupAccountsRow(online: true, [weather, acc("notion", "Notion", "not_set")], notice: nil)
check(!none.on && none.word == "None connected", "no accounts: \(none)")
check(!setupAccountsRow(online: true, [acc("notion", "Notion", "connected")], notice: nil).why.contains("Settings"), "all connected, nothing left to do")
for r in [setupAccountsRow(online: true, [], notice: nil), setupAccountsRow(online: false, [acc("notion", "Notion", "connected")], notice: nil)] {
  check(!r.on && r.word == "Not checked", "accounts not known yet: \(r)")
}
for r in [some, none, zenNew, zenBad, zenOff] { check(r.why.hasPrefix("Optional."), "says it is optional: \(r)") }

// The real step: showing it starts nothing, one click on Start starts once.
NSApplication.shared.setActivationPolicy(.prohibited)
let model = AppModel(socketPath: "/nonexistent/app.sock", log: { _ in })
let control = StephenControl(home: "/nonexistent", log: { _ in })
var starts = 0
let size = NSSize(width: 496, height: 260)
let win = NSWindow(contentRect: NSRect(origin: NSPoint(x: -30000, y: -30000), size: size), styleMask: [.titled], backing: .buffered, defer: false)
win.isReleasedWhenClosed = false
win.contentView = NSHostingView(rootView: VStack { ConnectionsSetupStep(model: model, control: control, canStart: true) { starts += 1 }; Spacer() }
  .frame(width: size.width, height: size.height).stephenThemedBySettings())
win.orderBack(nil)
run(1)
check(starts == 0, "showing the step started Stephen")
for y in stride(from: 250.0, to: 5, by: -10) where starts == 0 {
  for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
    win.sendEvent(NSEvent.mouseEvent(
      with: type, location: NSPoint(x: 455, y: y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: win.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
  }
  run(0.05)
}
check(starts == 1, "Start answers a click: \(starts)")
print("done")
`;

describe('#141: step 5 of the setup sheet', () => {
  it.runIf(process.platform === 'darwin')('each row state, and Start only on a click', () => {
    const work = mkdtempSync(join(tmpdir(), 'setup-rows-'));
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'rows');
      writeFileSync(main, HARNESS);
      const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(helperSourceDir(), f));
      const c = spawnSync(process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc', ['-swift-version', '5', '-o', bin, ...sources, main, ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])], { encoding: 'utf8', timeout: 600_000 });
      expect(c.stderr + c.stdout).not.toMatch(/error:/);
      const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 60_000 });
      expect(r.error).toBeUndefined();
      expect(r.stdout.trim()).toBe('done');
      expect(r.status).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);

  it('Zen opens from the button only, and the optional rows never hold up Continue', () => {
    const sheet = read('OnboardingSheet.swift');
    expect(sheet.match(/openZen\b/g)).toHaveLength(1);
    expect(sheet).toMatch(/row\(zenRow\) \{\n {8}openingZen = true\n {8}control\.openZen \{/);
    expect(sheet).toContain('if let b = r.button { QuietButton(b, action: press) }');
    expect(sheet).toContain('.onChange(of: model.connection) { if $0 != .online { zen = nil } }'); // a restart: nobody looked again
    expect(sheet).toContain('let done = stephen.on && zenRow.on && accounts.on');
    expect(sheet).toContain('systemName: done ? "checkmark.circle.fill" : "5.circle"');
    expect(sheet).toContain('private var ready: Bool { claude == "ok" && models == "ok" }');
  });

  it('VoiceOver reads each row once, and the accounts are read again when Stephen comes up', () => {
    const sheet = read('OnboardingSheet.swift');
    const step = sheet.match(/struct ConnectionsSetupStep: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(step).toContain('.accessibilityElement(children: .combine)');
    expect(step.match(/\.accessibilityHidden\(true\)/g)).toHaveLength(2);
    expect(sheet).toContain('.onChange(of: model.connection) { if $0 == .online { model.refreshAccounts() } }');
    expect(sheet).toContain('if model.connection == .online { model.refreshAccounts() }');
  });
});
