/**
 * The question card after the ⌘K palette closes: Allow, Deny and Always allow wait the full 0.75 s again, so the second
 * click of a double click that closed the palette cannot answer. On a Mac the real buttons get real clicks in a window
 * that is off every screen; the source checks also run on Linux.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';

const read = (f: string): string => readFileSync(join(helperSourceDir(), f), 'utf8');

const HARNESS = String.raw`
import AppKit
import SwiftUI

func run(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
func check(_ ok: Bool, _ what: String) { if !ok { print("FAILED: " + what) } }
NSApplication.shared.setActivationPolicy(.prohibited)
let model = AppModel(socketPath: "/nonexistent/app.sock", log: { _ in })
final class Shown: ObservableObject { @Published var id = "a" }
let shown = Shown()
let nav = WindowNav()  // the real one: it counts the closes
var hits: [String] = []
let offer = [RememberPair(host: "example.com", rule: "high-risk-click")]
struct Buttons: View {
  @ObservedObject var shown: Shown
  @ObservedObject var palette = nav
  var body: some View {
    ConfirmButtons(
      question: PendingConfirm(id: shown.id, title: "t", body: "", rememberable: offer), waiting: 1,
      answer: { hits.append($0 ? "allow" : "deny") }, always: { hits.append("always") }
    ).environment(\.paletteOpen, palette.paletteOpen).environment(\.paletteCloses, palette.paletteCloses).stephenThemedBySettings()
  }
}
struct Card: View {
  @ObservedObject var palette = nav
  var body: some View { ChatThreadView(model: model).environment(\.paletteOpen, palette.paletteOpen).environment(\.paletteCloses, palette.paletteCloses).stephenThemedBySettings() }
}
func window<V: View>(_ v: V) -> NSWindow {
  let size = NSSize(width: 328, height: 340)
  let w = NSWindow(
    contentRect: NSRect(origin: NSPoint(x: -30000, y: -30000), size: size), styleMask: [.titled], backing: .buffered, defer: false)
  w.isReleasedWhenClosed = false
  w.contentView = NSHostingView(rootView: v.frame(width: size.width, height: size.height))
  w.orderBack(nil)
  return w
}
/** What the click answered, or nil. */
func click(_ w: NSWindow, _ p: NSPoint) -> String? {
  hits = []
  for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
    w.sendEvent(NSEvent.mouseEvent(
      with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber,
      context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
  }
  run(0.02)
  return hits.first
}

let win = window(Buttons(shown: shown))
run(1.5)
var spot: [String: NSPoint] = [:]
// Few clicks: each one turns the run loop, and a slow Mac needs far longer for it.
for y in stride(from: 5.0, to: 335, by: 10) {
  for x in [140.0, 300.0] where spot.count < 3 {
    if let b = click(win, NSPoint(x: x, y: y)), spot[b] == nil { spot[b] = NSPoint(x: x, y: y) }
  }
}
guard spot.count == 3, let allow = spot["allow"] else { print("FAILED: found only \(spot.keys)"); exit(1) }
/** Draws the next frame now, so the click after it meets that frame and the run loop never turned. */
func draw() { run(0.02) }  // a turn of the run loop: displayIfNeeded alone may not redraw on an older macOS
func allOff(_ when: String) { for (b, p) in spot { check(click(win, p) == nil, "\(b) worked " + when) } }

nav.paletteOpen = true; run(0.05); allOff("just after the palette opened")
run(1); allOff("behind the open palette")
nav.paletteOpen = false; draw()
let closed = Date()
check(click(win, allow) == nil, "Allow was live in the first frame after the palette closed")
allOff("right after the palette closed")
// Counted from the close and one click only, so slow clicks cannot use up the 0.75 s.
RunLoop.main.run(until: closed.addingTimeInterval(0.45))
check(click(win, allow) == nil, "Allow worked before the full wait was over")
run(1.2)
for (b, p) in spot { check(click(win, p) == b, "\(b) did not work after the wait") }

// Opened during the first wait: neither the time before it nor the time behind it counts.
shown.id = "b"; run(0.4)
nav.paletteOpen = true; run(0.5)
nav.paletteOpen = false; run(0.3); allOff("too soon after a palette that opened during the wait")
run(1.2)
check(click(win, allow) == "allow", "Allow did not work after that wait")

for open in [true, false] { nav.paletteOpen = open; draw() }
allOff("after a very fast open and close")
run(1.2)
check(click(win, allow) == "allow", "Allow did not work after the wait that follows a fast open and close")
nav.paletteOpen = true; nav.paletteOpen = false; draw()
allOff("after an open and close in one screen update")

// The whole card: Esc still denies at once.
let card = window(Card())
model.confirms = [PendingConfirm(id: "c", title: "t", body: "facts", rememberable: offer)]
run(1.2)
nav.paletteOpen = true; run(0.3)
nav.paletteOpen = false; run(0.05)
_ = card.performKeyEquivalent(with: NSEvent.keyEvent(
  with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: card.windowNumber,
  context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53)!)
run(0.02)
check(model.confirms.isEmpty, "Esc did not deny at once after the palette closed")
print("done")
`;

describe('the question card after the palette closes', () => {
  it.runIf(process.platform === 'darwin')('real clicks: a full wait again for every button, and Esc still denies at once', () => {
    const work = mkdtempSync(join(tmpdir(), 'palette-wait-'));
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'palette-wait');
      writeFileSync(main, HARNESS);
      const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(helperSourceDir(), f));
      const c = spawnSync(process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc', ['-swift-version', '5', '-o', bin, ...sources, main, ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])], { encoding: 'utf8', timeout: 600_000 });
      expect(c.stderr + c.stdout).not.toMatch(/error:/);
      const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 60_000 });
      expect(r.error).toBeUndefined(); // a timeout, which else reads as empty output
      expect(r.stdout.trim()).toBe('done');
      expect(r.status).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);

  it('the wait starts again on every close, and the palette has one way to close', () => {
    const buttons = read('AskBox.swift').match(/struct ConfirmButtons: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(buttons).toContain('let wait = "\\(paletteCloses) \\(question.id)"\n    let live = armed == wait\n');
    expect(buttons).toMatch(/\.task\(id: wait\) \{\n {6}armed = nil\n {6}try\? await Task\.sleep\(nanoseconds: 750_000_000\)\n {6}if !Task\.isCancelled \{ armed = wait \}/);
    const main = read('MainWindow.swift');
    expect(main).toContain('didSet { if oldValue && !paletteOpen { paletteCloses += 1 } }');
    expect(main).toContain('.environment(\\.paletteOpen, nav.paletteOpen)\n          .environment(\\.paletteCloses, nav.paletteCloses)\n');
    // Return, Esc, a click outside, a row and a page change all go through close().
    const swift = readdirSync(helperSourceDir(), { recursive: true }).map(String).filter((f) => f.endsWith('.swift'));
    const closes = swift.flatMap((f) => (read(f).match(/paletteOpen = false\b.*/g) ?? []).map((m) => `${f}: ${m}`));
    expect(closes.sort()).toEqual(['MainWindow.swift: paletteOpen = false {', 'Palette.swift: paletteOpen = false }']);
  });
});
