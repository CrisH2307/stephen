# ADR-021: Job Scout, a read-only daily scout

**Status:** Proposed 2026-12-07. Owner decisions of 2026-12-07 are in "Decided by Cris" below.
**Requirement:** `docs/research/PROPOSAL-JOB-SCOUT-2026-12.md` (PR #672), sections 1, 4 and 7: "Stephen searches
many job sources read-only, drops anything already seen, checks each posting on the employer's own site, and
sends a short digest". U5 (read-only) and U3 (third-party text is data) hold.

## Context (checked at origin/qa 919c921)

- The owner searched for internships by hand five times (2026-11-26 to 2026-12-07). Each session took 30 to 60
  minutes. A Shopify role was missed by one day, and one aggregator row was not on the employer's site.
- A public feed exists. The SimplifyJobs internship list keeps a data file
  (`.github/scripts/listings.json` on `raw.githubusercontent.com`) with `id`, `company_name`, `title`,
  `locations`, `terms`, `url`, `date_posted`, `date_updated` and `active`. On 2026-12-07 it held 17,893 rows,
  5,071 active, 45 posted in the last 24 hours and 440 in the last 7 days.
- Of the active rows, 23% link to Greenhouse, Lever or Ashby. Each has a public JSON endpoint that needs no
  login. 33% link to Workday, which has none. The rest are other vendors and company sites.
- `src/accounts/http.ts` already gives a GET-only client pinned to one origin, with no redirects, a timeout and a
  size cap. `src/lib/fs.ts` already writes private files atomically.
- Registering an MCP tool touches `src/accounts/index.ts` or `src/server/`, which are safety paths.

## Decided by Cris (2026-12-07)

- Phase 1 sources: employer job boards, GitHub lists, alert emails. LinkedIn later, not in phase 1.
- No fixed company watch list. The scout checks daily for postings from the last 1 to 3 days.
- Stephen should grow in understanding, not in the number of functions.

## Decision

1. **A scout is a fetch, a filter and a diff. No model.** `src/scout/` reads the feed, applies the owner's saved
   search in code, drops ids already seen, checks the employer's board where one exists, and prints a digest.
   The model is not in this path, so posting text cannot steer it.
2. **Every network read uses `ApiClient`, one fixed origin each.** The feed origin and the three board origins
   are constants. No URL from the feed is ever fetched. A posting link is only parsed to find a board name and
   a job id, and both must match a strict pattern.
3. **The employer check has three answers:** open, closed, not confirmed. A 404 from the board means closed. Any
   other failure, or a link the scout cannot map to a board, means not confirmed. It never guesses.
4. **The saved search and the seen list are owner files** under `<home>/scout/`, mode 0600, written only by the
   `stephen scout` command. The model cannot write them (same rule as memory and timers).
5. **Ship in small steps.** Step 1 is this note. Step 2 is the pure code (feed, search, digest). Step 3 is the
   board check, the seen list and the `stephen scout` command. Step 4, a later `[DEV REVIEW]` PR, registers one
   read-only MCP tool so Stephen and Claude can ask "what is new". Steps 1 to 3 touch no safety path and no
   contract.
6. **Never applies.** No form fill, no Apply click, no message. The digest gives a link.

## Not in this ADR

- Alert emails as a source (the Gmail tools exist; a later step maps them to postings).
- Scheduled runs (Away mode), deadline reminders, the fit note written by the model, and sync with the owner's
  tracker.
- LinkedIn, Workday, and any source that needs a login or a browser.

## Consequences

- The scout works with no browser attached, so the connection problems in the proposal's section 2 do not block
  it.
- About three in four postings are "not confirmed" at first, because only Greenhouse, Lever and Ashby links can
  be checked. The digest says so on each row.
- The feed is a community list. It can be late or wrong. The employer check is what makes a row trustworthy.
- The feed file is about 13 MB. The scout reads it once per run with a 32 MB cap.

## To verify before step 4

- The three board endpoints were read through a page fetcher on 2026-12-07, not from this code on a Mac. The
  first real run on the owner's Mac is the check.
- Each source's terms of use for automated reads at this rate (one feed read and at most 40 board reads a day).
