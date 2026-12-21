# Design note: #548, open a conversation by clicking it, rename it by its name

Status: approved by the owner on 2026-12-03, with all four decisions below. Code: #561, #562, #563, #564.
Describes `qa` on 2026-12-03. Requirement: issue #548 (part of #551, the 0.1.4 goals). Related:
#293 (edit inside a past conversation), ADR-007 (conversation store and resume), ADR-010 (edit and resend). Reviewed once by an independent agent; its findings are folded in.

## What the owner asked for

From #548, in his words:

- "Clicking a conversation row opens it in the main page. No Edit or Open in chat buttons on the row."
- "The conversation name is at the top. Clicking the name lets me rename it right there."
- "At most one small arrow or icon per row, only if it is truly needed."
- "Simple code: fewer buttons, fewer states."

From the #551 polish plan, item 5: "Home's Recent rows open their conversation the same way."

## What exists today

| Piece | Where | What it does |
|---|---|---|
| Conversations list | `helper/ConversationsPage.swift` | One row per command (what you asked), in day groups. A click opens the row in place: the reply, the steps, Edit, "Version N of M", "Delete this version", Open in chat. |
| Open in chat | `ConversationsPage.openInChat`, `AppClient.resumeConversation` | Starts a new, empty chat (`newChat`) and arms a resume (`chat.resume`). Home and the Ask box say "Continuing an earlier chat". The old turns are not shown. |
| The armed resume | `src/history/resume.ts` `ResumeArm` | Which conversation the next window message continues. One use: `take()` clears it. Also cleared by Cancel, New chat, any command that is not from the window, and after 10 minutes. |
| A resumed command | `src/voice/index.ts`, `src/history/resume.ts` | Starts a new conversation with a new `conv` id and `--assume-private-read`. The last 10 turns of the old one's branch view (`branchView`) go in as quoted data. |
| History in the app | `history.list`, `AppClient.refreshHistory` | Newest 50 lines, with "Load older". No filter by conversation. |
| Edit and resend | `ConversationItem` editor, `AppClient.editMessage`, `chat.edit` | Edit on your saved message, inside an opened row. A heard message shows where it came from first (`editSourceLine`). |
| Chat title | `AppClient.threadTitle` | Your first message, cut at 40 characters. Shown on Home and in the Ask box menu. Not stored. |
| Home Recent | `HomeView.recentChats` | The 3 newest lines (not conversations). Only "View all" acts. |
| Try again | `ChatThread.retryableText` | Re-sends your last message, only if its bubble is `.typed`. |

What is missing: a way to read one whole conversation, showing it in the main page, one row per conversation, and
a stored name.

## What the user sees

### Conversations page

- **One row per conversation**, not per command. The row shows two things only: the conversation's name on the
  left, and when it last changed on the right, in words ("35 minutes ago", "Yesterday", "Monday"). No facts line,
  no status word, no icon and no day headings. Newest first.

  ```
  Presentation prep and project review                                35 minutes ago
  ──────────────────────────────────────────────────────────────────────────────────
  Play some lofi                                                         1 hour ago
  ```
- **Click the row** and the conversation opens on Home: every saved turn of it, with its steps, as a normal chat.
  The composer is under it.
- **Nothing else on the row.** No Edit, Open in chat, version or delete buttons, and no arrow: the whole row is the
  button, and it highlights on hover like the sidebar rows.
- Search and the All, Refused and Failed chips stay above the list. A conversation matches when any of its turns
  matches. A refusal or failure shows inside the opened chat, where it happened, not on the row.
- A line saved before conversation ids existed (no `conv`) is a one-turn conversation. It opens read only: no
  rename, no Edit, and the next message starts a new chat.

### Home, with an opened conversation

- The top bar shows the conversation's name, then New chat.
- **Click the name** and it becomes a text field with the name selected. Return or a click elsewhere saves it. Esc
  puts the old name back. An empty name goes back to the first message.
- The old turns look like any chat, with no Try again.
- **The first message you send** from the window (Home or the Ask box) continues this conversation. Opening a chat
  only shows it. Nothing is armed until you send, so there is no 10 minute timer and no "Continuing" line to cancel.
- New chat (and Cmd+N) leaves the opened chat; the next message starts fresh.
- A wake word or phone command while the chat is open starts a new chat in the thread, as the listener already
  does (a command that is not from the window never continues an earlier chat).
- **Edit** moves onto your own saved message in the thread: a small pencil on hover and for VoiceOver. A heard
  message shows where it came from first, as today. The version switch and "Delete this version" (with its confirm)
  sit under the edited message.

### Home Recent

- The 3 newest conversations, in the same two-part row (name, time). Each row opens its conversation. "View all"
  stays.

### Ask box

- It shows the same thread as Home, so it shows the opened conversation and its name in the menu. Its
  "Continuing an earlier chat" line goes away with Home's.

## How it works

1. **Read one conversation.** A new read-only app.sock request, `history.conversation {conv}`, answers
   `{type:"history", entries}` with that conversation's branch view: `branchView(history.all(), conv).lines`, the
   same lines a resume quotes from. So the screen shows exactly what the model would be given (the last 10 of them).
   Capped by `fitList` like `history.list`. Nothing in it writes.
2. **The list.** The helper groups the loaded `history.list` pages by `conv`. The row's time is the newest turn's
   time, so the loaded pages are always enough for it. The opened chat is always complete, because it uses step 1.
3. **Opening.** A row click calls one helper function, `openConversation(conv)`: `newChat()` first (it hides
   everything before it), then `history.conversation`, then the turns go into the thread as bubbles with
   `source: .stored` (a new `ChatBubble.Source` case). It sends nothing to the model and arms nothing. The helper
   remembers `openedConv`.
4. **The first Send.** If `openedConv` is set and no message has been sent since opening, `sendChat` sends
   `chat.resume {conv}` and then `chat.send`, on the same socket, in that order. After that the chat behaves like
   any chat. This is the one change to the resume entry point: it moves from the Open in chat button to the owner's
   first Send of an opened chat. Both are owner clicks in the window.
5. **Leaving.** New chat, or a heard command (wake word, F5, phone) arriving while `openedConv` is set, clears it
   and starts a new chat at that point.
6. **After the first new reply.** The resumed command has a new `conv` id (ADR-007 rule 5, unchanged). On its
   `chat.done`, the helper refreshes history, finds the line whose id is the command's `entryId`, reads its `conv`,
   and copies the name to it. The old conversation stays as it was. ponytail: the continued chat is a second row,
   and resuming that row later quotes only its own turns, so the start of the old chat is not in the model's text. A
   `resumedFrom` field linking the two is the upgrade (a history and protocol change).
7. **The name.** Stored by the helper in its own settings (`UserDefaults`, key `conversationNames`, a map from
   `conv` to name). One line, at most 60 characters, shown with `Text(verbatim:)`. "Clear history" clears it.
   ponytail: names of conversations that expired after 7 days stay until then (a few bytes each); not in the data
   export and not seen by the phone or the CLI. Move it to the history store if either needs it.

## Safety

| Risk | What stops it |
|---|---|
| Text from a page or an email, kept in an old reply, acts when the chat is opened | Opening sends nothing and arms nothing. Continuing uses ADR-007 unchanged: quoted data, `--assume-private-read`, no old approval. |
| A button sends stored text | Stored bubbles are `.stored`, so no Try again. Edit sends only the owner's new text, through the existing `chat.edit`. |
| Just looking at an old chat continues it | Nothing is armed on open. Only the owner's first Send arms, right before it sends. |
| The screen and the model disagree about the old turns | Both read the same branch view (step 1). |
| A wake word or phone command continues the old chat, or lands in it unseen by the model | `ResumeArm` already clears on any command not from the window; the helper also leaves the opened chat (step 5). |
| Edit on heard words | Edit only on saved bubbles, and a heard one shows its source line first (ADR-010, as today). |
| The name reaches the model | It never leaves the helper and is in no app.sock request or prompt. Capped and shown verbatim. |

**[DEV REVIEW] and the full suite:**

- PR 1 adds an app.sock request (`src/app/protocol.ts`, `src/app/server.ts`, `helper/AppProtocol.swift`) and moves
  the resume entry point. It also changes `helper/AskBox.swift` (the Continuing line). All of these except the entry
  point are on the CI safety list. ADR-007 rule 1 gets a one-line amendment: "an owner's first Send in the window,
  after opening an earlier chat, and nothing else".
- PR 3 changes `helper/Components/ChatThread.swift` (on the CI safety list).
- PR 2 and PR 4 touch no safety path. Their [DEV REVIEW] is not needed.

## The PRs, in order

Each one is small and shippable on its own. Edit and "Delete this version" never disappear: PR 3 lands before PR 4
removes them from the row.

1. **Open a stored conversation on Home.** `history.conversation`, `openConversation`, `.stored` bubbles, resume on
   the first Send, leaving on New chat or a heard command, the Continuing lines removed. Wired to the existing Open in
   chat button. Tests: the TS mirror and fixture for the new request; it returns the branch view and writes nothing;
   stored bubbles have no Try again; opening sends no `chat.send` and no `chat.resume`; the first Send sends
   `chat.resume` then `chat.send`, the second Send no `chat.resume`; a heard bubble clears `openedConv`.
2. **Rename.** The name in the top bar becomes a field; the `conversationNames` store; the copy to the continued
   `conv`; Clear history clears it. Tests: 60 character cap, empty falls back, Esc restores, the name is in no
   app.sock request.
3. **Edit on your message in the thread.** The pencil, the source line for heard messages, the version switch and
   "Delete this version" with its confirm, on saved `.said` bubbles only. Same `chat.edit` and delete requests.
   Tests: no Edit on a reply, an unsaved bubble or a no-`conv` line; a heard bubble shows its source line first.
4. **One row per conversation.** Group by `conv`; the row click calls `openConversation`; Edit, Open in chat and the
   version buttons leave the row, and so do the facts line, the status word, the chevron and the day headings. Home
   Recent shows the 3 newest conversations and opens them the same way. Tests: grouping, the row holds only the name
   and the time, newest first, chips match any turn, a no-`conv` line opens read only.

Each UI PR has before and after pictures (`scripts/helper-shots`) and lists the owner's two-minute Mac click check
steps, which he runs after merge.

## Decisions (approved 2026-12-03)

1. **One row per conversation** instead of one per command, showing only the name and the time (owner's picture,
   2026-12-03). A name only makes sense for a conversation.
2. **Edit and "Delete this version" move onto your message in the opened chat** (PR 3). The other
   choice is to drop them until #293.
3. **A continued chat is a new row** that keeps the old name, until the two are linked later, for 0.1.4.
4. **Your first Send continues an opened chat**, and just opening it does not. This amends ADR-007 rule 1.

## Not in scope

- Editing any message in a past conversation and carrying on from there (#293).
- Model-written titles (#77).
- Deleting one whole conversation.
- Linking a continued chat to the one it came from (step 6).
