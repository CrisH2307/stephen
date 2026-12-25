# Allow questions in AI chats (#769, design note)

Status: the owner said yes to questions 1, 2 and 3 on 2026-12-25. Question 4 was not asked, so nothing there changes.
Questions 1, 2 and 3 are built. The five cases below describe the code before that, at qa `52177611`. Parent notes:
[ALWAYS-ALLOW.md](ALWAYS-ALLOW.md) and [ALWAYS-ALLOW-SEND-CLICK.md](ALWAYS-ALLOW-SEND-CLICK.md).

## For Cris

- You used Gemini and ChatGPT in one chat, and the questions looked random. They follow one rule: after Stephen
  reads one private site, it asks before it puts text or a form into another one. An AI chat counts as a private site.
- That rule is why ChatGPT had no Always allow button, and why Gemini asked at every typing step and again at sending.
- This note keeps that rule. It changes the words, and it makes No and Block count for more. Nothing here makes
  Stephen ask less about a step that could carry private text to another site.
- There are four yes or no questions at the end. Three make Stephen stricter or clearer. The one that would loosen
  it (question 4) has the advice "no".

## Requirement

#769: "a short design note says what a person should see in each of these five cases, and the Mac test steps are
rewritten to match. No code before the note." Checked by reading the code. The new Mac step is 12.5d in
[MAC-TEST-PLAN.md](../MAC-TEST-PLAN.md).

## The rule behind cases 1 and 2

The four AI chat sites are on the private list (`src/safety/domains.ts:385`, `:407`). Reading one marks the
conversation as "has read something private" (`noteRead`, `src/safety/gate.ts:246`). The mark stays until the
conversation ends. The common ends are 3 quiet minutes (`src/voice/config.ts:138`), Esc, "Stephen stop", any other
cancel, an error, and a memory change. The full list is in `src/voice/conversation.ts:343-352`. In a plain chat client
the mark stays until the server stops. New chat does not clear it yet (#757).

## The five cases

### 1. ChatGPT: the Send click card had no Always allow

- **Why:** two reasons fired. The click is a Send click (`src/safety/policy.ts:520-524`). ChatGPT's Send button also
  submits a form (`policy.ts:319`), and a form sent after Stephen read Gemini counts as data going to another site
  (`policy.ts:634-637`). Always allow is offered only when every reason may be remembered
  (`src/safety/remembered.ts:276`). The second one never may. The first one may not either while another private site
  was read (`remembered.ts:113`).
- **Should see:** the same card, still with no Always allow, plus one line that says why: "Always allow is not
  offered, because Stephen read gemini.google.com earlier in this chat."
- **Smallest change:** that line on the card. It does not loosen the gate. Question 1.

### 2. Back on Gemini: a question at every typing step

- **Why:** Stephen had read ChatGPT, so text typed into Gemini could carry some of it (`policy.ts:587-591`). A yes
  covers one typing step, because the next text is a different text. The saved Enter row does not help: it covers
  Enter, not this reason (`remembered.ts:297`).
- **The send card:** a saved Allow does not count either while another private site was read (`remembered.ts:113`,
  used at `:183` and `:297`). So when typing and sending are two steps, two cards come, and the send card has no
  Always allow, even with the row on Allow. When Stephen types and presses Enter as one step, one card covers both.
- **Should see:** one card per text, plus one card for a separate send, in plain words. The send card gets the line
  from case 1. Today the typing reason ends with "the usual shape of data exfiltration" (`policy.ts:594`). It should
  say: "Stephen read chatgpt.com earlier in this chat. This text could carry some of it to gemini.google.com. Read the
  text before you allow it."
- **Smallest change:** the words of that one reason. It does not loosen the gate. Question 1.
- **Not advised:** one yes that covers all typing between AI chats. That loosens the gate: a hidden instruction in one
  chat could then move your text into the other with no question. Question 4.

### 3. The saved row said Enter, not Send click

- **Why:** Stephen is told to send with Enter (`src/server/instructions.ts:30`, #754), so the Enter row is the normal
  one. A Send click gets its own row only when Stephen clicks Send right after typing, with nothing in between
  (`remembered.ts:207-217` on the live step, `gate.ts:352` clears the record).
- **Should see:** the Enter row, "Press Enter to send". Most people never see the Send click row, and that is fine.
- **Smallest change:** none. The two rows stay apart, as decided on 2026-12-16. Only the Mac step changes: it now
  asks for the click in words that rule out Enter.

### 4. Gemini on Block, and still a card

- **Why:** Block belongs to one kind of step on one site (`remembered.ts:296`). Three things follow.
  - Typing is not sending. After another private site was read, typing on its own still asks (case 2).
  - When Stephen types and presses Enter as one step, Block on the Enter row refuses with no card. If Enter is the only
    reason to ask, the text is typed first, stays in the box, and only the Enter is refused (`typeBeforeAsk`,
    `src/server/tools.ts:141-219`). After another private site was read, or when the text has a line break, the whole
    step is refused and nothing is typed.
  - Block on the Enter row does not cover a click on Send. That click still asks.
- **Should see:** with either send row on Block, Stephen does not send there, by Enter or by click, and shows no card
  for sending. The text may stay in the box, and a typing card may still come: a draft you send yourself is useful.
- **Smallest changes:** (a) Settings says it: "Block: Stephen does not send here. It may still type, and may ask first."
  (b) A Block on either send row also refuses the other way of sending. For a click, only when the button has nothing
  but send words, so Block on the Enter row does not start to refuse Submit or Post. Both make the gate stricter or
  leave it alone. Question 2.
- **With #763:** Block on the Send click row refuses every risky click on that site, for example Submit or Post,
  because all of them share one rule. The words for that row are #763's work. Write (a) after #763, so that
  one line in Settings says both things.

### 5. Deny on typing, then the same question twice more

- **Why:** the refusal is told to the model ("Do not retry this action", `gate.ts:403`), but the gate keeps no record
  of a Deny. When the model tries again, the gate asks again.
- **Should see:** one card. After Deny, Stephen stops that step and says what it did not do. If you ask again in a new
  command, it may ask again.
- **Smallest change:** the gate remembers a Deny until the command ends, for the same kind of step on the same site,
  and refuses it with no card. This is stricter. Reuse what is there: the hub already keys a stop for the rest of a
  command on the command id (`latchKey`, `src/server/hub.ts:661`), and the log uses the same id
  (`src/server/tool-log.ts:77-78`). Take only the command id from it. Its fallbacks (the serve process, or the whole
  server) would make a Deny last longer than the command. #774 needs the same thing (refuse Stop after Stephen's own
  send in one command), so build it once, there first. A plain chat client has no command id and keeps asking.
  Question 3.
- **As built:** sending, submitting and deleting are one kind, by click, key or shortcut, so a Deny on Enter also stops
  the Send button, and a Deny on Delete also stops a later Send on that site in the same command. For every other
  reason, the same reason on the same site is the same kind. A link or form also counts for the site it leads to. No
  answer counts as Deny. A saved Block and `"confirm": "deny"` record nothing. Questions about a
  browser or app step that do not come from the gate still ask each time: closing one of your own tabs, changing the
  browser profile, and opening an app, an `http://` page or an address in your everyday browser. With history off, or
  in a `--text` run, there is no command id, so each try asks again.

## Build order, after the owner's answers

| Part | Files | Gate |
|---|---|---|
| Plain words, and the line that explains the missing button | `src/safety/policy.ts`, `src/safety/confirm.ts`, `src/safety/gate.ts` | the same |
| Block on one send row covers both ways of sending; Settings words, after #763 | `src/safety/remembered.ts`, `helper/RememberedList.swift` | stricter |
| A Deny counts for the whole command, after #774 | `src/safety/gate.ts`, `src/server/` | stricter |

Each part is its own `[DEV REVIEW]` PR with an independent review. Tests, one per case: two private reads give a card
with no offer and the new line; the typing reason has the new words; Block on Enter refuses a Send click and still
asks for "Submit"; a second try after Deny in one command shows no card; a new command asks again; a client with no
command id asks again.

## Questions for the owner

1. Use the plainer words, and the line that says why Always allow is missing (cases 1 and 2)? Advice: **yes**.
2. Block on either send row stops both Enter and the Send click on that site (case 4)? Advice: **yes**.
3. After a Deny, refuse the same kind of step on that site until the command ends, with no second card (case 5)?
   Advice: **yes**.
4. Let one yes cover all typing between two AI chats for the rest of the conversation (case 2)? This loosens the
   gate. Advice: **no**.
