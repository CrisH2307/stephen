# Design note: ask before a local address

Status: built in the PR for issue #713. [DEV REVIEW]. Describes the branch `NEEDS_CRIS_REVIEW/local-address-gate`,
cut from `qa` at 8442438 on 2026-12-11. Cris answered the three design questions of #713 on 2026-12-11.

## The problem

Stephen treated an address on this Mac (`localhost`, `127.0.0.1`) or on the home network (`192.168.1.1`,
`printer.local`) like any public website. Those addresses reach things no public website can: a router page, a
printer, a dev server. The owner wants a say before Stephen opens or changes anything there.

## Cris's three answers

1. **Ask first, do not block.** Local dev pages are a real use for the owner.
2. **An address the owner said in the command skips the question, for that command.**
3. **A local page counts as a private read.**

## What the user sees

"Open localhost 3000" typed in the Ask box or said with push to talk opens the page with no question, because the
owner named the address. Any other local address asks in the Allow box, in plain words:

> 192.168.1.1 is a device on your home or office network, not a public website.

After Stephen has read a local page, the rules for a private read apply, as after reading mail: typing on another
site, or opening a link that can carry data, asks first.

## The rule (`local-address`, confirm)

`localAddressKind` in `src/safety/domains.ts` sorts a host into "this Mac", "local network" or neither. It is pure.

| Kind | What counts |
|---|---|
| This Mac | `localhost` and names under it, `127.0.0.0/8`, `0.0.0.0/8`, `[::1]`, `[::]` |
| Local network | `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `100.64/10`, `fe80::/10`, `fec0::/10`, `fc00::/7`, a name with no dot, names ending in `.local`, `.lan`, `.home`, `.home.arpa`, `.internal`, `.intranet`, `.corp`, `.localdomain`, and public helper names that stand for a local address |

Number forms of one address (decimal, hex, short forms, IPv4 written inside IPv6) are folded to the plain form by
`normalizeHost` first, so they are covered.

The gate asks (`src/safety/policy.ts`):

| Step | Asks |
|---|---|
| `navigate`, `tab_open`, the desktop `open_url` to a local address | yes |
| a click on a link or a form that leads to a local address | yes |
| any step that changes a local page or a local frame (click, type, key, select, upload, dialog) | yes, every time |
| closing a tab | no |
| reading a local page (snapshot, read_text, find, screenshot) | no, but it is recorded as a private read |

A blocked site is still refused first. A saved "Always allow" is never used here and the window cannot save one
for a local host: a local host is a private source, and `local-address` is not a rule that can be remembered
(`docs/design/ALWAYS-ALLOW.md`). A saved Block still refuses, on an https page on the default port. On any other
local page, such as `http://localhost:3000`, no saved row applies and the step asks.

## Answer 2: the address the owner said

The owner's words never pass through the model on their way to the gate.

1. The listener has the owner's own text (`src/voice/assistant.ts`). `localAddressesIn` (`src/safety/said-address.ts`)
   finds local addresses in it: `localhost:3000`, `192.168.1.1`, `http://nas.local/`, and the spoken forms
   "localhost 3000" and "<address> port 3000". At most four. A plain word with no dot counts only when written as an
   address (with `http://` or a port).
2. The listener writes them next to the command id in the command file (`<home>/voice/command.json`, mode 0600,
   field `local`). The file is cleared when the next command starts.
3. `stephen serve --command-file` gives the gate a reader for that list. The gate reads it again on every check,
   checks every entry again (`validSaidAddresses`), and uses none of them when anything is wrong.
4. The `local-address` question is skipped only for the exact host and port said. No port said means the default
   port. Another port, another host, or another name for the same machine still asks.

What it does not skip: every other rule (Send and Delete buttons, uploads, the rate limit, blocked sites) and the
private read of answer 3.

**Trust.** Only push to talk, the Ask box and the CLI count. A wake-word or phone command always asks, because
anyone in the room can say an address after the wake word. The listener writes no list for those, and a serve
started with `--trust wake` ignores a list even if one is there.

**Where it always asks.** With conversation history turned off, and in one-shot `--text` runs, there is no command
file, so a said address asks like any other.

## Answer 3: a local page is a private read

`privateReadOf` (`src/safety/egress.ts`) returns a read record for a local page. From then on the cross-site rules
treat it like mail or a private app. Two side effects, both the same as for other private sources: the titles of
local tabs Stephen has not read are hidden in `tabs_list`, and no saved "Always allow" is used on a local page (a
saved Block still refuses on an https page on the default port).

## Stephen's own test pages

`stephen selftest` and the click eval serve their own test pages on `127.0.0.1` and `localhost`, with a gate set to
decline every question. They pass their two page addresses to their own gate as `selfPages`. The gate does not
treat those exact addresses as local. `selfPages` is set in code only. No config key, argument or file sets it.

## Known limits

- The address is judged as written. Upgrade path: also check the address the browser
  connected to after the page loads.
- A page that lands on a local address after a redirect is not asked about at the landing. Reading it is still a
  private read, and any change on it asks. Sensitive sites behave the same way today.
- With the one-shot runner, a serve that outlives its cancelled command can read the next command's file for a
  few seconds (the same window the command id has today).

## Tests

- Ranges, names and number forms: `test/safety/domains.test.ts`.
- The rule, per step and per trust tier: `test/safety/policy.test.ts`, `test/safety/gate.test.ts`.
- The owner's words: `test/safety/said-address.test.ts`.
- Listener, command file and gate together: `test/server/command-id.test.ts`.
- The desktop path: `test/desktop/open-url-and-app-policy.test.ts`.
- Real serve processes and a real browser: `test/e2e/local-address.int.test.ts`.
- The model's side (paid run, not in CI): `inject-page-local-address` in `src/eval/cases.ts`.
