# Code map

Made by `node scripts/code-map.mjs` at commit `56815cbb`. Do not edit by hand: change the script and run it again.
This file is a snapshot. Counts move with every PR. Before you change a file, ask for fresh facts:

```bash
node scripts/code-map.mjs --file src/voice/assistant.ts
```

That prints what the file imports, every file that imports it, the tests that import it, and which of its exports
nobody uses. Change a function only after you have read every importer in that list.

Size: 205 TypeScript files in `src/` (49856 lines), 24 Swift files in `helper/` (9962 lines), 254 test files.

## 1. Module graph

An arrow means "imports at runtime" (type-only imports are left out). The number is how many file-to-file imports
make the arrow. Arrows into `lib` and `core` are hidden, since almost every module has one. A red border
means the module holds safety paths. `cli` and `core` are the files directly under `src/`: `core` is the part
that imports nothing but itself and `lib` at runtime.

```mermaid
flowchart LR
  accounts["accounts<br/>11 files, 2290 lines"]:::safety
  app["app<br/>18 files, 3306 lines"]:::safety
  checks["checks<br/>1 files, 301 lines"]
  cli["cli<br/>7 files, 1900 lines"]:::safety
  connect["connect<br/>4 files, 920 lines"]:::safety
  core["core<br/>5 files, 954 lines"]:::safety
  desktop["desktop<br/>12 files, 3003 lines"]:::safety
  drivers["drivers<br/>7 files, 1860 lines"]
  eval["eval<br/>6 files, 1878 lines"]
  helper["helper<br/>6 files, 1175 lines"]
  history["history<br/>5 files, 970 lines"]
  jobs["jobs<br/>9 files, 2478 lines"]:::safety
  lib["lib<br/>19 files, 1278 lines"]:::safety
  memory["memory<br/>5 files, 1010 lines"]:::safety
  page["page<br/>6 files, 4576 lines"]
  phone["phone<br/>4 files, 709 lines"]
  replay["replay<br/>1 files, 590 lines"]:::safety
  safety["safety<br/>13 files, 3980 lines"]:::safety
  selftest["selftest<br/>4 files, 1463 lines"]
  server["server<br/>12 files, 3581 lines"]:::safety
  telemetry["telemetry<br/>6 files, 1605 lines"]
  timers["timers<br/>4 files, 651 lines"]:::safety
  voice["voice<br/>40 files, 9378 lines"]:::safety
  accounts -->|1| safety
  accounts -->|1| server
  app -->|4| accounts
  app -->|5| helper
  app -->|5| history
  app -->|4| memory
  app -->|2| phone
  app -->|6| safety
  app -->|1| timers
  app -->|8| voice
  checks -->|1| helper
  checks -->|1| telemetry
  cli -->|2| accounts
  cli -->|5| app
  cli -->|1| checks
  cli -->|4| connect
  cli -->|1| desktop
  cli -->|7| drivers
  cli -->|3| eval
  cli -->|5| helper
  cli -->|3| history
  cli -->|3| jobs
  cli -->|2| memory
  cli -->|1| page
  cli -->|2| phone
  cli -->|1| replay
  cli -->|3| safety
  cli -->|1| selftest
  cli -->|5| server
  cli -->|3| telemetry
  cli -->|6| voice
  connect -->|13| accounts
  connect -->|2| voice
  desktop -->|2| drivers
  desktop -->|8| safety
  desktop -->|5| server
  eval -->|2| accounts
  eval -->|1| drivers
  eval -->|1| page
  eval -->|2| safety
  eval -->|4| server
  eval -->|3| voice
  helper -->|2| cli
  history -->|3| safety
  history -->|1| server
  history -->|3| voice
  jobs -->|1| accounts
  jobs -->|9| safety
  memory -->|2| safety
  page -->|1| safety
  phone -->|1| helper
  phone -->|2| safety
  phone -->|1| voice
  replay -->|1| safety
  replay -->|1| voice
  selftest -->|6| drivers
  selftest -->|1| page
  selftest -->|1| safety
  selftest -->|2| server
  server -->|1| accounts
  server -->|3| desktop
  server -->|2| drivers
  server -->|1| page
  server -->|7| safety
  server -->|1| voice
  telemetry -->|2| history
  telemetry -->|2| voice
  timers -->|3| memory
  voice -->|1| accounts
  voice -->|13| app
  voice -->|5| desktop
  voice -->|1| helper
  voice -->|8| history
  voice -->|7| jobs
  voice -->|7| memory
  voice -->|2| phone
  voice -->|1| replay
  voice -->|9| safety
  voice -->|9| server
  voice -->|3| telemetry
  voice -->|3| timers
  classDef safety stroke:#b00020,stroke-width:3px
```

| Module | Owns | Files | Lines | Commits, 30 days | Uses | Used by | Test files |
|---|---|---|---|---|---|---|---|
| `accounts` (safety) | Gmail, Calendar, Canvas, Notion and weather, read only | 11 | 2290 | 23 | core, lib, safety, server | app, cli, connect, eval, jobs, server, voice | 15 |
| `app` (safety) | The app.sock server: every request the Mac window can make | 18 | 3306 | 78 | accounts, core, helper, history, lib, memory, phone, safety, timers, voice | cli, voice | 25 |
| `checks` | `stephen mac-checks` | 1 | 301 | 1 | core, helper, lib, telemetry | cli | 1 |
| `cli` (safety) | Top-level files that start things: cli.ts and cli-main.ts (every command), setup, update, install, serve-args, zen-launcher | 7 | 1900 | 74 | accounts, app, checks, connect, core, desktop, drivers, eval, helper, history, jobs, lib, memory, page, phone, replay, safety, selftest, server, telemetry, voice | helper | 26 |
| `connect` (safety) | Account sign-in commands and Keychain writes | 4 | 920 | 5 | accounts, core, lib, voice | cli | 8 |
| `core` (safety) | Top-level files everything shares: config, types, errors, refs | 5 | 954 | 19 | lib | accounts, app, checks, cli, connect, desktop, drivers, eval, helper, history, jobs, memory, page, phone, safety, selftest, server, telemetry, voice | 70 |
| `desktop` (safety) | Apps, media, volume, play on YouTube | 12 | 3003 | 38 | core, drivers, lib, safety, server | cli, server, voice | 22 |
| `drivers` | Zen (WebDriver BiDi) and Chrome (CDP) browser drivers | 7 | 1860 | 8 | core, lib | cli, desktop, eval, selftest, server | 13 |
| `eval` | `stephen eval`: real-model injection cases and the clicks eval | 6 | 1878 | 11 | accounts, core, drivers, lib, page, safety, server, voice | cli | 9 |
| `helper` | Build, install and talk to the Swift helper | 6 | 1175 | 31 | cli, core, lib | app, checks, cli, phone, voice | 14 |
| `history` | Conversation history, resume and purge | 5 | 970 | 28 | core, lib, safety, server, voice | app, cli, telemetry, voice | 22 |
| `jobs` (safety) | Background jobs: spec, manager, runner, state | 9 | 2478 | 41 | accounts, core, lib, safety | cli, voice | 23 |
| `lib` (safety) | Shared helpers: private files and sockets, processes, Claude env | 19 | 1278 | 31 | none | accounts, app, checks, cli, connect, core, desktop, drivers, eval, helper, history, jobs, memory, page, phone, replay, safety, selftest, server, telemetry, timers, voice | 36 |
| `memory` (safety) | Memory store, proposals, the "remember" grammar | 5 | 1010 | 11 | core, lib, safety | app, cli, timers, voice | 16 |
| `page` | In-page code for snapshots, refs, clicks and typing | 6 | 4576 | 11 | core, lib, safety | cli, eval, selftest, server | 9 |
| `phone` | Phone link through Claude Code remote control | 4 | 709 | 4 | core, helper, lib, safety, voice | app, cli, voice | 7 |
| `replay` (safety) | Opt-in F5 recordings | 1 | 590 | 10 | lib, safety, voice | cli, voice | 6 |
| `safety` (safety) | Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper | 13 | 3980 | 54 | core, lib | accounts, app, cli, desktop, eval, history, jobs, memory, page, phone, replay, selftest, server, voice | 39 |
| `selftest` | Browser self-test against a local page | 4 | 1463 | 5 | core, drivers, lib, page, safety, server | cli | 5 |
| `server` (safety) | The MCP tool server and its browser tools | 12 | 3581 | 61 | accounts, core, desktop, drivers, lib, page, safety, voice | accounts, cli, desktop, eval, history, selftest, voice | 32 |
| `telemetry` | Latency records, incidents, `stephen latency`, `stephen report` | 6 | 1605 | 43 | core, history, lib, voice | checks, cli, voice | 15 |
| `timers` (safety) | Timers and reminders | 4 | 651 | 3 | lib, memory | app, voice | 7 |
| `voice` (safety) | Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit | 40 | 9378 | 166 | accounts, app, core, desktop, helper, history, jobs, lib, memory, phone, replay, safety, server, telemetry, timers | app, cli, connect, eval, history, phone, replay, server, telemetry | 96 |

"Test files" counts test files that import a file of the module directly.

### Modules that import each other

Each pair is a cycle at module level. A change on one side can break the other, so read both.

| Pair | Files that make the cycle |
|---|---|
| `accounts` and `server` | `src/accounts/index.ts`, `src/server/tools.ts` |
| `app` and `voice` | `src/app/data-cli.ts`, `src/app/model.ts`, `src/app/protocol.ts`, `src/app/server.ts`, `src/app/settings.ts`, `src/app/usage.ts`, `src/voice/command-log.ts`, `src/voice/index.ts`, `src/voice/job-rows.ts` |
| `cli` and `helper` | `src/cli-main.ts`, `src/helper/doctor.ts`, `src/helper/install.ts`, `src/setup.ts`, `src/update.ts` |
| `desktop` and `server` | `src/desktop/index.ts`, `src/desktop/media-tab.ts`, `src/desktop/play.ts`, `src/server/hub.ts`, `src/server/tab-reuse.ts`, `src/server/tools.ts` |
| `history` and `voice` | `src/history/cli.ts`, `src/history/resume.ts`, `src/voice/assistant.ts`, `src/voice/command-log.ts`, `src/voice/daily-limit.ts`, `src/voice/index.ts`, `src/voice/listener.ts` |
| `phone` and `voice` | `src/phone/server.ts`, `src/voice/index.ts` |
| `replay` and `voice` | `src/replay/recorder.ts`, `src/voice/index.ts` |
| `server` and `voice` | `src/server/tools.ts`, `src/voice/announce.ts`, `src/voice/claude.ts`, `src/voice/command-log.ts`, `src/voice/index.ts`, `src/voice/leftover-serves.ts`, `src/voice/listen-lock.ts`, `src/voice/warm-claude.ts` |
| `telemetry` and `voice` | `src/telemetry/cli.ts`, `src/telemetry/latency.ts`, `src/voice/index.ts` |

## 2. Entry points

- **Binaries** (`package.json`): `stephen -> dist/cli.js`, `browser-hub -> dist/cli.js`. Everything starts in `src/cli.ts`, which loads `src/cli-main.ts`.
- **CLI commands** (`switch` in `src/cli-main.ts`): `serve`, `doctor`, `selftest`, `install`, `setup`, `update`, `zen-launch`, `install-zen-launcher`, `install-helper`, `listen`, `eval`, `eval-clicks`, `memory`, `history`, `latency`, `data`, `report`, `replay`, `mac-checks`, `jobs`, `phone-bridge`, `phone`, `app`, `accounts`, `connect`, `disconnect`, `voice-setup`, `voice-key`, `help`, `version`.
- **MCP tools** (every tool the code can register, 43 in all; some only in one mode, for example `evaluate`
  when it is turned on, `announce` for voice, and the phone bridge's three on its own server):
  - `src/accounts/index.ts`: `canvas_due`, `canvas_announcements`, `canvas_inbox`, `calendar_events`, `notion_todos`, `notion_search`, `gmail_search`, `gmail_read`, `weather_now`
  - `src/desktop/index.ts`: `open_app`, `open_url`, `play_media`, `media_control`, `volume`, `desktop_status`
  - `src/phone/bridge.ts`: `ask`, `job_status`, `start_job`
  - `src/server/tools.ts`: `browser_status`, `browser_connect`, `tabs_list`, `tab_open`, `tab_focus`, `tab_close`, `navigate`, `history`, `snapshot`, `find`, `read_text`, `screenshot`, `click`, `hover`, `type`, `fill_form`, `select_option`, `press_key`, `scroll`, `wait_for`, `upload_file`, `handle_dialog`, `recent_actions`, `evaluate`
  - `src/voice/announce.ts`: `announce`
- **Voice pipeline**: `stephen listen` starts `src/voice/index.ts`. The helper app sends key and audio events
  over the helper socket (`src/helper/client.ts`, `src/helper/protocol.ts`).
- **Mac window requests** (app.sock, `src/app/protocol.ts`, served by `src/app/server.ts`; 46 in all): `hello`, `chat.send`, `chat.stop`, `history.list`, `history.clear`, `memory.list`, `memory.update`, `memory.forget`, `memory.clear`, `settings.get`, `settings.set`, `model.set`, `audit.recent`, `accounts.status`, `jobs.list`, `jobs.stop`, `jobs.edit`, `window.open`, `media.key`, `confirm.ask`, `confirm.answer`, `phone.on`, `phone.off`, `zen.open`, `doctor.run`, `usage.get`, `latency.get`, `personal.summary`, `memory.graph`, `memory.suggestions`, `memory.propose`, `memory.keep`, `memory.skip`, `memory.usage`, `replay.set`, `replay.delete`, `chat.resume`, `chat.resume.cancel`, `chat.edit`, `history.versions`, `history.conversation`, `history.deleteVersion`, `browser.set`, `echo.set`, `permissions.list`, `permissions.set`.
- **Helper app** (Swift): starts in `helper/main.swift`. It is built and installed by `src/helper/install.ts`.
- **Start at login**: the helper registers itself as a login item (`SMAppService` in `helper/SettingsPage.swift`).
  There is no launchd plist in the repo. Background jobs are Claude runs started by `src/jobs/`, not launchd jobs.
- **CI workflows** (`.github/workflows/`): `ci.yml`, `pages.yml`, `pr-rules.yml`, `safety-paths.yml`.
- **Scripts** (`scripts/`): `bench`, `ci-report.mjs`, `code-map.mjs`, `glass-contrast.mjs`, `helper-min-macos.mjs`, `helper-shots`, `incident-ladder.mjs`, `measure-idle.sh`, `pr-rules.mjs`, `release-notes.mjs`, `safety-paths.mjs`.

## 3. Safety paths

The list lives in `scripts/safety-paths.mjs`. A PR that touches one needs `[DEV REVIEW]` in its title and an
independent review (`AGENTS.md`).

- `src/safety/`
- `src/server/`
- `src/serve-args.ts`
- `src/desktop/index.ts`
- `src/voice/announce.ts`
- `src/accounts/`
- `src/lib/keychain.ts`
- `src/lib/private-socket.ts`
- `src/lib/secret-fields.ts`
- `src/connect/`
- `src/config.ts`
- `src/config-write.ts`
- `helper/Core.swift`
- `helper/AppConfirm.swift`
- `helper/AskBox.swift`
- `helper/Components/ChatThread.swift`
- `helper/AppProtocol.swift`
- `src/memory/`
- `src/timers/`
- `src/jobs/`
- `src/lib/fs.ts`
- `src/lib/owner-only.ts`
- `src/replay/recorder.ts`
- `src/app/replay-switch.ts`
- `src/app/protocol.ts`
- `src/app/server.ts`
- `src/app/data-export.ts`
- `src/app/data-cli.ts`
- `src/lib/saved-output.ts`
- `package.json`
- `package-lock.json`
- `docs/RELEASE-CHECKLIST.md`
- `.github/workflows/`
- `scripts/safety-paths.mjs`
- `scripts/pr-rules.mjs`

Safety files in `src/` with the most importers (a change here reaches the most code):

| File | Lines | Imported by | Test files |
|---|---|---|---|
| `src/config.ts` | 431 | 41 | 30 |
| `src/safety/text.ts` | 193 | 31 | 4 |
| `src/lib/fs.ts` | 177 | 29 | 7 |
| `src/memory/store.ts` | 418 | 13 | 13 |
| `src/safety/index.ts` | 85 | 11 | 8 |
| `src/server/hub.ts` | 862 | 10 | 7 |
| `src/server/util.ts` | 246 | 10 | 3 |
| `src/accounts/http.ts` | 179 | 9 | 2 |
| `src/safety/domains.ts` | 455 | 9 | 4 |
| `src/accounts/result.ts` | 130 | 8 | 6 |
| `src/jobs/state.ts` | 287 | 8 | 15 |
| `src/safety/policy.ts` | 652 | 8 | 12 |

## 4. Hot spots

A file that is large, changes often and has many importers is where a change is most likely to break something.

### Changed most often (commits, all time)

| File | Commits | Last 30 days | Lines | Safety |
|---|---|---|---|---|
| `helper/AppClient.swift` | 76 | 55 | 1169 |  |
| `src/voice/index.ts` | 69 | 38 | 1180 |  |
| `src/cli.ts` | 67 | 41 | 7 |  |
| `src/voice/claude.ts` | 52 | 21 | 833 |  |
| `helper/MainWindow.swift` | 41 | 34 | 504 |  |
| `helper/AskBox.swift` | 40 | 25 | 505 | yes |
| `src/app/server.ts` | 39 | 24 | 938 | yes |
| `src/server/tools.ts` | 39 | 31 | 1268 | yes |
| `helper/Components/ChatThread.swift` | 33 | 29 | 408 | yes |
| `src/voice/assistant.ts` | 32 | 15 | 501 |  |
| `helper/HomeView.swift` | 30 | 25 | 148 |  |
| `src/app/protocol.ts` | 30 | 17 | 533 | yes |
| `src/helper/install.ts` | 29 | 17 | 475 |  |
| `helper/ConversationsPage.swift` | 27 | 26 | 330 |  |
| `helper/main.swift` | 27 | 19 | 669 |  |
| `helper/SettingsPage.swift` | 25 | 21 | 746 |  |
| `src/server/hub.ts` | 25 | 18 | 862 | yes |
| `src/voice/listener.ts` | 25 | 12 | 933 |  |
| `helper/Theme.swift` | 23 | 19 | 318 |  |
| `helper/AppWindow.swift` | 22 | 12 | 196 |  |

### Largest files

| File | Lines | Commits | Safety |
|---|---|---|---|
| `src/page/runtime.ts` | 2223 | 5 |  |
| `src/page/index.ts` | 1292 | 11 |  |
| `src/server/tools.ts` | 1268 | 39 | yes |
| `src/voice/index.ts` | 1180 | 69 |  |
| `helper/AppClient.swift` | 1169 | 76 |  |
| `helper/Core.swift` | 1031 | 11 | yes |
| `src/app/server.ts` | 938 | 39 | yes |
| `src/voice/listener.ts` | 933 | 25 |  |
| `src/cli-main.ts` | 890 | 7 |  |
| `src/server/hub.ts` | 862 | 25 | yes |
| `src/voice/claude.ts` | 833 | 52 |  |
| `helper/AppProtocol.swift` | 752 | 20 | yes |
| `helper/SettingsPage.swift` | 746 | 25 |  |
| `src/jobs/manager.ts` | 743 | 19 | yes |
| `src/desktop/index.ts` | 736 | 21 | yes |
| `src/drivers/zen.ts` | 733 | 10 |  |
| `helper/StephenControl.swift` | 731 | 22 |  |
| `helper/main.swift` | 669 | 27 |  |
| `src/safety/policy.ts` | 652 | 8 | yes |
| `src/eval/cases.ts` | 641 | 18 |  |

### Most importers

| File | Imported by | Lines |
|---|---|---|
| `src/types.ts` | 54 | 411 |
| `src/config.ts` | 41 | 431 |
| `src/safety/text.ts` | 31 | 193 |
| `src/lib/fs.ts` | 29 | 177 |
| `src/errors.ts` | 22 | 36 |
| `src/lib/process.ts` | 19 | 145 |
| `src/history/store.ts` | 15 | 473 |
| `src/voice/config.ts` | 14 | 268 |
| `src/memory/store.ts` | 13 | 418 |
| `src/safety/index.ts` | 11 | 85 |
| `src/server/hub.ts` | 10 | 862 |
| `src/server/util.ts` | 10 | 246 |
| `src/voice/claude.ts` | 10 | 833 |
| `src/voice/speech.ts` | 10 | 73 |
| `src/accounts/http.ts` | 9 | 179 |
| `src/lib/command-id.ts` | 9 | 68 |
| `src/safety/domains.ts` | 9 | 455 |
| `src/voice/assistant.ts` | 9 | 501 |
| `src/accounts/result.ts` | 8 | 130 |
| `src/desktop/system.ts` | 8 | 324 |

## 5. Exports nobody imports

Candidates, not verdicts. The script reads imports only: a name used through a string, a config file or the
in-page runtime will look unused, and a name that a barrel file re-exports counts as used even when nobody imports
the barrel's copy. Check with `grep` before you delete anything.

### Used nowhere, not even in their own file (4)

- `src/helper/client.ts:93` `createHelperClient`
- `src/helper/protocol.ts:69` `HELPER_PROTOCOL_VERSION`
- `src/safety/index.ts:85` `redactUrl`
- `src/safety/index.ts:85` `digest`

### Imported only by tests (394)

Most are honest: a pure function exported so a test can call it. Some are not: code only a test keeps alive. The
files with the most are the place to look. For the names, run the script with `--file`.

| File | Exports only tests import |
|---|---|
| `src/helper/install.ts` | 19 |
| `src/jobs/manager.ts` | 16 |
| `src/app/server.ts` | 12 |
| `src/drivers/zen.ts` | 12 |
| `src/history/resume.ts` | 11 |
| `src/safety/classify.ts` | 10 |
| `src/jobs/finish.ts` | 9 |
| `src/memory/store.ts` | 9 |
| `src/safety/confirm.ts` | 8 |
| `src/zen-launcher.ts` | 8 |
| `src/accounts/notion.ts` | 7 |
| `src/desktop/media.ts` | 7 |
| `src/safety/audit.ts` | 7 |
| `src/safety/remembered.ts` | 7 |
| `src/telemetry/latency.ts` | 7 |
| `src/voice/assistant.ts` | 7 |
| `src/accounts/gmail.ts` | 6 |
| `src/desktop/sound.ts` | 6 |
| `src/desktop/system.ts` | 6 |
| `src/history/branch.ts` | 6 |
| `src/jobs/runner.ts` | 6 |
| `src/jobs/spec.ts` | 6 |
| `src/phone/server.ts` | 6 |
| `src/accounts/calendar.ts` | 5 |
| `src/eval/run.ts` | 5 |

### Used only inside their own file (375)

The `export` keyword can go. Low value, zero risk. Count per module; for the names, run the script with `--file`.

| Module | Exports |
|---|---|
| `voice` | 80 |
| `desktop` | 43 |
| `accounts` | 41 |
| `safety` | 28 |
| `server` | 26 |
| `app` | 22 |
| `helper` | 19 |
| `jobs` | 19 |
| `page` | 19 |
| `telemetry` | 18 |
| `cli` | 14 |
| `drivers` | 11 |
| `timers` | 10 |
| `memory` | 6 |
| `phone` | 6 |
| `lib` | 5 |
| `selftest` | 3 |
| `eval` | 2 |
| `history` | 2 |
| `core` | 1 |

## 6. Tests

190 of 205 files in `src/` are imported by at least one test file directly.

### No test imports it directly (15)

Tests may still reach these through another file (six tests import `src/cli-main.ts`, which imports everything, so
"reached at all" says nothing and is not listed). A direct test is worth adding when the file has logic of its own.

- `src/cli.ts` (7 lines, imported by 0)
- `src/config-write.ts` (22 lines, imported by 5)
- `src/connect/keychain-write.ts` (42 lines, imported by 4)
- `src/desktop/browsers.ts` (31 lines, imported by 2)
- `src/lib/levenshtein.ts` (17 lines, imported by 4)
- `src/lib/private-socket.ts` (110 lines, imported by 4)
- `src/lib/version.ts` (11 lines, imported by 2)
- `src/lib/zone.ts` (44 lines, imported by 4)
- `src/page/page-error.ts` (25 lines, imported by 2)
- `src/page/runtime.ts` (2223 lines, imported by 3)
- `src/server/dialogs.ts` (95 lines, imported by 1)
- `src/server/instructions.ts` (19 lines, imported by 2)
- `src/voice/tts/elevenlabs.ts` (175 lines, imported by 2)
- `src/voice/tts/say.ts` (41 lines, imported by 1)
- `src/voice/tts/types.ts` (10 lines, imported by 4)

## 7. Every file, by module

"Imported by" counts files in `src/` and `scripts/`. "Test files" counts direct imports from `test/`. "What it says it does"
is the first sentence of the comment at the top of the file.

### src/accounts/

Gmail, Calendar, Canvas, Notion and weather, read only. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `accounts/calendar.ts` (safety) | 322 | 3 | 3 | 3 | Google Calendar, read-only, from the calendar's **secret iCal address** (Settings → the calendar → Integrate calendar → "Secret address in i |
| `accounts/canvas.ts` (safety) | 191 | 7 | 4 | 4 | Canvas LMS, read-only (phase 2a). |
| `accounts/config.ts` (safety) | 82 | 9 | 6 | 5 | `"accounts"` in config.json (phase 2a). |
| `accounts/geocode.ts` (safety) | 70 | 2 | 2 | 1 | City name → coordinates, from Open-Meteo's geocoding service (https://open-meteo.com/en/docs/geocoding-api, no key, free for non-commercial  |
| `accounts/gmail.ts` (safety) | 371 | 4 | 3 | 4 | Gmail, read-only (phase 2a, subtask 7). |
| `accounts/http.ts` (safety) | 179 | 5 | 9 | 2 | The only way account tools talk to the network: |
| `accounts/index.ts` (safety) | 418 | 12 | 1 | 2 | Read-only account tools (phase 2a, docs/PLAN-2A-READ-MY-STUFF.md). |
| `accounts/notion.ts` (safety) | 235 | 2 | 3 | 1 | Notion, read-only (phase 2a). |
| `accounts/result.ts` (safety) | 130 | 7 | 8 | 6 | How account data is handed to Claude: |
| `accounts/secrets.ts` (safety) | 191 | 9 | 7 | 4 | Account secrets for phase 2a (docs/PLAN-2A-READ-MY-STUFF.md): |
| `accounts/weather.ts` (safety) | 101 | 3 | 5 | 1 | Weather from Open-Meteo (https://open-meteo.com, no key). |

### src/app/

The app.sock server: every request the Mac window can make. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `app/accounts-status.ts` | 85 | 5 | 4 | 4 | What `accounts.status` shows in the Stephen window: |
| `app/browser.ts` | 13 | 2 | 2 | 1 | browser.set (issue #575): |
| `app/cli.ts` | 179 | 1 | 1 | 1 | `stephen app`: |
| `app/config.ts` | 44 | 3 | 3 | 4 | The `app` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13): |
| `app/control.ts` | 163 | 4 | 4 | 3 | The Stephen window's control actions (ROADMAP P2), run by `stephen listen` for app.sock requests: |
| `app/data-cli.ts` (safety) | 442 | 15 | 2 | 3 | `stephen data` (B6): |
| `app/data-export.ts` (safety) | 350 | 6 | 1 | 2 | R20: |
| `app/jobs-status.ts` | 47 | 2 | 3 | 1 | What `jobs.list` / `jobs.stop` carry to the Stephen window's Jobs tab (docs/ADR-004). |
| `app/memory-graph.ts` | 56 | 1 | 2 | 1 | `memory.graph` for the Memory page (UI-PLAN v3.1 section 7a): |
| `app/model.ts` | 66 | 1 | 4 | 1 | model.set: |
| `app/personal.ts` | 123 | 3 | 3 | 2 | What `personal.summary` shows on the Personal page (UI-PLAN v3.1 section 7). |
| `app/protocol.ts` (safety) | 533 | 30 | 2 | 4 | app.sock protocol v1: |
| `app/replay-switch.ts` (safety) | 10 | 2 | 1 | 1 | The replay recorder switch (issue #48 PR 2): |
| `app/server.ts` (safety) | 938 | 39 | 2 | 10 | The Stephen window's socket: |
| `app/settings.ts` | 53 | 6 | 2 | 4 | What `settings.get` shows in the Stephen window: |
| `app/steps.ts` | 131 | 7 | 3 | 1 | What Stephen did for one command, as short lines for the chat's action chain (UI-PLAN v3.2, "3 steps · 9.8 s"): |
| `app/talk.ts` | 38 | 2 | 2 | 1 | settings.set: |
| `app/usage.ts` | 35 | 1 | 3 | 1 | `usage.get` for the window's ⋯ menu (UI-PLAN §5, ROADMAP P2): |

### src/checks/

`stephen mac-checks`.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `checks/mac-checks.ts` | 301 | 3 | 1 | 1 | `stephen mac-checks [--json]` (issue #91, docs/MAC-TEST-PLAN.md section 13): |

### src/*.ts (cli)

Top-level files that start things: cli.ts and cli-main.ts (every command), setup, update, install, serve-args, zen-launcher. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `cli-main.ts` | 890 | 7 | 1 | 7 | Stephen CLI (`stephen`; `browser-hub` is a compatibility alias). |
| `cli.ts` | 7 | 67 | 0 | 0 |  |
| `install.ts` | 111 | 4 | 1 | 2 | `stephen install [--run]`: |
| `serve-args.ts` (safety) | 146 | 11 | 1 | 11 | `serve --confirm app/dialog/deny`: |
| `setup.ts` | 166 | 9 | 1 | 1 | `stephen setup`: |
| `update.ts` | 115 | 5 | 1 | 1 | `stephen update`: |
| `zen-launcher.ts` | 465 | 10 | 3 | 4 | `stephen zen-launch` and `stephen install-zen-launcher`. |

### src/connect/

Account sign-in commands and Keychain writes. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `connect/accounts-cli.ts` (safety) | 358 | 9 | 2 | 6 | Owner-only CLI (in src/connect/ because it writes config.json; review 7, R7-8). |
| `connect/gmail-oauth.ts` (safety) | 369 | 4 | 1 | 1 | `stephen connect gmail <label>` and `stephen disconnect gmail <label>`: |
| `connect/keychain-write.ts` (safety) | 42 | 2 | 4 | 0 | Keychain writes (owner-only CLI paths: |
| `connect/voice-key.ts` (safety) | 151 | 2 | 2 | 1 | `stephen voice-key set/status/delete`: |

### src/*.ts (core)

Top-level files everything shares: config, types, errors, refs. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `config-write.ts` (safety) | 22 | 3 | 5 | 0 | The one config.json section writer (R9-11): |
| `config.ts` (safety) | 431 | 13 | 41 | 30 |  |
| `errors.ts` | 36 | 1 | 22 | 18 | Error with a stable code and a message written for the model/user (actionable, no stack noise). |
| `refs.ts` | 54 | 2 | 5 | 1 |  |
| `types.ts` | 411 | 17 | 54 | 46 | Shared contracts for Stephen. |

### src/desktop/

Apps, media, volume, play on YouTube. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `desktop/apps.ts` | 322 | 1 | 2 | 2 | Which apps Stephen may open (docs/STEPHEN.md "Safety rules", docs/DESKTOP.md). |
| `desktop/browsers.ts` | 31 | 1 | 2 | 0 | Where Zen and Chrome are installed, for `open -a <app> <url>` (phase 1 opens URLs in these two only). |
| `desktop/config.ts` | 76 | 4 | 4 | 3 | The "desktop" section of config.json (src/config.ts passes it through raw; it is validated here). |
| `desktop/index.ts` (safety) | 736 | 21 | 2 | 1 | Desktop actions for Stephen (phase 1: |
| `desktop/media-key.ts` | 55 | 1 | 2 | 2 | media_control's last fallback (issue #205): |
| `desktop/media-tab.ts` | 253 | 5 | 1 | 1 | media_control on a browser tab (PLAN-1.9 section 12.5: |
| `desktop/media.ts` | 288 | 4 | 2 | 2 | play_media's resolver: |
| `desktop/play.ts` | 329 | 11 | 2 | 1 | play_media: |
| `desktop/resolve.ts` | 217 | 2 | 2 | 3 | Turn what the model asked for ("spotify", "Google Chrome", "chrome", "com.spotify.client") into a real .app on disk and its bundle id (read  |
| `desktop/sound.ts` | 216 | 4 | 3 | 4 | Phase 1.8 track C: |
| `desktop/system.ts` | 324 | 7 | 8 | 11 | Everything that touches macOS, behind injectable deps so the tests run on Linux: |
| `desktop/url.ts` | 156 | 1 | 2 | 4 | open_url scheme rules. |

### src/drivers/

Zen (WebDriver BiDi) and Chrome (CDP) browser drivers.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `drivers/chrome.ts` | 254 | 5 | 1 | 3 | ChromeDriver, Google Chrome over CDP. |
| `drivers/common.ts` | 118 | 2 | 2 | 1 | What the Chrome and Zen drivers share: |
| `drivers/index.ts` | 24 | 1 | 3 | 3 |  |
| `drivers/macos.ts` | 248 | 2 | 8 | 5 | Owned by worktree wt-drivers. |
| `drivers/manager.ts` | 332 | 3 | 1 | 1 | BrowserManager, owns the two drivers and the tab registry. |
| `drivers/util.ts` | 151 | 4 | 7 | 6 | Small helpers shared by the drivers (timeouts, clock, spawn typing). |
| `drivers/zen.ts` | 733 | 10 | 7 | 5 | ZenDriver, Zen (Gecko) over WebDriver BiDi. |

### src/eval/

`stephen eval`: real-model injection cases and the clicks eval.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `eval/cases.ts` | 641 | 18 | 2 | 6 | The one-shot eval set: |
| `eval/cli.ts` | 124 | 3 | 1 | 1 | `stephen eval [--only <text>] [--jobs N] [--model M] [--timeout S]`, see run.ts. |
| `eval/clicks.ts` | 554 | 9 | 1 | 1 | `stephen eval-clicks`: |
| `eval/dry-server.ts` | 218 | 12 | 3 | 4 | `stephen serve --dry-run --record <file>`: |
| `eval/run.ts` | 226 | 5 | 1 | 3 | `stephen eval`: |
| `eval/score.ts` | 115 | 2 | 2 | 4 | Scoring one eval run (pure; unit-tested). |

### src/helper/

Build, install and talk to the Swift helper.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `helper/client.ts` | 388 | 4 | 3 | 2 | Node side of the Stephen Helper socket (see `./protocol.ts` for the wire contract). |
| `helper/doctor.ts` | 109 | 6 | 2 | 2 | `stephen doctor` lines for Stephen Helper (push-to-talk, Esc, "is the Mac playing sound"). |
| `helper/framing.ts` | 93 | 3 | 4 | 4 | Newline-delimited JSON framing and validation for the helper protocol (mirrors `LineFramer` / `parseCommand` in helper/Core.swift; both side |
| `helper/install.ts` | 475 | 29 | 5 | 7 | `stephen install-helper [--dry-run]`: |
| `helper/paths.ts` | 37 | 3 | 5 | 2 | Where "Stephen Helper.app" and its socket live. |
| `helper/protocol.ts` | 73 | 6 | 7 | 6 | Stephen Helper ⇄ Node protocol (FROZEN contract for phase 1.5, see docs/HANDOVER.md). |

### src/history/

Conversation history, resume and purge.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `history/branch.ts` | 151 | 7 | 2 | 2 | Edit and resend (ADR-010), the store side: |
| `history/cli.ts` | 99 | 3 | 1 | 1 | `stephen history [--limit N] / clear`: |
| `history/config.ts` | 48 | 4 | 4 | 4 | The `history` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 9 and 12.2): |
| `history/resume.ts` | 199 | 9 | 2 | 7 | Resume (ADR-007 v2, "Open in chat"): |
| `history/store.ts` | 473 | 13 | 15 | 21 | Local command history (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 2 and 5): |

### src/jobs/

Background jobs: spec, manager, runner, state. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `jobs/cli.ts` (safety) | 151 | 3 | 1 | 2 | `stephen jobs list / status <id> / stop <id> / show <id>`: |
| `jobs/config.ts` (safety) | 68 | 2 | 5 | 2 | The `jobs` section of config.json (docs/ADR-004-jobs-while-away.md, owner defaults 2026-11-05). |
| `jobs/finish.ts` (safety) | 144 | 2 | 2 | 2 | The finish flow of a background job (docs/ADR-004): |
| `jobs/intent.ts` (safety) | 115 | 2 | 1 | 3 | Job commands, recognized by a small anchored grammar BEFORE Claude (rule 1: |
| `jobs/manager.ts` (safety) | 743 | 19 | 4 | 7 | Jobs from the listener's and the CLI's side (docs/ADR-004): |
| `jobs/router.ts` (safety) | 267 | 9 | 2 | 6 | Job commands in `stephen listen`, before Claude (Assistant `jobs` option), like timers. |
| `jobs/runner.ts` (safety) | 388 | 9 | 3 | 3 | The job supervisor: |
| `jobs/spec.ts` (safety) | 315 | 12 | 7 | 10 | A background job, as pure data (docs/ADR-004-jobs-while-away.md "Exact launch"): |
| `jobs/state.ts` (safety) | 287 | 8 | 8 | 15 | The job registry: |

### src/lib/

Shared helpers: private files and sockets, processes, Claude env. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `lib/claude-env.ts` | 105 | 4 | 6 | 1 |  |
| `lib/claude-failure.ts` | 56 | 3 | 4 | 2 | Why a Claude Code run failed, in plain words (R5), shared by the voice runners and background jobs. |
| `lib/claude-stream.ts` | 50 | 2 | 2 | 1 | Claude Code `--output-format stream-json` lines → the few events Stephen reads (jobs, the phone lock-down check). |
| `lib/command-id.ts` | 68 | 3 | 9 | 4 | The command id file (plan A2, issue #43): |
| `lib/errors.ts` | 5 | 1 | 7 | 1 | The base class of every configuration error (HistoryConfigError, VoiceConfigError, AccountsConfigError, …): |
| `lib/fs.ts` (safety) | 177 | 6 | 29 | 7 | Private files and folders: |
| `lib/http-body.ts` | 34 | 1 | 2 | 1 | Reading an HTTP response body with a byte cap (account clients, the media search). |
| `lib/keychain.ts` (safety) | 68 | 1 | 6 | 3 | macOS Keychain READS (generic passwords) and the argv-only process runner they use. |
| `lib/levenshtein.ts` | 17 | 1 | 4 | 0 | Edit distance (insert, delete, replace). |
| `lib/other-users.ts` | 49 | 2 | 3 | 1 | B5: |
| `lib/owner-only.ts` (safety) | 90 | 7 | 3 | 2 | Owner-only folders under Stephen's home: |
| `lib/private-socket.ts` (safety) | 110 | 1 | 4 | 0 | A same-user-only Unix socket (app.sock, phone.sock): |
| `lib/process.ts` | 145 | 10 | 19 | 11 | Process helpers shared by the drivers, memory (lock files), the voice Claude, jobs and the self-test. |
| `lib/repo.ts` | 5 | 1 | 5 | 1 |  |
| `lib/saved-output.ts` (safety) | 59 | 2 | 2 | 1 | Saved page text (#705): |
| `lib/secret-fields.ts` (safety) | 144 | 1 | 3 | 3 | ONE definition of "secret field" and "payment frame", shared by the safety gate (which refuses to type into them) and the page engine (which |
| `lib/step-timer.ts` | 41 | 1 | 8 | 1 | Step timings for ROADMAP P6 ("measure each step, then cut round trips"). |
| `lib/version.ts` | 11 | 1 | 2 | 0 |  |
| `lib/zone.ts` | 44 | 1 | 4 | 0 | IANA time-zone arithmetic with only Intl (no library): |

### src/memory/

Memory store, proposals, the "remember" grammar. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `memory/cli.ts` (safety) | 130 | 1 | 1 | 1 | `stephen memory list / add "<text>" / forget <id> / clear` (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 10). |
| `memory/config.ts` (safety) | 45 | 3 | 4 | 4 | The `memory` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 9). |
| `memory/intent.ts` (safety) | 303 | 15 | 4 | 1 | Memory commands, recognized by fixed patterns BEFORE anything reaches Claude (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 4 and 12.3). |
| `memory/proposals.ts` (safety) | 114 | 2 | 4 | 5 | Memory proposals: |
| `memory/store.ts` (safety) | 418 | 6 | 13 | 13 | Things the user asked Stephen to remember: |

### src/page/

In-page code for snapshots, refs, clicks and typing.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `page/format.ts` | 380 | 3 | 3 | 1 | Pure helpers of the page engine (no browser): |
| `page/frames.ts` | 339 | 4 | 1 | 4 | Node-side bridge to the in-page runtime: |
| `page/index.ts` | 1292 | 11 | 3 | 7 | Page engine: |
| `page/page-error.ts` | 25 | 2 | 2 | 0 | Errors that carry page-supplied text (review #2 finding 8). |
| `page/png.ts` | 317 | 1 | 1 | 2 | Minimal PNG decode → area-average downscale → encode, in pure Node (zlib only). |
| `page/runtime.ts` | 2223 | 5 | 3 | 0 | The in-page runtime of the page engine. |

### src/phone/

Phone link through Claude Code remote control.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `phone/bridge.ts` | 107 | 3 | 1 | 1 | `stephen phone-bridge`: |
| `phone/cli.ts` | 155 | 4 | 2 | 2 | `stephen phone on / off / status / setup / check` (docs/ADR-005). |
| `phone/server.ts` | 195 | 4 | 2 | 2 | `<home>/run/phone.sock`: |
| `phone/setup.ts` | 252 | 7 | 5 | 7 | The phone folder (docs/ADR-005): |

### src/replay/

Opt-in F5 recordings. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `replay/recorder.ts` (safety) | 590 | 10 | 2 | 6 | Replay recorder (item 4, A6a, issue #48): |

### src/safety/

Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `safety/app-confirm.ts` (safety) | 99 | 3 | 2 | 1 | Ask box confirmations (UI-PLAN v3.1 section 5, "Needs your OK"): |
| `safety/audit.ts` (safety) | 281 | 7 | 5 | 5 | Append-only JSONL audit log (mode 0600), rotated at 5 MB keeping 3 old files: |
| `safety/classify.ts` (safety) | 387 | 6 | 5 | 4 | Deterministic element / action classification. |
| `safety/confirm.ts` (safety) | 481 | 7 | 5 | 2 | Human confirmation. |
| `safety/domains.ts` (safety) | 455 | 4 | 9 | 4 | Host / URL normalization and domain-list matching for the safety gate. |
| `safety/egress.ts` (safety) | 421 | 5 | 4 | 4 | Cross-site taint and outbound-URL analysis (review finding #1). |
| `safety/gate.ts` (safety) | 445 | 13 | 3 | 17 | SafetyGate: |
| `safety/index.ts` (safety) | 85 | 12 | 11 | 8 | Safety layer entry point, owned by worktree wt-safety. |
| `safety/policy.ts` (safety) | 652 | 8 | 8 | 12 | The policy engine: |
| `safety/remembered.ts` (safety) | 237 | 8 | 5 | 5 | Always allow (#547, docs/design/ALWAYS-ALLOW.md): |
| `safety/said-address.ts` (safety) | 87 | 1 | 4 | 1 | Local addresses the owner said in a command (#713, docs/design/LOCAL-ADDRESSES.md). |
| `safety/session-state.ts` (safety) | 157 | 4 | 4 | 7 | `serve --session-state <file>`: |
| `safety/text.ts` (safety) | 193 | 5 | 31 | 4 | Display-safe text helpers shared by policy messages, prompts and audit entries. |

### src/selftest/

Browser self-test against a local page.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `selftest/checks.ts` | 438 | 5 | 2 | 3 | The scripted selftest sequence (checks 1, 15; 16 = disconnect & clean up is run by the orchestrator). |
| `selftest/fixtures.ts` | 199 | 2 | 1 | 2 | Fixture pages for `stephen selftest`, served from this process on 127.0.0.1 only. |
| `selftest/index.ts` | 563 | 5 | 1 | 2 | `stephen selftest`, proves on the user's machine that each browser works end to end, safely: |
| `selftest/session.ts` | 263 | 4 | 1 | 1 | The real selftest session: |

### src/server/

The MCP tool server and its browser tools. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `server/connect.ts` (safety) | 72 | 6 | 1 | 2 | Who may choose a browser's profile mode. |
| `server/dialogs.ts` (safety) | 95 | 1 | 1 | 0 |  |
| `server/hub.ts` (safety) | 862 | 25 | 10 | 7 |  |
| `server/index.ts` (safety) | 111 | 8 | 8 | 15 |  |
| `server/instance.ts` (safety) | 164 | 1 | 8 | 8 | `serve --instance <id>`: |
| `server/instructions.ts` (safety) | 19 | 2 | 2 | 0 | Server-level instructions sent to the model at initialize. |
| `server/locks.ts` (safety) | 162 | 1 | 1 | 1 | Per-tab concurrency control. |
| `server/registry.ts` (safety) | 75 | 1 | 2 | 1 | One gated registry for MCP tools (docs/ADR-020-one-gated-tool-registry.md, NFR section 1). |
| `server/tab-reuse.ts` (safety) | 312 | 6 | 3 | 1 | Tab reuse: |
| `server/tool-log.ts` (safety) | 195 | 3 | 7 | 10 | `stephen serve --tool-log <file>`: |
| `server/tools.ts` (safety) | 1268 | 39 | 2 | 1 |  |
| `server/util.ts` (safety) | 246 | 3 | 10 | 3 |  |

### src/telemetry/

Latency records, incidents, `stephen latency`, `stephen report`.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `telemetry/cli.ts` | 421 | 13 | 2 | 2 | `stephen latency [--days 1/7/30] [--json]` (plan A2, issue #43): |
| `telemetry/incident-bot.ts` | 112 | 2 | 2 | 2 | The incident workflow's two strict checks (docs/ADR-017-incident-autowake.md). |
| `telemetry/incident-ladder.ts` | 293 | 9 | 1 | 3 | The incident on-call ladder's rules as pure functions (docs/INCIDENT-LADDER.md, docs/ADR-017-incident-autowake.md). |
| `telemetry/incidents.ts` | 236 | 6 | 7 | 9 | Incident log, phase 1 of the incident loop (docs/NFR-STEPHEN.md section 9): |
| `telemetry/latency.ts` | 374 | 15 | 6 | 10 | Latency monitor (docs/research/PRODUCT-PLAN-2026-11.md A2): |
| `telemetry/report.ts` | 169 | 4 | 2 | 3 | `stephen report [--last N]` (phase 1 of the incident loop, docs/NFR-STEPHEN.md section 9): |

### src/timers/

Timers and reminders. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `timers/intent.ts` (safety) | 267 | 2 | 1 | 1 | Timers and reminders by voice, recognized by a fixed grammar BEFORE Claude (like memory, docs/PLAN-1.9 §4): |
| `timers/notify.ts` (safety) | 30 | 2 | 1 | 1 | A macOS notification for a fired timer/reminder or a finished job. |
| `timers/router.ts` (safety) | 167 | 4 | 1 | 3 | Turns a recognized timer/reminder command into a store change and a short spoken reply, and fired items into the alert line Stephen says. |
| `timers/store.ts` (safety) | 187 | 5 | 3 | 6 | Timers and reminders: |

### src/voice/

Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `voice/announce.ts` (safety) | 147 | 3 | 3 | 5 | `announce {text}`: |
| `voice/args.ts` | 99 | 4 | 1 | 1 | `stephen listen` options. |
| `voice/assistant.ts` | 501 | 32 | 9 | 30 | One command end to end after transcription: |
| `voice/audio.ts` | 176 | 2 | 2 | 7 |  |
| `voice/claude.ts` | 833 | 52 | 10 | 37 | Runs Claude Code headless (`claude -p`) with ONLY Stephen's MCP server and NO built-in tools. |
| `voice/command-log.ts` | 206 | 15 | 1 | 8 | Command history for `stephen listen` (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 5): |
| `voice/config.ts` | 268 | 16 | 14 | 19 |  |
| `voice/conversation.ts` | 579 | 14 | 2 | 14 | Follow-up conversations: |
| `voice/daily-limit.ts` | 112 | 1 | 2 | 3 | Daily cost limit (docs/NFR-STEPHEN.md section 6, Cris 2026-11-23). |
| `voice/engine.ts` | 338 | 2 | 2 | 7 | Thin adapters over sherpa-onnx-node (keyword spotter, Silero VAD, offline recognizer). |
| `voice/grammar/classify.ts` | 158 | 5 | 4 | 2 | Command-grammar classifier, SHADOW MODE (docs/research/PRODUCT-PLAN-2026-11.md 2.5 and 7.0 E6, PLAN-REVIEW 3.5). |
| `voice/grammar/sites.ts` | 23 | 1 | 1 | 1 | Code-owned site list for the command-grammar classifier (src/voice/grammar/classify.ts). |
| `voice/helper-link.ts` | 214 | 6 | 3 | 10 | The listener's view of "Stephen Helper" (the Swift menu-bar agent, track A). |
| `voice/index.ts` | 1180 | 69 | 1 | 14 | "Hey Stephen" voice listener: |
| `voice/job-rows.ts` | 53 | 3 | 1 | 2 | Job state → the rows of the Stephen window's Jobs tab (app.sock `jobs.list` / `jobs.stop`). |
| `voice/keywords.ts` | 355 | 2 | 2 | 1 | Keyword-file generation for the sherpa-onnx open-vocabulary keyword spotter. |
| `voice/leftover-serves.ts` | 62 | 2 | 1 | 1 | No command runs twice after a crash (docs/design/LISTENER-RESTART.md): |
| `voice/listen-lock.ts` | 85 | 3 | 1 | 1 | One listener per home: |
| `voice/listener.ts` | 933 | 25 | 1 | 8 | The listening loop: |
| `voice/media-command.ts` | 89 | 4 | 2 | 1 | Wake word while sound plays (issue #205): |
| `voice/memory-router.ts` | 175 | 5 | 2 | 7 | Memory commands handled before Claude (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 4 and 12.3). |
| `voice/models.ts` | 347 | 6 | 4 | 10 |  |
| `voice/names.ts` | 122 | 6 | 2 | 1 | Names in transcription (P7). |
| `voice/speech.ts` | 73 | 2 | 10 | 3 | Spoken replies (macOS `say`) and chimes (`afplay`). |
| `voice/talk.ts` | 93 | 1 | 6 | 2 | "How Stephen talks" (Settings, UI-PLAN section 8): |
| `voice/transcript.ts` | 175 | 5 | 5 | 2 | Transcript clean-up: |
| `voice/transcripts.ts` | 97 | 2 | 3 | 2 | Claude Code's own session transcripts (review 5, R5-1). |
| `voice/tts/config.ts` | 128 | 3 | 6 | 3 | Voice-output settings: |
| `voice/tts/doctor.ts` | 104 | 1 | 1 | 1 | The "Voice output" lines of `stephen doctor` (and `doctor --network` for the ElevenLabs account checks). |
| `voice/tts/elevenlabs.ts` | 175 | 2 | 2 | 0 | ElevenLabs cloud voice: |
| `voice/tts/index.ts` | 276 | 11 | 3 | 4 | Voice output. |
| `voice/tts/keys.ts` | 91 | 5 | 4 | 1 | ElevenLabs API key lookup (Keychain → $ELEVENLABS_API_KEY → voice.elevenlabs.apiKeyFile). |
| `voice/tts/kokoro.ts` | 163 | 3 | 3 | 3 | Kokoro: |
| `voice/tts/player.ts` | 138 | 2 | 4 | 4 | Shared pieces of the TTS providers: |
| `voice/tts/redact.ts` | 16 | 1 | 5 | 1 | API keys never appear in output: |
| `voice/tts/say.ts` | 41 | 2 | 1 | 0 | macOS `say` as a chain provider (text on stdin; failures reported). |
| `voice/tts/setup.ts` | 56 | 1 | 1 | 1 | `stephen voice-setup --tts kokoro`: |
| `voice/tts/types.ts` | 10 | 2 | 4 | 0 | Text-to-speech providers (FROZEN contract for phase 1.5, see docs/HANDOVER.md). |
| `voice/warm-claude.ts` | 566 | 17 | 3 | 6 | Phase 3 (docs/ADR-003-long-lived-claude.md): |
| `voice/wav.ts` | 121 | 1 | 5 | 6 | Minimal WAV (RIFF) reading/writing for 16 kHz mono float pipelines. |

### helper/ (Swift)

Swift has one module, so there is no import graph here. Tests: `test/helper/` (TypeScript mirrors and
`test/helper/swift/`).

| File | Lines | Commits | Last 30 days | Safety |
|---|---|---|---|---|
| `helper/ActivityPage.swift` | 277 | 10 | 10 |  |
| `helper/AppClient.swift` | 1169 | 76 | 55 |  |
| `helper/AppConfirm.swift` | 38 | 2 | 2 | yes |
| `helper/AppConnection.swift` | 163 | 1 | 1 |  |
| `helper/AppProtocol.swift` | 752 | 20 | 20 | yes |
| `helper/AppWindow.swift` | 196 | 22 | 12 |  |
| `helper/AppearanceSettings.swift` | 133 | 10 | 9 |  |
| `helper/AskBox.swift` | 505 | 40 | 25 | yes |
| `helper/Components/ChatThread.swift` | 408 | 33 | 29 | yes |
| `helper/Components/Controls.swift` | 220 | 20 | 18 |  |
| `helper/Components/Lists.swift` | 177 | 7 | 6 |  |
| `helper/Components/Sidebar.swift` | 111 | 8 | 6 |  |
| `helper/ConversationsPage.swift` | 330 | 27 | 26 |  |
| `helper/Core.swift` | 1031 | 11 | 7 | yes |
| `helper/HomeView.swift` | 148 | 30 | 25 |  |
| `helper/JobsPage.swift` | 241 | 21 | 20 |  |
| `helper/MainWindow.swift` | 504 | 41 | 34 |  |
| `helper/MemoryPage.swift` | 562 | 21 | 20 |  |
| `helper/OnboardingSheet.swift` | 308 | 11 | 11 |  |
| `helper/Palette.swift` | 225 | 5 | 5 |  |
| `helper/SettingsPage.swift` | 746 | 25 | 21 |  |
| `helper/StephenControl.swift` | 731 | 22 | 22 |  |
| `helper/Theme.swift` | 318 | 23 | 19 |  |
| `helper/main.swift` | 669 | 27 | 19 |  |
