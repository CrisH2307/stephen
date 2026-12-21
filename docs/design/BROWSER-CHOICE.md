# Browser choice (#546)

Status: built and merged to qa (#579 for #575, #599 for #576). This note records the design as built and what is
left. Cris's two-minute Mac click check is not done yet.

## For Cris

- Stephen opens pages in Zen unless you pick Chrome. You pick in setup (step 4) or in Settings, Connected.
- Naming a browser in the request ("open YouTube in Chrome") always wins over the choice.
- The choice is saved in `~/.stephen/config.json` and applies from the next command.
- Only the Stephen window can change it. A page, a voice command or the model cannot.
- Left for you: the click check in #546.

## Requirement

From #546: one choice in setup and Settings for the browser Stephen uses by default; an unclear request uses it; a
named browser still wins; the choice is saved and shown in plain words. Default is Zen.

## Design as built

- Config: top-level `defaultBrowser`, `"zen"` or `"chrome"`, default `"zen"` (`src/config.ts`). A missing or
  null value means Zen. Any other value (for example `"safari"`) is a config error when Stephen loads the config
  (`validate` in `src/config.ts`). The helper's display shows Zen for anything but `"chrome"` (`savedBrowser` in
  `helper/AppProtocol.swift`).
- Who uses it: every place that opens a page without a named browser reads `cfg.defaultBrowser`: new tabs in
  `src/server/hub.ts` and `src/server/tools.ts`, `open_url` and `play_media` in `src/desktop/index.ts` and
  `src/desktop/play.ts`. A browser argument from the request is used first.
- Who writes it: `browser.set` on app.sock, window only (`isWindow` in `src/app/server.ts`), accepts only `zen` or
  `chrome` (`isBrowser` in `src/app/browser.ts`), writes through `updateConfigSection`. Nothing the model can reach
  imports `src/app`. A `[DEV REVIEW]` re-review at the merged head approved this (#579 comment, 2026-12-06).
- When it applies: `stephen serve` reads config when it starts, so a change applies from the next command
  (`src/app/browser.ts`). The listener also keeps the value for `settings.get`.
- UI: one `BrowserPicker` in Settings, Connected and in the setup sheet. It saves on the click and shows "Stephen opens
  pages in Zen (or Chrome), unless you name another browser." With Stephen stopped it says "Start Stephen to change
  this."

## Left, as small issues if Cris wants them

1. Only Zen and Chrome. "Others it supports" in #546 is these two today. Another browser (Safari, Arc) needs its own
   driver first; not planned.
2. Picking Chrome when Chrome is not running or not connected: not checked yet. During the click check, look at
   what Stephen says. If it is not plain, a small issue.
3. The click check steps are in #546. No agent runs them (they open browsers and Stephen may speak on Cris's Mac).

Model rule for any follow-up brief: Opus for safety code and reviews, Sonnet for normal code, Haiku for read-only
checks, free agents for drafts. Every brief names the requirement and how it is verified; UI work needs a real Mac run.
