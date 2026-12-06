// Stephen Helper: Home (UI-V4-IA-PLAN section 6.1), a chat layout. With no messages: "Morning, Cris.", the date, a
// large centred composer with the mic and Send, and three suggestion chips. Jobs and past chats have their own pages.
// With messages: the same thread as the Ask box (ChatThreadView) and the composer at the bottom. No weather, no cards.
// The chat title and New chat (⌘N) are in the window toolbar (UI v4, MainWindow.swift).
//
// Motion: one layout, not two swapped views. The composer is the same view in both states; the space under it shrinks
// to nothing when the chat starts, so the composer glides from the centre to the bottom while the greeting and chips
// fade out and the thread fades in (above and below it, never pushing it). Instant with Reduce Motion.

import AVFoundation
import SwiftUI

/**
 * #621: the first Mac permission that is off, as one line and one button, or nil when all are on. A permission not
 * read yet counts as on, so Home never warns before macOS has answered.
 */
func homePermissionLine(_ on: [String: Bool], micNotAsked: Bool) -> (row: PermissionRow, line: String, ask: Bool)? {
  guard let p = SETUP_PERMISSIONS.first(where: { on[$0.id] == false }) else { return nil }
  // Every `why` reads "To <what it does>.", so it finishes the sentence.
  let line = "\(p.title) is off, so Stephen can't \(p.why.dropFirst("To ".count))"
  return (p, line, p.id == "microphone" && micNotAsked)
}

/** "Morning, Cris." / "Afternoon." Name is the first word of voice.aboutMe.name; none when it isn't set. */
func homeGreeting(hour: Int, name: String) -> String {
  let part = hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"
  let first = name.split(separator: " ").first.map(String.init) ?? ""
  return first.isEmpty ? "\(part)." : "\(part), \(first)."
}

/** Suggestion chips: a click puts the words in the field, nothing is sent until Send. */
let HOME_SUGGESTIONS = ["Plan my day", "What's due this week?", "Read my inbox"]

struct HomeView: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  @ObservedObject var nav: WindowNav
  let actions: WindowActions
  @FocusState private var composerFocused: Bool
  @State private var permissions: [String: Bool] = [:]
  // State, not read in body: a denied Ask now leaves `permissions` unchanged, and this must still flip the button.
  @State private var micNotAsked = false

  /// The composer text lives in WindowNav, so the ⌘K palette's Ask row can fill it (it never sends).
  private var draft: String {
    get { return nav.draft }
    nonmutating set { nav.draft = newValue }
  }

  /// No messages yet in this chat (a waiting question or a running command counts as a chat).
  private var isEmpty: Bool { return model.thread.isEmpty && model.confirms.isEmpty && !model.isWorking }

  /// What the composer's glide follows: messages or work, never the waiting questions, so a question never animates in
  /// or out, before or during a chat (#139).
  private var glide: Bool { return model.thread.isEmpty && !model.isWorking }

  var body: some View {
    let empty = isEmpty
    VStack(spacing: Space.m) {
      // Above the composer: the greeting (empty, sits on the composer) or the title and thread (chat, fills).
      ZStack(alignment: empty ? .bottom : .top) {
        if empty { greeting.transition(.opacity) } else { thread.transition(.opacity) }
      }
      .frame(maxHeight: .infinity)
      permissionLine
      composer
      // Under the composer: the chips while empty. It takes half the free height (so the composer sits in the
      // middle), then none once the chat starts, which is what moves the composer down.
      ZStack(alignment: .top) {
        if empty { extras.transition(.opacity) }
      }
      .frame(maxHeight: empty ? .infinity : 0, alignment: .top)
      .clipped()
    }
    .frame(maxWidth: 720)
    .padding(.horizontal, Space.xxl).padding(.vertical, Space.xl)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .stephenAnimation(Motion.bar, value: glide)
    // Ready to type again: after New chat (toolbar, ⌘N) and when the palette closes (its Ask row fills the composer).
    .onChange(of: empty) { e in if e { composerFocused = true; model.refreshHistory(); model.refreshAudit() } }
    .onChange(of: nav.paletteOpen) { open in if !open { composerFocused = true } }
    // Back from System Settings: the person may have just turned one on.
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in readMacPermissions() }
    .onAppear {
      readMacPermissions()
      model.refreshSettings()  // the name for the greeting
      model.refreshHistory()
      model.refreshAudit()  // the ⌘K palette searches past chats and their refusals
      // Ready to type when Home opens (#149). Next turn: the field must be in the window before it can take focus.
      DispatchQueue.main.async { composerFocused = true }
    }
  }

  private var greeting: some View {
    let now = Date()
    return VStack(spacing: Space.xs) {
      Text(verbatim: homeGreeting(hour: Calendar.current.component(.hour, from: now), name: model.ownerName))
        .font(TypeScale.homeTitle).foregroundColor(t.ink).accessibilityAddTraits(.isHeader)
      Text(verbatim: now.formatted(date: .complete, time: .omitted)).font(TypeScale.body).foregroundColor(t.ink2)
    }
    .padding(.bottom, Space.l)
  }

  @ViewBuilder private var permissionLine: some View {
    if let off = homePermissionLine(permissions, micNotAsked: micNotAsked) {
      HStack(spacing: Space.s) {
        Text(verbatim: off.line).font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: Space.s)
        QuietButton(off.ask ? "Ask now" : "Open Settings") {
          if off.ask {
            AVCaptureDevice.requestAccess(for: .audio) { _ in DispatchQueue.main.async { readMacPermissions() } }
          } else if let u = URL(string: off.row.settingsURL) {
            _ = NSWorkspace.shared.open(u)
          }
        }
      }
    }
  }

  private func readMacPermissions() {
    permissions = readPermissions()
    micNotAsked = AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined
  }

  /// The one composer, the same in both states (large, the mic and Send).
  private var composer: some View {
    HStack(spacing: Space.s) {
      AskField(text: $nav.draft, onMic: actions.talk, listening: model.state == "recording", large: true, onSubmit: send).focused($composerFocused)
      PrimaryButton("Send", action: send)
    }
  }

  private var extras: some View {
    HStack(spacing: Space.s) {
      ForEach(HOME_SUGGESTIONS, id: \.self) { s in Tag(s) { draft = s } }
    }
  }

  /// Messages: the same thread as the Ask box. The title and New chat are in the toolbar.
  private var thread: some View {
    ChatThreadView(model: model, links: ChatLinks(permissions: { selectSettingsPane(.privacy); nav.page = .settings }))
      .frame(maxHeight: .infinity)
  }

  private func send() {
    if model.sendChat(draft) { draft = "" }  // the reply shows right here in the thread
  }
}
