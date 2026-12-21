# Design note: speak the first sentence earlier (#618)

Status: proposal, no code yet. Part of #552. Describes `qa` at `b1af15b` (2026-12-05).

## The problem

Stephen speaks a reply only when the whole turn is over:

1. The model run ends (`src/voice/assistant.ts` `command()`, `runner.run`).
2. `deliver()` decides speak or show: speaking off, sound playing, or a wake word turn that read private data
   (`onScreen`, `assistant.ts` `command()` and `deliver()`).
3. `speaker.speak(text)` gets the whole reply. Every voice (`src/voice/tts/`) makes the audio for the whole text
   first, then starts the player. ElevenLabs fetches one file, Kokoro generates one buffer, `say` speaks the text.

So the first spoken word waits for two things that could overlap with something else:

- **the reply text streaming in.** The warm process already streams (`--include-partial-messages`,
  `src/voice/warm-claude.ts` `onLine`), but the stream lines are only timed, never read.
- **making the audio for the whole reply** before any of it plays.

## What the numbers say

Source: the latency files on the owner's Mac (`~/.browser-hub/telemetry/latency-*.jsonl`), 78 records in 8 day files
dated 2026-11-11 to 2026-12-01 (local time), 46 of them model runs that ended ok. This is an early sample on older code, not the #610
baseline. Every number below must be computed again from #610.

| What | n | p50 | p95 |
|---|---|---|---|
| Reply text ready to first audio (`replyReady` to `firstAudio`): the sound check plus making the audio | 24 | 740 ms | 1254 ms |
| First token to the end of the model, runs with no tool (`modelMs` minus `firstTokenMs`): the text streaming in | 24 | 242 ms | 601 ms |
| Model wait in total (`modelMs`) | 46 | 1680 ms | 11798 ms |
| Tools in total (`toolMs`) | 46 | 0 ms | 7372 ms |
| Wake word to first audio, the #552 goal row | 7 | 15096 ms | 25013 ms |

What this means:

- Making the audio costs more than waiting for the text: 740 ms against 242 ms at p50. The 740 ms also holds the
  `soundPlaying()` question to the helper, which no option here can cut.
- A rough upper bound for speaking early is about 1.9 s at p95 (1254 + 601). The goal is 8 s and the sample is at 25 s.
  Speaking early helps, but #552 is mostly won in the model and tool time and in the steps before the command.
- The stream tail after tools is not measured today. `firstTokenMs` is the first token of the turn, not of the final
  reply. Follow-up 2 adds that number.
- A guess, not measured: ElevenLabs and Kokoro take less time for one sentence than for three. How much less is
  what follow-up 1 measures.

## Options

### A. Speak the finished reply sentence by sentence

The reply is complete, as today. The speaker splits it into sentences, makes the audio for sentence 1, starts it,
and makes sentence 2 while sentence 1 plays.

- Gain: part of the 740 ms (p50), on ElevenLabs and Kokoro only. `say` marks `firstAudio` when its process starts,
  so its number cannot get smaller. Works for every runner, warm or one-shot.
- Safety: none changes. The whole text is known before anything is spoken, and the speak or show decision is the
  same call as today.
- Cost: small, inside `src/voice/tts/index.ts`. One cancel must stop the player and drop the sentences still to come.
  The split must not break at "Dr." or "3.5". `done` resolves after the last sentence, so `announce` still waits.
- Trade-off: a provider that fails on sentence 2 falls back to the next voice, so one reply could change voice
  halfway. Rule: once a fallback happens, the rest of the reply uses the fallback voice.

### B. Speak the final reply while it streams

The listener reads the text of the stream and speaks each finished sentence before the turn ends.

- Gain: at most the stream tail, 242 ms at p50 and 601 ms at p95 for runs with no tool. Unknown after tools.
- Safety: this is the risky one. A sentence is spoken before the turn's last tool ran. Rules below.
- Cost: medium. `warm-claude.ts` starts reading text (today it only times lines, by design, ADR-003). The assistant
  gets a second speaking path that must agree with `deliver()`. Only the warm process with partial messages can do
  it.

### C. A fixed "one moment" line while tools run

When the model calls its first tool, the listener says a fixed line in Stephen's own words.

Not recommended: it moves the #552 number without making the answer come sooner, and it talks over `announce`.

## Recommendation

1. Do A now. It is safe, small, and goes after the bigger of the two costs.
2. Measure the stream tail after tools (follow-up 2) together with A.
3. Do B only if #610 and follow-up 2 show the final reply's stream tail is worth it, for example a p95 above 1 s.
   The rules below are ready for that day.
4. Do not do C.

## Rules for B, if it is built

These answer the issue's questions. Each one keeps the same promise: **a sentence is spoken early only if the end of
the turn, run at that moment, would also speak it.**

**Which text may be spoken early**

- Only `text_delta` text from a text block of the model's message. Never tool input, never a tool result.
- Only a complete sentence (it ends in `.`, `!` or `?` and the next text has started, or the block ended).
- Only while the current model message has not started a tool call. The moment a `tool_use` block starts, the
  early speech is cut, and nothing is spoken early again until that tool's result is back and the model starts its
  next message. Claude Code runs a tool only after its block is complete, so the cut comes before the tool runs. This
  means Stephen never speaks model text while a tool of this turn could be waiting on Allow or Deny. The text after
  the last tool result, the final reply, is spoken early under the same rules: that is the gain B is for.
- Only when `deliver()` would speak this command: the same speaking setting and the same per-command override.
- Never in a resumed chat (`assumePrivateRead`). Its serve marks the private read only when its safety is first
  used, so the state file can still say "nothing read" while the prompt already holds the old turns.
- A wake word turn: only while `privateRead()` (`src/voice/conversation.ts`) says `false`, read fresh after the
  sentence arrived and before it is spoken. The serve writes that state before any private text reaches the model
  (`src/safety/session-state.ts`), so a sentence that arrived before the flag cannot hold the private text. Unreadable
  state (`null`) means stop, as today. In a follow-up the flag carries over from the earlier commands, so a
  conversation that read mail never speaks early.
- Every early sentence must pass `announcementRefusal` (`src/voice/announce.ts`, reused, not edited). A finished
  sentence like "press Allow when asked" is spoken before the tool call that opens the dialog, so the cut alone does
  not stop it. A sentence with a steering word stops early speech for the turn. The list matches common reply words ("ok", "yes",
  "type"), so this may stop early speech often. Issue 3b counts how often.
- Not while sound is playing: `soundPlaying()` is asked again before the first early sentence of each model message,
  so a final "Playing ..." line never talks over the music a tool just started.
- If the private flag turns on later in the turn, the end of the turn shows the reply and says `ON_SCREEN_MESSAGE`,
  as today. The sentences already spoken were made before the private read.

**Esc, Stephen stop, and a cancelled turn**

- `Assistant.cancel()` while running kills the run (as today) and also cuts the early speech. Today it only cuts
  speech in the `speaking` phase. `silenceMs` is measured from the cancel, as today.
- No sentence starts after a cancel. The history line keeps the sentences already said aloud.
- Wake word barge-in: today the wake word cancels a running turn and is ignored while speaking, because then it is
  most likely Stephen's own voice (`src/voice/listener.ts`, the `busy` case). Once early speech has started, the
  listener ignores the wake word for the rest of the turn, also in the gaps between sentences, where Stephen's own
  echo could still trigger it. Esc and "Stephen stop" still cancel. A real barge-in by wake
  word during early speech is ignored, as during any spoken reply today.

**A one-shot run (not warm), or Claude Code without partial messages**

- No stream, so nothing is spoken early. A still applies.

**The end of the turn**

- `deliver()` waits for the early speech to finish before it speaks, so two players never overlap. Then it runs as
  today and speaks only the part of the final reply not spoken yet. It compares the final text with the sentences
  spoken early from the last model message only. Sentences cut at an earlier tool call belong to another message and
  do not count. If the final text does not start with them, it speaks the whole final reply. Saying a sentence twice
  is better than losing one.
- A router prefix ("Saved. " in "remember X and play Y") is spoken before the first early sentence.
- An error after early sentences: the failure line is spoken after them. This is a change: today a failed run's
  model text is never spoken (`src/voice/claude.ts`, the fixed error lines), and with B the sentences that streamed
  before the error already were. The owner decides if that is acceptable (see the end).

**Short replies**

- Today: the persona asks for short replies (`src/voice/claude.ts`, for example "one to three sentences" and "your
  final reply should be very short"), and `stripForSpeech` cuts at 300 characters (`SPEECH_MAX_CHARS`,
  `src/voice/speech.ts`).
- A and B keep both. B counts the characters it spoke early and stops at the same 300.

## How it is measured

- The #552 row from #609 (PR #629): `stephen latency` shows `wake → audio` p95 for wake word turns that ended ok
  (`src/telemetry/cli.ts`, `WAKE_GOAL_P95`). Compare it before and after each follow-up, with the same voice.
- A shows up as a smaller `replyReady` to `firstAudio` time.
- B shows up as `firstAudio` coming before `replyReady`. No span in `SPANS` goes from `replyReady` to `firstAudio`,
  so no row breaks.
- `ON_SCREEN_MESSAGE` also counts as first audio today. That does not change.

## Safety

- Allow and Deny stay clicks only. A and C speak no model text during a turn. B stops speaking model text the moment
  a tool call starts, so no early sentence plays while a confirmation could be open. Steering words are filtered too (rules for B).
- Third-party text stays data. Early speech only says text out loud, the same text the end of the turn says today,
  except for the failed run case above.
  Nothing in it is acted on.
- The model gets no new tool and no new power. `announce` and `src/voice/announce.ts` do not change.
- No follow-up touches a path in `scripts/safety-paths.mjs`. A changes the speaker that `announce` also uses
  (`createTts`), so its review checks that `announce` lines still wait until spoken. B is a privacy decision outside
  the listed paths, so it still gets `[DEV REVIEW]` and an independent Opus review.

## Follow-up issues (for the owner to approve; not filed yet)

Each one says "Part of #552" and is under 200 lines with tests.

1. **Speak a reply sentence by sentence.** Option A in `src/voice/tts/index.ts`: split, make sentence n+1 while
   sentence n plays, one cancel stops all, the rest of a reply keeps a fallback voice. Tests in `test/voice/`. Done
   when the tests pass and a real Mac run shows a smaller `replyReady` to `firstAudio` time in `stephen latency`.
   No safety path file is edited, but `announce` (`src/voice/announce.ts`) speaks through `createTts`, so the
   review checks that `announce` still returns only after its line was spoken.
2. **Measure the final reply's stream tail.** The warm runner times the first `text_delta` after the last tool result
   (a number, never the text), and `stephen latency` shows it as a model row. Files: `src/voice/warm-claude.ts`,
   `src/voice/claude.ts` (`ModelTimes`), `src/telemetry/latency.ts`, `src/telemetry/cli.ts`. No safety path.
3. **Speak the final reply while it streams.** Option B with the rules above, in two issues so each stays under 200
   lines. File them only if #610 and issue 2 show it is worth it.
   - 3a: the warm runner hands finished sentences of each model message to a hook, and cuts at a `tool_use` start. File:
     `src/voice/warm-claude.ts`.
   - 3b: the assistant speaks them under the rules above (private flag, steering words, barge-in, cancel, dedupe).
     Files: `src/voice/assistant.ts`, `src/voice/listener.ts`. Title with `[DEV REVIEW]`.

## What the owner decides

- Approve follow-ups 1 and 2.
- Whether B (follow-up 3) is wanted once the numbers are in, including that a failed run may already have spoken a
  sentence.
- Whether C is wanted at all. The recommendation is no.
