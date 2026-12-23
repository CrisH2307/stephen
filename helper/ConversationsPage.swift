// Stephen Helper: Conversations (UI-V4-IA-PLAN section 6.2, #548). Intro line, search and the All, Refused, Failed
// chips, then the conversations under day headings, each one shared list row: source and time, its name, and
// Refused or Failed when a turn was. A click opens it on Home, where its steps,
// refusals and failures show. Search and the chips read a line's steps: stored ones (ADR-007), or for an older line,
// history.list joined with audit.recent by time.

import SwiftUI

/** One line under a reply: what Stephen did, refused or tried and failed. */
struct DoneLine: Equatable {
  var text: String
  var status: StepStatus
}

/** Audit entry in words: `click button "Send"`. Only fields the audit already redacts. */
func auditActionText(_ a: AuditEntry) -> String {
  var parts = [a.kind.isEmpty ? a.tool : a.kind]
  if !a.element.isEmpty { parts.append(a.element) }
  return parts.joined(separator: " ")
}

/** Why a denied line was refused, in words for people. Same rule as refusalReason in src/app/steps.ts (#791, #800). */
func refusalReason(_ a: AuditEntry) -> String {
  if a.confirmation == "unavailable" { return "Stephen could not ask you" }
  if a.confirmation == "declined" || (a.verdict == "confirm" && a.confirmation.isEmpty) { return "you did not allow it" }
  return a.verdict == "deny" || a.error.isEmpty ? "Stephen's safety rules" : a.error
}

/**
 * What Stephen did for one command. Audit entries whose time falls inside the command (it finished at `ts` and took
 * `ms`, plus 2 s of slack) are listed; a denied one reads "Refused: ...". Other tools from the history entry follow
 * as one line. ponytail: matching is by time only, the audit has no command id; two commands at once could swap lines.
 */
func conversationLines(entry: HistoryEntry, audit: [AuditEntry], parse: (String) -> Date?) -> [DoneLine] {
  if !entry.steps.isEmpty { return entry.steps.map { DoneLine(text: $0.text, status: StepStatus($0.status)) } }
  var lines: [DoneLine] = []
  var auditTools = Set<String>()
  if let end = parse(entry.ts) {
    let start = end.addingTimeInterval(-entry.ms / 1000.0 - 2)
    let stop = end.addingTimeInterval(2)
    for a in audit.reversed() {  // audit arrives newest first; show oldest first
      guard let d = parse(a.ts), d >= start, d <= stop else { continue }
      auditTools.insert(a.tool)
      if a.outcome == "denied" {
        lines.append(DoneLine(text: "Refused: \(auditActionText(a)). \(refusalReason(a))", status: .refused))
      } else if a.outcome == "error" {
        lines.append(DoneLine(text: "Tried \(auditActionText(a)), it failed", status: .failed))
      } else {
        lines.append(DoneLine(text: auditActionText(a), status: .ok))
      }
    }
  }
  // Same words as the chat's steps (src/app/steps.ts): one line per other tool.
  for c in entry.tools where !auditTools.contains(c.tool) {
    lines.append(c.isError ? DoneLine(text: "Tried \(c.tool), it failed", status: .failed)
                           : DoneLine(text: "Used \(c.tool)", status: .ok))
  }
  return lines
}

/**
 * ADR-010: the line above the edit box when the message came from voice or the phone, word for word from the ADR.
 * nil for a typed message.
 */
func editSourceLine(_ source: String) -> String? {
  switch source {
  case "voice-ptt": return "You said this with F5. Check the words before you send."
  case "voice-wake": return "Heard by the wake word. It may not have been you. Check the words before you send."
  case "phone": return "Sent from your phone. Check the words before you send."
  default: return nil
  }
}

/** Search: case-insensitive match on what was said, the reply and the action lines. */
func conversationMatches(_ entry: HistoryEntry, lines: [DoneLine], query: String) -> Bool {
  let q = query.trimmingCharacters(in: .whitespaces).lowercased()
  if q.isEmpty { return true }
  let hay = ([entry.said, entry.reply] + lines.map { $0.text }).joined(separator: "\n").lowercased()
  return hay.contains(q)
}

/** Filter chips (plan 6.2). Refused and Failed keep a row with that kind of line; a row can be in both. */
let CONVERSATION_FILTERS = [
  MemoryFilter(id: "all", title: "All"), MemoryFilter(id: "refused", title: "Refused"), MemoryFilter(id: "failed", title: "Failed"),
]

/** One history line's data: the entry and its step lines. The page and the palette both use it. */
struct ConversationRecord {
  let entry: HistoryEntry
  let lines: [DoneLine]
}

/** Lines that pass the search (conversationMatches) and the chip: a pure filter on top of it. */
// ponytail: O(history x audit) per keystroke (lines rebuilt for every entry); cache lines per entry when history gets large.
func conversationRows(_ entries: [HistoryEntry], audit: [AuditEntry], parse: (String) -> Date?, query: String,
                      filter: String = "all") -> [ConversationRecord] {
  return entries.map { ConversationRecord(entry: $0, lines: conversationLines(entry: $0, audit: audit, parse: parse)) }
    .filter { r in
      guard conversationMatches(r.entry, lines: r.lines, query: query) else { return false }
      switch filter {
      case "refused": return r.lines.contains { $0.status == .refused }
      case "failed": return r.entry.outcome == "error" || r.lines.contains { $0.status == .failed }
      default: return true
      }
    }
}

/** #548: a conversation is shown when any of its turns passes the search and the chip. */
func conversationsShown(_ all: [Conversation], audit: [AuditEntry], parse: (String) -> Date?, query: String,
                        filter: String = "all") -> [Conversation] {
  let hits = Set(conversationRows(all.flatMap { $0.entries }, audit: audit, parse: parse, query: query, filter: filter).map { $0.entry.id })
  return all.filter { c in c.entries.contains { hits.contains($0.id) } }
}

private let relativeDayFormatter: DateFormatter = {
  let f = DateFormatter()
  f.locale = Locale(identifier: "en_US_POSIX")
  return f
}()

/** #548: when a conversation last changed, in words: "Just now", "35 minutes ago", "Yesterday", "Monday", "Nov 2". */
func relativeTimeText(_ date: Date, now: Date, calendar: Calendar = .current) -> String {
  let minutes = Int(now.timeIntervalSince(date) / 60)
  if minutes < 1 { return "Just now" }
  if minutes < 60 { return minutes == 1 ? "1 minute ago" : "\(minutes) minutes ago" }
  if calendar.isDate(date, inSameDayAs: now) {
    let hours = minutes / 60
    return hours == 1 ? "1 hour ago" : "\(hours) hours ago"
  }
  let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
  if days == 1 { return "Yesterday" }
  let f = relativeDayFormatter
  f.timeZone = calendar.timeZone
  let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
  f.dateFormat = days < 7 ? "EEEE" : sameYear ? "MMM d" : "MMM d, yyyy"
  return f.string(from: date)
}

/** "" for typed (#771: a typed row shows only the time) and for an unknown source. */
func conversationSourceWord(_ source: String) -> String {
  switch source {
  case "app": return ""
  case "voice-ptt": return "Spoken"
  case "voice-wake": return "Wake word"
  case "phone": return "Phone"
  case "cli": return "Command line"
  default: return ""
  }
}

func conversationEyebrow(_ source: String, time: String) -> String {
  return [conversationSourceWord(source), time].filter { !$0.isEmpty }.joined(separator: " · ")
}

/** The same test as the Refused and Failed chips, so a row and its chip never disagree. */
func conversationStatus(_ c: Conversation, audit: [AuditEntry], parse: (String) -> Date?) -> (word: String, kind: StatusKind)? {
  let lines = c.entries.flatMap { conversationLines(entry: $0, audit: audit, parse: parse) }
  return listStatus(refused: lines.contains { $0.status == .refused },
                    failed: c.entries.contains { $0.outcome == "error" } || lines.contains { $0.status == .failed })
}

/**
 * Keeps the order the items come in (newest first) rather than sorting, so the list order and the headings agree.
 */
func dayGroups<T>(_ items: [T], date: (T) -> Date?, now: Date, calendar: Calendar = .current) -> [(title: String, items: [T])] {
  var groups: [(title: String, items: [T])] = []
  for item in items {
    let title: String
    if let d = date(item) {
      if calendar.isDate(d, inSameDayAs: now) { title = "Today" }
      else if let y = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(d, inSameDayAs: y) { title = "Yesterday" }
      else {
        let f = relativeDayFormatter
        f.timeZone = calendar.timeZone
        f.dateFormat = calendar.component(.year, from: d) == calendar.component(.year, from: now) ? "EEEE, MMM d" : "MMM d, yyyy"
        title = f.string(from: d)
      }
    } else { title = "Earlier" }
    if let i = groups.firstIndex(where: { $0.title == title }) { groups[i].items.append(item) } else { groups.append((title, [item])) }
  }
  return groups
}

/** R7: the Conversations page states, in plain words. */
let CONVERSATIONS_LOADING = "Loading your conversations..."
let CONVERSATIONS_LIST_FAILED = "Couldn't load your conversations right now."
let CONVERSATIONS_EMPTY = "Nothing yet. Ask Stephen something and it shows here."
let CONVERSATIONS_EDIT_FAILED = "Couldn't send your edit right now."
let CONVERSATIONS_OLDER_FAILED = "Couldn't load older conversations right now."
let CONVERSATIONS_CLEAR_FAILED = "Couldn't clear your history right now."
let CONVERSATIONS_DELETE_FAILED = "Couldn't delete that version right now."
let RECENT_ACTIONS_FAILED = "Couldn't load recent actions right now."

struct ConversationsPage: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  /// The search text and the line to scroll to live in nav, so a palette result can set both. The toolbar's ⋯ menu sets
  /// nav.confirmClearAll; the alert is here, next to the list it deletes.
  @ObservedObject var nav: WindowNav
  @State private var filter = "all"

  private var shown: [Conversation] {
    conversationsShown(model.conversations, audit: model.audit, parse: model.parseDate, query: nav.conversationQuery,
                       filter: filter)
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: Space.xl) {
          // S4: one honest sentence.
          Text(verbatim: "The list is saved on this Mac.")
            .font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
          if let n = model.historyNotice ?? model.auditNotice { Text(verbatim: n).font(TypeScale.secondary).foregroundColor(t.ink2) }
          // R7: loading, error and empty in words. Empty only after a list that worked. Rows from the last good list
          // stay visible when a later refresh fails.
          if model.history.isEmpty && model.historyListOk == nil {
            HStack(spacing: Space.s) {
              ProgressView().controlSize(.small)
              Text(verbatim: CONVERSATIONS_LOADING).font(TypeScale.body).foregroundColor(t.ink2)
            }
          } else if model.historyListOk == false {
            VStack(alignment: .leading, spacing: Space.s) {
              Text(verbatim: CONVERSATIONS_LIST_FAILED).font(TypeScale.body).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
              QuietButton("Refresh", symbol: "arrow.clockwise") { model.refreshHistory() }
            }
          }
          if model.history.isEmpty {
            if model.historyListOk == true {
              Text(verbatim: CONVERSATIONS_EMPTY).font(TypeScale.body).foregroundColor(t.ink2)
            }
          } else {
            VStack(alignment: .leading, spacing: Space.m) {
              searchField
              chips
            }
            let rows = shown
            if rows.isEmpty {
              Text(verbatim: nav.conversationQuery.isEmpty ? "Nothing here." : "Nothing matches \"\(nav.conversationQuery)\".")
                .font(TypeScale.body).foregroundColor(t.ink2)
            } else {
              ForEach(dayGroups(rows, date: { model.parseDate($0.newest.ts) }, now: Date()), id: \.title) { day in
                GroupedList(day.title) {
                  ForEach(Array(day.items.enumerated()), id: \.element.id) { i, c in
                    ConversationRow(name: model.conversationName(c), eyebrow: eyebrow(c),
                                    status: conversationStatus(c, audit: model.audit, parse: model.parseDate), first: i == 0) { open(c) }
                      .id(c.id)
                  }
                }
              }
            }
            if model.historyMayHaveMore {
              QuietButton("Load older") { model.loadOlderHistory() }
            }
          }
        }
        .padding(Space.xxl)
        .frame(maxWidth: 720, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      // A palette or Activity result names a line: bring its conversation into view, even past a chip.
      // On a cold open history arrives after onAppear, so the jump runs again when it loads.
      .onAppear { jump(proxy) }
      .onChange(of: model.history.count) { _ in jump(proxy) }
    }
    .onAppear { model.refreshHistory(); model.refreshAudit() }
    .alert("Clear all conversations?", isPresented: $nav.confirmClearAll) {
      Button("Clear", role: .destructive) { model.clearHistory() }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(verbatim: "Every saved command and reply is deleted. Memory is not affected.")
    }
  }

  private func jump(_ proxy: ScrollViewProxy) {
    guard let id = nav.conversationOpen, let c = model.conversations.first(where: { $0.entries.contains { $0.id == id } }) else { return }
    filter = "all"
    nav.conversationOpen = nil
    DispatchQueue.main.async { proxy.scrollTo(c.id, anchor: .top) }
  }

  /// "Spoken · 11:12 AM": the newest turn's source and time; the day is the heading above.
  private func eyebrow(_ c: Conversation) -> String {
    return conversationEyebrow(c.newest.source, time: model.parseDate(c.newest.ts) == nil ? "" : model.timeText(c.newest.ts))
  }

  /// #548, [DEV REVIEW]: shows the chat on Home. It arms nothing; the owner's first Send there continues it.
  private func open(_ c: Conversation) {
    model.openRow(c)
    nav.page = .home
  }

  private var searchField: some View {
    HStack(spacing: Space.s) {
      Image(systemName: "magnifyingglass").foregroundColor(t.ink2).accessibilityHidden(true)
      TextField("Search conversations", text: $nav.conversationQuery).textFieldStyle(.plain).font(TypeScale.body)
        .foregroundColor(t.ink).accessibilityLabel("Search conversations")
    }
    .padding(.horizontal, Space.m).padding(.vertical, 8)
    .background(RoundedRectangle(cornerRadius: Corner.row).fill(t.surface))
    .overlay(RoundedRectangle(cornerRadius: Corner.row).stroke(t.lineStrong, lineWidth: 1))
  }

  /// The same chips as Memory.
  private var chips: some View {
    HStack(spacing: Space.s) {
      ForEach(CONVERSATION_FILTERS) { f in Tag(f.title, selected: filter == f.id) { filter = f.id }.fixedSize() }
    }
    .accessibilityElement(children: .contain).accessibilityLabel("Filter")
  }
}

/** The whole row is the button. */
struct ConversationRow: View {
  @Environment(\.stephenTheme) var t
  let name: String
  let eyebrow: String
  let status: (word: String, kind: StatusKind)?
  var first = false
  let action: () -> Void
  @State private var hovering = false

  var body: some View {
    Button(action: action) {
      GroupedRow(name, eyebrow: eyebrow, status: status, first: first)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(hovering ? t.selection : Color.clear)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .onHover { hovering = $0 }
    // Verbatim: the name is stored text, never a localization key.
    .accessibilityLabel(Text(verbatim: [eyebrow, name, status?.word ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")))
    .accessibilityHint("Opens this chat on Home")
  }
}
