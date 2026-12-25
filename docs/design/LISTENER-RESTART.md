# Design note: the listener restarts on its own (#554)

Describes `qa` at commit `c787ba8` (2026-12-04). Built in #591 and #592. The marker and the helper-restart limit
below were built for #656 (`docs/design/listener-stop-notice.md`, PR 4).

## The problem

The listener (`stephen listen`) hears the owner and runs commands. Today, when it crashes, it stays down. The owner
sees "Start Stephen" in the menu and has to press it, or open Terminal. Quitting the helper also leaves the listener
running, on purpose (`helper/StephenControl.swift`, the class comment).

Requirement, issue #554: "As a person using Stephen, I want it to fix itself when part of it stops, so I never have
to open Terminal." Done when:

- If the listener crashes, it restarts on its own within a few seconds.
- If it keeps crashing, Stephen shows one plain line saying so and what to do, not raw error text.
- Nothing is left running after Stephen quits.
- Checked on the real Mac by stopping the listener on purpose.

`docs/design/REQUIREMENTS.md`, Reliability: "A crashed listener is back within 10 s. No command runs twice after a
crash."

## How it works today

- The helper starts the listener with `Process` (`StephenControl.start`), from `<home>/run/launch.json`. Output goes
  to `<home>/logs/listen.log`. The child's pid goes to `<home>/run/listen.pid`.
- `terminationHandler` already sees every exit of that child. It removes `listen.pid`, logs
  `stephen listen exited (<code>)` to `helper.log`, and refreshes the state to `.stopped`. Nothing else happens.
- Stop sends SIGINT, SIGINT again after 3 s, SIGKILL after 10 s. The later two go only while the pid still runs
  `listen`.
- Quit (`shutdownAndExit` in `helper/main.swift`) stops the key tap and helper.sock, then exits. It never touches the
  listener.
- The listener holds `<home>/run/listen.lock`. A lock left by a dead listener is taken over on the next start
  (`src/voice/listen-lock.ts`), so a restart is not blocked by a stale lock.
- Claude Code runs in its own process group (`detached: true`, `src/voice/claude.ts`). On SIGINT, SIGTERM, SIGHUP
  and any exit that runs the `exit` handler (an uncaught error too), the listener kills that group
  (`src/voice/index.ts`, `onExit`). On SIGKILL or a native crash it cannot, so that Claude keeps running.
- Jobs run under their own detached supervisor (`src/jobs/runner.ts`). A listener crash does not stop them, and a
  reader marks a job `failed` when its supervisor is gone (`reconcile` in `src/jobs/state.ts`). Nothing re-runs a job.
- "Start Stephen at login" (SMAppService) starts the helper, not the listener.

## Options

| | A. launchd agent, `KeepAlive` | B. The helper restarts its child | C. A node supervisor in `stephen listen` |
|---|---|---|---|
| What restarts it | launchd | `terminationHandler`, already there | a parent node process |
| New parts | a plist, `launchctl` in install and uninstall, Start and Stop rewritten around launchd | a restart rule and one new state | a second long-lived node process |
| "Keeps crashing" line | launchd retries forever; the window must learn it from outside | the helper knows the count and shows the line | the supervisor must tell the helper over app.sock |
| Quit | `launchctl bootout` | stop our child, then exit | stop the supervisor |
| Covers a helper crash | yes | no (see Limits) | yes, while the supervisor lives |
| Who starts node | launchd, no app above it | the helper app, as today | the helper app, as today |

A also changes who owns the process, which today is the helper (one owner, `StephenControl` comment). launchd's
default `ThrottleInterval` is 10 s, which uses the whole 10 s budget before node even starts. Whether the microphone
grant still works when launchd, not the helper, starts node is unknown and would need its own Mac test.

C adds a process that can also crash, and it doubles the code that already lives in the helper.

## Choice: B, the helper restarts its own child

The helper already owns the child, sees every exit, writes the log and draws the state. B adds a rule there and
nothing new around it. It keeps one owner and today's start path, so the microphone and launch.json checks do not
change.

### The restart rule

- Restart every exit nobody asked for. Only Stop and Quit ask. The exit code is not read: a drained event loop also
  exits 0 (`src/cli.ts`), so code 0 can be a crash too.
- Only the helper's own child. A listener started in Terminal is the developer's and is left alone.
- Wait before restart: 1 s after the first crash, 2 s after the second, 4 s after the third. During the wait the
  state is `.starting`, so the menu offers Stop, not Start. Stop and Quit cancel a pending restart.
- Just before each restart, `refresh()`. If app.sock answers (a Terminal listener started meanwhile), skip the
  restart and clear the count. Otherwise the new child would exit with `ALREADY_LISTENING` and look like a crash.
- A run that lasted 60 s or more is healthy: the count starts again at zero.
- A quick exit is a run that ended within 60 s. Give up on the 4th quick exit in a row, after 3 restarts. That
  catches a listener that cannot start (bad config, a broken install) after about 7 s of waiting plus three starts.
- After giving up, the state is a new `.failed` and the menu and window show one plain line:
  "Stephen stopped several times in a row, so it's off for now. Press Start to try again. If it stops again, use
  Report a problem." The exit codes go to `helper.log` only, never to the window.
- Start clears the count and the `.failed` state.
- The rule is one pure function (asked or not, run length, count in; restart and wait, or give up, out), so the Swift
  test target can check it without a real process.

### The 10 s budget

A crash after a healthy run waits 1 s, then pays the listener's start time until app.sock answers. That start time
is not measured yet. The Mac check measures it. If it is over 9 s, the target is missed, and a fix to the start time
is a separate issue.

### No command runs twice

- A restarted listener starts idle. It keeps no queue of heard commands, so it never replays one. The owner has to
  speak or type again.
- The real risk is a Claude left running by a listener that died by SIGKILL or a native crash. It may still be acting
  when the owner, hearing nothing, says the command again. Then the command runs twice.
- Worse, that Claude's gate still asks for Allow through app.sock (`src/safety/app-confirm.ts`). Once the new
  listener owns app.sock, the old command's question would show in the new Ask box.
- Fix, with no new file: every voice and warm Claude already has `<home>/run/serve-<id>.lock` holding the pid of its
  `stephen serve`, which runs in Claude's process group (`src/voice/claude.ts`). There is one listener per home and
  jobs use no instance lock, so at start any lock whose pid is alive and still runs `serve --instance` belongs to a
  dead listener. The new listener SIGTERMs that pid's process group, SIGKILL after 2 s, then deletes the lock. A pid
  that now runs something else is left alone, like `isStephenListen` does.
- Where: in `src/voice/`, next to the existing `sweepServeLocks` call, right after the listen lock is claimed and
  before app.sock opens. It reads locks with `readServeLock`, so `src/server/` is not edited.
- A job is not a command in this sense. It keeps running to its own deadline, as after any listener restart today.
- A timer can speak twice if the crash lands between its alert and its delete (`src/timers/store.ts`, a known
  `ponytail:` trade). That is a reminder said twice, not an action run twice. Unchanged.

### Quit

- Quit stops the listener the helper started, then exits. The stop goes in `shutdownAndExit`
  (`helper/main.swift`), which the menu, the Ask box, `core.onQuit` and the helper's signal handlers all call.
  SIGTERM, because the listener's SIGTERM path kills Claude's group first and its exit handler removes the lock and the phone link. If it still runs after 3 s, SIGKILL. The helper
  waits for this (at most about 3 s), because delayed timers do not fire after `exit`.
- The `StephenControl` class comment changes with it.
- Only a Quit the person clicks (the menu, or the Ask box) also removes `<home>/run/want-listening`. The `quit` that
  `stephen install-helper` sends over helper.sock and the signal handlers keep it, so the new helper starts the
  listener again within 2 s (#656).
- A Terminal listener and running jobs are left alone. See the decisions below.

## Safety paths

None of this touches a path in `scripts/safety-paths.mjs`. The helper part is in `helper/StephenControl.swift` and
`helper/main.swift`, the window line in `helper/MainWindow.swift` or `helper/AppWindow.swift`, the leftover Claude
part in `src/voice/`. No app.sock message changes, so `helper/AppProtocol.swift` and `src/app/protocol.ts` do not
change. `src/jobs/` is read here, never changed.

The leftover Claude part kills processes and is what keeps "no command runs twice" true, so it gets an independent
Opus review and `[DEV REVIEW]` in its title even though the CI check would not ask for it.

## Limits

- If the helper itself crashes (or is killed without its quit path, like the relaunch macOS does after Input
  Monitoring is granted), its listener keeps running with no supervisor. The next helper takes it over (#792):
  `<home>/run/listen.pid` names it, and it counts as ours until `listenCheck` says no (`adoptedListener`). While
  it runs, no second listener starts, the state is `.starting` until app.sock answers, and Stop and Quit reach it.
  Every signal to it goes only right after that check, so a pid reused by another program is never signalled.
- The new helper is not that listener's parent, so it sees no exit. The next look (the 2 s tick, or any refresh)
  notices the process is gone, or can be read and is not a listener (a failed read of a live process of ours is not
  known yet, #814: nothing is forgotten, started or signalled), logs
  `stephen listen pid N (from an earlier helper) is gone` once and removes listen.pid. Then the 2 s rule (#656)
  starts a new child, and every exit after that goes through the restart rule and its give-up count. The adopted exit
  itself is not counted.
- An adopted listener that stays alive and never answers app.sock keeps the state at `.starting`, like a child that
  hangs while starting. Stop is the way out.
- A helper that died without its quit path leaves the old build's listener running until its next exit. An update
  through `stephen install-helper` uses the quit path, so it is not affected.
- Each click on Start or Stop writes one line to helper.log (#792), from `StephenControl.start` and `stop`: the button
  and what came of it, for example `Start pressed: already running` or `Stop pressed: stopping pid N`. Onboarding's
  Continue writes `Setup Continue pressed: ...`. The Stop that ends the running command (`stopWork`) writes no line.
- A phone link child left by a SIGKILLed listener is not stopped (`stopOurPhone` runs only on a normal exit).
- A listener that hangs without exiting is not restarted. A watchdog on app.sock answers is a separate issue if hangs
  are ever seen.

## How it is checked on the Mac

1. Start Stephen from the menu. Note the pid in `<home>/run/listen.pid`.
2. `kill -9 <pid>`. Time until the menu says "Stop Stephen" again and a voice command works. Target: 10 s. Write the
   number in the PR.
3. During a long spoken command, `kill -9` the listener. After the restart, `pgrep -f "serve --instance"` shows no
   leftover Claude from the old listener, the command did not finish on its own, and no Allow question from it appears.
4. Break `launch.json`: point `cli` at a file that runs `process.exit(1)`, and keep the file owner-only with no
   group or world write, or Start refuses it before running anything. Press Start. Within about 15 s the window shows
   the plain line, no exit code. Fix it, press Start, it runs.
5. Press Stop: no restart. Quit the helper: `pgrep -f "cli.js listen"` and `pgrep -f "serve --instance"` show
   nothing within 5 s.
6. Update the Reliability row in `REQUIREMENTS.md` with the measured time, in the same PR.

## Decisions for Cris

1. Option B, the helper as supervisor, over a launchd agent. Recommended: B.
2. Quit now stops the listener it started. Today it keeps running on purpose. Recommended: stop it, as #554 asks.
3. Running jobs on Quit: keep them running to their deadline (recommended; they were approved as background work and
   show in the Jobs page), or stop them too.
4. Give up on the 4th quick exit in a row, after restarts at 1, 2 and 4 s. Recommended as written.

## Microphone errors (#790)

### Cause

PvRecorder's `read()` rejects with "PvRecorder failed to read audio data frame." when the native read gets no audio.
That was seen twice when the lid closed: a MacBook cuts its built-in microphone, then sleeps. The helper's restarts
ran in short dark wakes with the lid still shut, so every new listener failed its first read within a few seconds.
Four quick exits in a row made the helper give up, and Stephen stayed off after the lid opened. A device that goes
away (AirPods, a USB mic) or another app taking the microphone can likely cause the same error.

### The rule

- The retry lives in `MicrophoneSource` (`src/voice/audio.ts`). The `--wav` source does not change.
- A failure to open the microphone at start still throws at once, so a missing permission or library stays a clear
  start error.
- A read that fails after a good start releases the recorder and opens a new one after 1, 2, 4 and 8 s. The device is
  resolved again on each open, because a device change can move the indexes. A frame read fine ends the retry.
- The count of tries starts again only after about 3 s of good frames since the last open, so a microphone that
  keeps failing after one good frame still gives up.
- One log line per try, with the library's own error words only. Nothing is logged while waiting.
- If every try fails, `read()` throws as before, the listener exits 1, and the helper's restart and give-up rule above
  runs unchanged. The waits add up to 15 s per listener, under the 60 s quick-exit line, so a problem that stays still ends
  in the "Stephen stopped several times" line.
- A wait that took more than 10 s longer than planned means the Mac slept, so the count starts again. Each try still
  waits in full, so a closed lid costs at most one open per wake. The listener keeps trying quietly and listens again
  when the lid opens, with no click.
- Stop during a wait ends it at once and opens nothing new.
- While the source is retrying, the listener's state is `mic_off` (#799): the menu, the sidebar and the Ask box say
  "Microphone off", also when F5 is pressed. The first good frame puts the right word back. A command that is
  running or being spoken keeps "Working" or "Speaking" until it ends.

### Limits

- With the lid shut and no other input, the listener keeps running through dark wakes, with one failed open per wake.
- A failed native read blocks the event loop for its own short timeout, as before.
- A Mac that stays awake with no working microphone for about 90 s (the lid shut while an outside display keeps it
  awake, or a long wake with the lid shut) still ends in the give-up, and Stephen stays off until Start is pressed. A
  later retry by the helper would be its own change.
