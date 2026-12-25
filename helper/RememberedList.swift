// Stephen Helper: the saved "Always allow" and "Always block" choices in Settings (#547 PR 4b). What a row says
// (rememberedShown), the fixed line for each refusal (rememberedProblemLine), and the three requests: read the list,
// change one row, remove every row. This file is the only sender of permissions.list and permissions.set. Every
// word the owner reads is fixed here; the listener's text only picks a line.

import Foundation

/** The three choices a row's control offers. "ask" removes the row: asking is the default. */
let REMEMBERED_CHOICES = ["ask", "allow", "block"]

let REMEMBERED_OFFLINE = "Start Stephen to see this list."
let REMEMBERED_READING = "Reading the list."
let REMEMBERED_EMPTY = "Nothing remembered yet. When Stephen asks and you click Always allow, it shows up here."
let REMEMBERED_READ_FAILED = "Stephen could not read the saved list right now."
let REMEMBERED_CHANGE_FAILED = "That change was not saved."
let REMEMBERED_FOOTER =
  "Allow: Stephen does that step on that site without asking. Block: Stephen refuses it without asking. Ask removes the choice, so Stephen asks again."

/**
 * What a row on Block also stops (#763). Allow covers only the step the row names, but Block refuses every step on that
 * host that its rule fires on, and the other way to send (#769; rememberedVerdict in
 * src/safety/remembered.ts). Must name every id in REMEMBERABLE_RULES there.
 */
let REMEMBERED_BLOCK_ALSO: [String: String] = [
  "high-risk-key": "Block also stops a click on Send, Command Enter, and Enter in text fields except search boxes. Stephen may still type here, and may ask first.",
  "high-risk-click": "Block also stops Enter in message boxes, Command Enter, and other risky buttons like Submit, Post or Delete. Stephen may still type here, and may ask first.",
]

/** Why the list could not be read or changed, keyed by the listener's fixed text (PERMISSION_MESSAGES in src/app/server.ts). */
let REMEMBERED_PROBLEMS: [String: String] = [
  "This step cannot be remembered.": "Stephen cannot always allow this step on this site. Nothing was changed.",
  "The saved list is full.": "The saved list is full. Nothing was changed.",
  "The saved list cannot be read. Nothing was changed.": "The saved list cannot be read, so Stephen asks every time. Nothing was changed.",
  "The safety settings cannot be read. Nothing was changed.": "The safety settings cannot be read. Nothing was changed.",
  "The saved list could not be saved. Nothing was changed.": "The saved list could not be saved. Nothing was changed.",
]

/** The line for a failed read or change: a known reason gives its line, anything else gives `fallback`. Never wire text. */
func rememberedProblemLine(_ message: String?, _ fallback: String) -> String {
  if let m = message, let line = REMEMBERED_PROBLEMS[m] { return line }
  return fallback
}

/** One row as the list draws it. `detail` (the plain rule name and the date) and `label` (what VoiceOver reads for the control) are built here. */
struct RememberedShown: Identifiable, Equatable {
  let host: String
  let rule: String
  let choice: String
  let detail: String
  let label: String
  var id: String { return host + " " + rule }
}

/** The rows the list can draw, and how many it cannot. */
struct RememberedList: Equatable {
  let rows: [RememberedShown]
  let hidden: Int
}

/** A date from the wire is shown only as YYYY-MM-DD in plain digits. */
func rememberedDateShown(_ since: String) -> Bool {
  let bytes = Array(since.utf8)
  guard bytes.count == 10 else { return false }
  for (i, b) in bytes.enumerated() {
    if i == 4 || i == 7 {
      if b != 45 { return false }
    } else if b < 48 || b > 57 {
      return false
    }
  }
  return true
}

/**
 * The list as drawn. A row is drawn only when the owner can read it: a rule with plain words (the same table as the
 * button), a site name that can be shown and is no longer than the button's limit (REMEMBER_OFFER_HOST_MAX), a
 * choice of allow or block, and not a second row for the same site and rule. Any other row is counted in `hidden`.
 * "Remove all" still removes those.
 */
func rememberedShown(_ rows: [RememberedRow]) -> RememberedList {
  var shown: [RememberedShown] = []
  var seen: Set<String> = []
  var hidden = 0
  for r in rows {
    guard let words = REMEMBER_RULE_WORDS[r.rule], rememberHostShown(r.host), r.host.utf8.count <= REMEMBER_OFFER_HOST_MAX,
      r.choice == "allow" || r.choice == "block"
    else {
      hidden += 1
      continue
    }
    let detail = rememberedDateShown(r.since) ? "\(words), since \(r.since)" : words
    let also = r.choice == "block" ? REMEMBERED_BLOCK_ALSO[r.rule].map { ". " + $0 } ?? "" : ""
    let row = RememberedShown(host: r.host, rule: r.rule, choice: r.choice, detail: detail + also, label: "\(words), on \(r.host)" + also)
    if seen.contains(row.id) {
      hidden += 1
      continue
    }
    seen.insert(row.id)
    shown.append(row)
  }
  return RememberedList(rows: shown, hidden: hidden)
}

/** The line under the rows for choices this version of the app cannot put in plain words. Empty for none. */
func rememberedHiddenLine(_ hidden: Int) -> String {
  if hidden <= 0 { return "" }
  if hidden == 1 { return "1 more saved choice cannot be shown by this version of the app. Remove all removes it too." }
  return "\(hidden) more saved choices cannot be shown by this version of the app. Remove all removes them too."
}

/** What the "Remove all" question says, for the number of saved choices (shown or not). */
func rememberedRemoveAllLine(_ count: Int) -> String {
  if count == 1 { return "This removes the 1 saved choice. Stephen will ask again before that step." }
  return "This removes all \(count) saved choices. Stephen will ask again before those steps."
}

extension AppModel {
  /** Read the saved list (permissions.list): when Settings opens and when Stephen comes online. */
  func refreshRemembered() {
    request(AppRequest.permissionsList(newId())) { [weak self] msg in
      self?.rememberedAnswer(msg, fallback: REMEMBERED_READ_FAILED, keepRows: false)
    }
  }

  /**
   * The owner's pick on one row: one permissions.set, then the list is redrawn from the answer (the whole list).
   * Only for a row that is in the list now, a choice of the three, and a choice that differs. One change at a time.
   */
  func setRemembered(host: String, rule: String, choice: String) {
    guard !rememberedBusy, REMEMBERED_CHOICES.contains(choice), let rows = remembered,
      let row = rows.first(where: { $0.host == host && $0.rule == rule }), row.choice != choice
    else { return }
    rememberedBusy = true
    request(AppRequest.permissionsSet(newId(), host: host, rule: rule, choice: choice)) { [weak self] msg in
      self?.rememberedBusy = false
      self?.rememberedAnswer(msg, fallback: REMEMBERED_CHANGE_FAILED, keepRows: true)
    }
  }

  /**
   * "Remove all", after the owner's confirm click: one permissions.set with ask per saved row, one after the other.
   * It stops at the first refusal, and what is left stays in the list. It can only remove; it never allows or blocks.
   */
  func removeAllRemembered() {
    guard !rememberedBusy, let rows = remembered, !rows.isEmpty else { return }
    rememberedBusy = true
    removeRemembered(rows)
  }

  private func removeRemembered(_ left: [RememberedRow]) {
    guard let row = left.first else {
      rememberedBusy = false
      return
    }
    request(AppRequest.permissionsSet(newId(), host: row.host, rule: row.rule, choice: "ask")) { [weak self] msg in
      guard let self = self else { return }
      self.rememberedAnswer(msg, fallback: REMEMBERED_CHANGE_FAILED, keepRows: true)
      if msg.type == "permissions", msg.rememberedRows != nil {
        self.removeRemembered(Array(left.dropFirst()))
      } else {
        self.rememberedBusy = false
      }
    }
  }

  /** A `permissions` answer replaces the list. Anything else sets the fixed line; a failed read also clears the rows. */
  private func rememberedAnswer(_ msg: AppMessage, fallback: String, keepRows: Bool) {
    if msg.type == "permissions", let rows = msg.rememberedRows {
      remembered = rows
      rememberedNotice = nil
    } else {
      if !keepRows { remembered = nil }
      rememberedNotice = rememberedProblemLine(msg.message, fallback)
    }
  }
}
