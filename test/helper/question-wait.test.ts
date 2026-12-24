/**
 * #139 and #145, the question card: the words during the 0.75 s wait, the wait and the scroll start again when they
 * should, and VoiceOver hears each question once. On a Mac the real thread view gets real clicks in a window that is
 * off every screen; the source checks also run on Linux.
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

func run(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
func check(_ ok: Bool, _ what: String) { if !ok { print("FAILED: " + what) } }
NSApplication.shared.setActivationPolicy(.prohibited)
let model = AppModel(socketPath: "/nonexistent/app.sock", log: { _ in })
let size = NSSize(width: 328, height: 340)
let host = NSHostingView(rootView: ChatThreadView(model: model).stephenThemedBySettings().frame(width: size.width, height: size.height))
let win = NSWindow(
  contentRect: NSRect(origin: NSPoint(x: -30000, y: -30000), size: size), styleMask: [.titled, .closable], backing: .buffered, defer: false)
win.isReleasedWhenClosed = false
win.contentView = host
let facts = (1...30).map { "line \($0)" }.joined(separator: "\n")
func ask(_ id: String) { model.confirms = [PendingConfirm(id: id, title: "example.com: Stephen wants to click a button", body: facts)] }
/** True when a click there answered the question. */
func click(_ p: NSPoint) -> Bool {
  for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
    win.sendEvent(NSEvent.mouseEvent(
      with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber,
      context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
  }
  run(0.02)
  return model.confirms.isEmpty
}
func press(_ chars: String, _ code: UInt16) -> Bool {
  _ = win.performKeyEquivalent(with: NSEvent.keyEvent(
    with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber,
    context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!)
  run(0.02)
  return model.confirms.isEmpty
}
func allScrolls() -> [NSScrollView] {
  func walk(_ v: NSView) -> [NSScrollView] { return ((v as? NSScrollView).map { [$0] } ?? []) + v.subviews.flatMap(walk) }
  return walk(host)
}

win.orderBack(nil)
ask("find")
run(1.5)
let allow = stride(from: 5.0, to: 335, by: 5).map { NSPoint(x: 260, y: $0) }.first(where: click)
guard let allow = allow else { print("FAILED: no button answers a click after the wait"); exit(1) }

ask("early"); run(0.05)
let waitingHeight = allScrolls().first?.documentView?.frame.height ?? 0
check(!click(allow), "a click at once answered the question")
run(1.2)
check(waitingHeight > 100 && allScrolls().first?.documentView?.frame.height == waitingHeight, "the card changed its height when the wait ended")

win.close(); run(0.2); win.orderBack(nil); run(0.05)
check(!click(allow), "R10a-4: the window opened again and a click at once answered the question")
run(1.2)
check(click(allow), "the buttons did not work after the second wait")

ask("first"); run(0.3)
func factsTop() -> CGFloat? { return allScrolls().dropFirst().first?.documentVisibleRect.minY }
let start = factsTop()
check(start != nil, "no scroll view for the facts")
let inner = allScrolls().dropFirst().first
inner?.contentView.scroll(to: NSPoint(x: 0, y: 120)); run(0.1)
check(factsTop() != start, "the test did not scroll the facts")
ask("second"); run(0.3)
check(factsTop() == start, "R10a-11: the second question did not start at the top")

run(1.2)
check(!press("\r", 36), "Return answered the question")
ask("esc"); run(0.05)
check(press("\u{1b}", 53), "Esc did not deny at once")

let a = PendingConfirm(id: "a", title: "Send the **form**", body: "secret facts"), b = PendingConfirm(id: "b", title: "Second", body: "")
check(questionAnnouncement([a], last: nil) == "Stephen asks first: Send the **form**", "words of the announcement")
check(questionAnnouncement([a], last: "a") == nil, "the same question was announced twice")
check(questionAnnouncement([a, b], last: "a") == nil, "a question behind the shown one was announced")
check(questionAnnouncement([b], last: "a") == "Stephen asks first: Second", "the next question was not announced")
check(questionAnnouncement([], last: "a") == nil, "no question was announced")
print("done")
`;

describe('#139, #145: the question card', () => {
  it.runIf(process.platform === 'darwin')('real clicks and keys: the wait, the reopened window, the second question, Return and Esc', () => {
    const work = mkdtempSync(join(tmpdir(), 'question-'));
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'question');
      writeFileSync(main, HARNESS);
      const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(helperSourceDir(), f));
      const c = spawnSync(process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc', ['-swift-version', '5', '-o', bin, ...sources, main, ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])], { encoding: 'utf8', timeout: 600_000 });
      expect(c.stderr + c.stdout).not.toMatch(/error:/);
      const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 60_000 });
      expect(r.stdout.trim()).toBe('done');
      expect(r.status).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);

  it('#139 b: "Ready in a moment" shows only during the wait, keeps its room, and is not dimmed with the buttons', () => {
    const box = read('AskBox.swift');
    const buttons = box.match(/struct ConfirmButtons: View \{([\s\S]*?)\n\}/)?.[1] ?? '';
    // After the dimming and the timer, so the words are at full strength; `live` is the one switch for both.
    expect(buttons).toMatch(/if !Task\.isCancelled \{ armed = question\.id \}\n    \}\n    \.modifier\(WaitWords\(waiting: !live\)\)\n/);
    const words = box.match(/struct WaitWords: ViewModifier \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(words).toContain('Text(verbatim: "Ready in a moment")');
    expect(words).toContain('.opacity(waiting ? 1 : 0).accessibilityHidden(!waiting)');
    expect(words.indexOf('Text(verbatim:')).toBeLessThan(words.indexOf('\n      content'));
    // Hidden, never removed: a removed line would move Allow under the pointer. No countdown, no animation.
    expect(words).not.toMatch(/\bif\b|nimation|transition|Timer|Button|\.on[A-Z]/);
  });

  it('#145: the question is announced from one place, reads only the title, and its label is a heading', () => {
    const box = read('AskBox.swift');
    const said = box.match(/func questionAnnouncement\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(said).toContain('return "Stephen asks first: \\(q.title)"');
    expect(said).not.toMatch(/body|rememberable|yes|allow/i);
    expect(box.match(/AccessibilityNotification\.Announcement\(/g)).toHaveLength(1);
    expect(box.match(/questionAnnouncement\(/g)).toHaveLength(2);
    // The said question is remembered, or the first one is read again each time another joins the list.
    expect(box).toContain('guard let words = questionAnnouncement(list, last: announced) else { return }\n    announced = list.first?.id\n');
    expect(box.match(/\bannounced = /g)).toHaveLength(1);
    const chat = read('Components/ChatThread.swift');
    expect(chat).not.toContain('AccessibilityNotification');
    expect(chat).toContain('Text(verbatim: "Needs your OK").safetyLabelStyle(t).accessibilityAddTraits(.isHeader)');
  });
});
