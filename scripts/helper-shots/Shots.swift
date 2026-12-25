// Draws the app pages offscreen with sample data only. Built and run by build.sh, never by the app or CI.
import AppKit
import SwiftUI

var SHOTS_HOVERING = false, SHOTS_EDITING = false
var SHOTS_PERMISSIONS = ["microphone": true, "input": true, "accessibility": true]

func dec<T: Decodable>(_ json: String) -> T { return try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }

@main struct Main {
  static func main() {
    let out = CommandLine.arguments[1], home = CommandLine.arguments[2]
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    // Its own defaults domain: a run never reads or changes the real app's saved settings.
    let d = UserDefaults.standard
    d.removePersistentDomain(forName: Bundle.main.bundleIdentifier ?? "shots")
    d.set(true, forKey: "onboarded")

    let model = AppModel(socketPath: home + "/run/app.sock", log: { _ in })
    let control = StephenControl(home: home, log: { _ in })
    control.listener = .running(fromApp: true)
    let nav = WindowNav()
    model.connection = .online; model.listening = true; model.modelName = "claude-haiku-5-5"; model.ownerName = "Sam"
    model.configPath = "/Users/sam/.stephen/config.json"

    let iso = ISO8601DateFormatter()
    func ago(_ min: Double) -> String { return iso.string(from: Date().addingTimeInterval(-min * 60)) }
    func fill() {
      model.history = dec("""
      [{"id":"h0","ts":"\(ago(5))","source":"app","said":"And what does the quiz cover?","reply":"Chapters 6 and 7.","outcome":"ok","ms":2100,"conv":"c1"},
       {"id":"h1","ts":"\(ago(12))","source":"app","said":"What is due this week?","reply":"Two things: the Lab 4 report on Thursday and a quiz on Friday.","outcome":"ok","ms":4200,"conv":"c1","steps":[{"text":"Read your course list","status":"ok"}]},
       {"id":"h2","ts":"\(ago(50))","source":"voice-ptt","said":"Play some lofi","reply":"Playing lofi beats.","outcome":"ok","ms":6100,"conv":"c2","steps":[{"text":"Opened a tab on music.example.com","status":"ok"},{"text":"Clicked button \\"Play\\"","status":"ok"}]},
       {"id":"h3","ts":"\(ago(60*26))","source":"app","said":"Send the form on example.com","reply":"","outcome":"refused","ms":900,"conv":"c3","steps":[{"text":"Submit a form on example.com","status":"refused"}]},
       {"id":"h4","ts":"\(ago(60*27))","source":"voice-wake","said":"What's the weather?","reply":"12 degrees and cloudy.","outcome":"ok","ms":3000,"conv":"c4"}]
      """)
      model.historyListOk = true
      model.audit = dec("""
      [{"ts":"\(ago(50))","tool":"click","kind":"click","element":"button \\"Play\\"","urlBefore":"https://music.example.com/","urlAfter":"https://music.example.com/","outcome":"ok","cmd":"h2"},
       {"ts":"\(ago(51))","tool":"tab_open","kind":"tab_open","urlBefore":"about:blank","urlAfter":"https://music.example.com/","outcome":"ok","cmd":"h2"},
       {"ts":"\(ago(90))","tool":"type","kind":"type","urlBefore":"https://docs.example.com/","outcome":"error"},
       {"ts":"\(ago(120))","tool":"click","kind":"click","element":"button \\"Send\\"","urlBefore":"https://mail.example.com/","outcome":"ok","confirmation":"approved"},
       {"ts":"\(ago(180))","tool":"fill_form","kind":"submit","urlBefore":"https://example.com/form","outcome":"denied","verdict":"deny"}]
      """)
      model.auditListOk = true
      let nowMs = Date().timeIntervalSince1970 * 1000
      model.jobs = dec("""
      [{"id":"2026-11-29-sort","task":"Sort the files in my Downloads folder","status":"running","createdAt":\(nowMs - 600000),"startedAt":\(nowMs - 590000),"turns":4,"folder":"Downloads","request":"Sort the files in my Downloads folder"},
       {"id":"2026-11-29-notes","task":"Summarize my lecture notes","status":"done","createdAt":\(nowMs - 7200000),"startedAt":\(nowMs - 7190000),"endedAt":\(nowMs - 6900000),"turns":9,"costUsd":0.04,"summary":"Wrote a one page summary of 3 lectures.","request":"Summarize my lecture notes"},
       {"id":"2026-11-28-list","task":"Find five internships","status":"failed","createdAt":\(nowMs - 90000000),"endedAt":\(nowMs - 89000000),"turns":2,"error":"Stephen couldn't finish this job.","request":"Find five internships"}]
      """)
      model.jobsListOk = true
      model.memory = dec("""
      [{"id":"m1","text":"My gym is Example Fitness","source":"voice","createdAt":"\(ago(3000))","updatedAt":"\(ago(3000))"},
       {"id":"m2","text":"Lab 4 is due on Thursdays","source":"app","createdAt":"\(ago(5000))","updatedAt":"\(ago(5000))"},
       {"id":"m3","text":"My roommate is Alex","source":"app","createdAt":"\(ago(9000))","updatedAt":"\(ago(9000))"}]
      """)
      model.graphNodes = dec("""
      [{"id":"m1","text":"My gym is Example Fitness","kind":"places","new":false},{"id":"m2","text":"Lab 4 is due on Thursdays","kind":"school","new":false},
       {"id":"m3","text":"My roommate is Alex","kind":"people","new":false},{"id":"m4","text":"I study at night","kind":"habits","new":false},
       {"id":"m5","text":"My Tuesday and Thursday classes are in the engineering building, room 2040, and the Thursday lab often runs late, so plan dinner after eight","kind":"school","new":false},
       {"id":"p1","text":"Working on a robotics project","kind":"projects","new":true}]
      """)
      model.graphLinks = dec(#"[{"a":"m2","b":"m4"}]"#)
      model.graphListOk = true
      model.suggestions = dec(#"[{"id":"p1","text":"Working on a robotics project","origin":"chat","untrusted":false,"createdAt":"2026-11-29T10:00:00Z"}]"#)
      model.memoryUsage = dec(#"{"percent":86,"warn":true,"bytes":6880,"budget":8000}"#)
      model.usage = AppUsage(context: dec(#"{"percent":34,"warn":false}"#), memory: dec(#"{"percent":86,"warn":true}"#))
      model.accounts = dec("""
      [{"id":"canvas","name":"Canvas","state":"connected","source":"keychain","hint":""},{"id":"gcal","name":"Google Calendar","state":"connected","source":"keychain","hint":""},
       {"id":"notion","name":"Notion","state":"not_set","hint":"Add a Notion key to connect."},{"id":"gmail","name":"Gmail","state":"off","hint":"Turned off."}]
      """)
      let cfg: AppJSON = dec(#"{"talk":{"length":"brief","tone":"casual","speak":true,"explain":false,"voice":"kokoro","samples":{"brief":{"casual":"Bet, playing lofi beats."}}},"voice":{"wakeWord":"hey stephen","aboutMe":{"name":"Sam"}},"model":"claude-haiku-5-5"}"#)
      model.configJSON = cfg; model.talk = TalkSettings(cfg); model.settingsText = cfg.renderLines().joined(separator: "\n")
      model.remembered = [
        RememberedRow(host: "gemini.google.com", rule: "high-risk-key", choice: "allow", since: "2026-12-11"),
        RememberedRow(host: "chatgpt.com", rule: "high-risk-key", choice: "block", since: "2026-12-12"),
      ]
      model.personal = dec("""
      {"about":{"name":"Sam","school":"Example College","notes":[],"timeZone":"America/Chicago"},
       "routines":[{"id":"brief","name":"Morning briefing","uses":"Canvas, Notion, Weather","say":"What's my day?","state":"ready"},{"id":"music","name":"Play music","uses":"Browser","say":"Play some lofi","state":"needs_setup","missing":["Browser"]}],
       "permissions":{"columns":["F5","Hey Stephen","Phone"],"rows":[{"action":"Read","cells":[{"level":"allowed","rule":""},{"level":"allowed","rule":""},{"level":"allowed","rule":""}]},{"action":"Type and click","cells":[{"level":"asks","rule":""},{"level":"asks","rule":""},{"level":"never","rule":""}]},{"action":"Send or submit","cells":[{"level":"asks","rule":""},{"level":"never","rule":""},{"level":"never","rule":""}]}]}}
      """)
    }
    func thread() {
      model.chat = [
        ChatBubble(id: 1, kind: .said, text: "Play some lofi", detail: "", source: .typed),
        ChatBubble(id: 2, kind: .reply, text: "Playing lofi beats.", detail: "2:14 PM", steps: [dec(#"{"text":"Opened a tab on music.example.com","status":"ok"}"#), dec(#"{"text":"Clicked button \"Play\"","status":"ok"}"#)]),
        ChatBubble(id: 3, kind: .said, text: "Send the form on example.com", detail: "", source: .typed),
        ChatBubble(id: 4, kind: .problem, text: "Stephen didn't do that. Sending a form needs your click.", detail: "2:15 PM"),
      ]
    }
    let confirm = PendingConfirm(id: "q1", title: "example.com: Stephen wants to click a button", body: "Button: \"Send message\"\nPage: example.com/contact")
    // #547: the same card with an offer, so the "Always allow" button and its line can be looked at.
    let confirmAlways = PendingConfirm(
      id: "q2", title: "gemini.google.com: Stephen wants to press Enter", body: "Key: Enter\nPage: gemini.google.com/app",
      rememberable: [RememberPair(host: "gemini.google.com", rule: "high-risk-key")])

    func shot<V: View>(_ name: String, _ size: NSSize, _ view: V) {
      let host = NSHostingView(rootView: view)
      let win = NSWindow(contentRect: NSRect(origin: NSPoint(x: -30000, y: -30000), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
      win.contentView = host
      win.orderBack(nil)  // off every screen, but SwiftUI still lays out and fires onAppear
      RunLoop.main.run(until: Date().addingTimeInterval(1.3))
      host.layoutSubtreeIfNeeded()
      let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds)!
      host.cacheDisplay(in: host.bounds, to: rep)
      try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
      win.orderOut(nil); win.contentView = nil
      print(name)
    }
    func root() -> some View { return AppRootView(model: model, nav: nav, control: control, actions: WindowActions()) }
    // STEPHEN_SHOTS_LARGE=1 draws with Text size Large; STEPHEN_SHOTS_SIZE=860x640 sets the window (the smallest one).
    let env = ProcessInfo.processInfo.environment
    ThemeStore.shared.setLargeText(env["STEPHEN_SHOTS_LARGE"] == "1")
    let dims = (env["STEPHEN_SHOTS_SIZE"] ?? "1080x720").split(separator: "x").compactMap { Double($0) }
    if dims.count != 2 { print("STEPHEN_SHOTS_SIZE must look like 860x640"); exit(2) }
    let win = NSSize(width: dims[0], height: dims[1])
    let boxActions = AskBoxActions(close: {}, micDown: {}, stop: {}, micCancel: {}, openApp: {}, reviewMemory: {}, openPermissions: {}, quit: {}, dragEnded: {}, resetPosition: {}, start: { _ in })

    let doctor: AppMessage = dec(#"{"type":"doctor","checks":[{"ok":true,"label":"Node","detail":"v22"},{"ok":true,"label":"Claude Code","detail":"signed in"},{"ok":false,"label":"Chrome remote debugging","detail":"off","fix":"Open Chrome, then turn it on."},{"ok":true,"label":"Microphone","detail":"allowed"}],"problems":1,"blocking":0}"#)

    let themes = CommandLine.arguments.count > 3 ? Array(CommandLine.arguments[3...]) : ["paper", "navy"]
    if let bad = themes.first(where: { ThemeName(rawValue: $0) == nil }) {
      print("unknown theme \(bad): use \(ThemeName.allCases.map(\.rawValue).joined(separator: ", "))"); exit(2)
    }
    for theme in themes {
      let name = ThemeName(rawValue: theme)!
      ThemeStore.shared.pick(name)
      model.chat = []; model.confirms = []; fill()
      nav.page = .home; shot("home-empty-\(theme)", win, root())
      SHOTS_PERMISSIONS["input"] = false; shot("home-permission-off-\(theme)", win, root()); SHOTS_PERMISSIONS["input"] = true
      thread(); shot("home-thread-\(theme)", win, root())
      model.chat = [
        ChatBubble(id: 1, kind: .said, text: "What's due this week?", detail: "", source: .stored),
        ChatBubble(id: 2, kind: .reply, text: "Lab 4 is due Friday and the reading quiz is Wednesday.", detail: "", steps: [dec(#"{"text":"Read Canvas","status":"ok"}"#)]),
        ChatBubble(id: 3, kind: .said, text: "Send the form on example.com", detail: "", source: .stored),
        ChatBubble(id: 4, kind: .problem, text: "Stephen didn't do that. Sending a form needs your click.", detail: ""),
      ]
      model.openedConv = "c_0123456789abcdef"; shot("home-opened-\(theme)", win, root()); model.openedConv = nil
      model.namedConv = "c_0123456789abcdef"; model.names.rename("c_0123456789abcdef", to: "Week plan")
      shot("home-named-\(theme)", win, root())
      nav.nameDraft = "Week plan"; shot("home-rename-\(theme)", win, root()); nav.nameDraft = nil
      model.names.clear(); model.namedConv = nil
      let due: HistoryEntry = dec(#"{"id":"h1","source":"app","said":"What's due this week?","conv":"c1"}"#)
      let form: HistoryEntry = dec(#"{"id":"h3","source":"voice-wake","said":"Send the form on example.com","conv":"c3"}"#)
      let formOld: HistoryEntry = dec(#"{"id":"h0","source":"voice-wake","said":"Open the form on example.com","conv":"c2"}"#)
      model.chat[0].entry = due; model.chat[2].entry = form
      shot("home-edit-rest-\(theme)", win, root())
      SHOTS_HOVERING = true; shot("home-edit-pencil-\(theme)", win, root()); SHOTS_HOVERING = false
      model.chat[0].entry = nil; model.versions = ["h3": HistoryVersions(entries: [formOld, form], expired: false)]
      SHOTS_EDITING = true; shot("home-edit-open-\(theme)", win, root()); SHOTS_EDITING = false
      model.versions = [:]
      if theme != "paper" && theme != "navy" { continue }  // extra themes: Home only
      for p in [Page.conversations, .activity, .jobs, .memory] { nav.page = p; shot("\(p.rawValue)-\(theme)", win, root()) }
      model.heldForget = model.graphNodes.first; nav.page = .memory; shot("memory-forget-undo-\(theme)", win, root()); model.heldForget = nil
      d.set(true, forKey: "memory.asList"); nav.page = .memory; shot("memory-list-\(theme)", win, root())
      shot("memory-list-smallest-\(theme)", NSSize(width: WindowMetrics.minContent.width, height: 1100), root()); d.set(false, forKey: "memory.asList")
      d.set(true, forKey: "acc.jobs.earlier"); nav.page = .jobs; shot("jobs-earlier-\(theme)", win, root()); d.set(false, forKey: "acc.jobs.earlier")
      model.names.rename("c2", to: "Focus music"); nav.page = .conversations; shot("conversations-named-\(theme)", win, root())
      let kept = model.chat; model.chat = []
      nav.page = .home; d.set(true, forKey: "acc.home.recent"); shot("home-recent-\(theme)", win, root())
      d.set(false, forKey: "acc.home.recent"); model.names.clear(); model.chat = kept; nav.page = .conversations
      d.set(true, forKey: "sidebarCollapsed"); shot("sidebar-collapsed-\(theme)", win, root()); d.set(false, forKey: "sidebarCollapsed")
      nav.page = .settings
      for pane in SettingsItem.allCases { selectSettingsPane(pane); shot("settings-\(pane.rawValue)-\(theme)", win, root()) }
      selectSettingsPane(.about); d.set(true, forKey: "acc.settings.about.doctor"); nav.doctor = doctorText(doctor)
      shot("settings-doctor-\(theme)", win, root())
      d.set(false, forKey: "acc.settings.about.doctor"); nav.doctor = ""
      shot("onboarding-\(theme)", NSSize(width: 560, height: 640), OnboardingSheet(control: control, model: model, finish: {}, later: {}).stephenThemedBySettings())
      shot("onboarding-browser-\(theme)", NSSize(width: 560, height: 200), OnGround(BrowserSetupStep(model: model).padding(Space.xl).frame(width: 560, height: 200)).stephenThemedBySettings())
      model.confirms = [confirm]
      shot("askbox-confirm-\(theme)", NSSize(width: 360, height: 520), AskBoxView(model: model, box: AskBoxState(), control: control, actions: boxActions).stephenThemedBySettings())
      model.confirms = [confirmAlways]
      shot("askbox-confirm-always-\(theme)", NSSize(width: 360, height: 520), AskBoxView(model: model, box: AskBoxState(), control: control, actions: boxActions).stephenThemedBySettings())
      model.confirms = [confirm]
      nav.page = .home; shot("home-question-banner-\(theme)", win, root())
      model.confirms = []
      model.state = "recording"
      shot("askbox-listening-\(theme)", NSSize(width: 360, height: 520), AskBoxView(model: model, box: AskBoxState(), control: control, actions: boxActions).stephenThemedBySettings())
      nav.page = .home; shot("home-listening-\(theme)", win, root())
      model.state = "idle"
      shot("askbox-thread-\(theme)", NSSize(width: 360, height: 520), AskBoxView(model: model, box: AskBoxState(), control: control, actions: boxActions).stephenThemedBySettings())
      model.listening = false  // #799: the microphone is gone
      shot("askbox-mic-off-\(theme)", NSSize(width: 360, height: 520), AskBoxView(model: model, box: AskBoxState(), control: control, actions: boxActions).stephenThemedBySettings())
      nav.page = .home; shot("home-mic-off-\(theme)", win, root())
      model.listening = true
      model.connection = .offline; model.offlineReason = nil; control.listener = .stopped
      nav.page = .home; shot("home-offline-\(theme)", win, root())
      model.connection = .online; control.listener = .running(fromApp: true)
      model.history = []; model.audit = []; model.jobs = []; model.graphNodes = []; model.memory = []; model.suggestions = []; model.chat = []
      for p in [Page.conversations, .activity, .jobs, .memory] { nav.page = p; shot("\(p.rawValue)-empty-\(theme)", win, root()) }
    }
    d.removePersistentDomain(forName: Bundle.main.bundleIdentifier ?? "shots")
  }
}

/** A lone card on the theme's ground, as it sits in the setup sheet. */
private struct OnGround<C: View>: View {
  @Environment(\.stephenTheme) var t
  let content: C
  init(_ content: C) { self.content = content }
  var body: some View { content.background(t.ground) }
}
