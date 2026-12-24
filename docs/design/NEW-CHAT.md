# New chat starts a new conversation (#757, design note)

Status: reviewed, and the owner said yes to all three questions on 2026-12-16. Read at qa `6f68908a`. The code comes in
two `[DEV REVIEW]` PRs, both built: part 1 is the listener, which answers `chat.new`; part 2 is the helper, which sends it.
The owner has not run the Mac steps (section 6) yet. The `after` flag lives in
the `Assistant` (its `command()` ends the conversation in its `finally`), not in the server as section 4 says: one place
then covers a normal end and a throw.

## For Cris

- Today New chat only clears the window. The listener keeps the old conversation for 3 quiet minutes, so the next
  message is still a follow-up: Stephen remembers the old chat, and still asks more because of a private page it
  read there.
- The fix: New chat sends one new message to the listener. The listener ends the conversation the way Esc does
  today, but it never stops a running command.
- Stephen forgets the old chat and its private reads together, in one step. Nothing of the old chat reaches the
  next message, so forgetting the reads does not make Stephen less careful.
- Only your click sends it (the New chat button, Cmd+N in the window or the Ask box, the palette). The model, a
  page, the phone and a spoken word cannot.
- Jobs, timers, memory, saved Always allow rows and the Conversations list stay as they are.

## Requirement

#757 "Done when": the first message after New chat starts fresh; a running command or waiting question is not cut
off; jobs, timers and memory are not touched; tests cover the window, the Ask box, and a follow-up without New chat.
Verified by the tests and Mac steps below; done only after a real Mac run.

## What happens today

- `newChat()` (`helper/AppClient.swift:584-591`) sets `chatSince`, clears `openedConv`, `namedConv` and
  `openRequest`, and cancels an armed resume. It sends nothing that ends the conversation.
- Callers: button and Cmd+N (`helper/MainWindow.swift:279-280`), Ask box menu item and Cmd+N (`helper/AskBox.swift:229`,
  `:253`), palette (`Palette.swift:181`), a heard command (`AppClient.swift:511`), `openConversation`, `openRow`.
- The listener already has the end step. `Assistant.endConversation()` (`src/voice/assistant.ts:487-490`) sets
  `conv = null` (a new Conversations id next time) and ends the runner. The warm runner
  (`src/voice/conversation.ts:499-502`, `endProcess` at `:549-562`) kills its Claude process, then
  `Conversation.reset()` (`:234-238`) deletes the session id file `voice/conversation.json` first, then the gate
  state `voice/conversation-state.json` (private reads, trusted hosts). Esc and `chat.stop` use it
  (`src/app/server.ts:725-727`), and so does a memory change (`memoryChanged`, `server.ts:667-671`).

## Design

### 1. The message

- New request `chat.new {}`. Answer `{type: "ok", ended: "now" | "after"}` (`after`: a command was running).
- Both sides: `src/app/protocol.ts`, `helper/AppProtocol.swift`, `test/fixtures/app-protocol-v1.jsonl`. No bump.
- No existing message fits. `chat.stop` cancels the running command, which #757 forbids. `chat.resume.cancel` drops
  only an armed resume. `history.clear` deletes the whole Conversations list.
- Older listener: unknown types are ignored with no answer (`server.ts:353`). The helper's request times out; New
  chat logs it and shows nothing, so the window clears as today.
- Older helper: never sends it; nothing changes. Helper: `newChat()` stays the view part; a new `startNewChat()`
  calls it and sends `chat.new`; only the owner's New chat actions above call it. A heard command is already
  running, and `openConversation` and `openRow` open an old chat (`chat.resume`): they keep `newChat()`.

### 2. What is cleared, and why that is safe

`chat.new` calls the existing `endConversation()`: the Conversations id, the session id (so no `--resume`), the warm
Claude process, and the gate state file with its private reads. Clearing private reads loosens the gate, so the old
context must die in the same step. It does:

- `--resume` comes only from the session id file (`src/voice/claude.ts:313`). `reset()` deletes that file first.
- The warm process holds the old context. `endProcess` kills it before `reset()` runs (chained on `ending`). A
  prewarm after that spawns a new process with a new session and a fresh gate.
- Each Claude process gets its own fresh `serve --instance` with the gate in memory (`claude.ts:218-224`,
  `src/voice/warm-claude.ts:243-245`). It ends with that process. No serve outlives its Claude process.
- With the plain runner nothing lives between commands. If deleting the state file fails, the session id is
  already gone: a fresh context with old reads, which is stricter.
- Reopening the old chat from Conversations starts with `--assume-private-read` (`claude.ts:245-248`).

### 3. Who may send it

Window only: `isWindow(sock)` (`server.ts:464-466`), as for `chat.edit` and `browser.set`. Any other client gets
"Only the Stephen window can start a new chat." The model has no app.sock tool, and no voice intent or phone path
maps to it; a test pins that no tool registry entry or voice intent sends it. Trust line as for `permissions.set`:
a local process that says hello as the window can send it, and gains only a forgotten chat.

### 4. Timing

- A model command runs: the end waits. The test is not `queue.busy()`, which is also true during a spoken timer
  alert (`announce`, `assistant.ts:469-479`) and a capture with no result; neither calls `commandEnding()`, so a flag
  set then would stay set and the next message would still get the old chat. The test is a new `Assistant.inCommand`,
  true from the start of `command()` until just before its `onDone` (`assistant.ts:286-291`), and cleared in its
  `finally`. If true, set `endAfterCommand` (the `memoryChanged` flag) and `commandEnding()` (`server.ts:280-285`)
  ends the conversation; a `command()` that throws before `onDone` ends it from that `finally`. If false, end now:
  during an alert or a capture no model run holds the old context. Unlike `memoryChanged`, `chat.new` does not also
  end at once: on the warm runner an end during a run kills it. The reply still shows, in the new chat view.
- A question waits for Allow or Deny: `confirms` (`server.ts:194`) are not tied to the conversation. New chat does
  not settle, answer or remove a card.
- Clicked twice: safe; `endConversation()` never throws and the flag is a boolean. A voice follow-up in its 3
  minutes ends too: voice and the window share one conversation.

Known limit: the waiting end lives in memory only. New chat is clicked while a command runs, and the listener is
killed before that command has ended: with `voice.warm` off, the next message can still continue the old chat inside the
3 quiet minutes. It then keeps the private reads too, so Stephen asks more, not less. When `chat.new` cannot reach the
listener at all, the old conversation goes on the same way: the window clears, and the helper writes one log line.

### 5. What stays

Jobs (own `--session-id`, `src/jobs/manager.ts:595`), timers, memory, `permissions.json` rows, settings and the
Conversations list (`<home>/history/*.jsonl`).

### 6. Threats, tests and Mac steps

| Threat | What stops it |
|---|---|
| Page text makes the model start a new chat to drop the taint | No tool or intent sends `chat.new`; window only |
| Old context survives while the reads are gone | One step: process killed, session id deleted, then reads |
| New chat cuts off a running command or answers a card | End deferred while a model command runs; confirms untouched |
| A local process sends `chat.new` | Same trust line as the window; it can only make Stephen forget |

Tests:
- `test/app/server.test.ts`: idle ends once and answers `now`; during a command answers `after`, ends at
  `commandEnding`, and the command is not cancelled; during a timer alert and during a capture with no result it
  answers `now` and the next message is fresh; a gate socket and a non-window client are refused; twice is fine;
  a card stays.
- `test/app/protocol.test.ts`, `test/helper/app-protocol.test.ts`, the fixture: the pair.
  `test/voice/warm-runner.test.ts`: after the end, no resume and a new process; a racing prewarm gets a fresh one.
- `test/voice/followup.test.ts`: a follow-up without New chat stays one; after `chat.new` the next command has a new
  conversation id and no `--resume`. `test/e2e/followup-state.int.test.ts`: the state file is gone.
- Helper: the button, Cmd+N in the window and the Ask box, and the palette send `chat.new`; a heard command,
  `openConversation` and `openRow` do not; a timeout from an old listener shows nothing.
Mac steps (owner): (1) In the window: "My test word is banana. Just say ok." Click New chat, ask "what is my test
word?": Stephen does not know. (2) The same in the Ask box with Cmd+N. (3) Click New chat while a long command
runs: it finishes and its reply shows; the next message is fresh. (4) With an Allow card waiting, click New chat:
the card stays and works. (5) Jobs, timers and the old chat in Conversations are unchanged.

## Answered by the owner (2026-12-16)

1. Build the `chat.new` message as above: yes.
2. Allow New chat while a command runs, with the new chat starting when it is done: yes.
3. New chat also ends a voice follow-up (the 3 minutes after a spoken command): yes.
