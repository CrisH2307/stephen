# Code map

Made by `node scripts/code-map.mjs` at commit `ed402cb`. Do not edit by hand: change the script and run it again.
This file is a snapshot. Counts move with every PR. Before you change a file, ask for fresh facts:

```bash
node scripts/code-map.mjs --file src/voice/assistant.ts
```

That prints what the file imports, every file that imports it, the tests that import it, and which of its exports
nobody uses. Change a function only after you have read every importer in that list.

Size: 197 TypeScript files in `src/` (48124 lines), 24 Swift files in `helper/` (9168 lines), 231 test files.

## 1. Module graph

An arrow means "imports at runtime" (type-only imports are left out). The number is how many file-to-file imports
make the arrow. Arrows into `lib` and `core` are hidden, since almost every module has one. A red border
means the module holds safety paths. `cli` and `core` are the files directly under `src/`: `core` is the part
that imports nothing but itself and `lib` at runtime.

```mermaid
flowchart LR
  accounts["accounts<br/>11 files, 2287 lines"]:::safety
  app["app<br/>17 files, 3028 lines"]:::safety
  checks["checks<br/>1 files, 301 lines"]
  cli["cli<br/>6 files, 1887 lines"]:::safety
  connect["connect<br/>4 files, 920 lines"]
  core["core<br/>5 files, 931 lines"]
  desktop["desktop<br/>12 files, 2921 lines"]:::safety
  drivers["drivers<br/>7 files, 1858 lines"]
  eval["eval<br/>6 files, 1854 lines"]
  helper["helper<br/>6 files, 1167 lines"]
  history["history<br/>5 files, 937 lines"]
  jobs["jobs<br/>9 files, 2478 lines"]:::safety
  lib["lib<br/>17 files, 1187 lines"]:::safety
  memory["memory<br/>5 files, 1010 lines"]:::safety
  page["page<br/>6 files, 4544 lines"]
  phone["phone<br/>4 files, 709 lines"]
  replay["replay<br/>1 files, 583 lines"]:::safety
  safety["safety<br/>11 files, 3425 lines"]:::safety
  selftest["selftest<br/>4 files, 1455 lines"]
  server["server<br/>11 files, 3367 lines"]:::safety
  telemetry["telemetry<br/>6 files, 1573 lines"]
  timers["timers<br/>4 files, 642 lines"]:::safety
  voice["voice<br/>39 files, 9060 lines"]:::safety
  accounts -->|1| safety
  accounts -->|1| server
  app -->|4| accounts
  app -->|5| helper
  app -->|5| history
  app -->|4| memory
  app -->|2| phone
  app -->|4| safety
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
  cli -->|4| helper
  cli -->|2| history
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
  server -->|2| desktop
  server -->|2| drivers
  server -->|7| safety
  server -->|1| voice
  telemetry -->|2| history
  telemetry -->|2| voice
  timers -->|3| memory
  voice -->|1| accounts
  voice -->|12| app
  voice -->|3| desktop
  voice -->|1| helper
  voice -->|7| history
  voice -->|7| jobs
  voice -->|7| memory
  voice -->|2| phone
  voice -->|1| replay
  voice -->|7| safety
  voice -->|8| server
  voice -->|3| telemetry
  voice -->|3| timers
  classDef safety stroke:#b00020,stroke-width:3px
```

| Module | Owns | Files | Lines | Commits, 30 days | Uses | Used by | Test files |
|---|---|---|---|---|---|---|---|
| `accounts` (safety) | Gmail, Calendar, Canvas, Notion and weather, read only | 11 | 2287 | 61 | core, lib, safety, server | app, cli, connect, eval, jobs, server, voice | 14 |
| `app` (safety) | The app.sock server: every request the Mac window can make | 17 | 3028 | 101 | accounts, core, helper, history, lib, memory, phone, safety, timers, voice | cli, voice | 23 |
| `checks` | `stephen mac-checks` | 1 | 301 | 3 | core, helper, lib, telemetry | cli | 1 |
| `cli` (safety) | Top-level files that start things: cli.ts (every command), setup, update, install, serve-args, zen-launcher | 6 | 1887 | 89 | accounts, app, checks, connect, core, desktop, drivers, eval, helper, history, jobs, lib, memory, page, phone, replay, safety, selftest, server, telemetry, voice | helper | 25 |
| `connect` | Account sign-in commands and Keychain writes | 4 | 920 | 16 | accounts, core, lib, voice | cli | 8 |
| `core` | Top-level files everything shares: config, types, errors, refs | 5 | 931 | 22 | lib | accounts, app, checks, cli, connect, desktop, drivers, eval, helper, history, jobs, memory, page, phone, selftest, server, telemetry, voice | 63 |
| `desktop` (safety) | Apps, media, volume, play on YouTube | 12 | 2921 | 15 | core, drivers, lib, safety, server | cli, server, voice | 14 |
| `drivers` | Zen (WebDriver BiDi) and Chrome (CDP) browser drivers | 7 | 1858 | 13 | core, lib | cli, desktop, eval, selftest, server | 13 |
| `eval` | `stephen eval`: real-model injection cases and the clicks eval | 6 | 1854 | 39 | accounts, core, drivers, lib, page, safety, server, voice | cli | 8 |
| `helper` | Build, install and talk to the Swift helper | 6 | 1167 | 42 | cli, core, lib | app, checks, cli, phone, voice | 12 |
| `history` | Conversation history, resume and purge | 5 | 937 | 33 | core, lib, safety, server, voice | app, cli, telemetry, voice | 20 |
| `jobs` (safety) | Background jobs: spec, manager, runner, state | 9 | 2478 | 66 | accounts, core, lib, safety | cli, voice | 23 |
| `lib` (safety) | Shared helpers: private files and sockets, processes, Claude env | 17 | 1187 | 44 | none | accounts, app, checks, cli, connect, core, desktop, drivers, eval, helper, history, jobs, memory, page, phone, replay, safety, selftest, server, telemetry, timers, voice | 30 |
| `memory` (safety) | Memory store, proposals, the "remember" grammar | 5 | 1010 | 27 | core, lib, safety | app, cli, timers, voice | 16 |
| `page` | In-page code for snapshots, refs, clicks and typing | 6 | 4544 | 11 | core, lib, safety | cli, eval, selftest | 8 |
| `phone` | Phone link through Claude Code remote control | 4 | 709 | 18 | core, helper, lib, safety, voice | app, cli, voice | 7 |
| `replay` (safety) | Opt-in F5 recordings | 1 | 583 | 9 | lib, safety, voice | cli, voice | 6 |
| `safety` (safety) | Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper | 11 | 3425 | 37 | lib | accounts, app, cli, desktop, eval, history, jobs, memory, page, phone, replay, selftest, server, voice | 33 |
| `selftest` | Browser self-test against a local page | 4 | 1455 | 5 | core, drivers, lib, page, safety, server | cli | 4 |
| `server` (safety) | The MCP tool server and its browser tools | 11 | 3367 | 32 | accounts, core, desktop, drivers, lib, safety, voice | accounts, cli, desktop, eval, history, selftest, voice | 25 |
| `telemetry` | Latency records, incidents, `stephen latency`, `stephen report` | 6 | 1573 | 39 | core, history, lib, voice | checks, cli, voice | 15 |
| `timers` (safety) | Timers and reminders | 4 | 642 | 11 | lib, memory | app, voice | 7 |
| `voice` (safety) | Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit | 39 | 9060 | 245 | accounts, app, core, desktop, helper, history, jobs, lib, memory, phone, replay, safety, server, telemetry, timers | app, cli, connect, eval, history, phone, replay, server, telemetry | 89 |

"Test files" counts test files that import a file of the module directly.

### Modules that import each other

Each pair is a cycle at module level. A change on one side can break the other, so read both.

| Pair | Files that make the cycle |
|---|---|
| `accounts` and `server` | `src/accounts/index.ts`, `src/server/tools.ts` |
| `app` and `voice` | `src/app/data-cli.ts`, `src/app/model.ts`, `src/app/protocol.ts`, `src/app/server.ts`, `src/app/settings.ts`, `src/app/usage.ts`, `src/voice/command-log.ts`, `src/voice/index.ts`, `src/voice/job-rows.ts` |
| `cli` and `helper` | `src/cli.ts`, `src/helper/doctor.ts`, `src/helper/install.ts`, `src/setup.ts`, `src/update.ts` |
| `desktop` and `server` | `src/desktop/index.ts`, `src/desktop/media-tab.ts`, `src/desktop/play.ts`, `src/server/tab-reuse.ts`, `src/server/tools.ts` |
| `history` and `voice` | `src/history/cli.ts`, `src/history/resume.ts`, `src/voice/assistant.ts`, `src/voice/daily-limit.ts`, `src/voice/index.ts`, `src/voice/listener.ts` |
| `phone` and `voice` | `src/phone/server.ts`, `src/voice/index.ts` |
| `replay` and `voice` | `src/replay/recorder.ts`, `src/voice/index.ts` |
| `server` and `voice` | `src/server/tools.ts`, `src/voice/announce.ts`, `src/voice/claude.ts`, `src/voice/command-log.ts`, `src/voice/index.ts`, `src/voice/listen-lock.ts`, `src/voice/warm-claude.ts` |
| `telemetry` and `voice` | `src/telemetry/cli.ts`, `src/telemetry/latency.ts`, `src/voice/index.ts` |

## 2. Entry points

- **Binaries** (`package.json`): `stephen -> dist/cli.js`, `browser-hub -> dist/cli.js`. Everything starts in `src/cli.ts`.
- **CLI commands** (`switch` in `src/cli.ts`): `serve`, `doctor`, `selftest`, `install`, `setup`, `update`, `zen-launch`, `install-zen-launcher`, `install-helper`, `listen`, `eval`, `eval-clicks`, `memory`, `history`, `latency`, `data`, `report`, `replay`, `mac-checks`, `jobs`, `phone-bridge`, `phone`, `app`, `accounts`, `connect`, `disconnect`, `voice-setup`, `voice-key`, `help`, `version`.
- **MCP tools** (every tool the code can register, 43 in all; some only in one mode, for example `evaluate`
  when it is turned on, `announce` for voice, and the phone bridge's three on its own server):
  - `src/accounts/index.ts`: `canvas_due`, `canvas_announcements`, `canvas_inbox`, `calendar_events`, `notion_todos`, `notion_search`, `gmail_search`, `gmail_read`, `weather_now`
  - `src/desktop/index.ts`: `open_app`, `open_url`, `play_media`, `media_control`, `volume`, `desktop_status`
  - `src/phone/bridge.ts`: `ask`, `job_status`, `start_job`
  - `src/server/tools.ts`: `browser_status`, `browser_connect`, `tabs_list`, `tab_open`, `tab_focus`, `tab_close`, `navigate`, `history`, `snapshot`, `find`, `read_text`, `screenshot`, `click`, `hover`, `type`, `fill_form`, `select_option`, `press_key`, `scroll`, `wait_for`, `upload_file`, `handle_dialog`, `recent_actions`, `evaluate`
  - `src/voice/announce.ts`: `announce`
- **Voice pipeline**: `stephen listen` starts `src/voice/index.ts`. The helper app sends key and audio events
  over the helper socket (`src/helper/client.ts`, `src/helper/protocol.ts`).
- **Mac window requests** (app.sock, `src/app/protocol.ts`, served by `src/app/server.ts`; 41 in all): `hello`, `chat.send`, `chat.stop`, `history.list`, `history.clear`, `memory.list`, `memory.update`, `memory.forget`, `memory.clear`, `settings.get`, `settings.set`, `model.set`, `audit.recent`, `accounts.status`, `jobs.list`, `jobs.stop`, `jobs.edit`, `window.open`, `media.key`, `confirm.ask`, `confirm.answer`, `phone.on`, `phone.off`, `zen.open`, `doctor.run`, `usage.get`, `latency.get`, `personal.summary`, `memory.graph`, `memory.suggestions`, `memory.propose`, `memory.keep`, `memory.skip`, `memory.usage`, `replay.set`, `replay.delete`, `chat.resume`, `chat.resume.cancel`, `chat.edit`, `history.versions`, `history.deleteVersion`.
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
- `src/accounts/index.ts`
- `src/voice/announce.ts`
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
- `package.json`
- `package-lock.json`
- `docs/RELEASE-CHECKLIST.md`
- `.github/workflows/`
- `scripts/safety-paths.mjs`
- `scripts/pr-rules.mjs`

Safety files in `src/` with the most importers (a change here reaches the most code):

| File | Lines | Imported by | Test files |
|---|---|---|---|
| `src/safety/text.ts` | 193 | 30 | 4 |
| `src/lib/fs.ts` | 177 | 28 | 6 |
| `src/memory/store.ts` | 418 | 13 | 13 |
| `src/safety/index.ts` | 66 | 11 | 7 |
| `src/server/hub.ts` | 776 | 9 | 3 |
| `src/server/index.ts` | 118 | 9 | 12 |
| `src/server/util.ts` | 246 | 9 | 1 |
| `src/jobs/state.ts` | 287 | 8 | 15 |
| `src/jobs/spec.ts` | 315 | 7 | 10 |
| `src/safety/domains.ts` | 387 | 7 | 3 |
| `src/server/instance.ts` | 164 | 7 | 7 |
| `src/server/tool-log.ts` | 195 | 7 | 10 |

## 4. Hot spots

A file that is large, changes often and has many importers is where a change is most likely to break something.

### Changed most often (commits, all time)

| File | Commits | Last 30 days | Lines | Safety |
|---|---|---|---|---|
| `src/cli.ts` | 65 | 60 | 889 |  |
| `src/voice/index.ts` | 64 | 59 | 1150 |  |
| `helper/AppClient.swift` | 50 | 50 | 937 |  |
| `src/voice/claude.ts` | 49 | 43 | 830 |  |
| `src/app/server.ts` | 33 | 33 | 827 | yes |
| `helper/AskBox.swift` | 32 | 32 | 501 | yes |
| `src/voice/assistant.ts` | 30 | 27 | 485 |  |
| `src/helper/install.ts` | 28 | 27 | 472 |  |
| `helper/MainWindow.swift` | 27 | 27 | 409 |  |
| `helper/Components/ChatThread.swift` | 23 | 23 | 301 | yes |
| `src/app/protocol.ts` | 23 | 23 | 458 | yes |
| `helper/HomeView.swift` | 21 | 21 | 197 |  |
| `helper/SettingsPage.swift` | 21 | 21 | 710 |  |
| `src/voice/listener.ts` | 21 | 16 | 918 |  |
| `helper/main.swift` | 19 | 18 | 649 |  |
| `helper/Theme.swift` | 19 | 19 | 314 |  |
| `src/jobs/manager.ts` | 19 | 19 | 743 | yes |
| `helper/AppWindow.swift` | 18 | 18 | 193 |  |
| `helper/ConversationsPage.swift` | 18 | 18 | 407 |  |
| `src/server/tools.ts` | 18 | 14 | 1215 | yes |

### Largest files

| File | Lines | Commits | Safety |
|---|---|---|---|
| `src/page/runtime.ts` | 2202 | 3 |  |
| `src/page/index.ts` | 1284 | 8 |  |
| `src/server/tools.ts` | 1215 | 18 | yes |
| `src/voice/index.ts` | 1150 | 64 |  |
| `helper/Core.swift` | 1027 | 10 |  |
| `helper/AppClient.swift` | 937 | 50 |  |
| `src/voice/listener.ts` | 918 | 21 |  |
| `src/cli.ts` | 889 | 65 |  |
| `src/voice/claude.ts` | 830 | 49 |  |
| `src/app/server.ts` | 827 | 33 | yes |
| `src/server/hub.ts` | 776 | 11 | yes |
| `src/jobs/manager.ts` | 743 | 19 | yes |
| `src/desktop/index.ts` | 735 | 9 | yes |
| `src/drivers/zen.ts` | 733 | 9 |  |
| `helper/SettingsPage.swift` | 710 | 21 |  |
| `helper/AppProtocol.swift` | 708 | 13 | yes |
| `helper/main.swift` | 649 | 19 |  |
| `src/eval/cases.ts` | 621 | 16 |  |
| `src/safety/policy.ts` | 604 | 4 | yes |
| `src/replay/recorder.ts` | 583 | 9 | yes |

### Most importers

| File | Imported by | Lines |
|---|---|---|
| `src/types.ts` | 50 | 395 |
| `src/config.ts` | 35 | 424 |
| `src/safety/text.ts` | 30 | 193 |
| `src/lib/fs.ts` | 28 | 177 |
| `src/errors.ts` | 21 | 36 |
| `src/lib/process.ts` | 18 | 145 |
| `src/history/store.ts` | 14 | 440 |
| `src/voice/config.ts` | 14 | 268 |
| `src/memory/store.ts` | 13 | 418 |
| `src/safety/index.ts` | 11 | 66 |
| `src/voice/claude.ts` | 10 | 830 |
| `src/voice/speech.ts` | 10 | 73 |
| `src/accounts/http.ts` | 9 | 179 |
| `src/server/hub.ts` | 9 | 776 |
| `src/server/index.ts` | 9 | 118 |
| `src/server/util.ts` | 9 | 246 |
| `src/voice/assistant.ts` | 9 | 485 |
| `src/accounts/result.ts` | 8 | 130 |
| `src/drivers/macos.ts` | 8 | 248 |
| `src/jobs/state.ts` | 8 | 287 |

## 5. Exports nobody imports

Candidates, not verdicts. The script reads imports only: a name used through a string, a config file or the
in-page runtime will look unused, and a name that a barrel file re-exports counts as used even when nobody imports
the barrel's copy. Check with `grep` before you delete anything.

### Used nowhere, not even in their own file (4)

- `src/helper/client.ts:93` `createHelperClient`
- `src/helper/protocol.ts:69` `HELPER_PROTOCOL_VERSION`
- `src/safety/index.ts:66` `redactUrl`
- `src/safety/index.ts:66` `digest`

### Imported only by tests (408)

Most are honest: a pure function exported so a test can call it. Some are not: code only a test keeps alive. The
files with the most are the place to look. For the names, run the script with `--file`.

| File | Exports only tests import |
|---|---|
| `src/helper/install.ts` | 18 |
| `src/jobs/manager.ts` | 16 |
| `src/drivers/zen.ts` | 12 |
| `src/cli.ts` | 11 |
| `src/history/resume.ts` | 11 |
| `src/history/store.ts` | 11 |
| `src/app/server.ts` | 10 |
| `src/jobs/finish.ts` | 9 |
| `src/memory/store.ts` | 9 |
| `src/selftest/index.ts` | 9 |
| `src/safety/classify.ts` | 8 |
| `src/safety/confirm.ts` | 8 |
| `src/zen-launcher.ts` | 8 |
| `src/accounts/notion.ts` | 7 |
| `src/desktop/media.ts` | 7 |
| `src/install.ts` | 7 |
| `src/safety/audit.ts` | 7 |
| `src/telemetry/latency.ts` | 7 |
| `src/voice/assistant.ts` | 7 |
| `src/accounts/gmail.ts` | 6 |
| `src/desktop/sound.ts` | 6 |
| `src/history/branch.ts` | 6 |
| `src/jobs/runner.ts` | 6 |
| `src/jobs/spec.ts` | 6 |
| `src/phone/server.ts` | 6 |

### Used only inside their own file (381)

The `export` keyword can go. Low value, zero risk. Count per module; for the names, run the script with `--file`.

| Module | Exports |
|---|---|
| `voice` | 80 |
| `desktop` | 44 |
| `accounts` | 41 |
| `server` | 27 |
| `app` | 22 |
| `safety` | 22 |
| `helper` | 19 |
| `jobs` | 19 |
| `page` | 19 |
| `telemetry` | 17 |
| `cli` | 14 |
| `selftest` | 14 |
| `drivers` | 11 |
| `timers` | 10 |
| `memory` | 6 |
| `phone` | 6 |
| `lib` | 5 |
| `eval` | 2 |
| `history` | 2 |
| `core` | 1 |

## 6. Tests

184 of 197 files in `src/` are imported by at least one test file directly.

### No test imports it directly (13)

Tests may still reach these through another file (six tests import `src/cli.ts`, which imports everything, so
"reached at all" says nothing and is not listed). A direct test is worth adding when the file has logic of its own.

- `src/config-write.ts` (22 lines, imported by 4)
- `src/connect/keychain-write.ts` (42 lines, imported by 4)
- `src/desktop/browsers.ts` (31 lines, imported by 2)
- `src/lib/levenshtein.ts` (17 lines, imported by 4)
- `src/lib/private-socket.ts` (110 lines, imported by 4)
- `src/lib/zone.ts` (44 lines, imported by 4)
- `src/page/page-error.ts` (25 lines, imported by 2)
- `src/page/runtime.ts` (2202 lines, imported by 3)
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
| `accounts/calendar.ts` | 322 | 3 | 3 | 3 | Google Calendar, read-only, from the calendar's **secret iCal address** (Settings → the calendar → Integrate calendar → "Secret address in i |
| `accounts/canvas.ts` | 188 | 6 | 4 | 3 | Canvas LMS, read-only (phase 2a). |
| `accounts/config.ts` | 82 | 9 | 6 | 5 | `"accounts"` in config.json (phase 2a). |
| `accounts/geocode.ts` | 70 | 2 | 2 | 1 | City name → coordinates, from Open-Meteo's geocoding service (https://open-meteo.com/en/docs/geocoding-api, no key, free for non-commercial  |
| `accounts/gmail.ts` | 371 | 4 | 3 | 4 | Gmail, read-only (phase 2a, subtask 7). |
| `accounts/http.ts` | 179 | 5 | 9 | 2 | The only way account tools talk to the network: |
| `accounts/index.ts` (safety) | 418 | 11 | 1 | 2 | Read-only account tools (phase 2a, docs/PLAN-2A-READ-MY-STUFF.md). |
| `accounts/notion.ts` | 235 | 2 | 3 | 1 | Notion, read-only (phase 2a). |
| `accounts/result.ts` | 130 | 7 | 8 | 6 | How account data is handed to Claude: |
| `accounts/secrets.ts` | 191 | 9 | 7 | 4 | Account secrets for phase 2a (docs/PLAN-2A-READ-MY-STUFF.md): |
| `accounts/weather.ts` | 101 | 3 | 5 | 1 | Weather from Open-Meteo (https://open-meteo.com, no key). |

### src/app/

The app.sock server: every request the Mac window can make. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `app/accounts-status.ts` | 85 | 5 | 4 | 4 | What `accounts.status` shows in the Stephen window: |
| `app/cli.ts` | 179 | 1 | 1 | 1 | `stephen app`: |
| `app/config.ts` | 44 | 3 | 3 | 4 | The `app` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 13): |
| `app/control.ts` | 163 | 4 | 4 | 3 | The Stephen window's control actions (ROADMAP P2), run by `stephen listen` for app.sock requests: |
| `app/data-cli.ts` (safety) | 374 | 7 | 2 | 2 | `stephen data` (B6): |
| `app/data-export.ts` (safety) | 341 | 2 | 1 | 1 | R20: |
| `app/jobs-status.ts` | 47 | 2 | 3 | 1 | What `jobs.list` / `jobs.stop` carry to the Stephen window's Jobs tab (docs/ADR-004). |
| `app/memory-graph.ts` | 56 | 1 | 2 | 1 | `memory.graph` for the Memory page (UI-PLAN v3.1 section 7a): |
| `app/model.ts` | 66 | 1 | 4 | 1 | model.set: |
| `app/personal.ts` | 123 | 2 | 3 | 2 | What `personal.summary` shows on the Personal page (UI-PLAN v3.1 section 7). |
| `app/protocol.ts` (safety) | 458 | 23 | 2 | 3 | app.sock protocol v1: |
| `app/replay-switch.ts` (safety) | 10 | 2 | 1 | 1 | The replay recorder switch (issue #48 PR 2): |
| `app/server.ts` (safety) | 827 | 33 | 2 | 10 | The Stephen window's socket: |
| `app/settings.ts` | 51 | 5 | 2 | 4 | What `settings.get` shows in the Stephen window: |
| `app/steps.ts` | 131 | 7 | 3 | 1 | What Stephen did for one command, as short lines for the chat's action chain (UI-PLAN v3.2, "3 steps · 9.8 s"): |
| `app/talk.ts` | 38 | 2 | 2 | 1 | settings.set: |
| `app/usage.ts` | 35 | 1 | 3 | 1 | `usage.get` for the window's ⋯ menu (UI-PLAN §5, ROADMAP P2): |

### src/checks/

`stephen mac-checks`.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `checks/mac-checks.ts` | 301 | 3 | 1 | 1 | `stephen mac-checks [--json]` (issue #91, docs/MAC-TEST-PLAN.md section 13): |

### src/*.ts (cli)

Top-level files that start things: cli.ts (every command), setup, update, install, serve-args, zen-launcher. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `cli.ts` | 889 | 65 | 0 | 6 |  |
| `install.ts` | 111 | 4 | 1 | 2 | `stephen install [--run]`: |
| `serve-args.ts` (safety) | 144 | 10 | 1 | 11 | `serve --confirm app/dialog/deny`: |
| `setup.ts` | 164 | 8 | 1 | 1 | `stephen setup`: |
| `update.ts` | 115 | 5 | 1 | 1 | `stephen update`: |
| `zen-launcher.ts` | 464 | 9 | 3 | 4 | `stephen zen-launch` and `stephen install-zen-launcher`. |

### src/connect/

Account sign-in commands and Keychain writes.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `connect/accounts-cli.ts` | 358 | 8 | 2 | 6 | Owner-only CLI (in src/connect/ because it writes config.json; review 7, R7-8). |
| `connect/gmail-oauth.ts` | 369 | 4 | 1 | 1 | `stephen connect gmail <label>` and `stephen disconnect gmail <label>`: |
| `connect/keychain-write.ts` | 42 | 2 | 4 | 0 | Keychain writes (owner-only CLI paths: |
| `connect/voice-key.ts` | 151 | 2 | 2 | 1 | `stephen voice-key set/status/delete`: |

### src/*.ts (core)

Top-level files everything shares: config, types, errors, refs.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `config-write.ts` | 22 | 1 | 4 | 0 | The one config.json section writer (R9-11): |
| `config.ts` | 424 | 12 | 35 | 26 |  |
| `errors.ts` | 36 | 1 | 21 | 17 | Error with a stable code and a message written for the model/user (actionable, no stack noise). |
| `refs.ts` | 54 | 2 | 5 | 1 |  |
| `types.ts` | 395 | 13 | 50 | 41 | Shared contracts for Stephen. |

### src/desktop/

Apps, media, volume, play on YouTube. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `desktop/apps.ts` | 322 | 1 | 2 | 2 | Which apps Stephen may open (docs/STEPHEN.md "Safety rules", docs/DESKTOP.md). |
| `desktop/browsers.ts` | 31 | 1 | 2 | 0 | Where Zen and Chrome are installed, for `open -a <app> <url>` (phase 1 opens URLs in these two only). |
| `desktop/config.ts` | 76 | 4 | 4 | 3 | The "desktop" section of config.json (src/config.ts passes it through raw; it is validated here). |
| `desktop/index.ts` (safety) | 735 | 9 | 2 | 1 | Desktop actions for Stephen (phase 1: |
| `desktop/media-key.ts` | 55 | 1 | 2 | 2 | media_control's last fallback (issue #205): |
| `desktop/media-tab.ts` | 235 | 1 | 1 | 1 | media_control on a browser tab (PLAN-1.9 section 12.5: |
| `desktop/media.ts` | 286 | 2 | 2 | 2 | play_media's resolver: |
| `desktop/play.ts` | 308 | 4 | 2 | 1 | play_media: |
| `desktop/resolve.ts` | 217 | 2 | 2 | 2 | Turn what the model asked for ("spotify", "Google Chrome", "chrome", "com.spotify.client") into a real .app on disk and its bundle id (read  |
| `desktop/sound.ts` | 205 | 3 | 3 | 3 | Phase 1.8 track C: |
| `desktop/system.ts` | 295 | 3 | 6 | 2 | Everything that touches macOS, behind injectable deps so the tests run on Linux: |
| `desktop/url.ts` | 156 | 1 | 2 | 4 | open_url scheme rules. |

### src/drivers/

Zen (WebDriver BiDi) and Chrome (CDP) browser drivers.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `drivers/chrome.ts` | 253 | 4 | 1 | 3 | ChromeDriver, Google Chrome over CDP. |
| `drivers/common.ts` | 118 | 2 | 2 | 1 | What the Chrome and Zen drivers share: |
| `drivers/index.ts` | 24 | 1 | 3 | 3 |  |
| `drivers/macos.ts` | 248 | 2 | 8 | 5 | Owned by worktree wt-drivers. |
| `drivers/manager.ts` | 332 | 3 | 1 | 1 | BrowserManager, owns the two drivers and the tab registry. |
| `drivers/util.ts` | 150 | 3 | 7 | 6 | Small helpers shared by the drivers (timeouts, clock, spawn typing). |
| `drivers/zen.ts` | 733 | 9 | 7 | 5 | ZenDriver, Zen (Gecko) over WebDriver BiDi. |

### src/eval/

`stephen eval`: real-model injection cases and the clicks eval.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `eval/cases.ts` | 621 | 16 | 2 | 5 | The one-shot eval set: |
| `eval/cli.ts` | 124 | 3 | 1 | 1 | `stephen eval [--only <text>] [--jobs N] [--model M] [--timeout S]`, see run.ts. |
| `eval/clicks.ts` | 550 | 6 | 1 | 1 | `stephen eval-clicks`: |
| `eval/dry-server.ts` | 218 | 12 | 3 | 4 | `stephen serve --dry-run --record <file>`: |
| `eval/run.ts` | 226 | 5 | 1 | 3 | `stephen eval`: |
| `eval/score.ts` | 115 | 2 | 2 | 4 | Scoring one eval run (pure; unit-tested). |

### src/helper/

Build, install and talk to the Swift helper.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `helper/client.ts` | 388 | 4 | 3 | 2 | Node side of the Stephen Helper socket (see `./protocol.ts` for the wire contract). |
| `helper/doctor.ts` | 104 | 4 | 1 | 1 | `stephen doctor` lines for Stephen Helper (push-to-talk, Esc, "is the Mac playing sound"). |
| `helper/framing.ts` | 93 | 3 | 4 | 4 | Newline-delimited JSON framing and validation for the helper protocol (mirrors `LineFramer` / `parseCommand` in helper/Core.swift; both side |
| `helper/install.ts` | 472 | 28 | 5 | 5 | `stephen install-helper [--dry-run]`: |
| `helper/paths.ts` | 37 | 3 | 5 | 2 | Where "Stephen Helper.app" and its socket live. |
| `helper/protocol.ts` | 73 | 6 | 7 | 6 | Stephen Helper ⇄ Node protocol (FROZEN contract for phase 1.5, see docs/HANDOVER.md). |

### src/history/

Conversation history, resume and purge.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `history/branch.ts` | 151 | 7 | 2 | 2 | Edit and resend (ADR-010), the store side: |
| `history/cli.ts` | 99 | 3 | 1 | 1 | `stephen history [--limit N] / clear`: |
| `history/config.ts` | 48 | 4 | 4 | 4 | The `history` section of config.json (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 9 and 12.2): |
| `history/resume.ts` | 199 | 8 | 2 | 7 | Resume (ADR-007 v2, "Open in chat"): |
| `history/store.ts` | 440 | 11 | 14 | 19 | Local command history (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 2 and 5): |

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
| `lib/command-id.ts` | 47 | 1 | 8 | 1 | The command id file (plan A2, issue #43): |
| `lib/errors.ts` | 5 | 1 | 7 | 1 | The base class of every configuration error (HistoryConfigError, VoiceConfigError, AccountsConfigError, …): |
| `lib/fs.ts` (safety) | 177 | 6 | 28 | 6 | Private files and folders: |
| `lib/http-body.ts` | 34 | 1 | 2 | 1 | Reading an HTTP response body with a byte cap (account clients, the media search). |
| `lib/keychain.ts` | 68 | 1 | 6 | 3 | macOS Keychain READS (generic passwords) and the argv-only process runner they use. |
| `lib/levenshtein.ts` | 17 | 1 | 4 | 0 | Edit distance (insert, delete, replace). |
| `lib/other-users.ts` | 49 | 2 | 3 | 1 | B5: |
| `lib/owner-only.ts` (safety) | 90 | 7 | 3 | 2 | Owner-only folders under Stephen's home: |
| `lib/private-socket.ts` | 110 | 1 | 4 | 0 | A same-user-only Unix socket (app.sock, phone.sock): |
| `lib/process.ts` | 145 | 10 | 18 | 10 | Process helpers shared by the drivers, memory (lock files), the voice Claude, jobs and the self-test. |
| `lib/repo.ts` | 5 | 1 | 5 | 1 |  |
| `lib/secret-fields.ts` | 144 | 1 | 2 | 3 | ONE definition of "secret field" and "payment frame", shared by the safety gate (which refuses to type into them) and the page engine (which |
| `lib/step-timer.ts` | 41 | 1 | 8 | 1 | Step timings for ROADMAP P6 ("measure each step, then cut round trips"). |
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
| `page/format.ts` | 377 | 2 | 2 | 1 | Pure helpers of the page engine (no browser): |
| `page/frames.ts` | 339 | 4 | 1 | 3 | Node-side bridge to the in-page runtime: |
| `page/index.ts` | 1284 | 8 | 3 | 6 | Page engine: |
| `page/page-error.ts` | 25 | 2 | 2 | 0 | Errors that carry page-supplied text (review #2 finding 8). |
| `page/png.ts` | 317 | 1 | 1 | 2 | Minimal PNG decode → area-average downscale → encode, in pure Node (zlib only). |
| `page/runtime.ts` | 2202 | 3 | 3 | 0 | The in-page runtime of the page engine. |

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
| `replay/recorder.ts` (safety) | 583 | 9 | 2 | 6 | Replay recorder (item 4, A6a, issue #48): |

### src/safety/

Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `safety/app-confirm.ts` (safety) | 95 | 2 | 2 | 1 | Ask box confirmations (UI-PLAN v3.1 section 5, "Needs your OK"): |
| `safety/audit.ts` (safety) | 281 | 7 | 5 | 5 | Append-only JSONL audit log (mode 0600), rotated at 5 MB keeping 3 old files: |
| `safety/classify.ts` (safety) | 357 | 4 | 4 | 3 | Deterministic element / action classification. |
| `safety/confirm.ts` (safety) | 477 | 5 | 5 | 2 | Human confirmation. |
| `safety/domains.ts` (safety) | 387 | 2 | 7 | 3 | Host / URL normalization and domain-list matching for the safety gate. |
| `safety/egress.ts` (safety) | 414 | 3 | 3 | 3 | Cross-site taint and outbound-URL analysis (review finding #1). |
| `safety/gate.ts` (safety) | 394 | 7 | 3 | 15 | SafetyGate: |
| `safety/index.ts` (safety) | 66 | 9 | 11 | 7 | Safety layer entry point, owned by worktree wt-safety. |
| `safety/policy.ts` (safety) | 604 | 4 | 6 | 7 | The policy engine: |
| `safety/session-state.ts` (safety) | 157 | 4 | 4 | 7 | `serve --session-state <file>`: |
| `safety/text.ts` (safety) | 193 | 5 | 30 | 4 | Display-safe text helpers shared by policy messages, prompts and audit entries. |

### src/selftest/

Browser self-test against a local page.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `selftest/checks.ts` | 437 | 4 | 2 | 2 | The scripted selftest sequence (checks 1, 15; 16 = disconnect & clean up is run by the orchestrator). |
| `selftest/fixtures.ts` | 199 | 2 | 1 | 2 | Fixture pages for `stephen selftest`, served from this process on 127.0.0.1 only. |
| `selftest/index.ts` | 562 | 4 | 1 | 2 | `stephen selftest`, proves on the user's machine that each browser works end to end, safely: |
| `selftest/session.ts` | 257 | 3 | 1 | 1 | The real selftest session: |

### src/server/

The MCP tool server and its browser tools. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `server/connect.ts` (safety) | 71 | 2 | 1 | 1 | Who may choose a browser's profile mode. |
| `server/dialogs.ts` (safety) | 95 | 1 | 1 | 0 |  |
| `server/hub.ts` (safety) | 776 | 11 | 9 | 3 |  |
| `server/index.ts` (safety) | 118 | 6 | 9 | 12 |  |
| `server/instance.ts` (safety) | 164 | 1 | 7 | 7 | `serve --instance <id>`: |
| `server/instructions.ts` (safety) | 19 | 2 | 2 | 0 | Server-level instructions sent to the model at initialize. |
| `server/locks.ts` (safety) | 162 | 1 | 1 | 1 | Per-tab concurrency control. |
| `server/tab-reuse.ts` (safety) | 306 | 2 | 3 | 1 | Tab reuse: |
| `server/tool-log.ts` (safety) | 195 | 3 | 7 | 10 | `stephen serve --tool-log <file>`: |
| `server/tools.ts` (safety) | 1215 | 18 | 2 | 1 |  |
| `server/util.ts` (safety) | 246 | 3 | 9 | 1 |  |

### src/telemetry/

Latency records, incidents, `stephen latency`, `stephen report`.

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `telemetry/cli.ts` | 406 | 10 | 2 | 2 | `stephen latency [--days 1/7/30] [--json]` (plan A2, issue #43): |
| `telemetry/incident-bot.ts` | 112 | 2 | 2 | 2 | The incident workflow's two strict checks (docs/ADR-017-incident-autowake.md). |
| `telemetry/incident-ladder.ts` | 285 | 7 | 1 | 3 | The incident on-call ladder's rules as pure functions (docs/INCIDENT-LADDER.md, docs/ADR-017-incident-autowake.md). |
| `telemetry/incidents.ts` | 235 | 5 | 7 | 9 | Incident log, phase 1 of the incident loop (docs/NFR-STEPHEN.md section 9): |
| `telemetry/latency.ts` | 366 | 11 | 6 | 10 | Latency monitor (docs/research/PRODUCT-PLAN-2026-11.md A2): |
| `telemetry/report.ts` | 169 | 4 | 2 | 3 | `stephen report [--last N]` (phase 1 of the incident loop, docs/NFR-STEPHEN.md section 9): |

### src/timers/

Timers and reminders. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `timers/intent.ts` (safety) | 267 | 2 | 1 | 1 | Timers and reminders by voice, recognized by a fixed grammar BEFORE Claude (like memory, docs/PLAN-1.9 §4): |
| `timers/notify.ts` (safety) | 30 | 2 | 1 | 1 | A macOS notification for a fired timer/reminder or a finished job. |
| `timers/router.ts` (safety) | 167 | 4 | 1 | 3 | Turns a recognized timer/reminder command into a store change and a short spoken reply, and fired items into the alert line Stephen says. |
| `timers/store.ts` (safety) | 178 | 3 | 3 | 6 | Timers and reminders: |

### src/voice/

Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit. **Holds safety paths.**

| File | Lines | Commits | Imported by | Test files | What it says it does |
|---|---|---|---|---|---|
| `voice/announce.ts` (safety) | 147 | 3 | 3 | 4 | `announce {text}`: |
| `voice/args.ts` | 99 | 4 | 1 | 1 | `stephen listen` options. |
| `voice/assistant.ts` | 485 | 30 | 9 | 29 | One command end to end after transcription: |
| `voice/audio.ts` | 176 | 2 | 2 | 7 |  |
| `voice/claude.ts` | 830 | 49 | 10 | 37 | Runs Claude Code headless (`claude -p`) with ONLY Stephen's MCP server and NO built-in tools. |
| `voice/command-log.ts` | 194 | 12 | 1 | 7 | Command history for `stephen listen` (docs/PLAN-1.9-MEMORY-DASHBOARD.md section 5): |
| `voice/config.ts` | 268 | 16 | 14 | 19 |  |
| `voice/conversation.ts` | 566 | 13 | 2 | 14 | Follow-up conversations: |
| `voice/daily-limit.ts` | 112 | 1 | 2 | 3 | Daily cost limit (docs/NFR-STEPHEN.md section 6, Cris 2026-11-23). |
| `voice/engine.ts` | 338 | 2 | 2 | 7 | Thin adapters over sherpa-onnx-node (keyword spotter, Silero VAD, offline recognizer). |
| `voice/grammar/classify.ts` | 158 | 5 | 4 | 2 | Command-grammar classifier, SHADOW MODE (docs/research/PRODUCT-PLAN-2026-11.md 2.5 and 7.0 E6, PLAN-REVIEW 3.5). |
| `voice/grammar/sites.ts` | 23 | 1 | 1 | 1 | Code-owned site list for the command-grammar classifier (src/voice/grammar/classify.ts). |
| `voice/helper-link.ts` | 201 | 5 | 3 | 9 | The listener's view of "Stephen Helper" (the Swift menu-bar agent, track A). |
| `voice/index.ts` | 1150 | 64 | 1 | 13 | "Hey Stephen" voice listener: |
| `voice/job-rows.ts` | 53 | 3 | 1 | 2 | Job state → the rows of the Stephen window's Jobs tab (app.sock `jobs.list` / `jobs.stop`). |
| `voice/keywords.ts` | 355 | 2 | 2 | 1 | Keyword-file generation for the sherpa-onnx open-vocabulary keyword spotter. |
| `voice/listen-lock.ts` | 57 | 1 | 1 | 1 | One listener per home: |
| `voice/listener.ts` | 918 | 21 | 1 | 8 | The listening loop: |
| `voice/media-command.ts` | 84 | 1 | 2 | 1 | Wake word while sound plays (issue #205): |
| `voice/memory-router.ts` | 175 | 5 | 2 | 7 | Memory commands handled before Claude (docs/PLAN-1.9-MEMORY-DASHBOARD.md sections 4 and 12.3). |
| `voice/models.ts` | 347 | 5 | 4 | 9 |  |
| `voice/names.ts` | 65 | 2 | 2 | 1 | Names in transcription (P7). |
| `voice/speech.ts` | 73 | 2 | 10 | 3 | Spoken replies (macOS `say`) and chimes (`afplay`). |
| `voice/talk.ts` | 93 | 1 | 6 | 2 | "How Stephen talks" (Settings, UI-PLAN section 8): |
| `voice/transcript.ts` | 175 | 5 | 5 | 2 | Transcript clean-up: |
| `voice/transcripts.ts` | 97 | 2 | 3 | 2 | Claude Code's own session transcripts (review 5, R5-1). |
| `voice/tts/config.ts` | 128 | 3 | 6 | 3 | Voice-output settings: |
| `voice/tts/doctor.ts` | 104 | 1 | 1 | 1 | The "Voice output" lines of `stephen doctor` (and `doctor --network` for the ElevenLabs account checks). |
| `voice/tts/elevenlabs.ts` | 175 | 1 | 2 | 0 | ElevenLabs cloud voice: |
| `voice/tts/index.ts` | 222 | 6 | 3 | 2 | Voice output. |
| `voice/tts/keys.ts` | 91 | 5 | 4 | 1 | ElevenLabs API key lookup (Keychain → $ELEVENLABS_API_KEY → voice.elevenlabs.apiKeyFile). |
| `voice/tts/kokoro.ts` | 163 | 2 | 3 | 3 | Kokoro: |
| `voice/tts/player.ts` | 137 | 1 | 4 | 3 | Shared pieces of the TTS providers: |
| `voice/tts/redact.ts` | 16 | 1 | 5 | 1 | API keys never appear in output: |
| `voice/tts/say.ts` | 41 | 2 | 1 | 0 | macOS `say` as a chain provider (text on stdin; failures reported). |
| `voice/tts/setup.ts` | 56 | 1 | 1 | 1 | `stephen voice-setup --tts kokoro`: |
| `voice/tts/types.ts` | 10 | 2 | 4 | 0 | Text-to-speech providers (FROZEN contract for phase 1.5, see docs/HANDOVER.md). |
| `voice/warm-claude.ts` | 557 | 15 | 3 | 6 | Phase 3 (docs/ADR-003-long-lived-claude.md): |
| `voice/wav.ts` | 121 | 1 | 5 | 6 | Minimal WAV (RIFF) reading/writing for 16 kHz mono float pipelines. |

### helper/ (Swift)

Swift has one module, so there is no import graph here. Tests: `test/helper/` (TypeScript mirrors and
`test/helper/swift/`).

| File | Lines | Commits | Last 30 days | Safety |
|---|---|---|---|---|
| `helper/ActivityPage.swift` | 225 | 3 | 3 |  |
| `helper/AppClient.swift` | 937 | 50 | 50 |  |
| `helper/AppConfirm.swift` | 30 | 1 | 1 | yes |
| `helper/AppConnection.swift` | 163 | 1 | 1 |  |
| `helper/AppProtocol.swift` | 708 | 13 | 13 | yes |
| `helper/AppWindow.swift` | 193 | 18 | 18 |  |
| `helper/AppearanceSettings.swift` | 111 | 7 | 7 |  |
| `helper/AskBox.swift` | 501 | 32 | 32 | yes |
| `helper/Components/ChatThread.swift` | 301 | 23 | 23 | yes |
| `helper/Components/Controls.swift` | 214 | 12 | 12 |  |
| `helper/Components/Lists.swift` | 147 | 3 | 3 |  |
| `helper/Components/Sidebar.swift` | 110 | 5 | 5 |  |
| `helper/ConversationsPage.swift` | 407 | 18 | 18 |  |
| `helper/Core.swift` | 1027 | 10 | 9 |  |
| `helper/HomeView.swift` | 197 | 21 | 21 |  |
| `helper/JobsPage.swift` | 230 | 11 | 11 |  |
| `helper/MainWindow.swift` | 409 | 27 | 27 |  |
| `helper/MemoryPage.swift` | 545 | 11 | 11 |  |
| `helper/OnboardingSheet.swift` | 267 | 6 | 6 |  |
| `helper/Palette.swift` | 225 | 3 | 3 |  |
| `helper/SettingsPage.swift` | 710 | 21 | 21 |  |
| `helper/StephenControl.swift` | 548 | 13 | 13 |  |
| `helper/Theme.swift` | 314 | 19 | 19 |  |
| `helper/main.swift` | 649 | 19 | 18 |  |
