// Sidebar pieces and the status pill (UI-PLAN v3.1 sections 4 and 2: states are always named in words).

import SwiftUI

/// "Talk" / "Control" label above a group of rows (sentence case, v4).
struct SidebarSection<Content: View>: View {
  @Environment(\.stephenTheme) var t
  @Environment(\.sidebarWidth) var sidebarWidth
  let title: String
  var collapsed: Bool = false
  let content: Content
  init(_ title: String, collapsed: Bool = false, @ViewBuilder content: () -> Content) {
    self.title = title
    self.collapsed = collapsed
    self.content = content()
  }
  var body: some View {
    VStack(alignment: .leading, spacing: Space.xs) {
      Text(verbatim: title).sectionLabelStyle(t).padding(.horizontal, Space.s).opacity(collapsed ? 0 : 1)
        .fixedSize().frame(width: SidebarMetrics.content(collapsed, sidebarWidth), alignment: .leading).clipped().accessibilityAddTraits(.isHeader)
      content
    }
  }
}

/// One sidebar row. `collapsed` shows the icon only (60 pt rail) with a tooltip.
struct SidebarRow: View {
  @Environment(\.stephenTheme) var t
  @Environment(\.sidebarWidth) var sidebarWidth
  let title: String
  let symbol: String
  let selected: Bool
  var collapsed: Bool = false
  /// Shown in the tooltip only, never on the row (#549).
  var shortcut: String? = nil
  /// nil = the sidebar's content width (it animates between rail and full); a list elsewhere passes its own width.
  var width: CGFloat? = nil
  /// Waiting questions to count on this row (Home, #138); 0 shows nothing.
  var badge: Int = 0
  let action: () -> Void
  init(_ title: String, symbol: String, selected: Bool, collapsed: Bool = false, shortcut: String? = nil, width: CGFloat? = nil, badge: Int = 0, action: @escaping () -> Void) {
    self.title = title; self.symbol = symbol; self.selected = selected; self.collapsed = collapsed; self.shortcut = shortcut; self.width = width; self.badge = badge; self.action = action
  }
  var body: some View {
    Button(action: action) {
      // The icon sits at the same x in both states; the label fades while the width animates (clipped).
      HStack(spacing: Space.s) {
        Image(systemName: symbol).font(TypeScale.size(16, weight: selected ? .semibold : .regular))
          .foregroundColor(selected ? t.accent : t.ink2).frame(width: 20)
          // On the icon, so the rail (collapsed) shows it too.
          .overlay(alignment: .topTrailing) {
            if badge > 0 {
              Text(verbatim: "\(badge)").font(TypeScale.size(10, weight: .semibold)).foregroundColor(t.primaryText)
                .padding(.horizontal, 4).frame(minWidth: 15, minHeight: 15)
                .background(Capsule().fill(t.primary)).offset(x: 8, y: -7)
            }
          }
        // The sidebar animates its width, so its labels stay on one line; a fixed-width list wraps long ones (#637).
        Text(verbatim: title).font(TypeScale.body.weight(selected ? .semibold : .regular)).foregroundColor(t.ink)
          .lineLimit(width == nil ? 1 : 2).fixedSize(horizontal: width == nil, vertical: true).opacity(collapsed ? 0 : 1)
        Spacer(minLength: 0)
      }
      .padding(.horizontal, Space.s).padding(.vertical, 8)
      .frame(width: width ?? SidebarMetrics.content(collapsed, sidebarWidth), alignment: .leading)
      .background(
        ZStack(alignment: .leading) {
          RoundedRectangle(cornerRadius: Corner.row).fill(selected ? t.selection : Color.clear)
          // The mark for "you are here": a small accent bar on the leading edge.
          Capsule().fill(t.accent).frame(width: 3, height: 18).padding(.leading, 2).opacity(selected ? 1 : 0)
        }
      )
      .clipShape(RoundedRectangle(cornerRadius: Corner.row))
      .contentShape(Rectangle())
      .stephenAnimation(value: selected)
    }
    .buttonStyle(.plain)
    .help(shortcut.map { "\(title) (\($0))" } ?? title)
    .accessibilityLabel(badge == 0 ? title : "\(title), \(badge == 1 ? "1 question waiting" : "\(badge) questions waiting")")
    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
  }
}

enum StatusKind {
  case ok, warn, bad, idle
  func color(_ t: Theme) -> Color {
    switch self {
    case .ok: return t.ok
    case .warn: return t.warn
    case .bad: return t.bad
    case .idle: return t.ink2
    }
  }
}

/// Dot plus word. Never color alone: the word is required.
struct StatusPill: View {
  @Environment(\.stephenTheme) var t
  let word: String
  let kind: StatusKind
  var showWord: Bool = true
  init(_ word: String, kind: StatusKind, showWord: Bool = true) { self.word = word; self.kind = kind; self.showWord = showWord }
  var body: some View {
    HStack(spacing: 6) {
      Circle().fill(kind.color(t)).frame(width: 8, height: 8).accessibilityHidden(true)
      Text(verbatim: word).font(TypeScale.secondary).foregroundColor(t.ink).lineLimit(1).fixedSize().opacity(showWord ? 1 : 0)
    }
    .stephenAnimation(value: word)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(word)
  }
}
