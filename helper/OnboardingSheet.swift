// F9 first-run setup in the Stephen window (docs/ARCHITECTURE-PLAN.md F9). F9a: Claude Code present and signed in.
// F9b: the voice models, downloaded with progress and Try again (`stephen voice-setup --json-progress`).
// F9c: the three Mac permissions, read live from macOS, with Open Settings; then the first command to try.
// Every line here is Stephen's own fixed text, chosen by a code word from `stephen setup --status`; nothing from Claude
// Code, a page or the network is shown (#382, #390). Installing is the person's: the sheet only opens the official page
// (the same link as `stephen setup` and docs/guide/GETTING-STARTED.md), it never shows or runs an install command.

import AppKit
import AVFoundation
import SwiftUI

let CLAUDE_CODE_PAGE = "https://claude.com/claude-code"

/** The fixed line for each code word. Pure (tested from the TypeScript side by reading this file). */
func claudeSetupLine(_ word: String) -> String {
  switch word {
  case "checking": return "Checking Claude Code…"
  case "missing": return "Claude Code is not on this Mac yet. Open its page, follow the install steps there, then press Check again."
  case "signed_out": return "Claude Code is installed but not signed in. Open Terminal, paste the command below, press Return and sign in. Then press Check again."
  case "ok": return "Claude Code is ready and signed in."
  case "no_launch_info": return "Stephen Helper doesn't know where Stephen is yet. Open Terminal, paste the command below and press Return. Then press Check again."
  default: return "Stephen couldn't check Claude Code. Press Check again."
  }
}

/** The fixed line for the voice-model step. Pure. */
func modelSetupLine(_ word: String, _ p: ModelProgress?) -> String {
  if let p = p {
    switch p.event {
    case "downloading": return "Downloading voice model \(p.index) of \(p.total) (about \(p.mb) MB)…"
    case "extracting": return "Unpacking voice model \(p.index) of \(p.total)…"
    case "installed": return "Voice model \(p.index) of \(p.total) is ready."
    case "failed":
      switch p.reason {
      case "keywords": return "The voice models are in place, but Stephen can't use your wake phrase with them. Change it in Settings, Voice, then press Check again."
      case "busy": return "Another download of the voice models is running. Wait for it to finish, then press Check again."
      case "config": return "Stephen's settings file has a problem. Open Terminal, paste the command below and press Return to see what to fix. Then press Check again."
      default: return "The download stopped. Check the internet, then press Try again. What was already downloaded is kept."
      }
    default: break
    }
  }
  switch word {
  case "checking": return "Checking the voice models…"
  case "missing": return "Stephen needs its voice models on this Mac (wake word and speech to text). They stay on this Mac."
  case "ok": return "The voice models are ready."
  default: return "Stephen couldn't check the voice models. Press Check again."
  }
}

struct OnboardingSheet: View {
  @Environment(\.stephenTheme) var t
  let control: StephenControl
  @ObservedObject var model: AppModel
  /// Setup is finished: don't show this again.
  let finish: () -> Void
  /// Not now: close for this time only.
  let later: () -> Void
  @State private var claude = "checking"
  @State private var models = "checking"
  @State private var progress: ModelProgress? = nil
  @State private var downloading = false
  @State private var copied = ""  // the command copied last: two can show at once
  @State private var permissions: [String: Bool] = [:]
  @State private var startProblem: String? = nil

  var body: some View {
    VStack(alignment: .leading, spacing: Space.m) {
      Text(verbatim: "Set up Stephen").font(TypeScale.homeTitle).foregroundColor(t.ink).accessibilityAddTraits(.isHeader)
      Text(verbatim: "A few checks before your first command. Nothing here runs a script for you.")
        .font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      ScrollView {
        VStack(alignment: .leading, spacing: Space.m) {
          step
          modelsStep
          PermissionsStep(on: $permissions)
          BrowserSetupStep(model: model)
          ConnectionsSetupStep(model: model, control: control, canStart: ready) { startProblem = nil; control.start(from: "Setup Start") { startProblem = $0 } }
          if ready { doneStep }
        }
      }
      if let p = startProblem {
        Text(verbatim: p).font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      }
      HStack(spacing: Space.s) {
        QuietButton("Check again") { check() }
        Spacer()
        QuietButton("Later") { later() }
        PrimaryButton("Continue") { continueSetup() }.disabled(!ready).opacity(ready ? 1 : 0.5)
      }
    }
    .padding(Space.xl)
    .frame(width: 560, height: 560, alignment: .topLeading)
    .background(t.ground)
    .onAppear { check() }
    .onChange(of: model.connection) { if $0 == .online { model.refreshAccounts() } }
  }

  private var step: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      HStack(spacing: Space.s) {
        Image(systemName: claude == "ok" ? "checkmark.circle.fill" : "1.circle").foregroundColor(claude == "ok" ? t.accent : t.ink2)
          .accessibilityHidden(true)
        Text(verbatim: "Claude Code").font(TypeScale.section).foregroundColor(t.ink)
      }
      Text(verbatim: claudeSetupLine(claude)).font(TypeScale.body).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
      if claude == "signed_out" { command("claude") }
      if claude == "no_launch_info" { command("stephen install-helper") }
      if claude == "missing" {
        PrimaryButton("Open the Claude Code page") { if let u = URL(string: CLAUDE_CODE_PAGE) { _ = NSWorkspace.shared.open(u) } }
      }
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
  }

  private var ready: Bool { claude == "ok" && models == "ok" }

  private var modelsStep: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      HStack(spacing: Space.s) {
        Image(systemName: models == "ok" ? "checkmark.circle.fill" : "2.circle").foregroundColor(models == "ok" ? t.accent : t.ink2)
          .accessibilityHidden(true)
        Text(verbatim: "Voice models").font(TypeScale.section).foregroundColor(t.ink)
      }
      Text(verbatim: modelSetupLine(models, progress)).font(TypeScale.body).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
      if progress?.event == "failed" && progress?.reason == "config" { command("stephen doctor") }
      if downloading, let p = progress, p.total > 0 {
        ProgressView(value: Double(p.event == "installed" ? p.index : p.index - 1), total: Double(p.total)).tint(t.accent)
      }
      if models == "missing" && !downloading && (progress?.event != "failed" || progress?.reason == "download" || progress?.reason == "") {
        PrimaryButton(progress?.event == "failed" ? "Try again" : "Download") { download() }
      }
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
  }

  private var doneStep: some View {
    let done = setupDone(permissions)
    return VStack(alignment: .leading, spacing: Space.s) {
      Text(verbatim: done.title).font(TypeScale.section).foregroundColor(t.ink)
      Text(verbatim: done.line).font(TypeScale.body).foregroundColor(t.ink).fixedSize(horizontal: false, vertical: true)
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
  }

  private func download() {
    downloading = true
    progress = nil
    control.voiceSetup(progress: { progress = $0 }) { ok in
      downloading = false
      if ok { progress = nil; models = "ok" } else if progress?.event != "failed" { progress = ModelProgress(event: "failed", index: 0, total: 0, mb: 0) }
    }
  }

  private func command(_ text: String) -> some View {
    HStack(spacing: Space.s) {
      Text(verbatim: text).font(TypeScale.mono).foregroundColor(t.ink).textSelection(.enabled)
      Spacer()
      QuietButton(copied == text ? "Copied" : "Copy") {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        copied = text
      }
    }
    .padding(Space.s)
    .background(RoundedRectangle(cornerRadius: Corner.button).stroke(t.line))
  }

  /** #622: the first command needs a listener, so Continue starts one; on failure the sheet stays with the reason. */
  private func continueSetup() {
    startProblem = nil
    control.refresh()
    guard setupContinueStarts(control.listener) else { return finish() }
    control.start(from: "Setup Continue") { why in
      if let why = why { startProblem = why } else { finish() }
    }
  }

  private func check() {
    if downloading { return }
    claude = "checking"
    models = "checking"
    progress = nil
    copied = ""
    startProblem = nil
    permissions = readPermissions()
    control.refresh()
    if model.connection == .online { model.refreshAccounts() }
    control.setupStatus { c, m in claude = c; models = m }
  }
}

/** Step 4: the same browser choice as Settings > Connected (#576). */
struct BrowserSetupStep: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      HStack(spacing: Space.s) {
        Image(systemName: "4.circle").foregroundColor(t.ink2).accessibilityHidden(true)
        Text(verbatim: "Browser").font(TypeScale.section).foregroundColor(t.ink)
      }
      BrowserPicker(model: model)
      Text(verbatim: "You can change it later in Settings, Connected.").font(TypeScale.secondary).foregroundColor(t.ink2)
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
    .onAppear { if model.connection == .online { model.refreshSettings() } }
  }
}

/** One line of step 5: its state in a word, why it matters, and the one button it has now. */
struct ConnectionRow: Equatable {
  let title: String
  let word: String
  let on: Bool
  let why: String
  var button: String? = nil
}

/** Stephen itself, in the sidebar's words. Start waits for steps 1 and 2, like Continue. Pure. */
func setupStephenRow(connection: AppConnectionState, listening: Bool, listener: ListenerStatus, canStart: Bool) -> ConnectionRow {
  let s = listenerWord(connection: connection, listening: listening, listener: listener)
  let stopped = listener == .stopped && connection != .online
  return ConnectionRow(
    title: "Stephen", word: s.word, on: s.kind == .ok,
    why: "Has to be on to hear you and answer." + (stopped && !canStart ? " Finish steps 1 and 2 first." : ""),
    button: stopped && canStart ? "Start" : nil)
}

/** `problem` as in Settings, Connected: nil until the person pressed the button (looking would mean opening Zen), "" when ready, else why not. Pure. */
func setupZenRow(online: Bool, problem: String?, opening: Bool) -> ConnectionRow {
  let title = "Zen for Stephen", why = "Optional. So Stephen can work in Zen."
  if !online { return ConnectionRow(title: title, word: "Not checked", on: false, why: why + " Start Stephen first.") }
  if opening { return ConnectionRow(title: title, word: "Opening", on: false, why: why) }
  if problem == "" { return ConnectionRow(title: title, word: "Ready", on: true, why: why) }
  return ConnectionRow(
    title: title, word: problem == nil ? "Not checked" : "Not ready", on: false,
    why: why + (problem.map { " " + $0 } ?? ""), button: "Open Zen for Stephen")
}

/// A broken "accounts" part of the settings file. The listener's note about it can repeat a value from the file.
let ACCOUNTS_PART_BROKEN = "The accounts part of your settings file has a mistake. In Settings, About, open the file, fix it, save, and restart Stephen."

/**
 * Names only, under the words Settings uses. Signing in stays in Settings, so this row has no button. With two Gmail
 * accounts and one of them not set up, Gmail stands under both words. Pure.
 */
func setupAccountsRow(online: Bool, _ all: [AccountRow], notice: String?) -> ConnectionRow {
  let accounts = all.filter { $0.id != "weather" && $0.id != "phone" }  // neither is an account to sign in to
  let why = "Optional. So Stephen can read your mail, calendar and notes."
  if !online || notice != nil || accounts.isEmpty {
    return ConnectionRow(title: "Accounts", word: "Not checked", on: false, why: why + (online ? notice.map { " " + plainFailure($0, ACCOUNTS_PART_BROKEN) } ?? "" : " Start Stephen first."))
  }
  let connected = accounts.filter { $0.state == "connected" }.count
  var lists = ""
  for kind in [StatusKind.ok, .warn, .idle] {
    let rows = accounts.filter { accountStateWord($0).kind == kind }
    var names: [String] = []
    for a in rows where !names.contains(a.name) { names.append(a.name) }
    if let first = rows.first { lists += " \(accountStateWord(first).word): \(names.joined(separator: ", "))." }
  }
  return ConnectionRow(
    title: "Accounts", word: connected == 0 ? "None connected" : "\(connected) connected", on: connected > 0,
    why: why + lists + (accounts.contains { accountStateWord($0).kind == .warn } ? " See Settings, Connected." : ""))
}

/** Step 5 (#141): Stephen, Zen and the accounts. It reads what the app already knows; only a click starts or opens anything. */
struct ConnectionsSetupStep: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  @ObservedObject var control: StephenControl
  let canStart: Bool
  let start: () -> Void
  @State private var zen: String? = nil
  @State private var openingZen = false

  var body: some View {
    let online = model.connection == .online
    let stephen = setupStephenRow(connection: model.connection, listening: model.listening, listener: control.listener, canStart: canStart)
    let zenRow = setupZenRow(online: online, problem: zen, opening: openingZen)
    let accounts = setupAccountsRow(online: online, model.accounts, notice: model.accountsNotice)
    let done = stephen.on && zenRow.on && accounts.on
    VStack(alignment: .leading, spacing: Space.s) {
      HStack(spacing: Space.s) {
        Image(systemName: done ? "checkmark.circle.fill" : "5.circle").foregroundColor(done ? t.accent : t.ink2).accessibilityHidden(true)
        Text(verbatim: "Stephen, Zen and accounts").font(TypeScale.section).foregroundColor(t.ink)
      }
      row(stephen, start)
      row(zenRow) {
        openingZen = true
        control.openZen { m in openingZen = false; zen = zenProblem(m) ?? "" }
      }
      row(accounts) {}
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
    .onChange(of: model.connection) { if $0 != .online { zen = nil } }
  }

  private func row(_ r: ConnectionRow, _ press: @escaping () -> Void) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: Space.s) {
      Image(systemName: r.on ? "checkmark" : "circle").foregroundColor(r.on ? t.accent : t.ink2).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: "\(r.title): \(r.word)").font(TypeScale.body).foregroundColor(t.ink)
        Text(verbatim: r.why).font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      }
      .accessibilityElement(children: .combine)
      Spacer()
      if let b = r.button { QuietButton(b, action: press) }
    }
  }
}

/** One Mac permission: what it is for, whether macOS says it is on, and where to turn it on. */
struct PermissionRow: Identifiable {
  let id: String
  let title: String
  let why: String
  let settingsURL: String
}

let SETUP_PERMISSIONS: [PermissionRow] = [
  PermissionRow(id: "microphone", title: "Microphone", why: "To hear you after F5 or \"Hey Stephen\".",
                settingsURL: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"),
  PermissionRow(id: "input", title: "Input Monitoring", why: "To notice F5 and Esc anywhere on the Mac.",
                settingsURL: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"),
  PermissionRow(id: "accessibility", title: "Accessibility", why: "To press media keys for you (play, pause, next).",
                settingsURL: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"),
]

/**
 * The last card of the sheet. "You're set" only when macOS says every permission above is on; a permission that is off
 * (or not read yet) is named, so the person is not sent to hold F5 with nothing listening for it.
 */
/** Continue starts the listener only when none runs or is starting (a Terminal one counts as running). Pure. */
func setupContinueStarts(_ s: ListenerStatus) -> Bool { s == .stopped }

func setupDone(_ on: [String: Bool]) -> (title: String, line: String) {
  let off = SETUP_PERMISSIONS.filter { on[$0.id] != true }.map(\.title)
  if off.isEmpty {
    return ("You're set", "Press Continue. Stephen starts listening. Then hold F5 and say \"what time is it\".")
  }
  return ("Almost set", "Still off: \(off.joined(separator: ", ")). Turn \(off.count == 1 ? "it" : "them") on in step 3, then press Check again. You can also press Continue and do it later.")
}

let PERMISSION_HELP = [
  "Turn on \"Stephen Helper\" in each list.",
  "Microphone: press Ask now (macOS adds apps to that list only when they ask).",
  "Input Monitoring and Accessibility: if it is not there, click + and choose it from Applications in your home folder.",
  "If you start Stephen from Terminal instead, macOS asks for Terminal.",
]

/** What macOS says now. Microphone: only "on" once allowed; not asked yet counts as off. */
func permissionOn(_ id: String) -> Bool {
  switch id {
  case "microphone": return AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
  case "input": return CGPreflightListenEventAccess()
  case "accessibility": return CGPreflightPostEventAccess()
  default: return false
  }
}

func readPermissions() -> [String: Bool] {
  return Dictionary(uniqueKeysWithValues: SETUP_PERMISSIONS.map { ($0.id, permissionOn($0.id)) })
}

private struct PermissionsStep: View {
  @Environment(\.stephenTheme) var t
  @Binding var on: [String: Bool]

  var body: some View {
    VStack(alignment: .leading, spacing: Space.s) {
      HStack(spacing: Space.s) {
        Image(systemName: allOn ? "checkmark.circle.fill" : "3.circle").foregroundColor(allOn ? t.accent : t.ink2).accessibilityHidden(true)
        Text(verbatim: "Mac permissions").font(TypeScale.section).foregroundColor(t.ink)
      }
      ForEach(PERMISSION_HELP, id: \.self) { line in
        Text(verbatim: line).font(TypeScale.secondary).foregroundColor(t.ink2).fixedSize(horizontal: false, vertical: true)
      }
      ForEach(SETUP_PERMISSIONS) { p in
        HStack(alignment: .firstTextBaseline, spacing: Space.s) {
          Image(systemName: on[p.id] == true ? "checkmark" : "circle").foregroundColor(on[p.id] == true ? t.accent : t.ink2).accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: "\(p.title): \(on[p.id] == true ? "on" : "off")").font(TypeScale.body).foregroundColor(t.ink)
            Text(verbatim: p.why).font(TypeScale.secondary).foregroundColor(t.ink2)
          }
          Spacer()
          if on[p.id] != true {
            if p.id == "microphone" && AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
              QuietButton("Ask now") { AVCaptureDevice.requestAccess(for: .audio) { _ in DispatchQueue.main.async { refresh() } } }
            } else {
              QuietButton("Open Settings") { if let u = URL(string: p.settingsURL) { _ = NSWorkspace.shared.open(u) } }
            }
          }
        }
      }
      QuietButton("Check again") { refresh() }
    }
    .padding(Space.m)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: Corner.button).fill(t.surface))
    .onAppear { refresh() }
  }

  private var allOn: Bool { SETUP_PERMISSIONS.allSatisfy { on[$0.id] == true } }

  private func refresh() { on = readPermissions() }
}
