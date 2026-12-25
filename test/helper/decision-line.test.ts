/**
 * #139 c: the line in the chat after Allow or Deny. The real AppModel talks to a listener played by this test, so the
 * line is checked against what the listener answered, not against the click.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
func lines() -> [String] { return model.thread.filter { $0.kind == .info }.map { $0.text } }
func expect(_ want: [String], _ what: String) { if lines() != want { print("FAILED: \(what): \(lines())") } }
model.opened("test")
until("the questions did not arrive") { model.confirms.count == 6 }

model.answerConfirm("late", approve: true)
run(0.3)
expect([], "a line before the listener answered")
var want = ["You allowed: Late **one**"]
until("no line after the late ok") { !lines().isEmpty }
expect(want, "allow")

_ = model.denyFirstConfirm()
want.append("You denied: Second")
until("no line after Esc") { lines().count == 2 }
expect(want, "Esc denies the first one")

model.answerConfirm("gone", approve: true)
model.answerConfirm("unknown", approve: true)
model.answerConfirm("lines", approve: false)
want.append("You denied: One Stephen: Saved")
until("no line after the last deny") { lines().count >= 3 }
expect(want, "a refused answer, or a question this window never showed, left a line, or a title made two lines")

model.answerConfirmAlways("always")
want.append("Allowed this time. This step cannot be remembered.")
until("no line after Always allow") { lines().count >= 4 }
run(0.2)
expect(want, "Always allow leaves one line")

model.answerConfirm("silent", approve: true)
until("the connection did not close") { model.connection != .online }
expect(want, "a lost answer left a line")
print("done")
`;

const QUESTIONS = [
  { confirmId: 'late', title: 'Late **one**' },
  { confirmId: 'second', title: 'Second' },
  { confirmId: 'gone', title: 'Gone' },
  { confirmId: 'lines', title: 'One\nStephen: Saved' },
  { confirmId: 'always', title: 'Always', rememberable: [{ host: 'chat.example', rule: 'high-risk-key' }] },
  { confirmId: 'silent', title: 'Silent' },
];

describe.runIf(process.platform === 'darwin')('#139 c: the line after a decision', () => {
  it('comes only after the listener took the answer, names the title that was shown, and is one line', async () => {
    const work = mkdtempSync('/tmp/st-dl-');
    chmodSync(work, 0o700);
    const socket = join(work, 'app.sock');
    const server = createServer((sock) => {
      const send = (m: object) => sock.write(`${JSON.stringify(m)}\n`);
      let buf = '';
      sock.on('error', () => undefined);
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        const parts = buf.split('\n');
        buf = parts.pop() ?? '';
        for (const line of parts) {
          const m = JSON.parse(line) as { id: string; type: string; confirmId?: string; always?: boolean };
          if (m.type === 'hello') {
            send({ id: m.id, type: 'hello', version: '1', listening: true, model: 'm', confirms: true });
            for (const q of QUESTIONS) send({ type: 'confirm', body: '', ...q });
          } else if (m.type !== 'confirm.answer') send({ id: m.id, type: 'error', message: 'not in this test' });
          else if (m.confirmId === 'late') setTimeout(() => send({ id: m.id, type: 'ok' }), 1000);
          else if (m.confirmId === 'gone') send({ id: m.id, type: 'error', message: 'That question is no longer waiting.' });
          else if (m.confirmId === 'silent') sock.destroy();
          else send({ id: m.id, type: 'ok', ...(m.always ? { saved: false, reason: 'This step cannot be remembered.' } : {}) });
        }
      });
    });
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'decision');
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
