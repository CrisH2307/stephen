# What Stephen keeps on the Mac

Every place Stephen keeps data, how long, and how to delete it. `<home>` is `~/.stephen` unless config says
otherwise. Folders are 0700 and files 0600. Most files are written through `src/lib/fs.ts`; `audit.log`
(`src/safety/audit.ts`) and `memory.json.lock` (`src/memory/store.ts`) open their own files, also 0600. Nothing here is
sent to us.

| What | Where | Kept for (source) | How to delete | Can hold your words |
|---|---|---|---|---|
| Memory | `<home>/memory.json` | Until you forget it; at most `MAX_MEMORY_ITEMS` = 30 (`src/memory/store.ts`) | "Forget ..." by voice, the Memory page, or `stephen memory` | Yes, what you asked it to remember (secret-looking text is refused) |
| Memory suggestions | `<home>/memory-proposals.json` | Until Keep or Skip; at most `MAX_PROPOSALS` = 20, oldest dropped (`src/memory/proposals.ts`) | Skip on the Memory page | Yes |
| Timers and reminders | `<home>/timers.json` | Until done or cancelled; at most `MAX_TIMERS` = 20, late ones dropped after `LATE_DROP_MS` = 12 h (`src/timers/store.ts`) | "Cancel the timer", "cancel all timers" | Yes, the reminder text |
| Conversations (history) | `<home>/history/YYYY-MM-DD.jsonl` | `DEFAULT_HISTORY_RETENTION_DAYS` = 7, from 0 (off) to 30 (`src/history/config.ts`) | `stephen history clear`, or `retentionDays: 0` | Yes, what you said and the replies |
| Claude Code transcripts | `<claude config dir>/projects/<voice workdir slug>/` | Deleted when the conversation ends, and on history purge (`src/voice/transcripts.ts`) | `stephen history clear` | Yes, prompts, tool results and replies |
| Follow-up record | `<home>/voice/conversation.json` | Until the conversation ends, like the trust state below (`src/voice/conversation.ts`) | Ends with the conversation | No words, but it holds the Claude session id, which points to the transcript above |
| Conversation trust state | `<home>/voice/conversation-state.json` | Until the conversation ends: when the follow-up window has passed and the next command starts, or on Esc or "Stephen stop". The window check runs in memory, so after a single command the file stays on disk until the next command starts a new conversation, even across a listener restart: nothing deletes it when the listener exits (`removeSessionStateFile` in `src/voice/conversation.ts`) | Ends with the conversation | No words: private-read markers and approved hosts |
| F5 recordings and their labels (opt-in) | `<home>/replay/` (labels: `<id>.label.json`, a code and a time only) | `REPLAY_MAX_AGE_MS` = 30 days, at most `REPLAY_MAX_CLIPS` = 100 (`src/replay/recorder.ts`) | Turn off the switch in Settings > Privacy and choose delete, or `stephen replay delete --all` | Yes, audio and words of F5 commands |
| Latency records | `<home>/telemetry/latency-YYYY-MM-DD.jsonl` | `LATENCY_RETENTION_DAYS` = 30 (`src/telemetry/latency.ts`) | Deleted after 30 days, or delete the folder | No: ids, times, code words and numbers (such as `costUsd`) only |
| Incidents | `<home>/incidents/YYYY-MM-DD.jsonl` | `INCIDENT_RETENTION_DAYS` = 30 (`src/telemetry/incidents.ts`) | Deleted after 30 days, or delete the folder. Sent only by `stephen report` after you type y | No: ids, times, versions, code words and numbers only |
| Saved page text | `<home>/output/<time>-<tab>-<tool>.txt`, or the folder set as `output.saveDir` | `SAVED_OUTPUT_RETENTION_DAYS` = 30, counted from the time in the file name; older files are deleted each time `stephen serve` starts (`purgeSavedOutput`, `src/lib/saved-output.ts`). Written only when the model asks a reading tool to save a long page to a file (`save_to_file`, `saveOutput` in `src/server/util.ts`) | Deleted after 30 days, or `stephen data delete --all`, or delete the files. In a folder you set yourself, Stephen deletes only files with its own kind of name, never your other files, and the folder itself only when nothing else is in it | Yes, the text of pages Stephen read, with anything of yours that was on them |
| Browser profiles (cookies and sign-ins) | `<home>/profiles/chrome/` and `<home>/profiles/zen/`, or the folders set as `chrome.agentProfileDir` and `zen.agentProfileDir` (`src/config.ts`; made by `securePrivateDirs`, `src/drivers/util.ts`). Used only in agent mode (a browser profile of Stephen's own), never for your everyday browser profile | Until you delete them | Quit that browser, then `stephen data delete --all` or delete the folders. `stephen data delete --all` never deletes a profile folder set outside the Stephen folder, and names it instead | Yes: cookies, sign-ins, history and anything sites keep in the browser |
| Safety audit log | `<home>/audit.log`, `.1` to `.3` | Rotates at `DEFAULT_MAX_BYTES` = 5 MB, keeps `DEFAULT_KEEP` = 3 (`src/safety/audit.ts`) | Delete the files | Yes, partly: the intent of each action (one short sentence, up to `AUDIT_INTENT_MAX` = 200 characters, web addresses cut to the site and path, with the part after `?` or `#` removed). Typed text shows as a length only; code and dialog text as a length and a sha256 hash |
| Tool log | `<home>/voice/tool-log.jsonl` | Emptied before each model run (`resetToolLog`, `src/server/tool-log.ts`) | Delete the file | No: tool names, an error flag, times and the command id only, never arguments or results |
| Job state and logs | `<home>/jobs/<id>.json` and `<home>/jobs/<id>/` | `keepDays` = 30 after the job ends (`src/jobs/config.ts`, `purgeJobs` in `src/jobs/state.ts`) | Deleted after `keepDays` | Yes, the task text |
| Announced jobs | `<home>/jobs/.announced.json` | Kept; the list of job ids already spoken (`src/jobs/finish.ts`) | Delete the file | No: job ids only |
| Job output folders | `~/Stephen Jobs/<id>/` (`jobs.root`) | Kept until you delete them (`src/jobs/state.ts`: "The job folders stay") | Delete the folder in Finder | Yes, what the job wrote |
| Helper log | `<home>/logs/helper.log`, `.1` | Moved to `.1` when over 1 MB at helper start (`helper/main.swift`) | Delete the files | No words expected: helper status and error lines |
| Listener log and pid | `<home>/logs/listen.log`, `.1`, `<home>/run/listen.pid` and `<home>/run/listen.lock` | The log moves to `.1` when over 2 MB at start; the pid file is removed when the listener exits (`helper/StephenControl.swift`); the lock (the running listener's pid, so only one listens) is removed when it exits, and a short `listen.lock.<pid>` file exists only while it starts (`src/voice/listen-lock.ts`) | Delete the files | Partly: the listener's stdout and stderr (`helper/StephenControl.swift`). Spoken command words are not logged (`Heard:` is printed only for a typed `--text` command), but timer reminder text (`Timer:`) and spoken job summaries (`Job:`) are (`src/voice/index.ts`) |
| Gmail sign-in refused (marker) | `<home>/run/gmail-refused-<label>` | Until a token refresh works again, or `stephen connect gmail` or `stephen disconnect gmail` (`src/accounts/gmail-refused.ts`) | `stephen connect gmail <label>`, or delete the file | No: an empty file, the name holds only the account label |
| Remembered choices (Always allow) | `<home>/permissions.json` | Until you remove them in Settings or delete the file; at most `MAX_PERMISSION_ROWS` = 200 rows in a file of at most `MAX_PERMISSIONS_BYTES` = 64 KB, a bigger or malformed file is ignored by the gate (`src/safety/remembered.ts`). Read by the gate before every Allow or Deny question (`SafetyGate.check`), with no cache. Written only by `stephen listen` on a click in the Stephen window (`writePermissions`, from `src/app/server.ts`); a damaged file is never overwritten | Settings, Privacy and permissions: set a row to Ask, or Remove all. Or delete the file | No: a site host, a rule name, Allow or Block, and a date. No page text and no secrets |
| Settings | `<home>/config.json` | Kept | Edit or delete the file | Account ids and settings, no passwords |
| Account secrets | macOS Keychain (services `stephen-<name>`, for example `stephen-canvas`, `stephen-canvas-url`, `stephen-notion`, `stephen-calendar-ics`, `stephen-google-oauth`, `stephen-elevenlabs`, and one per Gmail account) | Kept until removed | Gmail: `stephen disconnect gmail <label>`. ElevenLabs: `stephen voice-key delete`. Canvas, Notion, the calendar address and the Google sign-in client: no command yet (task R10); remove them in Keychain Access | Tokens and keys, never shown to the model |
| Account secrets in a `.env` file (older setups) | `.env` in the Stephen folder, next to `package.json` (`src/accounts/secrets.ts`) | Kept until you delete it | Delete the lines or the file | Tokens and keys, never shown to the model |

## Moving it to another Mac (export and import)

- `stephen data export <new folder>` copies your settings (`config.json`), memory and timers into a new folder that only
  you can open (folder 0700, files 0600). Add `--history` to include conversation history. A `manifest.json` in the
  folder says what is inside, the export format and the Stephen version.
- Never in an export: Keychain items, `.env` files, memory suggestions, remembered choices, logs, telemetry,
  incidents, jobs, recordings, the records of the current conversation and saved page text (the export says so when
  it ends). A `config.json` with a key that looks like a secret stops the export (move the secret to the Keychain
  first). Your `"home"` folder setting is left out, because it names a folder on this Mac.
- `stephen data import <folder>` replaces those stores on this Mac. It runs only while Stephen is stopped, never follows
  a link, and reads every file with the store's own reader. If any file or item does not read cleanly, nothing changes.
  It lists what it will replace and asks first (`--yes` for scripts). Settings come in only with `--config`, because
  they can loosen safety (allowed sites, trust, account addresses, the jobs folder, the daily limit): it then names every
  setting that changes, by name, before it asks. Without `--config`, your settings here stay. History days in the export replace the same days
  here; other days stay.
- Treat the export folder like your diary: it holds what you asked Stephen to remember. Delete it when you are done.
  Code: `src/app/data-export.ts`.

# Everything that leaves the Mac

Only these leave the Mac. Nothing is sent to us (Cris) unless the person sends a report. Source: docs/ARCHITECTURE-PLAN.md
section 7.2, checked against the code on 2026-11-25. The "About me" text and the Google Maps row were added and checked on
2026-12-11.

| Goes to | What | When | Code |
|---|---|---|---|
| Anthropic, under the person's own Claude account | The command text, the persona with the "About me" block (`voice.aboutMe`: name, home address, school, work, notes) and the memory block, and every tool result the model reads (page text, email text, Canvas, calendar, Notion) | Every model run: typed, F5 or wake word | `src/voice/claude.ts`, `src/voice/warm-claude.ts` |
| Anthropic, background jobs | The job's task text and what the job reads and writes in its folder | Each job run, after the person clicks Start | `src/jobs/runner.ts` |
| Anthropic, phone link | The phone conversation, through Claude Code's remote control | Only while `stephen phone on` is on | `src/phone/cli.ts` |
| Google (Gmail, Calendar), Canvas, Notion | Read requests with the person's own token or secret calendar address | When a tool reads that account | `src/accounts/` |
| ElevenLabs (only if the person set a key and chose that voice) | The reply text to be spoken | Every spoken reply | `src/voice/tts/elevenlabs.ts` |
| Google Maps | The places of a directions or "find X near Y" request, in the link opened with `open_url`. A place named from `voice.aboutMe` ("from home", "from my place", "near my school") is filled in from it, so the home address, school or work can be in that link | "Directions from ... to ...", "find ... near ..." | The persona in `src/voice/claude.ts` (`MAPS_DIRECTIONS_URL`) |
| Open-Meteo | The configured place's latitude and longitude, rounded to about 1 km (Toronto by default) | "What's the weather", the morning briefing | `src/accounts/weather.ts` |
| Open-Meteo geocoding | The city name the person typed, once; only the picked place is kept, not the typed text | `stephen setup` (optional question) or `stephen accounts weather set <city>` | `src/accounts/geocode.ts` |
| YouTube | The search words when the person asks Stephen to play something (Stephen reads the search page itself) | "Play ..." | `src/desktop/media.ts`, `src/desktop/play.ts` |
| GitHub | The person's IP address: speech model download, `stephen update` (git pull). An incident report only after the person types "y" | First run; each update; on "y" | `src/voice/models.ts`, `src/update.ts`, `src/telemetry/report.ts` |
| The npm registry | The person's IP address and the package names Stephen needs | `stephen setup` and each `stephen update` (npm install) | `src/update.ts` |
| Websites | Whatever the person asks Stephen to open; a job with "with web" also searches and reads the web | On request | Browser tools, `src/jobs/spec.ts` |
| Us (Cris) | Nothing, unless the person sends a report | | |
