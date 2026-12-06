# Design note: say when an Allow question ran out of time

Status: proposal, no code yet. [DEV REVIEW]. Describes `qa` at 47e143f on 2026-12-06. Issue #649 item B (part of #551).
Cris said yes to the design step only. No code until he says yes to this note.

## The problem

When the safety gate asks "Allow?" in the Ask box and nobody answers, the question times out and the card disappears.
Nothing says what happened. The owner comes back, sees no card and no reply about it, and cannot tell whether Stephen
did the step or not.

The app cannot tell today, because `confirm.end` carries only the question's id. It is sent the same way when the owner
answered, when the question timed out, and when the asking process went away.

## What the user sees

Only when a question times out, one grey info line appears in the chat, in the same style as "Stephen is busy with
another command":

> No answer, so Stephen did not do it.

Nothing else changes. An answered question shows no line (the owner clicked, so they know). A question that ends
because the asking process went away shows no line either (Cris approved the timeout line only).

## What exists today

| Piece | Where | What it does |
|---|---|---|
| `confirm.ask` relay | `src/app/server.ts` `ask()` | Gives the question a random `confirmId`, pushes `confirm` to every Ask box, starts a timer of `timeoutMs`. |
| `settle(confirmId, outcome)` | `src/app/server.ts` | Called by an answer (`approved` or `declined`), by the timer (`declined`), by the asker leaving (`null`) and by the last Ask box leaving (`unavailable`). Sends `confirm.result` to the asker and `confirm.end {confirmId}` to every Ask box. |
| Confirmer chain | `src/safety/confirm.ts` | The first outcome that is not `unavailable` wins. `declined` is final: no dialog fallback. |
| Gate | `src/safety/gate.ts` ~338 | `allowed = confirmation === 'approved'`. A timeout is `declined`, so the action is not done. |
| Ask box | `helper/AppClient.swift` ~508 | `confirm.end` removes the card. Nothing else. |
| Allow and Deny | `helper/AppConfirm.swift` | A click removes the card at once, then sends `confirm.answer`. |

So the line is true: a timed out question always means the action was not done.

## The change

### Protocol (additive, `src/app/protocol.ts`)

`confirm.end` gets one optional field:

```
{type:"confirm.end", confirmId, reason?: "answered" | "timeout" | "gone"}
```

- `answered`: settled by a `confirm.answer` (Allow or Deny).
- `timeout`: settled by the relay's own timer.
- `gone`: the asker left, or no Ask box is left.

Additive: an older helper ignores the field (Swift's decoder skips unknown keys, and `reason` is read as an optional
string). An older listener sends no reason, and the new helper then shows nothing, as today.

### Listener (`src/app/server.ts`)

`settle()` takes the reason from its caller. The timer passes `timeout`, `confirm.answer` passes `answered`, the
close handlers pass `gone`. About five changed lines. `confirm.result` to the gate does not change.

### Helper (`helper/AppProtocol.swift`, `helper/AppClient.swift`)

- Decode `reason` as an optional string.
- On `confirm.end` with `reason == "timeout"`, and only when this client was shown that `confirmId` (it got the
  `confirm` push), add one `.info` bubble with the fixed text above. Any other reason, a missing reason, or an id this
  client never showed: remove the card only, as today.
- The helper keeps the ids it was shown in a small set, cleared when the line is added or the card ends, and on
  disconnect, where `confirms` is already cleared (`helper/AppClient.swift` ~424).

## Safety review points

1. **The text is fixed in the app.** Nothing from the wire is shown: not the title, not the body, not the reason. An
   unknown reason value does nothing.
2. **The line never says more than is true.** `timeout` is sent only from the timer path, which settles as
   `declined`, which the chain treats as final and the gate refuses. A test pins all three links.
3. **Only the listener sends pushes.** A client cannot send `confirm.end` to another client. The helper reads pushes
   only from its own app.sock connection (a private socket, `src/lib/private-socket.ts`).
4. **The race with a late click.** The owner clicks Allow just as the timer fires. The click removes the card, the
   answer gets "already gone", and the timeout `confirm.end` arrives. Because the helper still knows it was shown that
   id, it adds the line. That is correct: the step was not done. Today this case is silent, so the change makes it
   more honest.
5. **No new write.** The line is a chat bubble in memory only. It is not saved to history, memory, timers or jobs, and
   the model never sees it.
6. **Nothing can approve.** The change touches only how a question ends in the UI. Allow stays a click. A timeout stays
   `declined`.
7. **Several Ask boxes.** Every box that showed the question gets the line. Fine: each one saw the card disappear.
8. **The last Ask box leaves.** Then the question settles as `unavailable` and the gate falls back to the dialog, which
   may still run the step. That end must carry `gone`, never `timeout`. No box is left to get the push, so the test
   checks the reason passed to `settle()` (or keeps a second box connected).
9. **Two questions time out together.** Two identical lines appear, in whichever chat is open. Accepted: each line is
   true, and this is rare.

## Files and paths

All are safety paths (`scripts/safety-paths.mjs`): `src/app/protocol.ts`, `src/app/server.ts`,
`helper/AppProtocol.swift`, plus `helper/AppClient.swift` for the bubble. The PR needs `[DEV REVIEW]`, an independent
Opus safety review and the full suite locally (`npx vitest run`) with the load average in the body, since app.sock is a
contract.

## Tests

- `test/app/`: the timer settles with `confirm.end {reason:"timeout"}`; an answer with `answered`; the asker closing
  with `gone`; the last Ask box leaving settles with `gone` and `unavailable`, never `timeout` (point 8); the gate still
  gets `declined` on timeout.
- `test/safety/`: a `declined` from the app confirmer does not fall through to the dialog (pins point 2).
- `test/helper/`: a Swift logic check: `timeout` for a shown id adds exactly one `.info` bubble with the fixed text;
  `answered`, `gone`, no reason, or an unknown id add none.

## Not in this change

- The model is told "The user declined" on a timeout (`src/safety/gate.ts`). That is not quite true; a separate
  wording change could say "The user did not answer". It touches model-facing text (a contract), so it needs evals.
- The macOS dialog path (used when no Ask box is open) has its own timeout and shows nothing in the app. Out of scope.

## Click steps for Cris (after the code PR merges)

1. Start Stephen and open the Ask box.
2. Ask for something that needs your OK (for example, send a test email to yourself).
3. Do not click. Wait for the question to time out.
4. The card goes away and one grey line says "No answer, so Stephen did not do it." The email was not sent.
5. Ask again and click Deny: the card goes away with no grey line.
