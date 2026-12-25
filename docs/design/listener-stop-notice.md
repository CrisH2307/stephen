# Design note: say so when Stephen stops listening (#656, #659)

Status: PRs 1 to 5 of the build order are in `qa`. PR 5 (the macOS notification, #830) sends it with `osascript`,
without the Mac test that row 5 asks for first. Nobody has seen a real one on a Mac yet. The owner said yes to all seven questions on 2026-12-06 (#656). The text below describes `qa` at `1086bf2` on 2026-12-06, before the build.
Part of #656 and #659. The requirement: if Stephen stops listening again, the person must be told.

## The problem

The listener (`stephen listen`) is the part that hears the wake word. When it is not running, a spoken request gets
silence. Nothing on screen asks for attention. The menu bar shows a plain circle and the word "Idle", which reads as
"fine, waiting". The sidebar says "Stopped" and the window says "Stephen is not running". Three words for one state.

#659 is the same family. While Stephen waits for the wake word, the menu bar says "Listening" and the sidebar says
"Ready".

## Today

### Who shows what

| Surface | Where the word comes from | Looks again when |
|---|---|---|
| Menu bar icon, tooltip, menu header | `UIState.label` (`helper/Core.swift:133-141`), drawn by `render()` (`helper/main.swift:456-468`). Set only by the listener's `state` messages, and reset to `.idle` when the listener's link to the helper drops (`helper/Core.swift:948`). | never by itself |
| Menu item "Start Stephen" and the gave-up line | `control.listener` and `control.gaveUp` (`helper/main.swift:377-386`) | only when the menu is opened |
| Sidebar status row | `listenerWord` (`helper/MainWindow.swift:73-81`) | the window appears, or its link to the listener changes (`helper/MainWindow.swift:460-461`) |
| Window, offline view | `title` (`helper/AppWindow.swift:57-63`) | the view appears |
| Ask box | `askBoxStateWord` (`helper/AskBox.swift:49-59`). With no listener it says only "Offline": its word comes from its link to the listener and the app state, not from the listener status. | its link to the listener changes |

`StephenControl.refresh()` is the only code that asks "is a listener answering?" (`helper/StephenControl.swift:248-258`).
It runs every second only for 60 s after Start and 12 s after Stop (`poll`, `helper/StephenControl.swift:261-272`).
Outside those windows nothing calls it on a timer. With the window closed and the menu closed, the helper does not
know the listener is gone.

### Every way listening stops or never starts

| # | Case | What the helper does | Menu bar | Sidebar | Window |
|---|---|---|---|---|---|
| 1 | A second listener starts while one runs. It exits with code 1 and "already listening" (`src/voice/index.ts:480-483`). | Nothing. The first listener still answers, so no restart (`afterListenerExit`, `helper/StephenControl.swift:178`). | the first listener's word | Ready | normal |
| 2 | The helper's own listener ends without Stop or Quit (crash, `kill`, a microphone read error, `src/voice/audio.ts:148-150`). | Restarts it after 1 s, then 2 s, then 4 s (`helper/StephenControl.swift:354-371`). | "Idle", plain circle | "Starting" | "Stephen is starting…" |
| 3 | The 4th quick exit in a row (each run under 60 s), or a restart that cannot launch (`helper/StephenControl.swift:361-363`, `:381-384`). | Gives up. | "Idle", plain circle. The gave-up line is inside the menu, seen only if the menu is opened. | "Stopped" | "Stephen is not running" plus the gave-up line |
| 4 | A listener started in Terminal ends (Ctrl-C, crash, the Terminal window closes). | Nothing. It is not the helper's child, so no exit event reaches the helper. No restart. | "Idle", plain circle | "Stopped" | "Stephen is not running" |
| 5 | The helper starts (login, rebuild, update) and no listener runs. | Nothing. Only a click starts one (`helper/main.swift:416` and `:621`, `helper/MainWindow.swift:472` and `:487`, `helper/AppWindow.swift:68`, `helper/OnboardingSheet.swift:176`, `helper/AskBox.swift:199`). | "Idle", plain circle | "Stopped" | "Stephen is not running" |
| 6 | The helper restarts while its listener keeps running, and that listener ends later. | Nothing. The new helper has no child handle (`docs/design/LISTENER-RESTART.md`, Limits). | "Idle", plain circle | "Stopped" | "Stephen is not running" |
| 7 | The owner presses Stop, or Quit. | Stops it. No restart. | "Idle" | "Stopped" | "Stephen is not running" |
| 8 | The listener runs, but its link to the helper drops for a moment. | Sets the menu bar to `.idle` (`helper/Core.swift:883`, `:948`). The listener sends its word again when the link is back (`src/voice/helper-link.ts:55`). | "Idle" until the link is back | Ready | normal |
| 9 | The listener hangs without ending. | Nothing. Not seen today. | last word | Ready | normal |
| 10 | The helper's listener starts but never answers app.sock. | Nothing. The status stays `.starting` while the child lives (`helper/StephenControl.swift:252-253`). There is no time limit. | "Idle", plain circle | "Starting" | "Stephen is starting…" |
| 11 | The listener runs with the microphone off. | Nothing. | the listener's word | "Microphone off" | normal |

Cases 3 to 6 and 10 are the silent ones. The person did not ask for it, Stephen cannot hear, and nothing draws the
eye. Cases 9 and 11 are out of scope here (see Limits).

### The finding note, checked against the code

The read-only finding (`voice-656-listener-exit.md`, 2026-12-06) was checked line by line at `1086bf2`.

| Claim | Verdict |
|---|---|
| The exit handler logs the exit and calls `childExited()` | True. Now `helper/StephenControl.swift:327-335` and `:354`. |
| Restart after 1, 2, 4 s. The 4th quick exit gives up. A run of 60 s or more clears the count. The exit code is not read. | True. `helper/StephenControl.swift:153`, `:177-182`. Tests in `test/helper/swift/activity/main.swift:187-192`. |
| The restart is skipped when another listener answers | True. `helper/StephenControl.swift:376-380`. |
| A restart that cannot launch also sets the gave-up state | True. `helper/StephenControl.swift:381-384`. |
| "A Terminal listener's exit goes to `refresh()` only (:333)" | False in the detail, true in the result. Line 333 handles an old child of the helper. A Terminal listener's exit never reaches the helper at all. Result is the same: no restart, no message. |
| Nothing starts a listener when the helper starts | True. `StephenControl` is made at `helper/main.swift:488`. Every caller of `start` is a click (the list is in case 5). |
| "On any client disconnect the helper sets `.idle`" | True for the current client only (`helper/Core.swift:869-883`). A client that was already replaced does not reset the word. |
| The menu item says "Start Stephen" when stopped. The gave-up line shows only after the give-up. No icon change, no notification. | True. `helper/main.swift:381`, `:386`, `:459-464`. The "!" mark is used only for a helper problem or a missing permission. |
| Window "Stephen is not running", sidebar "Stopped" | True. `helper/AppWindow.swift:59`, `helper/MainWindow.swift:78`. |
| The menu bar word list is not shared with the sidebar | True. `UIState.label` and `listenerWord` are separate. |
| The listener sends its last word again after a reconnect | True. `src/voice/helper-link.ts:52-56`. |
| "On 2026-12-06 no listener was running" | Unproven. It rests on the owner's private log, which this note did not read and must not quote. It fits cases 4 and 5. |
| "`stephen doctor` would show it" | Not checked. |

Two decisions from `docs/ADR-018-listener-supervision.md` (owner's yes on 2026-11-30) were never built. A search of
`helper/` and `src/` finds no `want-listening` marker and no notification code in the helper:

- "At helper launch, it starts the listener if a `want-listening` marker exists."
- "Each restart shows one macOS notification."

## Requirement

Proposed text, added to the existing Reliability row in `docs/design/REQUIREMENTS.md`:

> When Stephen is not listening and the person did not press Stop or Quit, Stephen says so in words within 5 seconds,
> in the menu bar, with nothing to open. The menu bar, the sidebar, the window and the Ask box use the same word for
> the same state.

### How it is checked on a real Mac

The owner runs these. No step makes a sound. Agents never make Stephen speak.

1. Press Start in the menu. Hover the menu bar icon: "Stephen: Ready". The sidebar says "Ready".
2. Close the Stephen window. In Terminal: `pkill -9 -f "cli.js listen"`. Watch the menu bar and do not click it.
   Within about 10 s it says "Ready" again (the restart).
3. Press Stop. The icon changes, the tooltip says "Stephen: Not listening", and no words show beside the icon (you
   asked).
4. In Terminal: `stephen listen`. Wait until the menu bar tooltip says "Ready". Press Ctrl-C in Terminal. Do not click
   anything. Within 5 s the menu bar shows a different icon with the words "Not listening" beside it. The tooltip
   says "Stephen: Not listening. Press Start."
5. Open the window. The sidebar and the page both say "Not listening". Open the Ask box: the same word.
6. Press Start. The words beside the icon go away within a few seconds. All four say "Ready".
7. In Terminal: `killall "Stephen Helper"`, then open the app again. With option 1 only: the words "Not listening"
   beside the icon. With option 2: it is listening again by itself.
8. Option 2 only: choose Quit in the menu and open the app again. It stays off, with the words "Not listening".

## Options, smallest first

### Option 1: one word list, and a notice the person cannot miss (helper only)

- One pure function gives the word, the icon and the kind for every state. The menu bar, the sidebar and the window
  all call it. Words: Ready, Recording, Working, Speaking, Starting, Microphone off, Not listening.
  "Ready" replaces the menu bar's "Listening" (that closes #659). "Not listening" replaces "Idle", "Stopped" and
  "Stephen is not running".
- Two words stay as they are: "Connecting" and "Offline". They mean a listener runs but this surface's own link to
  it is not up (`listenerWord`, `helper/MainWindow.swift:79-80`). The function keeps them, per surface:

  | A listener runs, and this surface's link is | Menu bar | Sidebar | Window | Ask box |
  |---|---|---|---|---|
  | connecting | the listener's own word (the menu bar has no such link) | "Connecting" | "Connecting to Stephen…" | "Connecting" |
  | down | the listener's own word | "Offline" | "Can't reach Stephen" | "Offline" |

- New: the helper looks by itself. Today the 2 s timer in `helper/main.swift` (the watchdog) only checks the
  permission and the key tap, and the link drop at `helper/Core.swift:948` only sets the menu word. The timer gains
  a call to `refresh()`. So does the link drop, in the wiring at `helper/main.swift:570`, because `Core.swift` cannot
  reach `StephenControl`.
- When no listener answers and the person did not press Stop: a different menu bar icon, and the words
  "Not listening" beside the icon in the menu bar itself. Today `render()` puts only "!" there for a problem
  (`helper/main.swift:465`). The tooltip, the VoiceOver label and the menu header say "Not listening. Press Start."
  After a give-up they show the gave-up line instead. Today only the menu item and the window show that line.
- After Stop: the same word in the tooltip and header, and nothing beside the icon. "Stop was pressed" is forgotten
  as soon as any listener answers again, so a later stop that nobody asked for is announced.
- A start that does not answer within 60 s counts as not listening and gets the same notice (case 10).
- During a short link drop while a listener still answers (case 8), the menu bar says "Ready", not "Idle".
- Files: `helper/Core.swift` (the word list beside `UIState`), `helper/main.swift`, `helper/MainWindow.swift`,
  `helper/AppWindow.swift`, `helper/StephenControl.swift`, tests under `test/helper/`.
- Safety path: none of these. No app.sock or helper.sock message changes. The Ask box word lives in
  `helper/AskBox.swift`, which is a safety path, so that one line is its own small `[DEV REVIEW]` PR.
- Risk: low. The new probe of app.sock every 2 s is a connect and a close. The same probe runs today every second
  inside `poll`. The listener accepts and drops such a connection without a log line (`src/app/server.ts:286-310`).
- Size: small. Three PRs.
- Covers cases 3 to 6 and 10 with a notice, and case 8 with the right word. It restarts nothing new.

### Option 2: option 1, plus the helper keeps its own listener on

- Build the marker from ADR-018. Start writes `<home>/run/want-listening`. Only the person's own click on Stop or on
  Quit (the menu, or the Ask box's Quit and Command Q) removes it. A quit that arrives over helper.sock (`stephen
  install-helper` and `stephen update` send one), a signal, a logout or a crash keeps it. Built in PR 4. A give-up keeps it too: the notice shows,
  and the next helper start tries once more with a fresh count.
- When the helper starts and the marker is there, it starts the listener (case 5 after a login or an update). The
  microphone then comes on with no click. ADR-018 accepted that. The menu bar word shows it.
- Close the limit in `LISTENER-RESTART.md` (case 6) with one rule on the 2 s check, and no pid. Today `refresh()`
  deletes `listen.pid` when nothing answers and there is no child (`helper/StephenControl.swift:256`), so the pid
  cannot be the record. The rule: the marker is there, nothing answers app.sock, the helper has no child and no
  restart waiting, and it has not given up. Then it starts the listener. That start is a new child, so every exit
  after it goes through the restart rule and its give-up count as today.
- A Terminal listener that ends with no marker is still only announced (case 4). The helper cannot tell Ctrl-C from
  a crash there. Starting a new listener would turn the microphone back on right after a person stopped it. With the
  marker there (the person pressed Start in the app earlier and never pressed Stop), the rule above starts one.
- Files: `helper/StephenControl.swift`, `helper/main.swift`, tests under `test/helper/`.
- Safety path: none in the list, no protocol change. It makes the microphone come on with no click, so it still gets
  `[DEV REVIEW]`, Opus code and an independent review, like the kill step of #591 did.
- Risk: medium. A wrong marker turns the microphone on when the person thinks it is off. The notice from option 1
  and the menu bar word make that visible.
- Size: medium. One PR.

### Option 3: option 2, plus a macOS notification

- One notification when listening stops without Stop, and one after a give-up. No sound. The chat is left as it was.
  ADR-018 already decided the restart notification.
- Two ways to send it. `UNUserNotificationCenter` in the helper: macOS asks "Allow notifications?" once, which is a
  new permission. Or `osascript`, as the timers do (`src/timers/notify.ts:27`): no question, but the
  notification shows another app's name. Which one works from the helper as it is built today is unproven and needs
  one Mac test first.
- A notification is hidden by Focus and Do Not Disturb, so it never replaces the menu bar notice.
- Files: `helper/main.swift` or one new small file, `helper/StephenControl.swift`.
- Safety path: none. A new macOS permission needs the owner's yes first.
- Risk: low for the code, unknown for the permission question. Size: small. One PR after the Mac test.

## Recommendation

Build option 1 now. It is the whole of what the owner asked for on 2026-12-06 and it touches no safety path.
Then option 2, because the owner already said yes to it in ADR-018 and it removes the most common silent case.
Option 3 last, after one Mac test of the notification path.

Model rule for every brief: Fable (`claude-fable-5-2`) for leads, plans, design and reviews. Haiku or free models for
drafts and read-only checks, with a precise spec (exact files, steps, acceptance test, done check). Sonnet for normal
code. Opus for safety code. The strong model checks every result and number.

| PR | Task | Owned files | Test idea | Model, tag |
|---|---|---|---|---|
| 1 | One word list. The menu bar says "Ready" while waiting (#659). All three surfaces say "Not listening" when no listener runs. No new behaviour. | `helper/Core.swift`, `helper/main.swift` (`render` only), `helper/MainWindow.swift` (`listenerWord`), `helper/AppWindow.swift` (`title`), `test/helper/swift/`, `test/helper/app-protocol.test.ts`, `test/helper/plain-words.test.ts` | A table test of the pure function: every state gives one word, the old words "Idle", "Stopped" and "Listening" are gone from the three surfaces, and a running listener with the link connecting or down still gives "Connecting" and "Offline" in the sidebar. The test at `test/helper/app-protocol.test.ts:1301` moves to the new function. | Sonnet |
| 2 | The helper notices by itself and shows the notice. `refresh()` on the 2 s timer and on link drop. A pure rule: not listening and Stop not pressed gives the icon, the words beside it and the line. | `helper/StephenControl.swift`, `helper/main.swift` (watchdog, the link drop wiring, `render`, `menuWillOpen`), `test/helper/swift/` | A table test of the rule: stopped after Stop gives no notice, stopped with no Stop gives it, Stop is forgotten once a listener answers, starting under 60 s gives none, starting over 60 s gives it, gave up gives the gave-up line. Mac steps 2 to 6. | Sonnet |
| 3 | The Ask box uses the word list: "Not listening" when no listener runs, "Offline" only when one runs and cannot be reached. The box is given the listener status where it is built (`helper/main.swift:617-621`). | `helper/AskBox.swift`, `helper/main.swift` (the Ask box setup only) | A source test like the one for `listenerWord`. Mac step 5. | Opus, `[DEV REVIEW]`, independent review, full suite |
| 4 | Option 2: the marker, start at helper launch, and watch a listener from before a helper restart. Update ADR-018 and `LISTENER-RESTART.md` (its header still says "no code yet", and its Limits). | `helper/StephenControl.swift`, `helper/main.swift` (launch only), `docs/ADR-018-listener-supervision.md`, `docs/design/LISTENER-RESTART.md`, `test/helper/swift/` | A pure rule test: marker and no listener at launch gives start, no marker gives no start, Stop removes the marker. The 2 s rule: marker, silent app.sock, no child, no restart waiting and not given up gives a start; any one missing gives none. Mac steps 7 and 8. | Opus, `[DEV REVIEW]`, independent review |
| 5 | Option 3: the notification, after a one-hour Mac test picks the way to send it. | one new helper file, `helper/StephenControl.swift` | A pure test of when a notification is due: once per stop, never after Stop or Quit, never with a sound. | Sonnet |

All five touch `helper/main.swift` or `helper/StephenControl.swift`, so they run one after the other, in this
order, never side by side. Each PR that changes what
Stephen shows updates the Reliability row in `docs/design/REQUIREMENTS.md` and lists the click steps above.

## Limits

- A listener that hangs without ending still looks fine (case 9). A check that app.sock really answers a question
  is a separate issue if hangs are ever seen.
- "Microphone off" (case 11) is known only through the window's link to the listener. The menu bar does not show it
  today. Out of scope here. It needs its own issue.
- A wake word spoken while no listener runs cannot be heard by anything. The notice is the only signal.
- The notice shows what the helper knows. If the helper itself is not running, there is no menu bar icon at all.
  "Start Stephen at login" covers that and is unchanged.

## Questions for the owner (yes or no)

1. Use the words "Ready" while Stephen waits and "Not listening" when it cannot hear, everywhere, with
   "Not listening" shown beside the menu bar icon? Recommended: yes.
2. After you press Stop yourself, should the menu bar stay calm, with no words beside the icon? Recommended: yes.
3. When a listener started in Terminal ends, and you never pressed Start in the app, should Stephen only tell you
   and not start a new one by itself?
   Recommended: yes. Stephen cannot tell Ctrl-C from a crash there, and the microphone would come back on unasked.
4. After a login, an update or a crash, should Stephen start listening again by itself if it was on before? You
   said yes to this on 2026-11-30 and it was never built. Recommended: yes, as PR 4.
5. After you choose Quit, should Stephen stay off the next time the app opens? Recommended: yes.
6. Also send a macOS notification, with no sound, when listening stops by itself? It may add one macOS question,
   "Allow notifications?". Recommended: yes, last, after the menu bar notice is in.
7. Change the Ask box word too? It is a safety file, so it gets the stricter review. Recommended: yes.
