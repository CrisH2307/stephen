// Stephen Helper: Home (UI-V4-IA-PLAN section 6.1), a chat layout. With no messages: "Morning, Cris.", the date, a
// large centred composer with Talk and Send, and three suggestion chips. Jobs and past chats have their own pages.
// With messages: the same thread as the Ask box (ChatThreadView) and the composer at the bottom. No weather, no cards. The chat title and New chat (⌘N) are in the window toolbar
// (UI v4, MainWindow.swift).
//
// Motion: one layout, not two swapped views. The composer is the same view in both states; the space under it shrinks
// to nothing when the chat starts, so the composer glides from the centre to the bottom while the greeting and chips
// fade out and the thread fades in (above and below it, never pushing it). Instant with Reduce Motion.

import SwiftUI

/** "Morning, Cris." / "Afternoon." Name is the first word of voice.aboutMe.name; none when it isn't set. */
func homeGreeting(hour: Int, name: String) -> String {
  let part = hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"
  let first = name.split(separator: " ").first.map(String.init) ?? ""
  return first.isEmpty ? "\(part)." : "\(part), \(first)."
}

/// A past chat's status word (plan 6.1). A refusal is named first and never called done; a
/// failed step or an error is Failed. Same words and shapes as Conversations and the chat (#140).
func recentChatWord(_ entry: HistoryEntry, lines: [DoneLine]) -> (word: String, kind: StatusKind) {
  if lines.contains(where: { $0.status == .refused }) { return ("Refused", .warn) }
  if entry.outcome == "error" || lines.contains(where: { $0.status == .failed }) { return ("Failed", .bad) }
  if entry.outcome == "cancelled" { return ("Stopped", .idle) }
  if entry.outcome == "memory" { return ("Memory", .idle) }
  return ("Done", .ok)
}

/** Suggestion chips: a click puts the words in the field, nothing is sent until Send. */
let HOME_SUGGESTIONS = ["Plan my day", "What's due this week?", "Read my inbox"]

struct HomeView: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  @ObservedObject var nav: WindowNav
  let actions: WindowActions
  @FocusState private var composerFocused: Bool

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
      if model.resumeArmed { resumeLine }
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
    .onChange(of: empty) { e in if e { composerFocused = true; refreshRecent() } }
    .onChange(of: nav.paletteOpen) { open in if !open { composerFocused = true } }
    .onAppear {
      model.refreshSettings()  // the name for the greeting
      refreshRecent()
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

  /// ADR-007 v2: an Open in chat click is armed. The next message from the window continues that chat; Cancel drops it.
  private var resumeLine: some View {
    HStack(spacing: Space.s) {
      Text(verbatim: "Continuing an earlier chat. Your next message goes with it.").font(TypeScale.secondary).foregroundColor(t.ink2)
      Spacer(minLength: Space.s)
      QuietButton("Cancel") { model.cancelResume() }
    }
    .accessibilityElement(children: .contain)
  }

  /// The one composer, the same in both states (large, Talk and Send).
  private var composer: some View {
    HStack(spacing: Space.s) {
      AskField(text: $nav.draft, onMic: actions.talk, large: true, onSubmit: send).focused($composerFocused)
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

  /** Past chats and their status words, for the ⌘K palette's conversation search. */
  private func refreshRecent() { model.refreshHistory(); model.refreshAudit() }

  private func send() {
    if model.sendChat(draft) { draft = "" }  // the reply shows right here in the thread
  }
}
