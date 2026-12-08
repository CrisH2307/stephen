# Changelog

What changed in each release, in plain words for the people who use Stephen.

## Unreleased

### Added
- One voice button in the Ask box and the main window. Click the mic and Stephen listens; the mic turns into Stop. Click Stop and it stops right away. Tab and Space reach it, and VoiceOver reads "Start listening" or "Stop listening".
- Settings, Connected has "Browser Stephen uses": Zen or Chrome. A short request like "open YouTube" opens there. Naming a browser, like "open YouTube in Zen", still uses that one. Setup asks it too.
- Click a conversation to open the whole chat on Home, then keep talking. Click its name at the top to rename it. You can edit your own message in the chat, with the mouse or with Tab and Space.
- Settings, Appearance has Text size: Standard or Large. Large makes text, icons and small labels 2 pt bigger everywhere, the Allow card and the Ask box included. It applies at once.
- Forget on the Memory page can be undone for 5 seconds.
- If the listener stops by itself, Stephen starts it again, usually within 10 seconds. If it stops 4 times in a row, Stephen leaves it off and says so in one line, with what to do.
- `stephen latency` shows the time from the wake word to the first spoken word.

### Changed
- Stephen starts speaking sooner: it says a reply sentence by sentence. Stop still stops the whole reply.
- Stephen starts up faster, and short Terminal commands no longer load the whole server.
- One word for each listening state: "Ready" when Stephen is on and idle, "Not listening" when it is off. The sidebar, the menu bar and the offline page all use them.
- The sidebar shows only each page's icon and name, with no shortcut labels. The shortcuts still work.
- Home shows only the greeting, the date, the Ask box and the three suggestions. Running jobs are on Jobs and past chats on Conversations. The Ask box is slimmer and lines up with Send.
- When a Mac permission is off, Home says so in one line.
- Conversations, Jobs and Memory use the same plain row. Conversations are grouped by day, and a refused request stands out. A long memory shows two lines; hover or select it to read it all, and the row says where it came from. Jobs say Waiting or Stopped in the line under the name. Memory remembers whether you last used Graph or List.
- Activity says what Stephen did in plain words, like "Filled a form on example.com".
- A finished step reads "Done" the same way on every page. Jobs and Memory drop words that repeat the heading.
- Settings, Accounts shows only "Connected" for a connected account.
- When an Allow question runs out of time, one line says the step was not done.
- Failure lines say what went wrong, like "Stephen didn't answer in time. Try again." A request that is too big to send says so.
- In setup, Continue starts Stephen.
- Doctor counts Accessibility off as a problem that blocks Stephen, and `stephen doctor` fails until it is on.
- A spoken volume goes up to 80% at most. Stephen says so and points to the volume keys for more.
- Misheard app names are fixed using the apps on your Mac, and a name never replaces a real word.

### Fixed
- "Play" clicks the Play button and never pauses a video by mistake. If Stephen cannot read the player or the page, play, pause and find say so instead of guessing or saying nothing is there.
- Long labels in Settings and the sidebar show in full at both text sizes.
- Quitting Stephen stops the listener it started. Running jobs keep going to their deadline.
- A listener that starts again after a crash ends the command the old one left running, so no command runs twice.
- Reinstalling the helper waits for the old one to quit first.
- Stopping a spoken reply cleans up its temporary files.
- With recording on, a Stephen folder on a Desktop or Documents synced by iCloud counts as synced, so no clip is saved there.

### Security
- While the Mac is locked, Stephen refuses media commands, volume changes, tab switches, new tabs and clicks, and says "Your Mac is locked, so Stephen did nothing. Unlock it first." If it cannot tell whether the Mac is locked, it refuses too.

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

