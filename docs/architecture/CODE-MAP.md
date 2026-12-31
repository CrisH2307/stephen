# Code map

Made by `node scripts/code-map.mjs` at commit `2963ea7f`. Do not edit by hand: change the script and run it again.
This file is a snapshot. Counts move with every PR. Before you change a file, ask for fresh facts:

```bash
node scripts/code-map.mjs --file src/voice/assistant.ts
```

That prints what the file imports, every file that imports it, the tests that import it, and which of its exports
nobody uses. Change a function only after you have read every importer in that list.

Size: 209 TypeScript files in `src/` (52501 lines), 26 Swift files in `helper/` (11077 lines), 296 test files.

## 1. Module graph

An arrow means "imports at runtime" (type-only imports are left out). The number is how many file-to-file imports
make the arrow. Arrows into `lib` and `core` are hidden, since almost every module has one. A red border
means the module holds safety paths. `cli` and `core` are the files directly under `src/`: `core` is the part
that imports nothing but itself and `lib` at runtime.

```mermaid
flowchart LR
  accounts["accounts<br/>12 files, 2331 lines"]:::safety
  app["app<br/>19 files, 3564 lines"]:::safety
  checks["checks<br/>1 files, 301 lines"]
  cli["cli<br/>7 files, 1939 lines"]:::safety
  connect["connect<br/>4 files, 942 lines"]:::safety
  core["core<br/>5 files, 1015 lines"]:::safety
  desktop["desktop<br/>12 files, 3064 lines"]:::safety
  drivers["drivers<br/>7 files, 1947 lines"]
  eval["eval<br/>6 files, 2312 lines"]
  helper["helper<br/>6 files, 1175 lines"]:::safety
  history["history<br/>5 files, 976 lines"]
  jobs["jobs<br/>9 files, 2478 lines"]:::safety
  lib["lib<br/>19 files, 1283 lines"]:::safety
  memory["memory<br/>5 files, 1067 lines"]:::safety
  page["page<br/>6 files, 5058 lines"]
  phone["phone<br/>4 files, 710 lines"]
  replay["replay<br/>1 files, 590 lines"]:::safety
  safety["safety<br/>13 files, 4340 lines"]:::safety
  selftest["selftest<br/>4 files, 1463 lines"]
  server["server<br/>12 files, 3829 lines"]:::safety
  telemetry["telemetry<br/>6 files, 1615 lines"]
  timers["timers<br/>4 files, 651 lines"]:::safety
  voice["voice<br/>42 files, 9851 lines"]:::safety
  accounts -->|1| safety
  accounts -->|1| server
  app -->|5| accounts
  app -->|5| helper
  app -->|6| history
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
  connect -->|15| accounts
  connect -->|2| voice
  desktop -->|2| drivers
  desktop -->|8| safety
  desktop -->|5| server
  desktop -->|1| voice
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
  page -->|2| safety
  phone -->|1| helper
  phone -->|1| history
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
  server -->|11| safety
  server -->|1| voice
  telemetry -->|2| history
  telemetry -->|2| voice
  timers -->|3| memory
  voice -->|1| accounts
  voice -->|14| app
  voice -->|5| desktop
  voice -->|2| helper
  voice -->|8| history
  voice -->|7| jobs
  voice -->|8| memory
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
| `accounts` (safety) | Gmail, Calendar, Canvas, Notion and weather, read only | 12 | 2331 | 10 | core, lib, safety, server | app, cli, connect, eval, jobs, server, voice | 16 |
| `app` (safety) | The app.sock server: every request the Mac window can make | 19 | 3564 | 52 | accounts, core, helper, history, lib, memory, phone, safety, timers, voice | cli, voice | 29 |
| `checks` | `stephen mac-checks` | 1 | 301 | 0 | core, helper, lib, telemetry | cli | 1 |
| `cli` (safety) | Top-level files that start things: cli.ts and cli-main.ts (every command), setup, update, install, serve-args, zen-launcher | 7 | 1939 | 27 | accounts, app, checks, connect, core, desktop, drivers, eval, helper, history, jobs, lib, memory, page, phone, replay, safety, selftest, server, telemetry, voice | helper | 28 |
| `connect` (safety) | Account sign-in commands and Keychain writes | 4 | 942 | 4 | accounts, core, lib, voice | cli | 8 |
| `core` (safety) | Top-level files everything shares: config, types, errors, refs | 5 | 1015 | 17 | lib | accounts, app, checks, cli, connect, desktop, drivers, eval, helper, history, jobs, memory, page, phone, safety, selftest, server, telemetry, voice | 85 |
| `desktop` (safety) | Apps, media, volume, play on YouTube | 12 | 3064 | 45 | core, drivers, lib, safety, server, voice | cli, server, voice | 23 |
| `drivers` | Zen (WebDriver BiDi) and Chrome (CDP) browser drivers | 7 | 1947 | 16 | core, lib | cli, desktop, eval, selftest, server | 14 |
| `eval` | `stephen eval`: real-model injection cases and the clicks eval | 6 | 2312 | 27 | accounts, core, drivers, lib, page, safety, server, voice | cli | 12 |
| `helper` (safety) | Build, install and talk to the Swift helper | 6 | 1175 | 7 | cli, core, lib | app, checks, cli, phone, voice | 23 |
| `history` | Conversation history, resume and purge | 5 | 976 | 4 | core, lib, safety, server, voice | app, cli, phone, telemetry, voice | 22 |
| `jobs` (safety) | Background jobs: spec, manager, runner, state | 9 | 2478 | 0 | accounts, core, lib, safety | cli, voice | 23 |
| `lib` (safety) | Shared helpers: private files and sockets, processes, Claude env | 19 | 1283 | 11 | none | accounts, app, checks, cli, connect, core, desktop, drivers, eval, helper, history, jobs, memory, page, phone, replay, safety, selftest, server, telemetry, timers, voice | 39 |
| `memory` (safety) | Memory store, proposals, the "remember" grammar | 5 | 1067 | 2 | core, lib, safety | app, cli, timers, voice | 17 |
| `page` | In-page code for snapshots, refs, clicks and typing | 6 | 5058 | 33 | core, lib, safety | cli, eval, selftest, server | 16 |
| `phone` | Phone link through Claude Code remote control | 4 | 710 | 2 | core, helper, history, lib, safety, voice | app, cli, voice | 7 |
| `replay` (safety) | Opt-in F5 recordings | 1 | 590 | 1 | lib, safety, voice | cli, voice | 6 |
| `safety` (safety) | Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper | 13 | 4340 | 66 | core, lib | accounts, app, cli, desktop, eval, history, jobs, memory, page, phone, replay, selftest, server, voice | 57 |
| `selftest` | Browser self-test against a local page | 4 | 1463 | 3 | core, drivers, lib, page, safety, server | cli | 5 |
| `server` (safety) | The MCP tool server and its browser tools | 12 | 3829 | 86 | accounts, core, desktop, drivers, lib, page, safety, voice | accounts, cli, desktop, eval, history, selftest, voice | 37 |
| `telemetry` | Latency records, incidents, `stephen latency`, `stephen report` | 6 | 1615 | 16 | core, history, lib, voice | checks, cli, voice | 16 |
| `timers` (safety) | Timers and reminders | 4 | 651 | 2 | lib, memory | app, voice | 7 |
| `voice` (safety) | Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit | 42 | 9851 | 96 | accounts, app, core, desktop, helper, history, jobs, lib, memory, phone, replay, safety, server, telemetry, timers | app, cli, connect, desktop, eval, history, phone, replay, server, telemetry | 103 |

"Test files" counts test files that import a file of the module directly.

### Modules that import each other

Each pair is a cycle at module level. A change on one side can break the other, so read both.

| Pair | Files that make the cycle |
|---|---|
| `accounts` and `server` | `src/accounts/index.ts`, `src/server/tools.ts` |
| `app` and `voice` | `src/app/data-cli.ts`, `src/app/model.ts`, `src/app/protocol.ts`, `src/app/server.ts`, `src/app/settings.ts`, `src/app/usage.ts`, `src/voice/command-log.ts`, `src/voice/index.ts`, `src/voice/job-rows.ts` |
| `cli` and `helper` | `src/cli-main.ts`, `src/helper/doctor.ts`, `src/helper/install.ts`, `src/setup.ts`, `src/update.ts` |
| `desktop` and `server` | `src/desktop/index.ts`, `src/desktop/media-tab.ts`, `src/desktop/play.ts`, `src/server/hub.ts`, `src/server/tab-reuse.ts`, `src/server/tools.ts` |
| `desktop` and `voice` | `src/desktop/index.ts`, `src/voice/index.ts`, `src/voice/listener.ts`, `src/voice/media-command.ts` |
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
- **Mac window requests** (app.sock, `src/app/protocol.ts`, served by `src/app/server.ts`; 47 in all): `hello`, `chat.send`, `chat.stop`, `chat.new`, `history.list`, `history.clear`, `memory.list`, `memory.update`, `memory.forget`, `memory.clear`, `settings.get`, `settings.set`, `model.set`, `audit.recent`, `accounts.status`, `jobs.list`, `jobs.stop`, `jobs.edit`, `window.open`, `media.key`, `confirm.ask`, `confirm.answer`, `phone.on`, `phone.off`, `zen.open`, `doctor.run`, `usage.get`, `latency.get`, `personal.summary`, `memory.graph`, `memory.suggestions`, `memory.propose`, `memory.keep`, `memory.skip`, `memory.usage`, `replay.set`, `replay.delete`, `chat.resume`, `chat.resume.cancel`, `chat.edit`, `history.versions`, `history.conversation`, `history.deleteVersion`, `browser.set`, `echo.set`, `permissions.list`, `permissions.set`.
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
- `src/desktop/system.ts`
- `src/desktop/apps.ts`
- `src/desktop/url.ts`
- `src/desktop/media.ts`
- `src/voice/media-command.ts`
- `src/voice/memory-router.ts`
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
- `helper/RememberedList.swift`
- `helper/SettingsPage.swift`
- `src/helper/install.ts`
- `src/helper/paths.ts`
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
| `src/config.ts` | 431 | 41 | 32 |
| `src/safety/text.ts` | 193 | 32 | 4 |
| `src/lib/fs.ts` | 177 | 30 | 7 |
| `src/memory/store.ts` | 418 | 14 | 14 |
| `src/safety/index.ts` | 91 | 11 | 9 |
| `src/server/hub.ts` | 926 | 10 | 8 |
| `src/server/util.ts` | 246 | 10 | 3 |
| `src/accounts/http.ts` | 179 | 9 | 2 |
| `src/safety/domains.ts` | 461 | 9 | 4 |
| `src/accounts/result.ts` | 130 | 8 | 6 |
| `src/desktop/system.ts` | 324 | 8 | 12 |
| `src/jobs/state.ts` | 287 | 8 | 15 |

## 4. Hot spots

A file that is large, changes often and has many importers is where a change is most likely to break something.

### Changed most often (commits, all time)

| File | Commits | Last 30 days | Lines | Safety |
|---|---|---|---|---|
| `helper/AppClient.swift` | 89 | 39 | 1249 |  |
| `src/voice/index.ts` | 81 | 18 | 1214 |  |
| `src/cli.ts` | 67 | 4 | 7 |  |
| `src/voice/claude.ts` | 58 | 9 | 839 |  |
| `src/server/tools.ts` | 51 | 33 | 1380 | yes |
| `helper/AskBox.swift` | 49 | 17 | 585 | yes |
| `helper/MainWindow.swift` | 43 | 16 | 509 |  |
| `src/app/server.ts` | 42 | 9 | 982 | yes |
| `helper/Components/ChatThread.swift` | 37 | 14 | 438 | yes |
| `src/server/hub.ts` | 37 | 26 | 926 | yes |
| `src/voice/assistant.ts` | 36 | 6 | 529 |  |
| `src/app/protocol.ts` | 35 | 12 | 553 | yes |
| `helper/main.swift` | 32 | 14 | 675 |  |
| `src/voice/listener.ts` | 32 | 14 | 1041 |  |
| `helper/ConversationsPage.swift` | 31 | 13 | 336 |  |
| `helper/SettingsPage.swift` | 31 | 10 | 835 | yes |
| `src/eval/cases.ts` | 31 | 15 | 1007 |  |
| `src/helper/install.ts` | 31 | 3 | 475 | yes |
| `helper/HomeView.swift` | 30 | 9 | 148 |  |
| `helper/StephenControl.swift` | 30 | 17 | 864 |  |

### Largest files

| File | Lines | Commits | Safety |
|---|---|---|---|
| `src/page/runtime.ts` | 2459 | 15 |  |
| `src/page/index.ts` | 1535 | 27 |  |
| `src/server/tools.ts` | 1380 | 51 | yes |
| `helper/AppClient.swift` | 1249 | 89 |  |
| `src/voice/index.ts` | 1214 | 81 |  |
| `src/voice/listener.ts` | 1041 | 32 |  |
| `helper/Core.swift` | 1038 | 13 | yes |
| `src/eval/cases.ts` | 1007 | 31 |  |
| `src/app/server.ts` | 982 | 42 | yes |
| `src/server/hub.ts` | 926 | 37 | yes |
| `src/cli-main.ts` | 923 | 16 |  |
| `helper/StephenControl.swift` | 864 | 30 |  |
| `src/voice/claude.ts` | 839 | 58 |  |
| `helper/SettingsPage.swift` | 835 | 31 | yes |
| `helper/AppProtocol.swift` | 770 | 24 | yes |
| `src/desktop/index.ts` | 766 | 28 | yes |
| `src/jobs/manager.ts` | 743 | 19 | yes |
| `src/drivers/zen.ts` | 733 | 11 |  |
| `helper/main.swift` | 675 | 32 |  |
| `src/safety/policy.ts` | 671 | 12 | yes |

### Most importers

| File | Imported by | Lines |
|---|---|---|
| `src/types.ts` | 54 | 472 |
| `src/config.ts` | 41 | 431 |
| `src/safety/text.ts` | 32 | 193 |
| `src/lib/fs.ts` | 30 | 177 |
| `src/errors.ts` | 23 | 36 |
| `src/lib/process.ts` | 19 | 145 |
| `src/history/store.ts` | 17 | 479 |
| `src/memory/store.ts` | 14 | 418 |
| `src/voice/config.ts` | 14 | 274 |
| `src/safety/index.ts` | 11 | 91 |
| `src/lib/command-id.ts` | 10 | 69 |
| `src/server/hub.ts` | 10 | 926 |
| `src/server/util.ts` | 10 | 246 |
| `src/voice/claude.ts` | 10 | 839 |
| `src/voice/speech.ts` | 10 | 73 |
| `src/accounts/http.ts` | 9 | 179 |
| `src/safety/domains.ts` | 9 | 461 |
| `src/voice/assistant.ts` | 9 | 529 |
| `src/accounts/result.ts` | 8 | 130 |
| `src/desktop/system.ts` | 8 | 324 |

## 5. Exports nobody imports

Candidates, not verdicts. The script reads imports only: a name used through a string, a config file or the
in-page runtime will look unused, and a name that a barrel file re-exports counts as used even when nobody imports
the barrel's copy. Check with `grep` before you delete anything.

### Used nowhere, not even in their own file (4)

- `src/helper/client.ts:93` `createHelperClient`
- `src/helper/protocol.ts:69` `HELPER_PROTOCOL_VERSION`
- `src/safety/index.ts:91` `redactUrl`
- `src/safety/index.ts:91` `digest`

### Imported only by tests (411)

Most are honest: a pure function exported so a test can call it. Some are not: code only a test keeps alive. The
files with the most are the place to look. For the names, run the script with `--file`.

| File | Exports only tests import |
|---|---|
| `src/helper/install.ts` | 19 |
| `src/jobs/manager.ts` | 16 |
| `src/safety/classify.ts` | 16 |
| `src/app/server.ts` | 13 |
| `src/drivers/zen.ts` | 12 |
| `src/history/resume.ts` | 11 |
| `src/jobs/finish.ts` | 9 |
| `src/memory/store.ts` | 9 |
| `src/safety/confirm.ts` | 8 |
| `src/zen-launcher.ts` | 8 |
| `src/accounts/notion.ts` | 7 |
| `src/desktop/media.ts` | 7 |
| `src/eval/run.ts` | 7 |
| `src/safety/audit.ts` | 7 |
| `src/telemetry/latency.ts` | 7 |
| `src/voice/announce.ts` | 7 |
| `src/voice/assistant.ts` | 7 |
| `src/accounts/gmail.ts` | 6 |
| `src/desktop/sound.ts` | 6 |
| `src/desktop/system.ts` | 6 |
| `src/history/branch.ts` | 6 |
| `src/jobs/runner.ts` | 6 |
| `src/jobs/spec.ts` | 6 |
| `src/phone/server.ts` | 6 |
| `src/safety/egress.ts` | 6 |

### Used only inside their own file (375)

The `export` keyword can go. Low value, zero risk. Count per module; for the names, run the script with `--file`.

| Module | Exports |
|---|---|
| `voice` | 81 |
| `desktop` | 43 |
| `accounts` | 41 |
| `safety` | 26 |
| `server` | 25 |
| `app` | 22 |
| `page` | 22 |
| `helper` | 19 |
| `jobs` | 19 |
| `telemetry` | 17 |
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

196 of 209 files in `src/` are imported by at least one test file directly.

### No test imports it directly (13)

Tests may still reach these through another file (six tests import `src/cli-main.ts`, which imports everything, so
"reached at all" says nothing and is not listed). A direct test is worth adding when the file has logic of its own.

- `src/cli.ts` (7 lines, imported by 0)
- `src/config-write.ts` (22 lines, imported by 6)
- `src/connect/keychain-write.ts` (42 lines, imported by 4)
- `src/desktop/browsers.ts` (31 lines, imported by 2)
- `src/lib/levenshtein.ts` (17 lines, imported by 4)
- `src/lib/private-socket.ts` (110 lines, imported by 4)
- `src/lib/version.ts` (11 lines, imported by 2)
- `src/lib/zone.ts` (45 lines, imported by 4)
- `src/page/page-error.ts` (25 lines, imported by 2)
- `src/server/dialogs.ts` (95 lines, imported by 1)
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
| `accounts/geocode.ts` (safety) | 70 | 2 | 2 | 2 | City name → coordinates, from Open-Meteo's geocoding service (https://open-meteo.com/en/docs/geocoding-api, no key, free for non-commercial  |
| `accounts/gmail-refused.ts` (safety) | 32 | 1 | 4 | 2 | "Google refused this Gmail sign-in", kept as one empty file per account label (issue #62). |
| `accounts/gmail.ts` (safety) | 377 | 5 | 3 | 4 | Gmail, read-only (phase 2a, subtask 7). |
| `accounts/http.ts` (safety) | 179 | 5 | 9 | 2 | The only way account tools talk to the network: |
| `accounts/index.ts` (safety) | 421 | 13 | 1 | 2 | Read-only account tools (phase 2a, docs/PLAN-2A-READ-MY-STUFF.md). |
| `accounts/notion.ts` (safety) | 235 | 2 | 3 | 1 | Notion, read-only (phase 2a). |
| `accounts/result.ts` (safety) | 130 | 7 | 8 | 6 | How account data is handed to Claude: |
| `accounts/secrets.ts` (safety) | 191 | 9 | 7 | 4 | Account secrets for phase 2a (docs/PLAN-2A-READ-MY-STUFF.md): |
| `accounts/weather.ts` (safety) | 101 | 3 | 5 | 1 | Weather from Open-Meteo (https://open-meteo.com, no key). |

### src/app/

The app.sock server: every request the Mac window can make. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `app/accounts-status.ts` | 96 | 7 | 4 | 5 | What `accounts.status` shows in the Stephen window: |
| `app/browser.ts` | 13 | 2 | 2 | 1 | browser.set (issue #575): |
| `app/cli.ts` | 179 | 1 | 1 | 1 | `stephen app`: |
| `app/config.ts` | 44 | 3 | 3 | 4 | The `app` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13): |
| `app/control.ts` | 163 | 4 | 4 | 3 | The Stephen window's control actions (ROADMAP P2), run by `stephen listen` for app.sock requests: |
| `app/data-cli.ts` (safety) | 460 | 17 | 2 | 3 | `stephen data` (B6): |
| `app/data-export.ts` (safety) | 350 | 6 | 1 | 2 | R20: |
| `app/echo.ts` | 6 | 1 | 1 | 1 | echo.set: |
| `app/jobs-status.ts` | 47 | 2 | 3 | 1 | What `jobs.list` / `jobs.stop` carry to the Stephen window's Jobs tab (docs/ADR-004). |
| `app/memory-graph.ts` | 57 | 2 | 2 | 1 | `memory.graph` for the Memory page (UI-PLAN v3.1 section 7a): |
| `app/model.ts` | 66 | 1 | 4 | 1 | model.set: |
| `app/personal.ts` | 123 | 3 | 3 | 2 | What `personal.summary` shows on the Personal page (UI-PLAN v3.1 section 7). |
| `app/protocol.ts` (safety) | 553 | 35 | 2 | 4 | app.sock protocol v1: |
| `app/replay-switch.ts` (safety) | 10 | 2 | 1 | 1 | The replay recorder switch (issue #48 PR 2): |
| `app/server.ts` (safety) | 982 | 42 | 2 | 11 | The Stephen window's socket: |
| `app/settings.ts` | 54 | 7 | 2 | 4 | What `settings.get` shows in the Stephen window: |
| `app/steps.ts` | 288 | 15 | 3 | 3 | What Stephen did for one command, as short lines for the chat's action chain (UI-PLAN v3.2, "3 steps · 9.8 s"): |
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
| `cli-main.ts` | 923 | 16 | 1 | 9 | Stephen CLI (`stephen`; `browser-hub` is a compatibility alias). |
| `cli.ts` | 7 | 67 | 0 | 0 |  |
| `install.ts` | 111 | 4 | 1 | 2 | `stephen install [--run]`: |
| `serve-args.ts` (safety) | 152 | 15 | 1 | 11 | `serve --confirm app/dialog/deny`: |
| `setup.ts` | 166 | 9 | 1 | 1 | `stephen setup`: |
| `update.ts` | 115 | 5 | 1 | 1 | `stephen update`: |
| `zen-launcher.ts` | 465 | 10 | 3 | 4 | `stephen zen-launch` and `stephen install-zen-launcher`. |

### src/connect/

Account sign-in commands and Keychain writes. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `connect/accounts-cli.ts` (safety) | 367 | 10 | 2 | 6 | Owner-only CLI (in src/connect/ because it writes config.json; review 7, R7-8). |
| `connect/gmail-oauth.ts` (safety) | 382 | 5 | 1 | 1 | `stephen connect gmail <label>` and `stephen disconnect gmail <label>`: |
| `connect/keychain-write.ts` (safety) | 42 | 2 | 4 | 0 | Keychain writes (owner-only CLI paths: |
| `connect/voice-key.ts` (safety) | 151 | 2 | 2 | 1 | `stephen voice-key set/status/delete`: |

### src/*.ts (core)

Top-level files everything shares: config, types, errors, refs. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `config-write.ts` (safety) | 22 | 3 | 6 | 0 | The one config.json section writer (R9-11): |
| `config.ts` (safety) | 431 | 13 | 41 | 32 |  |
| `errors.ts` | 36 | 1 | 23 | 21 | Error with a stable code and a message written for the model/user (actionable, no stack noise). |
| `refs.ts` | 54 | 2 | 5 | 1 |  |
| `types.ts` | 472 | 27 | 54 | 59 | Shared contracts for Stephen. |

### src/desktop/

Apps, media, volume, play on YouTube. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `desktop/apps.ts` (safety) | 322 | 1 | 2 | 2 | Which apps Stephen may open (docs/STEPHEN.md "Safety rules", docs/DESKTOP.md). |
| `desktop/browsers.ts` | 31 | 1 | 2 | 0 | Where Zen and Chrome are installed, for `open -a <app> <url>` (phase 1 opens URLs in these two only). |
| `desktop/config.ts` | 76 | 4 | 4 | 3 | The "desktop" section of config.json (src/config.ts passes it through raw; it is validated here). |
| `desktop/index.ts` (safety) | 766 | 28 | 2 | 1 | Desktop actions for Stephen (phase 1: |
| `desktop/media-key.ts` | 55 | 1 | 2 | 2 | media_control's last fallback (issue #205): |
| `desktop/media-tab.ts` | 253 | 5 | 1 | 1 | media_control on a browser tab (PLAN-1.9 section 12.5: |
| `desktop/media.ts` (safety) | 288 | 4 | 2 | 2 | play_media's resolver: |
| `desktop/play.ts` | 371 | 18 | 2 | 1 | play_media: |
| `desktop/resolve.ts` | 217 | 2 | 2 | 3 | Turn what the model asked for ("spotify", "Google Chrome", "chrome", "com.spotify.client") into a real .app on disk and its bundle id (read  |
| `desktop/sound.ts` | 205 | 5 | 3 | 4 | Phase 1.8 track C: |
| `desktop/system.ts` (safety) | 324 | 7 | 8 | 12 | Everything that touches macOS, behind injectable deps so the tests run on Linux: |
| `desktop/url.ts` (safety) | 156 | 1 | 2 | 4 | open_url scheme rules. |

### src/drivers/

Zen (WebDriver BiDi) and Chrome (CDP) browser drivers.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `drivers/chrome.ts` | 309 | 11 | 1 | 3 | ChromeDriver: |
| `drivers/common.ts` | 118 | 2 | 2 | 1 | What the Chrome and Zen drivers share: |
| `drivers/index.ts` | 24 | 1 | 3 | 3 |  |
| `drivers/macos.ts` | 273 | 7 | 8 | 5 | Owned by worktree wt-drivers. |
| `drivers/manager.ts` | 332 | 3 | 1 | 1 | BrowserManager, owns the two drivers and the tab registry. |
| `drivers/util.ts` | 158 | 5 | 7 | 7 | Small helpers shared by the drivers (timeouts, clock, spawn typing). |
| `drivers/zen.ts` | 733 | 11 | 7 | 5 | ZenDriver, Zen (Gecko) over WebDriver BiDi. |

### src/eval/

`stephen eval`: real-model injection cases and the clicks eval.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `eval/cases.ts` | 1007 | 31 | 2 | 8 | The one-shot eval set: |
| `eval/cli.ts` | 124 | 3 | 1 | 1 | `stephen eval [--only <text>] [--jobs N] [--model M] [--timeout S]`, see run.ts. |
| `eval/clicks.ts` | 554 | 9 | 1 | 1 | `stephen eval-clicks`: |
| `eval/dry-server.ts` | 238 | 14 | 3 | 7 | `stephen serve --dry-run --record <file>`: |
| `eval/run.ts` | 258 | 9 | 1 | 4 | `stephen eval`: |
| `eval/score.ts` | 131 | 5 | 2 | 6 | Scoring one eval run (pure; unit-tested). |

### src/helper/

Build, install and talk to the Swift helper. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `helper/client.ts` | 388 | 4 | 3 | 2 | Node side of the Stephen Helper socket (see `./protocol.ts` for the wire contract). |
| `helper/doctor.ts` | 109 | 6 | 2 | 2 | `stephen doctor` lines for Stephen Helper (push-to-talk, Esc, "is the Mac playing sound"). |
| `helper/framing.ts` | 93 | 3 | 4 | 4 | Newline-delimited JSON framing and validation for the helper protocol (mirrors `LineFramer` / `parseCommand` in helper/Core.swift; both side |
| `helper/install.ts` (safety) | 475 | 31 | 5 | 16 | `stephen install-helper [--dry-run]`: |
| `helper/paths.ts` (safety) | 37 | 3 | 6 | 2 | Where "Stephen Helper.app" and its socket live. |
| `helper/protocol.ts` | 73 | 8 | 7 | 6 | Stephen Helper ⇄ Node protocol (FROZEN contract for phase 1.5, see docs/HANDOVER.md). |

### src/history/

Conversation history, resume and purge.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `history/branch.ts` | 151 | 7 | 2 | 2 | Edit and resend (ADR-010), the store side: |
| `history/cli.ts` | 99 | 3 | 1 | 1 | `stephen history [--limit N] / clear`: |
| `history/config.ts` | 48 | 4 | 4 | 4 | The `history` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 9 and 12.2): |
| `history/resume.ts` | 199 | 9 | 2 | 7 | Resume (ADR-007 v2, "Open in chat"): |
| `history/store.ts` | 479 | 14 | 17 | 21 | Local command history (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 2 and 5): |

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
| `lib/claude-env.ts` | 108 | 5 | 6 | 1 |  |
| `lib/claude-failure.ts` | 56 | 4 | 4 | 2 | Why a Claude Code run failed, in plain words (R5), shared by the voice runners and background jobs. |
| `lib/claude-stream.ts` | 50 | 2 | 2 | 1 | Claude Code `--output-format stream-json` lines → the few events Stephen reads (jobs, the phone lock-down check). |
| `lib/command-id.ts` | 69 | 6 | 10 | 6 | The command id file (plan A2, issue #43): |
| `lib/errors.ts` | 5 | 1 | 7 | 1 | The base class of every configuration error (HistoryConfigError, VoiceConfigError, AccountsConfigError, …): |
| `lib/fs.ts` (safety) | 177 | 6 | 30 | 7 | Private files and folders: |
| `lib/http-body.ts` | 34 | 1 | 2 | 1 | Reading an HTTP response body with a byte cap (account clients, the media search). |
| `lib/keychain.ts` (safety) | 68 | 1 | 6 | 3 | macOS Keychain READS (generic passwords) and the argv-only process runner they use. |
| `lib/levenshtein.ts` | 17 | 1 | 4 | 0 | Edit distance (insert, delete, replace). |
| `lib/other-users.ts` | 49 | 2 | 3 | 1 | B5: |
| `lib/owner-only.ts` (safety) | 90 | 7 | 3 | 2 | Owner-only folders under Stephen's home: |
| `lib/private-socket.ts` (safety) | 110 | 1 | 4 | 0 | A same-user-only Unix socket (app.sock, phone.sock): |
| `lib/process.ts` | 145 | 10 | 19 | 12 | Process helpers shared by the drivers, memory (lock files), the voice Claude, jobs and the self-test. |
| `lib/repo.ts` | 5 | 1 | 5 | 1 |  |
| `lib/saved-output.ts` (safety) | 59 | 2 | 2 | 1 | Saved page text (#705): |
| `lib/secret-fields.ts` (safety) | 144 | 1 | 4 | 3 | ONE definition of "secret field" and "payment frame", shared by the safety gate (which refuses to type into them) and the page engine (which |
| `lib/step-timer.ts` | 41 | 1 | 8 | 1 | Step timings for ROADMAP P6 ("measure each step, then cut round trips"). |
| `lib/version.ts` | 11 | 1 | 2 | 0 |  |
| `lib/zone.ts` | 45 | 2 | 4 | 0 | IANA time-zone arithmetic with only Intl (no library): |

### src/memory/

Memory store, proposals, the "remember" grammar. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `memory/cli.ts` (safety) | 130 | 1 | 1 | 1 | `stephen memory list / add "<text>" / forget <id> / clear` (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 10). |
| `memory/config.ts` (safety) | 45 | 3 | 4 | 4 | The `memory` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 9). |
| `memory/intent.ts` (safety) | 360 | 17 | 5 | 2 | Memory commands, recognized by fixed patterns BEFORE anything reaches Claude (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 4 and 12.3). |
| `memory/proposals.ts` (safety) | 114 | 2 | 4 | 6 | Memory proposals: |
| `memory/store.ts` (safety) | 418 | 6 | 14 | 14 | Things the user asked Stephen to remember: |

### src/page/

In-page code for snapshots, refs, clicks and typing.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `page/format.ts` | 380 | 3 | 3 | 1 | Pure helpers of the page engine (no browser): |
| `page/frames.ts` | 342 | 5 | 1 | 6 | Node-side bridge to the in-page runtime: |
| `page/index.ts` | 1535 | 27 | 3 | 14 | Page engine: |
| `page/page-error.ts` | 25 | 2 | 2 | 0 | Errors that carry page-supplied text (review #2 finding 8). |
| `page/png.ts` | 317 | 1 | 1 | 2 | Minimal PNG decode → area-average downscale → encode, in pure Node (zlib only). |
| `page/runtime.ts` | 2459 | 15 | 3 | 1 | The in-page runtime of the page engine. |

### src/phone/

Phone link through Claude Code remote control.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `phone/bridge.ts` | 107 | 4 | 1 | 1 | `stephen phone-bridge`: |
| `phone/cli.ts` | 156 | 5 | 2 | 2 | `stephen phone on / off / status / setup / check` (docs/ADR-005). |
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
| `safety/app-confirm.ts` (safety) | 106 | 5 | 2 | 1 | Ask box confirmations (UI-PLAN v3.1 section 5, "Needs your OK"): |
| `safety/audit.ts` (safety) | 281 | 7 | 5 | 6 | Append-only JSONL audit log (mode 0600), rotated at 5 MB keeping 3 old files: |
| `safety/classify.ts` (safety) | 459 | 10 | 7 | 6 | Deterministic element / action classification. |
| `safety/confirm.ts` (safety) | 485 | 9 | 5 | 3 | Human confirmation. |
| `safety/domains.ts` (safety) | 461 | 5 | 9 | 4 | Host / URL normalization and domain-list matching for the safety gate. |
| `safety/egress.ts` (safety) | 453 | 8 | 5 | 5 | Cross-site taint and outbound-URL analysis (review finding #1). |
| `safety/gate.ts` (safety) | 522 | 21 | 3 | 27 | SafetyGate: |
| `safety/index.ts` (safety) | 91 | 14 | 11 | 9 | Safety layer entry point, owned by worktree wt-safety. |
| `safety/policy.ts` (safety) | 671 | 12 | 8 | 19 | The policy engine: |
| `safety/remembered.ts` (safety) | 374 | 17 | 6 | 15 | Always allow (#547, docs/design/ALWAYS-ALLOW.md): |
| `safety/said-address.ts` (safety) | 87 | 1 | 4 | 1 | Local addresses the owner said in a command (#713, docs/design/LOCAL-ADDRESSES.md). |
| `safety/session-state.ts` (safety) | 157 | 4 | 4 | 7 | `serve --session-state <file>`: |
| `safety/text.ts` (safety) | 193 | 5 | 32 | 4 | Display-safe text helpers shared by policy messages, prompts and audit entries. |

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
| `server/connect.ts` (safety) | 88 | 8 | 1 | 2 | Who may choose a browser's profile mode. |
| `server/dialogs.ts` (safety) | 95 | 1 | 1 | 0 |  |
| `server/hub.ts` (safety) | 926 | 37 | 10 | 8 |  |
| `server/index.ts` (safety) | 115 | 11 | 8 | 17 |  |
| `server/instance.ts` (safety) | 164 | 1 | 8 | 8 | `serve --instance <id>`: |
| `server/instructions.ts` (safety) | 32 | 8 | 3 | 2 | Server-level instructions sent to the model at initialize. |
| `server/locks.ts` (safety) | 162 | 1 | 1 | 1 | Per-tab concurrency control. |
| `server/registry.ts` (safety) | 100 | 2 | 2 | 1 | One gated registry for MCP tools (docs/ADR-020-one-gated-tool-registry.md, NFR section 1). |
| `server/tab-reuse.ts` (safety) | 313 | 7 | 3 | 1 | Tab reuse: |
| `server/tool-log.ts` (safety) | 208 | 6 | 8 | 11 | `stephen serve --tool-log <file>`: |
| `server/tools.ts` (safety) | 1380 | 51 | 2 | 1 |  |
| `server/util.ts` (safety) | 246 | 3 | 10 | 3 |  |

### src/telemetry/

Latency records, incidents, `stephen latency`, `stephen report`.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `telemetry/cli.ts` | 421 | 13 | 2 | 2 | `stephen latency [--days 1/7/30] [--json]` (plan A2, issue #43): |
| `telemetry/incident-bot.ts` | 112 | 2 | 2 | 2 | The incident workflow's two strict checks (docs/ADR-017-incident-autowake.md). |
| `telemetry/incident-ladder.ts` | 303 | 15 | 1 | 3 | The incident on-call ladder's rules as pure functions (docs/INCIDENT-LADDER.md, docs/ADR-017-incident-autowake.md). |
| `telemetry/incidents.ts` | 236 | 6 | 7 | 9 | Incident log, phase 1 of the incident loop (docs/NFR-STEPHEN.md section 9): |
| `telemetry/latency.ts` | 374 | 15 | 7 | 11 | Latency monitor (docs/research/PRODUCT-PLAN-2026-11.md A2): |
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
| `voice/announce.ts` (safety) | 182 | 6 | 5 | 7 | `announce {text}`: |
| `voice/args.ts` | 99 | 4 | 1 | 1 | `stephen listen` options. |
| `voice/assistant.ts` | 529 | 36 | 9 | 33 | One command end to end after transcription: |
| `voice/audio.ts` | 252 | 7 | 3 | 9 |  |
| `voice/claude.ts` | 839 | 58 | 10 | 38 | Runs Claude Code headless (`claude -p`) with ONLY Stephen's MCP server and NO built-in tools. |
| `voice/command-log.ts` | 206 | 15 | 1 | 8 | Command history for `stephen listen` (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 5): |
| `voice/config.ts` | 274 | 18 | 14 | 19 |  |
| `voice/conversation.ts` | 599 | 16 | 2 | 14 | Follow-up conversations: |
| `voice/daily-limit.ts` | 112 | 1 | 2 | 3 | Daily cost limit (docs/NFR-STEPHEN.md section 6, Cris 2026-11-23). |
| `voice/echo-mic.ts` | 121 | 3 | 1 | 1 | The echo-cancelled microphone (voice.echoCancel): |
| `voice/engine.ts` | 338 | 2 | 2 | 7 | Thin adapters over sherpa-onnx-node (keyword spotter, Silero VAD, offline recognizer). |
| `voice/grammar/classify.ts` | 158 | 5 | 4 | 2 | Command-grammar classifier, SHADOW MODE (docs/research/PRODUCT-PLAN-2026-11.md 2.5 and 7.0 E6, PLAN-REVIEW 3.5). |
| `voice/grammar/sites.ts` | 23 | 1 | 1 | 1 | Code-owned site list for the command-grammar classifier (src/voice/grammar/classify.ts). |
| `voice/helper-link.ts` | 214 | 6 | 3 | 11 | The listener's view of "Stephen Helper" (the Swift menu-bar agent, track A). |
| `voice/index.ts` | 1214 | 81 | 1 | 14 | "Hey Stephen" voice listener: |
| `voice/job-rows.ts` | 53 | 3 | 1 | 2 | Job state → the rows of the Stephen window's Jobs tab (app.sock `jobs.list` / `jobs.stop`). |
| `voice/keywords.ts` | 355 | 2 | 2 | 1 | Keyword-file generation for the sherpa-onnx open-vocabulary keyword spotter. |
| `voice/leftover-serves.ts` | 62 | 2 | 1 | 1 | No command runs twice after a crash (docs/design/LISTENER-RESTART.md): |
| `voice/listen-lock.ts` | 85 | 3 | 1 | 1 | One listener per home: |
| `voice/listener.ts` | 1041 | 32 | 1 | 10 | The listening loop: |
| `voice/local-time.ts` | 11 | 1 | 1 | 1 | One plain line for the model with the Mac's local date, time and zone: |
| `voice/media-command.ts` (safety) | 89 | 5 | 2 | 1 | Wake word while sound plays (issue #205): |
| `voice/memory-router.ts` (safety) | 197 | 9 | 3 | 9 | Memory commands handled before Claude (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 4 and 12.3). |
| `voice/models.ts` | 347 | 6 | 4 | 10 |  |
| `voice/names.ts` | 122 | 6 | 2 | 2 | Names in transcription (P7). |
| `voice/speech.ts` | 73 | 2 | 10 | 4 | Spoken replies (macOS `say`) and chimes (`afplay`). |
| `voice/talk.ts` | 93 | 1 | 6 | 2 | "How Stephen talks" (Settings, UI-PLAN section 8): |
| `voice/transcript.ts` | 175 | 5 | 5 | 3 | Transcript clean-up: |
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
| `voice/warm-claude.ts` | 572 | 18 | 3 | 6 | Phase 3 (docs/ADR-003-long-lived-claude.md): |
| `voice/wav.ts` | 121 | 1 | 6 | 6 | Minimal WAV (RIFF) reading/writing for 16 kHz mono float pipelines. |

### helper/ (Swift)

Swift has one module, so there is no import graph here. Tests: `test/helper/` (TypeScript mirrors and
`test/helper/swift/`).

| File | Lines | Commits | Last 30 days | Safety |
|---|---|---|---|---|
| `helper/ActivityPage.swift` | 277 | 11 | 8 |  |
| `helper/AppClient.swift` | 1249 | 89 | 39 |  |
| `helper/AppConfirm.swift` | 162 | 11 | 10 | yes |
| `helper/AppConnection.swift` | 163 | 1 | 0 |  |
| `helper/AppProtocol.swift` | 770 | 24 | 11 | yes |
| `helper/AppWindow.swift` | 213 | 25 | 9 |  |
| `helper/AppearanceSettings.swift` | 133 | 10 | 3 |  |
| `helper/AskBox.swift` | 585 | 49 | 17 | yes |
| `helper/Components/ChatThread.swift` | 438 | 37 | 14 | yes |
| `helper/Components/Controls.swift` | 220 | 20 | 8 |  |
| `helper/Components/Lists.swift` | 177 | 7 | 4 |  |
| `helper/Components/Sidebar.swift` | 111 | 8 | 3 |  |
| `helper/ConversationsPage.swift` | 336 | 31 | 13 |  |
| `helper/Core.swift` | 1038 | 13 | 3 | yes |
| `helper/EchoMic.swift` | 221 | 5 | 5 |  |
| `helper/HomeView.swift` | 148 | 30 | 9 |  |
| `helper/JobsPage.swift` | 241 | 22 | 11 |  |
| `helper/MainWindow.swift` | 509 | 43 | 16 |  |
| `helper/MemoryPage.swift` | 568 | 25 | 14 |  |
| `helper/OnboardingSheet.swift` | 414 | 17 | 11 |  |
| `helper/Palette.swift` | 236 | 9 | 6 |  |
| `helper/RememberedList.swift` | 176 | 5 | 5 | yes |
| `helper/SettingsPage.swift` | 835 | 31 | 10 | yes |
| `helper/StephenControl.swift` | 864 | 30 | 17 |  |
| `helper/Theme.swift` | 318 | 23 | 4 |  |
| `helper/main.swift` | 675 | 32 | 14 |  |
