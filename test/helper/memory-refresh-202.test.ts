/**
 * #202 C8: the Memory page loads again only after a change is answered, and the reason a change failed stays. The real
 * AppModel talks to a listener played by this test.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELPER_FRAMEWORKS, HELPER_SOURCES, helperSourceDir } from '../../src/helper/install.js';

const CHANGES = ['memory.update', 'memory.clear', 'memory.forget', 'memory.propose', 'memory.keep', 'memory.skip'];

const HARNESS = String.raw`
import AppKit

func run(_ s: Double) { RunLoop.main.run(until: Date().addingTimeInterval(s)) }
func until(_ what: String, _ ok: () -> Bool) {
  let end = Date().addingTimeInterval(20)
  while !ok() && Date() < end { run(0.02) }
  if !ok() { print("FAILED: " + what); exit(1) }
}
let model = AppModel(socketPath: CommandLine.arguments[1], log: { _ in })
func notice() -> String? { return model.memoryPageNotice ?? model.memoryNotice }
model.opened("test")
until("no connection") { model.connection == .online }

func item(_ id: String) -> GraphNode { return try! JSONDecoder().decode(GraphNode.self, from: Data(#"{"id":"\#(id)","text":"old","kind":"other","new":false}"#.utf8)) }
let changes: [(String, () -> Void)] = [
  ("update", { model.updateMemory("m1", text: "new") }),
  ("clear", { model.clearMemory() }),
  ("forget", { model.forgetMemory(item("m1")) }),
  ("propose", { model.proposeMemory("a thing") }),
  ("keep", { model.keepProposal("p1") }),
  ("skip", { model.skipProposal("p1") }),
]
for (name, change) in changes {
  change()
  until("\(name): still held for Undo") { model.heldForget == nil }
  until("\(name): no notice") { notice() != nil }
  let said = notice()
  run(0.5)
  if notice() != said { print("FAILED: \(name): the reason was wiped by the reload: \(notice() ?? "nothing")") }
}
model.refreshMemoryPage()
if notice() != nil { print("FAILED: Refresh kept an old notice") }
run(0.2)

model.updateMemory("m1", text: "good")
until("no Saved") { notice()?.hasPrefix("Saved.") == true }
run(0.5)
if notice()?.hasPrefix("Saved.") != true { print("FAILED: Saved was wiped by the reload") }

model.forgetMemory(item("good"))
model.proposeMemory("my password")
until("held forget, then a refusal: no notice") { notice() != nil }
let refused = notice()
until("the held forget was not sent") { model.heldForget == nil }
let loads = model.memoryUsage?.percent
until("no reload after the held forget") { model.memoryUsage?.percent != loads }
if notice() != refused { print("FAILED: a late forget replaced the refusal: \(notice() ?? "nothing")") }
print("done")
`;

describe.runIf(process.platform === 'darwin')('#202 C8: the Memory page after a change', () => {
  it('loads again only after the answer, and keeps what the change said', async () => {
    const work = mkdtempSync('/tmp/st-mr-');
    chmodSync(work, 0o700);
    const socket = join(work, 'app.sock');
    const seen: string[] = [];
    const server = createServer((sock) => {
      const send = (m: object) => sock.write(`${JSON.stringify(m)}\n`);
      let buf = '';
      sock.on('error', () => undefined);
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        const parts = buf.split('\n');
        buf = parts.pop() ?? '';
        for (const line of parts) {
          const m = JSON.parse(line) as { id: string; type: string; text?: string; memId?: string };
          if (m.type === 'hello') send({ id: m.id, type: 'hello', version: '1', listening: true, model: 'm', confirms: true });
          else if (CHANGES.includes(m.type)) {
            seen.push(m.type);
            setTimeout(() => {
              seen.push('answer');
              send(m.text === 'good' || m.memId === 'good' ? { id: m.id, type: 'memory', items: [] } : { id: m.id, type: 'error', message: 'Not saved.' });
            }, 300);
          } else if (m.type === 'memory.graph') {
            seen.push('graph');
            send({ id: m.id, type: 'graph', nodes: [], links: [] });
          } else if (m.type === 'memory.list') send({ id: m.id, type: 'memory', items: [] });
          // Each reload asks for the usage last but one: the count tells the harness that a reload was answered.
          else if (m.type === 'memory.usage') send({ id: m.id, type: 'memory.usage', memory: { percent: seen.filter((s) => s === 'graph').length, warn: false } });
          else if (m.type === 'memory.suggestions') send({ id: m.id, type: 'suggestions', suggestions: [] });
          else send({ id: m.id, type: 'error', message: 'not in this test' });
        }
      });
    });
    try {
      const main = join(work, 'main.swift');
      const bin = join(work, 'refresh');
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
      const each = (type: string) => [type, 'answer', 'graph'];
      expect(seen).toEqual([...CHANGES.flatMap(each), 'graph', ...each('memory.update'), ...each('memory.propose'), ...each('memory.forget')]);
    } finally {
      server.close();
      rmSync(work, { recursive: true, force: true });
    }
  }, 700_000);
});
