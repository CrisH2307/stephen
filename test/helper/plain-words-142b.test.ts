import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string): string => readFileSync(new URL(`../../helper/${f}`, import.meta.url), 'utf8');

describe('#142 one name for each source, plain failure words', () => {
  const client = read('AppClient.swift');
  const conv = read('ConversationsPage.swift');

  it('the palette, the Memory page and Conversations share one list of source words', () => {
    const words = conv.match(/func conversationSourceWord[\s\S]*?\n\}/)?.[0] ?? '';
    expect([...words.matchAll(/case "([\w-]+)": return "(.*)"/g)].map((m) => [m[1], m[2]])).toEqual([
      ['app', ''], ['voice-ptt', 'Spoken'], ['voice-wake', 'Hey Stephen'], ['phone', 'Phone'], ['cli', 'Command line'],
    ]);
    expect(client).toContain(`  func sourceLabel(_ source: String) -> String {
    if source == "app" { return "Typed" }
    let word = conversationSourceWord(source)
    return word.isEmpty ? "Not typed here" : word
  }`);
  });

  it('the offline page never names a command as the reason', () => {
    expect(client).toContain('goOffline(users.isEmpty ? "window closed" : "The connection to Stephen ended.")');
    expect(client).not.toMatch(/goOffline\([^\n]*stephen listen/);
  });

  it('the install-helper command stands on its own line, for Start and for Report a problem', () => {
    const control = read('StephenControl.swift');
    const shown = control.split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l) && l.includes('install-helper'));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatch(/^let LAUNCH_INFO_MISSING = "[^"\\`]*Terminal[^"\\`]*:\\nstephen install-helper"$/);
    expect(control).toMatch(/func reportProblem[^\n]*\n {4}guard let info = readLaunchInfo\(\) else \{\n {6}return done\(LAUNCH_INFO_MISSING\)/);
  });

  it('the Conversations waiting line ends in one ellipsis character', () => {
    expect(conv).toContain('let CONVERSATIONS_LOADING = "Loading your conversations…"');
  });
});
