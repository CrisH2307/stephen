// #656: when Stephen tells the person, with a macOS notification, that listening stopped by itself. Compiled with
// helper/StephenControl.swift by test/helper/stop-notice.int.test.ts. It shows no notification: `notify` only collects.
import Darwin
import Foundation

func check(_ ok: Bool, _ what: String) {
  if !ok {
    print("FAILED: \(what)")
    exit(1)
  }
}

check(Bundle.main.bundleIdentifier == nil, "a test program has no bundle id, so a control shows no notification by default")

// The rule. An `ended` listener once answered app.sock and its process is gone.
check(stopNotice(ended: true, stopPressed: false, gaveUp: false, comingBack: true) == NOTICE_STOPPED_RESTARTING, "a crash that is being restarted is told")
check(stopNotice(ended: true, stopPressed: false, gaveUp: false, comingBack: false) == NOTICE_STOPPED, "a Terminal listener that ends is told, with what to press")
check(stopNotice(ended: true, stopPressed: false, gaveUp: true, comingBack: false) == NOTICE_GAVE_UP, "the exit that gives up is told once, as the give-up")
check(stopNotice(ended: false, stopPressed: false, gaveUp: true, comingBack: false) == NOTICE_GAVE_UP, "a give-up with no answering listener before it is told")
check(stopNotice(ended: false, stopPressed: false, gaveUp: false, comingBack: false) == nil, "nothing ended: nothing told")
check(stopNotice(ended: true, stopPressed: true, gaveUp: false, comingBack: false) == nil, "Stop is never told")
check(stopNotice(ended: true, stopPressed: true, gaveUp: true, comingBack: false) == nil, "Stop is never told, not even next to a give-up")

// The osascript call: silent, and the text travels only as argv.
let argv = stopNoticeArgv("a \" text")
check(argv.last == "a \" text" && !argv.dropLast().joined().contains("a \""), "the text is an argv item, not script source")
check(!argv.joined(separator: " ").contains("sound"), "no sound")

// The real control. This test is the process behind app.sock, and `alive` is what the look at its pid says.
let home = "/tmp/stephen-notice-\(getpid())"
try! FileManager.default.createDirectory(atPath: home + "/run", withIntermediateDirectories: true)
var alive: Bool? = true
var told: [String] = []
func makeControl() -> StephenControl {
  let c = StephenControl(home: home, log: { _ in }, check: { _ in alive })
  c.notify = { told.append($0) }
  return c
}
func answer() -> Int32 {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  var addr = sockaddr_un()
  addr.sun_family = sa_family_t(AF_UNIX)
  _ = withUnsafeMutablePointer(to: &addr.sun_path) { p in
    p.withMemoryRebound(to: CChar.self, capacity: 104) { strlcpy($0, home + "/run/app.sock", 104) }
  }
  let bound = withUnsafePointer(to: &addr) { p in
    p.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
  }
  check(bound == 0 && Darwin.listen(fd, 16) == 0, "the test answers app.sock")
  return fd
}
func silent(_ fd: Int32) {
  Darwin.close(fd)
  unlink(home + "/run/app.sock")
}

var c = makeControl()
c.refresh()
check(told.isEmpty, "a helper that starts with no listener tells nothing")

var fd = answer()
c.refresh()
check(c.listener == .running(fromApp: false), "a Terminal listener answers")
silent(fd)
c.refresh()
alive = nil
c.refresh()
check(told.isEmpty, "a listener that lives, or can't be checked, but does not answer has not stopped")
alive = false
c.refresh()
c.refresh()
check(told == [NOTICE_STOPPED], "it ended: told once, not at each look")

fd = answer()
c.refresh()
silent(fd)
_ = FileManager.default.createFile(atPath: c.wantPath, contents: nil)
c.refresh()
check(told == [NOTICE_STOPPED, NOTICE_STOPPED_RESTARTING], "a second stop is told again; with Start in force it comes back by itself")
c.startIfWanted()
c.startIfWanted()
c.refresh()
check(c.gaveUp && told.last == NOTICE_GAVE_UP && told.count == 3, "the start that can't launch gives up: told once")

// Stop. listen.pid names this test, so Stop signals it: ignore that.
signal(SIGINT, SIG_IGN)
told = []
alive = true
c = makeControl()
try! "\(getpid())\n".write(toFile: c.pidPath, atomically: true, encoding: .utf8)
fd = answer()
c.refresh()
c.stop { check($0 == nil, "Stop was accepted") }
silent(fd)
alive = false
c.refresh()
c.refresh()
check(c.listener == .stopped && told.isEmpty, "a listener that ends after Stop is not told")

try? FileManager.default.removeItem(atPath: home)
print("ok")
