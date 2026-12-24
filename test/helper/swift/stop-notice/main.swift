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

func answer(_ home: String) -> Int32 {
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

// Run as `<this program> cli.js listen` it is the child the helper starts: it answers app.sock until it is killed.
if CommandLine.arguments.last == "listen" {
  let home = ProcessInfo.processInfo.environment["STEPHEN_HOME"]!
  unlink(home + "/run/app.sock")
  _ = answer(home)
  while getppid() != 1 { usleep(100_000) }
  exit(0)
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

// Gone is only gone: a Terminal listener started through `npm link` is a live process with another name.
check(!processGone(getpid()), "a live process that is not named dist/cli.js is not gone")
check(listenCheck(getpid()) == false, "and the rule for signals still says it is no listener")
check(!processGone(1), "a live process that can't be read is not gone")
var short: pid_t = 0
var shortArgv: [UnsafeMutablePointer<CChar>?] = [strdup("/usr/bin/true"), nil]
check(posix_spawn(&short, "/usr/bin/true", nil, nil, &shortArgv, environ) == 0, "a short process runs")
var shortInfo = siginfo_t()
check(waitid(P_PID, id_t(short), &shortInfo, WEXITED | WNOWAIT) == 0 && processGone(short), "a zombie is gone")
var shortStatus: Int32 = 0
check(waitpid(short, &shortStatus, 0) == short && processGone(short), "a pid with no process is gone")

// The real control. This test is the process behind app.sock, and `alive` is what the look at its pid says.
let home = "/tmp/stephen-notice-\(getpid())"
try! FileManager.default.createDirectory(atPath: home + "/run", withIntermediateDirectories: true)
var alive: Bool? = true
var named = false  // started through `npm link`: the rule for signals says no while it lives
var told: [String] = []
func makeControl(_ home: String = home) -> StephenControl {
  let c = StephenControl(home: home, log: { _ in }, check: { _ in named ? alive : false })
  c.notify = { told.append($0) }
  c.gone = { _ in alive == false }
  return c
}
func silent(_ fd: Int32) {
  Darwin.close(fd)
  unlink(home + "/run/app.sock")
}

var c = makeControl()
c.refresh()
check(told.isEmpty, "a helper that starts with no listener tells nothing")

var fd = answer(home)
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

fd = answer(home)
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
named = true
c = makeControl()
try! "\(getpid())\n".write(toFile: c.pidPath, atomically: true, encoding: .utf8)
fd = answer(home)
c.refresh()
c.stop { check($0 == nil, "Stop was accepted") }
silent(fd)
alive = false
c.refresh()
c.refresh()
check(c.listener == .stopped && told.isEmpty, "a listener that ends after Stop is not told")

// Our own child dies four times. Its link drops first, so a look comes before its exit is handled: the main queue
// does not run here until `later`.
func later(_ what: String, _ done: () -> Bool) {
  let end = Date().addingTimeInterval(8)
  while !done() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
  check(done(), what)
}
let childHome = home + "-child"  // the control above still looks at `home` for a few seconds
try! FileManager.default.createDirectory(atPath: childHome + "/run", withIntermediateDirectories: true)
let cli = childHome + "/cli.js"
_ = FileManager.default.createFile(atPath: cli, contents: nil)
let launchInfo = try! JSONSerialization.data(withJSONObject: ["node": Bundle.main.executablePath!, "cli": cli])
_ = FileManager.default.createFile(atPath: childHome + "/run/launch.json", contents: launchInfo, attributes: [.posixPermissions: 0o600])
told = []
c = makeControl(childHome)
c.gone = processGone
c.start { check($0 == nil, "the child starts") }
for death in 1...4 {
  later("child \(death) answers") { c.listener == .running(fromApp: true) }
  let pid = pid_t(try! String(contentsOfFile: c.pidPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines))!
  kill(pid, SIGKILL)
  let end = Date().addingTimeInterval(3)
  while !(processGone(pid) && appSocketPeerPid(c.appSocketPath) == nil) && Date() < end { usleep(5_000) }
  check(processGone(pid) && appSocketPeerPid(c.appSocketPath) == nil, "child \(death) is gone and its socket is silent")
  c.refresh()
  check(told.count == death - 1, "death \(death): nothing is told before the exit is handled")
  later("death \(death) is told") { told.count == death }
}
c.refresh()
check(told == [NOTICE_STOPPED_RESTARTING, NOTICE_STOPPED_RESTARTING, NOTICE_STOPPED_RESTARTING, NOTICE_GAVE_UP], "one per restart, and the give-up alone")

try? FileManager.default.removeItem(atPath: home)
try? FileManager.default.removeItem(atPath: childHome)
print("ok")
