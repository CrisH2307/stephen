// The chat thread (UI-PLAN v3.2 section 5): your messages and Stephen's replies for the current chat, shown by both the
// Ask box and Home from the one shared AppModel. A question from the safety gate ("Needs your OK") is a message at the
// bottom of the thread, with the same 0.75 s Allow/Deny delay as before (R9-6).
//
// Untrusted text (replies, what was heard, the gate's question) is shown with Text(verbatim:), never as Markdown.

import SwiftUI

/// Where a chat line can take you (UI-V4-IA-PLAN L1, L2). Navigation only; nil hides the link (each place that shows
/// the thread wires its own).
struct ChatLinks {
  /// Settings > Privacy and permissions, where "What Stephen may do" is (L1).
  var permissions: (() -> Void)? = nil
}

struct ChatThreadView: View {
  @Environment(\.stephenTheme) var t
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @ObservedObject var model: AppModel
  var links = ChatLinks()
  /** How many times this view's window came on screen. */
  @State private var shows = 0
  /// The main window's ⌘K palette is open: the hidden Esc button is off, so Esc only closes the palette (plan 7.5.4).
  @Environment(\.paletteOpen) var paletteOpen

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: Space.m) {
          let thread = model.thread
          let canRetry = retryableText(thread) != nil
          ForEach(thread) { b in
            ChatBubbleRow(bubble: b, isLast: b.id == thread.last?.id, retry: canRetry ? { retry() } : nil, links: links, model: model).id(b.id)
          }
          // T6 step 2: Stop left the jobs alone. Offer to stop them too, under the stopped line only.
          let running = model.jobs.filter { $0.isRunning }.count
          if thread.last?.id == model.stoppedBubble && running > 0 {
            HStack(spacing: Space.s) {
              Text(verbatim: jobsStillRunning(running)).font(TypeScale.secondary).foregroundColor(t.ink2)
              QuietButton("Stop them too", destructive: true) { model.stopRunningJobs() }
            }
            .id("jobs")
          }
          if let q = model.confirms.first {
            ConfirmMessage(
              question: q, waiting: model.confirms.count,
              answer: { model.answerConfirm(q.id, approve: $0) },
              always: { model.answerConfirmAlways(q.id) }
            )
              .modifier(PaperBacking())
              // Esc = Deny, in the Ask box and on Home, even while the text field has focus: a key equivalent runs
              // before the field editor. No 0.75 s delay: Esc can only deny. One card, so one question per press (R10a-5).
              .background(
                Button("") { model.denyFirstConfirm() }.keyboardShortcut(.cancelAction).disabled(paletteOpen)
                  .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
              )
              // A new card for each question and each time the window opens: the 0.75 s wait starts again and the
              // facts start at the top (R10a-4, R10a-11).
              .id("confirm \(q.id) \(shows)")
          } else if model.canStop {
            // T6: a visible Stop (Esc still works). It sends chat.stop only; running jobs keep going.
            HStack(spacing: Space.s) {
              // Before the words, so it never moves when they change.
              QuietButton("Stop", symbol: "stop.fill") { model.stopChat() }.accessibilityLabel("Stop Stephen")
              Text(verbatim: model.isWorking ? workingLine(model.liveStep) : "Speaking…").font(TypeScale.secondary).foregroundColor(t.ink2)
                .lineLimit(2)
                .accessibilityLabel(model.isWorking ? "Working. Press Escape to stop." : "Speaking. Press Escape to stop.")
            }
            .id("working")
          }
          Color.clear.frame(height: 1).id("end")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, Space.xs)
      }
      .onAppear { proxy.scrollTo("end", anchor: .bottom) }
      .onChange(of: model.thread.last?.id) { _ in toEnd(proxy) }
      // A question appears without animation (#139): no scroll animation to it either.
      .onChange(of: model.confirms.first?.id) { _ in proxy.scrollTo("end", anchor: .bottom) }
      .onChange(of: model.isWorking) { _ in toEnd(proxy) }
    }
    .background(WindowShown { shows += 1 })
  }

  private func toEnd(_ proxy: ScrollViewProxy) {
    if reduceMotion { proxy.scrollTo("end", anchor: .bottom) } else {
      withAnimation(.easeOut(duration: Motion.state)) { proxy.scrollTo("end", anchor: .bottom) }
    }
  }

  /** Send the last thing you typed again (after a problem). Never spoken words: see retryableText. */
  private func retry() {
    if let typed = retryableText(model.thread) { model.sendChat(typed) }
  }
}

/// "Latest step", never "Now": the line also stays while Claude thinks, and Stephen's rules may still refuse the step.
func workingLine(_ step: String?) -> String { return step.map { "Working… Latest step: \($0)" } ?? "Working…" }

/// The text Try again may re-send: your last message, only if you typed it (its source, never its text). Spoken or phone words
/// are never re-sent: chat.send runs as typed in the app, full trust, and the app must not claim another source (R10a-2).
func retryableText(_ thread: [ChatBubble]) -> String? {
  guard let last = thread.last(where: { $0.kind == .said }), last.source == .typed else { return nil }
  return last.text
}

/**
 * One message. You: right, in a filled bubble. Stephen: left, in its own box, with the action chain above it. Both
 * containers are a step darker than the box around them so the messages stand out (owner, 2026-11-09: the containers,
 * not the text). Problems and info lines are named in words.
 */
struct ChatBubbleRow: View {
  @Environment(\.stephenTheme) var t
  let bubble: ChatBubble
  let isLast: Bool
  /** nil when the last message was not typed: no Try again (R10a-2). */
  let retry: (() -> Void)?
  var links = ChatLinks()
  /// For Edit on a saved message (#548); nil shows no pencil.
  var model: AppModel? = nil
  @State private var hovering = false
  @State private var editing = false
  @FocusState private var pencilFocused: Bool

  /// A step was refused: the message says where the rules live (L1). Never hidden in the folded chain.
  private var refused: Bool { return bubble.steps.contains { StepStatus($0.status) == .refused } }

  var body: some View {
    switch bubble.kind {
    case .said:
      // No source label under the bubble, typed or spoken (owner, 2026-11-26). The source stays on the bubble for Try again.
      let editable = model == nil ? nil : editableEntry(bubble)
      VStack(alignment: .trailing, spacing: Space.s) {
        HStack(spacing: Space.s) {
          Spacer(minLength: Space.xxl)
          // Kept in the tree while hidden so Tab can reach it (#548); it shows on hover or keyboard focus.
          // VoiceOver gets the same Edit as an action on the message, so the pencil is hidden from it.
          if editable != nil && !editing {
            Button { editing = true } label: {
              Image(systemName: "pencil").font(TypeScale.size(12, weight: .semibold)).foregroundColor(t.ink2)
                .frame(width: 24, height: 24).contentShape(Rectangle())
            }
            // Tab reaches it even with the system's keyboard navigation setting off; onKeyPress keeps Space working if activate does not.
            .buttonStyle(.plain).focusable(interactions: .activate).focused($pencilFocused)
            .onKeyPress(.space) { editing = true; return .handled }
            .opacity(hovering || pencilFocused ? 1 : 0)
            .help("Edit this message").accessibilityHidden(true)
          }
          Text(verbatim: bubble.text).font(TypeScale.body).foregroundColor(t.ink).textSelection(.enabled)
            .padding(.horizontal, Space.m).padding(.vertical, Space.s)
            .background(RoundedRectangle(cornerRadius: Corner.list).fill(t.line))
            .accessibilityLabel(Text(verbatim: "You: " + bubble.text))
            .modifier(EditAction(on: editable != nil && !editing) { editing = true })
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        if editing, let e = editable, let model = model {
          StoredMessageEdit(model: model, entry: e) { editing = false }
        }
      }
    case .reply:
      // The work first, small and folded; the answer after it, as the main text (owner, 2026-11-09).
      VStack(alignment: .leading, spacing: Space.s) {
        if !bubble.steps.isEmpty { ActionChain(steps: bubble.steps, seconds: bubble.detail) }
        Text(verbatim: bubble.text).font(TypeScale.body).foregroundColor(t.ink).lineSpacing(2).textSelection(.enabled)
          .padding(.horizontal, Space.m).padding(.vertical, Space.s)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(RoundedRectangle(cornerRadius: Corner.list).fill(t.surface2))
          .overlay(RoundedRectangle(cornerRadius: Corner.list).stroke(t.line, lineWidth: 1))
          .accessibilityLabel(Text(verbatim: "Stephen: " + bubble.text))
        if bubble.steps.isEmpty && !bubble.detail.isEmpty {
          Text(verbatim: bubble.detail).font(TypeScale.secondary).foregroundColor(t.ink2)
        }
        if refused, let open = links.permissions { link("See what Stephen may do", open) }
      }
      .accessibilityElement(children: .contain)
    case .problem:
      VStack(alignment: .leading, spacing: Space.s) {
        Text(verbatim: problemLabel(bubble.steps)).safetyLabelStyle(t)
        if !bubble.steps.isEmpty { ActionChain(steps: bubble.steps, seconds: bubble.detail) }
        Text(verbatim: bubble.text).font(TypeScale.body).foregroundColor(t.ink).textSelection(.enabled)
        if refused, let open = links.permissions { link("See what Stephen may do", open) }
        if isLast, let retry = retry { QuietButton("Try again", action: retry) }
      }
    case .info:
      // A stopped command keeps its folded chain, so you can see what already ran (T6).
      VStack(alignment: .leading, spacing: Space.s) {
        if !bubble.steps.isEmpty { ActionChain(steps: bubble.steps, seconds: bubble.detail) }
        Text(verbatim: bubble.text).font(TypeScale.secondary).foregroundColor(t.ink2)
      }
    }
  }

  /** A text link with a 24 pt target. It only navigates. */
  private func link(_ title: String, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(verbatim: title).font(TypeScale.secondary.weight(.medium)).foregroundColor(t.accent)
        .frame(minHeight: 24).contentShape(Rectangle())
    }
    .buttonStyle(.plain).accessibilityLabel(title)
  }
}

/// VoiceOver's "Edit this message" action on a saved message (#548). Off, it adds nothing.
private struct EditAction: ViewModifier {
  let on: Bool
  let start: () -> Void
  func body(content: Content) -> some View {
    if on { content.accessibilityAction(named: "Edit this message", start) } else { content }
  }
}

/**
 * #548, ADR-010, [DEV REVIEW]: Edit under your saved message in an opened chat. A heard message says where it came from
 * first. Send (or Return) is the one thing here that sends, and only the owner's text, through chat.edit. Opening it
 * and switching versions only read (history.versions). Delete this version waits for its confirm.
 */
struct StoredMessageEdit: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  let entry: HistoryEntry
  let close: () -> Void
  /// The version shown (its entry id); nil = this message.
  @State private var pick: String? = nil
  @State private var draft: String
  @State private var confirmDelete = false
  @FocusState private var fieldFocused: Bool

  init(model: AppModel, entry: HistoryEntry, close: @escaping () -> Void) {
    self.model = model
    self.entry = entry
    self.close = close
    _draft = State(initialValue: entry.said)
  }

  private var all: [HistoryEntry] { model.versions[entry.id]?.entries ?? [] }
  private var shown: HistoryEntry { all.first { $0.id == pick } ?? entry }

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      if let line = editSourceLine(shown.source) {
        Text(verbatim: line).font(TypeScale.secondary).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
      }
      if all.count > 1 { versionSwitch }
      TextField("Edit this message", text: $draft).textFieldStyle(.roundedBorder).font(TypeScale.body)
        .accessibilityLabel("Edit this message").focused($fieldFocused)
        .onSubmit { sendDraft() }
      HStack(spacing: Space.s) {
        QuietButton("Send", symbol: "paperplane") { sendDraft() }
          .disabled(model.isWorking || shown.conv.isEmpty || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        QuietButton("Cancel") { close() }
        if all.count > 1 { QuietButton("Delete this version", destructive: true) { confirmDelete = true } }
      }
    }
    .frame(maxWidth: 420, alignment: .leading)
    // Focus set in the same pass can be dropped before the field joins the window's focus chain.
    .onAppear { model.loadVersions(entry.id); DispatchQueue.main.async { fieldFocused = true } }
    .alert("Delete this version?", isPresented: $confirmDelete) {
      // ponytail: the thread keeps the deleted turns until the chat is opened again; an edit on them is refused.
      Button("Delete", role: .destructive) { model.deleteVersion(shown.id); close() }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(verbatim: "This message and what followed it in this version are deleted. The other versions stay. If another version still uses these messages, nothing is deleted.")
    }
  }

  /// "Version N of M" (ADR-010). Switching shows that version's words in the field; it sends nothing.
  private var versionSwitch: some View {
    let i = all.firstIndex { $0.id == shown.id } ?? 0
    return HStack(spacing: Space.s) {
      Button { pick = all[i - 1].id; draft = all[i - 1].said } label: { Image(systemName: "chevron.left") }
        .buttonStyle(.plain).disabled(i == 0).accessibilityLabel("Previous version")
      Text(verbatim: "Version \(i + 1) of \(all.count)").font(TypeScale.secondary).foregroundColor(t.ink2)
      Button { pick = all[i + 1].id; draft = all[i + 1].said } label: { Image(systemName: "chevron.right") }
        .buttonStyle(.plain).disabled(i + 1 >= all.count).accessibilityLabel("Next version")
    }
  }

  private func sendDraft() {
    guard !model.isWorking, !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    if model.editMessage(shown, viewing: shown.conv, text: draft) { close() }
  }
}

/** A step's outcome: the step text says it in words, the shape says it without colour (#140). */
enum StepStatus: Equatable {
  case ok, refused, failed
  /** From the listener's step status. ponytail: an unknown status shows as failed, never as done. */
  init(_ raw: String) {
    switch raw {
    case "ok": self = .ok
    case "refused": self = .refused
    default: self = .failed
    }
  }
}

/** Check = done, hand = refused, x mark = failed. Used by the action chain. */
struct StepMark: View {
  @Environment(\.stephenTheme) var t
  let status: StepStatus

  var body: some View {
    let (symbol, color): (String, Color) = {
      switch status {
      case .ok: return ("checkmark", t.ink2)
      case .refused: return ("hand.raised.fill", t.warn)
      case .failed: return ("xmark", t.bad)
      }
    }()
    return Image(systemName: symbol).font(TypeScale.size(10, weight: .bold)).foregroundColor(color)
      .frame(width: 12 + TypeScale.bump).accessibilityHidden(true)
  }
}

/**
 * The label over a problem message. "Didn't work" only when the steps show a failure and no refusal; "Refused" only
 * when they show a refusal and no failure. Anything else (no steps, both) stays "Problem": a refusal is never
 * called "Didn't work".
 */
func problemLabel(_ steps: [ChatStep]) -> String {
  let s = steps.map { StepStatus($0.status) }
  let refused = s.contains(.refused), failed = s.contains(.failed)
  if failed && !refused { return "Didn't work" }
  if refused && !failed { return "Refused" }
  return "Problem"
}

/** "3 steps · 9.8 s", folded by default; open, one line per step, refusals and failures named in words. */
struct ActionChain: View {
  @Environment(\.stephenTheme) var t
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  let steps: [ChatStep]
  /** "9.8 s" (the reply's time line), may be empty. */
  let seconds: String
  @State private var open = false

  var body: some View {
    let refused = steps.filter { $0.status == "refused" }.count
    var parts = [steps.count == 1 ? "1 step" : "\(steps.count) steps"]
    let failed = steps.filter { $0.status == "failed" }.count
    if refused > 0 { parts.append(refused == 1 ? "1 refused" : "\(refused) refused") }
    if failed > 0 { parts.append("\(failed) failed") }
    if !seconds.isEmpty { parts.append(seconds) }
    let summary = parts.joined(separator: " · ")
    return VStack(alignment: .leading, spacing: Space.xs) {
      Button {
        if reduceMotion { open.toggle() } else { withAnimation(.easeInOut(duration: Motion.state)) { open.toggle() } }
      } label: {
        HStack(spacing: Space.xs) {
          Image(systemName: "chevron.right").font(TypeScale.size(10, weight: .semibold))
            .rotationEffect(.degrees(open ? 90 : 0))
          Text(verbatim: summary).font(TypeScale.secondary)
        }
        .foregroundColor(t.ink2).frame(minHeight: 24).contentShape(Rectangle())  // a 24 pt target (#145)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(Text(verbatim: "What Stephen did: " + summary))
      .accessibilityHint(open ? "Hides the steps" : "Shows the steps")
      if open {
        VStack(alignment: .leading, spacing: 4) {
          ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
            HStack(alignment: .firstTextBaseline, spacing: Space.s) {
              StepMark(status: StepStatus(s.status))
              Text(verbatim: s.text).font(TypeScale.secondary)
                .foregroundColor(s.status == "ok" ? t.ink2 : t.ink).fixedSize(horizontal: false, vertical: true)
            }
          }
        }
        .padding(.leading, Space.m)
        .overlay(Rectangle().fill(t.line).frame(width: 1), alignment: .leading)
        .transition(.opacity)
      }
    }
  }
}

/// Paper only: a hard ink block 4 pt down-right behind the question card, the website's look. The card itself (its
/// fill and warn outline, #139) is drawn by ConfirmMessage the same in every theme; this only adds the block.
private struct PaperBacking: ViewModifier {
  @Environment(\.stephenTheme) var t
  func body(content: Content) -> some View {
    if t.paper {
      // Room for the block inside the thread's scroll view, which clips.
      content.background(RoundedRectangle(cornerRadius: Corner.list).fill(t.ink).offset(x: 4, y: 4))
        .padding(.trailing, 4).padding(.bottom, 4)
    } else {
      content
    }
  }
}

/// Calls `onShow` when the view's window comes on screen. SwiftUI sends no appear for a closed window that opens again.
private struct WindowShown: NSViewRepresentable {
  let onShow: () -> Void
  func makeNSView(context: Context) -> Watcher { return Watcher() }
  func updateNSView(_ v: Watcher, context: Context) { v.onShow = onShow }

  final class Watcher: NSView {
    var onShow: () -> Void = {}
    private var watch: NSKeyValueObservation? = nil
    override func viewDidMoveToWindow() {
      watch = window?.observe(\.isVisible, options: [.new]) { [weak self] _, change in
        if change.newValue == true { self?.onShow() }
      }
    }
  }
}

/// The gate's question as a message: computed facts first, model and page text quoted and labelled (the gate's own
/// text). The full fact list is kept, in a short scroll, so the owner can decide from it alone, as with the dialog.
struct ConfirmMessage: View {
  @Environment(\.stephenTheme) var t
  let question: PendingConfirm
  let waiting: Int
  let answer: (Bool) -> Void
  let always: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      Text(verbatim: "Needs your OK").safetyLabelStyle(t).accessibilityAddTraits(.isHeader)
      if let from = confirmFromLine(question.source) {
        Text(verbatim: from).font(TypeScale.secondary).foregroundColor(t.ink2)
      }
      Text(verbatim: question.title).font(t.paper ? paperHead(16) : TypeScale.body.weight(.semibold)).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
      ScrollView {
        Text(verbatim: question.body).font(TypeScale.secondary).foregroundColor(t.paper ? t.ink : t.ink2).textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(t.paper ? Space.s : 0)
          .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.paper ? Theme.sky : Color.clear))
      }
      .frame(maxHeight: 84).fixedSize(horizontal: false, vertical: true)
      .accessibilityLabel(Text(verbatim: "Details: " + question.body))
      ConfirmButtons(question: question, waiting: waiting, answer: answer, always: always)
    }
    .padding(Space.m)
    .background(RoundedRectangle(cornerRadius: Corner.list).fill(t.surface2))
    // A 1.5 pt warn outline all round, no side stripe: the most distinct shape, in every theme (#139).
    .overlay(RoundedRectangle(cornerRadius: Corner.list).stroke(t.warn, lineWidth: 1.5))
    .accessibilityElement(children: .contain)
  }
}
