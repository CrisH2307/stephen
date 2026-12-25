// Stephen Helper: the Ask box (UI-PLAN v3.2 section 5). A 360 pt non-activating chat panel under the menu bar icon,
// opened by clicking the icon, by F5 (push-to-talk, shown while you talk) or by Cmd+K inside the app. It is a real
// chat: the current conversation as a scrolling thread (ChatThreadView, the same one Home shows), with the input at the
// bottom, all from AppModel (the same app.sock connection and chat as the Stephen window). Drag it by the strip on
// top; it remembers where you left it. The strip shows Stephen's state as a word (S9). The ... button opens a normal
// pop-up menu over the box (the chat title, New chat, pin, Reset position, usage), so the chat stays in view.
//
// Motion: the panel window never changes size. It is a fixed, transparent canvas; only the card inside it grows and
// shrinks, one SwiftUI animation of its height (clicks on the transparent part go through to the app below). Resizing
// the window while SwiftUI also animated the content was the jumpy look in the owner's recording of 2026-11-09.
//
// Untrusted text (replies, what was heard) is shown with Text(verbatim:), never as Markdown.
// Threading: main thread only (AskBoxController is @MainActor; main.swift reaches it like StatusMenu).

import AppKit
import Combine
import SwiftUI

/** Box-only state; everything else is read from AppModel. */
final class AskBoxState: ObservableObject {
  @Published var draft = ""
  /** Push-to-talk started from the box's mic button (tap the box again to send). */
  @Published var micHeld = false
  /** The helper has no working key listener (no Input Monitoring): F5, Fn+Option and Esc never reach Stephen. */
  @Published var keysOff = false
  /** Why the box's Start button couldn't start Stephen, or nil. */
  @Published var startProblem: String? = nil
  /** Stay open when you click elsewhere. Remembered. */
  @Published var pinned = UserDefaults.standard.bool(forKey: "askBoxPinned") {
    didSet { UserDefaults.standard.set(pinned, forKey: "askBoxPinned") }
  }
}

enum AskBoxMode: Equatable {
  case offline
  case listening
  case chat

  static func of(_ model: AppModel, _ box: AskBoxState) -> AskBoxMode {
    if !model.confirms.isEmpty { return .chat }  // the question is a message in the thread
    if model.connection != .online { return .offline }
    if model.state == "recording" || box.micHeld { return .listening }
    return .chat
  }
}

/// The Ask box strip's state word (S9): is Stephen ready, listening or busy, in words with a dot (never colour alone).
/// Off the link it is the sidebar's word (#656), so "Offline" means a listener runs but can't be reached.
func askBoxStateWord(connection: AppConnectionState, state: String, listening: Bool, working: Bool, listener: ListenerStatus)
  -> (word: String, kind: StatusKind)
{
  if connection != .online { return listenerWord(connection: connection, listening: listening, listener: listener) }
  if state == "recording" { return ("Listening", .ok) }
  if working { return ("Working", .idle) }
  if state == "speaking" { return ("Speaking", .idle) }
  return listening ? ("Ready", .ok) : ("Microphone off", .warn)
}

struct AskBoxActions {
  var close: () -> Void
  var micDown: () -> Void
  var stop: () -> Void
  /** Esc while the box's mic is on: cancel through the helper's Esc path (never sends). */
  var micCancel: () -> Void
  var openApp: () -> Void
  var reviewMemory: () -> Void
  /** A refusal's "See what Stephen may do": the window on Settings > Privacy and permissions (L1). */
  var openPermissions: () -> Void
  var quit: () -> Void
  /** The owner let go of the drag strip: remember where the box is. */
  var dragEnded: () -> Void
  var resetPosition: () -> Void
  /** Start `stephen listen`, the sidebar's Start: done(nil) when started, else why not (#144). */
  var start: (@escaping (String?) -> Void) -> Void
}

// ───────────────────────────── view ─────────────────────────────

/// Allow and Deny for one question. Both stay disabled for 0.75 s each time the shown question changes or the palette
/// closes, so a double click, or a click aimed at the menu bar icon as the box opens, can't answer a question the owner
/// hasn't seen (R9-6).
/// "Always allow" (#547) shows under them only when the question came with an offer (rememberOffer): a quiet button,
/// click only, behind the same delay. Its text and the lines under it come from the structured pairs, never the body.
struct ConfirmButtons: View {
  @Environment(\.stephenTheme) var t
  let question: PendingConfirm
  let waiting: Int
  let answer: (Bool) -> Void
  let always: () -> Void
  /// The main window's ⌘K palette is open: both buttons are off until it closes (UI-V4-IA-PLAN 7.5.4).
  @Environment(\.paletteOpen) var paletteOpen
  @Environment(\.paletteCloses) var paletteCloses
  @State private var armed: String? = nil

  var body: some View {
    // Counts the closes, so it is off at once after one, even when open and close fall into the same screen update.
    let wait = "\(paletteCloses) \(question.id)"
    let live = armed == wait
    let offer = rememberOffer(question.rememberable)
    VStack(alignment: .trailing, spacing: Space.s) {
      HStack(spacing: Space.s) {
        if waiting > 1 { Text(verbatim: "1 of \(waiting)").font(TypeScale.secondary).foregroundColor(t.ink2) }
        Spacer()
        // Deny first, so keyboard focus (Full Keyboard Access) lands on it; Return is not bound to Allow.
        // Same width, so neither looks like the default.
        QuietButton("Deny", minWidth: 76) { answer(false) }
        PrimaryButton("Allow", minWidth: 76) { answer(true) }
      }
      // After Deny and Allow, on its own row so a long site name fits. No Return, no Esc and no shortcut reach it.
      if let offer = offer {
        QuietButton(offer.button, action: always)
        VStack(alignment: .trailing, spacing: 2) {
          Text(verbatim: REMEMBER_LEAD).font(TypeScale.secondary).foregroundColor(t.ink2)
          ForEach(Array(offer.lines.enumerated()), id: \.offset) { item in
            Text(verbatim: item.element).font(TypeScale.secondary).foregroundColor(t.ink)
          }
        }
        .multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true)
      }
    }
    .disabled(!live || paletteOpen).opacity(live ? 1 : 0.5)
    .task(id: wait) {
      armed = nil
      try? await Task.sleep(nanoseconds: 750_000_000)
      if !Task.isCancelled { armed = wait }
    }
    .modifier(WaitWords(waiting: !live))
  }
}

/// Says why Allow and Deny are grey (#139). The line keeps its room when the words go, so no button moves under the
/// pointer, and it sits outside the buttons' dimming, so it stays readable.
struct WaitWords: ViewModifier {
  @Environment(\.stephenTheme) var t
  let waiting: Bool
  func body(content: Content) -> some View {
    VStack(alignment: .trailing, spacing: Space.xs) {
      Text(verbatim: "Ready in a moment").font(TypeScale.secondary).foregroundColor(t.ink2)
        .opacity(waiting ? 1 : 0).accessibilityHidden(!waiting)
      content
    }
  }
}

/// What VoiceOver says when a question reaches the front, or nil when `last` was already said (#145). Only the shown
/// question: naming one that waits behind it would pair its title with the wrong Allow. It never asks for a spoken yes.
func questionAnnouncement(_ confirms: [PendingConfirm], last: String?) -> String? {
  guard let q = confirms.first, q.id != last else { return nil }
  return "Stephen asks first: \(q.title)"
}

struct AskBoxView: View {
  @Environment(\.stephenTheme) var t
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @ObservedObject var model: AppModel
  @ObservedObject var box: AskBoxState
  @ObservedObject var control: StephenControl
  let actions: AskBoxActions
  /// The card's shown height. It follows the content's own height with one ease, so the card opens and closes like a
  /// drawer; the content itself switches at once and is clipped to the card while it moves.
  @State private var cardHeight: CGFloat = 0

  var body: some View {
    let mode = AskBoxMode.of(model, box)
    VStack(alignment: .leading, spacing: Space.s) {
      topStrip
      content(mode)
    }
    .padding(.horizontal, Space.l).padding(.bottom, Space.l).padding(.top, Space.xs)
    .frame(width: AskBoxController.cardWidth, alignment: .leading)
    .fixedSize(horizontal: false, vertical: true)
    .background(GeometryReader { g in Color.clear.preference(key: AskBoxSizeKey.self, value: g.size) })
    .frame(height: cardHeight > 0 ? cardHeight : nil, alignment: .top)
    .clipShape(RoundedRectangle(cornerRadius: t.paper ? Corner.paperAskBox : Corner.askBox, style: .continuous))
    .modifier(AskCard())
    .background(shortcuts)
    .onPreferenceChange(AskBoxSizeKey.self) { size in follow(size.height) }
    .onChange(of: model.thread.last?.id) { _ in model.refreshUsage() }  // the menu's usage lines stay current
    .onExitCommand { escape(mode) }
  }

  private func follow(_ h: CGFloat) {
    guard h > 0, abs(h - cardHeight) > 0.5 else { return }
    // A waiting question appears at once, never with a height animation (#139).
    if cardHeight == 0 || reduceMotion || !model.confirms.isEmpty { cardHeight = h; return }
    withAnimation(.easeInOut(duration: Motion.bar)) { cardHeight = h }
  }

  /// Drag the strip to move the box. The ... button sits beside it, not on top: an AppKit drag view would take
  /// its clicks (that was the "can't open the menu" bug). The state word sits next to ... (S9); the chat title is in
  /// the ... menu (R7).
  private var topStrip: some View {
    let s = askBoxStateWord(
      connection: model.connection, state: model.state, listening: model.listening, working: model.isWorking,
      listener: control.listener)
    return HStack(spacing: Space.xs) {
      ZStack {
        DragStrip(onEnd: actions.dragEnded)
        Capsule().fill(t.paper ? t.ink2 : t.line).frame(width: 36, height: 4).accessibilityHidden(true).allowsHitTesting(false)
        HStack {
          if t.paper { Text(verbatim: "Stephen").font(paperHead(15)).foregroundColor(t.ink).accessibilityHidden(true) }
          Spacer(minLength: 0)
          StatusPill(s.word, kind: s.kind)
        }
        .padding(.leading, Space.xs).padding(.trailing, Space.s).allowsHitTesting(false)  // room before ⋯ and ✕
      }
      menu
      Button(action: actions.close) {
        Image(systemName: "xmark").font(TypeScale.size(13, weight: .semibold)).foregroundColor(t.ink2)
          .frame(width: 28, height: 28).contentShape(Rectangle())
      }
      .buttonStyle(.plain).help("Close (Esc)").accessibilityLabel("Close")
    }
    .frame(height: 32)
    .accessibilityElement(children: .contain)
  }

  @ViewBuilder
  private func content(_ mode: AskBoxMode) -> some View {
    switch mode {
    case .chat, .listening:
      let listening = mode == .listening
      if !listening, !model.thread.isEmpty || !model.confirms.isEmpty || model.isWorking {
        // Fixed height once the chat has started (owner, 2026-11-09): the box keeps one size and a long chat scrolls,
        // instead of growing with every message.
        ChatThreadView(model: model, links: ChatLinks(permissions: actions.openPermissions)).frame(height: 340)
      }
      // One field in both modes, so the mic turns into Stop in place (#545). Stop and Return never send the typed draft.
      // Return ends only the box's own press: on wake word or F5 listening it would be Esc and drop the words.
      AskField(listening ? "Listening…" : "Ask Stephen", text: $box.draft,
               onMic: listening ? actions.stop : actions.micDown, listening: listening,
               onSubmit: listening ? { if box.micHeld { actions.stop() } } : send)
      if listening, box.keysOff {
        Text(verbatim: "F5 and Esc don't reach Stephen from other apps (needs Input Monitoring). Here: Stop to send, Esc to cancel.")
          .font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      }
    case .offline:
      // The window's words for the same state (OfflineView.title); Start explains if a listener already runs.
      Text(verbatim: control.listener == .stopped ? "\(WORD_NOT_LISTENING)." : control.listener == .starting ? "Stephen is starting…" : "Can't reach Stephen.")
        .font(TypeScale.body).foregroundColor(t.ink)
      if let p = box.startProblem {
        Text(verbatim: p).font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      }
      PrimaryButton("Start") { box.startProblem = nil; actions.start { box.startProblem = $0 } }
    }
  }

  /// A normal pop-up menu: it opens over the box and the chat stays where it is. The shortcuts (⌘N, ⌘O, ⌘Q) are the
  /// hidden buttons below, so they also work with the menu closed.
  private var menu: some View {
    Menu {
      // The chat's title (your first words, verbatim); a label, not a button.
      Text(verbatim: model.threadTitle)
      Divider()
      Button("New chat  ⌘N") { newChat() }
      Button("Open Stephen  ⌘O") { actions.openApp() }
      Toggle("Pin open", isOn: $box.pinned)
      Button("Reset position") { actions.resetPosition() }
      // Shown only once a `usage` answer arrives (usage.get, P2); an older listener never answers.
      if model.usage?.context != nil || model.usage?.memory != nil {
        Divider()
        if let m = model.usage?.context { Text(verbatim: usageLine("This chat", m.percent, m.warn, "context used")) }
        if let m = model.usage?.memory { Text(verbatim: usageLine("Memory", m.percent, m.warn, "full")) }
      }
      Button("Open Memory") { actions.reviewMemory() }
      Divider()
      Button("Quit  ⌘Q") { actions.quit() }
    } label: {
      Image(systemName: "ellipsis").font(TypeScale.size(16)).foregroundColor(t.ink2)
    }
    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
    .frame(width: 28, height: 28)
    .help("More").accessibilityLabel("More")
  }

  /** Cmd+N / Cmd+O / Cmd+Q while the box has focus. */
  private var shortcuts: some View {
    ZStack {
      Button("") { newChat() }.keyboardShortcut("n")
      Button("") { actions.openApp() }.keyboardShortcut("o")
      Button("") { actions.quit() }.keyboardShortcut("q")
    }
    .opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
  }

  private func send() {
    if model.sendChat(box.draft) { box.draft = "" }
  }

  private func newChat() {
    box.draft = ""
    model.startNewChat()
  }

  private func escape(_ mode: AskBoxMode) {
    if model.denyFirstConfirm() { return }  // Esc = Deny, like the dialog
    switch mode {
    case .listening where box.micHeld: actions.micCancel()
    case .chat where model.canStop: model.stopChat()
    default: actions.close()
    }
  }
}

/// The card's look: a calm outline and soft shadow, or in Paper the lavender card with an ink edge and a hard shadow.
private struct AskCard: ViewModifier {
  @Environment(\.stephenTheme) var t
  func body(content: Content) -> some View {
    if t.paper {
      content.paperBox(t, fill: t.askFill, radius: Corner.paperAskBox)
    } else {
      content
        .background(RoundedRectangle(cornerRadius: Corner.askBox).fill(t.surface).shadow(color: .black.opacity(0.18), radius: 14, y: 6))
        .overlay(RoundedRectangle(cornerRadius: Corner.askBox).stroke(t.line, lineWidth: 1))
    }
  }
}

/// The top strip: mouse down starts a window drag (performDrag returns when the button is released).
private struct DragStrip: NSViewRepresentable {
  let onEnd: () -> Void
  func makeNSView(context: Context) -> DragView { return DragView() }
  func updateNSView(_ v: DragView, context: Context) { v.onEnd = onEnd }

  final class DragView: NSView {
    var onEnd: () -> Void = {}
    override var mouseDownCanMoveWindow: Bool { return true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { return true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }
    override func mouseDown(with event: NSEvent) {
      window?.performDrag(with: event)
      onEnd()
    }
  }
}

/** "Memory: 85% full, almost full". Words, not color: the menu is plain text (UI-PLAN section 2). */
func usageLine(_ title: String, _ percent: Int, _ warn: Bool, _ word: String) -> String {
  let p = min(max(percent, 0), 100)
  return "\(title): \(p)% \(word)" + (warn ? ", almost full" : "")
}

// ───────────────────────────── panel ─────────────────────────────

private struct AskBoxSizeKey: PreferenceKey {
  static var defaultValue: CGSize = .zero
  static func reduce(value: inout CGSize, nextValue: () -> CGSize) { value = nextValue() }
}

/** Borderless, non-activating: it can take typing without pulling Stephen's other windows forward. */
final class AskPanel: NSPanel {
  var onEscape: () -> Void = {}
  override var canBecomeKey: Bool { return true }
  override func cancelOperation(_ sender: Any?) { onEscape() }
}

@MainActor
final class AskBoxController: NSObject {
  let model: AppModel
  let control: StephenControl
  let box = AskBoxState()
  private var panel: AskPanel? = nil
  private var clickMonitor: Any? = nil
  private var confirmWatch: AnyCancellable? = nil
  private var stateWatch: AnyCancellable? = nil
  /** The listener has started recording the box's own press. */
  private var pressHeard = false
  /** The last state said the microphone is gone (#799). */
  private var micGone = false
  /** The id of the question VoiceOver was told about last. */
  private var announced: String? = nil
  /** The menu bar button the box hangs under. */
  var anchor: () -> NSStatusBarButton? = { nil }
  var openWindow: (Page?) -> Void = { _ in }
  var quit: () -> Void = {}
  /** Push-to-talk down/up through the same path as F5. */
  var ptt: (Bool) -> Void = { _ in }
  /** The Esc key's path in the helper (esc, then the press ends): Esc in the box cancels, never sends. */
  var cancelTalk: () -> Void = {}
  /** Ends a press the listener no longer records. It sends nothing and leaves a running command alone. */
  var pressOver: () -> Void = {}

  init(model: AppModel, control: StephenControl) {
    self.model = model
    self.control = control
    super.init()
    // A question from the gate opens the box (focused, so Esc works, but no button is the default).
    confirmWatch = model.$confirms.receive(on: DispatchQueue.main).sink { [weak self] list in
      guard !list.isEmpty else { return }
      MainActor.assumeIsolated {
        self?.show(focus: true, selectField: false)
        self?.announce(list)
      }
    }
    stateWatch = model.$state.sink { [weak self] s in MainActor.assumeIsolated { self?.listenerState(s) } }
  }

  /// The listener can end the box's press by itself: length limit, lost microphone, restart (#623). End the helper's
  /// press too, not only the box's flag, or the next click on the mic is swallowed.
  /// A microphone gap keeps the press, as for a held F5: the listener still has the words (#799). A press made in the
  /// gap is never called "recording", so there only the listener's end ("idle") ends it.
  func listenerState(_ s: String) {
    let wasGone = micGone
    micGone = s == "mic_off"
    guard box.micHeld, !micGone else { return }
    if s == "recording" { pressHeard = true; return }
    guard pressHeard || (wasGone && s == "idle") else { return }
    box.micHeld = false
    pressOver()
  }

  /// Here and not in the card: the Ask box and the window can both show the question, and it is said once.
  private func announce(_ list: [PendingConfirm]) {
    guard let words = questionAnnouncement(list, last: announced) else { return }
    announced = list.first?.id
    var said = AttributedString(words)
    said.accessibilitySpeechAnnouncementPriority = .high  // the box takes focus now, and that would cut it off
    AccessibilityNotification.Announcement(said).post()
  }

  var isShown: Bool { return panel?.isVisible ?? false }

  func toggle() {
    if isShown { close() } else { show(focus: true) }
  }

  /** focus: take the keyboard (click, Cmd+K). F5 shows it without taking focus from the app you are in. */
  func show(focus: Bool, selectField: Bool = true) {
    let p = panel ?? makePanel()
    panel = p
    if !isShown {
      place(p)
      p.orderFrontRegardless()
      watchOutsideClicks()
    }
    if focus {
      p.makeKey()
      if selectField { DispatchQueue.main.async { p.selectKeyView(following: p.contentView ?? NSView()) } }
    }
  }

  /** Stays open while a question waits: it ends with Allow, Deny (or Esc), or the gate's timeout. */
  func close() {
    guard model.confirms.isEmpty else { return }
    // A click outside (or any close) while listening cancels like Esc; it never sends (#107).
    if box.micHeld { box.micHeld = false; cancelTalk() }
    if let m = clickMonitor { NSEvent.removeMonitor(m) }
    clickMonitor = nil
    panel?.orderOut(nil)
  }

  /** Home's mic: open the box and start listening. Its Stop ends listening the same way as the box's Stop. */
  func talk() {
    if box.micHeld || model.state == "recording" { return stop() }
    show(focus: true, selectField: false)
    micDown()
  }

  func micDown() {
    pressHeard = false
    box.micHeld = true
    ptt(true)
  }

  private func micUp() {
    box.micHeld = false
    ptt(false)
  }

  /// Stop ends the box's own press the F5 key-up way, which sends what was heard. Listening started elsewhere (a
  /// held F5, the wake word) is cancelled like Esc: a key-up only ends a press the helper saw start.
  func stop() {
    // ponytail: model.state can lag the listener by a push, so an Esc sent just as a capture ends can cancel the
    // command it became. A listener-side "cancel the capture only" request would close that gap.
    if box.micHeld { micUp() } else { cancelTalk() }
  }

  /// The card, and the fixed transparent panel around it. The panel is as tall as the card can get (strip, a 340 pt
  /// thread, the field) plus a margin for the card's shadow, so the window itself never resizes.
  static let cardWidth: CGFloat = 360
  private static let cardMaxHeight: CGFloat = 520
  private static let margin: CGFloat = 24
  private static var panelSize: NSSize {
    return NSSize(width: cardWidth + 2 * margin, height: cardMaxHeight + 2 * margin)
  }

  private func makePanel() -> AskPanel {
    let p = AskPanel(
      contentRect: NSRect(origin: .zero, size: Self.panelSize), styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered, defer: false)
    p.isFloatingPanel = true
    p.level = .statusBar
    p.backgroundColor = .clear
    p.isOpaque = false
    p.hasShadow = false  // the card draws its own shadow; a window shadow would outline the whole canvas
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    p.setAccessibilityLabel("Ask Stephen")
    // Esc that reaches the panel itself (not the SwiftUI view): a waiting question first (Deny, R10a-5), then cancel a
    // recording (never send it through close()), then close.
    p.onEscape = { [weak self] in
      guard let self else { return }
      if self.model.denyFirstConfirm() { return }
      if self.box.micHeld { self.box.micHeld = false; self.cancelTalk() } else { self.close() }
    }
    let actions = AskBoxActions(
      close: { [weak self] in self?.close() },
      micDown: { [weak self] in self?.micDown() },
      stop: { [weak self] in self?.stop() },
      micCancel: { [weak self] in self?.box.micHeld = false; self?.cancelTalk() },
      openApp: { [weak self] in self?.openWindow(nil) },
      reviewMemory: { [weak self] in self?.openWindow(.memory) },
      openPermissions: { [weak self] in selectSettingsPane(.privacy); self?.openWindow(.settings) },
      quit: { [weak self] in self?.quit() },
      dragEnded: { [weak self] in self?.savePosition() },
      resetPosition: { [weak self] in self?.resetPosition() },
      start: { [weak self] done in self?.control.start(done) })
    let root = AskBoxView(model: model, box: box, control: control, actions: actions)
      .stephenThemedBySettings()
      .padding(Self.margin)
      .frame(width: Self.panelSize.width, height: Self.panelSize.height, alignment: .top)
    p.contentView = NSHostingView(rootView: root)
    return p
  }

  /// Where the owner left the box: the card's left edge and top edge. The card grows downward, so the top is the anchor.
  private static let savedXKey = "askBoxX", savedTopKey = "askBoxTop"

  private func savePosition() {
    guard let f = panel?.frame else { return }
    UserDefaults.standard.set(Double(f.minX + Self.margin), forKey: Self.savedXKey)
    UserDefaults.standard.set(Double(f.maxY - Self.margin), forKey: Self.savedTopKey)
  }

  /** The panel frame for a card whose top-left corner is at (left, top), in screen coordinates. */
  private static func panelFrame(cardLeft: CGFloat, cardTop: CGFloat) -> NSRect {
    let s = panelSize
    return NSRect(x: cardLeft - margin, y: cardTop + margin - s.height, width: s.width, height: s.height)
  }

  /** "Reset position": forget the saved spot and go back under the menu bar icon. */
  private func resetPosition() {
    UserDefaults.standard.removeObject(forKey: Self.savedXKey)
    UserDefaults.standard.removeObject(forKey: Self.savedTopKey)
    if let p = panel { place(p) }
  }

  /// The saved spot, only if the card's top part is still on a screen (a monitor may have been unplugged).
  private func savedFrame() -> NSRect? {
    let d = UserDefaults.standard
    guard let x = d.object(forKey: Self.savedXKey) as? Double, let top = d.object(forKey: Self.savedTopKey) as? Double else { return nil }
    let strip = NSRect(x: x, y: top - 80, width: Double(Self.cardWidth), height: 80)
    guard NSScreen.screens.contains(where: { $0.visibleFrame.intersects(strip) }) else { return nil }
    return Self.panelFrame(cardLeft: CGFloat(x), cardTop: CGFloat(top))
  }

  /** Where the owner left it, else under the menu bar icon, inside the screen. */
  private func place(_ p: NSPanel) {
    if let f = savedFrame() {
      p.setFrame(f, display: true)
      return
    }
    let w = Self.cardWidth
    var left: CGFloat = 0, top: CGFloat = 0
    if let b = anchor(), let bw = b.window {
      let r = bw.convertToScreen(b.convert(b.bounds, to: nil))
      left = r.midX - w / 2
      top = r.minY - 6
      if let vis = bw.screen?.visibleFrame { left = min(max(left, vis.minX + 8), vis.maxX - w - 8) }
    } else if let vis = NSScreen.main?.visibleFrame {
      left = vis.maxX - w - 8
      top = vis.maxY - 6
    }
    p.setFrame(Self.panelFrame(cardLeft: left, cardTop: top), display: true)
  }

  /** A click in another app closes the box (clicks in Stephen's own windows don't reach a global monitor). */
  private func watchOutsideClicks() {
    guard clickMonitor == nil else { return }
    clickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
      MainActor.assumeIsolated { if self?.box.pinned == false { self?.close() } }
    }
  }
}
