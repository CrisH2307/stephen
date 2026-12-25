# ADR-018: one supervisor for the listener, one listener per home, bounded runs

**Status:** Partly built. In `qa`: build steps 1 (`src/voice/listen-lock.ts`), 2 (SIGTERM and SIGHUP in
`src/voice/index.ts`) and 4 (restart and the marker, `helper/StephenControl.swift`), and the macOS notification (#830,
not seen on a real Mac yet). Partly built: step 3 (#790, #799): after
a read error the listener tries the microphone again for about 15 s and shows "Microphone off", then it still exits.
Not built: step 5 (the run watchdog). Proposed 2026-11-30 by the sys-design team. Cris said yes on 2026-11-30 to both open
questions: Stephen may restart the listener by itself after a crash and at login if it was on before, with a
notification and no change to the chat; and Quit stops everything, the microphone too. Touches `helper/` and
app.sock parts: `[DEV REVIEW]`, independent review, and Cris's click check. Extends ADR-003 (which never decided a run timeout) and ARCHITECTURE-PLAN 2.3.
**Requirement:** NFR section 4 (98% of commands end ok or with a clear spoken reason; a crashed listener is back
within 10 s; no command runs twice). Today: 95%, no restart.

## Context (checked at origin/qa 2369343)

- The helper starts the listener and only logs its exit (`helper/StephenControl.swift:266-273`). Nothing starts it at
  login. No launchd job exists.
- A mic read error exits the whole listener (`src/voice/audio.ts:144-150`, `src/voice/listener.ts:361-365`), and
  with it the Ask box, timers and the phone link.
- No listener lock. A second listener only prints a note when app.sock is taken (`src/voice/index.ts:848-853`).
- Quit does not quit: the listener relaunches the helper (`src/helper/client.ts:326-345`).
- Cleanup runs on `exit` and SIGINT only (`src/voice/index.ts:906-917`); the helper's Stop can end in SIGKILL and
  leave a detached Claude group.
- A model run has no deadline (`src/voice/warm-claude.ts:358-390`, `src/voice/claude.ts:724-731`).

## Decision

1. **One listener per home.** `listen` takes `<home>/run/listen.lock` at start (O_EXCL, pid inside, stale when the
   pid is gone; reuse the pattern in `src/memory/store.ts:348-415` or `src/server/instance.ts`, do not write a
   third). A second listener exits with one plain line. `listen --text` one-shots do not take it.
2. **The helper is the only supervisor.** On an unexpected listener exit (not Stop, not Quit) the helper restarts it
   after 1 s, then 5 s, then 30 s. Three exits within 5 minutes stop the loop and the menu says "Stephen stopped.
   Open Settings to see why", with the last exit code word. At helper launch, it starts the listener if a
   `<home>/run/want-listening` marker exists (written on Start, removed only by a click on Stop or Quit; built for
   #656, see Decision 5). Each restart shows one macOS notification. The chat is left as it was: no new line, nothing updated in it.
3. **No command runs twice.** The restart never replays the queue. The command in flight at the crash is dropped
   and the first thing the new listener says is one fixed line ("I stopped in the middle of that. Say it again.").
   Jobs are already reconciled.
4. **A mic fault degrades, it does not exit.** The audio loop catches a read error, sets the state `mic-lost`
   (menu and Ask box say so in words), retries the device every 5 s, and keeps app.sock, timers and typed commands
   alive.
5. **Quit means off.** A Quit the person clicks (the menu, or the Ask box) removes the marker. A quit over
   helper.sock (`stephen install-helper` and `stephen update` send one), a signal, a logout or a crash keeps it, so the
   next helper starts the listener again (#656). Quit stops the listener it owns and tells it "do not relaunch me". A
   Terminal listener keeps today's rule (the helper refuses to stop it and says so).
6. **Same cleanup on every signal.** SIGTERM and SIGHUP run the SIGINT path. The helper's Stop sends SIGTERM, waits
   the grace time, then kills the process group, so no Claude group outlives the listener.
7. **Bounded runs.** A watchdog in the listener stops a run with no stream event for 90 s (a pending confirm counts
   as progress) and speaks one fixed line. Each tool call gets a deadline by class in the single tool wrapper
   (ADR-020): 30 s default, longer for upload and navigation.

## Options considered

| Option | Why not |
|---|---|
| launchd LaunchAgent with KeepAlive for `listen` | macOS ties the mic grant to the helper as the responsible process. A launchd child would ask again or get silence. It also adds a second way to start Stephen. Revisit with the signed app (ADR-011) |
| The listener supervises itself (a parent Node process) | One more process, and it still dies with a helper-started tree. The helper already holds the child handle |
| Keep manual Start, only add the lock | Misses the 10 s target |

## Consequences

- Good: meets the restart target; ends double listeners; typed commands and timers survive a mic fault; a stalled
  model no longer blocks the queue.
- Cost: the mic can come back on with no click after a crash or at login (accepted by Cris,
  2026-11-30, with the notification). A crash loop is visible, not
  silent.
- Risk: a watchdog that is too short cuts healthy long runs. Start at 90 s, record every cut as an incident code
  word, tune from data.

## Build order (one small PR each)

1. Listener lock (TS only). Check: start two listeners in a test home, the second exits non-zero with the line.
2. SIGTERM and SIGHUP cleanup (TS only). Check: unit test on the handler; `pgrep` shows no Claude group after Stop.
3. Mic fault degrades (TS, app.sock state word: `[DEV REVIEW]`). Check: a fake source that throws once; the
   listener stays up and `listening` reports `mic-lost`. On the Mac: unplug a USB mic.
4. Helper restart with the loop limit and the marker (Swift). Check on the Mac: `kill -9` the listener, it is back
   within 10 s; kill it three times, the loop stops with the message; Quit, wait 30 s, nothing runs.
5. Run watchdog (TS). Check: a fake Claude that goes silent; the queue frees after the limit.

## Note for step 4

#491 shows "Stephen isn't running. Press Start." for every connect failure. When step 4 takes
`helper/StephenControl.swift`, map only a refused or missing socket to that line. Path too long,
other owner and still starting keep their own words.
