# ADR-019: update swaps a whole build, and the two halves say which build they are

**Status:** Partly built. In `qa`: build step 2 (`helper/VERSION`). Not built: steps 1, 3, 4 and 5, so
`src/update.ts` still pulls the branch and runs `npm install`. Proposed 2026-11-30 by the sys-design team. Cris said on 2026-11-30 that
`stephen update` takes official tagged releases only. Touches `src/app/protocol.ts` and `helper/AppProtocol.swift`:
`[DEV REVIEW]`. Does not replace ADR-011 and ADR-012 (signed app, Sparkle); it makes the unsigned beta safe until
they are funded.
**Requirement:** NFR section 8 (one command to update, permissions kept, one command to go back) and F14.

## Context (checked at origin/qa 2369343)

- `stephen update` pulls the branch tip, runs `npm install`, then builds into the live `dist/`
  (`src/update.ts:78-99`). The running listener keeps old code in memory while each new `serve` (one per Claude
  process) loads new code from disk. A failed `tsc` still writes files.
- The only signal is a printed line, "Quit and start Stephen again" (`src/update.ts:112`).
- The helper logs a protocol version mismatch and carries on (`helper/AppClient.swift:294-296`). The server ignores
  `hello.version` and drops unknown request types in silence (`src/app/server.ts:330, 621-622`).
- The package version is hashed into the helper fingerprint (`src/helper/install.ts:236`) and written to Info.plist,
  so every release rebuilds the ad hoc signed helper. macOS then asks for Input Monitoring again. This held 0.1.1.
- No tag or signature check on what is pulled. Going back is printed text and can name the wrong commit on a rerun.

## Decision

1. **Build aside, swap by rename.** `npm run build` for update writes to `dist.next/`. Only after a clean exit:
   rename `dist` to `dist.prev`, `dist.next` to `dist`. A failed build leaves `dist` untouched.
2. **A build id.** The build writes `dist/build-id` (the git short sha). `listen` and `serve` read it once at start.
   `serve` gets the listener's id on its argv (the listener writes the MCP config per run) and, when its own id
   differs, answers every tool with one fixed line ("Stephen was updated. Restart Stephen, then say it again.") and
   acts on nothing. This reuses the restarted-serve path in `src/server/instance.ts`.
3. **Hellos carry the build id and the protocol version, and a mismatch is shown.** The helper shows "Restart
   Stephen to finish the update" with a Restart button when the ids differ. The server answers an unknown request
   type with `error: unknown-request` instead of silence, so a new helper on an old listener fails fast and plainly.
4. **The helper has its own version.** A `helper/VERSION` file replaces the package version in the fingerprint and
   Info.plist. A release that did not touch Swift keeps the same helper binary and the Mac permissions. No bump test and no source hash:
   the Swift sources are already in the fingerprint, so a helper change rebuilds anyway, and a recorded hash would make
   every helper PR conflict on one line. `helper/VERSION` is bumped only when the shown version should change.
5. **`npm ci`, not `npm install`.** The lock file is never rewritten on a user's Mac.
6. **Follow release tags.** Update moves to the newest `v*` tag that is an ancestor of `origin/main`, not the branch
   tip. `--branch` keeps today's behavior for developers.
7. **Go back is a command.** `stephen update --back` swaps `dist.prev` back and checks out the recorded previous
   sha (kept in `<home>/run/update.json`).

## Options considered

| Option | Why not |
|---|---|
| Stop the listener before the build | The person loses Stephen for the whole build (minutes), and a failed build leaves nothing running |
| Signed app and Sparkle now (ADR-011, 012) | The right end state. Waits on the 99 USD decision (D1: later) |
| Leave it, document "restart after update" | The mixed state is silent today; the gate code in a new `serve` can differ from what the listener expects |

## Consequences

- Good: no mixed versions acting; a failed build cannot break a working install; most releases keep permissions;
  go back is one command.
- Cost: disk for one extra `dist`; tags become part of
  the release checklist.
- Risk: `node_modules` is still shared between old and new code during the swap. Accepted: `npm ci` runs before the
  build and the old listener has its modules loaded. The signed app removes this.

## Build order (one small PR each)

1. Unknown request answers an error (TS and the Swift mirror, `[DEV REVIEW]`). Check: mirror test; an old-type
   request gets the error in under 1 s.
2. `helper/VERSION` (TS install code plus one file). Check: change only `package.json` version,
   `install-helper` prints "unchanged". On the Mac: update across a release, no permission prompt.
3. `dist.next` swap and `npm ci` (`src/update.ts`, build script). Check: a test with a failing build step leaves
   `dist` byte-identical.
4. Build id in `dist`, hellos and the serve argv (`[DEV REVIEW]`). Check: a `serve` with a different id acts on
   nothing; the helper shows the restart line.
5. Tag-based update and `--back`. Check: unit tests on the tag pick; on the Mac, update then back.
