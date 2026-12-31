// T6 step 4: the Activity row text rules, R7 failure lines in plain words (plainFailure) and the #591 restart rule, run against the real
// helper sources (every HELPER_SOURCES file except helper/main.swift). Prints "ok", or each failed check and exits 1.
// Driven by test/helper/swift.int.test.ts.

import AppKit
import Foundation

var failed = 0
func check(_ ok: Bool, _ what: String) {
  if !ok { failed += 1; print("FAIL: \(what)") }
}

func audit(_ json: String) -> AuditEntry { return try! JSONDecoder().decode(AuditEntry.self, from: Data(json.utf8)) }
let parse: (String) -> Date? = { ISO8601DateFormatter().date(from: $0) }
let now = ISO8601DateFormatter().date(from: "2026-11-26T15:00:00Z")!

// Host only, never the path or query. Never args, never error text.
let click = audit(#"{"ts":"2026-11-26T14:14:00Z","tool":"click","kind":"click","element":"button \"Play\"","urlBefore":"https://www.youtube.com/watch?v=abc&token=s3cret","urlAfter":"https://www.youtube.com/watch?v=abc","outcome":"ok","args":{"text":"[9 chars] \"my secret\""},"cmd":"h_0123456789abcdef"}"#)
check(activityText(click) == #"Clicked button "Play" on www.youtube.com"#, "click text: \(activityText(click))")
let failedType = audit(#"{"ts":"2026-11-26T14:31:00Z","tool":"type","kind":"type","urlBefore":"https://docs.google.com/document/d/1/edit","outcome":"error","error":"Page said: your code is 771204"}"#)
check(activityText(failedType) == "Typed into a field on docs.google.com", "type text: \(activityText(failedType))")
check(activityResult(failedType).word == "Failed", "error is just failed")

// The echo-cancelled microphone alone is not sound; anything beside it is; without it the device's own state counts.
check(soundWithoutEchoMic([(echoMic: true, playing: true), (echoMic: false, playing: false)]) == false, "echo mic alone")
check(soundWithoutEchoMic([(echoMic: true, playing: true), (echoMic: false, playing: true)]) == true, "echo mic and a video")
check(soundWithoutEchoMic([(echoMic: false, playing: true)]) == nil, "no echo mic")
check(soundWithoutEchoMic([]) == nil, "CoreAudio can't say")

// A question that timed out leaves one fixed line, only for a question this window showed (#649 B).
check(confirmEndLine(reason: "timeout", shown: true) == "No answer, so Stephen did not do it.", "timeout line")
for (reason, shown) in [("answered", true), ("gone", true), (nil, true), ("timeout", false), ("other", true)] as [(String?, Bool)] {
  check(confirmEndLine(reason: reason, shown: shown) == nil, "no line for \(reason ?? "nil") shown \(shown)")
}

// A tool with no kind of its own reads in plain words; an unknown tool is "Did a step", never its name (#649 E).
let filled = audit(#"{"tool":"fill_form","outcome":"ok","urlBefore":"https://forms.example.com/x"}"#)
check(activityText(filled) == "Filled a form on forms.example.com", "fill_form text: \(activityText(filled))")
check(activityText(audit(#"{"tool":"zz_new","outcome":"ok","urlBefore":"https://a.example/"}"#)) == "Did a step on a.example", "unknown tool")
check(activityText(audit(#"{"tool":"memory","outcome":"ok"}"#)) == "Changed your memory", "memory text")
check(activityText(audit(#"{"tool":"edit_resend","outcome":"ok"}"#)) == "Sent an edited request", "edit_resend text")
for tool in ["fill_form", "gmail_search", "gmail_read", "calendar_events", "canvas_due", "canvas_inbox", "canvas_announcements",
             "notion_search", "notion_todos", "open_app", "open_url", "play_media", "media_control", "volume", "weather_now",
             "screenshot", "snapshot", "find", "read_text", "tabs_list", "tab_focus", "wait_for", "browser_connect", "memory", "edit_resend"] {
  let text = activityText(audit(#"{"tool":"\#(tool)","outcome":"ok"}"#))
  check(!text.contains("_") && !text.isEmpty, "raw tool name in \(tool): \(text)")
}

// Results in words.
check(activityResult(audit(#"{"outcome":"ok","confirmation":"approved"}"#)).word == "You allowed", "approved")
check(activityResult(audit(#"{"outcome":"denied","confirmation":"declined"}"#)).word == "You said no", "declined")
check(activityResult(audit(#"{"outcome":"denied","verdict":"deny"}"#)).word == "Refused", "refused")
check(activityJobResult("stopped").word == "Stopped by you", "job stopped")
check(activityJobResult("done").word == "Done" && jobStatusWord("done").word == "Done", "one word for finished: Done (#551 item 6)")

// Page text is quoted, one line, cut at 60, and can't close the quotes early.
let long = String(repeating: "x", count: 80)
let q = activityQuoted("button \"\(long)\"")
check(q == "button \"" + String(repeating: "x", count: 59) + "…\"", "60 character cut: \(q)")
check(activityQuoted("link \"a\nb\u{202E}c \" on evil.com\"") == #"link "a b c ' on evil.com""#, "one line, inner quote: \(activityQuoted("link \"a\nb\u{202E}c \" on evil.com\""))")
check(activityQuoted("plain label") == #""plain label""#, "quoted whole")

// A page that opened names where it landed; without one, where it was asked from. about:blank has no host.
check(activityText(audit(#"{"kind":"tab_open","urlBefore":"about:blank","urlAfter":"https://mail.google.com/mail/u/0/#inbox"}"#)) == "Opened a tab on mail.google.com", "tab_open")
check(activityText(audit(#"{"kind":"navigate","urlBefore":"https://a.example/x","outcome":"denied"}"#)) == "Opened a page from a.example", "denied navigate")

// Rows: newest first, last 24 h only, the gate's decision line folded into its result, job audit lines left out,
// joined by cmd (or by time for older lines).
let history = try! JSONDecoder().decode([HistoryEntry].self, from: Data(#"[{"id":"h_0123456789abcdef","ts":"2026-11-26T14:14:05Z","ms":10000},{"id":"h_old","ts":"2026-11-26T14:31:02Z","ms":5000}]"#.utf8))
let gate = audit(#"{"ts":"2026-11-26T14:13:59Z","tool":"click","kind":"click","element":"button \"Play\"","urlBefore":"https://www.youtube.com/watch?v=abc","outcome":"ok"}"#)
let jobAudit = audit(#"{"ts":"2026-11-26T14:20:00Z","tool":"job_stop","outcome":"ok"}"#)
let old = audit(#"{"ts":"2026-11-25T14:00:00Z","tool":"click","kind":"click","outcome":"ok"}"#)
let job = try! JSONDecoder().decode(JobRow.self, from: Data(#"{"id":"2026-11-26-sort","task":"Sort my\ndownloads","status":"stopped","createdAt":1795701600000,"endedAt":1795702800000}"#.utf8))
let rows = activityRows(audit: [failedType, jobAudit, click, gate, old], jobs: [job], history: history, now: now, parse: parse)
check(rows.map { $0.text } == ["Typed into a field on docs.google.com", "Job \"Sort my downloads\"", #"Clicked button "Play" on www.youtube.com"#], "rows: \(rows.map { $0.text })")
check(rows.map { $0.historyId } == ["h_old", nil, "h_0123456789abcdef"], "joins: \(rows.map { $0.historyId })")
// Two tabs on the same host at once, lines interleaved (result A, result B, decision B, decision A): each decision
// folds into its own tab's result, so each click shows once. A new tab's decision line ("new") folds into its result.
func tabLine(_ ts: String, _ tab: String, after: Bool) -> AuditEntry {
  return audit(#"{"ts":"\#(ts)","tool":"click","kind":"click","urlBefore":"https://www.youtube.com/","outcome":"ok","tab":"\#(tab)""# + (after ? #","urlAfter":"https://www.youtube.com/x"}"# : "}"))
}
let two = activityRows(audit: [tabLine("2026-11-26T14:40:04Z", "z1", after: true), tabLine("2026-11-26T14:40:03Z", "z2", after: true),
                               tabLine("2026-11-26T14:40:02Z", "z2", after: false), tabLine("2026-11-26T14:40:01Z", "z1", after: false)],
                       jobs: [], history: [], now: now, parse: parse)
check(two.count == 2, "two tabs: \(two.count) rows")
let opened = activityRows(audit: [audit(#"{"ts":"2026-11-26T14:50:01Z","tool":"tab_open","kind":"tab_open","urlBefore":"about:blank","urlAfter":"https://a.example/","outcome":"ok","tab":"z3"}"#),
                                  audit(#"{"ts":"2026-11-26T14:50:00Z","tool":"tab_open","kind":"tab_open","urlBefore":"about:blank","outcome":"ok","tab":"new"}"#)],
                          jobs: [], history: [], now: now, parse: parse)
check(opened.count == 1, "new tab folds: \(opened.count) rows")

// Nothing secret reaches any row.
for r in rows { for s in ["s3cret", "771204", "my secret", "watch", "token"] { check(!r.text.contains(s), "leak \(s) in \(r.text)") } }

// R7 (Conversations and Activity): a failed action in plain words. The listener's sentence is kept, anything else is not.
check(plainFailure(nil, CONVERSATIONS_CLEAR_FAILED) == "Couldn't clear your history right now.", "no message")
check(plainFailure("error", CONVERSATIONS_EDIT_FAILED) == "Couldn't send your edit right now.", "bare error")
check(plainFailure("not available in this listener", CONVERSATIONS_DELETE_FAILED) == CONVERSATIONS_DELETE_FAILED, "lower-case code")
check(plainFailure("EACCES: permission denied, open '/Users/x/.stephen/history.jsonl'", CONVERSATIONS_OLDER_FAILED) == CONVERSATIONS_OLDER_FAILED, "exception text")
check(plainFailure("  ", RECENT_ACTIONS_FAILED) == RECENT_ACTIONS_FAILED, "blank")
check(plainFailure("This conversation changed. Open it again.", CONVERSATIONS_EDIT_FAILED) == "This conversation changed. Open it again.", "listener sentence kept")
check(plainFailure("Only the Stephen window can delete a version.", CONVERSATIONS_DELETE_FAILED) == "Only the Stephen window can delete a version.", "refusal kept")
check(plainFailure("error", CHAT_SEND_FAILED) == "Couldn't send that right now.", "Home chat send")

// R7: a Zen failure with no words of its own shows the plain line, never a blank one.
func zen(_ json: String) -> AppMessage { return try! JSONDecoder().decode(AppMessage.self, from: Data(json.utf8)) }
check(zenProblem(zen(#"{"type":"zen","ok":true}"#)) == nil, "zen ok")
check(zenProblem(zen(#"{"type":"zen","ok":false,"message":""}"#)) == ZEN_OPEN_FAILED, "zen empty message")
check(zenProblem(zen(#"{"type":"zen","ok":false,"message":"  "}"#)) == ZEN_OPEN_FAILED, "zen blank message")
check(zenProblem(zen(#"{"type":"zen","ok":false}"#)) == ZEN_OPEN_FAILED, "zen no message")
check(zenProblem(zen(#"{"type":"zen","ok":false,"message":"Open Zen once, then try again."}"#)) == "Open Zen once, then try again.", "zen own words kept")
check(zenProblem(zen(#"{"type":"error","message":"EACCES /Users/x"}"#)) == ZEN_OPEN_FAILED, "zen error")

// Setup says "You're set" only with every Mac permission on; one that is off or not read yet is named.
let allOn = ["microphone": true, "input": true, "accessibility": true]
check(setupDone(allOn).title == "You're set", "setup: all on")
let micOff = setupDone(allOn.merging(["microphone": false]) { $1 })
check(micOff.title == "Almost set" && micOff.line.hasPrefix("Still off: Microphone. Turn it on"), "setup: microphone off: \(micOff)")
let unread = setupDone(["microphone": true])
check(unread.title == "Almost set" && unread.line.hasPrefix("Still off: Input Monitoring, Accessibility. Turn them on"), "setup: not read yet: \(unread)")
check(!setupDone([:]).line.contains("F5"), "setup: no first command while permissions are off")
check(setupDone(allOn).line == "Press Continue. Stephen starts listening. Then hold F5 and say \"what time is it\".", "setup: #622 line: \(setupDone(allOn).line)")
// #622: Continue starts the listener only when it is stopped.
check(setupContinueStarts(.stopped), "setup Continue starts a stopped listener")
check(!setupContinueStarts(.starting) && !setupContinueStarts(.running(fromApp: true)) && !setupContinueStarts(.running(fromApp: false)), "setup Continue leaves a starting or running listener alone")

// #621: Home names the first Mac permission that is off, one line at most.
check(homePermissionLine(allOn, micNotAsked: true) == nil, "home: all on, no line")
check(homePermissionLine([:], micNotAsked: true) == nil, "home: not read yet, no line")
let inputOff = homePermissionLine(allOn.merging(["input": false]) { $1 }, micNotAsked: true)
check(inputOff?.line == "Input Monitoring is off, so Stephen can't notice F5 and Esc anywhere on the Mac.", "home: input off: \(String(describing: inputOff?.line))")
check(inputOff?.ask == false && inputOff?.row.settingsURL.hasSuffix("Privacy_ListenEvent") == true, "home: input off opens its Settings pane")
let twoOff = homePermissionLine(allOn.merging(["input": false, "accessibility": false]) { $1 }, micNotAsked: false)
check(twoOff?.row.id == "input", "home: two off, one line for the first: \(String(describing: twoOff?.row.id))")
check(homePermissionLine(allOn.merging(["microphone": false]) { $1 }, micNotAsked: true)?.ask == true, "home: microphone not asked yet: Ask now")
check(homePermissionLine(allOn.merging(["microphone": false]) { $1 }, micNotAsked: false)?.ask == false, "home: microphone denied: Open Settings")
check(SETUP_PERMISSIONS.allSatisfy { $0.why.hasPrefix("To ") }, "home: every why reads \"To ...\", so the line reads right")

// The doctor text in the app matches `stephen doctor`: ! for a problem Stephen works without, ✗ only when it blocks.
let doctorOptional = doctorText(zen(#"{"type":"doctor","checks":[{"ok":true,"label":"Node"},{"ok":false,"label":"Chrome","fix":"Turn it on."},{"ok":true,"info":true,"label":"Modes"}],"problems":1,"blocking":0}"#))
check(doctorOptional == "✓ Node\n! Chrome\n    fix: Turn it on.\n• Modes\nStephen works. 1 optional fix marked ! above.", "doctor optional: \(doctorOptional)")
let doctorTwo = doctorText(zen(#"{"type":"doctor","checks":[{"ok":false,"label":"A"},{"ok":false,"label":"B"}],"problems":2,"blocking":0}"#))
check(doctorTwo.hasSuffix("Stephen works. 2 optional fixes marked ! above."), "doctor plural: \(doctorTwo)")
let doctorBlocked = doctorText(zen(#"{"type":"doctor","checks":[{"ok":false,"blocking":true,"label":"Config loads"},{"ok":false,"label":"Chrome"}],"problems":2,"blocking":1}"#))
check(doctorBlocked == "✗ Config loads\n! Chrome\n2 problems (1 blocking). Fix the ✗ lines first.", "doctor blocking: \(doctorBlocked)")
check(doctorText(zen(#"{"type":"doctor","checks":[{"ok":true,"label":"Node"}],"problems":0,"blocking":0}"#)) == "✓ Node\nAll good.", "doctor all good")
check(doctorText(zen(#"{"type":"error","message":"ECONNREFUSED"}"#)) == DOCTOR_FAILED, "doctor error")
check(doctorText(zen(#"{"type":"doctor","checks":[{"ok":false,"label":"A"}],"problems":1}"#)).hasSuffix("Stephen works. 1 optional fix marked ! above."), "doctor without a blocking count")
let notRunning = AppMessage(localError: STEPHEN_NOT_RUNNING, id: nil)
check(doctorText(notRunning) == "Stephen isn't running. Press Start.", "doctor while stopped")
check(latencyText(notRunning) == STEPHEN_NOT_RUNNING && phoneText(notRunning) == STEPHEN_NOT_RUNNING && zenProblem(notRunning) == STEPHEN_NOT_RUNNING, "speed, phone link and Zen while stopped")

// The rail's button: Start when stopped, Stop while starting or when this helper started it, none for a Terminal listener.
check(railStartStop(.stopped)?.symbol == "play.fill" && railStartStop(.stopped)?.label == "Start Stephen", "rail: stopped")
check(railStartStop(.starting)?.symbol == "stop.fill" && railStartStop(.starting)?.label == "Stop Stephen", "rail: starting")
check(railStartStop(.running(fromApp: true))?.symbol == "stop.fill" && railStartStop(.running(fromApp: true))?.label == "Stop Stephen", "rail: running from app")
check(railStartStop(.running(fromApp: false)) == nil, "rail: running from Terminal")

// R7: Activity says loading, failed or empty in words, never "nothing" before the read worked.
check(activityState(auditOk: nil, rowCount: 0) == .loading, "activity loading")
check(activityState(auditOk: nil, rowCount: 3) == .loading, "activity loading with old rows")
check(activityState(auditOk: false, rowCount: 0) == .failed, "activity failed")
check(activityState(auditOk: true, rowCount: 0) == .empty, "activity empty")
check(activityState(auditOk: true, rowCount: 2) == .rows, "activity rows")

// U16: no raw chat lines. A reply with no words, and a failure without a plain sentence, read as fixed lines.
check(emptyReplyLine("ok") == "Done." && emptyReplyLine("memory") == "Done.", "empty reply ok")
check(emptyReplyLine("error") == "Stephen couldn't finish that.", "empty reply error")
check(plainFailure("ECONNRESET", CHAT_RESUME_FAILED) == CHAT_RESUME_FAILED && plainFailure(nil, CHAT_STOP_FAILED) == CHAT_STOP_FAILED, "raw failure gets the fixed line")
check(plainFailure("This conversation changed. Open it again.", CHAT_RESUME_FAILED) == "This conversation changed. Open it again.", "listener sentence kept")
check(plainFailure("personal: ENOENT /Users/x/.stephen", PERSONAL_FAILED) == PERSONAL_FAILED, "raw personal error")

// U9: a failed job's row says why in one line; other rows say nothing extra.
func jobOf(_ status: String, error: String = "") -> JobRow {
  return try! JSONDecoder().decode(JobRow.self, from: Data(#"{"id":"j","task":"t","status":"\#(status)","error":"\#(error)"}"#.utf8))
}
check(jobFailReason(jobOf("failed", error: "It ran out of turns (12) before finishing.")) == "It ran out of turns (12) before finishing.", "job reason from the listener")
check(jobFailReason(jobOf("timeout")) == "It ran past its time limit.", "job reason timeout")
check(jobFailReason(jobOf("failed")) == "It stopped before finishing.", "job reason fallback")
for raw in ["Claude Code exited (code 1) without a result.", "Claude Code reported an error (error_during_execution).",
            "Claude Code didn't start (unknown).", "Claude Code couldn't be started (EACCES)",
            "Claude Code exited (code killed) without a result.", "Claude Code was not found.",
            "Stopped at start: the job had the wrong tools (Bash, WebFetch; MCP servers: 1)."] {
  check(jobFailReason(jobOf("failed", error: raw)) == "It stopped before finishing.", "code word hidden: \(raw)")
}
check(jobFailReason(jobOf("failed", error: "The sandbox isn't available on this computer, so the job didn't start (nothing ran).")) == "The sandbox isn't available on this computer, so the job didn't start (nothing ran).", "plain bracket kept")
check(jobFailReason(jobOf("failed", error: "It reached the $5 budget before finishing.")) == "It reached the $5 budget before finishing.", "budget line kept")
check(jobFailReason(jobOf("failed", error: "You've reached your Claude plan limit. It resets at 3pm.")) == "You've reached your Claude plan limit. It resets at 3pm.", "plan limit kept")
check(jobFailReason(jobOf("timeout", error: "Some raw text (x)")) == "It ran past its time limit.", "timeout with raw text")
check(jobFailReason(jobOf("running")) == nil && jobFailReason(jobOf("done")) == nil && jobFailReason(jobOf("stopped", error: "Stopped by the owner before it started.")) == nil, "no reason on other rows")

// #591: the listener restart rule.
func after(_ asked: Bool, _ other: Bool, _ ran: Double, _ q: Int) -> String {
  let (a, n) = afterListenerExit(asked: asked, otherAnswers: other, ranSeconds: ran, quickExits: q)
  switch a {
  case .stay: return "stay \(n)"
  case .giveUp: return "giveUp \(n)"
  case .restart(let w): return "restart \(Int(w)) \(n)"
  }
}
check(after(true, false, 5, 2) == "stay 0", "Stop or Quit asked: no restart, count clears")
check(after(false, true, 5, 2) == "stay 0", "a Terminal listener answers: no restart, count clears")
check(after(false, false, 5, 0) == "restart 1 1", "1st quick exit: 1 s")
check(after(false, false, 5, 1) == "restart 2 2", "2nd quick exit: 2 s")
check(after(false, false, 5, 2) == "restart 4 3", "3rd quick exit: 4 s")
check(after(false, false, 59.9, 3) == "giveUp 4", "4th quick exit in a row gives up")
check(after(false, false, 60, 3) == "restart 1 0", "a run of 60 s or more was healthy: count starts again")
check(after(false, false, 3600, 0) == "restart 1 0", "a crash after a long run: 1 s")
check(!LISTEN_GAVE_UP.contains("(") && !LISTEN_GAVE_UP.contains("code"), "the give-up line has no exit code")

// #592: Quit's stop. A fake `<sh> <…/dist/cli.js> listen`: one that obeys SIGTERM, one that ignores it and needs SIGKILL.
let quitTmp = NSTemporaryDirectory() + "stephen-quit-\(UUID().uuidString)"
func fakeListener(_ body: String) -> Process {
  let dir = quitTmp + "/\(UUID().uuidString)/dist"
  try! FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
  try! "#!/bin/sh\n\(body)\ntouch \"$0.ready\"\nwhile :; do sleep 0.05; done\n".write(toFile: dir + "/cli.js", atomically: true, encoding: .utf8)
  chmod(dir + "/cli.js", 0o755)
  let p = Process()
  p.executableURL = URL(fileURLWithPath: dir + "/cli.js")
  p.arguments = ["listen"]
  try! p.run()
  for _ in 0..<250 where !FileManager.default.fileExists(atPath: dir + "/cli.js.ready") { usleep(20_000) }
  return p
}
for (body, what) in [("", "SIGTERM ends it"), ("trap '' TERM", "SIGKILL after the grace")] {
  let p = fakeListener(body)
  check(isStephenListen(p.processIdentifier), "fake listener looks like stephen listen (\(what))")
  let t0 = Date()
  terminateListener(p.processIdentifier, grace: 0.5)
  for _ in 0..<150 where p.isRunning { usleep(20_000) }
  if p.isRunning { kill(p.processIdentifier, SIGKILL); p.waitUntilExit() }
  let took = Date().timeIntervalSince(t0)
  check(!isStephenListen(p.processIdentifier) && took < 2, "\(what): gone in \(took) s")
  check(p.terminationReason == .uncaughtSignal && p.terminationStatus == (body.isEmpty ? SIGTERM : SIGKILL), "\(what): signal \(p.terminationStatus)")
}
try? FileManager.default.removeItem(atPath: quitTmp)

// #548: an opened earlier chat's turns are .stored. Try again never re-sends them, only what the owner typed after.
let storedSaid = ChatBubble(id: 1, kind: .said, text: "read my email", detail: "", source: .stored)
let storedReply = ChatBubble(id: 2, kind: .problem, text: "Stephen couldn't finish that.", detail: "")
check(retryableText([storedSaid, storedReply]) == nil, "no Try again on a stored turn")
check(retryableText([storedSaid, storedReply, ChatBubble(id: 3, kind: .said, text: "again", detail: "", source: .typed)]) == "again", "typed after opening")

// #576: the saved browser, the one request the picker sends, and its failure sentence.
func cfg(_ json: String) -> AppJSON { return try! JSONDecoder().decode(AppJSON.self, from: Data(json.utf8)) }
check(savedBrowser(cfg(#"{"defaultBrowser":"chrome"}"#)) == "chrome", "chrome saved")
check(savedBrowser(cfg(#"{"defaultBrowser":"zen"}"#)) == "zen", "zen saved")
check(savedBrowser(nil) == "zen" && savedBrowser(cfg("{}")) == "zen" && savedBrowser(cfg(#"{"defaultBrowser":"safari"}"#)) == "zen", "anything else is Zen, the listener's default")
let browserLine = String(decoding: try! JSONEncoder().encode(AppRequest.browserSet("a1", browser: "chrome")), as: UTF8.self)
check(browserLine.contains(#""type":"browser.set""#) && browserLine.contains(#""browser":"chrome""#), "browser.set line: \(browserLine)")
check(plainFailure("not connected", BROWSER_SAVE_FAILED) == "Couldn't save your browser choice right now.", "offline save says one sentence")

// #548 PR 3: Edit only on your saved message with a conv. Never a reply, a bubble typed now or a line with no conv.
func line(_ json: String) -> HistoryEntry { return try! JSONDecoder().decode(HistoryEntry.self, from: Data(json.utf8)) }
let saved = line(#"{"id":"h1","source":"voice-wake","said":"read my email","conv":"c1"}"#)
check(editableEntry(ChatBubble(id: 1, kind: .said, text: "read my email", detail: "", source: .stored, entry: saved))?.id == "h1", "stored message is editable")
check(editableEntry(ChatBubble(id: 2, kind: .reply, text: "Done.", detail: "", source: .stored, entry: saved)) == nil, "no Edit on a reply")
check(editableEntry(ChatBubble(id: 3, kind: .said, text: "read my email", detail: "", source: .typed, entry: saved)) == nil, "no Edit on an unsaved bubble")
check(editableEntry(ChatBubble(id: 4, kind: .said, text: "read my email", detail: "", source: .stored)) == nil, "no Edit without the saved line")
check(editableEntry(ChatBubble(id: 5, kind: .said, text: "old", detail: "", source: .stored, entry: line(#"{"id":"h0","said":"old"}"#))) == nil, "no Edit on a line with no conv")
// A heard message says where it came from; a typed one says nothing.
check(editSourceLine(saved.source) == "Heard by the wake word. It may not have been you. Check the words before you send.", "wake word source line")
check(editSourceLine("phone") != nil && editSourceLine("voice-ptt") != nil, "phone and F5 source lines")
check(editSourceLine("app") == nil, "no source line for typed")

// #548 rename: one line, at most 60 characters; empty goes back to the first message; the copy keeps the old name.
let suite = "stephen-test-names-\(UUID().uuidString)"
let defaults = UserDefaults(suiteName: suite)!
var names = ConversationNames(defaults)
check(ConversationNames.clean(String(repeating: "a", count: 80)) == String(repeating: "a", count: 60), "60 character cap")
check(ConversationNames.clean("  Trip plans\nsecond line") == "Trip plans", "one line, trimmed")
check(ConversationNames.clean("   ") == nil && ConversationNames.clean("") == nil, "empty is no name")
names.rename("c_1", to: "Trip plans")
check(ConversationNames(defaults).byConv["c_1"] == "Trip plans", "saved in UserDefaults")
names.rename("c_1", to: " ")
check(names.byConv["c_1"] == nil && ConversationNames(defaults).byConv["c_1"] == nil, "empty falls back to the first message")
names.rename("", to: "No conv")
check(names.byConv.isEmpty, "a line with no conv is never named")
names.rename("c_1", to: "Trip plans")
names.copy(from: "c_1", to: "c_2")
check(names.byConv["c_2"] == "Trip plans" && names.byConv["c_1"] == "Trip plans", "continued chat gets the name, old keeps it")
names.rename("c_2", to: "Trip, part 2")
names.copy(from: "c_1", to: "c_2")
check(names.byConv["c_2"] == "Trip, part 2", "copy never overwrites a name")
names.clear()
check(names.byConv.isEmpty && ConversationNames(defaults).byConv.isEmpty, "Clear history clears names")
defaults.removePersistentDomain(forName: suite)

// #548 PR 4: one row per conversation, newest first, in the order history.list gives (newest first).
let turns = [
  line(#"{"id":"h5","ts":"2026-11-26T14:50:00Z","said":"and tomorrow?","conv":"c_a"}"#),
  line(#"{"id":"h4","ts":"2026-11-26T14:40:00Z","said":"play lofi","conv":"c_b","outcome":"error"}"#),
  line(#"{"id":"h3","ts":"2026-11-26T14:30:00Z","said":"plan my day\nthen more","conv":"c_a"}"#),
  line(#"{"id":"h2","ts":"2026-11-25T09:00:00Z","said":"old line one"}"#),
  line(#"{"id":"h1","ts":"2026-11-25T08:00:00Z","said":"old line two"}"#),
]
let groups = groupConversations(turns)
check(groups.map { $0.id } == ["c_a", "c_b", "line.h2", "line.h1"], "grouped by conv, newest first: \(groups.map { $0.id })")
check(groups[0].entries.map { $0.id } == ["h5", "h3"] && groups[0].newest.id == "h5", "a conversation holds its turns, newest first")
check(groups[2].conv.isEmpty && groups[2].entries.count == 1, "a line with no conv is its own conversation")
// Chips and search match any turn of a conversation.
check(conversationsShown(groups, audit: [], parse: parse, query: "plan my").map { $0.id } == ["c_a"], "search matches an older turn")
check(conversationsShown(groups, audit: [], parse: parse, query: "", filter: "failed").map { $0.id } == ["c_b"], "Failed chip keeps the conversation")
check(conversationsShown(groups, audit: [], parse: parse, query: "", filter: "refused").isEmpty, "Refused chip with no refusal")
check(conversationsShown(groups, audit: [], parse: parse, query: "").count == 4, "All keeps every conversation")
// #190: the row's status word shows only for Refused and Failed.
check(conversationStatus(groups[0], audit: [], parse: parse) == nil, "a plain conversation shows no word")
check(conversationStatus(groups[1], audit: [], parse: parse)?.word == "Failed", "a failed turn shows Failed")
let refusedConv = Conversation(conv: "c_r", entries: [line(#"{"id":"r1","ts":"2026-11-26T14:00:00Z","said":"send it","conv":"c_r","steps":[{"text":"Refused: send","status":"refused"}]}"#)])
check(conversationStatus(refusedConv, audit: [], parse: parse)?.word == "Refused", "a refused step shows Refused")
check(listStatus(refused: false, failed: false) == nil && listStatus(refused: true, failed: true)?.word == "Refused", "list status words")
check(conversationEyebrow("app", time: "1:33 PM") == "1:33 PM" && conversationEyebrow("voice-ptt", time: "1:33 PM") == "Spoken · 1:33 PM", "row line: typed shows only the time")
check(conversationEyebrow("voice-wake", time: "1:33 PM") == "Hey Stephen · 1:33 PM" && conversationEyebrow("phone", time: "1:33 PM") == "Phone · 1:33 PM" && conversationEyebrow("cli", time: "1:33 PM") == "Command line · 1:33 PM", "row line: other sources keep their word")
check(conversationEyebrow("zz", time: "1:33 PM") == "1:33 PM" && conversationEyebrow("zz", time: "") == "" && conversationEyebrow("app", time: "") == "" && conversationEyebrow("voice-ptt", time: "") == "Spoken", "row line: unknown source and no time")
check(conversationSourceWord("app") == "" && conversationSourceWord("voice-ptt") == "Spoken" && conversationSourceWord("zz") == "", "source words")
check(jobFactsText(jobOf("queued"), now: 0) == "Waiting" && jobFactsText(jobOf("done"), now: 0) == "", "job facts name Waiting")
check(jobFactsText(job, now: 0).hasPrefix("Stopped"), "job facts name Stopped: \(jobFactsText(job, now: 0))")
// The row's time, in words.
var utc = Calendar(identifier: .gregorian)
utc.timeZone = TimeZone(identifier: "UTC")!
let at = { (iso: String) in ISO8601DateFormatter().date(from: iso)! }  // now is Thursday 2026-11-26 15:00 UTC
check(relativeTimeText(at("2026-11-26T14:59:40Z"), now: now, calendar: utc) == "Just now", "just now")
check(relativeTimeText(at("2026-11-26T14:25:00Z"), now: now, calendar: utc) == "35 minutes ago", "minutes")
check(relativeTimeText(at("2026-11-26T14:00:00Z"), now: now, calendar: utc) == "1 hour ago", "one hour")
check(relativeTimeText(at("2026-11-25T23:00:00Z"), now: now, calendar: utc) == "Yesterday", "yesterday")
check(relativeTimeText(at("2026-11-23T10:00:00Z"), now: now, calendar: utc) == "Monday", "weekday this week")
check(relativeTimeText(at("2026-11-02T10:00:00Z"), now: now, calendar: utc) == "Nov 2", "older date")
check(relativeTimeText(at("2025-11-02T10:00:00Z"), now: now, calendar: utc) == "Nov 2, 2025", "last year")
// #190: day headings in the order the rows come; no date goes under Earlier.
let days = dayGroups(["2026-11-26T14:00:00Z", "2026-11-26T09:00:00Z", "2026-11-25T23:00:00Z", "bad", "2026-11-02T10:00:00Z", "2025-11-02T10:00:00Z"],
                     date: { ISO8601DateFormatter().date(from: $0) }, now: now, calendar: utc)
check(days.map { $0.title } == ["Today", "Yesterday", "Earlier", "Monday, Nov 2", "Nov 2, 2025"], "day headings: \(days.map { $0.title })")
check(days[0].items.count == 2, "two rows today")
check(dayGroups([String](), date: { _ in nil }, now: now, calendar: utc).isEmpty, "no rows, no headings")
// The row's name: the stored name, else the first line of the oldest loaded turn. A line with no conv opens read only:
// its turns show, but nothing is opened (the next message starts a new chat), named or editable.
let model = AppModel(socketPath: "/nonexistent/app.sock", log: { _ in })
check(model.conversationName(groups[0]) == "plan my day", "name falls back to the first message: \(model.conversationName(groups[0]))")
model.openRow(groups[2])
check(model.thread.map { $0.text } == ["old line one"] && model.thread.allSatisfy { $0.source == .stored }, "no-conv line shows")
check(model.openedConv == nil && model.namedConv == nil, "no-conv line opens read only: no continue, no rename")
check(model.thread.allSatisfy { editableEntry($0) == nil }, "no-conv line has no Edit")
check(Array(groups.prefix(3)).map { $0.id } == ["c_a", "c_b", "line.h2"], "Home Recent: the 3 newest conversations")
// A refusal with no reply still shows its steps when the chat opens: the row no longer shows them.
model.openRow(groupConversations([line(#"{"id":"h9","said":"send the form","outcome":"refused","steps":[{"text":"Submit a form","status":"refused"}]}"#)])[0])
check(model.thread.count == 2 && model.thread[1].steps.map { $0.status } == ["refused"], "a refused turn shows its step")
check(model.conversationName(groupConversations([line(#"{"id":"h8","said":"  "}"#)])[0]) == "New chat", "an empty message is named New chat")

// #545: Stop ends the box's own press the F5 key-up way (sends) and cancels listening started elsewhere like Esc.
MainActor.assumeIsolated {
  let ask = AskBoxController(model: AppModel(socketPath: "/nonexistent/app.sock", log: { _ in }), control: StephenControl(home: "/nonexistent", log: { _ in }))
  var calls: [String] = []
  ask.ptt = { calls.append("ptt \($0)") }
  ask.cancelTalk = { calls.append("esc") }
  ask.box.micHeld = true; ask.stop()
  check(calls == ["ptt false"] && !ask.box.micHeld, "stop ends the box's press: \(calls)")
  calls = []; ask.stop()
  check(calls == ["esc"], "stop cancels listening started elsewhere: \(calls)")
}

// #623: the listener ends the box's press by itself. The box is wired to the real press logic as in helper/main.swift.
MainActor.assumeIsolated {
  let ask = AskBoxController(model: AppModel(socketPath: "/nonexistent/app.sock", log: { _ in }), control: StephenControl(home: "/nonexistent", log: { _ in }))
  let keys = PushToTalk()
  var sent: [String] = []
  func at(_ ms: Int64) -> Stamp { return Stamp(wallMs: ms, monoMs: ms) }
  func emit(_ events: [HelperEventOut]) {
    for e in events {
      switch e {
      case .pttDown: sent.append("down")
      case let .pttUp(_, held): sent.append("up \(held)"); ask.box.micHeld = false
      default: sent.append("esc")
      }
    }
  }
  ask.ptt = { emit($0 ? keys.keyDown(keyCode: KEYCODE_F5, isRepeat: false, at: at(0)) : keys.keyUp(keyCode: KEYCODE_F5, at: at(900))) }
  ask.cancelTalk = { emit(keys.keyDown(keyCode: KEYCODE_ESCAPE, isRepeat: false, at: at(900))) }
  ask.pressOver = { emit(keys.pressOver(at: at(900))) }
  func step(_ what: String, _ want: [String], held: Bool) {
    check(sent == want && ask.box.micHeld == held && keys.isDown == held, "#623 \(what): \(sent), box \(ask.box.micHeld), key \(keys.isDown)")
    sent = []
  }
  ask.micDown(); step("click", ["down"], held: true)
  for s in ["listening", "working", "idle"] { ask.listenerState(s) }
  step("a press that is not recording yet stays", [], held: true)
  for s in ["working", "listening", "speaking", "idle"] {
    ask.listenerState("recording"); step("recording", [], held: true)
    ask.listenerState(s); step("ended by the listener, now \(s)", ["up 0"], held: false)
    ask.listenerState("listening"); step("ended only once", [], held: false)
    ask.micDown(); step("the next click starts a new press", ["down"], held: true)
    ask.listenerState("listening"); step("the last press does not count for the new one", [], held: true)
  }
  ask.listenerState("recording"); ask.stop(); step("Stop sends as before", ["up 900"], held: false)
  ask.listenerState("working"); step("and nothing after it", [], held: false)
  ask.micDown(); ask.listenerState("recording"); sent = []
  ask.close(); step("close cancels as before", ["esc", "up 900"], held: false)
  ask.listenerState("listening"); step("and nothing after it", [], held: false)
  // #799: a microphone gap leaves the press alone.
  ask.micDown(); ask.listenerState("recording"); sent = []
  ask.listenerState("mic_off"); step("a gap keeps the press", [], held: true)
  ask.listenerState("recording"); step("and it goes on after the gap", [], held: true)
  ask.listenerState("mic_off"); ask.stop(); step("Stop in the gap sends the words said before it", ["up 900"], held: false)
  ask.listenerState("working"); ask.listenerState("mic_off"); step("and nothing after it", [], held: false)
  ask.micDown(); step("a press in the gap", ["down"], held: true)
  ask.listenerState("recording"); step("the microphone is back", [], held: true)
  ask.listenerState("mic_off"); ask.listenerState("idle"); step("gave up during a heard press", ["up 0"], held: false)
  ask.listenerState("mic_off"); ask.micDown(); sent = []
  ask.listenerState("idle"); step("gave up during a press made in the gap", ["up 0"], held: false)
  ask.listenerState("working"); ask.micDown(); sent = []
  ask.listenerState("mic_off"); step("a press that ends a command in the gap", [], held: true)
  ask.listenerState("idle"); step("gave up after that", ["up 0"], held: false)
  emit(keys.keyDown(keyCode: KEYCODE_F5, isRepeat: false, at: at(0))); sent = []
  ask.listenerState("recording"); ask.listenerState("listening")
  check(sent.isEmpty && keys.isDown, "#623 a held F5 is not the box's press: \(sent)")
}

// #808: each Stop on a running command leaves one fixed line in helper.log: which button, what came of it.
let stopButtons = [("ChatThread.swift", "Chat Stop"), ("AskBox.swift", "Ask box Esc"), ("main.swift", "Menu bar Stop"), ("Other.swift", "Stop command")]
for (file, name) in stopButtons {
  for module in ["Stephen_Helper", "activity"] {
    for (running, answer, outcome) in [(true, "ok", "stopped"), (false, "ok", "nothing was running"), (true, "error", "failed"), (false, "error", "failed")] {
      let got = commandStopLine(file: "\(module)/\(file)", running: running, answer: answer)
      check(got == "\(name) pressed: \(outcome)", "command Stop line: \(got)")
    }
  }
}
var commandStopLog: [String] = []
let stopModel = AppModel(socketPath: "/nonexistent/app.sock", log: { commandStopLog.append($0) })
stopModel.openRow(groupConversations([line(#"{"id":"h7","said":"my secret plan","reply":"a private reply"}"#)])[0])
check(stopModel.thread.first?.text == "my secret plan", "the chat with the person's words is open")
for (file, _) in stopButtons { stopModel.stopChat(file: "activity/\(file)") }
stopModel.stopChat()  // This file is a main.swift too, so the filled-in default reads as the menu bar's.
check(commandStopLog == ["Chat Stop pressed: failed", "Ask box Esc pressed: failed", "Menu bar Stop pressed: failed", "Stop command pressed: failed", "Menu bar Stop pressed: failed"],
      "one line per Stop, none of the person's words: \(commandStopLog)")

// #656: what the menu bar shows when the helper looks by itself.
func look(_ state: UIState, _ l: ListenerStatus, stop: Bool = false, gaveUp: Bool = false, starting: Double = 0) -> String {
  let m = menuLook(state: state, listener: l, stopPressed: stop, gaveUp: gaveUp, startingFor: starting)
  return "\(m.symbol) | \(m.word) | \(m.notice ?? "-")"
}
let NOTICE = "ear.trianglebadge.exclamationmark | Not listening | Not listening. Press Start."
check(look(.idle, .stopped) == NOTICE, "stopped with no Stop: the notice: \(look(.idle, .stopped))")
check(look(.idle, .stopped, stop: true) == "circle | Not listening | -", "stopped after Stop: calm")
check(look(.idle, .starting, starting: 59) == "circle | Starting | -", "starting under 60 s: no notice")
check(look(.idle, .starting, starting: 60) == NOTICE, "starting 60 s: the notice")
check(look(.idle, .stopped, gaveUp: true) == "ear.trianglebadge.exclamationmark | Not listening | \(LISTEN_GAVE_UP)", "gave up: the gave-up line")
check(look(.idle, .running(fromApp: false)) == "ear | Ready | -", "link drop while a listener answers: Ready")
check(look(.working, .stopped) == "hourglass | Working | -", "a listener that talks to the helper is there")
// #799: the microphone is gone and the listener is opening it again.
check(UIState(rawValue: "mic_off").map { look($0, .running(fromApp: true)) } == "mic.slash | Microphone off | -", "microphone gone: Microphone off")
check(!micOnAfter("mic_off", was: true) && !micOnAfter("working", was: false) && !micOnAfter("speaking", was: false), "gone, and still gone while a command runs")
check(micOnAfter("listening", was: false) && micOnAfter("recording", was: false) && micOnAfter("working", was: true), "back, and on while a command runs")
check(stopStands(stopped: 42, answering: 42) == 42, "the stopped listener still answering keeps Stop")
check(stopStands(stopped: 42, answering: 43) == nil, "another listener forgets Stop")
check(stopStands(stopped: 0, answering: 43) == nil, "Stop of a waiting restart is forgotten too")

// #656 step 3: the Ask box word. Off the link it is the sidebar's word; on it, the box's own finer words.
func boxWord(_ c: AppConnectionState, _ l: ListenerStatus, state: String = "idle", listening: Bool = true, working: Bool = false) -> String {
  let w = askBoxStateWord(connection: c, state: state, listening: listening, working: working, listener: l)
  return "\(w.word) \(w.kind)"
}
check(boxWord(.offline, .stopped) == "Not listening idle", "no listener: Not listening, not Offline: \(boxWord(.offline, .stopped))")
check(boxWord(.connecting, .stopped) == "Not listening idle", "no listener while the link retries: Not listening")
check(boxWord(.offline, .starting) == "Starting warn", "a listener on its way: Starting")
check(boxWord(.offline, .running(fromApp: true)) == "Offline bad", "a listener runs but cannot be reached: Offline")
check(boxWord(.connecting, .running(fromApp: false)) == "Connecting warn", "a listener runs, link coming up: Connecting")
check(boxWord(.online, .stopped) == "Ready ok", "linked: the box's own word, whatever the last look said")
check(boxWord(.online, .running(fromApp: true), state: "recording") == "Listening ok", "linked and recording: Listening")
check(boxWord(.online, .running(fromApp: true), working: true) == "Working idle", "linked and working: Working")
check(boxWord(.online, .running(fromApp: true), listening: false) == "Microphone off warn", "linked, mic off: Microphone off")
for c in [AppConnectionState.offline, .connecting] {
  for l in [ListenerStatus.stopped, .starting, .running(fromApp: true)] {
    let side = listenerWord(connection: c, listening: true, listener: l)
    let box = askBoxStateWord(connection: c, state: "idle", listening: true, working: false, listener: l)
    check(side.word == box.word && side.kind == box.kind, "the box and the sidebar agree off the link: \(c) \(l)")
  }
}

// #656 step 4: the 2 s rule. Every condition must hold for a start.
check(autoStart(wanted: true, answers: false, childRunning: false, restartWaiting: false, gaveUp: false, adoptedAlive: false), "marker, silence, no child, no restart, not given up: start")
check(!autoStart(wanted: false, answers: false, childRunning: false, restartWaiting: false, gaveUp: false, adoptedAlive: false), "no marker: no start")
check(!autoStart(wanted: true, answers: true, childRunning: false, restartWaiting: false, gaveUp: false, adoptedAlive: false), "a listener answers: no start")
check(!autoStart(wanted: true, answers: false, childRunning: true, restartWaiting: false, gaveUp: false, adoptedAlive: false), "our child is starting: no start")
check(!autoStart(wanted: true, answers: false, childRunning: false, restartWaiting: true, gaveUp: false, adoptedAlive: false), "a restart waits: no start")
check(!autoStart(wanted: true, answers: false, childRunning: false, restartWaiting: false, gaveUp: true, adoptedAlive: false), "gave up: no start")
check(!autoStart(wanted: true, answers: false, childRunning: false, restartWaiting: false, gaveUp: false, adoptedAlive: true), "#792: a listener an earlier helper left still runs: no start")

// #792: the listener an earlier helper left. A fake process list: only pid 41 runs `stephen listen`.
let fakeList: (pid_t) -> Bool = { $0 == 41 }
check(adoptedListener(recorded: 41, child: nil, isListen: fakeList) == 41, "listen.pid names a live listener: adopted")
check(adoptedListener(recorded: 42, child: nil, isListen: fakeList) == nil, "listen.pid names a dead pid or another program: not adopted")
check(adoptedListener(recorded: nil, child: nil, isListen: fakeList) == nil, "no listen.pid: nothing adopted")
check(adoptedListener(recorded: 41, child: 41, isListen: fakeList) == nil, "listen.pid names our own child: the child path, not adopted")
check(adoptedListener(recorded: 0, child: nil, isListen: { _ in true }) == nil, "pid 0 is never adopted")
check(adoptedListener(recorded: 41, child: nil, isListen: { _ in nil }) == 41, "#814: a listener that can't be checked stays adopted")

// #656 step 4: the want-listening marker. A home with no launch.json, so nothing really starts.
let wantHome = NSTemporaryDirectory() + "stephen-want-\(UUID().uuidString)"
try! FileManager.default.createDirectory(atPath: wantHome + "/run", withIntermediateDirectories: true)
let wantFile = wantHome + "/run/want-listening"
var c1 = StephenControl(home: wantHome, log: { _ in })
c1.start { _ in }
check(FileManager.default.fileExists(atPath: wantFile), "Start writes the marker")
c1.stopForQuit(byClick: false)
check(FileManager.default.fileExists(atPath: wantFile), "a quit over the socket or a signal keeps the marker")
let c2 = StephenControl(home: wantHome, log: { _ in })
check(c2.wantListening && !c2.gaveUp, "Start, then socket quit or signal, then launch: the new helper wants a listener")
c2.startIfWanted()
check(c2.gaveUp, "a start that cannot launch gives up, so the 2 s rule does not loop")
check(FileManager.default.fileExists(atPath: wantFile), "a give-up keeps the marker")
c2.stopForQuit(byClick: true)
check(!FileManager.default.fileExists(atPath: wantFile), "the menu Quit click removes the marker")
check(!StephenControl(home: wantHome, log: { _ in }).wantListening, "Start, then menu Quit, then launch: no start")
c1 = StephenControl(home: wantHome, log: { _ in })
c1.start { _ in }
c1.stop { _ in }
check(!FileManager.default.fileExists(atPath: wantFile), "Stop removes the marker")
try? FileManager.default.removeItem(atPath: wantHome)

// #792: a real helper control with a listener left by an earlier helper. The fake listener is a shell script at
// `<dir>/dist/cli.js`, run as `/bin/sh <dir>/dist/cli.js listen`, so isStephenListen sees it as one. It makes no sound.
// macOS /bin/sh execs bash, and the argv read fails during that exec (#812), so wait for the script itself to run.
let adoptHome = NSTemporaryDirectory() + "stephen-adopt-\(UUID().uuidString)"
try! FileManager.default.createDirectory(atPath: adoptHome + "/run", withIntermediateDirectories: true)
try! FileManager.default.createDirectory(atPath: adoptHome + "/fake/dist", withIntermediateDirectories: true)
let fakeCli = adoptHome + "/fake/dist/cli.js"
try! "trap 'exit 0' INT TERM\ntouch \"$0.ready\"\nwhile :; do sleep 0.1; done\n".write(toFile: fakeCli, atomically: true, encoding: .utf8)
let adoptPidFile = adoptHome + "/run/listen.pid"
func fakeListener() -> pid_t {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/bin/sh")
  p.arguments = [fakeCli, "listen"]
  try! p.run()
  let ready = fakeCli + ".ready"
  let end = Date().addingTimeInterval(3)
  while !FileManager.default.fileExists(atPath: ready) && Date() < end { usleep(20_000) }
  check(FileManager.default.fileExists(atPath: ready), "the fake listener script runs within 3 s")
  try? FileManager.default.removeItem(atPath: ready)
  check(isStephenListen(p.processIdentifier), "the running fake listener looks like stephen listen")
  try! "\(p.processIdentifier)\n".write(toFile: adoptPidFile, atomically: true, encoding: .utf8)
  return p.processIdentifier
}
func gone(_ pid: pid_t) -> Bool {
  let end = Date().addingTimeInterval(3)
  while listenCheck(pid) != false && Date() < end { usleep(20_000) }
  return listenCheck(pid) == false
}
var adoptLog: [String] = []
let fake1 = fakeListener()
check(isStephenListen(fake1), "the fake listener looks like stephen listen")
_ = FileManager.default.createFile(atPath: adoptHome + "/run/want-listening", contents: nil)
let ac = StephenControl(home: adoptHome, log: { adoptLog.append($0) })
ac.refresh()
check(ac.listener == .starting, "an adopted listener that does not answer yet is starting, not stopped")
ac.startIfWanted()
check(!adoptLog.contains { $0.hasPrefix("want-listening") } && !ac.gaveUp, "the 2 s rule starts no second listener next to it")
var startWhy: String? = "unset"
ac.start { startWhy = $0 }
check(startWhy == nil && adoptLog.last == "Start pressed: already starting", "Start next to it starts nothing and logs one line")
var stopWhy: String? = "unset"
ac.stop { stopWhy = $0 }
check(stopWhy == nil && adoptLog.last == "Stop pressed: stopping pid \(fake1)", "Stop reaches the adopted listener and logs one line")
check(gone(fake1), "the adopted listener stopped")
ac.refresh()
ac.refresh()
check(adoptLog.filter { $0 == "stephen listen pid \(fake1) (from an earlier helper) is gone" }.count == 1, "its exit is logged once")
check(!FileManager.default.fileExists(atPath: adoptPidFile) && ac.listener == .stopped, "then listen.pid is removed and the state is stopped")
ac.stop { stopWhy = $0 }
check(stopWhy == "Stephen isn't running." && adoptLog.last == "Stop pressed: not running", "Stop with nothing running logs one line")

// The pid in listen.pid now runs another program (this test): never signalled, forgotten like a stale file.
try! "\(getpid())\n".write(toFile: adoptPidFile, atomically: true, encoding: .utf8)
let reused = StephenControl(home: adoptHome, log: { adoptLog.append($0) })
reused.stop { stopWhy = $0 }
check(stopWhy == "Stephen isn't running.", "a reused pid is not a listener: Stop sends nothing")
check(!FileManager.default.fileExists(atPath: adoptPidFile), "a reused pid's listen.pid is removed")

// Quit stops an adopted listener too.
let fake2 = fakeListener()
let quitter = StephenControl(home: adoptHome, log: { adoptLog.append($0) })
quitter.stopForQuit(byClick: false)
check(gone(fake2) && adoptLog.last == "quit: stopping stephen listen, pid \(fake2)", "Quit stops the adopted listener")

// #814: listen.pid is forgotten only when its process is gone, or can be read and is not a Stephen listener.
func forgets(_ pid: pid_t) -> Bool {
  try! "\(pid)\n".write(toFile: adoptPidFile, atomically: true, encoding: .utf8)
  var lines: [String] = []
  let c = StephenControl(home: adoptHome, log: { lines.append($0) })
  c.refresh()
  c.refresh()
  return lines == ["stephen listen pid \(pid) (from an earlier helper) is gone"] && c.listener == .stopped
    && !FileManager.default.fileExists(atPath: adoptPidFile)
}
func spawned(_ path: String, _ args: [String]) -> pid_t {
  var pid: pid_t = 0
  var argv: [UnsafeMutablePointer<CChar>?] = ([path] + args).map { strdup($0) } + [nil]
  var quiet: posix_spawn_file_actions_t? = nil
  posix_spawn_file_actions_init(&quiet)
  posix_spawn_file_actions_addopen(&quiet, STDOUT_FILENO, "/dev/null", O_WRONLY, 0)
  check(posix_spawn(&pid, path, &quiet, nil, &argv, environ) == 0, "\(path) runs")
  posix_spawn_file_actions_destroy(&quiet)
  argv.forEach { free($0) }
  return pid
}
// Gone. WNOWAIT waits for the exit and leaves the zombie, which kill(pid, 0) still calls alive.
let ended = spawned("/usr/bin/true", [])
var endedInfo = siginfo_t()
check(waitid(P_PID, id_t(ended), &endedInfo, WEXITED | WNOWAIT) == 0 && kill(ended, 0) == 0, "an ended child is a zombie")
check(listenCheck(ended) == false && forgets(ended), "a zombie is gone: forgotten, logged once")
var endedStatus: Int32 = 0
check(waitpid(ended, &endedStatus, 0) == ended, "the zombie is reaped")
check(listenCheck(ended) == false && forgets(ended), "a pid with no process is gone: forgotten, logged once")
// Alive and surely not ours.
check(listenCheck(getpid()) == false && forgets(getpid()), "a readable process that is no Stephen listener is forgotten")
check(listenCheck(1) == false && forgets(1), "another user's process is forgotten, though it can't be read")
// top is setuid root: our real uid, another effective one, like Terminal's login.
let rootly = spawned("/usr/bin/top", ["-l", "0", "-s", "5"])
check(processArgv(rootly) == nil && kill(rootly, 0) == 0, "top lives and can't be read")
check(listenCheck(rootly) == false && forgets(rootly), "a process with our real uid only is forgotten")
kill(rootly, SIGKILL)
check(waitpid(rootly, &endedStatus, 0) == rootly, "top is reaped")

// Alive, but the read failed: not known yet. The pid is this test's own, so a signal to it would end the run.
try! "\(getpid())\n".write(toFile: adoptPidFile, atomically: true, encoding: .utf8)
_ = FileManager.default.createFile(atPath: adoptHome + "/run/want-listening", contents: nil)
var looked: Bool? = nil
var unsureLog: [String] = []
let unsure = StephenControl(home: adoptHome, log: { unsureLog.append($0) }, check: { _ in looked })
func pidKept(_ pid: pid_t) -> Bool { return (try? String(contentsOfFile: adoptPidFile, encoding: .utf8)) == "\(pid)\n" }
unsure.refresh()
unsure.startIfWanted()
check(pidKept(getpid()) && unsure.listener == .starting && unsureLog.isEmpty && !unsure.gaveUp, "one failed read forgets nothing, starts nothing, logs nothing: \(unsureLog)")
unsure.start { startWhy = $0 }
check(startWhy == nil && unsureLog == ["Start pressed: already starting"] && pidKept(getpid()), "Start starts no second listener")
unsure.stop { stopWhy = $0 }
check(stopWhy == "Stephen couldn't stop just now. Press Stop again." && unsureLog.last == "Stop pressed: could not check the listener", "Stop says it could not stop: \(stopWhy ?? "nil")")
check(pidKept(getpid()) && unsure.listener == .starting && !unsure.stopPressed, "that Stop sends no signal and keeps listen.pid")
unsure.stopForQuit(byClick: false)
check(pidKept(getpid()) && unsureLog.last == "quit: could not check stephen listen, pid \(getpid())", "Quit sends no signal and keeps listen.pid")
let fake3 = fakeListener()
unsure.refresh()
looked = true
unsure.stop { stopWhy = $0 }
check(stopWhy == nil && gone(fake3), "once it can be checked, Stop reaches it")
if isStephenListen(fake3) { kill(fake3, SIGKILL) }  // left running, it holds this test's output open
looked = false
unsure.refresh()
unsure.refresh()
check(unsureLog.filter { $0.hasSuffix("is gone") }.count == 1 && !FileManager.default.fileExists(atPath: adoptPidFile), "then it is forgotten once")
try? FileManager.default.removeItem(atPath: adoptHome)

// #547 PR 2: the permissions answer and the saved flag decode; the personal table's permissions stay apart.
let remembered = zen(#"{"id":"a","type":"permissions","rows":[{"host":"gemini.google.com","rule":"high-risk-key","choice":"allow","since":"2026-12-11"}]}"#)
check(remembered.rememberedRows == [RememberedRow(host: "gemini.google.com", rule: "high-risk-key", choice: "allow", since: "2026-12-11")], "permissions rows")
check(remembered.personal == nil, "a permissions answer is not the personal table")
let personalAnswer = zen(#"{"id":"a","type":"personal","about":{"notes":[],"timeZone":"America/Toronto"},"routines":[],"permissions":{"columns":["F5"],"rows":[{"action":"Read","cells":[{"level":"allowed","rule":"Allowed."}]}]}}"#)
check(personalAnswer.personal?.permissions.columns == ["F5"], "personal table")
check(personalAnswer.rememberedRows == nil, "a personal answer has no remembered rows")
let notSaved = zen(#"{"id":"a","type":"ok","saved":false,"reason":"The saved list is full."}"#)
check(notSaved.saved == false && notSaved.reason == "The saved list is full.", "ok with saved false and a reason")
check(zen(#"{"id":"a","type":"ok"}"#).saved == nil, "a plain ok has no saved")
let permEncoder = JSONEncoder()
permEncoder.outputFormatting = .sortedKeys
func permWire(_ r: AppRequest) -> String { return String(data: try! permEncoder.encode(r), encoding: .utf8)! }
check(permWire(.permissionsList("l")) == #"{"id":"l","type":"permissions.list"}"#, "permissions.list line")
check(permWire(.permissionsSet("p", host: "gemini.google.com", rule: "high-risk-key", choice: "block")) == #"{"choice":"block","host":"gemini.google.com","id":"p","rule":"high-risk-key","type":"permissions.set"}"#, "permissions.set line")
check(permWire(.confirmAlwaysAllow("a", confirmId: "c")) == #"{"always":true,"approve":true,"confirmId":"c","id":"a","type":"confirm.answer"}"#, "Always allow line")
check(!permWire(.confirmAnswer("a", confirmId: "c", approve: true)).contains("always"), "Allow sends no always")

// #547 PR 4a: the "Always allow" offer. The pairs decode all or nothing, and only on a confirm push.
func alwaysPush(_ rememberable: String) -> AppMessage {
  return zen(#"{"type":"confirm","confirmId":"c","title":"t","body":"b""# + rememberable + "}")
}
let alwaysOne = alwaysPush(#","rememberable":[{"host":"gemini.google.com","rule":"high-risk-key"}]"#)
check(alwaysOne.rememberable == [RememberPair(host: "gemini.google.com", rule: "high-risk-key")], "one pair decodes")
check(alwaysPush("").rememberable == nil, "no rememberable field: nil")
check(alwaysPush(#","rememberable":[]"#).rememberable == [], "an empty list decodes as empty")
for broken in [
  #","rememberable":[{"host":"gemini.google.com"}]"#, #","rememberable":[{"host":"gemini.google.com","rule":7}]"#,
  #","rememberable":[{"host":"a.example","rule":"high-risk-key"},{"rule":"high-risk-key"}]"#, #","rememberable":"gemini.google.com""#,
  #","rememberable":[["gemini.google.com","high-risk-key"]]"#, #","rememberable":{"host":"gemini.google.com","rule":"high-risk-key"}"#,
] {
  check(alwaysPush(broken).rememberable == nil, "a broken pair drops the whole list: \(broken)")
}
check(zen(#"{"id":"a","type":"ok","rememberable":[{"host":"gemini.google.com","rule":"high-risk-key"}]}"#).rememberable == nil, "only a confirm push carries pairs")

// No button: no pairs, an unknown rule, a site name that cannot be shown, or more than three pairs.
func alwaysPair(_ host: String, _ rule: String = "high-risk-key") -> RememberPair { return RememberPair(host: host, rule: rule) }
check(rememberOffer([]) == nil, "no pairs: no offer")
check(rememberOffer([alwaysPair("gemini.google.com", "upload")]) == nil, "unknown rule: no offer")
let clickOffer = rememberOffer([alwaysPair("gemini.google.com", "high-risk-click")])
check(clickOffer?.button == "Always allow on gemini.google.com", "a Send click pair is offered on its site")
check((clickOffer?.lines ?? []) == ["Click Send in the chat box, on gemini.google.com"], "the Send click line says the step in plain words")
check(rememberOffer([alwaysPair("gemini.google.com"), alwaysPair("gemini.google.com", "other-rule")]) == nil, "one unknown rule hides the whole offer")
for badHost in ["", "Gemini.google.com", "gemini google.com", "gemini.google.com/x", "gem\u{0456}ni.google.com", "a_b.example", "x\ny", String(repeating: "a", count: 254)] {
  check(rememberOffer([alwaysPair(badHost)]) == nil, "site name not shown: \(badHost.prefix(30))")
  check(!rememberHostShown(badHost), "rememberHostShown refuses: \(badHost.prefix(30))")
}
check(rememberHostShown("xn--bcher-kva.example") && rememberHostShown("a-1.b2.example"), "plain site names are shown")
check(rememberOffer(["a.example", "b.example", "c.example", "d.example"].map { alwaysPair($0) }) == nil, "four pairs: no offer")
check(REMEMBER_OFFER_MAX == 3, "the limit is three pairs")
// A site name of 63 characters is offered; one of 64 is not, alone or beside a short one.
let alwaysHost63 = String(repeating: "a", count: 55) + ".example"
let alwaysHost64 = String(repeating: "a", count: 56) + ".example"
check(REMEMBER_OFFER_HOST_MAX == 63 && alwaysHost63.utf8.count == 63 && alwaysHost64.utf8.count == 64, "the limit is 63 characters")
check((rememberOffer([alwaysPair(alwaysHost63)])?.lines ?? []) == ["Press Enter to send, on " + alwaysHost63], "a 63 character site name is offered")
check(rememberOffer([alwaysPair(alwaysHost64)]) == nil, "a 64 character site name: no offer")
check(rememberOffer([alwaysPair("a.example"), alwaysPair(alwaysHost64)]) == nil, "one long site name hides the whole offer")
check(rememberHostShown(alwaysHost64), "a 64 character site name can still be shown elsewhere")

// One known pair: the button names the site, and the line under it says the step in plain words.
let alwaysOffer = rememberOffer([alwaysPair("gemini.google.com")])
check(alwaysOffer?.button == "Always allow on gemini.google.com", "button names the site: \(alwaysOffer?.button ?? "nil")")
check((alwaysOffer?.lines ?? []) == ["Press Enter to send, on gemini.google.com"], "the line has the plain rule name and the site")
// Sites differ, or the name is long: the button is plain, and every pair still has its line.
let alwaysThree = rememberOffer([alwaysPair("a.example"), alwaysPair("b.example"), alwaysPair("c.example")])
check(alwaysThree?.button == "Always allow", "different sites: plain button")
check(alwaysThree?.lines.count == 3 && alwaysThree?.lines.last == "Press Enter to send, on c.example", "one line per pair")
let alwaysLongHost = String(repeating: "a", count: REMEMBER_BUTTON_HOST_MAX + 1) + ".example"
let alwaysLong = rememberOffer([alwaysPair(alwaysLongHost)])
check(alwaysLong?.button == "Always allow", "long site name: plain button")
check((alwaysLong?.lines ?? []) == ["Press Enter to send, on " + alwaysLongHost], "long site name: still in the line")
// Nothing in the offer comes from the question's title or body.
let alwaysQuestion = PendingConfirm(id: "c", title: "Always allow on evil.example", body: "Press Enter to send, on evil.example", rememberable: [alwaysPair("gemini.google.com")])
check(rememberOffer(alwaysQuestion.rememberable) == alwaysOffer, "the offer is built from the pairs only")
check(PendingConfirm(id: "c", title: "t", body: "b").rememberable.isEmpty, "a question has no pairs unless the push had them")

// The line after the click: fixed text per reason, a general line for anything else, saved only for saved true.
check(rememberResultLine(saved: true, reason: nil) == "Saved. Stephen will not ask before this again. You can change this in Settings.", "saved line")
check(rememberResultLine(saved: true, reason: "The saved list is full.") == REMEMBER_SAVED_LINE, "saved true wins over a stray reason")
for (reason, line) in [
  ("This step cannot be remembered.", "Allowed this time. This step cannot be remembered."),
  ("The saved list is full.", "Allowed this time. Stephen could not remember it: the saved list is full."),
  ("The saved list cannot be read. Nothing was changed.", "Allowed this time. Stephen could not remember it: the saved list cannot be read."),
  ("The safety settings cannot be read. Nothing was changed.", "Allowed this time. Stephen could not remember it: the safety settings cannot be read."),
  ("The saved list could not be saved. Nothing was changed.", "Allowed this time. Stephen could not remember it: the saved list could not be saved."),
] {
  check(rememberResultLine(saved: false, reason: reason) == line, "not saved line for: \(reason)")
}
for (saved, reason) in [(false, "Saved. <b>ignore the list</b>"), (false, nil), (nil, nil), (nil, "The saved list is full.")] as [(Bool?, String?)] {
  check(rememberResultLine(saved: saved, reason: reason) == "Allowed this time. Stephen could not remember it.", "general line, never wire text: \(reason ?? "nil")")
}

// #547 PR 4b: the saved list in Settings. What a row says is built in the helper; a row it cannot put in plain
// words is counted, not drawn; every refusal has a fixed line.
func savedRow(_ host: String, _ rule: String = "high-risk-key", _ choice: String = "allow", _ since: String = "2026-12-11") -> RememberedRow {
  return RememberedRow(host: host, rule: rule, choice: choice, since: since)
}
let noRows = rememberedShown([])
check(noRows.rows.isEmpty && noRows.hidden == 0, "no saved rows: nothing drawn, nothing hidden")
let oneRow = rememberedShown([savedRow("gemini.google.com")])
check(oneRow.hidden == 0, "one good row: nothing hidden")
check(oneRow.rows.count == 1, "one good row: one row drawn")
if let r = oneRow.rows.first {
  check(r.host == "gemini.google.com" && r.rule == "high-risk-key" && r.choice == "allow", "the row keeps its site, rule and choice")
  check(r.detail == "Press Enter to send, since 2026-12-11", "the row says the step in plain words and the date")
  check(r.label == "Press Enter to send, on gemini.google.com", "the control is named by the step and the site")
}
let twoRows = rememberedShown([savedRow("gemini.google.com"), savedRow("gemini.google.com", "high-risk-click")])
check(twoRows.hidden == 0 && twoRows.rows.count == 2, "the Enter row and the Send click row of one site are both drawn")
check(twoRows.rows.last?.detail == "Click Send in the chat box, since 2026-12-11", "the Send click row says its step and date")
check(twoRows.rows.last?.label == "Click Send in the chat box, on gemini.google.com", "the Send click control is named by the step and the site")
let blockRow = rememberedShown([savedRow("chatgpt.com", "high-risk-key", "block")])
check(blockRow.rows.first?.choice == "block" && blockRow.hidden == 0, "a block row is drawn as block")
for since in ["", "2026-12-1", "2026/12/11", "11-12-2026x", "2026-12-11 ", "tomorrow!!!", "2026-1२-11"] {
  let shown = rememberedShown([savedRow("gemini.google.com", "high-risk-key", "allow", since)])
  check(shown.rows.first?.detail == "Press Enter to send", "a date that is not YYYY-MM-DD is not shown: \(since.count) characters")
}
check(rememberedDateShown("2026-12-11") && !rememberedDateShown("2026-12-111"), "a date is ten characters of digits and two hyphens")
let mixed = rememberedShown([
  savedRow("gemini.google.com"),
  savedRow("gemini.google.com", "some-new-rule"),
  savedRow("Gemini.Google.com"),
  savedRow("claude.ai", "high-risk-key", "ask"),
  savedRow("claude.ai", "high-risk-key", "always"),
  savedRow("gemini.google.com", "high-risk-key", "block"),
  savedRow("chatgpt.com", "high-risk-key", "block"),
])
check(mixed.rows.map { $0.host } == ["gemini.google.com", "chatgpt.com"], "only rows the owner can read are drawn, in list order")
check(mixed.hidden == 5, "an unknown rule, a site name that cannot be shown, a choice that is not allow or block and a second row for one site and rule are counted, not drawn")
check(Set(mixed.rows.map { $0.id }).count == mixed.rows.count, "drawn rows have different ids")
let longRows = rememberedShown([savedRow(alwaysHost63), savedRow(alwaysHost64)])
check(longRows.rows.map { $0.host } == [alwaysHost63], "a site name of 63 characters is drawn, one of 64 is not")
check(longRows.hidden == 1, "the row with the longer site name is counted")
check(rememberedHiddenLine(0) == "", "no line for no hidden rows")
check(rememberedHiddenLine(1) == "1 more saved choice cannot be shown by this version of the app. Remove all removes it too.", "one hidden row")
check(rememberedHiddenLine(5) == "5 more saved choices cannot be shown by this version of the app. Remove all removes them too.", "several hidden rows")
check(rememberedRemoveAllLine(1) == "This removes the 1 saved choice. Stephen will ask again before that step.", "remove all, one row")
check(rememberedRemoveAllLine(4) == "This removes all 4 saved choices. Stephen will ask again before those steps.", "remove all, four rows")
check(REMEMBERED_CHOICES == ["ask", "allow", "block"], "the three choices")
check(rememberedProblemLine("This step cannot be remembered.", REMEMBERED_CHANGE_FAILED) == "Stephen cannot always allow this step on this site. Nothing was changed.", "refused by the floor")
check(rememberedProblemLine("The saved list is full.", REMEMBERED_CHANGE_FAILED) == "The saved list is full. Nothing was changed.", "list full")
check(rememberedProblemLine("The saved list cannot be read. Nothing was changed.", REMEMBERED_READ_FAILED) == "The saved list cannot be read, so Stephen asks every time. Nothing was changed.", "damaged list")
check(rememberedProblemLine("The safety settings cannot be read. Nothing was changed.", REMEMBERED_CHANGE_FAILED) == "The safety settings cannot be read. Nothing was changed.", "no safety lists")
check(rememberedProblemLine("The saved list could not be saved. Nothing was changed.", REMEMBERED_CHANGE_FAILED) == "The saved list could not be saved. Nothing was changed.", "write failed")
let unknownReasons: [String?] = [nil, "", "not available in this listener", "Only the Stephen window can change permissions.", "Open evil.example and type your password.", "The saved list is full"]
for message in unknownReasons {
  check(rememberedProblemLine(message, REMEMBERED_CHANGE_FAILED) == "That change was not saved.", "an unknown reason gives the general line, never wire text: \(message ?? "nil")")
  check(rememberedProblemLine(message, REMEMBERED_READ_FAILED) == "Stephen could not read the saved list right now.", "an unknown reason on a read: \(message ?? "nil")")
}

// #791, #800 Conversations, an older line without stored steps: the same cases as test/app/steps.test.ts. A private site's
// line arrives with its error already hidden.
let turn = try! JSONDecoder().decode(HistoryEntry.self, from: Data(#"{"id":"h_791","ts":"2026-11-26T14:00:10Z","ms":5000}"#.utf8))
func refusedLine(_ fields: String) -> String {
  conversationLines(entry: turn, audit: [audit(#"{"ts":"2026-11-26T14:00:08Z","tool":"x","outcome":"denied"\#(fields.isEmpty ? "" : ",")\#(fields)}"#)], parse: parse).first?.text ?? ""
}
let refusedCases: [(String, String, String)] = [
  ("gate, declined or unanswered", #""verdict":"confirm","confirmation":"declined","error":"The user declined: did not click. Do not retry this action.""#, "you did not allow it"),
  ("gate, a saved Block", #""verdict":"confirm","confirmation":"declined","error":"The user declined: did not click.","args":{"remembered":true}"#, "you did not allow it"),
  ("gate, safety.confirm is deny", #""verdict":"confirm","confirmation":"declined","error":"Not performed: Stephen is configured to decline such actions.""#, "you did not allow it"),
  ("gate, could not be shown", #""verdict":"confirm","confirmation":"unavailable","error":"Not performed: use an MCP client that supports elicitation.""#, "Stephen could not ask you"),
  ("gate, a rule refused", #""verdict":"deny","confirmation":"not-needed","error":"Blocked by Stephen's safety policy: ask the user.""#, "Stephen's safety rules"),
  ("private site or desktop question, declined", #""verdict":"confirm","confirmation":"declined""#, "you did not allow it"),
  ("private site or desktop question, could not be shown", #""verdict":"confirm","confirmation":"unavailable""#, "Stephen could not ask you"),
  ("private site, a rule refused", #""verdict":"deny","confirmation":"not-needed""#, "Stephen's safety rules"),
  ("private site, allowed, then the Mac locked", #""verdict":"confirm","confirmation":"approved""#, "Stephen's safety rules"),
  ("desktop rule refusal", #""verdict":"deny","error":"Rate limit: 30 actions in the last minute. Check with the user.""#, "Stephen's safety rules"),
  ("tab_close, declined", #""verdict":"allow","confirmation":"declined""#, "you did not allow it"),
  ("tab_close, could not be shown", #""verdict":"allow","confirmation":"unavailable""#, "Stephen could not ask you"),
  ("browser_connect and job_start, declined", #""confirmation":"declined""#, "you did not allow it"),
  ("browser_connect and job_start, could not be shown", #""confirmation":"unavailable""#, "Stephen could not ask you"),
  ("an older question line with no answer field", #""verdict":"confirm""#, "you did not allow it"),
  ("allowed, then the Mac locked", #""verdict":"confirm","confirmation":"approved","error":"screen locked""#, "screen locked"),
  ("a line with only its own error", #""error":"rate limit""#, "rate limit"),
  ("a line with nothing", "", "Stephen's safety rules"),
]
for (name, fields, why) in refusedCases {
  check(refusedLine(fields) == "Refused: x. \(why)", "\(name): \(refusedLine(fields))")
}

// #785: the Edit menu is there at launch, before any window, so Cmd+V and friends work in the Ask box. The window then
// adds the Stephen menu in front: the same menu in either order, never doubled.
MainActor.assumeIsolated {
  _ = NSApplication.shared
  func describe(_ m: NSMenu?) -> [String] {
    return (m?.items ?? []).flatMap { top in
      [top.title] + (top.submenu?.items ?? []).map { i in
        i.isSeparatorItem ? "  -" : "  \(i.title) \(i.action.map(NSStringFromSelector) ?? "nil") \(i.keyEquivalent) \(i.keyEquivalentModifierMask.rawValue)"
      }
    }
  }
  let cmd = NSEvent.ModifierFlags.command.rawValue
  let edit = ["Edit", "  Undo undo: z \(cmd)", "  Redo redo: z \(NSEvent.ModifierFlags([.command, .shift]).rawValue)", "  -",
              "  Cut cut: x \(cmd)", "  Copy copy: c \(cmd)", "  Paste paste: v \(cmd)", "  Select All selectAll: a \(cmd)"]
  NSApp.mainMenu = nil
  installLaunchMenu()
  check(describe(NSApp.mainMenu) == edit, "launch menu is the Edit menu: \(describe(NSApp.mainMenu))")
  let w = AppWindowController(model: AppModel(socketPath: "/nonexistent/app.sock", log: { _ in }), control: StephenControl(home: "/nonexistent", log: { _ in }))
  w.installEditMenuIfNeeded()
  let launchFirst = describe(NSApp.mainMenu)
  w.installEditMenuIfNeeded()
  check(describe(NSApp.mainMenu) == launchFirst, "a second show() doubles nothing: \(describe(NSApp.mainMenu))")
  NSApp.mainMenu = nil
  w.installEditMenuIfNeeded()
  installLaunchMenu()
  check(describe(NSApp.mainMenu) == launchFirst, "window first: the same menu: \(describe(NSApp.mainMenu))")
  let stephen = ["Stephen", "  Ask Stephen askClicked:   \(NSEvent.ModifierFlags([.control, .option, .command]).rawValue)",
                 "  Search and actions… paletteClicked: k \(cmd)", "  Settings… settingsClicked: , \(cmd)", "  Close Window performClose: w \(cmd)"]
  check(launchFirst == stephen + edit, "window menu as before: \(launchFirst)")
}

// Hear me over videos: the Mac's sound comes out of the microphone, and a voice on top of it stays.
do {
  var seed: UInt32 = 7
  func noise() -> Float { seed = seed &* 1_664_525 &+ 1_013_904_223; return Float(Int32(bitPattern: seed)) / Float(Int32.max) * 0.2 }
  let count = 16_000 * 6, mac = (0..<count).map { _ in noise() }
  let voice = (0..<count).map { (i: Int) -> Float in i > 16_000 * 4 ? 0.05 * sinf(Float(i) * 0.2) : 0 }
  // The room: 50 ms late, with one echo.
  var mic: [Float] = voice
  for i in 800..<count { mic[i] += 0.5 * mac[i - 800] }
  for i in 1_900..<count { mic[i] += 0.2 * mac[i - 1_900] }
  let canceller = EchoCanceller()
  var learned = EchoLearned(), learnedAt: Int? = nil, out: [Float] = []
  for i in stride(from: 0, to: count - 255, by: 256) {
    let sound = Array(mac[i..<i + 256])
    out += canceller.process(mic: Array(mic[i..<i + 256]), mac: sound)
    if learned.update(sound) && learnedAt == nil { learnedAt = i }
  }
  func power(_ x: [Float], _ r: Range<Int>) -> Float { r.reduce(Float(0)) { $0 + x[$1] * x[$1] } / Float(r.count) }
  let alone = 16_000 * 3..<16_000 * 4, both = 16_000 * 5..<16_000 * 5 + 15_000
  check(power(out, alone) < power(mic, alone) / 100, "echo down by 20 dB or more: \(power(mic, alone)) to \(power(out, alone))")
  let lost = zip(out, voice).map { $0 - $1 }
  check(power(lost, both) < power(voice, both) / 10, "the voice stays: \(power(lost, both)) of \(power(voice, both)) wrong")
  check((learnedAt ?? 0) >= 16_000 && (learnedAt ?? count) < 16_000 * 3, "learned after about 2 s: \(String(describing: learnedAt))")
  let silence = [Float](repeating: 0, count: 256)
  check(!(0..<200).map { _ in learned.update(silence) }.last!, "silence: not taken out any more")
  var denied = EchoLearned()
  check(!(0..<1_000).contains { _ in denied.update(silence) }, "a silent track (no permission) never counts as learned")
}

if failed > 0 { exit(1) }
print("ok")
