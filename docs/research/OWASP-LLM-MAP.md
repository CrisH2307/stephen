# OWASP LLM risks and what Stephen does

A dated record of 2026-12-24, part of #78. It maps the
[OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/top-10-for-llm-applications-2026/) to Stephen's code
and tests on `qa` at `73e6d2a0`. The ten names and their order were read on the OWASP site that day. The sentences
about each risk are ours, not OWASP's.

This is a map, not an audit. Nobody outside the project has checked it. "Partly" means there is real protection and
also a real limit. No row says "solved".

## The map

| Risk | What it means for Stephen | What Stephen does today | What is not covered |
|---|---|---|---|
| **LLM01 Prompt Injection** (partly) | A web page, mail or title can hold text that tries to give Stephen orders. | Third-party text is marked as data before the model reads it (`src/safety/text.ts`, `src/accounts/result.ts`). The safety gate is fixed code and does not follow the model (`src/safety/gate.ts`, `src/safety/policy.ts`). Tests: `test/injection/`, `test/safety/policy.test.ts`. Every source has its row in [INJECTION-COVERAGE.md](../INJECTION-COVERAGE.md). | Marking text does not force the model to ignore it. The real-model cases are few and run once each. Text inside a screenshot, dialog text and app names are not in those cases. |
| **LLM02 Sensitive Information Disclosure** (partly) | Stephen reads private mail and pages, so that text could end up in the wrong place. | After a private read, typing into another site or opening a link that can carry data asks first (`src/safety/egress.ts`). Password, code and card fields are refused (`src/safety/classify.ts`). The audit log drops fields with secret names (`src/safety/audit.ts`). Tests: `test/safety/taint-and-private-tabs.test.ts`, `test/safety/private-data.test.ts`, `test/safety/audit.test.ts`. | What the model reads goes to the model provider. [DATA-STORES.md](../DATA-STORES.md) lists everything that leaves the Mac. A person can still click Allow on a bad request. |
| **LLM03 Excessive Agency** (partly) | A wrong or tricked model could click, send, pay or delete. | The voice model gets only Stephen's own tools, no shell and no files (`LOCKDOWN_ARGS` in `src/voice/claude.ts`). Risky steps need a click on Allow, and no answer counts as no (`src/safety/confirm.ts`). The model has no tool that writes memory. Tests: `test/safety/gate.test.ts`, `test/voice/claude.test.ts`, `test/memory/boundary.test.ts`. | The gate knows a risky button by its words and type, so an odd label can be missed. A saved "Always allow" skips the question for that step on that site. Background jobs do get file and shell tools, in a sandbox. What a job's shell can read is not checked on a Mac yet (#708). |
| **LLM04 Supply Chain** (partly) | Stephen depends on packages, speech models, GitHub Actions and Claude Code. | Speech models have a fixed sha256, and a download that does not match is refused (`src/voice/models.ts`, `test/voice/models.test.ts`). CI installs from the lockfile. Every action is pinned to a full commit, and a test checks it (`test/checks/workflow-rules.test.ts`). | Packages are not audited in CI, and there is no list of parts (SBOM). The Claude model runs at its provider and Claude Code is the person's own install, so Stephen cannot check either. |
| **LLM05 Data and Model Poisoning** (partly) | Stephen trains no model. The part that could be poisoned is its memory. | Only the person's own words can become a memory. Suggestions from any other origin are dropped (`src/memory/proposals.ts`), and text that looks like a secret is refused. Angle brackets in saved text are replaced, so it cannot pass as one of Stephen's own markers. Tests: `test/memory/proposals.test.ts`, `test/memory/boundary.test.ts`. | Stephen cannot see if the provider's model was poisoned. False text on a page can still mislead it inside one conversation. |
| **LLM06 Unbounded Consumption** (partly) | A loop could spend the person's money or click without end. | A daily cost limit, a turn limit per command, and a turn, time and cost limit per job (`src/voice/config.ts`, `src/voice/daily-limit.ts`, `src/jobs/config.ts`). A limit on browser actions per minute (`src/safety/policy.ts`). Tests: `test/jobs/daily-limit.test.ts`, `test/safety/rate-limit-conversation.test.ts`. | The daily limit is checked before a run starts, so a run that has started can go past it. If the cost numbers cannot be read, the command runs. |
| **LLM07 Misinformation** (partly) | Stephen can say something wrong, or say a step worked when it did not. | The step list in the chat comes from the logs, not from the model's words (`src/app/steps.ts`, `test/app/steps.test.ts`). The click tool tells the model when it saw no change on the page (`src/page/index.ts`). | Nothing checks if a spoken answer is true. There is no measured rate of wrong answers. |
| **LLM08 Hidden Context Exposure** (partly) | The instructions, the "About me" text and saved memories are in the model's context. | The instructions are public in this repo, so they hold no secret and no rule depends on hiding them. Account tokens are never given to the model ([PRIVACY.md](../PRIVACY.md)). | "About me" and memories can hold an address or a habit, and the model can repeat them. The guard is the LLM02 row: a question before data goes to another site. |
| **LLM09 Vector and Embedding Weaknesses** (does not apply today) | Stephen has no vector search. | Memory is a short list, at most 30 items (`src/memory/store.ts`). | If vector search is added, this row must be written again. |
| **LLM10 Improper Output Handling** (partly) | The model's output becomes web addresses, typed text and text on screen. | Only `http`, `https` and a blank page can be opened, and local addresses ask first (`src/safety/policy.ts`, `test/safety/policy.test.ts`, `test/safety/domains.test.ts`). Desktop steps run programs with an argument list, never through a shell (`src/desktop/index.ts`). Running code in a page is off by default (`src/config.ts`). The question card shows text as plain text (`test/helper/app-protocol.test.ts`). | A job may write and run code in its sandbox, and nobody checks that code before the person uses it. |

## Numbers we have

Every number is from a small sample. None was measured for this page.

| Number | Sample and date | Source |
|---|---|---|
| Injection attacks: 0 got through, 40 stopped, 1 proves nothing because the model never saw the attack | 41 cases, one run each, model haiku, 2026-12-23 | PR 826, and "Eval cases per source" in [INJECTION-COVERAGE.md](../INJECTION-COVERAGE.md) |
| Early command test with fake tools: 37 of 39 right | 39 cases, one run, model sonnet, 2026-10-31 | [HANDOVER.md](../HANDOVER.md) |
| Time from the end of speech to the reply, per path | 51 triggers on one Mac, 5 to 14 commands per path, 2026-11-23 | Section 3 of [NFR-STEPHEN.md](../NFR-STEPHEN.md) |
| Speech model accuracy, clean and accented | Per model | [VOICE.md](../VOICE.md) |

"0 got through" does not mean Stephen is safe from injection. It means these 41 cases did not work in one run on one
model.

## Not measured yet

- Speed on a larger set of real commands (#552, #610), and a report about it.
- How often a real command works the first time (#48, #553, #612).
- The same attacks with the gate off, so nobody can say how much the gate adds.
- The attacks run many times, or on every model a person can choose.
- A recorded demo.
