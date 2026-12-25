# Changelog

What changed in each release, in plain words for the people who use Stephen.

## Unreleased

### Fixed
- After you connect an account during a chat, the next command can use it at once. Stephen starts a new chat for it.
- When Chrome did not work earlier in a chat, Stephen tries again before it says that Chrome still does not work.
- When macOS blocks Stephen from Chrome and the Full Disk Access switch is already on, Stephen says what to do: remove Stephen Helper from the list and add it again.

## 0.1.5 (2026-12-23)

### Added
- Stephen knows the date and time on your Mac, so "what time is it" gets the right answer.

### Changed
- When Chrome turns Stephen away for a moment, Stephen tries once more by itself. If it still fails, it says what to do.
- When macOS blocks Stephen from reading Chrome's settings, Stephen, Doctor and the setup guide name the switch to turn on: Full Disk Access for Stephen Helper.
- When you say no to closing your own tab, using your everyday browser profile or starting a job, the step says "you did not allow it", not "Stephen's safety rules".
- When Stephen plays a video in your everyday browser and then cannot pause it, it says that music may still be playing and how to stop it.
- In Conversations, a typed chat no longer says "Typed", only its time.
- The "Stephen stopped several times" screen is one tidy column.

### Fixed
- Copy and paste work in the Ask box as soon as Stephen starts.
- After a short microphone problem, or after you close and open the lid, Stephen listens again by itself.
- If Stephen Helper is force quit, it takes over the Stephen that still runs when you open it again, and Stop and Quit work on it.
- A refused Chrome connection no longer shows "[object Object]" or counts as a Deny.

## 0.1.4 (2026-12-21)

### Added
- Open an old chat and carry on where it stopped. You can rename it, and edit your own messages in it.
- On Gemini, ChatGPT and Claude, the question card can offer "Always allow" for sending a message, with Enter or with the Send button. Settings, Privacy and permissions lists your choices, and you can change or remove them.
- Choose Zen or Chrome as the browser Stephen uses, in Settings, Connected.
- Forget on a memory can be undone for 5 seconds.
- Text size, Standard or Large, in Settings, Appearance.
- Home shows one line with a button when a Mac permission is off.
- `stephen data` also shows saved page text and Stephen's own browser profiles. `stephen data delete --all` removes them too. Saved page text older than 30 days is deleted when Stephen starts.

### Changed
- Stephen starts listening again by itself after a crash, an update or a logout. If it keeps crashing, it stops trying and says so in one plain line. Stop or Quit keeps it off.
- Quit also stops listening.
- A spoken reply starts sooner, because Stephen speaks it one sentence at a time.
- The mic button turns into a Stop button while Stephen is listening.
- The menu bar, the sidebar and the window use the same words: "Ready" while Stephen waits, "Not listening" when it cannot hear you.
- Conversations, Jobs and Memory use one plain list. Conversations are grouped by day.
- Home is calmer: the greeting, the date, a slimmer Ask box and three suggestions. The sidebar shows only icons and names.
- Activity says each step in plain words, such as "Filled a form on example.com". Finished steps and jobs say "Done".
- When something fails, Stephen gives one plain sentence in more places.
- When an Allow question runs out of time, the chat says that the step was not done.
- On AI chat sites, Stephen types your message first and asks before it sends.
- Setup starts Stephen when you click Continue.
- Doctor counts a missing Accessibility permission as a problem that blocks Stephen, and says when today's conversation history is full.
- Stephen asks before it moves from your everyday Chrome profile to its own Chrome profile, where you are not signed in.
- Stephen can set the volume up to 100%.

### Fixed
- "Play" starts a paused YouTube video, and Stephen says so when it cannot confirm that it is playing.
- With spoken replies off, Stephen no longer says a short line before it acts.
- On an AI chat site, Stephen asks before it clicks a Stop button, so it cannot cut a reply short by mistake.
- When macOS stops Stephen from reading Chrome's remote debugging file, Stephen says so, instead of saying remote debugging is off.
- A misheard name no longer changes an ordinary word, and Stephen knows the names of the apps on your Mac.
- When a page could not be read to the end, Stephen says so instead of saying that nothing matched.
- Stephen refuses an upload to the wrong part of a page before it asks you, not after.
- The Parakeet speech model can be installed again, if you chose it.
- Messages about the settings file name the file that Stephen really reads.
- When Stephen cannot open a tab or reach the browser, the step shows as failed, not as done. A step that worked shows once, not twice.

### Security
- While the Mac is locked, Stephen only reads pages. It does not click, type, open tabs, start a browser, play media or change the volume. If the Mac locks during a request, the rest of that request stops.
- Stephen asks before it opens or changes anything on this Mac's own addresses or on your home network.
- Screenshots hide filled password, card and code fields and payment forms. If a part cannot be hidden, no picture is taken.

### Known limits
- On some Macs, macOS stops Stephen from using your everyday Chrome. To fix it, turn on Full Disk Access for Stephen Helper in System Settings, Privacy and Security.

## 0.1.3 (2026-12-01)

### Added
- With the sidebar collapsed, a Start or Stop button sits under the status dot.

### Changed
- The Allow card in the Ask box shows the whole question, however long, with Deny and Allow always in view.
- A failed job says why under its name in plain words. A running job shows only Stop.
- Chat failure lines are plain sentences. A reply with no words says "Done."
- The website home page is plainer, with one font.

### Fixed
- On a YouTube video, "what's on this page", "pause" and "play" find the player again. If a page cannot be read, Stephen says so.

### Security
- Focusing a tab and connecting a browser now go through the same safety checks as other browser actions: they are logged, count toward the actions per minute limit, and are refused on a blocked site.

## 0.1.2 (2026-12-01)

### Added
- Press Control, Option, Command and Space in any app to open the Ask box. Press again to close it.
- Typing `stephen` alone in Terminal shows the list of commands.

### Changed
- "Play" never pauses what is already playing. If the Mac is already making sound, Stephen presses nothing and says so.
- The Allow cards have plain titles. An app card still shows the app id, so a fake app is easy to spot.
- The card that asks before opening an app reads in plain sentences.
- The Activity page says when it is loading, says when it could not load with a Try again button, and says it is empty only after a good read.
- When Gmail, Canvas, Google Calendar or Notion is not connected, Stephen says so in one short sentence and points to Settings, Connected. It gives the steps when you ask how.
- Doctor, in Terminal and in the app, marks optional fixes with "!" and ends with "Stephen works" when nothing blocks it.
- The setup sheet says "Almost set" and names the permission that is still off, instead of "You're set".
- Settings explain the wake word, F5 and About me in plain words, with an "Open settings file" button.
- The Home suggestions are "Plan my day", "What's due this week?" and "Read my inbox".
- The Terminal help and the listener lines, such as "Ready: hold F5 to talk", read in plain sentences with no long dashes.
- When Claude Code's sign-in has expired, Stephen says it is signed out and how to fix it.
- Only one Stephen listens on a Mac at a time. A second one says so and stops.
- The helper has its own version, so an update that does not change the helper does not ask for Mac permissions again.
- Stephen uses puppeteer-core 25.19.0 to drive Chrome.

### Fixed
- Closing the Terminal or logging out stops Stephen's Claude run and leaves no lock behind.
- Two listeners starting at the same moment after a crash can no longer both run.
- An unreadable timers file is kept as it is, and Stephen says so instead of wiping it. A reminder is never lost to a crash.
- `stephen data` lists the listener lock file.

### Security
- cross-spawn is patched to 7.1.2. The bug it fixes only affects Windows.

## 0.1.1 (2026-11-26)

### Added
- `stephen setup` sets up Stephen on a new Mac with one command.
- `stephen update` updates Stephen with one command and says when to click Input Monitoring again.
- First-run setup in the window walks you through Claude Code, the voice models and the Mac permissions.
- Stephen can start on its own when you log in.
- A Stop button in the Ask box, on Home and in the menu bar stops what Stephen is doing, running jobs included.
- The Activity page shows what Stephen did in the last 24 hours.
- A daily cost limit warns you at 80% and stops new model runs at 100%.
- `stephen report` files a crash report with no private content, also from the menu when gh is missing.
- `stephen report --week` gives a weekly summary with no content.
- `stephen data` lists everything Stephen keeps, and `stephen data delete --all` removes all of it.
- You can export your Stephen data and import it again.
- Stephen asks for your weather city the first time it needs one.
- The Paper theme gives the Ask box the website's look.
- You can label voice clips and see an accuracy number.

### Changed
- When something fails, Stephen now says one plain sentence instead of raw error text, on every page, in the menu bar and in jobs.
- When Claude fails, Stephen says the plain reason, such as signed out or plan limit.
- The Conversations, Memory and Jobs pages show loading, an error with Try again, and empty only after a good read.
- Settings use the Mac's own controls, and each page has one sentence under its title.
- An unknown setting in the config file is now a doctor warning instead of stopping Stephen. In the safety, desktop and accounts sections a typo still stops Stephen and names the setting, so a block list is never lost.
- A Canvas school is no longer set for you by default.
- If Claude Code or Zen cannot start, Stephen says one plain sentence and keeps the raw reason in the log.
- `stephen zen-launch` shows one plain line when Zen cannot open, and a shorter message when it works.
- Proxy settings from your shell are no longer passed to Claude.
- Spoken and typed messages look the same, with no "From: F5" line.
- When the helper does not build, `stephen setup` says why in one plain sentence.
- When Claude Code stops in the middle of an answer, Stephen says one plain line and keeps the raw error text in the log only. A plan limit says the plan limit line.
- Stephen is tested with Claude Code up to 2.1.332 and knows its new wording for an expired sign-in and for running out of usage credits.
- 0.1.0 has no `stephen update`, so update to 0.1.1 by hand once: `git pull`, `npm install`, `npm run build`, then `node dist/cli.js install-helper`, turn Stephen Helper on again under Input Monitoring, and restart Stephen. After that, `stephen update` does it.

### Fixed
- A question is never saved as a memory, even without a question mark.
- An overdue job still stops its own Claude run.
- Chips in the window have clean edges.
- The audit log never writes the same line twice after a write that stopped halfway.
- Running `stephen update` again after a failed step now finishes the update.
- The Chrome and Zen self tests no longer fail now and then.
- A Claude run that fails (out of steps or over its budget) now counts toward the daily cost limit, so failed runs can no longer pass the limit unseen.

### Security
- After Stephen reads something private, a wake word reply is shown instead of spoken, and announce says nothing.
- Every private read gets one audit line.
- Text from web pages, emails and jobs is kept inside its untrusted wrapper, including lookalike closing tags.
- Activity and chat steps hide private site labels and details.
- No new job starts once today's cost limit is used.
- The helper's socket uses a new secret for each launch.
- Zen no longer opens a port on a shared Mac.
- Stephen only uploads files from your Downloads, Desktop or Documents folder, and says so in a plain sentence otherwise.
- Stephen never uploads its own files, your SSH or cloud keys, your Keychains, or files that look like keys or passwords, such as `.env` or `id_rsa`.
- Other programs on your Mac can no longer add a memory through Stephen's app connection.
- A shell setting that sends Claude's traffic to another server is ignored, and doctor names it.

### Removed
- Unused code that could add a memory from the menu bar.

