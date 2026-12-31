/** #57: the live step in the "Working…" row. The real AppModel over a real socket: when the line shows and what clears it. */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';

const HARNESS = String.raw`
import AppKit

func run(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
func until(_ what: String, _ ok: () -> Bool) {
  let end = Date().addingTimeInterval(20)
  while !ok() && Date() < end { run(0.02) }
  if !ok() { print("FAILED: " + what); exit(1) }
}
let model = AppModel(socketPath: CommandLine.arguments[1], log: { _ in })
/** The server sends the push, then flips replay, so the push was read when the flip arrives. */
var plays = 0
func play(_ pushes: String) {
  plays += 1
  let marker = plays % 2 == 1
  model.sendChat(pushes)
  until("no answer to " + pushes) { model.replayOn == marker }
}
func expect(_ want: String?, _ what: String) { if model.liveStep != want { print("FAILED: \(what): \(model.liveStep ?? "none")") } }
model.opened("test")
until("not online") { model.connection == .online }

play("working")
expect(nil, "a step before any push")
play("step"); expect("read a page", "the step")
play("step2"); expect("search your mail", "the latest step wins")
play("done"); expect("search your mail", "chat.done of an earlier command took the line of the running one")
play("speaking"); expect(nil, "a spoken reply")
for clear in ["listening", "recording", "working", "idle", "confirm", "confirm.end"] {
  play("step"); expect("read a page", "the step before " + clear)
  play(clear); expect(nil, clear)
}
play("confirm"); play("step"); play("confirm.end")
expect(nil, "a step that came behind a question stayed after it")

if workingLine("read a page") != "Working… Latest step: read a page" || workingLine(nil) != "Working…" { print("FAILED: the words") }
play("step")
model.sendChat("close")
until("the connection did not close") { model.connection != .online }
expect(nil, "a lost connection")
print("done")
`;

const PUSHES: Record<string, object> = {
  step: { type: 'chat.step', text: 'read a page' },
  step2: { type: 'chat.step', text: 'search your mail' },
  done: { type: 'chat.done', entryId: 'h-1', reply: 'Done.', outcome: 'ok', tools: [], ms: 1 },
  confirm: { type: 'confirm', confirmId: 'q1', title: 'Question', body: '' },
  'confirm.end': { type: 'confirm.end', confirmId: 'q1' },
};

describe('#57: the live step', () => {
  it('is plain text in the working row, which a waiting question replaces', () => {
    const chat = readFileSync(join(helperSourceDir(), 'Components/ChatThread.swift'), 'utf8');
    expect(chat).toContain('Text(verbatim: model.isWorking ? workingLine(model.liveStep) : "Speaking…")');
    expect(chat.match(/liveStep/g)).toHaveLength(1);
    expect(chat.indexOf('if let q = model.confirms.first')).toBeLessThan(chat.indexOf('} else if model.canStop'));
    // Stop comes first, so words of any length leave it in its place.
    const row = chat.slice(chat.indexOf('} else if model.canStop'), chat.indexOf('.id("working")'));
    expect(row.indexOf('QuietButton("Stop"')).toBeGreaterThan(-1);
    expect(row.indexOf('QuietButton("Stop"')).toBeLessThan(row.indexOf('Text(verbatim:'));
    expect(chat).not.toMatch(/onChange\(of: model\.liveStep/);
  });

  it.runIf(process.platform === 'darwin')('shows the latest step; every state, question, answer and lost connection clears it; chat.done does not', async () => {
    const work = mkdtempSync('/tmp/st-ls-');
    chmodSync(work, 0o700);
    const socket = join(work, 'app.sock');
    let marker = false;
    const server = createServer((sock) => {
      const send = (m: object) => sock.write(`${JSON.stringify(m)}\n`);
      let buf = '';
      sock.on('error', () => undefined);
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        const parts = buf.split('\n');
        buf = parts.pop() ?? '';
        for (const line of parts) {
          const m = JSON.parse(line) as { id: string; type: string; text?: string };
          if (m.type === 'hello') send({ id: m.id, type: 'hello', version: '1', listening: true, model: 'm', confirms: true });
          else if (m.type !== 'chat.send') send({ id: m.id, type: 'error', message: 'not in this test' });
          else if (m.text === 'close') sock.destroy();
          else {
            send({ id: m.id, type: 'chat.accepted', entryId: `h-${m.id}` });
            send(PUSHES[m.text!] ?? { type: 'state', state: m.text });
            send({ type: 'replay', on: (marker = !marker) });
          }
        }
      });
    });
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'live');
      writeFileSync(main, HARNESS);
      const sources = HELPER_SOURCES.filter((f) => f !== 'main.swift').map((f) => join(helperSourceDir(), f));
      const c = spawnSync(process.env.STEPHEN_TEST_SWIFTC?.trim() || 'swiftc', ['-swift-version', '5', '-o', bin, ...sources, main, ...HELPER_FRAMEWORKS.flatMap((f) => ['-framework', f])], { encoding: 'utf8', timeout: 600_000 });
      expect(c.stderr + c.stdout).not.toMatch(/error:/);
      await new Promise<void>((resolve) => server.listen(socket, resolve));
      chmodSync(socket, 0o600);
      const child = spawn(bin, [socket], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
      let out = '';
      child.stdout.on('data', (d) => (out += String(d)));
      const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
      expect(out.trim()).toBe('done');
      expect(code).toBe(0);
    } finally {
      server.close();
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);
});
