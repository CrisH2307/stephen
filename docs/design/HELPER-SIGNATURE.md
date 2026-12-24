# Design note: a stable signature for Stephen Helper (#794)

**Status:** proposed, 2026-12-22. Waits for the owner's answers to the questions at the end. Nothing is built.
Describes `qa` at commit `08b293b7`.

Requirement, issue #794: "As a person using Stephen, I want the permissions I gave Stephen Helper to stay after an
update, and I want it to reach my everyday Chrome without Full Disk Access."

Related: #778 (the story), #793 (name Full Disk Access in the error), #556 (setup in 15 minutes),
[ADR-011](../ADR-011-packaging-signed-app.md) (one signed and notarized app, waits for decision D1).

Every claim about macOS below carries one of two marks:

- **[docs]** checked in a document, with the link.
- **[verify]** not proven. It must be checked on a real Mac before any code relies on it.

## The problem in plain words

`stephen install-helper` compiles the Swift helper on the person's own Mac and signs it ad hoc:
`codesign --force --sign - --identifier dev.stephen.helper` (`codesignArgs` in `src/helper/install.ts`).

An ad hoc signature has no signer. It names exactly one build. So after every rebuild macOS sees a new app:

- Input Monitoring is forgotten, even when the switch still looks on. The person must remove Stephen Helper from the
  list, add it again, and reopen it (`docs/MAC-TEST-PLAN.md` step 0.2, four hand steps after every rebuild).
- Full Disk Access, Accessibility, Microphone and Automation are tied to the same identity, so they are at risk in
  the same way.
- The listener that the helper starts cannot read Chrome's `DevToolsActivePort` file (EPERM, proven in #778). Full
  Disk Access for Stephen Helper is the workaround, and a rebuild can lose that too.

The install already skips the build when nothing changed (the fingerprint and stamp in `install.ts`). That helps on
releases with no Swift change. It does nothing for a release that changes the helper, and most do.

## What macOS ties to the signature

- macOS records an app's **designated requirement** (DR) next to each privacy choice, and checks later builds against
  it. "macOS solves this problem by recording your app's DR in its database of apps authorized to access the
  microphone." **[docs]**
  [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)
- "Ad hoc signed code [...] has a DR but it's tied to that specific version of the code. [...] macOS can't reliably
  track the identity of the code." **[docs]** TN3127. This is the cause of step 0.2.
- A DR made from a real signing identity names the signer and the identifier, not the build. So a rebuild signed by
  the same identity with the same identifier is the same app to macOS. **[docs]** TN3127, section "Designated
  requirement".
- TN3127 gives the microphone as its example. That the same rule covers Input Monitoring, Accessibility, Full Disk
  Access and Automation is the common understanding, but **[verify]** for each one.
- Ad hoc signing "does not use an identity at all, and identifies exactly one instance of code". **[docs]**
  `man codesign`, section "Signing identities".
- The exact DR that `codesign` writes for a self signed certificate (expected: the identifier plus the hash of that
  one certificate) **[verify]** with `codesign --display -r -` on a signed test app.

### What we do not know about the Chrome read

#778 proved that macOS refuses the read for the listener started by the ad hoc helper, and that Full Disk Access
fixes it. It did not prove why a listener started from a terminal can read the same file, or why no prompt appeared.

A signature does not grant access by itself. It only lets macOS remember a grant. So the honest expectation is:

- A stable signature alone will **probably not** open Chrome's folder. **[verify]**
- It may let macOS show a normal "allow access to data from other apps" prompt once, where today it silently
  refuses. **[verify]**
- In the worst case Full Disk Access is still needed once. With a stable signature that one switch then survives
  every later rebuild, which is the real gain. **[verify]**

#794 asks for this answer "from a real Mac check". That check is step 0 below. It needs signing and permission
clicks, so it is the owner's (or an Opus coder's with the owner at the Mac), not part of this note.

## Options

| | A. Keep ad hoc, guide the re-grant | B. Local self signed identity | C. Apple Development certificate | D. Developer ID and notarization |
|---|---|---|---|---|
| Money | 0 | 0 | 0 (free Apple account) **[verify]** | 99 USD a year (ADR-011) |
| Grants survive a rebuild | No | Yes **[verify]** | Yes **[verify]** | Yes **[docs]** TN3127 |
| Owner, one time | Nothing | Make the identity, answer one keychain prompt, grant everything one last time | Install full Xcode, sign in, make the certificate, grant everything one last time | Join the program, make the certificate, own a build and notarize pipeline |
| Friend, one time | Nothing new | The same as the owner, on their own Mac | Full Xcode (many GB) and their own Apple account | Download and open. No build tools |
| Friend, each update | Up to four hand steps per permission | Nothing, or one keychain password | Nothing until the certificate expires | Nothing |
| New secret | None | A private key per Mac, in that Mac's login keychain | A private key per person, in their keychain | One Developer ID key for the project |
| Work to build | None (#793 is the words) | Small: two source files and tests | Small in code, large in setup text | Large: ADR-011, ADR-013 |

### A. Keep ad hoc and guide the re-grant

What we have, plus #793. No cost, no secret, no new risk. The pain stays: every helper change costs each person the
hand steps again, for every permission they use. It also keeps the owner's test loop slow, because each Mac check
starts with step 0.2.

### B. A self signed identity made on each Mac

Each Mac makes its own code signing certificate once and keeps it in the login keychain. `install-helper` signs with
it when it is there, and falls back to ad hoc when it is not.

- Nothing is shared. No key leaves the Mac. No key and no certificate is ever in the repo, in `~/.stephen`, in a log
  or in CI. CI and tests keep ad hoc.
- Making it by hand: Keychain Access, Certificate Assistant, "Create a Certificate", type "Code Signing". The key is
  born inside the keychain and never touches the disk. About six clicks. Other projects document this same way to
  keep Accessibility across rebuilds, for example the
  [yabai install guide](https://github.com/koekeishiya/yabai/wiki/Installing-yabai-%28from-HEAD%29). That is another
  project's page, not Apple's, so the whole flow is **[verify]**.
- Making it by command (later, for friends): `openssl` plus `security import -x -T /usr/bin/codesign`. `-x` marks the
  key as non-extractable (**[docs]** `man security`). The key file exists on disk for a moment in a private temp
  folder and must be deleted in a `finally`. That code is a secret write path. **[verify]** that it works with the
  system's own `openssl`.
- `codesign` can use an identity from the login keychain by name or by hash (**[docs]** `man codesign`). That an
  untrusted self signed certificate is accepted for local signing, with no admin password, is **[verify]**.
- The first signing shows a keychain prompt ("codesign wants to sign using key ..."), with Allow, Always Allow and
  Deny, and asks for the login password. Only a person may answer it. **[verify]** the exact prompt.
- A local app that was never downloaded is not checked by Gatekeeper, so an untrusted signer is not blocked at
  launch, same as ad hoc today. **[verify]**

Risks:

1. **The key is the new gate.** Whoever can sign with it can build a different program that macOS treats as Stephen
   Helper, with its Input Monitoring, Full Disk Access and the rest. With "Always Allow", any program running as the
   person can run `codesign` with the key, silently. With "Allow" each time, a rebuild costs one password, and
   nothing signs silently. Ad hoc has no such key.
   Context: this is not a new class of risk. A program running as the person can already edit `~/.stephen` or the
   built code that the helper starts. But it is a wider door, and it must be the owner's choice.
2. **Lost or replaced identity.** A new Mac, a new login keychain or a deleted certificate means one full re-grant.
   Acceptable: that is today's cost on every build.
3. **Certificate expiry.** A self signed certificate has an end date. If macOS refuses to sign with an expired one,
   the fix is a new identity and one re-grant. Pick a long life (for example ten years). **[verify]**
4. **Stale rows.** Old ad hoc rows for `dev.stephen.helper` may stay in the privacy lists and confuse the first
   grant. One clean reset at the switch (`tccutil reset All dev.stephen.helper`, run by the person) should clear
   them. **[verify]**

### C. An Apple Development certificate

A free Apple account can make an "Apple Development" certificate in Xcode. The DR then names Apple as the issuer and
the person's team, which is stronger than B.

- Needs full Xcode, not only the command line tools, and an Apple account signed in. **[verify]**
- The certificate lasts one year. Whether the DR survives a renewal **[verify]**.
- The signature carries the person's name. It stays on their Mac, but it is personal data inside the app.
- For friends this is heavier than B in every way. It only makes sense for a developer who already has Xcode.

`install-helper` could accept any identity name (see step 1), so C costs no extra code: a developer who prefers it
can point Stephen at their Apple Development identity instead of a self signed one.

### D. Developer ID and notarization

The end state in ADR-011: one signed, notarized app that friends download. The DR names the team, so grants survive
every update and every certificate renewal (**[docs]** TN3127, the Team ID check). Friends need no build tools.

- 99 USD a year, and decision D1 says later, when there is budget.
- A notarized app must use the hardened runtime
  ([Apple: notarizing macOS software](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)).
  The helper starts Node, so this needs the experiments E1 and E2 in `docs/ARCHITECTURE-PLAN.md`. **[verify]**
- The Developer ID key is a real project secret. If it leaks, someone can ship a fake Stephen that macOS trusts. It
  lives in the owner's keychain, or in CI as a new secret, which needs the owner's yes.
- It only helps people who install the prebuilt app. A person who builds from source is still on A, B or C.

### Not offered: ad hoc with a hand written requirement

`codesign` accepts a custom DR (`-r`), so an ad hoc build could claim "any code named dev.stephen.helper is me".
Any program could then claim the same name and take the grants with no key at all. Rejected.

## What each option does to each permission

"Kept" means: granted once, still working after a rebuild, with no hand step. Every "kept" under B and C is
**[verify]** until step 0 has run.

| Permission (why the helper has it) | A. Ad hoc | B. Self signed | C. Apple Development | D. Developer ID |
|---|---|---|---|---|
| Input Monitoring (Fn+Option, F5, Esc) | Lost. Remove, add, reopen | Kept | Kept | Kept |
| Accessibility (media keys) | Lost or stale | Kept | Kept | Kept |
| Microphone (listener started by the helper) | Asked again | Kept | Kept | Kept |
| Automation (browsers, media apps) | Asked again, per target app | Kept | Kept | Kept |
| Full Disk Access (Chrome's folder, #778) | Lost. Switch on again | Kept if still needed | Kept if still needed | Kept if still needed |
| Chrome read with no Full Disk Access | No (proven, #778) | Unknown, probably no | Unknown, probably no | Unknown, probably no |

Every option except A costs one last full re-grant on the day of the switch, because the DR changes once. Moving
from B to D later costs one more.

## Recommendation

**B now, as an opt-in bridge. D stays the end state under ADR-011. A stays the fallback.**

- B is the only option that removes the repeated hand steps today, for no money, without waiting for D1.
- It is opt-in: with no identity on the Mac, `install-helper` does exactly what it does today. Nothing changes for CI,
  for tests, or for a friend who has not chosen it.
- The owner gets the gain first, where the cost is highest: the Mac check loop before every release.
- Keychain prompt: recommend "Allow" each time (one password per rebuild, nothing signs silently). The owner may
  prefer "Always Allow" on a development Mac. See question 3.
- C needs no decision: step 1 accepts any identity name.
- The Chrome goal in #794 ("without Full Disk Access") is probably not met by any signature. Step 0 gives the proof.
  If it is not met, #793's text stays the answer, and the grant becomes a one time step.

## Steps

### Step 0: the Mac check (before any product code)

Owner at the Mac, about 30 minutes. It uses a throwaway test app with its own bundle id (`dev.stephen.sigtest`), so
the real helper's grants are not touched. The test app is a few lines of Swift, built in a temp folder, never
committed. A script for it would be its own small PR.

1. Make a self signed code signing certificate in Keychain Access (name: `Stephen Local Signing`).
2. Build the test app. Sign it with that identity. Note the DR (`codesign --display -r -`).
3. Grant it Input Monitoring and Accessibility. Confirm both work.
4. Change one line, rebuild, sign again. Are both grants still working, with no hand step? (the main question)
   Also check that System Settings shows one row for the test app in each list, not two.
5. With Full Disk Access off, let a child process that the test app starts (a short `node` or `cat` run) read
   Chrome's `DevToolsActivePort`. Read, prompt, or EPERM? (the #794 question) The test app may also try a direct
   read. The child matters: in #778 the refused read came from the listener, a child of the helper, and macOS
   decides by the app that started it.
6. Switch Full Disk Access on, rebuild, sign again. Is the read still allowed?
7. Write down each keychain prompt and each macOS prompt, word for word, and the macOS version.

Result: one comment on #794 with the seven answers. If step 4 fails, B is dead and the choice is A or D.

### Step 1: `install-helper` signs with a chosen identity (first code PR)

Only after the owner's yes and a passed step 0. Signing decides who macOS trusts, so: Opus, `[DEV REVIEW]` in the
title, an independent review, the full suite locally. `src/helper/` is not on the `scripts/safety-paths.mjs` list
today. The PR should add `src/helper/install.ts` to it.

- `src/helper/install.ts`: `codesignArgs(appPath, identity)` takes the identity instead of the fixed `-`. The
  identity comes from one new optional config value (the certificate's name or hash, never a key). No value, or an
  identity that is not in the keychain: ad hoc, as today, with one plain line that says so. The fingerprint already
  covers `codesignArgs`, so a changed identity rebuilds once.
- `src/config.ts`: the one optional field (a contract change and a safety path, hence the full suite).
- `src/helper/install.ts`, `nextSteps` and the final log line: say which signer was used, and drop the "rebuilding
  changes the signature" warning when a stable identity signed.
- `test/helper/install.test.ts`: ad hoc when unset, the identity when set, fallback when it is missing, a failed
  signing keeps the old app in place (sibling of the existing `codesign failed` case).
- `docs/MAC-TEST-PLAN.md` step 0.2: the four hand steps apply only to ad hoc builds.

### Later steps (each its own issue)

- `stephen doctor` shows the signer and warns when the helper is ad hoc (`src/helper/doctor.ts`).
- A command that makes the identity for friends, so they do not need Keychain Access by hand. This is the secret
  write path described under B. Design review first.
- Setup text for the one last re-grant.
- "Zen for Stephen" is also signed ad hoc (`src/zen-launcher.ts`). It holds no privacy grants of its own that we
  know of, so it is out of scope here. **[verify]**

## Questions for the owner (yes or no)

1. May we run step 0 on your Mac with you (about 30 minutes, a throwaway test app, one certificate in your login
   keychain)? Recommended: yes.
2. If step 0 passes: build option B as an opt-in, with ad hoc as the fallback? Recommended: yes.
3. For the keychain prompt on your own Mac: do you want "Always Allow" (no password per rebuild, but any program on
   your Mac could sign as Stephen Helper)? Recommended: no, use "Allow" and type the password per rebuild.
4. Should friends get option B in 0.1.6, before Developer ID? Recommended: no. Owner's Mac first, friends after one
   clean release with it.
5. Is Developer ID (99 USD a year, decision D1) still "later, when there is budget"? Recommended: yes, unchanged.
6. If step 0 shows that Chrome still needs Full Disk Access once: is a one time Full Disk Access switch that then
   stays acceptable for #794? Recommended: yes.

## Verification

Docs only, so there is no acceptance test. Verified how: read through. The code facts were read in `qa` at
`08b293b7`. The Apple quotes were read on 2026-12-22. Nothing was signed, installed or granted for this note.
