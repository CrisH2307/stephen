# Always allow: the Send click on AI chat sites (#547, design note)

Status: revision 3, 2026-12-16. Approved as a design note on #755 after the independent review (D1 to D5, flags A,
B, E). The owner answered the three questions on 2026-12-16 (under "Answers"). #745, #746, #753 and #754 are merged
into qa (6f68908a), without the click words. No code yet: the code, the helper words included, comes in its own
`[DEV REVIEW]` PR. Parent note: [ALWAYS-ALLOW.md](ALWAYS-ALLOW.md).

## For Cris

- Today a saved Always allow on an AI chat site covers pressing Enter in the chat box. When Stephen clicks the Send
  button instead, it still asks. On 2026-12-14 you said "Cover send".
- This note says how Stephen can tell that a button is the chat box's own Send button, and offers nothing when it
  cannot tell. It stays on the same four sites: gemini.google.com, chatgpt.com, chat.openai.com, claude.ai.
- Your decision (2026-12-16): a Send click is remembered only right after Stephen typed into that same chat box,
  with no other step on that tab in between (B). It has its own saved row next to the Enter row, so your existing
  Enter rows do not quietly grow (R1). Only send words count, so "Submit" or "Post" next to the box still asks.
- Every other rule stays: never words, money words, payment frames, other sites, and "asks again after reading your
  mail" all still apply.
- What it adds for you: fewer cards when the model clicks Send instead of pressing Enter. #754 already tells the
  model to use Enter, so this is the fallback, not the main path.
- What is left for this note is only your merge yes. The code comes later in its own PR.

## Requirement

From #547 and the owner decision "Cover send" (2026-12-14, a design go, not a merge): on an AI chat host, a saved
Always allow also covers clicking the chat box's own Send button. The limits of the parent note hold: Allow, Deny
and Always allow are clicks only; payments, passwords, deleting and sending money always ask; every saved choice
shows in Settings and can be undone.

How it is verified: unit tests in `test/safety/` and `test/page/` (listed under "Tests"), the full local suite (a
safety path and a contract change), and one real Mac run (step 12.5b below).

## What happens today

- A click fires `high-risk-click` when the button's name, text or `aria-label` has a high-risk word, or when it is a
  submit control (`highRiskReason` in `src/safety/classify.ts`, the rule in `src/safety/policy.ts`). "Send message"
  matches the word "send".
- `REMEMBERABLE_RULES` holds only `high-risk-key`, so a click ask never offers Always allow
  (`canRemember` and `canRememberHost` in `src/safety/remembered.ts`).
- The ElementInfo of a clicked button (`describe` in `src/page/runtime.ts`) says nothing about a chat box. It has
  `isSubmit`, `inForm` and `formAction`, and `formSummary` for a button in a form. `formSendButtons` is filled only
  for an editable field.
- The owner run of 2026-12-14 on Gemini: Enter was remembered and sent, then the model clicked what it took for
  Send. It was "Stop response" and cut the reply. #754 handles that with result text and a server instruction ("use
  Enter, not a click on Send").

## Real page facts (read 2026-12-14 in Claude's own browser pane, signed out, never the owner's browser)

| Site | Chat box | Send button | Tie between them |
|---|---|---|---|
| gemini.google.com | `div.ql-editor`, contenteditable, role textbox, "Enter a prompt for Gemini", in no form | "Send message", no type, in no form. Becomes "Stop response" while a reply is written | Their nearest shared parent is 5 levels above the button. It holds 11 buttons, one with "send" in its label, and 2 contenteditable areas: the box and Quill's hidden `div.ql-clipboard` (width 0, height 1, `tabindex=-1`) |
| chatgpt.com (signed out) | `textarea` "Chat with ChatGPT", in a form posting to `/unauth-mweb/conversation` on the same host | "Send message", `type=submit`, the form's only submit control, there even while the box is empty | Same form. The nearest shared parent is 7 levels above the button |
| chatgpt.com (signed in, from the #753 hand-over) | the box sits in a form with no `action` | the send button appears only after text is typed, a submit control of that form | Same form |
| claude.ai | not read (needs a sign-in; agents never sign in) | | The Mac run records it |

## Design

### (a) Scope, and how Stephen knows the button is the chat box's Send

The rule: a `high-risk-click` may use an Allow row only when all of these hold.

1. The host is one of `AI_CHAT_HOSTS`. No other host, public or private, gets a click row from this note.
2. The step is a `click`. Enter or Space on a focused button (also `high-risk-click`) still asks every time.
3. The word that fired is a send word. A new list `SEND_WORDS`, a subset of the two can-remember lists in
   `src/safety/classify.ts`, kept in the same split: whole words from `HIGH_RISK_CAN_REMEMBER` (send, send now,
   envoyer, enviar, invia, inviare, senden, absenden, versenden, verzenden, versturen, отправить) and substrings from
   `HIGH_RISK_CJK_CAN_REMEMBER` (送信, 发送, 傳送, 전송, 보내기). Not submit, post, publish, comment, forward, reply all. A button that fired only
   because it is a submit control (`form submit`, no word) asks.
4. The page reports the button's chat box, and that box passes every check Enter into it would pass today
   (`canRemember` for `high-risk-key` on the same request with `kind: 'type'`, `key: 'Enter'` and the box as the
   element). So the never checks of the box, its form and its frame are the ones already reviewed.
5. Stephen itself typed into that same box just before (the session link, choice 1 below).

How the page reports the chat box: a new optional field on ElementInfo, `composer`, filled by `describe` for a
button-like element that is not editable. It holds the box's own ElementInfo (built by the same `describe`, so it
carries `formSendButtons`), the box's existing ref (below, "How the box is identified") and how it was tied,
`'form'` or `'near'`. It is null when no tie below holds. The matcher checks the shape of `composer` the way
`isFormButton` checks a form button, so a wrong shape says no instead of throwing. `composer` stays out of the audit
line and the card.

- With a form (ChatGPT): the button is a submit control of form F (`button.form === F`, the same test
  `formSendButtons` uses). F holds exactly one message editor that counts (below). That editor is the composer. The
  Enter check then runs `formSendIsPlain` on F, so every submit control of F must have a readable label with no
  never word, and F and each `formaction` must post to the same host over https.
- Without a form (Gemini, likely claude.ai): the button is in no form. Walk up from the button at most
  `MAX_COMPOSER_UP` parents (8 as a start: Gemini needs 5; the Mac run sets the final number) to the first parent
  that holds a message editor that counts. That parent holds exactly one such editor, the editor is in no form, and
  that parent holds no other control whose label has a send word. The editor is the composer.
- A message editor counts when it is a `textarea` or a contenteditable host (`isTextField` minus single-line
  inputs), is not disabled, has a box wider and taller than 1 pixel, and is not `tabindex=-1`. That drops Quill's
  hidden clipboard on Gemini.
- Both ties stay in one document or one shadow root, like `formSendButtons`. A button and a box in different roots
  get no tie.
- No tie inside a dialog: when the button or the box sits in a `dialog` element, or under an ancestor with
  `role="dialog"`, `role="alertdialog"` or `aria-modal="true"`, `composer` is null. A chat box is never in a
  dialog, so this costs nothing, and a "Send feedback" dialog with its own text box and Send button always asks.
- Labels are read whole or not at all, with the same 200-character limit and `labelCut` rule as `formSendButtons`.
- When any step is in doubt (no editor, two editors, two send buttons, the walk passes the limit, a dialog, a cut
  label, a box with no ref yet, a page error), `composer` is null and the step asks with two buttons, as today.

Choice 1: how tight is the tie?

| Option | What it lets through | Cost |
|---|---|---|
| A. Structure only (the tie above) | a click on the provider's own Send next to a box, whatever is in the box: a draft the site restored, or text a link put there (`chatgpt.com/?q=...` fills the box) | least code |
| **B. Structure plus session link (chosen, 2026-12-16)** | only a click right after Stephen typed text into that same box, with no other step on that tab between | the gate keeps one small record per tab; a "send what I typed earlier" command asks |
| C. Per-site markers (`data-testid="send-button"` and the like) | the same as A on the sites it knows | breaks when a site changes its markup, and every redesign needs a `[DEV REVIEW]` PR. Rejected |

The session link in B, exactly:

- Set: only by a `type` step into a message editor that typed at least one character, pressed no key (no submit),
  and finished without error. The gate check runs before the action, so the record is set after the action returns,
  not at the check: a type that then failed (a stale ref, a box that went away) typed nothing and sets nothing. An
  empty type sets nothing, so a draft the site restored or text a link put in the box is never sent by a remembered
  click. A type that also pressed Enter sets nothing.
- The record is `{tab, ref, pageUrl}` for that tab, one per tab.
- Cleared: by every gate check on that tab that is not a read, whatever its outcome: approved, allowed, declined,
  refused by a Block row, unavailable (no one to ask), or denied by policy. A step the owner declined did not act,
  but it still clears the record. Example with #753 on ChatGPT: the text is typed, the card asks about Enter, the
  owner clicks Deny. The text is in the box, and the declined Enter cleared the record, so a Send click right after
  asks. A navigation or a new page URL clears it too.
- Used: the click is rememberable only when the box's ref in `composer` equals the recorded ref and the page URL is
  the same. The click's own check then clears the record, so one type covers at most one remembered click.
- Scope: a voice command runs its own `stephen serve`, so there the record lives for one command. A chat client
  keeps one process for the whole chat, so there it means "with no other step on that tab in between". The record
  is never written to the session state file.

How the box is identified: by the number the page already gave it, read by element identity. The page looks up the
box in its ref table (the `byEl` entry, checked against `byN` so the number still points at that element) and
mints nothing. It does not call `refFor`, which mints a new number and drops the old one when the box's role or
name changed; that would break the match and make the model's own ref stale as a side effect of describing a
button. A box with no number yet gives `composer` null (Stephen typed into it, so it has one in the normal case).
Two equal numbers point at the same element within one document. Across documents a number is never reused: each
document's runtime starts its numbers above the tab's high-water mark for that frame (`seed` from `hw` in
`src/page/frames.ts`, finding #8), and every number the gate holds was returned to Stephen and so raised that mark.
A page that reloads itself, which the gate does not see, therefore gets new numbers, the recorded ref names nothing
in it, and the click asks.

Option 0, not picked: leave the rule as it is and rely on #754 telling the model to press Enter. It lets nothing new
through. A click still asks. It stays the fallback if the code shows the tie too weak.

### (b) Never checks (all of them run on the live request at every use)

- Same host: `rowHost` on the click request. The page and the button's frame are https on the default port and the
  same host. The composer's `frameUrl` must equal the button's `frameUrl`.
- No payment frame: `isPaymentFrame` on the page, the button's frame and the box's frame.
- The button's labels (`name`, `text`, `ariaLabel`, `labelText`, `placeholder`, `nameAttr`, `idAttr`) pass
  `hasNeverWord`: no never word, no money word, nothing that reads as a secret. "Send money" asks.
- If the button is a submit control, its own `formaction` posts to the same host (covered: it is one of F's submit
  controls, so `formSendIsPlain` reads it).
- The box passes the Enter check (point 4 above): a message editor, not a secret field, no never word, and the form
  rule if it is in a form.
- Session taint, the same as Enter: no private read on another host in this conversation
  (`taintFromOtherHosts(reads, host)` is empty). The Gemini sign-in frame exemption applies as it does for Enter.
- Only full-trust commands use a row (the window, F5, a chat client). Wake word and phone never do. With
  `safety.confirm = "deny"` no Allow row applies. Block rows refuse, as today.
- A Stop or Delete style control never matches. "Delete" is a never word, so it asks. "Stop response" has no high-risk
  word, so no rule fires at all and no row is read; it also fails point 3. A stale ref that now points at Stop is
  described again right before the click, so the live label decides. (Clicking Stop without asking is today's
  behaviour and #754's subject, not this note's.)

### (c) Row shape

Choice 2: one row or two?

| Option | What Settings shows | What an existing Enter-only row does | What it lets through |
|---|---|---|---|
| **R1. Two rows, `(host, high-risk-key)` and `(host, high-risk-click)` (chosen, 2026-12-16)** | two rows for a site: "Press Enter to send" and "Click Send in the chat box" | stays Enter only. The first Send click on that site asks and offers its own Always allow | only what the owner clicked, per row |
| R2. The Enter row covers the Send click too | one row, renamed "Send a message" | grows to cover clicks with no new click from the owner | a click on rows saved when the card said "Press Enter to send" |
| R3. A new rule id, `chat-send`, that covers both | one row "Send a message" for new saves; old Enter rows stay Enter only | stays Enter only | the same as R1 for new saves; adds a rule id that the policy never fires, mapped in the matcher |

Why R1: a saved row then never covers more than the words on the card the owner clicked. It needs no change to the
row format, the reader, the writer or app.sock: `rule` is already any id that passes `isRowRule`. The card for a
click offers only the click pair, because the offer is one pair per fired rule (`offerablePairs`).

The write-time floor changes with it. `canRememberHost` today accepts every rule in `REMEMBERABLE_RULES` on any host
that is not private. For `high-risk-click` it must accept only the four `AI_CHAT_HOSTS`, with no sensitive entry
matching. Otherwise a lying gate could get a click row saved for a public shop. A test pins this.

### (d) Wording that changes (all in the code PR; #745, #746 and #754 are merged without the click words)

- `helper/AppConfirm.swift` (from #745): `REMEMBER_RULE_WORDS` gains `"high-risk-click": "Click Send in the chat box"`. The
  card line reads "Click Send in the chat box, on gemini.google.com". Today an unknown rule gets no offer, so until
  the helper knows the words the card shows two buttons, so the words ship in the same code PR as the matcher.
- The Settings list file added by #746: the Settings row reads "Click Send in the chat box, since (date)", and
  VoiceOver reads the same. Today a row with an unknown rule is counted, not drawn.
- `src/server/instructions.ts` (from #754): the clause "an Always allow the user saved for that site covers Enter only"
  is deleted in the code PR, and "use Enter, not a click on Send" stays. The model does not need the exact condition
  under which no card shows. Until the code PR lands the clause is true and stays. The Stop sentence stays.
- `docs/design/ALWAYS-ALLOW.md`: the "For Cris" bullet on the AI chat exception, the `high-risk-click` row of the
  rule table, "What a list host may remember", and the write-time floor paragraph.
- `docs/design/REQUIREMENTS.md` F8 row (as #746 left it): "Always allow for Enter to send" becomes "Always allow for
  Enter to send, or for a Send click right after typing".
- The saved line "Saved. Stephen will not ask before this again." does not change.

### (e) Threats

| Threat | What stops it | What is left |
|---|---|---|
| A page labels another button "Send" | Only the four providers' own pages, same host, https; sandboxed previews (Claude artifacts, Gemini canvas, ChatGPT code previews) are frames on other hosts, so `rowHost` is null. Chat answers are rendered markdown, not buttons. The tie needs a real message editor next to the button, and Stephen's own typing into it just before | A dialog never ties, so a "Send feedback" dialog asks. An "edit message" box outside a dialog is covered right after Stephen typed into it; it sends an edited prompt to the same provider. A connector's "Send email" chip has a send word: the "one send control under that parent" rule and the form test cover it when the chat's own Send is present, and the Mac run checks one if the owner has one |
| A Send control submits something other than the chat message | Form tie: every submit control of the form is read, labelled and posts to the same host (`formSendIsPlain`). Uploads ask on their own (`upload`). No-form tie: same limit as Enter today, page script decides what the click does | Files the user attached by hand go with the message. Page script can do anything on its own host, as for Enter |
| Page text steers the model to click | Choice B: only right after Stephen typed text into that box, with no other step on that tab between; a declined step clears it. No other private read on another host. Full trust only. A Block row or Ask in Settings stops it | The same residual as Enter in the parent note: injected text in the chat can steer the model to type and send a prompt the owner did not ask for, and an AI with connected tools could act on it |
| A lying gate puts a click pair for another host in `rememberable` | `canRememberHost` accepts `high-risk-click` only on the four hosts; `canRemember` runs on the live request at every use | Same trust line as the parent note: a local process can already write `~/.stephen` |

### (f) Tests and the Mac step

Unit tests, `test/safety/remembered.test.ts` (Opus writes them with the code):

- Remembered, one each of the four hosts: a click on "Send message" with a `'near'` composer (Gemini shape) and with
  a `'form'` composer (ChatGPT shape), right after a type of text into that box that finished ok.
- Asks: a public host; a `sensitiveDomains` entry on the host; http; a port; the button in a frame of another host;
  the box in another frame than the button; a payment frame; "Send money"; "Submit", "Post" and "Publish" labels; a
  submit control with no label word; no `composer`; a composer that fails the Enter check (a secret-looking box, a
  form whose other submit control says "Delete", a form posting to another host); no type before the click; a type
  into another box; an empty type (no character); a type that failed after its check; a type with submit; type,
  then a declined Enter, then the click (the #753 Deny case); a step refused by a Block row between; any other
  non-read step between; a second click after one remembered click; a page URL change between; a recorded ref that
  no longer names an element; a `composer` of the wrong shape; a private read on another host; Enter
  or Space on the focused button; wake trust; confirm mode "deny".
- A Block row for `high-risk-click` refuses; an Enter-only Allow row does not cover the click; a click row does not
  cover Enter.
- `canRememberHost`: `high-risk-click` refused on a public host, accepted on each of the four, refused with a
  sensitive entry.
- `offerablePairs` offers `[{host, 'high-risk-click'}]` on a passing click and nothing otherwise.

Page tests, `test/page/` (runtime against small HTML fixtures): the ChatGPT form shape gives `'form'`; the Gemini
shape with a hidden `ql-clipboard` gives `'near'`; two visible editors give null; two send buttons give null; a walk
past `MAX_COMPOSER_UP` gives null; a button and box in different shadow roots give null; a cut label gives null; a
feedback-dialog shape (textarea and Send inside a `dialog`, `role="dialog"`, `role="alertdialog"` or
`aria-modal="true"`) gives null; a box whose name changed after it got its number still gives that same number, and
describing the button mints no number; a box with no number gives null.

Gate cases added to `test/safety/gate-remembered.test.ts`: the record is set only by a finished type with at least
one character and no key; it is cleared by every non-read check on that tab for each outcome (approved, allowed,
declined, Block row, unavailable, policy deny), by a navigation and by a URL change; a record on one tab does not
cover another tab. Re-check case: the composer changes between the gate's check and the click, and the click does
not go ahead on the old answer.

Mac step 12.5b (owner, with a freshly built Helper app, after 12.5a):

1. On gemini.google.com and on chatgpt.com: "type hello in the chat box, then click Send". The click card shows
   "Always allow on (site)" with the line "Click Send in the chat box, on (site)". Click it. The second time, the
   message goes with no card.
2. Settings shows two rows for that site, Enter and Send click. Set the click row to Block: the click is refused
   without a card.
3. On Gemini, with the click row from item 1 saved, open "Send feedback", have Stephen type in it and click its
   Send: a card asks, because a dialog never ties (or the feedback form is a frame of another host, which also
   asks). Do not send it. Then type in the chat box, click Deny on any card, and click Send: a card asks.
4. While Gemini writes a reply, Stephen does not click "Stop response".
5. Record on each site: the levels from the Send button up to the shared parent (sets `MAX_COMPOSER_UP`), and the
   box's name and id (for the never-word false positive check of the parent note). claude.ai too, if the owner is
   signed in there; until then claude.ai is not verified. If a page shows a connector chip such as "Send email",
   check that clicking it asks.

## Build order

One `[DEV REVIEW]` PR (Opus, safety, page and helper code); the review and the owner's answers are in:
`SEND_WORDS` (word and substring parts), the `composer` field (types, runtime `describe` with the ref read by
identity, the dialog rule, page tests), the session record in the gate (set after a finished type, cleared by every
non-read check), the click branch in `canRemember` with the shape check, the per-rule floor in `canRememberHost`,
`high-risk-click` in `REMEMBERABLE_RULES`, the tests above. The re-check right before the click
(`recheckElement` in `src/server/hub.ts`) compares `IDENTITY_FIELDS` only, so the composer is outside it today:
the code PR adds the composer's ref and tie to what is re-checked, or runs the tie again at click time, so the box
cannot change between the gate's check and the click. `MAX_COMPOSER_UP` stays as low as the three sites need. A contract change and a safety path: full local suite with the load average in the PR body. The
helper words from (d) ("Click Send in the chat box" on the card and in Settings) go in the same PR, because #745 and
#746 are merged without them. Fable or Opus reviews.

Model rule for every brief: Fable for leads, plans, design and reviews; Opus for safety and helper code; Sonnet for
normal code; Haiku and free models for read-only checks and drafts. The cheaper the model, the more precise the spec;
the strong model reviews every result. Every brief names this requirement and how it is verified; UI work needs a
real Mac run.

## Answers (Cris, 2026-12-16: "Yes, all three")

A design and build go, not a merge yes.

1. How tight is the tie: B. A Send click is covered only right after Stephen typed into that same chat box, with no
   other step on that tab in between.
2. One row or two: R1. "Click Send in the chat box" is its own saved row; existing Enter rows stay Enter only.
3. Only send words count (Send, Envoyer, Enviar, 送信 and the like): yes. A button labelled "Submit" or "Post" next to
   the box still asks.
