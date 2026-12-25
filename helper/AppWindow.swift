// Stephen Helper: the Stephen window, SwiftUI hosted in one reused NSWindow. The frame (sidebar, page router) is in
// MainWindow.swift, Home in HomeView.swift, the ⌘K palette in Palette.swift, Conversations and Jobs in their own files; this
// file has the Accounts helper and the window controller.
// Data comes from AppModel (AppClient.swift), which talks to `stephen listen` over <home>/run/app.sock.
//
// Untrusted text (replies, memory, history, audit, settings) is always shown with Text(verbatim:), never as a
// LocalizedStringKey, so nothing is interpreted as Markdown.
//
// Threading: AppWindowController is @MainActor (it owns AppKit objects); main.swift reaches it the same way as
// StatusMenu. The SwiftUI views run on the main thread and call AppModel directly.

import AppKit
import SwiftUI

/// The window when the listener can't be reached (#144): theme colours, plain words, the same Start as the sidebar, and
/// the technical reason folded under Details. The caller places it (centred on a page, above Appearance in Settings).
struct OfflineView: View {
  @Environment(\.stephenTheme) var t
  @ObservedObject var model: AppModel
  @ObservedObject var control: StephenControl
  @State private var problem: String? = nil
  @State private var detailsOpen = false

  var body: some View {
    VStack(spacing: Space.m) {
      // Only the first connect shows "Connecting": the 3 s retries while offline keep the offline view still.
      if model.connection == .connecting && model.offlineReason == nil {
        ProgressView().controlSize(.small)
        Text(verbatim: "Connecting to Stephen…").font(TypeScale.body).foregroundColor(t.ink2)
      } else {
        Image(systemName: "bolt.horizontal.circle").font(TypeScale.size(32)).foregroundColor(t.ink2).accessibilityHidden(true)
        Text(verbatim: title).font(TypeScale.section).foregroundColor(t.ink).accessibilityAddTraits(.isHeader)
        action
        if control.gaveUp && problem == nil {
          Text(verbatim: LISTEN_GAVE_UP).font(TypeScale.secondary).foregroundColor(t.ink2).multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
        }
        if let p = problem {
          Text(verbatim: p).font(TypeScale.secondary).foregroundColor(t.ink2).multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
        }
        if let reason = model.offlineReason {
          DisclosureGroup(isExpanded: $detailsOpen) {
            Text(verbatim: reason).font(TypeScale.mono).foregroundColor(t.ink2).textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.top, Space.xs)
          } label: {
            Text(verbatim: "Details").font(TypeScale.secondary).foregroundColor(t.ink2)
          }
          // Closed, the row hugs its label so it centers; open, it takes the column for the long reason.
          .fixedSize(horizontal: !detailsOpen, vertical: false)
        }
      }
    }
    // One centered column (#777): the message wraps evenly and closed Details sits centered under it.
    .frame(maxWidth: 420)
    .padding(Space.xl)
    .onAppear { control.refresh() }
  }

  /// True words for each listener state: "not running" only when it is stopped.
  private var title: String {
    switch control.listener {
    case .stopped: return WORD_NOT_LISTENING
    case .starting: return "Stephen is starting…"
    case .running: return "Can't reach Stephen"
    }
  }

  @ViewBuilder
  private var action: some View {
    switch control.listener {
    case .stopped: PrimaryButton("Start") { problem = nil; control.start { problem = $0 } }
    case .starting: EmptyView()
    case .running: QuietButton("Try again") { model.retry() }
    }
  }
}

// ───────────────────────────── accounts ─────────────────────────────

/** An accounts.status row in words (Settings > Accounts). Never the secret, and not where it is kept. */
func accountStateWord(_ account: AccountRow) -> (word: String, kind: StatusKind) {
  switch account.state {
  case "connected": return ("Connected", .ok)
  case "sign_in_again": return ("Sign in again", .warn)
  case "off": return ("Turned off", .idle)
  default: return ("Not set up", .warn)
  }
}

// ───────────────────────────── window ─────────────────────────────

/** Owns the one Stephen window; `show()` creates it the first time and reuses it after that. */
@MainActor
final class AppWindowController: NSObject, NSWindowDelegate {
  static let frameName = "StephenWindow"
  private let model: AppModel
  private let control: StephenControl
  private let nav = WindowNav()
  private var window: NSWindow? = nil
  /** Ask box hooks (the Ask Stephen menu item, the banner, Home's Talk). Set before the first show(). */
  var actions = WindowActions()

  init(model: AppModel, control: StephenControl) {
    self.model = model
    self.control = control
    super.init()
  }

  /// The Ask Stephen menu item: open the Ask box. Its key is Control Option Command Space (main.swift); ⌘K is the palette (plan 5.3, open question Q1).
  @objc func askClicked(_ sender: Any?) { actions.ask() }

  /// ⌘K, "Search and actions…": the main window comes forward first, then the palette opens in it. Never over the Ask
  /// box (plan 7.5.5).
  @objc func paletteClicked(_ sender: Any?) {
    show()
    nav.paletteOpen = true
  }

  /// ⌘,: the window on Settings, which opens on the pane used last (#147).
  @objc func settingsClicked(_ sender: Any?) { show(page: .settings) }

  func show(page: Page? = nil) {
    if let page = page { nav.page = page }
    let w: NSWindow
    if let existing = window {
      w = existing
    } else {
      w = makeWindow()
      window = w
    }
    installEditMenuIfNeeded()
    model.opened("window")
    // LSUIElement app: it is never frontmost by itself, so bring it forward with its window.
    NSApp.activate(ignoringOtherApps: true)
    w.makeKeyAndOrderFront(nil)
  }

  func windowWillClose(_ notification: Notification) {
    model.closed("window")
  }

  private func makeWindow() -> NSWindow {
    let w = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 960, height: 680),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false)
    w.title = "Stephen"
    w.isReleasedWhenClosed = false
    w.contentMinSize = WindowMetrics.minContent
    w.contentView = NSHostingView(rootView: AppRootView(model: model, nav: nav, control: control, actions: actions))
    w.delegate = self
    w.center()
    // Remembers size and position across launches (stored in the helper's user defaults).
    _ = w.setFrameAutosaveName(AppWindowController.frameName)
    return w
  }

  /** Adds the Stephen menu (its key equivalents only: an LSUIElement app draws no menu bar) in front of the launch Edit menu. */
  func installEditMenuIfNeeded() {
    let main = NSApp.mainMenu ?? NSMenu()
    guard main.item(withTitle: "Stephen") == nil else { return }

    let appItem = NSMenuItem(title: "Stephen", action: nil, keyEquivalent: "")
    let appMenu = NSMenu(title: "Stephen")
    let ask = NSMenuItem(title: "Ask Stephen", action: #selector(askClicked(_:)), keyEquivalent: " ")
    ask.keyEquivalentModifierMask = [.control, .option, .command]
    ask.target = self
    appMenu.addItem(ask)
    let palette = NSMenuItem(title: "Search and actions…", action: #selector(paletteClicked(_:)), keyEquivalent: "k")
    palette.target = self
    appMenu.addItem(palette)
    let settings = NSMenuItem(title: "Settings…", action: #selector(settingsClicked(_:)), keyEquivalent: ",")
    settings.target = self
    appMenu.addItem(settings)
    appMenu.addItem(
      NSMenuItem(title: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
    appItem.submenu = appMenu
    main.insertItem(appItem, at: 0)
    if main.item(withTitle: "Edit") == nil { main.addItem(editMenuItem()) }

    NSApp.mainMenu = main
  }
}

/**
 * An accessory app has no main menu, and without one Cmd+V, C, X, A and Z do nothing, in the Ask box too. So the Edit
 * menu goes in at launch, before any window (#785).
 */
@MainActor
func installLaunchMenu() {
  guard NSApp.mainMenu == nil else { return }
  let main = NSMenu()
  main.addItem(editMenuItem())
  NSApp.mainMenu = main
}

func editMenuItem() -> NSMenuItem {
  let editItem = NSMenuItem(title: "Edit", action: nil, keyEquivalent: "")
  let edit = NSMenu(title: "Edit")
  edit.addItem(NSMenuItem(title: "Undo", action: Selector(("undo:")), keyEquivalent: "z"))
  let redo = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
  redo.keyEquivalentModifierMask = [.command, .shift]
  edit.addItem(redo)
  edit.addItem(NSMenuItem.separator())
  edit.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
  edit.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
  edit.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
  edit.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
  editItem.submenu = edit
  return editItem
}
