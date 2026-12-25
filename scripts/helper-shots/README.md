# App screenshots with fake data

One command draws every page of the Stephen app offscreen and saves PNGs. Use it for the before and after
screenshots a UI pull request needs.

```bash
bash scripts/helper-shots/build.sh                 # PNGs in a new temp folder (printed at the end)
bash scripts/helper-shots/build.sh /tmp/shots      # PNGs in that folder
bash scripts/helper-shots/build.sh /tmp/shots dark # other themes: Home only
```

It takes three to five minutes (most of it is the Swift build). It needs a Mac with the Xcode command line tools.

## What it does and does not do

- Copies `helper/` to a temp folder and builds that copy. The repo is not changed.
- Shows sample data only ("Sam", example.com). It never reads `~/.stephen` and opens no socket.
- Does not start the app or the listener, shows no window, and leaves no process behind.
- Keeps its settings in its own defaults domain, so the real app's saved settings stay as they are.
- Is not part of the build, the tests or CI. Run it by hand.

For a before picture, run it in a second worktree at `origin/qa`.

## What it draws

Per theme (default `paper` and `navy`): Home (empty, thread, question banner, Microphone off, offline), Conversations (list, one open,
empty), Activity, Jobs (also with Earlier open), Memory (each also empty), the collapsed sidebar, every Settings pane, the Doctor result, the
setup sheet, and the Ask box (thread, Allow and Deny card, the same card with "Always allow", Listening, Microphone off).

## Known limits

- Switches and pickers look grey: the offscreen window is never the key window.
- The setup sheet shows its "couldn't check" states and is cut at 640 pt; the real sheet scrolls.
- Not drawn: Working, the search palette, the menus.
- The build patches three lines in the copied sources (`AppClient.swift` request and connect, `StephenControl.swift`
  refresh). If one moves, the build stops and names it; update the patch point in `build.sh`.
