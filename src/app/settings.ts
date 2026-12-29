/**
 * What `settings.get` shows in the Stephen window: a read-only snapshot of the resolved voice / memory / history /
 * app config. Built from an allow-list, never by dumping config.json: paths to key files, the Claude binary and the
 * ElevenLabs settings are left out, so nothing secret (or secret-adjacent) can reach the window even if config.json
 * grows new keys.
 */
import type { HistoryConfig } from '../history/config.js';
import type { MemoryConfig } from '../memory/config.js';
import { DEFAULT_ASR_MODEL, type VoiceConfig } from '../voice/config.js';
import { TALK_SAMPLES, type TalkState } from '../voice/talk.js';
import type { AppConfig } from './config.js';
import type { ModelPrefs } from './model.js';
import type { BrowserName } from '../types.js';
import { talkFromConfig } from './talk.js';

export interface AppSettings {
  config: Record<string, unknown>;
  configPath: string;
}

export function appSettings(o: { voice: VoiceConfig; memory: MemoryConfig; history: HistoryConfig; app: AppConfig; configPath: string; talk?: TalkState; model?: ModelPrefs; replay?: boolean; echoCancel?: boolean; defaultBrowser?: BrowserName }): AppSettings {
  const v = o.voice;
  const talk = o.talk ?? talkFromConfig(v);
  return {
    config: {
      voice: {
        model: (o.model ? o.model.model : v.claudeModel) ?? 'default',
        effort: (o.model ? o.model.effort : v.claudeEffort) ?? 'default',
        maxTurns: v.maxTurns,
        asrModel: v.asrModel ?? DEFAULT_ASR_MODEL,
        wakeWord: v.wakeWord,
        echoCancel: o.echoCancel ?? v.echoCancel,
        wakePhrases: [...v.wakePhrases],
        stopPhrase: v.stopPhrase,
        speak: talk.speak,
        tts: v.tts,
        chimes: v.chimes,
        followUpWindowSec: v.followUpWindowSec,
        cooldownSec: v.cooldownSec,
        // The home address stays out of the window (R9-12): the persona needs it, no page shows it.
        ...(v.aboutMe ? { aboutMe: { ...v.aboutMe, home: undefined } } : {}),
      },
      // How Stephen talks (settings.set): the current values plus the preview sentences (voice/talk.ts).
      talk: { ...talk, samples: TALK_SAMPLES },
      memory: { enabled: o.memory.enabled, confirmWakeWord: o.memory.confirmWakeWord, maxItems: o.memory.maxItems },
      history: { enabled: o.history.retentionDays > 0, retentionDays: o.history.retentionDays },
      app: { enabled: o.app.enabled, speakReplies: o.app.speakReplies },
      // The replay recorder switch (issue #48), read live from config.json like the recorder does.
      replay: { enabled: o.replay ?? v.replay.enabled },
      ...(o.defaultBrowser ? { defaultBrowser: o.defaultBrowser } : {}),
    },
    configPath: o.configPath,
  };
}
