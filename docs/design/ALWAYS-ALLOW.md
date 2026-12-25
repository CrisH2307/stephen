# Always allow: fewer repeated Allow asks (#547)

Status: revision 3. The owner answered the questions on 2026-12-06 and 2026-12-09. PR 1 (#688), PR 1b (#692), PR 2
(#700), PR 3 (#721), PR 4a (#745) and PR 4b (#746) are merged. Revision 3 added the AI chat host list and settled two
points before PR 3. PR 3 wired the gate: since then a saved row changes what Stephen does. PR 4a added the button in the
Ask box: a click on it was the first thing in the app that wrote a row. PR 4b added the list in Settings (Privacy and
permissions): every saved row, a control to set it to Ask, Allow or Block, and "Remove all".

## For Cris

- The Allow card in the Ask box gets a third button, "Always allow". It is a click, like Allow and Deny.
- Settings gets a Permissions page. It lists every remembered choice. Each row can be set to Ask, Allow or Block, or
  removed. Block means Stephen refuses that step without asking.
- Payments, passwords, deleting, sending money, uploads, pasting, running page code and anything that would carry
  private data to another site always ask. So does every step on mail, bank and other private sites. The card does not
  offer "Always allow" for them.
- One exception, your decision of 2026-12-09: on a short list of AI chat sites (gemini.google.com, chatgpt.com,
  chat.openai.com, claude.ai), "press Enter to send" in the chat box can be remembered. Your decision of 2026-12-16
  adds "click Send in the chat box", as its own saved row, only right after Stephen typed into that same box
  ([ALWAYS-ALLOW-SEND-CLICK.md](ALWAYS-ALLOW-SEND-CLICK.md)). Every other step there still asks. Once Stephen has read
  your mail or another private site in the same conversation, Enter and the Send click there ask again.
- The risk that is left: injected text on a chat page can make Stephen send a prompt you did not ask for, and an AI
  connected to your mail or files could act there. You can set that site back to Ask at any time.
- Wake-word and phone commands, and the "never ask, always decline" mode, never use an Allow row. Push to talk
  (F5) and typed commands do.
- Only the Stephen window can change the list. A page, a voice command or the model has no way to reach it.
- Your answers are under "Questions for Cris". All are answered.

## Requirement

From #547 and the owner decision of 2026-12-01: a person is not asked again and again for the same safe step on the
same site, and the safety limits hold.

1. Allow and Deny stay clicks only. "Always allow" is a click only.
2. A page, voice or the model can never change the remembered settings.
3. Payments, passwords, deleting and sending money always ask.
4. Every remembered choice is listed in Settings and can be undone with one click.

## How asking works today

The safety gate (`src/safety/gate.ts`, in the `stephen serve` process the model talks to) runs the policy
(`src/safety/policy.ts`). A `confirm` verdict names the rules that fired, for example `high-risk-key` (Enter to send
in a text box) or `high-risk-click` (a button labelled Send). The gate asks through a chain
(`src/safety/confirm.ts`): MCP elicitation if the client has it, then the Ask box over app.sock
(`src/safety/app-confirm.ts`, `src/app/server.ts`), then the macOS dialog. The answer is a click.

The gate already remembers one thing: after a private read, a host the user approved for `first-interaction` or
`first-destination` stays trusted for the session (`trustedHosts`). Nothing is remembered across sessions.

So typing into Gemini and pressing Enter asks every time (`high-risk-key`), and the browser may ask on top. Part of
#547 is to find which asks are Stephen's and which are the browser's; that is a read-only check (task A below). One known
browser ask: Chrome shows its own Allow when Stephen connects to it (code review of #646). Stephen cannot remember
that one for Chrome; task A says how often it appears.

## Design

### What a remembered choice is

One row per (host, rule):

```json
{ "host": "gemini.google.com", "rule": "high-risk-key", "choice": "allow", "since": "2026-12-06" }
```

- `host` is the exact normalized host of the page (no wildcard, no parent domain). `mail.google.com` and
  `gemini.google.com` are separate rows. An element inside a frame from another host is never rememberable.
- `rule` is a policy rule id. The key never uses page text (labels, titles), because the page controls that text.
- `choice` is `allow` or `block`. "Ask" in Settings removes the row (asking is the default).

### Which rules can be remembered

Only `allow` needs a list. `block` is safe for any rule.

| Rule | Always allow offered | Why |
|---|---|---|
| `high-risk-key` (Enter or Cmd+Enter in a text box) | only into a message editor that is not in a form, or on an AI chat site in a form whose submit buttons Stephen can read (below) | The Gemini case: sending a message you asked for |
| `high-risk-click` | only on the four AI chat sites, only a click on the chat box's own Send button right after Stephen typed into that box, and only send words (Cris, 2026-12-16; [ALWAYS-ALLOW-SEND-CLICK.md](ALWAYS-ALLOW-SEND-CLICK.md)) | Send in the chat box you just typed into |
| `first-interaction`, `first-destination` | never | They guard the steps after a private read. They stay per session, as today |
| `sensitive-domain` | never | Banks, payments, password sites |
| `local-address` | never | This Mac and devices on the local network (#713) |
| `cross-site-typing`, `cross-site-navigate` | never | They stop private data leaving for another site |
| `upload`, `paste`, `evaluate`, `dialog-accept`, `destructive-shortcut` | never | Files, clipboard (may hold a password), page code, deleting |
| `stop-reply` (a Stop control on an AI chat site, #768) | never | It cuts the reply short; only the person can say they want that |
| every `deny` rule (`secret-field`, `blocked-url`, `rate-limit` and the rest) | never | They are refusals, not asks |

Never hosts: no Allow row for any private source host (mail, private apps, sensitive sites, the user's
`sensitiveDomains`; `privateSources` in `policy.ts`). Typing on the same mail site you just read does not fire the
cross-site rules, so a remembered Enter on mail would let an injected email send your inbox out with no click.
The one exception is the AI chat list below.

### AI chat hosts (Cris, 2026-12-09)

A short, fixed list of AI chat sites may remember `high-risk-key`. Nothing else changes.

- The list: `AI_CHAT_HOSTS` in `src/safety/remembered.ts`: `gemini.google.com`, `chatgpt.com`,
  `chat.openai.com`, `claude.ai`. Cris confirmed the names on 2026-12-09. Exact hosts only: no subdomain, no parent
  domain, no `www.` form. `chat.openai.com` is kept because older links still open there.
- More AI chat sites (DeepSeek and others) may be added later, one small `[DEV REVIEW]` PR each, only after a real
  run shows the exact host and that its message box fits the rule (a message editor, not in a form). Agents never
  sign in; if a check needs a signed-in page, Cris signs in.
- What a list host may remember: `high-risk-key`, only Enter or Cmd/Ctrl+Enter into a message editor that is
  not in a form, or that is in a form whose submit buttons pass the check under "Enter into a form" below; and
  `high-risk-click`, only a click on a Send button tied to a chat box that passes that same Enter check, right after
  Stephen typed text into that box with no other step on that tab between (a row of its own). Every
  other never check still applies: a frame from another host, a payment frame, a never word, a
  secret-looking field, a submit control. Every other rule on a list host stays never. Every other private host stays
  never.
- The user's own lists win. If `sensitiveDomains` matches the host in any form (the host, a parent domain, a path),
  the host is a never host again. The built-in sensitive list wins the same way (it matches none of the four today).
  A host on `blockedDomains` is denied before any row is read.
- No other private read: a remembered allow on a list host applies only when this conversation has read no private
  source other than that same host. (One frame is not a read of its own: the Google sign-in frame inside Gemini, see "The
  Google sign-in frame on Gemini" below.) The exact comparison: the gate keeps `privateReads` keyed by scope, and each
  read carries its `host`; the allow holds only when every read's `host` equals the row host
  (`taintFromOtherHosts(reads, host)` is empty). Host, not scope, because two chats on the same AI site are the same
  provider. Stephen's own Gmail, Canvas, Notion and calendar tools record a `<source>.private.stephen.invalid` host,
  so they always count as another host. Otherwise the step asks. The matcher gets the private reads as a parameter (PR 1b), and the gate
  passes its state (PR 3).
- Who can change the list: code only, through a reviewed `[DEV REVIEW]` PR. No config key, no MCP tool, no voice
  command and no page can change it. The model cannot change it.

Why this is safe enough: mail is a never host because Enter there can send your data to another person with no
click. On an AI chat, Enter sends a prompt to the same provider that already holds the chat; nothing goes to a third
person. Private data from another site needs a click to be typed there (`cross-site-typing`), and after any other
private read even the Enter asks. Only full-trust commands use rows (the window and F5, never the wake word or the
phone). A row is per exact host, set by your click, listed in Settings and removable.

The risk that is left: text on the chat page is still data the page controls. A shared chat, the AI's own answer
quoting a web page, or a file the AI read can hold injected words that steer the model to type and send a prompt you
did not ask for. If the AI has connected tools (Gemini reading Gmail or Drive, ChatGPT or Claude connectors), that
prompt could ask the AI to act on your other accounts, and Stephen cannot see those tools. What limits the harm: the
prompt shows in the chat, the provider's tools have their own confirmations, the no-other-private-read rule stops a
remembered send once Stephen has read your private data elsewhere, and you can set the row to Ask or Block.
Upgrade path if it matters: ask when the text typed since the last ask did not come from your own command.

### The Google sign-in frame on Gemini (owner decision, 2026-12-13)

A real Mac run on 2026-12-13 showed no Always allow on Gemini. Gemini's page carries a hidden frame from
`accounts.google.com`, which is on the sensitive list. A read notes every frame, so the frame was recorded as a private
read on a second host. Then the no-other-private-read check refused the offer, and typing in Gemini itself fired
`cross-site-typing`.

The rule now (`isSignInFrameOfPrivatePage` in `src/safety/egress.ts`, used by `noteReads` in `src/server/hub.ts`):

- When the page being read is a private Gemini page, a frame on the exact host `accounts.google.com` (https, default
  port, no user name) counts as part of that page. It is not noted as a read of its own.
- A Gemini page here means: https, the exact host `gemini.google.com`, default port, no user name. The page must also
  be private by the gate's own lists.
- The page's own read still arms the taint. So typing on any other site after reading Gemini asks as before.
- On a page that is not private (YouTube, issue 50) the frame is noted as before. That case is a separate decision.
- On every other private page that embeds the frame, the frame is noted as before: Gmail, Docs, Drive and every other
  Google page, and a private page of another company (a shared Notion doc). So is it on Gemini over http or on a
  port. The owner said yes to the rule for any private page. The code is narrower on purpose: the Mac run showed the
  problem on Gemini only, Gemini is the only Google site among the AI chat sites, and a narrower rule gives up less.
  Docs and Drive hold other people's files, so they stay out.
- `accounts.google.com` opened as a page of its own is noted as before. So is any other frame, and a frame on a host
  that only looks like it.
- A read looks at the page's address up to five times: when the read is checked, as the read reports it (`snapshot`
  and `read_text`; `find`, `screenshot` and `wait_for` do not report one), the main frame before the read, the main
  frame after it, and at the end. If any of them is not a private Gemini page, the frame is noted.
- The rule looks at the top page only, not at the frame's parent. A sign-in frame nested at any depth inside a
  private Gemini page is left out.
- Only reads leave the frame out. A step inside the frame itself (a click or typing in it) notes the frame as before.
  After such a step this conversation has a second private read, so Gemini asks again and offers no Always allow until
  a new conversation starts.
- Two questions are new, on the strict side: because the frame is no longer a read host, a hover or click on an
  element inside it is a first interaction with that host, and a visit to `accounts.google.com` after a Gemini read is
  a first destination.

What this gives up:

- Text inside that frame (for example the signed-in account's name) is treated like text of the Gemini page around
  it. It can be typed into Gemini without a cross-site question. With a saved Always allow row for Gemini it can be
  typed and sent there with no question at all. It still cannot reach another site without a question.
- The frame does not have to be hidden. A visible sign-in frame on a private Gemini page is treated the same way.
- A link with data in its address that goes to `gemini.google.com` itself no longer asks because of the frame
  (`cross-site-navigate` compares hosts). To any other host it asks as before.

### Settled before PR 3

- `rowHost` accepts https only. Today it uses `parseUrl(...).host`, which drops the scheme and the port, so
  `http://chat.example.com` and `https://chat.example.com:8443` share a row with `https://chat.example.com`. From
  PR 1b, `rowHost` gives a host only when the page and the element's frame are both `https:` on the default port.
  Any other page has no row host, so no row applies and the step asks, as today. That holds for block rows too: on an
  http page a block row does not apply and the step asks instead, which still needs a click. Local servers such as
  `http://localhost:3000` always ask.
- `hasNeverWord` also reads `nameAttr` and `idAttr`, split into words with `wordsOf` (camelCase, snake_case,
  kebab-case), for never words and secret words. Why: a field named `paymentNote` or `wire-memo` is caught even
  when its visible label is vague. The page controls these names as it controls labels, so they add a reason to ask,
  never a reason to trust. False-positive risk: developer names reuse words such as `block` (`editor-block`),
  `order`, `share`, `confirm` and `remove`. A false positive only makes the step ask, which is safe, but on a list
  host it would quietly turn the feature off. So the real Mac run records the chat box's name and id on each
  list host; if one trips a never word, we look again. Owner decision, 2026-12-11: one real Mac run covers PR 3 and
  PR 4, done together with PR 4's click check.

Never words: today `highRiskReason` (`classify.ts`) returns only the first word that matches, so "Send money" reads as
"send". The new check scans every label field (`name`, `text`, `ariaLabel`) for every match. If any match is in the
payment, money, delete or password groups, the step asks. PR 1 adds money words that are missing today (money, wire,
payment, send money, and the same in the other languages) and splits `HIGH_RISK_WORDS` into "can remember" and
"never"; a test pins every word to one group. A plain form submit (reason `form submit`, no word) is never
rememberable. A step in a payment frame (`isPaymentFrame`) is never rememberable; today that check only refuses typing,
so PR 1 adds it to the matcher.

Enter into a form: Stephen sees the field that has focus, not the button Enter presses. A field labelled "Item name"
can sit in a form whose submit button says "Delete", and the never words never see that button. So `high-risk-key` is
rememberable only when Enter (or Cmd+Enter) goes into a message editor (`isMultilineEditor`: a textarea or an
editable area) whose `inForm` is false. Enter in a single-line field, or in any field inside a form, asks every time.
Task A checks that the Gemini box fits this rule.

One exception, on the four AI chat sites only (owner decision, 2026-12-13). The ChatGPT message box sits in a form, so
the rule above never offered Always allow there. For an editable field in a form, the page now lists every submit
control of that form (`formSendButtons`): each `button` whose type is submit (also a button with no type) and each
`input` of type submit or image, hidden and disabled ones too, and buttons outside the form that belong to it through
`form=`. Enter into a message editor in a form is rememberable only when all of these hold:

- the host is in `AI_CHAT_HOSTS`;
- the page gave the list, and it has at least one submit control (a form with none, or with more than 12, asks);
- every label was read whole: a name, text, `aria-label`, `title`, `name`, `id` or `value` longer than 200 characters
  makes the list unreadable, so the step asks (a cut label could hide a risky word past the cut). The same holds when
  the page code stopped reading a button's text before its end (a long run of spaces, or very many parts inside the
  button), when it cut a `label` element that belongs to the button, and when a label grows past 200 characters once
  it is cleaned;
- every submit control has a name or text Stephen can read, and none has a never word or a secret-looking word in its
  name, text, `aria-label`, `title`, `name`, `id` or `value` (the `value` is what the form sends for that button, so
  `value="delete_account"` under a button that says "Continue" asks);
- the list has the shape Stephen expects, and every entry has every field; anything else (not a list, an entry with
  a missing or wrong field) asks;
- the form posts to the same host, over https on the default port (a form with no `action` posts to its own page),
  and so does every submit control that has an address of its own (`formaction`).

Every other never check stays as it is. On every other host a field in a form asks every time, as before. Stephen
reads the buttons at the moment it asks. For `type` with submit on an AI chat site that is after typing (#547, owner
run 2026-12-14): ChatGPT adds its send button only once the box has text, so a read before typing found no submit
control and never offered. When `high-risk-key` is the only rule that asks, the typing alone is allowed and the text
has no line break, Stephen types first, reads the box again and asks before Enter, on the box as it is then. A Deny
leaves the text in the box, unsent. A box that changed while typing (other page, frame, tag or role, or no longer
editable) gets no Enter and no ask. Typing alone sends nothing on these sites: the text is inserted, not pressed as
keys. What Stephen cannot see is whether the site saves a draft to its own server; it is the same host the message
goes to. Any other rule that asks (a private read on another site, a first interaction) still asks before anything is
typed, as before. What it gives up: a page script decides what Enter does, so
the list shows what the form says its buttons are, not what the script will run. That was already so for a message
editor outside a form. Three more limits, all known: a `button` of type button is not a submit control and is not
listed, nor is a button inside a shadow root that sits in the form (the browser does not make it one of the form's
controls); the list is read once, at the moment Stephen asks, so a button the page swaps in after that is never
read; and the
never words are whole words, so a label such as "Log out" or "Clear all chats" passes. Text the page hides inside a
button is not read either, as in every other name Stephen reads.

A decision can fire several rules. The gate skips the ask only when every `confirm` rule that fired has an `allow`
row for this host and none of them is on the never list. If any fired rule has a `block` row, the step is refused
without asking. A `block` row on either send rule also refuses the other way to send: a click on a button with only send
words, Enter in a message box, and Command Enter (#769). A `deny` verdict is never changed by a row.

### Who can write the list

The list lives in `<home>/permissions.json`, apart from `config.json`. `<home>` is `~/.stephen`, or `~/.browser-hub` on
a Mac that still has the old folder and no `~/.stephen`. Only `stephen listen` writes it, and only
on a request from the window (`isWindow(sock)` in `src/app/server.ts`, the same check as `browser.set` and
`chat.edit`):

- `confirm.ask` gets an optional `rememberable: [{host, rule}]` (at most 8 pairs, each an exact host and a rule id;
  anything else is a protocol error), and the `confirm` push carries it to the window. PR 2 adds the field and the
  listener side; the gate fills it in PR 3.
- `confirm.answer` gets an optional `always: true`. The server honours it only with `approve: true` from the window.
  It uses no fact from the gate's request at write time, because the gate may lie: each pair must pass
  `canRememberHost(host, rule, lists)` in `src/safety/remembered.ts` (host and rule only). That floor allows
  `high-risk-key` on an exact host that is on no mail, private app or sensitive list, except the four AI chat
  hosts, and `high-risk-click` on the four AI chat hosts only. It refuses every host on this Mac or the local network (#713), which the gate never uses a saved Allow on,
  also on one of Stephen's own test pages. The AI chat hosts are refused too when any sensitive entry matches the
  host, built-in or the user's `sensitiveDomains`, as a host, a parent domain or a path entry. The lists are read
  from `config.json` on every save, so a new
  `sensitiveDomains` entry counts at once. If any pair fails, nothing is written. The row is on disk before the gate
  hears `approved`. The window gets `{type: "ok", saved: true}`, or `saved: false` with a plain reason; the gate's
  answer does not change.
- `canRemember` still runs on the live request at every use (PR 3): the exact host, a message editor not in a form
  (or, on an AI chat site, in a form whose submit buttons pass the check), Enter only, no never word, no payment frame and no other private read. The write-time floor is only a floor.
- `permissions.list` and `permissions.set {host, rule, choice: "ask" | "allow" | "block"}` serve the Settings page.
  Both are window only; any other client gets "Only the Stephen window can change permissions." `set allow` runs
  the same floor; `block` takes any valid host and rule; `ask` removes the row. Both answer with the whole list.

Writing the file is all or nothing:

- The writer reads with `readPermissionsForWrite`, which has three states: a missing file is an empty list; a valid
  file gives its rows; anything else (damaged JSON, an unknown key, a mode other than 0600, a link, too big, more
  than 200 rows) is an error and the write is refused. So a damaged file is never overwritten and its Block rows are
  never lost. The gate's reader (`readPermissions`) is unchanged: any fault reads as no rows, so Stephen asks.
- Row cap: a new row past 200 is refused ("The saved list is full."); changing an existing row is fine.
- Byte cap: a 253-character host and a 40-character rule are valid, so 200 long rows would pass 64 KiB and read as
  no rows. `writePermissions` measures the exact bytes it will write (the JSON and its trailing newline) and refuses
  past 64 KiB. Then it writes atomically with mode 0600.

Residual risk:

- A lying gate (any local process that speaks app.sock) can put another host in `rememberable` than the page it
  shows. The owner's Always allow click then saves a row for that host. Limits: the floor refuses local hosts
  and private hosts other than the four AI chat hosts, and at every use `canRemember` still needs the live page on
  that exact host.
  PR 4 shows the host from `rememberable` on the button, so the owner sees which host is saved. A local process can
  already write files in `~/.stephen`, so this is the same trust line as `config.json`.
- Any local process that says hello with `confirms` and never asks counts as the window, so it can call
  `permissions.set` with no click. This is the same trust line as writing `~/.stephen`: "a click only" holds against
  the model, a page and voice, not against a local process.
- Two answers can race for one `confirmId`. The first settles and removes it; the second gets "That question is no
  longer waiting."
- `personal.summary` already has a `permissions` table (levels per action). The new `permissions` reply is other
  data; the protocol fixture pins both, so the Swift side cannot mix them up.

No MCP tool, voice command, CLI flag or config key writes the list. The gate process only reads it. The model has no
file tools, so it cannot edit the file; a test pins that no tool registry entry and no voice intent touches it.

The macOS dialog and MCP elicitation keep two buttons. An elicitation answer comes from the MCP client, which may not
be the owner's own window, so it never remembers.

### How the gate uses it

- `confirm.ask` gets `rememberable: [{host, rule}]` when every fired confirm rule can be remembered. The Ask box shows
  "Always allow" only then, with the host and a plain rule name ("press Enter to send on gemini.google.com"). The
  button text is built from the structured `rememberable` field, never from the prompt body (which holds page text).
- Before asking, the gate reads the list (small file, read per decision, no cache, so a change in Settings applies to
  the next step). Missing, unreadable or malformed file: treat it as empty, so Stephen asks. Fail closed toward asking.
- Allow rows apply only to commands with full trust (typed in the window or a chat client). Wake-word and phone
  commands (`serve --trust wake`) never use an Allow row. With `safety.confirm = "deny"` Stephen never acts on a
  confirm step, so Allow rows do not apply. Block rows refuse in both cases.
- The offer is never wider than what the window can save: a pair goes into `rememberable` only when it also passes
  `canRememberHost`, the window's own floor. The gate does not call that floor itself; it calls `offerablePairs` in
  `src/safety/remembered.ts`, which runs the never check and the floor. So a public page of a site with a private
  part (x.com) and a host the list cannot hold (an underscore, an IPv6 address) get the plain question with two buttons.
- A site that is not a private source, after a private read elsewhere: the first step there asks as today
  (`first-interaction`), and that question cannot be remembered. Once the owner clicks Allow, the site is trusted for
  the session and a saved Allow for Enter is used again. Only the four AI chat hosts ask on every Enter after another
  private read. Typing private text from another site there has its own question (`cross-site-typing`).
- A remembered allow writes the audit line a click writes, `confirmation: "approved"`, with `remembered: true` in its
  args. `ConfirmOutcome` does not change, so nothing that reads it changes. A remembered block audits as `declined`.
- The text the model gets back for a block is the existing "declined" text, word for word, so the model cannot tell a
  block from a click and has nothing new to probe.

### The button (PR 4a)

The helper builds everything the owner reads from the structured pairs (`rememberOffer` in
`helper/AppConfirm.swift`). Nothing comes from the question's title or body. The site name is the only text from the
wire that is shown, and only after the checks below.

- The pairs decode all or nothing. One pair with a missing or non-text field drops the whole list, so no button shows.
- The button shows only when every pair can be put in plain words: 1 to 3 pairs, each rule in the helper's fixed
  table (`high-risk-key` reads "Press Enter to send"), each site name made of lowercase letters, digits, dots and
  hyphens only and at most 63 characters long. Anything else gets the plain card with two buttons. A test keeps the table in step with
  `REMEMBERABLE_RULES`.
- The button reads "Always allow on gemini.google.com". With more than one site, or a site name longer than 24
  characters, it reads "Always allow". Under it, the line "Always allow means Stephen does this without asking next
  time:" and then one line per pair: "Press Enter to send, on gemini.google.com".
- It sits on its own row under Deny and Allow, because the Ask box is 360 points wide. It is a quiet button, a
  click only: no Return, no Esc, no shortcut. The same 0.75 second delay and the same off switch (the command
  palette) cover all three buttons. Deny stays first. With the Mac's Keyboard navigation setting on, Tab can move
  to any of the three buttons and Space presses the one in focus, as for Allow before this change (read from the
  code, not tried on a Mac).
- A click sends `confirm.answer` with `approve: true, always: true`, and only for a question that is still waiting
  and has an offer. The step is allowed whether or not the row is saved; the listener decides that.
- One fixed line follows in the chat. Saved: "Saved. Stephen will not ask before this again. You can change this
  in Settings." Not saved: "Allowed
  this time. Stephen could not remember it: the saved list is full." (one line per reason the listener can give, and
  a general line for anything else, such as a listener that does not answer with `saved`). The listener's reason
  text only picks the line. It is never shown.

### Settings page

Permissions page: one row per remembered choice: host, plain rule name, a three-way control (Ask, Allow, Block), a
Remove button and the date it was set. An empty list says "Nothing remembered yet." A "Remove all" button behind
one confirm click. Cap: 200 rows; past that a new choice is not saved and the window shows "The saved list is
full." The button stays (owner decision, 2026-12-11).

As built (PR 4b, `helper/RememberedList.swift` and `RememberedSection` in `helper/SettingsPage.swift`):

- The list is a section of Settings, Privacy and permissions, under the permission table. Its title is "Things
  Stephen always allows or blocks". It is read (`permissions.list`) when Settings opens and, while that pane is open,
  when Stephen comes online.
- One row per saved choice: the site, the step in plain words (the same table as the button) and the date, and one
  control with Ask, Allow and Block. There is no separate Remove button: Ask removes the row, because asking is the
  default.
- A pick sends one `permissions.set`. The list is then redrawn from the answer, which is the whole list. A refused
  pick springs back, and one fixed line says why. Allow from here goes through the same floor as the button
  (`canRememberHost`), so a row cannot be made Allow for a step or site the floor refuses.
- A row is added only by the "Always allow" click on a question. Settings cannot add one.
- A row the app cannot put in plain words (a rule it has no words for, a site name with other characters or longer
  than 63, a choice that is not allow or block, a second row for the same site and rule) is not drawn. A line says how many there
  are. "Remove all" removes those too.
- "Remove all" opens a question with Cancel and Remove all. Only that second click removes. It sends one
  `permissions.set` with `ask` per row, one after the other, and stops at the first refusal. It cannot mend a damaged
  file: the listener never overwrites one, so the line says the list cannot be read and Stephen asks every time.
- An empty list says "Nothing remembered yet. When Stephen asks and you click Always allow, it shows up here." The
  section also has a line for offline, "Start Stephen to see this list.", but it is not reached today: while Stephen
  is offline, Settings draws only the offline view and Appearance (`helper/MainWindow.swift`), so the section is not
  drawn at all.
- A site name longer than 63 characters is counted, not drawn. It is the same limit as the button, so no row is
  drawn that the button could not have saved.
- The row's control is a standard macOS segmented control. With the macOS Keyboard navigation setting on, a key may
  change the row in focus, and that is sent like a click. That was not yet tried on a Mac (step 17.2b).
- A double click on Ask may also remove the row below, because the list moves up under the pointer. That can only
  remove a saved choice, so Stephen asks again. Not yet tried on a Mac (step 17.2b).
- Every word is fixed in the helper. The listener's refusal text only picks a line (a test keeps the lines in step
  with `PERMISSION_MESSAGES`), and `helper/RememberedList.swift` is the only file that sends the two requests.

## Known limits

- Inside a host the person allowed, the page still chooses its labels. A hostile page could label a Pay button
  "Send". The never words, the payment frame check, the form submit rule and the never hosts still ask, but a page
  that hides a payment behind a harmless word on a host you allowed would pass. That is why rows are per exact host
  and never offered on private or sensitive sites, except Enter on the AI chat list. Upgrade path if it matters: remember (host, rule, element ref path) instead of (host, rule).
- On an AI chat list host, injected text can still steer the model to send a prompt (section "AI chat hosts").
- The gate keeps at most `MAX_PRIVATE_SCOPES` (256) private reads and drops the oldest, so in a very long
  conversation an old read can be forgotten and the no-other-private-read rule no longer sees it.
- Rows do not expire. Settings shows the date so old ones are easy to spot.

## Build order (each a small PR to qa, all `[DEV REVIEW]`)

- Task A (Haiku, read-only): list every ask a person sees for "type into Gemini in Chrome and send", and say which
  come from Stephen and which from the browser. Output: a table in this note. No code.
- PR 1 (Opus, safety code, merged as #688): a new `remembered` module in `src/safety`, a pure matcher (decision + rows to allow, block or ask), the
  never list, the `HIGH_RISK_WORDS` split, strict reader for `permissions.json`, the money words, and the payment frame check. Tests for every row of the
  table, every never host kind, a label with two words ("Send money"), a form submit, Enter in a field inside a form whose
  submit button says "Delete" (asks), and a cross-host frame. Adds
  `permissions.json` to `docs/DATA-STORES.md` and the data CLI.
- PR 1b (Opus, safety code): `AI_CHAT_HOSTS`, the no-other-private-read rule (a `privateReads` parameter on the
  matcher), `rowHost` https only on the default port, and `nameAttr` and `idAttr` in `hasNeverWord`. Tests: each of the four
  list host remembers only Enter into a message editor not in a form; a click, a form, a payment frame, a never word
  and a `sensitiveDomains` entry on the same host all ask; a look-alike (`gemini.google.com.evil.example`), a
  subdomain, http and a port are refused; a read of `gemini.google.com` alone keeps the allow, while a read of
  `mail.google.com` or `docs.google.com`, or a Gmail tool read, makes it ask. Nothing is wired yet.
- PR 2 (Opus): app.sock `rememberable` on `confirm.ask` and the `confirm` push (the protocol field and the listener
  side), `confirm.answer.always`, `permissions.list`, `permissions.set`, window only; the write-time floor
  `canRememberHost`, the three-state reader and the capped writer; protocol pair and fixture; tests that a gate
  connection and a non-window client are refused, and that a faked `rememberable` for a never rule or host writes
  nothing. Nothing visible changes: no gate fills `rememberable` and no window sends `always`. This is a contract
  change: full local suite.
- PR 3 (Opus): gate wiring, the gate filling `rememberable` on `confirm.ask`, the trust and confirm-mode limits,
  audit args, and the session's `privateReads` passed to the matcher. The real Mac run that records the chat box's
  name and id on each list host is done together with PR 4's click check (owner decision, 2026-12-11).
- PR 4 (Sonnet for the Swift, Opus review): Ask box "Always allow" button and the Settings Permissions page. Waits
  on the owner's click check. Split in two (owner decision, 2026-12-11): PR 4a is the button, PR 4b is the page. The
  Swift is written without a local compiler; the macOS CI job builds it and runs its checks. PR 4b builds on PR 4a.

Model rule for every brief: Fable for leads, plans, design and reviews; Opus for safety and helper code; Sonnet for
normal code; Haiku and free models for read-only checks and drafts. The cheaper the model, the more precise the spec;
the strong model reviews every result. Every brief names this requirement and how it is verified; UI work needs a real Mac run.

## Questions for Cris

1. Should "Always allow" be offered for `high-risk-click` on Send and Post buttons, or only for Enter in a text box
   (`high-risk-key`) at first? Recommended: Enter only at first, clicks in a later PR once we see it used.
   Answer (2026-12-06): Enter only at first.
2. Is a row per exact host right, or do you want one row to cover a whole site (all of google.com)? Recommended:
   exact host. Answer (2026-12-06): exact host.
3. AI chat sites (decided 2026-12-09: a short named list may remember Enter to send). Which names? Answer
   (2026-12-09): all four, `gemini.google.com`, `chatgpt.com`, `chat.openai.com` and `claude.ai`; more may follow
   one at a time after a real run (section "AI chat hosts").
