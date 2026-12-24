// Stephen Helper: control of the listener, phone link, Zen and doctor (ROADMAP P2): StephenControl.
//
// Split out of AppClient.swift (no behaviour change). Threading notes: see AppClient.swift.

import Combine
import Darwin
import Foundation

// ───────────────────────────── control: listener, phone, Zen, doctor (ROADMAP P2) ─────────────────────────────

/** app.sock requests that run tools (the phone lock-down check starts Claude Code) get this long. */
let APP_CONTROL_TIMEOUT_SECONDS = 150.0
/** listen.log is moved to listen.log.1 when a start finds it bigger than this. */
let LISTEN_LOG_MAX_BYTES: UInt64 = 2_000_000
/** Log lines kept for the window. */
let LISTEN_LOG_MAX_LINES = 500

/** The pid of the process serving a same-user Unix socket (LOCAL_PEERPID), or nil when nothing answers. */
func appSocketPeerPid(_ path: String) -> pid_t? {
  let r = connectAppSocket(path)
  guard r.fd >= 0 else { return nil }
  defer { _ = Darwin.close(r.fd) }
  var pid: pid_t = 0
  var len = socklen_t(MemoryLayout<pid_t>.size)
  guard getsockopt(r.fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &len) == 0, pid > 0 else { return nil }
  return pid
}

/** A pid's argv (KERN_PROCARGS2), or nil when it can't be read. */
func processArgv(_ pid: pid_t) -> [String]? {
  var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
  var size = 0
  guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
  var buf = [UInt8](repeating: 0, count: size)
  guard sysctl(&mib, 3, &buf, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
  let argc = Int(buf.withUnsafeBytes { $0.load(as: Int32.self) })
  var i = MemoryLayout<Int32>.size
  while i < size && buf[i] != 0 { i += 1 }  // the exec path
  while i < size && buf[i] == 0 { i += 1 }  // its padding
  var args: [String] = []
  while args.count < argc && i < size {
    let start = i
    while i < size && buf[i] != 0 { i += 1 }
    args.append(String(decoding: buf[start..<i], as: UTF8.self))
    i += 1
  }
  return args
}

/**
 * #814: is this pid `<node> <…/dist/cli.js> listen`? nil: it lives but its argv can't be read, as in the middle of an
 * exec. nil is not a no (the listener is not forgotten) and not a yes (it never gets a signal). Not kill(pid, 0): that
 * says yes for a zombie, and for a reused pid with our real uid but another effective one (Terminal's login).
 * ponytail: no limit on nil. A process of ours that stays unreadable would hold Start; none is known. If one shows up,
 * compare its start time with listen.pid's.
 */
func listenCheck(_ pid: pid_t) -> Bool? {
  if let a = processArgv(pid) { return a.count >= 3 && a[1].hasSuffix("/dist/cli.js") && a[2] == "listen" }
  guard let p = processLook(pid) else { return nil }
  return p.runs && p.uid == geteuid() ? nil : false
}

/** Whether a pid runs, and as whom. nil: the look failed. */
func processLook(_ pid: pid_t) -> (runs: Bool, uid: uid_t)? {
  var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
  var info = kinfo_proc()
  var size = MemoryLayout<kinfo_proc>.stride
  guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return nil }
  let runs = size > 0 && info.kp_proc.p_flag & P_WEXIT == 0  // set from the start of the exit, and on a zombie
  return (runs, info.kp_eproc.e_ucred.cr_uid)
}

/**
 * #656: surely no such process, whatever its name: a Terminal listener started through `npm link` is not
 * `/dist/cli.js`. Never a reason to signal (isStephenListen).
 */
func processGone(_ pid: pid_t) -> Bool { return processLook(pid)?.runs == false }

/** The yes that every signal to a pid that is not our child needs, right before it. */
func isStephenListen(_ pid: pid_t) -> Bool { return listenCheck(pid) == true }

/**
 * One request on its own short connection to app.sock (works with the window closed): send, wait for the answer with
 * the same id, close. `done` runs on the main queue with the answer or a local error.
 */
func appRequestOnce(
  _ path: String, _ req: AppRequest, timeout: Double = APP_CONTROL_TIMEOUT_SECONDS,
  _ done: @escaping (AppMessage) -> Void
) {
  DispatchQueue.global(qos: .userInitiated).async {
    let answer = { (m: AppMessage) in DispatchQueue.main.async { done(m) } }
    guard let data = try? JSONEncoder().encode(req) else {
      return answer(AppMessage(localError: REQUEST_ENCODE_FAILED, id: req.id))
    }
    let r = connectAppSocket(path)
    guard r.fd >= 0 else { return answer(AppMessage(localError: STEPHEN_NOT_RUNNING, id: req.id)) }
    defer { _ = Darwin.close(r.fd) }
    var tv = timeval(tv_sec: Int(timeout), tv_usec: 0)
    _ = setsockopt(r.fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    let out = Array(data) + [0x0A]
    var off = 0
    while off < out.count {
      let n = out.withUnsafeBytes { Darwin.write(r.fd, $0.baseAddress! + off, out.count - off) }
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { return answer(AppMessage(localError: REQUEST_SEND_FAILED, id: req.id)) }
      off += n
    }
    var framer = LineFramer(maxBytes: APP_MAX_LINE_BYTES)
    var buf = [UInt8](repeating: 0, count: 65536)
    while true {
      let n = buf.withUnsafeMutableBytes { Darwin.read(r.fd, $0.baseAddress!, $0.count) }
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { return answer(AppMessage(localError: n < 0 ? REQUEST_TIMED_OUT : REQUEST_CONNECTION_CLOSED, id: req.id)) }
      for line in framer.push(buf[0..<n]) {
        if let m = try? JSONDecoder().decode(AppMessage.self, from: Data(line.utf8)), m.id == req.id { return answer(m) }
      }
    }
  }
}

/** R7: a failed menu or doctor request says what failed in a plain sentence, never a raw "error". */
let PHONE_LINK_FAILED = "Couldn't change the phone link right now."
let ZEN_OPEN_FAILED = "Couldn't open Zen for Stephen right now."
let SPEED_FAILED = "Couldn't load the speed report right now."
/// A full sentence, so `plainFailure` shows it as is on every menu and doctor request.
let STEPHEN_NOT_RUNNING = "Stephen isn't running. Press Start."
let DOCTOR_FAILED = "Couldn't run the doctor checks right now."
let REQUEST_ENCODE_FAILED = "Stephen Helper couldn't build the request. Try again."
let REQUEST_SEND_FAILED = "Couldn't reach Stephen. Try again."
let REQUEST_TIMED_OUT = "Stephen didn't answer in time. Try again."
let REQUEST_CONNECTION_CLOSED = "Stephen ended the request before it answered. Try again."
let LAUNCH_INFO_MISSING = "Stephen Helper doesn't know how to start Stephen. Run `stephen install-helper` once in Terminal."
let LISTEN_START_FAILED = "Couldn't start Stephen right now. Try again in a moment."
let REPORT_RUN_FAILED = "Couldn't make the problem report right now."

/** Plain text for a `phone` answer (what `stephen phone on|off` printed) or an error. */
func phoneText(_ msg: AppMessage) -> String {
  return msg.type == "phone" ? (msg.lines ?? []).joined(separator: "\n") : plainFailure(msg.message, PHONE_LINK_FAILED)
}

/** nil when Zen for Stephen is ready, else why not (the `zen` answer's message or an error). */
func zenProblem(_ msg: AppMessage) -> String? {
  if msg.type == "zen" {  // the launcher's own words, or the plain line when it said nothing
    if msg.ok == true { return nil }
    let m = msg.message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return m.isEmpty ? ZEN_OPEN_FAILED : m
  }
  return plainFailure(msg.message, ZEN_OPEN_FAILED)
}

/** Plain text for a `latency` answer, like `stephen latency` prints it. An older listener answers with an error. */
func latencyText(_ msg: AppMessage) -> String {
  guard msg.type == "latency" else { return plainFailure(msg.message, SPEED_FAILED) }
  return msg.text ?? ""
}

/** Plain text for a `doctor` answer, like `stephen doctor` prints it. */
func doctorText(_ msg: AppMessage) -> String {
  guard msg.type == "doctor" else { return plainFailure(msg.message, DOCTOR_FAILED) }
  var out: [String] = []
  for c in msg.checks ?? [] {
    // Same marks as `stephen doctor`: ✗ blocks Stephen, ! is a problem Stephen works without.
    let mark = c.info == true ? "•" : c.ok ? "✓" : c.blocking == true ? "✗" : "!"
    out.append("\(mark) \(c.label)" + (c.detail.map { ": \($0)" } ?? ""))
    if !c.ok, let fix = c.fix { out.append("    fix: \(fix)") }
  }
  let problems = msg.problems ?? 0
  let blocking = msg.blocking ?? 0
  out.append(
    problems == 0 ? "All good."
      : blocking > 0 ? "\(problems) problem\(problems == 1 ? "" : "s") (\(blocking) blocking). Fix the ✗ lines first."
      : "Stephen works. \(problems) optional fix\(problems == 1 ? "" : "es") marked ! above.")
  return out.joined(separator: "\n")
}

/** #591: shown in the menu and the window after the restarts gave up. Exit codes go to helper.log only. */
let LISTEN_GAVE_UP = "Stephen stopped several times in a row, so it's off for now. Press Start to try again. If it stops again, use Report a problem."
/** A run this long was healthy, so its exit starts the quick-exit count again. */
let LISTEN_HEALTHY_SECONDS = 60.0

/**
 * #592: SIGTERM, then SIGKILL if `pid` is still `stephen listen` after `grace` s. Blocks: Quit exits right after, and
 * delayed timers don't fire after exit. SIGTERM, not SIGINT: that path stops Claude's group and removes the lock.
 */
func terminateListener(_ pid: pid_t, grace: Double = 3) {
  kill(pid, SIGTERM)
  let end = Date().addingTimeInterval(grace)
  while isStephenListen(pid) && Date() < end { usleep(50_000) }
  if isStephenListen(pid) { kill(pid, SIGKILL) }
}

enum AfterExit: Equatable {
  case stay
  case restart(after: Double)
  case giveUp
}

/**
 * #591, the restart rule (docs/design/LISTENER-RESTART.md). `asked`: Stop or Quit ended it. `otherAnswers`: app.sock
 * answers someone else (a Terminal listener). `quickExits`: quick exits in a row before this one. The exit code is not
 * an input: a drained event loop exits 0 too. Pure.
 */
func afterListenerExit(asked: Bool, otherAnswers: Bool, ranSeconds: Double, quickExits: Int) -> (AfterExit, quickExits: Int) {
  if asked || otherAnswers { return (.stay, 0) }
  let q = ranSeconds < LISTEN_HEALTHY_SECONDS ? quickExits + 1 : 0
  if q >= 4 { return (.giveUp, q) }
  return (.restart(after: q <= 1 ? 1 : q == 2 ? 2 : 4), q)
}

enum ListenerStatus: Equatable {
  case stopped
  /** Started by this helper and app.sock isn't up yet, or a restart is waiting. */
  case starting
  /** app.sock answers. `fromApp`: the listener this helper started (only that one can be stopped from the app). */
  case running(fromApp: Bool)
}

/**
 * #656: what the menu bar shows. `notice` is the tooltip line when nobody asked Stephen to stop listening; nil is calm.
 * A `state` other than idle means a listener is talking to the helper, whatever app.sock says. Pure.
 */
func menuLook(state: UIState, listener: ListenerStatus, stopPressed: Bool, gaveUp: Bool, startingFor: Double)
  -> (symbol: String, word: String, notice: String?)
{
  if state != .idle { return (state.symbol, state.label, nil) }
  switch listener {
  case .running: return (UIState.listening.symbol, UIState.listening.label, nil)
  // The same 60 s as a healthy run: Start polls that long for app.sock before it stops looking.
  case .starting where startingFor < LISTEN_HEALTHY_SECONDS: return (state.symbol, "Starting", nil)
  case .stopped where stopPressed: return (state.symbol, state.label, nil)
  default:
    return ("ear.trianglebadge.exclamationmark", WORD_NOT_LISTENING, gaveUp ? LISTEN_GAVE_UP : "\(WORD_NOT_LISTENING). Press Start.")
  }
}

/**
 * #656, the 2 s rule (docs/design/listener-stop-notice.md, option 2): the person wants a listener, none answers, and
 * nothing of ours is on the way. The start is a new child, so its exits go through afterListenerExit. Pure.
 */
func autoStart(wanted: Bool, answers: Bool, childRunning: Bool, restartWaiting: Bool, gaveUp: Bool, adoptedAlive: Bool) -> Bool {
  return wanted && !answers && !childRunning && !restartWaiting && !gaveUp && !adoptedAlive
}

/**
 * #792: the pid listen.pid names, unless it is surely no Stephen listener (listenCheck) or is our child: one an earlier
 * helper started and left when it died without its quit path. Pure.
 */
func adoptedListener(recorded: pid_t?, child: pid_t?, isListen: (pid_t) -> Bool?) -> pid_t? {
  guard let p = recorded, p > 0, p != child, isListen(p) != false else { return nil }
  return p
}

/** #656: Stop is forgotten once a listener other than the stopped one answers. The stopped one answers while it ends. */
func stopStands(stopped: pid_t?, answering: pid_t) -> pid_t? { return stopped == answering ? stopped : nil }

let NOTICE_STOPPED_RESTARTING = "Stephen stopped listening. It is starting again by itself."
let NOTICE_STOPPED = "Stephen stopped listening. Press Start in the menu bar to listen again."
let NOTICE_GAVE_UP = "Stephen could not start listening again. Press Start in the menu bar to try once more."

/**
 * #656: what the notification says, or nil for none. `ended`: a listener that answered is gone. `gaveUp`: the restarts
 * gave up just now. It never replaces the menu bar notice: Focus and Do Not Disturb hide notifications. Pure.
 */
func stopNotice(ended: Bool, stopPressed: Bool, gaveUp: Bool, comingBack: Bool) -> String? {
  if stopPressed { return nil }
  if gaveUp { return NOTICE_GAVE_UP }
  if !ended { return nil }
  return comingBack ? NOTICE_STOPPED_RESTARTING : NOTICE_STOPPED
}

/** The osascript argv, as in src/timers/notify.ts: the text only as an argv item. No `sound name`, so it is silent. */
func stopNoticeArgv(_ text: String) -> [String] {
  return ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title \"Stephen\"", "-e", "end run", text]
}

/** Best effort: a failure is one helper.log line and changes nothing else. Not proven: that macOS asks for no permission. */
func showStopNotice(_ text: String, log: @escaping (String) -> Void) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
  p.arguments = stopNoticeArgv(text)
  p.standardInput = FileHandle.nullDevice
  p.standardOutput = FileHandle.nullDevice
  p.standardError = FileHandle.nullDevice
  p.terminationHandler = { if $0.terminationStatus != 0 { log("stop notification failed (\($0.terminationStatus))") } }
  do { try p.run() } catch { return log("stop notification failed: \(error.localizedDescription)") }
  DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if p.isRunning { p.terminate() } }
}

/** #792: one helper.log line per click: which button and what came of it. `outcome` is always our own fixed text. */
func pressedLine(_ button: String, _ outcome: String) -> String { return "\(button) pressed: \(outcome)" }

/**
 * Starts and stops `stephen listen` (ROADMAP P2) and sends the control requests. Main thread only; owned by main.swift,
 * not by the window, so a listener started here keeps running when the window closes. Quit stops it (stopForQuit).
 *
 *  - One owner: start does nothing while app.sock answers (a listener runs, from here or from Terminal) or while our
 *    child is still starting. The child's pid goes to <home>/run/listen.pid; app.sock's peer pid (LOCAL_PEERPID) equal
 *    to it means "ours", so a restarted helper still knows its listener. Stop refuses a Terminal listener.
 *  - Adopted (#792): a listener left by a helper that died without its quit path is ours while listen.pid names it and
 *    it is not known to be anything else (adoptedListener). No second one starts meanwhile, and Stop and Quit reach it.
 *    We are not its parent, so its exit is noticed by the next look: one log line, then listen.pid is removed.
 *  - How to start it: <home>/run/launch.json (node, cli.js, PATH), written only by `stephen install-helper`
 *    (src/app/control.ts), so a listener run from another checkout never changes what Start runs. It must be ours and
 *    not group/world-writable; missing or unsafe, Start says to run `stephen install-helper`.
 *  - Output: <home>/logs/listen.log (0600, rotated at 2 MB); the window tails it with watchLog.
 *  - Stop: SIGINT (idle: "Bye."; busy: cancels the command), SIGINT again after 3 s, SIGKILL after 10 s. The delayed
 *    signals go only if that pid's command line is still `<node> <…/dist/cli.js> listen` (REVIEW-9 R9-8: a pid
 *    reused in between is left alone).
 *  - Restart (#591): any exit of our child that Stop or Quit did not ask for restarts it, by afterListenerExit.
 *  - Want (#656): Start writes <home>/run/want-listening. Only a click on Stop or Quit removes it, so after an update,
 *    a signal, a logout or a crash the next helper starts a listener again (startIfWanted, autoStart).
 */
final class StephenControl: ObservableObject {
  @Published private(set) var listener: ListenerStatus = .stopped
  /** The restarts gave up (#591): the menu and window show LISTEN_GAVE_UP until Start. */
  @Published private(set) var gaveUp = false
  /** Last lines of listen.log while watchLog(true). */
  @Published private(set) var logLines: [String] = []

  let home: String
  private let log: (String) -> Void
  /** listenCheck, but for the harness: a live process that can't be read can't be made on demand. */
  private let check: (pid_t) -> Bool?
  /** Our listener, until its exit is handled (childExited). A child that ended but is not handled yet still counts. */
  private var child: Process? = nil
  private var childStarted = Date()
  private var stopAsked = false
  /** The pid Stop was pressed for (0: it cancelled a waiting restart). nil: Stop is not in force. */
  private var stoppedPid: pid_t? = nil
  var stopPressed: Bool { return stoppedPid != nil }
  private var startingSince: Date? = nil
  var startingFor: Double { return startingSince.map { Date().timeIntervalSince($0) } ?? 0 }
  private var quickExits = 0
  private var pendingRestart: DispatchWorkItem? = nil
  private var logTimer: DispatchSourceTimer? = nil
  private var logOffset: UInt64 = 0
  private var logPartial = ""
  private var pollsLeft = 0
  /** The poll ends early once this is true (the state settled). */
  private var pollDone: (ListenerStatus) -> Bool = { _ in false }
  /** The pid that last answered app.sock, until its process is gone (#656). */
  private var answered: pid_t? = nil
  private var toldGaveUp = false
  /** processGone, but for the harness. */
  var gone: (pid_t) -> Bool = processGone
  /** Shows a notification. Silent outside the built app: a bare test program has no bundle id. */
  var notify: (String) -> Void
  /** Called after Start launched the listener (main.swift: the window connection retries soon again). */
  var onStart: (() -> Void)? = nil

  init(home: String, log: @escaping (String) -> Void, check: @escaping (pid_t) -> Bool? = listenCheck) {
    self.home = home
    self.log = log
    self.check = check
    notify = Bundle.main.bundleIdentifier == nil ? { _ in } : { showStopNotice($0, log: log) }
  }

  var appSocketPath: String { return home + "/run/app.sock" }
  var launchInfoPath: String { return home + "/run/launch.json" }
  var pidPath: String { return home + "/run/listen.pid" }
  var logPath: String { return home + "/logs/listen.log" }
  var wantPath: String { return home + "/run/want-listening" }
  var wantListening: Bool { return FileManager.default.fileExists(atPath: wantPath) }

  private func recordedPid() -> pid_t? {
    guard let s = try? String(contentsOfFile: pidPath, encoding: .utf8) else { return nil }
    return pid_t(s.trimmingCharacters(in: .whitespacesAndNewlines))
  }

  /** Publishes only a change: the 2 s look must not redraw the window each time. */
  private func become(_ status: ListenerStatus) {
    if status != .starting { startingSince = nil } else if startingSince == nil { startingSince = Date() }
    if status != listener { listener = status }
  }

  /**
   * #792: the listener an earlier helper left, if it still runs. When listen.pid names anything else and we have no
   * child (that listener ended, a reboot, the pid reused), log it once and remove the file. Our own child's exit
   * handler removes the file before it clears `child`, so this never fires for our child.
   */
  private func adopted() -> pid_t? {
    guard let recorded = recordedPid() else { return nil }
    let pid = adoptedListener(recorded: recorded, child: child?.processIdentifier, isListen: check)
    if pid == nil && child == nil {
      log("stephen listen pid \(recorded) (from an earlier helper) is gone")
      try? FileManager.default.removeItem(atPath: pidPath)
    }
    return pid
  }

  /** Look again: is app.sock answering, and is it our listener? The one place that decides the state. */
  func refresh() {
    let adoptedPid = adopted()
    if let peer = appSocketPeerPid(appSocketPath) {
      become(.running(fromApp: peer == child?.processIdentifier || peer == adoptedPid))
      answered = peer
      stoppedPid = stopStands(stopped: stoppedPid, answering: peer)
      if gaveUp { gaveUp = false }
    } else if child?.isRunning == true || pendingRestart != nil || adoptedPid != nil {
      become(.starting)
    } else {
      become(.stopped)
    }
    tellIfStopped()
  }

  /**
   * A silent app.sock is not enough (a busy listener): only a process that is surely gone has stopped. Our own child
   * waits for childExited: its link drops first, and only childExited knows whether this is a restart or the give-up.
   */
  private func tellIfStopped() {
    if case .running = listener { return toldGaveUp = false }
    let ended = answered.map { $0 != child?.processIdentifier && gone($0) } ?? false
    if ended { answered = nil }
    let text = stopNotice(
      ended: ended, stopPressed: stopPressed, gaveUp: gaveUp && !toldGaveUp, comingBack: !gaveUp && (listener == .starting || wantListening))
    toldGaveUp = gaveUp
    if let text = text { notify(text) }
  }

  /** Refresh every second (after start / stop) until `done` says the state settled, at most `seconds` times. */
  private func poll(seconds: Int, until done: @escaping (ListenerStatus) -> Bool) {
    let running = pollsLeft > 0
    pollsLeft = seconds
    pollDone = done
    if running { return }
    func tick() {
      refresh()
      pollsLeft = pollDone(listener) ? 0 : pollsLeft - 1
      if pollsLeft > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { tick() } }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { tick() }
  }

  /** How to run `stephen listen`, or why not. */
  func readLaunchInfo() -> (node: String, cli: String, path: String)? {
    var st = stat()
    guard lstat(launchInfoPath, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_uid == getuid(),
      st.st_mode & 0o022 == 0,
      let data = FileManager.default.contents(atPath: launchInfoPath),
      let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let node = j["node"] as? String, let cli = j["cli"] as? String,
      node.hasPrefix("/"), cli.hasPrefix("/"),
      FileManager.default.isExecutableFile(atPath: node), FileManager.default.fileExists(atPath: cli)
    else { return nil }
    return (node, cli, j["path"] as? String ?? "")
  }

  private func pressed(_ button: String, _ outcome: String, _ why: String?, _ done: (String?) -> Void) {
    log(pressedLine(button, outcome))
    done(why)
  }

  /**
   * Start `stephen listen` in the background (a click only). `button` names it in helper.log. `done(nil)` when started
   * (or already starting), else why not.
   */
  func start(from button: String = "Start", _ done: (String?) -> Void) {
    refresh()
    if case .running = listener { return pressed(button, "already running", "Stephen is already running.", done) }
    _ = FileManager.default.createFile(atPath: wantPath, contents: nil, attributes: [.posixPermissions: 0o600])
    if listener == .starting { return pressed(button, "already starting", nil, done) }
    quickExits = 0
    gaveUp = false
    stoppedPid = nil
    let why = launch()
    pressed(button, why == nil ? "starting" : "start failed", why, done)
  }

  /** Run `stephen listen` as our child. nil when started, else why not. */
  private func launch() -> String? {
    guard let info = readLaunchInfo() else {
      log("start: \(launchInfoPath) is missing or unsafe")
      return LAUNCH_INFO_MISSING
    }
    try? makePrivateDir(home + "/logs")
    let fm = FileManager.default
    if let size = (try? fm.attributesOfItem(atPath: logPath))?[.size] as? NSNumber, size.uint64Value > LISTEN_LOG_MAX_BYTES {
      try? fm.removeItem(atPath: logPath + ".1")
      try? fm.moveItem(atPath: logPath, toPath: logPath + ".1")
    }
    let fd = Darwin.open(logPath, O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW, 0o600)
    guard fd >= 0 else {
      log("start: couldn't open \(logPath): \(String(cString: strerror(errno)))")
      return LISTEN_START_FAILED
    }
    let out = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    let p = Process()
    p.executableURL = URL(fileURLWithPath: info.node)
    p.arguments = [info.cli, "listen"]
    var env = ProcessInfo.processInfo.environment
    if !info.path.isEmpty { env["PATH"] = info.path }
    env["STEPHEN_HOME"] = home
    p.environment = env
    p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = out
    p.standardError = out
    p.terminationHandler = { [weak self] proc in
      let code = proc.terminationStatus
      DispatchQueue.main.async {
        guard let self = self else { return }
        try? FileManager.default.removeItem(atPath: self.pidPath)
        self.log("stephen listen exited (\(code))")
        if proc === self.child { self.childExited() } else { self.refresh() }
      }
    }
    do {
      try p.run()
    } catch {
      log("start: couldn't run stephen listen: \(error.localizedDescription)")
      return LISTEN_START_FAILED
    }
    try? out.close()  // the child has its own copy
    child = p
    childStarted = Date()
    stopAsked = false
    _ = fm.createFile(atPath: pidPath, contents: Data("\(p.processIdentifier)\n".utf8), attributes: [.posixPermissions: 0o600])
    log("started stephen listen, pid \(p.processIdentifier)")
    become(.starting)
    poll(seconds: 60) { $0 != .starting }
    onStart?()
    return nil
  }

  private func childExited() {
    child = nil
    let ran = Date().timeIntervalSince(childStarted)
    let (next, q) = afterListenerExit(
      asked: stopAsked, otherAnswers: appSocketPeerPid(appSocketPath) != nil, ranSeconds: ran, quickExits: quickExits)
    quickExits = q
    switch next {
    case .stay: break
    case .giveUp:
      log("stephen listen exited \(q) times in a row within \(Int(LISTEN_HEALTHY_SECONDS)) s; not restarting")
      gaveUp = true
    case .restart(let wait):
      log("restarting stephen listen in \(Int(wait)) s (quick exits: \(q))")
      let work = DispatchWorkItem { [weak self] in self?.restartNow() }
      pendingRestart = work
      DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
    }
    refresh()
  }

  private func restartNow() {
    pendingRestart = nil
    // A Terminal listener started during the wait: ours would only exit with ALREADY_LISTENING and look like a crash.
    if appSocketPeerPid(appSocketPath) != nil {
      log("not restarting: another stephen listen answers")
      quickExits = 0
      return refresh()
    }
    if let why = launch() {
      log("restart failed: \(why)")
      gaveUp = true
      refresh()
    }
  }

  /** The 2 s rule: start a listener the person wants and nothing else will start. A failed launch gives up, no loop. */
  func startIfWanted() {
    guard wantListening, child == nil else { return }  // cheap checks first: app.sock is a blocking connect each tick
    guard autoStart(wanted: wantListening, answers: appSocketPeerPid(appSocketPath) != nil,
      childRunning: child != nil, restartWaiting: pendingRestart != nil, gaveUp: gaveUp, adoptedAlive: adopted() != nil)
    else { return }
    log("want-listening: no listener answers; starting one")
    quickExits = 0
    if let why = launch() {
      log("start failed: \(why)")
      gaveUp = true
      refresh()
    }
  }

  /** Stop the listener this helper started or adopted (a click only). `done(nil)` when asked to stop, else why not. */
  func stop(_ done: (String?) -> Void) {
    try? FileManager.default.removeItem(atPath: wantPath)
    if let work = pendingRestart {
      work.cancel()
      pendingRestart = nil
      stoppedPid = 0
      refresh()
      return pressed("Stop", "restart cancelled", nil, done)
    }
    let own = ownListener()
    if own.terminal {
      return pressed("Stop", "started in Terminal", "This Stephen was started in Terminal. Stop it there with Ctrl-C.", done)
    }
    // A pid that is not our child is signalled only right after it is checked to be a Stephen listener (#792).
    let isListen = own.pid.flatMap { $0 == child?.processIdentifier ? true : check($0) }
    if own.pid != nil && isListen == nil {
      return pressed("Stop", "could not check the listener", "Stephen couldn't stop just now. Press Stop again.", done)
    }
    guard let pid = own.pid, isListen == true else {
      refresh()
      return pressed("Stop", "not running", "Stephen isn't running.", done)
    }
    log("Stop pressed: stopping pid \(pid)")
    if pid == child?.processIdentifier { stopAsked = true }
    stoppedPid = pid
    kill(pid, SIGINT)
    let alive = { isStephenListen(pid) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if alive() { kill(pid, SIGINT) } }
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
      if alive() {
        self?.log("stephen listen didn't stop; killing pid \(pid)")
        kill(pid, SIGKILL)
      }
    }
    poll(seconds: 12) { $0 == .stopped }
    done(nil)
  }

  /**
   * #592, Quit: stop the listener this helper started and wait for it, so it doesn't outlive the helper. `byClick`: the
   * person chose Quit, so stay off. A socket quit (install-helper, update) or a signal keeps the marker (#656).
   */
  func stopForQuit(byClick: Bool) {
    if byClick { try? FileManager.default.removeItem(atPath: wantPath) }
    pendingRestart?.cancel()
    pendingRestart = nil
    guard let pid = ownListener().pid else { return }
    let isListen = pid == child?.processIdentifier ? true : check(pid)
    if isListen == nil { log("quit: could not check stephen listen, pid \(pid)") }
    guard isListen == true else { return }
    stopAsked = true
    log("quit: stopping stephen listen, pid \(pid)")
    terminateListener(pid)
  }

  /** The listener this helper started or adopted, if one runs. `terminal`: app.sock answers a listener started elsewhere. */
  private func ownListener() -> (pid: pid_t?, terminal: Bool) {
    if let peer = appSocketPeerPid(appSocketPath) {
      let ours = peer == child?.processIdentifier || peer == adopted()
      return (ours ? peer : nil, !ours)
    }
    if let c = child, c.isRunning { return (c.processIdentifier, false) }
    return (adopted(), false)
  }

  // MARK: control requests (need a running listener)

  func phoneOn(_ done: @escaping (AppMessage) -> Void) { appRequestOnce(appSocketPath, .phoneOn("c-phone-on"), done) }
  func phoneOff(_ done: @escaping (AppMessage) -> Void) { appRequestOnce(appSocketPath, .phoneOff("c-phone-off"), done) }
  /** On when the phone marker (<home>/phone/.on, src/phone/setup.ts) names a live process: true however it was turned
   *  on. The menu bar item and Settings > Connected read it. */
  func phoneLinkOn() -> Bool {
    guard let data = FileManager.default.contents(atPath: home + "/phone/.on"),
      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let pid = json["pid"] as? Int, pid > 0
    else { return false }
    return kill(pid_t(pid), 0) == 0
  }
  func openZen(_ done: @escaping (AppMessage) -> Void) { appRequestOnce(appSocketPath, .zenOpen("c-zen"), done) }
  func runDoctor(_ done: @escaping (AppMessage) -> Void) { appRequestOnce(appSocketPath, .doctorRun("c-doctor"), done) }

  /**
   * F9 onboarding: where Claude Code stands, from `stephen setup --status` (fixed argv from the launch info, no shell).
   * `done` gets one of SETUP_CLAUDE_WORDS, or "unknown": never the command's own output, which the sheet does not show.
   */
  func setupStatus(_ done: @escaping (String, String) -> Void) {
    guard let info = readLaunchInfo() else { return done("no_launch_info", "unknown") }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: info.node)
    p.arguments = [info.cli, "setup", "--status"]
    var env = ProcessInfo.processInfo.environment
    if !info.path.isEmpty { env["PATH"] = info.path }
    env["STEPHEN_HOME"] = home
    p.environment = env
    p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
    p.standardInput = FileHandle.nullDevice
    let pipe = Pipe()
    p.standardOutput = pipe
    p.standardError = FileHandle.nullDevice
    p.terminationHandler = { _ in
      let data = pipe.fileHandleForReading.readDataToEndOfFile()
      DispatchQueue.main.async { done(setupClaudeWord(data), setupModelsWord(data)) }
    }
    do { try p.run() } catch { done("unknown", "unknown") }
  }

  /**
   * F9b: `stephen voice-setup --json-progress`, streamed. Each line becomes a ModelProgress (code words and numbers
   * only; any other line is dropped). `done(true)` when it finished, `done(false)` when it failed or could not start.
   */
  func voiceSetup(progress: @escaping (ModelProgress) -> Void, done: @escaping (Bool) -> Void) {
    // One download per helper (F9b review): a second caller (the sheet closed with Later and opened again) joins the
    // running one instead of starting another that would write the same model folders. voice-setup also locks.
    setupWatchers.append((progress, done))
    if setupWatchers.count > 1 {
      if let last = lastSetupProgress { progress(last) }
      return
    }
    lastSetupProgress = nil
    let all: (ModelProgress) -> Void = { [weak self] ev in
      self?.lastSetupProgress = ev
      for w in self?.setupWatchers ?? [] { w.0(ev) }
    }
    let finish: (Bool) -> Void = { [weak self] ok in
      let ws = self?.setupWatchers ?? []
      self?.setupWatchers = []
      for w in ws { w.1(ok) }
    }
    runVoiceSetup(progress: all, done: finish)
  }

  private var setupWatchers: [((ModelProgress) -> Void, (Bool) -> Void)] = []
  private var lastSetupProgress: ModelProgress? = nil

  private func runVoiceSetup(progress: @escaping (ModelProgress) -> Void, done: @escaping (Bool) -> Void) {
    guard let info = readLaunchInfo() else { return done(false) }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: info.node)
    p.arguments = [info.cli, "voice-setup", "--json-progress"]
    var env = ProcessInfo.processInfo.environment
    if !info.path.isEmpty { env["PATH"] = info.path }
    env["STEPHEN_HOME"] = home
    p.environment = env
    p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
    p.standardInput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    let pipe = Pipe()
    p.standardOutput = pipe
    var pending = Data()
    pipe.fileHandleForReading.readabilityHandler = { h in
      let chunk = h.availableData
      if chunk.isEmpty { h.readabilityHandler = nil; return }
      pending.append(chunk)
      while let nl = pending.firstIndex(of: 10) {
        let line = pending[pending.startIndex..<nl]
        pending = Data(pending[(nl + 1)...])
        if let ev = parseModelProgress(Data(line)) { DispatchQueue.main.async { progress(ev) } }
      }
      if pending.count > 4096 { pending.removeAll() }  // no line is this long: drop it
    }
    p.terminationHandler = { proc in
      DispatchQueue.main.async { done(proc.terminationStatus == 0) }
    }
    do { try p.run() } catch { done(false) }
  }
  /**
   * F12 "Report a problem…": run `stephen report --copy`, which puts the incident text (ids, versions and code words
   * only) on the clipboard and opens GitHub's empty issue form. It sends nothing; `done` gets its last lines.
   */
  func reportProblem(_ done: @escaping (String) -> Void) {
    guard let info = readLaunchInfo() else {
      return done("Stephen Helper doesn't know where Stephen is: run `stephen install-helper` once in Terminal.")
    }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: info.node)
    p.arguments = [info.cli, "report", "--copy"]
    var env = ProcessInfo.processInfo.environment
    if !info.path.isEmpty { env["PATH"] = info.path }
    env["STEPHEN_HOME"] = home
    p.environment = env
    p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
    p.standardInput = FileHandle.nullDevice
    let pipe = Pipe()
    p.standardOutput = pipe
    p.standardError = pipe
    p.terminationHandler = { _ in
      let text = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
      let tail = text.split(separator: "\n").suffix(4).joined(separator: "\n")
      DispatchQueue.main.async { done(tail.isEmpty ? "Nothing to report." : tail) }
    }
    do {
      try p.run()
    } catch {
      log("report: couldn't run stephen report: \(error.localizedDescription)")
      done(REPORT_RUN_FAILED)
    }
  }
  /** Settings > Speed: the latency report (ids and numbers only); quick, so a short timeout. */
  func latency(_ done: @escaping (AppMessage) -> Void) {
    appRequestOnce(appSocketPath, .latencyGet("c-latency"), timeout: APP_REQUEST_TIMEOUT_SECONDS, done)
  }
  /** This chat's context % (nil when unknown) and memory % for the ⋯ menu; quick, so a short timeout. */
  func usage(_ done: @escaping (AppMessage) -> Void) {
    appRequestOnce(appSocketPath, .usageGet("c-usage"), timeout: APP_REQUEST_TIMEOUT_SECONDS, done)
  }

  // MARK: log

  /** Tail listen.log into logLines every second while on (the window calls this when it shows the log). */
  func watchLog(_ on: Bool) {
    logTimer?.cancel()
    logTimer = nil
    guard on else { return }
    logLines = []
    logPartial = ""
    let size = (try? FileManager.default.attributesOfItem(atPath: logPath))?[.size] as? NSNumber
    logOffset = (size?.uint64Value ?? 0) > 64_000 ? size!.uint64Value - 64_000 : 0
    readLog()
    let t = DispatchSource.makeTimerSource(queue: .main)
    t.schedule(deadline: .now() + 1, repeating: 1)
    t.setEventHandler { [weak self] in self?.readLog() }
    t.resume()
    logTimer = t
  }

  private func readLog() {
    guard let h = FileHandle(forReadingAtPath: logPath) else { return }
    defer { try? h.close() }
    let size = h.seekToEndOfFile()
    if size < logOffset { logOffset = 0 }  // rotated
    guard size > logOffset else { return }
    h.seek(toFileOffset: logOffset)
    let data = h.readData(ofLength: Int(min(size - logOffset, 1_000_000)))
    logOffset += UInt64(data.count)
    var parts = (logPartial + String(decoding: data, as: UTF8.self)).components(separatedBy: "\n")
    logPartial = parts.removeLast()
    logLines.append(contentsOf: parts)
    if logLines.count > LISTEN_LOG_MAX_LINES { logLines.removeFirst(logLines.count - LISTEN_LOG_MAX_LINES) }
  }
}


/** The code words `stephen setup --status` may give for Claude Code (src/setup.ts SetupStatus). */
let SETUP_CLAUDE_WORDS: Set<String> = ["missing", "signed_out", "ok"]

/** `{"models":"…"}` → "missing" or "ok", else "unknown". Pure. */
func setupModelsWord(_ data: Data) -> String {
  guard data.count <= 1024, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let w = j["models"] as? String, w == "missing" || w == "ok"
  else { return "unknown" }
  return w
}

/** One progress step of the model download (src/voice/models.ts ModelEvent, plus done and failed). */
struct ModelProgress: Equatable {
  let event: String
  let index: Int
  let total: Int
  let mb: Int
  /** For "failed": download, keywords, busy or config; else "". */
  var reason: String = ""
}

let MODEL_FAIL_REASONS: Set<String> = ["download", "keywords", "busy", "config"]

let MODEL_EVENTS: Set<String> = ["downloading", "extracting", "installed", "done", "failed"]

/** A `--json-progress` line → ModelProgress, or nil for anything else (unknown events, odd numbers). Pure. */
func parseModelProgress(_ data: Data) -> ModelProgress? {
  guard data.count <= 512, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let e = j["event"] as? String, MODEL_EVENTS.contains(e)
  else { return nil }
  let n = { (k: String) -> Int in
    guard let v = j[k] as? NSNumber, v.doubleValue >= 0, v.doubleValue <= 100_000 else { return 0 }
    return v.intValue
  }
  let r = j["reason"] as? String ?? ""
  return ModelProgress(event: e, index: n("index"), total: n("total"), mb: n("mb"), reason: MODEL_FAIL_REASONS.contains(r) ? r : "")
}

/** `{"claude":"…"}` → its word if it is one of ours, else "unknown". Pure. */
func setupClaudeWord(_ data: Data) -> String {
  guard data.count <= 1024,
    let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let w = j["claude"] as? String, SETUP_CLAUDE_WORDS.contains(w)
  else { return "unknown" }
  return w
}
