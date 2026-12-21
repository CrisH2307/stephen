# Agent loop: who does what

Goal: a loop that runs on its own (Plan, Design, Code, Test, Review) and saves paid tokens. Free agents do the easy
work. Claude plans, writes the safety code and reviews every diff. Cris is asked only about goals and clicks.

## Roles

| Role | Does | Never does |
|---|---|---|
| Claude dev lead | Plans, design notes, all safety code, writes free-agent tasks, reviews every free-agent diff, decides `[DEV REVIEW]` PRs | Merges into `main` |
| Review lane (Claude) | Reviews and merges PRs into `qa`, prepares the release PR `qa` to `main` | Merges into `main`, merges its own safety code without a dev review |
| OpenCode intern (`opencode run`, inbox #273) | Docs, test audits, new tests, small non-safety code from a written plan | Safety code, design choices, merges, pushes to `qa` |
| freellm (free LLM API) | Text in, text out: first drafts, summaries, format changes | Tools, files, git, the web, secrets, private data |
| Cris (owner) | Goals, requirements, strategy, permission clicks, merges `qa` to `main`, Mac click checks | |

## The loop

1. **Plan:** Claude dev lead turns a goal into small tasks, each with the template below.
2. **Design:** Claude writes a short design note (in the PR or `docs/`) for anything bigger than one file.
3. **Code:** safety code by Claude. The rest by OpenCode from the plan, or by Claude when the plan would be as long
   as the code.
4. **Test:** whoever wrote the code runs the checks in `AGENTS.md`. One full suite per machine.
5. **Review:** Claude dev lead reviews every free-agent diff. The review lane reviews and merges into `qa`.
   `[DEV REVIEW]` PRs need "Dev-lane review: approve." first.

## Task template for a free agent

```text
Goal:            one sentence, what is true when done
Requirement:     its id and its own words, quoted (docs/design/REQUIREMENTS.md, an issue or a design note)
Files allowed:   exact paths (new files named too)
Files forbidden: everything in "Always Claude-only", plus: ...
Plan:            numbered exact steps (for code: names, signatures, the test cases)
Acceptance test: the command that must pass, e.g. npx vitest run test/<folder>
Done check:      git diff --stat shows only allowed files; author and committer are Cris
Verified how:    the level reached (see "Requirement and verification"), and who ran it
Report:          "ready: #<n>" in #273, plus anything you were unsure about
```

freellm gets only the Goal and the text it needs, never repo secrets or private data. Its answer is a draft that
Claude checks and fixes before it lands anywhere.

## Always Claude-only

Every path in `SAFETY_PATHS` in `scripts/safety-paths.mjs`. That script is the one list: the `safety-paths` CI check
uses it, and a PR that touches one of those paths needs `[DEV REVIEW]` in its title. Do not copy the list here
(`test/checks/safety-paths.test.ts` fails if this section names a path).

## Requirement and verification (every task, every agent)

Why: the 2026-11-29 alignment check found work that fixed the lines a review named but not the requirement, UI and
setup work checked in CI but never on a Mac, and a product choice made under a standing ok that was not reported to
Cris as a decision.

1. **Name the requirement.** Every brief and every PR has a `Requirement:` line: the id and the requirement's own
   words, quoted. A review finding is not a requirement. Name the requirement the finding breaks.
2. **Write the acceptance test from those words, before the code.** It fails on the old code. The PR names it.
   A docs-only change has none: say so.
3. **Cover the requirement, not the reported lines.** Grep every surface the requirement applies to (each page, the
   menu bar, the CLI, voice, jobs) and say in the PR which ones hold now and which are left, with an issue for each
   one left.
4. **Say how it was verified.** Every PR and every "done" report has a `Verified how:` line with one level:
   `read through` (docs only), `unit test`, `CI`, `offscreen render`, `real Mac run (who, when)`, `Cris checked`,
   or `not verified`.
5. **A real Mac step for what CI cannot see.** Work on the helper UI, voice, Mac permissions, or setup and update
   steps a person follows needs `real Mac run` or `Cris checked` before it is called done. Use sample data only.
   - A PR that changes anything under `helper/` lists the two-minute click check steps (`docs/MAC-TEST-PLAN.md`)
     and what it changed, so Cris can test after merge. It does not wait for his check: once green with two reviews it
     merges on his yes, like every PR (Cris, 2026-12-06).
   - Such work with no Mac run keeps the `NEEDS_CRIS_REVIEW | ` title prefix. Once it merges with the Mac run still
     open (a helper PR, or a standing ok under rule 6), the top lead owns the open Mac check, lists it under
     "Decided for you" in every report until it is done, and it must be done before the next release PR.
6. **Read the body before a merge.** If a PR says Cris decides, checks or says ok, it waits for his "ok" with the
   PR number. Two agent approvals do not replace his decision. If Cris gave a standing ok ("merge without asking"),
   it may merge, and the next report to him lists it under "Decided for you", with one line on how to undo it.
7. **Change the requirement doc with the behaviour.** A PR that changes what Stephen does updates the matching row
   in `docs/design/REQUIREMENTS.md` (or its design note) in the same PR.
8. **CHANGELOG and reports claim only what was verified.** "Everywhere" or "on every page" needs the grep from
   step 3 behind it.

## Reviewing a free agent's diff

0. Quote the `Requirement:` line. Is it true for a person now, on every surface it applies to? Is the
   `Verified how:` level enough for this kind of work? If either line is missing, send it back.
1. `git diff --stat origin/qa...HEAD`: only allowed files. Anything else sends it back at once.
2. Read every line. Free agents invent APIs and skip edge cases: check each call exists.
3. Run the acceptance test and the tests of the touched folders.
4. `git log --format='%an <%ae> | %cn <%ce>' origin/qa..HEAD` shows only Cris.
5. No secrets, no em or en dashes, no new dependency.
6. Comment "approve", or "changes needed" with file:line.

## When to ask Cris

Only goals, requirements, strategy, permissions, and merges to `main`. Everything else the loop decides, and says
what it decided on #10.
