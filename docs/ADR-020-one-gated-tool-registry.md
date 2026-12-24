# ADR-020: one gated tool registry, and CI guards every file that decides

**Status:** Partly built. In `qa`: build step 1 except the rest of `src/desktop/` (`scripts/safety-paths.mjs` lists only
`src/desktop/index.ts`), step 2 (the pin tests, #520) and the browser tools of step 3 (`src/server/registry.ts`, #536).
Not built: desktop, account and announce tools in the registry, step 4
(the plain serve guard) and step 5 (no act without a safety log). Proposed 2026-11-30 by the sys-design team. Cris said on 2026-11-30 that when the
safety log cannot be written, Stephen refuses the risky action and asks the person (decision 5). All of it is safety
work: `[DEV REVIEW]`, an independent Opus or Fable review per PR. Fits in front of the planned tools split
(`docs/design/tools-split.md`) as its step 0.
**Requirement:** NFR section 1 (every action and private read goes through the safety gate; zero known High
findings at each release) and F8.

## Context (checked at origin/qa 2369343)

- Four separate `registerTool` wrappers: `src/server/tools.ts:137-156`, `src/desktop/index.ts:83-96`,
  `src/accounts/index.ts:66-82`, `src/voice/announce.ts:129-136`. Inside a handler the gate is reached by
  `hub.action`, by `gateRead`, by a hand-written `gate().check` (`tools.ts:325, 391, 788, 1077`), or not at all
  (`announce` checks taint itself, by design, #306). Account tools arm taint by hand at 11 call sites.
- No test proves that every registered tool reaches the gate. Today's 38 tools are right. The rule lives in
  review, not in structure.
- `scripts/safety-paths.mjs:12-41` forces `[DEV REVIEW]` for `src/safety/` but not for `src/server/hub.ts`,
  `src/server/tools.ts`, `src/server/instance.ts`, `src/server/locks.ts`, `src/serve-args.ts`,
  `src/desktop/index.ts`, `src/accounts/index.ts`, `src/voice/announce.ts`, `src/safety`'s caller in
  `src/voice/claude.ts` (the strict MCP config), or the secret rules in `src/page/runtime.ts:738-890`.
- A plain `serve` (registered by `src/install.ts:37` for the person's own Claude Code) has no `--instance` and no
  `--session-state`. When it dies, Claude Code silently starts a new one with clean taint while the model still
  holds the private text (`src/server/instance.ts:4-6`). Voice has the guard; this path does not.
- The audit log fails open (`src/safety/gate.ts:381-385`, `src/server/hub.ts:612-618`).
- No tool call has a deadline (`src/server/tools.ts:143-152`).

## Decision

1. **One registry.** A single `registerGatedTool(def)` in `src/server/`. Every tool declares a class:
   `action` (the wrapper calls the gate before the handler), `privateRead` (the wrapper calls the read gate and
   arms taint after), `publicRead`, or `selfChecked` (an explicit short list, today only `announce`, each with a
   reason comment). The handler receives the gate decision; it cannot be called without one. Desktop, accounts
   and voice use the same function. The raw `mcp.registerTool` is used in that one file only.
2. **One test that walks the list.** It reads the registered definitions and fails when a tool has no class, when
   `selfChecked` grows without the list changing, or when a grep finds `mcp.registerTool` outside the registry.
   The tool order and schemas stay byte-identical (the order is the model's contract; keep the order test).
3. **The path list names every decision file.** Add the files above to `scripts/safety-paths.mjs` (and its exact
   copy in `src/telemetry/incident-ladder.ts`). For `src/page/runtime.ts`, move the secret rules to their own file
   first so the whole 2200-line file does not become a safety path.
4. **A plain serve guards itself.** With no `--instance`, `serve` derives one from its parent pid and takes the same
   lock (`src/server/instance.ts`). A second `serve` under the same parent is a restart: it starts with taint
   armed (`notePrivateData('private')`), so actions ask instead of running free. It does not go dead like voice,
   because the person is at the keyboard and can click Allow.
5. **Audit fail-closed for actions.** When the audit line for an allowed `action` cannot be written, the action is
   denied with a plain line ("I can't write my safety log, so I won't act. Check disk space."). Reads keep today's
   behavior.
6. **A deadline per class** in the same wrapper (ADR-018 item 7).

## Options considered

| Option | Why not |
|---|---|
| Keep convention, add only the walk test | The test can check registration but not that a handler called the gate. The class in the wrapper is what makes a bypass impossible to write by accident |
| A lint rule | Same gap, and a new tool to maintain |
| Put the whole of `src/server/`, `src/desktop/`, `src/accounts/` on the path list by folder | Simple and safe. Cost: every tool text tweak needs `[DEV REVIEW]`. Acceptable as the first PR; narrow it after the registry lands |
| Dead-stop a restarted plain serve like voice | A long desktop Claude Code session would lose its browser tools for good on one crash |

## Consequences

- Good: a new tool cannot skip the gate or forget taint; reviewers are called for every decision file; the
  restart hole on the desktop path closes; one place for deadlines and for the perf team's voice tool profile (P1).
- Cost: every tool file is touched once. Do it family by family behind a pin test.
- Risk: a behavior change hidden in a mechanical move. Mitigation: PR 0 pins behavior (tool list, order, schemas,
  and one gate-call assertion per tool with a fake gate) before any move.

## Build order (one small PR each)

1. Extend `scripts/safety-paths.mjs` by folder (`src/server/`, `src/desktop/`, `src/accounts/`,
   `src/voice/announce.ts`, `src/serve-args.ts`). Check: the script's own test with a changed-file fixture.
2. PR 0: pin tests only (fake gate records calls; every tool's class is asserted from behavior).
3. `registerGatedTool` plus browser tools moved. Then desktop. Then accounts (taint arming moves into the wrapper,
   11 call sites deleted). Then announce as `selfChecked`. Each: pins stay green, injection eval rerun.
4. Plain serve instance guard. Check: start two serves under one fake parent; the second reports taint armed.
5. Audit fail-closed for actions. Check: an audit sink that throws; the action is denied with the line.
