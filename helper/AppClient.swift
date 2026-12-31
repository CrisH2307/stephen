// Stephen Helper: client for `stephen listen`'s app socket (<home>/run/app.sock), used by the Stephen window.
//
// Wire contract: docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13 "app.sock protocol v1", with example lines in
// test/fixtures/app-protocol-v1.jsonl. Newline-delimited JSON, UTF-8, one object per line, at most 256 KiB per line;
// unknown types are ignored; every request carries a client `id` that the response echoes.
//
// Threading: AppConnection does its socket work on background queues and delivers everything on the main queue.
// AppModel is a plain (non-isolated) ObservableObject that is only ever touched on the main thread: by SwiftUI views
// and by the main-queue callbacks below. Nothing here is @MainActor, so no isolation hops are needed.
//
// macOS only (Foundation + Darwin). It reuses LineFramer and Locked from Core.swift.

import Combine
import CryptoKit
import Darwin
import Foundation

// ───────────────────────────── window model ─────────────────────────────

enum AppConnectionState: Equatable {
  case connecting
  case online
  case offline
}

struct ChatBubble: Identifiable, Equatable {
  enum Kind: Equatable {
    /** What the user typed or said (source says which). Right side. */
    case said
    /** Stephen's reply (left side). */
    case reply
    /** A failed command or a refused request. */
    case problem
    /** Small grey status line (busy, stopped). */
    case info
  }
  let id: Int
  let kind: Kind
  let text: String
  /** Small line: time and (older listener) tool names, or where a command came from. */
  let detail: String
  /** What Stephen did for this reply, oldest first. */
  var steps: [ChatStep] = []
  /** Where a .said bubble came from; nil for Stephen's bubbles. Not shown (owner, 2026-11-26). Try again reads this,
   never the text or detail (R10a-2). */
  var source: Source? = nil

  enum Source: Equatable {
    case typed, spoken, wakeWord, phone, cli
    /** A heard command with an unknown or missing source: never treated as typed. */
    case other
    /** A turn of an opened earlier chat, from the store. Never re-sent: Try again reads only .typed. */
    case stored
  }
  /** The saved line of a .stored bubble (#548), for Edit. nil on every other bubble. */
  var entry: HistoryEntry? = nil
}

/// #548: the saved line Edit may change. Only your own stored message with a conversation id; never a reply, a bubble
/// from this session or an older line without a conv.
func editableEntry(_ b: ChatBubble) -> HistoryEntry? {
  guard b.kind == .said, b.source == .stored, let e = b.entry, !e.conv.isEmpty else { return nil }
  return e
}

/// Where a heard (not typed) command came from. Never .typed, even for an unknown or missing source: Try again
/// re-sends only typed bubbles (R10a-2).
func heardSource(_ source: String?) -> ChatBubble.Source {
  switch source {
  case "voice-ptt": return .spoken
  case "voice-wake": return .wakeWord
  case "phone": return .phone
  case "cli": return .cli
  default: return .other
  }
}

/** One line of the action chain. `text` can hold page text (a button label): shown with Text(verbatim:). */
struct ChatStep: Decodable, Equatable {
  let text: String
  /** ok, refused or failed. */
  let status: String
}

/// T6: the line after Stop. A tool that already ran (a click, typed text) can't be taken back, so say so.
func stoppedLine(tools: [String], steps: [ChatStep]) -> String {
  return tools.isEmpty && steps.isEmpty ? "Stopped." : "Stopped. The last browser step may already have happened."
}

/// T6 step 2: Stop leaves jobs alone. Under the stopped line, say how many still run.
func jobsStillRunning(_ n: Int) -> String {
  return n == 1 ? "1 job is still running." : "\(n) jobs are still running."
}

/// #584: the window's own connection failures. The other REQUEST_* sentences are in StephenControl.swift.
let REQUEST_TOO_LARGE = "That request is too big to send. Try a shorter one."

/// R7: what the Home chat says when a send fails and the listener gave no plain sentence.
let CHAT_SEND_FAILED = "Couldn't send that right now."
/// R7: the same for the Memory, Settings, Accounts and Jobs pages.
let MEMORY_CHANGE_FAILED = "Couldn't change your memory right now."
let MEMORY_KEEP_FAILED = "Couldn't keep that memory right now."
let MEMORY_SUGGESTIONS_FAILED = "Couldn't update your memory suggestions right now."
let SETTINGS_LOAD_FAILED = "Couldn't load your settings right now."
let SETTINGS_SAVE_FAILED = "Couldn't save your settings right now."
let BROWSER_SAVE_FAILED = "Couldn't save your browser choice right now."
let RECORDINGS_DELETE_FAILED = "Couldn't delete your recordings right now."
let ACCOUNTS_FAILED = "Couldn't check your accounts right now."
let JOBS_STOP_FAILED = "Couldn't stop that job right now."
let JOBS_EDIT_FAILED = "Couldn't start the edited job right now."
/** U16: the chat's own failure lines, used when the listener sends no plain sentence. */
let CHAT_RESUME_FAILED = "Couldn't continue that chat."
let CHAT_OPEN_FAILED = "Couldn't open that chat. Try again from Conversations."
let CHAT_STOP_FAILED = "Couldn't stop it. Try Stop again."
let PERSONAL_FAILED = "Couldn't read the Personal summary."

/** U16: a reply with no words still gets one plain line. */
func emptyReplyLine(_ outcome: String) -> String {
  return outcome == "error" ? "Stephen couldn't finish that." : "Done."
}

/**
 * R7: a failed action in plain words, never a raw "error". The listener's own sentence is kept because it says what to
 * do ("This conversation changed. Open it again."); a bare word, a code or an exception text gets `fallback` instead.
 * ponytail: "a sentence" means a capital first and a period last; a list of known messages if that ever misfires.
 */
func plainFailure(_ message: String?, _ fallback: String) -> String {
  guard let m = message?.trimmingCharacters(in: .whitespacesAndNewlines), m.first?.isUppercase == true, m.hasSuffix(".") else { return fallback }
  return m
}

/**
 * #808: the helper.log line for a Stop on a running command. Takes no text from the chat or the answer, so the person's
 * words cannot reach the log. The listener answers ok even with nothing to stop, so `running` (what the app showed at
 * the click) tells those two apart.
 */
func commandStopLine(file: String, running: Bool, answer: String) -> String {
  let button: String
  switch file.split(separator: "/").last {
  case "ChatThread.swift": button = "Chat Stop"
  case "AskBox.swift": button = "Ask box Esc"
  case "main.swift": button = "Menu bar Stop"
  default: button = "Stop command"
  }
  return pressedLine(button, answer == "error" ? "failed" : running ? "stopped" : "nothing was running")
}

/** #548: one Conversations row: the turns of one conv in the loaded pages, newest first. A line with no conv is its own. */
struct Conversation: Identifiable, Equatable {
  let conv: String
  let entries: [HistoryEntry]
  var id: String { return conv.isEmpty ? "line." + (entries.first?.id ?? "") : conv }
  var newest: HistoryEntry { return entries[0] }
}

/**
 * #548: group history (newest first) by conv, keeping that order, so the newest conversation comes first.
 * ponytail: only the loaded pages; a long chat whose first turn is on an older page is named by its oldest loaded turn.
 */
func groupConversations(_ history: [HistoryEntry]) -> [Conversation] {
  var order: [String] = []
  var byKey: [String: [HistoryEntry]] = [:]
  for e in history {
    let key = e.conv.isEmpty ? "line." + e.id : e.conv
    if byKey[key] == nil { order.append(key) }
    byKey[key, default: []].append(e)
  }
  return order.map { k in Conversation(conv: byKey[k]![0].conv, entries: byKey[k]!) }
}

/**
 * The owner's names for conversations, by conv id. Kept only in the helper's UserDefaults: no app.sock request
 * and no prompt carries them. ponytail: names of expired conversations stay until Clear history; move them to the
 * history store if the export or the phone needs them.
 */
struct ConversationNames {
  static let key = "conversationNames"
  static let maxChars = 60
  private(set) var byConv: [String: String]
  private let defaults: UserDefaults

  init(_ defaults: UserDefaults = .standard) {
    self.defaults = defaults
    byConv = defaults.dictionary(forKey: Self.key) as? [String: String] ?? [:]
  }

  /** One line, at most 60 characters. nil when empty, so the title goes back to the first message. */
  static func clean(_ raw: String) -> String? {
    let line = raw.split(whereSeparator: { $0.isNewline }).first.map(String.init) ?? ""
    let name = String(line.trimmingCharacters(in: .whitespaces).prefix(maxChars)).trimmingCharacters(in: .whitespaces)
    return name.isEmpty ? nil : name
  }

  mutating func rename(_ conv: String, to raw: String) {
    guard !conv.isEmpty else { return }
    byConv[conv] = Self.clean(raw)
    save()
  }

  /** A continued chat has a new conv (ADR-007 rule 5). It takes the old name; the old conversation keeps it too. */
  mutating func copy(from old: String, to new: String) {
    guard let name = byConv[old], !new.isEmpty, new != old, byConv[new] == nil else { return }
    byConv[new] = name
    save()
  }

  mutating func clear() {
    byConv = [:]
    defaults.removeObject(forKey: Self.key)
  }

  private func save() { defaults.set(byConv, forKey: Self.key) }
}

/** #799: is the microphone on after this `state` push? Working and speaking say nothing about it, so the last answer stays. Pure. */
func micOnAfter(_ state: String, was: Bool) -> Bool {
  switch state {
  case "mic_off": return false
  case "listening", "recording": return true
  default: return was
  }
}

/**
 * Everything the Stephen window shows. Main thread only. Talks to `stephen listen` through one AppConnection while
 * the window is open; retries every few seconds while it can't reach it.
 */
final class AppModel: ObservableObject {
  @Published private(set) var connection: AppConnectionState = .offline
  @Published private(set) var offlineReason: String? = nil
  /** From hello: is the listener's microphone on, and which Claude model it uses. */
  @Published private(set) var listening = false
  @Published private(set) var modelName = ""
  /** Last `state` push: idle / listening / recording / working / speaking. */
  @Published private(set) var state = "idle"

  @Published private(set) var chat: [ChatBubble] = []
  /** Bubbles with an id at or below this belong to an earlier chat (⌘N). The Ask box and Home both show `thread`. */
  @Published private(set) var chatSince = 0
  @Published private(set) var awaitingReplies: Set<String> = []

  @Published private(set) var memory: [MemoryItem] = []
  @Published private(set) var memoryNotice: String? = nil

  @Published private(set) var history: [HistoryEntry] = []
  /** ADR-010: history.versions answers by the entry id a row asked for (versions oldest first, and the expired flag). */
  @Published private(set) var versions: [String: HistoryVersions] = [:]
  /** The entry ids of edits this window sent: their chat.done refreshes Conversations. */
  private var editsInFlight: Set<String> = []
  @Published private(set) var historyMayHaveMore = false
  @Published private(set) var historyNotice: String? = nil
  /** R7: nil until the first history.list answer, then whether the last one worked. Conversations shows loading, empty
   *  and error from it, so a failed list never reads as "Nothing yet". */
  @Published private(set) var historyListOk: Bool? = nil

  @Published private(set) var settingsText = ""
  @Published private(set) var configPath: String? = nil
  @Published private(set) var settingsNotice: String? = nil
  /** voice.aboutMe.name from settings.get, for Home's greeting; empty when not set. */
  @Published private(set) var ownerName = ""
  /** settings.get config.talk; nil until an answer arrives (or the listener is older). */
  @Published private(set) var talk: TalkSettings? = nil
  /** The raw config (voice.wakeWord and so on) for the read-only Settings rows. */
  @Published private(set) var configJSON: AppJSON? = nil
  /** The listener's `replay` push (issue #208): the switch as the recorder reads it, re-read every 2 s and on change. */
  @Published private(set) var replayOn = false
  /**
   * The replay recorder is saving F5 commands: the listener is connected and pushed replay on (issue #48, #208).
   * Drives the "Recording on" sign in the sidebar and the menu bar menu.
   */
  var recordingOn: Bool { connection == .online && replayOn }
  /** ADR-007 v2: the listener's `resume` push. New chat drops an arm left by a refused first Send. */
  private(set) var resumeArmed = false
  /**
   * The earlier chat opened on Home, until its first Send, New chat or a heard command. Opening arms nothing;
   * only that first Send sends chat.resume.
   */
  @Published private(set) var openedConv: String? = nil
  private var openRequest: String?
  @Published private(set) var names = ConversationNames()
  /** The conv Home's title names and renames: the opened chat, then the chat that continued it. nil: no rename. */
  @Published private(set) var namedConv: String? = nil
  /** The resumed command's entry id and the conv it continued, until its chat.done copies the name. */
  private var continuing: (entryId: String, from: String)? = nil

  @Published private(set) var audit: [AuditEntry] = []
  @Published private(set) var auditNotice: String? = nil
  @Published private(set) var auditListOk: Bool? = nil

  @Published private(set) var accounts: [AccountRow] = []
  @Published private(set) var accountsNotice: String? = nil

  @Published private(set) var jobs: [JobRow] = []
  @Published private(set) var jobsNotice: String? = nil
  /** R7d: nil until the first jobs.list answer, then whether the last one worked. The Jobs page shows loading, empty
   *  and error from it, so a failed list never reads as "No jobs yet". */
  @Published private(set) var jobsListOk: Bool? = nil
  /// T6 step 2: the id of the last "Stopped." line. Under it the thread offers "Stop them too" while jobs run.
  @Published private(set) var stoppedBubble: Int? = nil
  /** ADR-010: "Job started: <id>" after an Edit request starts; the dialog never named the id (it is fixed at the start). */
  @Published private(set) var jobStarted: String? = nil

  /** Last `usage` answer; nil until one arrives (and again when the listener doesn't know the request). */
  @Published private(set) var usage: AppUsage? = nil
  /** personal.summary for the Personal page; personalNotice says why it is missing. */
  @Published private(set) var personal: PersonalSummary? = nil
  @Published private(set) var personalNotice: String? = nil
  /**
   * The saved Always allow and Always block choices for Settings (#547 PR 4b): nil until a permissions answer
   * arrives. rememberedNotice is one fixed line about a failed read or change; rememberedBusy while a change is
   * on its way. In the app they are set only in RememberedList.swift (a source check holds that for helper/; the
   * screenshot script outside helper/ fills them with sample rows).
   */
  @Published var remembered: [RememberedRow]? = nil
  @Published var rememberedNotice: String? = nil
  @Published var rememberedBusy = false
  /** Memory page (section 7a): the graph, proposals waiting for Keep/Skip, the memory bar, and why one is missing. */
  @Published private(set) var graphNodes: [GraphNode] = []
  @Published private(set) var graphLinks: [GraphLink] = []
  /** R7: nil until the first memory.graph answer, then whether the last one worked. The Memory page shows loading,
   *  empty and error from it, so a failed read never reads as "Nothing saved yet". */
  @Published private(set) var graphListOk: Bool? = nil
  @Published private(set) var suggestions: [MemoryProposal] = []
  @Published private(set) var memoryUsage: UsageBar? = nil
  @Published private(set) var memoryPageNotice: String? = nil
  /** #148: the item the owner just forgot, not sent yet so Undo can drop it. A quit inside the window keeps the item. */
  @Published private(set) var heldForget: GraphNode? = nil

  /** The gate's questions waiting for a click, oldest first. Cleared when the connection drops (the gate falls back). */
  /// Set only here and in AppConfirm.swift (the Allow / Deny code); a test checks no other file changes it. Not
  /// private(set) since the split: AppConfirm.swift's extension removes the answered question.
  @Published var confirms: [PendingConfirm] = []
  /** Questions this window was shown, so a timeout line is only ever said about one of them. */
  private var shownConfirms = Set<String>()

  let socketPath: String
  let log: (String) -> Void  // internal for AppConfirm.swift
  private let link: AppConnection
  private var pending: [String: (AppMessage) -> Void] = [:]
  private var nextRequest = 1
  private var nextBubble = 1
  /** Who wants the connection ("window", "askbox"); it closes when nobody does. */
  private var users: Set<String> = []
  private var retryItem: DispatchWorkItem? = nil
  private var forgetTimer: DispatchWorkItem? = nil
  /** Wait before the next connect: 3 s, then 6 s, then 10 s while Stephen stays unreachable (#202 C1). */
  private var retryDelay = APP_RETRY_SECONDS
  /** The current wait: how long it is, and how much of it has passed (checked in steps of at most 3 s). */
  private var retryTarget = APP_RETRY_SECONDS
  private var retryWaited = 0.0
  private var socketSeen = false
  private let encoder = JSONEncoder()
  private let decoder = JSONDecoder()
  private let isoFractional = ISO8601DateFormatter()
  private let isoPlain = ISO8601DateFormatter()
  private let dayKeyFormatter = DateFormatter()
  private let timeFormatter = DateFormatter()

  static let historyPageSize = 50
  /// APP_AUDIT_LIMIT_MAX in src/app/protocol.ts: Activity shows the last 24 h, and says so when this many came back.
  static let auditLimit = 200

  init(socketPath: String, log: @escaping (String) -> Void) {
    self.socketPath = socketPath
    self.log = log
    link = AppConnection(path: socketPath)
    isoFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    isoPlain.formatOptions = [.withInternetDateTime]
    dayKeyFormatter.locale = Locale(identifier: "en_US_POSIX")
    dayKeyFormatter.dateFormat = "yyyy-MM-dd"
    timeFormatter.dateStyle = .none
    timeFormatter.timeStyle = .short
    link.onLine = { [weak self] line in self?.receive(line) }
    link.onClosed = { [weak self] in self?.connectionLost() }
  }

  // MARK: window lifecycle

  func opened(_ who: String) {
    users.insert(who)
    retryDelay = APP_RETRY_SECONDS
    if connection != .online { connect() }
  }

  func closed(_ who: String) {
    users.remove(who)
    // A held forget still goes out after its window; sendHeldForget closes the link once it is answered.
    if users.isEmpty && heldForget == nil { link.close() }
  }

  func retry() {
    retryDelay = APP_RETRY_SECONDS
    connect()
  }

  /** Start was clicked: back to the short delay; a waiting retry moves up. */
  func resetRetry() {
    retryDelay = APP_RETRY_SECONDS
    if let item = retryItem {
      item.cancel()
      retryItem = nil
      startWait()
      scheduleRetry()
    }
  }

  var isWorking: Bool { return state == "working" || !awaitingReplies.isEmpty }
  /// T6: Stop is offered while Stephen works or speaks (chat.stop also cuts a spoken reply short).
  var canStop: Bool { return isWorking || state == "speaking" }

  private func connect() {
    if connection == .connecting { return }
    retryItem?.cancel()
    retryItem = nil
    connection = .connecting
    link.open { [weak self] reason in
      guard let self = self else { return }
      if let reason = reason {
        self.goOffline(reason)
        return
      }
      self.request(AppRequest.hello(self.newId())) { [weak self] msg in
        guard let self = self else { return }
        if msg.type == "hello" {
          if let v = msg.version, v != APP_PROTOCOL_VERSION {
            self.log("app.sock: listener speaks protocol \(v), this helper \(APP_PROTOCOL_VERSION)")
          }
          self.listening = msg.listening ?? false
          self.modelName = msg.model ?? ""
          self.offlineReason = nil
          self.connection = .online
          self.retryDelay = APP_RETRY_SECONDS
          self.log("app.sock: connected")
        } else {
          self.link.close()
          self.goOffline(msg.message ?? "unexpected answer to hello")
        }
      }
    }
  }

  private func goOffline(_ reason: String) {
    connection = .offline
    resumeArmed = false
    offlineReason = reason
    startWait()
    scheduleRetry()
  }

  private func startWait() {
    retryWaited = 0
    retryTarget = retryDelay
    retryDelay = nextRetryDelay(retryDelay)
  }

  private func connectionLost() {
    let waiting = pending
    pending = [:]
    awaitingReplies = []
    confirms = []
    shownConfirms = []
    for (id, handler) in waiting { handler(AppMessage(localError: REQUEST_SEND_FAILED, id: id)) }
    if connection == .online { log("app.sock: disconnected") }
    goOffline(users.isEmpty ? "window closed" : "The connection to Stephen ended.")
  }

  private func scheduleRetry() {
    guard !users.isEmpty, retryItem == nil else { return }
    let step = min(APP_RETRY_SECONDS, retryTarget - retryWaited)
    let item = DispatchWorkItem { [weak self] in
      guard let self = self else { return }
      self.retryItem = nil
      guard !self.users.isEmpty, self.connection == .offline else { return }
      self.retryWaited += step
      // Every 3 s while offline: a file check only, no connect. app.sock newly there: connect now, short delay again.
      let seen = FileManager.default.fileExists(atPath: self.socketPath)
      let appeared = seen && !self.socketSeen
      self.socketSeen = seen
      if appeared { self.retryDelay = APP_RETRY_SECONDS }
      if appeared || self.retryWaited >= self.retryTarget { self.connect() } else { self.scheduleRetry() }
    }
    retryItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + step, execute: item)
  }

  // MARK: requests

  func newId() -> String {  // internal for AppConfirm.swift
    let id = "a\(nextRequest)"
    nextRequest += 1
    return id
  }

  /** Send a request; `handler` gets the response, or a local error (a REQUEST_* sentence). */
  func request(_ req: AppRequest, timeout: Double = APP_REQUEST_TIMEOUT_SECONDS, then handler: @escaping (AppMessage) -> Void) {  // internal for AppConfirm.swift
    guard let data = try? encoder.encode(req) else {
      handler(AppMessage(localError: REQUEST_ENCODE_FAILED, id: req.id))
      return
    }
    let line = String(decoding: data, as: UTF8.self)
    pending[req.id] = handler
    if !link.send(line) {
      pending[req.id] = nil
      handler(AppMessage(localError: link.isOpen ? REQUEST_TOO_LARGE : REQUEST_SEND_FAILED, id: req.id))
      return
    }
    let id = req.id
    DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in
      guard let self = self, let h = self.pending.removeValue(forKey: id) else { return }
      h(AppMessage(localError: REQUEST_TIMED_OUT, id: id))
    }
  }

  private func receive(_ line: String) {
    guard let msg = try? decoder.decode(AppMessage.self, from: Data(line.utf8)) else {
      log("app.sock: ignored a malformed line")
      return
    }
    if let id = msg.id, let handler = pending.removeValue(forKey: id) {
      handler(msg)
      return
    }
    switch msg.type {
    case "replay":
      replayOn = msg.on ?? false
    case "state":
      if let s = msg.state {
        assign(\.state, s)
        assign(\.listening, micOnAfter(s, was: listening))
      }
      if state == "idle" { assign(\.awaitingReplies, []) }
    case "resume":
      resumeArmed = msg.armed ?? false
    case "heard":
      // Typed commands are already in the chat; only voice commands are added here, never as .typed: Try again
      // re-sends only typed bubbles (R10a-2).
      if let text = msg.text, msg.source != "app" {
        // The listener never continues an earlier chat from a heard command, so it must not land in one.
        if openedConv != nil || namedConv != nil { newChat() }
        addBubble(.said, text, detail: "", source: heardSource(msg.source))
      }
    case "chat.done":
      chatDone(msg)
    case "confirm":
      if let id = msg.confirmId, !confirms.contains(where: { $0.id == id }) {
        confirms.append(PendingConfirm(id: id, title: msg.title ?? "", body: msg.body ?? "", rememberable: msg.rememberable ?? [], source: msg.source))
        shownConfirms.insert(id)
      }
    case "confirm.end":
      confirms.removeAll { $0.id == msg.confirmId }
      let shown = msg.confirmId.map { shownConfirms.remove($0) != nil } ?? false
      if let line = confirmEndLine(reason: msg.reason, shown: shown) { addBubble(.info, line, detail: "") }
    default:
      break  // unknown types are ignored (protocol v1)
    }
  }

  // MARK: chat

  /** Send typed text. false (and nothing sent) when empty or not connected. */
  @discardableResult
  func sendChat(_ raw: String) -> Bool {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, connection == .online else { return false }
    let text = trimmed.count > APP_CHAT_MAX_CHARS ? String(trimmed.prefix(APP_CHAT_MAX_CHARS)) : trimmed
    addBubble(.said, text, detail: "", source: .typed)
    // ADR-007 rule 1: the owner's first Send after opening an earlier chat arms its resume, right before this
    // chat.send on the same socket. Later Sends are ordinary follow-ups.
    let resumed = openedConv
    let since = chatSince
    if let conv = resumed {
      openedConv = nil
      request(AppRequest.chatResume(newId(), conv: conv)) { [weak self] msg in
        if msg.type == "error" { self?.addBubble(.problem, plainFailure(msg.message, CHAT_RESUME_FAILED), detail: "") }
      }
    }
    request(AppRequest.chatSend(newId(), text: text)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "chat.accepted", let entryId = msg.entryId {
        self.awaitingReplies.insert(entryId)
        if let conv = resumed, self.namedConv == conv { self.continuing = (entryId, conv) }
      } else if msg.type == "error" {
        // A refused first Send must not leave the arm for a later, unrelated Send. Only "busy" surely ran nothing, so
        // only then does the chat stay open to retry; otherwise the next Send starts a new chat, so the name goes too.
        if let conv = resumed {
          self.cancelResume()
          if self.chatSince == since {
            if msg.message == "busy" { self.openedConv = conv } else if self.namedConv == conv { self.namedConv = nil }
          }
        }
        if msg.message == "busy" {
          self.addBubble(.info, "Stephen is busy with another command. Try again when it's done.", detail: "")
        } else {
          self.addBubble(.problem, plainFailure(msg.message, CHAT_SEND_FAILED), detail: "")
        }
      }
    }
    return true
  }

  /** The current chat. ponytail: held in memory for as long as the helper runs; older chats are in Conversations (history.list). */
  var thread: [ChatBubble] { return chat.filter { $0.id > chatSince } }

  /** What the chat is called, from your first message (one line, 40 characters), like other chat apps; "New chat" when empty. */
  var threadTitle: String {
    if let conv = namedConv, let name = names.byConv[conv] { return name }
    guard let first = thread.first(where: { $0.kind == .said })?.text else { return "New chat" }
    let line = first.split(whereSeparator: { $0.isNewline }).first.map(String.init) ?? first
    return line.count > 40 ? String(line.prefix(40)).trimmingCharacters(in: .whitespaces) + "…" : line
  }

  /** The view part of a new chat. Nothing is deleted; the old messages stay in Conversations. An armed resume is dropped. */
  func newChat() {
    chatSince = chat.last?.id ?? 0
    openedConv = nil
    namedConv = nil
    openRequest = nil
    if resumeArmed { cancelResume() }
  }

  /**
   * [DEV REVIEW]: the owner's own New chat click, and nothing else: clears the view and ends the listener's
   * conversation (#757). On an error (an older listener never answers) it goes on with the old one, private reads kept.
   */
  func startNewChat() {
    newChat()
    request(AppRequest.chatNew(newId())) { [weak self] msg in
      if msg.type == "error" { self?.log("app.sock: New chat did not reach the listener, it keeps the old conversation") }
    }
  }

  /** The rename field's start: the saved name, else the whole first line (the title cuts it at 40 with "…"). */
  var nameForEditing: String {
    if let conv = namedConv, let name = names.byConv[conv] { return name }
    return ConversationNames.clean(thread.first(where: { $0.kind == .said })?.text ?? "") ?? ""
  }

  /**
   * The owner renamed the chat in Home's title. An empty name goes back to the first message. ponytail: a rename
   * while the first reply runs names the old conv (the new one is not known yet); the copy then carries it over.
   */
  func renameThread(_ raw: String) {
    if let conv = namedConv { names.rename(conv, to: raw) }
  }

  /**
   * [DEV REVIEW]: show an earlier chat on Home. It only reads (history.conversation): no chat.send, no
   * chat.resume. newChat first, because it hides every bubble before it.
   */
  func openConversation(_ conv: String) {
    newChat()
    openedConv = conv
    namedConv = conv.isEmpty ? nil : conv
    let id = newId()
    openRequest = id
    // Only the latest open shows: a second click on the same row would otherwise show every turn twice.
    request(AppRequest.historyConversation(id, conv: conv)) { [weak self] msg in
      guard let self = self, self.openRequest == id, self.openedConv == conv else { return }
      guard msg.type == "history" else {
        self.openedConv = nil
        self.namedConv = nil
        self.addBubble(.problem, plainFailure(msg.message, CHAT_OPEN_FAILED), detail: "")
        return
      }
      self.showStored(msg.historyEntries ?? [])
    }
  }

  /**
   * #548: a row click. A line saved before conv ids opens read only from the loaded line: no request, no openedConv
   * (the next message starts a new chat), no name (no rename) and no Edit (editableEntry needs a conv).
   */
  func openRow(_ c: Conversation) {
    if !c.conv.isEmpty { return openConversation(c.conv) }
    newChat()
    showStored(c.entries)
  }

  /// [DEV REVIEW] Safety: the row no longer shows refusals, so every stored step shows here, a refusal with no reply
  /// too. An older line without stored steps gets them from the audit join, as Conversations did.
  private func showStored(_ entries: [HistoryEntry]) {
    for e in entries {
      addBubble(.said, e.said, detail: "", source: .stored, entry: e)
      let steps = conversationLines(entry: e, audit: audit, parse: parseDate).map { l in
        ChatStep(text: l.text, status: l.status == .ok ? "ok" : l.status == .refused ? "refused" : "failed")
      }
      if !e.reply.isEmpty || !steps.isEmpty { addBubble(e.outcome == "error" ? .problem : .reply, e.reply, detail: "", steps: steps) }
    }
  }

  /**
   * ADR-010, [DEV REVIEW]: Send (or Return) in the inline editor under your message in an opened chat, and nothing
   * else, calls this. It sends the owner's text with the old message's id, the hash of its stored text and the conversation of the version on screen; the listener builds the earlier turns from its own store
   * and runs it through the normal send path (every Allow asked again). false (nothing sent) when the text is empty, the
   * listener is offline or a command runs.
   */
  @discardableResult
  func editMessage(_ old: HistoryEntry, viewing conv: String, text raw: String) -> Bool {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, connection == .online, !isWorking, !conv.isEmpty else { return false }
    let text = trimmed.count > APP_CHAT_MAX_CHARS ? String(trimmed.prefix(APP_CHAT_MAX_CHARS)) : trimmed
    addBubble(.said, text, detail: "", source: .typed)
    // #548: an edit runs a command in this chat, so a later Send follows it up and must not resume the opened chat.
    let opened = openedConv
    let since = chatSince
    openedConv = nil
    request(AppRequest.chatEdit(newId(), oldId: old.id, oldHash: textHash(old.said), conv: conv, text: text)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "chat.accepted", let entryId = msg.entryId {
        self.awaitingReplies.insert(entryId)
        self.editsInFlight.insert(entryId)
        if let o = opened, self.namedConv == o { self.continuing = (entryId, o) }
      } else if msg.type == "error" {
        // The listener's own refusals ran nothing, so the chat is still the one just opened. A lost answer may have run
        // the edit, so then the next Send starts fresh rather than resume the old chat.
        let lost = msg.message == REQUEST_TIMED_OUT || msg.message == REQUEST_SEND_FAILED
        if self.chatSince == since && self.openedConv == nil {
          if !lost { self.openedConv = opened } else if let o = opened, self.namedConv == o { self.namedConv = nil }
        }
        if msg.message == "busy" {
          self.addBubble(.info, "Stephen is busy with another command. Try again when it's done.", detail: "")
        } else {
          let m = plainFailure(msg.message, CONVERSATIONS_EDIT_FAILED)
          self.addBubble(.problem, m, detail: "")
          self.historyNotice = m
        }
      }
    }
    return true
  }

  /** ADR-010: the versions of one message (read only), for the thread's "Version N of M" switch. */
  func loadVersions(_ entryId: String) {
    request(AppRequest.historyVersions(newId(), entryId: entryId)) { [weak self] msg in
      guard let self = self, msg.type == "versions" else { return }
      self.versions[entryId] = HistoryVersions(entries: msg.historyEntries ?? [], expired: msg.expired ?? false)
    }
  }

  /** ADR-010: "Delete this version", after its confirm alert. Deletes that version's own lines in the listener. */
  func deleteVersion(_ entryId: String) {
    request(AppRequest.historyDeleteVersion(newId(), entryId: entryId)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "ok" {
        self.versions = [:]
        self.refreshHistory()
      } else {
        self.historyNotice = plainFailure(msg.message, CONVERSATIONS_DELETE_FAILED)
      }
    }
  }

  /** New chat: the next message starts an ordinary chat. */
  private func cancelResume() {
    resumeArmed = false
    request(AppRequest.chatResumeCancel(newId())) { _ in }
  }

  /** #808: `file` is the caller's own file, filled in by Swift, so helper.log names the button with no change to the callers. */
  func stopChat(file: String = #fileID) {
    let running = canStop
    request(AppRequest.chatStop(newId())) { [weak self] msg in
      self?.log(commandStopLine(file: file, running: running, answer: msg.type))
      if msg.type == "error" { self?.addBubble(.problem, plainFailure(msg.message, CHAT_STOP_FAILED), detail: "") }
    }
  }

  private func chatDone(_ msg: AppMessage) {
    if let entryId = msg.entryId { awaitingReplies.remove(entryId) }
    if let entryId = msg.entryId, editsInFlight.remove(entryId) != nil {
      versions = [:]
      refreshHistory()
    }
    if let c = continuing, msg.entryId == c.entryId {
      continuing = nil
      refreshHistory { [weak self] entries in
        guard let self = self, let new = entries.first(where: { $0.id == c.entryId })?.conv, !new.isEmpty else { return }
        self.names.copy(from: c.from, to: new)
        if self.namedConv == c.from && self.openedConv != c.from { self.namedConv = new }
      }
    }
    let outcome = msg.outcome ?? "ok"
    var reply = msg.reply ?? ""
    // T6: a stopped command is one grey line, in words. A step that already ran can't be taken back.
    if reply.isEmpty && outcome == "cancelled" {
      addBubble(.info, stoppedLine(tools: msg.tools ?? [], steps: msg.steps ?? []), detail: "", steps: msg.steps ?? [])
      stoppedBubble = chat.last?.id
      refreshJobs()
      return
    }
    if reply.isEmpty { reply = emptyReplyLine(outcome) }
    let steps = msg.steps ?? []
    var detailParts: [String] = []
    let tools = msg.tools ?? []
    // The chain names the steps; an older listener without steps still gets the tool names.
    if steps.isEmpty && !tools.isEmpty { detailParts.append(tools.joined(separator: ", ")) }
    if let ms = msg.ms, ms > 0 { detailParts.append(String(format: "%.1f s", ms / 1000)) }
    addBubble(outcome == "error" ? .problem : .reply, reply, detail: detailParts.joined(separator: " · "), steps: steps)
  }

  /** One info line in the chat about a question's answer. Internal for AppConfirm.swift. The only wire text in it is the title the card showed. */
  func confirmNote(_ line: String) { addBubble(.info, line, detail: "") }

  private func addBubble(_ kind: ChatBubble.Kind, _ text: String, detail: String, steps: [ChatStep] = [], source: ChatBubble.Source? = nil, entry: HistoryEntry? = nil) {
    chat.append(ChatBubble(id: nextBubble, kind: kind, text: text, detail: detail, steps: steps, source: source, entry: entry))
    nextBubble += 1
    if chat.count > APP_MAX_BUBBLES { chat.removeFirst(chat.count - APP_MAX_BUBBLES) }
  }

  // MARK: memory

  func refreshMemory() { memoryRequest(AppRequest.memoryList(newId())) }
  func updateMemory(_ memId: String, text: String) {
    clearMemoryNotices()
    memoryRequest(AppRequest.memoryUpdate(newId(), memId: memId, text: text)) { [weak self] _ in self?.reloadMemoryPage() }
  }
  /** #148: Undo by delaying the send, never by a re-add (that would be a memory write that skips Keep). */
  func forgetMemory(_ n: GraphNode) {
    clearMemoryNotices()  // at the click: the send comes later and must not wipe what a newer action said
    sendHeldForget()
    let item = DispatchWorkItem { [weak self] in self?.sendHeldForget() }
    forgetTimer = item
    assign(\.heldForget, n)
    DispatchQueue.main.asyncAfter(deadline: .now() + FORGET_UNDO_SECONDS, execute: item)
  }

  func undoForget() {
    forgetTimer?.cancel()
    forgetTimer = nil
    assign(\.heldForget, nil)
  }

  private func sendHeldForget() {
    forgetTimer?.cancel()
    forgetTimer = nil
    guard let n = heldForget else { return }
    assign(\.heldForget, nil)
    // Off the graph now, so it doesn't show again until the refresh answers.
    assign(\.graphNodes, graphNodes.filter { $0.id != n.id })
    memoryRequest(AppRequest.memoryForget(newId(), memId: n.id)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type != "memory" && !self.graphNodes.contains(where: { $0.id == n.id }) { self.assign(\.graphNodes, self.graphNodes + [n]) }  // not forgotten: show it again
      if self.users.isEmpty { self.link.close() } else { self.reloadMemoryPage() }
    }
  }

  func clearMemory() {
    clearMemoryNotices()
    undoForget()  // the clear removes it too
    memoryRequest(AppRequest.memoryClear(newId())) { [weak self] _ in self?.reloadMemoryPage() }
  }

  private func memoryRequest(_ req: AppRequest, then done: ((AppMessage) -> Void)? = nil) {
    let isChange = req.type != "memory.list"
    request(req) { [weak self] msg in
      guard let self = self else { return }
      defer { done?(msg) }
      if msg.type == "memory" {
        self.assign(\.memory, msg.items ?? [])
        // A held Forget is answered late: its "Saved" never replaces why a newer change was refused.
        if isChange && self.memoryNotice == nil && self.memoryPageNotice == nil {
          self.assign(\.memoryNotice, "Saved. Stephen starts a fresh conversation with the next command.")
        }
      } else if isChange {
        // A failed list is said by the Memory page states (graphListOk), never as a raw "error". A failed change says why.
        self.assign(\.memoryNotice, plainFailure(msg.message, MEMORY_CHANGE_FAILED))
      }
    }
  }

  func memoryCaption(_ item: MemoryItem) -> String {
    let when = dateText(item.updatedAt.isEmpty ? item.createdAt : item.updatedAt)
    if let o = item.origin { return [originLabel(o), "you kept it", when].filter { !$0.isEmpty }.joined(separator: " · ") }
    let how = sourceLabel(item.source)
    return [how, when].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  // MARK: memory page (section 7a)

  private func clearMemoryNotices() {
    assign(\.memoryNotice, nil)
    assign(\.memoryPageNotice, nil)
  }

  /** Graph, proposals and the memory bar together, from the start: the last notice goes. */
  func refreshMemoryPage() {
    clearMemoryNotices()
    reloadMemoryPage()
  }

  /** After a change is answered (app.sock can answer out of order, #202 C8). The change's own notice stays. */
  private func reloadMemoryPage() {
    request(AppRequest.memoryGraph(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "graph" {
        self.assign(\.graphNodes, msg.nodes ?? [])
        self.assign(\.graphLinks, msg.links ?? [])
        self.assign(\.graphListOk, true)
      } else {
        self.assign(\.graphListOk, false)
      }
    }
    refreshSuggestions()
    request(AppRequest.memoryUsage(newId())) { [weak self] msg in
      self?.assign(\.memoryUsage, msg.type == "memory.usage" ? msg.memory : nil)
    }
    refreshMemory()
  }

  /** Proposals waiting for Keep or Skip (Personal shows the "N new" count). */
  func refreshSuggestions() {
    request(AppRequest.memorySuggestions(newId())) { [weak self] msg in self?.takeSuggestions(msg) }
  }

  /** Tell Stephen: the owner's words become a proposal (New), saved only after Keep. */
  func proposeMemory(_ text: String) {
    clearMemoryNotices()
    request(AppRequest.memoryPropose(newId(), text: text)) { [weak self] msg in
      self?.takeSuggestions(msg)
      self?.reloadMemoryPage()
    }
  }

  /** The owner's Keep (optionally with their edit): the only way a proposal becomes memory. */
  func keepProposal(_ propId: String, text: String? = nil) {
    clearMemoryNotices()
    request(AppRequest.memoryKeep(newId(), propId: propId, text: text)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "memory" {
        self.memory = msg.items ?? []
      } else {
        self.memoryPageNotice = plainFailure(msg.message, MEMORY_KEEP_FAILED)
      }
      self.reloadMemoryPage()
    }
  }

  func skipProposal(_ propId: String) {
    clearMemoryNotices()
    request(AppRequest.memorySkip(newId(), propId: propId)) { [weak self] msg in
      self?.takeSuggestions(msg)
      self?.reloadMemoryPage()
    }
  }

  private func takeSuggestions(_ msg: AppMessage) {
    if msg.type == "suggestions" {
      assign(\.suggestions, msg.suggestions ?? [])
    } else {
      assign(\.memoryPageNotice, plainFailure(msg.message, MEMORY_SUGGESTIONS_FAILED))
    }
  }

  /** Where a proposal or a kept item came from, in words. */
  func originLabel(_ origin: String) -> String {
    switch origin {
    case "you": return "You told Stephen"
    case "chat": return "From your chats"
    case "email": return "From email"
    case "canvas": return "From Canvas"
    case "web": return "From a web page"
    default: return "From \(origin)"
    }
  }

  // MARK: history

  func refreshHistory(then done: (([HistoryEntry]) -> Void)? = nil) {
    request(AppRequest.historyList(newId(), before: nil, limit: AppModel.historyPageSize)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "history" {
        let entries = msg.historyEntries ?? []
        self.assign(\.history, entries)
        self.assign(\.historyMayHaveMore, entries.count >= AppModel.historyPageSize)
        self.assign(\.historyNotice, nil)
        self.assign(\.historyListOk, true)
        done?(entries)
      } else {
        self.assign(\.historyListOk, false)
      }
    }
  }

  func loadOlderHistory() {
    guard let oldest = history.last?.ts, !oldest.isEmpty else { return }
    request(AppRequest.historyList(newId(), before: oldest, limit: AppModel.historyPageSize)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "history" {
        let entries = msg.historyEntries ?? []
        let known = Set(self.history.map { $0.id })
        self.history.append(contentsOf: entries.filter { !known.contains($0.id) })
        self.historyMayHaveMore = entries.count >= AppModel.historyPageSize
      } else {
        // The rows already shown stay; only the notice says the older page failed.
        self.historyNotice = plainFailure(msg.message, CONVERSATIONS_OLDER_FAILED)
      }
    }
  }

  func clearHistory() {
    request(AppRequest.historyClear(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "ok" {
        self.history = []
        self.names.clear()
        self.historyMayHaveMore = false
        self.historyListOk = true
        self.historyNotice = "History cleared."
      } else {
        // Nothing was cleared, so the rows stay.
        self.historyNotice = plainFailure(msg.message, CONVERSATIONS_CLEAR_FAILED)
      }
    }
  }

  var conversations: [Conversation] { return groupConversations(history) }

  /** The row's name: the stored name, else the first line of the oldest loaded turn. */
  func conversationName(_ c: Conversation) -> String {
    if let name = names.byConv[c.conv] { return name }
    return ConversationNames.clean(c.entries.last?.said ?? "") ?? "New chat"
  }

  func conversationTime(_ c: Conversation, now: Date = Date()) -> String {
    return parseDate(c.newest.ts).map { relativeTimeText($0, now: now) } ?? ""
  }

  // MARK: settings, audit

  func refreshSettings() {
    request(AppRequest.settingsGet(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.assign(\.settingsText, (msg.config ?? .object([:])).renderLines().joined(separator: "\n"))
        self.assign(\.ownerName, aboutMeName(msg.config))
        self.assign(\.talk, TalkSettings(msg.config))
        self.assign(\.configJSON, msg.config)
        self.assign(\.configPath, msg.configPath)
        self.assign(\.settingsNotice, nil)
      } else {
        self.assign(\.settingsNotice, plainFailure(msg.message, SETTINGS_LOAD_FAILED))
      }
    }
  }

  /** How Stephen talks > Save: only what changed; `done(nil)` on success, else the listener's words. */
  func saveTalk(_ values: [String: TalkValue], done: @escaping (String?) -> Void) {
    if values.isEmpty { return done(nil) }
    request(AppRequest.settingsSet(newId(), values: values)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.talk = TalkSettings(msg.config)
        self.configJSON = msg.config
        done(nil)
      } else {
        done(plainFailure(msg.message, SETTINGS_SAVE_FAILED))
      }
    }
  }

  /** Settings > Model > Save: only what changed; `done(nil)` on success, else the listener's words. */
  func saveModel(model: String?, effort: String?, done: @escaping (String?) -> Void) {
    if model == nil && effort == nil { return done(nil) }
    request(AppRequest.modelSet(newId(), model: model, effort: effort)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.configJSON = msg.config
        done(nil)
      } else {
        done(plainFailure(msg.message, SETTINGS_SAVE_FAILED))
      }
    }
  }

  /** Settings > Privacy and permissions: turn the replay recorder on or off; `done(nil)` on success, else the listener's words. */
  func saveReplay(_ on: Bool, done: @escaping (String?) -> Void) {
    request(AppRequest.replaySet(newId(), enabled: on)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.configJSON = msg.config
        done(nil)
      } else {
        done(plainFailure(msg.message, SETTINGS_SAVE_FAILED))
      }
    }
  }

  /** Settings > Voice > Wake word and F5: hear the wake word over a video; `done(nil)` on success, else one plain sentence. */
  func saveEcho(_ on: Bool, done: @escaping (String?) -> Void) {
    request(AppRequest.echoSet(newId(), enabled: on)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.configJSON = msg.config
        done(nil)
      } else {
        done(plainFailure(msg.message, SETTINGS_SAVE_FAILED))
      }
    }
  }

  /** Settings > Connected and setup: the browser Stephen uses; `done(nil)` on success, else one plain sentence. */
  func saveBrowser(_ browser: String, done: @escaping (String?) -> Void) {
    request(AppRequest.browserSet(newId(), browser: browser)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "settings" {
        self.configJSON = msg.config
        done(nil)
      } else {
        done(plainFailure(msg.message, BROWSER_SAVE_FAILED))
      }
    }
  }

  /** The switch's "Delete": every saved recording (`stephen replay delete --all`). */
  func deleteRecordings(done: @escaping (String?) -> Void) {
    request(AppRequest.replayDelete(newId())) { msg in done(msg.type == "ok" ? nil : plainFailure(msg.message, RECORDINGS_DELETE_FAILED)) }
  }

  func refreshAudit() {
    request(AppRequest.auditRecent(newId(), limit: AppModel.auditLimit)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "audit" {
        self.assign(\.audit, msg.auditEntries ?? [])
        self.assign(\.auditNotice, nil)
        self.assign(\.auditListOk, true)
      } else {
        self.assign(\.auditNotice, plainFailure(msg.message, RECENT_ACTIONS_FAILED))
        self.assign(\.auditListOk, false)
      }
    }
  }

  func refreshAccounts() {
    request(AppRequest.accountsStatus(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "accounts" {
        self.assign(\.accounts, msg.accounts ?? [])
        self.assign(\.accountsNotice, msg.note)
      } else {
        self.assign(\.accountsNotice, plainFailure(msg.message, ACCOUNTS_FAILED))
      }
    }
  }

  func refreshJobs() {
    request(AppRequest.jobsList(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "jobs" {
        self.assign(\.jobs, msg.jobs ?? [])
        self.assign(\.jobsNotice, nil)
        self.assign(\.jobsListOk, true)
      } else {
        self.assign(\.jobsListOk, false)
      }
    }
  }

  func refreshPersonal() {
    request(AppRequest.personalSummary(newId())) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "personal", let p = msg.personal {
        self.assign(\.personal, p)
        self.assign(\.personalNotice, nil)
      } else {
        self.assign(\.personalNotice, plainFailure(msg.message, PERSONAL_FAILED))
      }
    }
  }

  func refreshUsage() {
    request(AppRequest.usageGet(newId())) { [weak self] msg in
      guard let self = self else { return }
      self.assign(\.usage, msg.type == "usage" ? AppUsage(context: msg.context, memory: msg.memory) : nil)
    }
  }

  /** Stop a running job (the owner's own click, so no extra question). The list is refreshed from the answer. */
  func stopJob(_ jobId: String) {
    request(AppRequest.jobsStop(newId(), jobId: jobId)) { [weak self] msg in
      guard let self = self else { return }
      if msg.type == "job", let row = msg.job {
        if let i = self.jobs.firstIndex(where: { $0.id == row.id }) { self.jobs[i] = row }
        self.jobsNotice = nil
      } else {
        self.jobsNotice = plainFailure(msg.message, JOBS_STOP_FAILED)
      }
      self.refreshJobs()
    }
  }

  /** T6 step 2: "Stop them too", the owner's own click. Each running job gets its own jobs.stop. */
  func stopRunningJobs() {
    for j in jobs where j.isRunning { stopJob(j.id) }
  }

  /**
   * ADR-010 Edit request ([DEV REVIEW]): the owner's Continue in a stopped, finished or failed job's editor. The
   * listener plans a NEW job and shows the job dialog with every field; nothing starts until the owner allows it. The
   * answer waits for that dialog (up to two minutes), so this request gets the control timeout.
   */
  func editJob(_ jobId: String, request text: String) {
    request(AppRequest.jobsEdit(newId(), jobId: jobId, text: text), timeout: APP_CONTROL_TIMEOUT_SECONDS) { [weak self] msg in
      guard let self = self else { return }
      // The real id (with its -v<N>) is known only now that the job started; the dialog never named it.
      if msg.type == "job", let row = msg.job { self.jobsNotice = nil; self.jobStarted = "Started the edited job. Its name is \(row.id)." } else { self.jobsNotice = plainFailure(msg.message, JOBS_EDIT_FAILED); self.jobStarted = nil }
      self.refreshJobs()
    }
  }

  /// Write a @Published field only when the value changed (C7). Every write tells every view that watches AppModel to
  /// redraw, and most poll answers are the same as last time. A key path, not inout: inout always calls the setter.
  private func assign<T: Equatable>(_ field: ReferenceWritableKeyPath<AppModel, T>, _ value: T) {
    if self[keyPath: field] != value { self[keyPath: field] = value }
  }

  // MARK: formatting

  func parseDate(_ iso: String) -> Date? {
    if let d = isoFractional.date(from: iso) { return d }
    return isoPlain.date(from: iso)
  }

  func timeText(_ iso: String) -> String {
    guard let d = parseDate(iso) else { return iso }
    return timeFormatter.string(from: d)
  }

  func dateText(_ iso: String) -> String {
    guard let d = parseDate(iso) else { return iso }
    return dayKeyFormatter.string(from: d) + " " + timeFormatter.string(from: d)
  }

  func sourceLabel(_ source: String) -> String {
    if source == "app" { return "Typed" }
    let word = conversationSourceWord(source)
    return word.isEmpty ? "Not typed here" : word
  }
}

/** ADR-010: the versions of one message, oldest first, and whether the earlier part of its branch has expired. */
struct HistoryVersions: Equatable {
  var entries: [HistoryEntry]
  var expired: Bool
}

/** chat.edit's oldHash: SHA-256 of the stored text, lowercase hex (textHash in src/history/branch.ts). */
func textHash(_ s: String) -> String {
  return SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined()
}
