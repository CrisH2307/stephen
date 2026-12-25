# Which file owns which fact

When two files disagree, the owner below is right: fix the other one, or replace its copy with a link. Dated records
(`HANDOVER`, `HANDOFF-*`, `REVIEW-*`, `VERIFY-*`, `PLAN-*`, `docs/research/`) say what was true on their date.

| Fact | Owner |
|---|---|
| Rules for agents, commits, checks before a PR | `AGENTS.md` |
| Branches, who merges, releases, rules H1, H2 and H4 | [BRANCHING.md](BRANCHING.md) |
| Agent roles, the task template, `Requirement:` and `Verified how:` | [AGENT-LOOP.md](AGENT-LOOP.md) |
| Safety paths | `SAFETY_PATHS` in `scripts/safety-paths.mjs` |
| Which check enforces a rule, and what GitHub blocks | [RULES-ENFORCED.md](RULES-ENFORCED.md) |
| What CI runs | `.github/workflows/ci.yml` |
| Version, dependencies, npm scripts | `package.json`; the helper's own version is `helper/VERSION` |
| What changed in each version | `CHANGELOG.md` |
| Commands | `node dist/cli.js --help` |
| Test counts | A test run. Write a count only in a PR body or a dated record. |
| What Stephen must do | [design/REQUIREMENTS.md](design/REQUIREMENTS.md) |
| Speed, cost and reliability targets | [NFR-STEPHEN.md](NFR-STEPHEN.md) |
| Status of a decision or design note | The `Status` line of that ADR or note |
| Release gate, and going back | [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md) |
| Checks on a real Mac | [MAC-TEST-PLAN.md](MAC-TEST-PLAN.md) |
| What is stored on the Mac, and what leaves it | [DATA-STORES.md](DATA-STORES.md) |
| Prompt injection coverage per source | [INJECTION-COVERAGE.md](INJECTION-COVERAGE.md) |
| OWASP LLM risks, mapped to code and tests (dated 2026-12-24) | [research/OWASP-LLM-MAP.md](research/OWASP-LLM-MAP.md) |
| Words | [guide/GLOSSARY.md](guide/GLOSSARY.md) |
| Open work | GitHub issues |

How Stephen works, in reading order: [design/README.md](design/README.md). For people who use it:
[guide/README.md](guide/README.md).
