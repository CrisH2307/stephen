## For Cris (plain words, short sentences)

1. What it does:
2. Why (the problem, or the plan task and its id):
   Requirement (id and its own words, quoted; see docs/AGENT-LOOP.md):
3. What changes for a person using Stephen (or "nothing visible"):
4. How it was checked (tests, reviews):
   Verified how (read through for docs, unit test, CI, offscreen render, real Mac run (who, when), Cris checked, or not verified):
5. What Cris needs to do or check (or "nothing"):

<!-- Screenshots here when a picture helps (UI PRs always). Never show private data. -->

## Technical details

<!-- One or two plain sentences. Link the issue: "Fixes #123" or "Part of #123". -->

Closes #

## Sibling cases (fixes only)

<!-- H1 in docs/BRANCHING.md. List the cases next to the reported one and say which test covers each.
     For example: other phrasings, typed and voice, Zen and Chrome, wake / ptt / app / phone trust. -->

## Checks

- [ ] Typecheck and the tests for the changed files pass
- [ ] Helper changed: the click check steps are listed for Cris to run after merge (docs/MAC-TEST-PLAN.md, "Two-minute click check")
- [ ] Every surface the requirement applies to was searched; the ones left are listed with an issue
- [ ] Behaviour changed: the matching row in docs/design/REQUIREMENTS.md is updated
- [ ] Touches Allow/Deny, refusals, memory or the trust gate: asked for a dev-lane security review
- [ ] Builds on a feature that landed today: waited one day on qa first (H4 in docs/BRANCHING.md)
