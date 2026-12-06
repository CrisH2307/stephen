# Always allow: fewer repeated Allow asks (#547)

Status: proposed, waiting on Cris and an independent safety review. No code until both.

## For Cris

- The Allow card in the Ask box gets a third button, "Always allow". It is a click, like Allow and Deny.
- Settings gets a Permissions page. It lists every remembered choice. Each row can be set to Ask, Allow or Block, or
  removed. Block means Stephen refuses that step without asking.
- Payments, passwords, deleting, sending money, uploads, pasting, running page code and anything that would carry
  private data to another site always ask. The card does not offer "Always allow" for them.
- Only the Stephen window can change the list. A page, a voice command or the model has no way to reach it.
- You decide two things before code (section "Questions for Cris").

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

The gate already remembers one thing: after a private read, a host the user approved for `first-interaction` stays
trusted for the session (`trustedHosts`). Nothing is remembered across sessions.

So typing into Gemini and pressing Enter asks every time (`high-risk-key`), and the browser may ask on top. Part of
#547 is to find which asks are Stephen's and which are the browser's; that is a read-only check (task A below).

## Design

### What a remembered choice is

One row per (host, rule):

```json
{ "host": "gemini.google.com", "rule": "high-risk-key", "choice": "allow", "since": "2026-12-06" }
```

- `host` is the exact normalized host of the page (no wildcard, no parent domain). `mail.google.com` and
  `gemini.google.com` are separate rows.
- `rule` is a policy rule id. The key never uses page text (labels, titles), because the page controls that text.
- `choice` is `allow` or `block`. "Ask" in Settings removes the row (asking is the default).

### Which rules can be remembered

Only `allow` needs a list. `block` is safe for any rule.

| Rule | Always allow offered | Why |
|---|---|---|
| `high-risk-key` (Enter or Cmd+Enter in a text box) | yes | The Gemini case: sending a message you asked for |
| `high-risk-click` | yes, unless the label is a never word (below) | Send, Post, Comment, Share on a site you chose |
| `first-interaction` | yes | Already trusted per session; this makes it last |
| `sensitive-domain` | never | Banks, payments, password sites |
| `cross-site-typing`, `cross-site-navigate`, `first-destination` | never | They stop private data leaving for another site; a remembered allow would let an injected page drain mail |
| `upload`, `paste`, `evaluate`, `dialog-accept`, `destructive-shortcut` | never | Files, clipboard (may hold a password), page code, deleting |
| every `deny` rule (`secret-field`, `blocked-url`, `rate-limit` and the rest) | never | They are refusals, not asks |

Never words: a `high-risk-click` whose matched word is in the payment, money, delete or password groups of
`HIGH_RISK_WORDS` (pay, buy, purchase, order, checkout, transfer, withdraw, deposit, donate, save payment, delete,
remove, trash, erase, wipe, discard, empty trash, and the same words in the other languages) always asks. The
implementation splits `HIGH_RISK_WORDS` into "can remember" and "never" groups; a test pins every word to one group.
A click inside a payment frame (`isPaymentFrame`) always asks.

A decision can fire several rules. The gate skips the ask only when every `confirm` rule that fired has an `allow`
row for this host and none of them is on the never list. If any fired rule has a `block` row, the step is refused
without asking. A `deny` verdict is never changed by a row.

### Who can write the list

The list lives in `~/.stephen/permissions.json`, apart from `config.json`. Only `stephen listen` writes it, and only
on a request from the window (`isWindow(sock)` in `src/app/server.ts`, the same check as `browser.set` and
`chat.edit`):

- `confirm.answer` gets an optional `always: true`. The server honours it only when the answering socket is the
  window and the question is one the gate marked as rememberable. Then it writes the rows and answers the gate
  `approved`.
- `permissions.list` and `permissions.set {host, rule, choice: "ask" | "allow" | "block"}` serve the Settings page.
  Both are window only. `set` refuses `allow` for a never rule.

No MCP tool, voice command, CLI flag or config key writes the list. The gate process only reads it. The model has no
file tools, so it cannot edit the file; a test pins that no tool registry entry and no voice intent touches it.

The macOS dialog and MCP elicitation keep two buttons. An elicitation answer comes from the MCP client, which may not
be the owner's own window, so it never remembers.

### How the gate uses it

- `confirm.ask` gets `rememberable: [{host, rule}]` when every fired confirm rule can be remembered. The Ask box shows
  "Always allow" only then, with the host and a plain rule name ("press Enter to send on gemini.google.com").
- Before asking, the gate reads the list (small file, read per decision, no cache, so a change in Settings applies to
  the next step). Unreadable or malformed file: treat it as empty, so Stephen asks. Fail closed toward asking.
- A remembered allow writes an audit line like a click does, with `confirmation: "remembered"`, and the Activity page
  shows it. A remembered block audits as `declined`.
- The prompt text the model gets back is unchanged for block ("Not performed ... the user blocked this step on this
  site"), so the model cannot tell a block from a click and has nothing new to probe.

### Settings page

Permissions page: one row per remembered choice: host, plain rule name, a three-way control (Ask, Allow, Block), a
Remove button and the date it was set. An empty list says "Nothing remembered yet." A "Remove all" button behind
one confirm click. Cap: 200 rows; past that the Ask box stops offering "Always allow" and says the list is full.

## Known limits

- Inside a host the person allowed, the page still chooses its labels. A hostile page could label a Pay button
  "Send". The never words, the payment frame check and the sensitive-domain list still ask, but a page that hides a
  payment behind a harmless word on a host you allowed would pass. That is why rows are per exact host and never
  offered on sensitive sites. Upgrade path if it matters: remember (host, rule, element ref path) instead of (host, rule).
- Rows do not expire. Settings shows the date so old ones are easy to spot.

## Build order (each a small PR to qa, all `[DEV REVIEW]`)

- Task A (Haiku, read-only): list every ask a person sees for "type into Gemini in Chrome and send", and say which
  come from Stephen and which from the browser. Output: a table in this note. No code.
- PR 1 (Opus, safety code): `src/safety/remembered.ts`, a pure matcher (decision + rows to allow, block or ask), the
  never list, the `HIGH_RISK_WORDS` split, strict reader for `permissions.json`. Tests for every row of the table.
- PR 2 (Opus): app.sock `confirm.answer.always`, `permissions.list`, `permissions.set`, window only; protocol pair
  and fixture; tests that a gate connection and a non-window client are refused.
- PR 3 (Opus): gate wiring, `rememberable` on `confirm.ask`, audit line.
- PR 4 (Sonnet for the Swift, Opus review): Ask box "Always allow" button and the Settings Permissions page. Waits
  on Cris's click check.

Model rule for every brief: Opus for safety code and reviews, Sonnet for normal code, Haiku for read-only checks,
free agents for drafts. Every brief names this requirement and how it is verified; UI work needs a real Mac run.

## Questions for Cris

1. Should "Always allow" be offered for `high-risk-click` on Send and Post buttons, or only for Enter in a text box
   (`high-risk-key`) at first? Recommended: Enter only at first, clicks in a later PR once we see it used.
2. Is a row per exact host right, or do you want one row to cover a whole site (all of google.com)? Recommended:
   exact host.
