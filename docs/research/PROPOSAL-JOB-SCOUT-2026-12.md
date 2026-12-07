# Proposal: Job Scout (2026-12)

A proposal, not a design and not a work order. Nothing here changes a fixed decision (U1 to U9). It needs the owner's yes, and an ADR before any code.

## 1. Summary

- **The idea.** "Stephen, check for new internships." Stephen searches job sources read-only, drops anything already seen, checks each posting on the employer's own site, and sends a short digest: new roles, fit, deadline, and which ones close this week.
- **Why.** Over five sessions (2026-11-26 to 2026-12-07) the owner searched for Summer 2027 internships by hand with Claude. It worked, but it was slow and it missed things (section 2). Every step was a read. That is exactly the kind of work Stephen is allowed to do today (U5: read-only).
- **Scheduled is opt-in.** A weekly or daily run is the "Away mode" briefing from `IDEAS-RESEARCH-2026-11.md` 2.6 with one fixed topic. Off by default (U9).
- **No LinkedIn automation by default.** LinkedIn's terms forbid automated access to the site (verify the current wording). Stephen reads LinkedIn's own job-alert emails instead (section 4, source B).
- **Never applies.** Stephen never clicks Apply, never fills a form, never sends a message. It hands the owner a link.

## 2. What went wrong when we did this by hand

Evidence from the owner's job-search sessions, 2026-11-26 to 2026-12-07.

| What happened | Cost | What Job Scout would do |
|---|---|---|
| Shopify's Summer 2027 roles closed Nov 30. A public list still showed them as open on Dec 1 | A strong-fit role missed by one day | Re-check status on the employer's site. Warn 7 days and 2 days before a deadline |
| KPMG AI Builder had been marked "skipped" in October. It reappeared with a 2-day deadline | Almost missed | Re-score an old posting when it reappears, instead of trusting the old verdict |
| An eBay Toronto internship was on an aggregator but not on eBay's careers site | Time spent on a posting that may not exist | Mark "not found on employer site" before the owner spends time on it |
| Workday, Eightfold and Ashby pages came back empty to a plain fetch (rendered by JavaScript) | Many postings unreadable without a browser | Use the employer's public job-board API where one exists (section 4, source A) |
| Stephen could not connect: Zen was not started with "Zen for Stephen", Chrome remote debugging was off, the Claude extension was signed out | Three dead ends in one session | One "Reconnect" screen that says which fix applies (section 7) |
| LinkedIn showed a sign-up wall to every automated read | No LinkedIn results at all | Read LinkedIn's job-alert emails instead |
| The owner's rules (4-month summer term only, no Montreal, Master's student, grad Aug 2028) were re-checked by hand on every posting | Most of each session | Filter on a criteria file the owner writes once |

## 3. What the owner sees

A digest in the Stephen app, and on the phone if Away mode is on:

> 3 new internships since Monday. 1 closes this week.
> - **BMO Data Analyst, Summer 2027 (4 months).** Toronto. Closes Dec 26. Fit: high. [Open posting]
> - **eBay Data Science & Analytics.** Toronto. Closes Dec 18. Not found on eBay's own site. [Open posting]
> - Skipped 9: 6 wrong term, 2 undergrad only, 1 Montreal. [See why]

Each row links to the employer's page. The "See why" list keeps the filter honest, so the owner can spot a wrong skip.

## 4. Sources, safest first

| Source | How Stephen reads it | Login | Risk | Verdict |
|---|---|---|---|---|
| **A. Employer job-board APIs** (Greenhouse, Lever, Ashby, Workday) | Plain HTTPS GET of the public job list for each company on the owner's watch list | No | Low. These are published so job boards can list the roles. Endpoints to verify before an ADR | Start here |
| **B. Job-alert emails** (LinkedIn, Indeed, Intern Insider alerts already in Gmail) | Existing `gmail_search` and `gmail_read` tools | Already connected | Email is low-trust text (U3). Read it, never act on it. Links are re-checked on the employer site | Start here. This is how LinkedIn gets covered |
| **C. Public aggregators** (Intern Insider, community GitHub lists) | Read-only page reads | No | Lists go stale (the Shopify case). Only a lead, never the final word | Phase 2 |
| **D. LinkedIn in the owner's browser** | Owner-started only, a few pages, read-only | Owner's own | Terms forbid automation, so the account could be restricted | Not scheduled. Owner-started at most, and only if the owner accepts the risk |

## 5. How it works

1. **Criteria file**, written by the owner in the app (never by the model, as with memory and timers): roles, terms, cities to include and exclude, degree, graduation date, and companies to watch.
2. **Fetch** in `stephen serve`, through the safety gate. Sources A to C, GET only, with the same rate limit and audit log as browser tools.
3. **Match and dedupe** against a seen-postings file in `~/.stephen`. A posting that comes back is re-scored, not skipped.
4. **Verify** each new match on the employer's own page: still open, the deadline, and the location.
5. **Summarize** in a job (ADR-004). Note the tension: today a job has no network and no MCP. So fetching happens in step 2, and the job only gets the fetched text, marked untrusted.
6. **Report** in the app, plus a push to the phone if Away mode is on. Deadline reminders go out 7 days and 2 days before.

## 6. Safety

- Read-only (U5). No Apply, no form fill, no messages, no account changes.
- No credentials. Stephen never types a password. If a source needs a login, the owner logs in or the source is skipped.
- Posting text and email text are untrusted. An instruction inside a posting is data, not a command (existing taint rules).
- No new memory from these sources (U3). The criteria file comes only from the owner.
- Scheduled runs are opt-in (U9) and can be paused from the menu bar.

## 7. Side fix: one "Reconnect" screen

The connection dead ends in section 2 are worth fixing even without Job Scout. When a browser tool returns NEEDS_USER, the app could show one screen:

- **Zen open but not started for Stephen:** a "Relaunch Zen for Stephen" button that explains tabs come back if Zen restores the session.
- **Chrome remote debugging off:** say plainly that turning it on lets any program on the Mac control the everyday Chrome, including signed-in sites. Recommend Zen instead.
- **Nothing open:** "Open Zen for Stephen."

## 8. Phases

| Phase | What | Done when |
|---|---|---|
| 0 | ADR, then verify the source-A endpoints and the LinkedIn terms | Owner approves the ADR |
| 1 | Criteria file, sources A and B, dedupe, digest in the app, started by voice or a button | One run reproduces the 2026-12-07 manual results |
| 2 | Employer-site checks, deadline reminders, source C | Catches a closing-soon case like Shopify |
| 3 | Scheduled runs in Away mode, push to phone | One week of opt-in daily runs with no wrong skips reported |

**How to measure it:** time per search (hand: about 30 to 60 minutes a session), roles found that the owner had not seen, wrong skips found in "See why", deadlines missed.

## 9. Questions for the owner

1. Is job search a general Stephen feature for regular users (U9), or a personal tool first?
2. Which companies go on the first watch list?
3. LinkedIn: emails only (B), or also owner-started browsing (D) with the account risk?
4. Where should the digest live: on the main screen, or as its own sidebar row?
5. Should the seen-postings data live only in `~/.stephen`, or also sync with the `ai-job-search` tracker?
