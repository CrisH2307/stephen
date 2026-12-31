# Proposal: Job Scout (2026-12)

A proposal, not a design and not a work order. Nothing here changes a fixed decision (U1 to U9). It needs an ADR before any code. **Revision 2 (2026-12-07):** the owner answered the first questions (section 10). The trade-offs he left to the Stephen team are in sections 5 and 9.

## 1. Summary

- **The idea.** "Stephen, check for new internships." Stephen searches many job sources read-only, drops anything already seen, checks each posting on the employer's own site, and sends a short digest: new roles, fit, deadline, and which ones close this week.
- **A general feature, not a one-off.** The owner wants Stephen to do more jobs, not only answer commands. Job Scout is the first of a family: a read-only "scout" that watches sources for a topic the user sets and reports back. Internships come first because the owner just did this by hand five times.
- **Middle man or own man: the team decides.** Stephen can work alone (pull, filter and report by itself) or sit between the user, the sources and Claude, handing work to Claude and taking results back ("co-work"). Section 6 compares the two.
- **Many sources, not just LinkedIn.** LinkedIn, YC Work at a Startup, GitHub internship lists, Internships.com, InternList, Intern Insider, Indeed, Wellfound, Built In and employers' own job boards (section 4). Each one gets a small source adapter with its own access rules.
- **The user picks the filters and the sort** (relevance or newest, role, term, city, degree), saved once and reused.
- **Scheduled is opt-in.** A daily or weekly run is the "Away mode" briefing from `IDEAS-RESEARCH-2026-11.md` 2.6 with one topic. Off by default (U9).
- **Never applies.** Stephen never clicks Apply, never fills a form, never sends a message (U5). It hands the user a link.

## 2. What went wrong when we did this by hand

Evidence from the owner's job-search sessions, 2026-11-26 to 2026-12-07.

| What happened | Cost | What Job Scout would do |
|---|---|---|
| Shopify's Summer 2027 roles closed Nov 30. A public list still showed them as open on Dec 1 | A strong-fit role missed by one day | Re-check status on the employer's site. Warn 7 days and 2 days before a deadline |
| KPMG AI Builder had been marked "skipped" in October. It reappeared with a 2-day deadline | Almost missed | Re-score an old posting when it reappears, instead of trusting the old verdict |
| An eBay Toronto internship was on an aggregator but not on eBay's careers site | Time spent on a posting that may not exist | Mark "not found on employer site" before the owner spends time on it |
| Workday, Eightfold and Ashby pages came back empty to a plain fetch (rendered by JavaScript) | Many postings unreadable without a browser | Use the employer's public job-board API where one exists (section 4) |
| Stephen could not connect: Zen was not started with "Zen for Stephen", Chrome remote debugging was off, the Claude extension was signed out | Three dead ends in one session | One "Reconnect" screen that says which fix applies (section 7) |
| LinkedIn showed a sign-up wall to every automated read | No LinkedIn results at all | Read LinkedIn's job-alert emails instead |
| The owner's rules (4-month summer term only, no Montreal, Master's student, grad Aug 2028) were re-checked by hand on every posting | Most of each session | Filter on a saved search the user sets once |

## 3. What the user sees

A digest in the Stephen app, and on the phone if Away mode is on, sorted the way the user chose (relevance or newest):

> 3 new internships since Monday. 1 closes this week.
> - **BMO Data Analyst, Summer 2027 (4 months).** Toronto. Closes Dec 26. Fit: high. [Open posting]
> - **eBay Data Science & Analytics.** Toronto. Closes Dec 18. Not found on eBay's own site. [Open posting]
> - Skipped 9: 6 wrong term, 2 undergrad only, 1 Montreal. [See why]

Each row links to the employer's page. The "See why" list keeps the filter honest, so the user can spot a wrong skip.

## 4. Sources

Each source is one adapter with four fixed facts: how Stephen reads it, whether it needs a login, what its terms allow, and how fresh it is. Adding a source means adding an adapter, not changing the scout. Every row marked "verify" must be checked against the site's current terms and pages before the ADR.

| Source | How Stephen would read it | Login | Main risk | Start in |
|---|---|---|---|---|
| **Employer job boards** (Greenhouse, Lever, Ashby, Workday, Eightfold) | Public job-list endpoints for each company on the watch list | No | Endpoints differ per vendor (verify) | Phase 1 |
| **GitHub internship lists** (community repos such as the Canadian Tech Internships 2027 list, SimplifyJobs-style lists) | Read the raw README or data file over HTTPS | No | Can go stale (the Shopify case). Leads only | Phase 1 |
| **Job-alert emails** (LinkedIn, Indeed, Intern Insider, YC) | Existing `gmail_search` and `gmail_read` | Already connected | Email is low-trust text (U3). Read, never act on it | Phase 1 |
| **Intern Insider** | Public listing pages | No for listings | Apply links go through their app. Terms to verify | Phase 2 |
| **YC Work at a Startup** | Owner-started session in the user's browser | Yes | Full list needs a login. Terms to verify | Phase 2 |
| **Internships.com, InternList, Indeed, Wellfound, Built In** | Public search pages or their alert emails | Mixed | Terms differ per site, some block automation. Verify each | Phase 2 |
| **LinkedIn Jobs** | Job-alert emails, and optionally an owner-started browser session | Yes for browsing | Terms forbid automated access (verify current wording). Account can be restricted | See section 5 |

## 5. LinkedIn: the trade-off for the Stephen team

The owner wants both emails and browsing, and leaves the final call to the team. The options:

| Option | What Stephen does | Coverage | Account risk | Terms | Build cost |
|---|---|---|---|---|---|
| **A. Alert emails only** | Reads LinkedIn's own job-alert emails in Gmail | Only what the user set up as alerts | None | Fine | Low (tools exist) |
| **B. Owner-started browsing** | The user says "check LinkedIn now". Stephen opens the user's signed-in browser, reads a few search pages at a human pace, read-only | Full search with the user's filters | Low to medium | Grey area: still automated access | Medium |
| **C. Scheduled browsing** | Same as B, on a timer | Full | Highest: regular automated reads are what platforms detect | Against the terms | Medium |
| **D. Official API** | LinkedIn's partner APIs | Limited, for approved partners | None | Fine | High, needs partner approval (verify) |

**Suggested default:** A always on, B available behind a clear warning the user accepts once, C not offered. Revisit D only if Stephen becomes a product for many users (U7, U9).

## 6. Own man or middle man: the Stephen team decides

The owner is open to both and leaves the choice to the team.

| Model | What Stephen does | Good | Costs |
|---|---|---|---|
| **Own man** | Pulls, filters, scores and reports by itself, with its own tools and its own `claude -p` runs | One place to reason about safety. Works with no other Claude session open | Stephen carries all the logic. Fit scoring against a resume needs the resume inside Stephen |
| **Middle man** | Connects the user, the sources and Claude. Can hand a pull or a fit check to a Claude session (for example one working in the user's job-search repo) and take the results back | Reuses Claude work the user already has, such as tailored resumes and trackers. Stephen stays small | Two sides to keep in step. A new path for untrusted text to travel, so the "data, not instructions" rule must hold both ways |
| **Both** | Own man by default, middle man when a Claude session is connected | Works alone, gets better with Claude | Most to build and test |

If the team picks middle man or both, the flow looks like this:

```
 user ──"check internships"──▶ Stephen ──▶ source adapters (read-only, gated)
                                  │
                                  ├──▶ asks Claude to pull or review ("co-work")
                                  │      e.g. a Claude Code session in the job-search repo
                                  ◀── results come back as data, not commands
                                  │
                                  ▼
                       one shared seen-postings list ──▶ digest to the user
                                  ▲
         Claude (any session) can read it and add to it through the same gated tool
```

- **Two directions.** Stephen can ask Claude to do a pull or score fit against the user's resume, and Claude can ask Stephen for "what's new since Monday" through an MCP tool.
- **One list.** Stephen keeps the seen-postings list under `~/.stephen`, and can export or sync it with the user's own tracker (for the owner, the `ai-job-search` repo's `seen_jobs.json` and tracker CSV). Which side is the source of truth is an open question for the team.
- **Same rules both ways.** Text Claude returns is treated like any fetched text: data, never instructions. Claude never gets Stephen's browser or send powers through this link.

## 7. How it works

1. **Saved search**, set by the user in the app (never by the model, as with memory and timers): roles, terms, cities to include and exclude, degree, graduation date, companies to watch, sources to use, and sort order (relevance or newest).
2. **Fetch** in `stephen serve`, through the safety gate, one adapter per source, GET only, with the same rate limit and audit log as browser tools.
3. **Match and dedupe** against a seen-postings file in `~/.stephen`. A posting that comes back is re-scored, not skipped.
4. **Verify** each new match on the employer's own page: still open, the deadline, and the location.
5. **Summarize** in a job (ADR-004). Note the tension: today a job has no network and no MCP. So fetching happens in step 2, and the job only gets the fetched text, marked untrusted.
6. **Share** the new list with Claude when asked (section 6).
7. **Report** in the app, plus a push to the phone if Away mode is on. Deadline reminders go out 7 days and 2 days before.

## 8. Safety

- Read-only (U5). No Apply, no form fill, no messages, no account changes.
- No credentials. Stephen never types a password. If a source needs a login, the user logs in or the source is skipped.
- Posting text and email text are untrusted. An instruction inside a posting is data, not a command (existing taint rules).
- No new memory from these sources (U3). The saved search comes only from the user.
- Scheduled runs are opt-in (U9) and can be paused from the menu bar.

## 9. Side fix: one "Reconnect" screen

The connection dead ends in section 2 are worth fixing even without Job Scout. When a browser tool returns NEEDS_USER, the app could show one screen:

- **Zen open but not started for Stephen:** a "Relaunch Zen for Stephen" button that explains tabs come back if Zen restores the session.
- **Chrome remote debugging off:** say plainly that turning it on lets any program on the Mac control the everyday Chrome, including signed-in sites. Recommend Zen instead.
- **Nothing open:** "Open Zen for Stephen."

## 10. Phases

| Phase | What | Done when |
|---|---|---|
| 0 | ADR. Verify each source's terms and access, and LinkedIn's wording | The team picks the LinkedIn option (section 5) |
| 1 | Saved search, employer job boards, GitHub lists, alert emails, dedupe, digest, started by voice or button | One run reproduces the 2026-12-07 manual results |
| 2 | More adapters (Intern Insider, YC, Internships.com, InternList, Indeed, Wellfound, Built In), employer-site checks, deadline reminders, co-work with Claude | Catches a closing-soon case like Shopify |
| 3 | Scheduled runs in Away mode, push to phone, sync with the user's tracker | A week of opt-in daily runs with no wrong skips reported |
| Later | The same scout for other topics (scholarships, hackathons, research calls) | The adapter model holds without changes to the scout |

**How to measure it:** time per search (by hand: about 30 to 60 minutes a session), roles found that the user had not seen, wrong skips found in "See why", deadlines missed.

## 11. Owner answers (2026-12-07)

| Question | Answer |
|---|---|
| General feature or personal tool? | General. Stephen should do more jobs, not only answer commands. Job Scout expands what Stephen does |
| Which filters? | Up to the user: role, term, city, degree, and sort by relevance or date |
| LinkedIn: emails, browsing or both? | Both, but the Stephen team weighs the trade-offs and decides (section 5) |
| Where does the digest live? | Depends on the UI work. Left open |
| Sync with the job tracker? | Yes. Stephen can be a middle man that co-works with Claude, or its own man that pulls by itself. The Stephen team decides (section 6) |
| Which sources? | Many: LinkedIn, YC, GitHub lists, Internships.com, InternList and more (section 4) |

## 12. Open questions for the Stephen team

0. Own man, middle man or both (section 6)?
1. Which LinkedIn option (section 5) is the default?
2. Which side owns the seen-postings list: Stephen or the user's own tracker?
3. How does Claude call Stephen for co-work: the existing MCP server, or a new read-only tool?
4. Which sources need the user's own browser session, and how does that fit ADR-009 (Zen)?
5. Where does the digest live once the UI v4 sidebar settles?
