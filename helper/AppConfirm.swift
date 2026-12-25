// Stephen Helper: the safety gate's questions in the window: PendingConfirm, Allow / Deny (answerConfirm) and
// Esc = Deny (denyFirstConfirm). Moved here unchanged from AppClient.swift so the Allow / Deny code sits in one
// small file. The `confirms` list itself, and the confirm / confirm.end pushes, are in AppModel (AppClient.swift).
// "Always allow" (#547) is here too: what the button says (rememberOffer), the click (answerConfirmAlways) and the
// one line about how the saving went (rememberResultLine). Every word of it is fixed in this file.

import Foundation

/** A question from the safety gate waiting for the owner's click (`confirm` push). Title and body are shown verbatim. */
struct PendingConfirm: Identifiable, Equatable {
  let id: String
  let title: String
  let body: String
  /** The (site, rule) pairs the gate offers to remember for this step (#547). Empty: no "Always allow" button. */
  var rememberable: [RememberPair] = []
  /** Where the asking command came from. Set only when the listener is certain; shown through confirmFromLine. */
  var source: String? = nil
}

/** The card's "From:" line (#139), or nil for no line. Fixed words: the wire text itself is never shown. */
func confirmFromLine(_ source: String?) -> String? {
  switch source {
  case "app": return "From: Typed"
  case "voice-ptt": return "From: Spoken"  // Fn+Option, F5, and the mic and Talk buttons
  case "voice-wake": return "From: Hey Stephen"
  case "phone": return "From: Phone"
  default: return nil
  }
}

/**
 * Plain words for each rule an "Always allow" can be saved for. A rule id that is not here is never offered, so the
 * owner always reads what they agree to. Must name every id in REMEMBERABLE_RULES (src/safety/remembered.ts).
 */
let REMEMBER_RULE_WORDS: [String: String] = ["high-risk-key": "Press Enter to send", "high-risk-click": "Click Send in the chat box"]
/** Most pairs one question may offer. With more, no button shows: the owner could not read them all. */
let REMEMBER_OFFER_MAX = 3
/** A site name longer than this is not written on the button. It is still written in the line under it. */
let REMEMBER_BUTTON_HOST_MAX = 24
/** A site name longer than this gets no offer: the line under the button must stay short enough to read on the card. */
let REMEMBER_OFFER_HOST_MAX = 63
/** The line above the offered pairs. */
let REMEMBER_LEAD = "Always allow means Stephen does this without asking next time:"

/** What the "Always allow" button says for one question: its text, and one line per pair in plain words. */
struct RememberOffer: Equatable {
  let button: String
  let lines: [String]
}

/** A site name from the wire may be shown only as plain lowercase letters, digits, dots and hyphens, 1 to 253 long. */
func rememberHostShown(_ host: String) -> Bool {
  let bytes = Array(host.utf8)
  guard !bytes.isEmpty, bytes.count <= 253 else { return false }
  for b in bytes {
    let letter = b >= 97 && b <= 122
    let digit = b >= 48 && b <= 57
    let mark = b == 46 || b == 45
    if !(letter || digit || mark) { return false }
  }
  return true
}

/**
 * The offer for a question's pairs, or nil for no button: no pairs, more than REMEMBER_OFFER_MAX, a rule without
 * plain words, or a site name that cannot be shown or is longer than REMEMBER_OFFER_HOST_MAX. One bad pair hides
 * the button; nothing is offered in part.
 * Built only from the structured pairs, never from the question's title or body.
 */
func rememberOffer(_ pairs: [RememberPair]) -> RememberOffer? {
  guard !pairs.isEmpty, pairs.count <= REMEMBER_OFFER_MAX else { return nil }
  var lines: [String] = []
  for p in pairs {
    guard let words = REMEMBER_RULE_WORDS[p.rule], rememberHostShown(p.host), p.host.utf8.count <= REMEMBER_OFFER_HOST_MAX else { return nil }
    lines.append("\(words), on \(p.host)")
  }
  let first = pairs[0].host
  let oneSite = pairs.allSatisfy { $0.host == first }
  let button = oneSite && first.count <= REMEMBER_BUTTON_HOST_MAX ? "Always allow on \(first)" : "Always allow"
  return RememberOffer(button: button, lines: lines)
}

/** Why a choice was not saved, keyed by the listener's fixed reason text (PERMISSION_MESSAGES in src/app/server.ts). */
let REMEMBER_NOT_SAVED: [String: String] = [
  "This step cannot be remembered.": "Allowed this time. This step cannot be remembered.",
  "The saved list is full.": "Allowed this time. Stephen could not remember it: the saved list is full.",
  "The saved list cannot be read. Nothing was changed.": "Allowed this time. Stephen could not remember it: the saved list cannot be read.",
  "The safety settings cannot be read. Nothing was changed.": "Allowed this time. Stephen could not remember it: the safety settings cannot be read.",
  "The saved list could not be saved. Nothing was changed.": "Allowed this time. Stephen could not remember it: the saved list could not be saved.",
]
let REMEMBER_SAVED_LINE = "Saved. Stephen will not ask before this again. You can change this in Settings."
let REMEMBER_NOT_SAVED_LINE = "Allowed this time. Stephen could not remember it."

/**
 * The one line after an "Always allow" click was answered. Only `saved: true` says saved; a known reason gives its
 * line; anything else (no `saved` field, an unknown reason) gives the general line. The reason from the wire only
 * picks a line here. It is never shown.
 */
func rememberResultLine(saved: Bool?, reason: String?) -> String {
  if saved == true { return REMEMBER_SAVED_LINE }
  if saved == false, let r = reason, let line = REMEMBER_NOT_SAVED[r] { return line }
  return REMEMBER_NOT_SAVED_LINE
}

/**
 * The one line left after a question ends, or nil. Only a timeout of a question this window showed: a timeout is settled
 * as declined, so the step was not done. The text is fixed here, never taken from the wire.
 */
func confirmEndLine(reason: String?, shown: Bool) -> String? {
  return shown && reason == "timeout" ? "No answer, so Stephen did not do it." : nil
}

/** The line in the chat after Allow or Deny (#139). Kept on one line, so a title cannot add a line that looks like Stephen's own. */
func decisionLine(approve: Bool, title: String) -> String {
  let shown = title.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
  return "\(approve ? "You allowed" : "You denied"): \(shown)"
}

extension AppModel {
  /**
   * Allow / Deny for one question. It leaves the box at once; confirm.end (or an error: already gone) follows. The line
   * in the chat waits for the listener's ok: a question that was already gone was not allowed or denied by this click.
   */
  func answerConfirm(_ confirmId: String, approve: Bool) {
    let title = confirms.first(where: { $0.id == confirmId })?.title
    confirms.removeAll { $0.id == confirmId }
    request(AppRequest.confirmAnswer(newId(), confirmId: confirmId, approve: approve)) { [weak self] msg in
      if msg.type == "ok" {
        if let title = title { self?.confirmNote(decisionLine(approve: approve, title: title)) }
        return
      }
      self?.log("app.sock: confirm answer refused: \(msg.message ?? "error")")
    }
  }

  /**
   * "Always allow" for one question (#547): allowed now, and the listener is asked to remember the offered pairs.
   * Only for a waiting question whose offer this window can show; anything else sends nothing. The listener decides
   * whether the choice is saved; the step is allowed either way, and one line says which.
   */
  func answerConfirmAlways(_ confirmId: String) {
    guard let q = confirms.first(where: { $0.id == confirmId }), rememberOffer(q.rememberable) != nil else { return }
    confirms.removeAll { $0.id == confirmId }
    request(AppRequest.confirmAlwaysAllow(newId(), confirmId: confirmId)) { [weak self] msg in
      if msg.type == "error" {
        self?.log("app.sock: confirm answer refused: \(msg.message ?? "error")")
        return
      }
      self?.confirmNote(rememberResultLine(saved: msg.saved, reason: msg.reason))
      // An open Settings page must show the new row, and its "Remove all" must reach it.
      if msg.saved == true { self?.refreshRemembered() }
    }
  }

  /** Esc while a question waits: Deny the first one, only that one. Esc never allows. false when none waits. */
  @discardableResult
  func denyFirstConfirm() -> Bool {
    guard let q = confirms.first else { return false }
    answerConfirm(q.id, approve: false)
    return true
  }
}
