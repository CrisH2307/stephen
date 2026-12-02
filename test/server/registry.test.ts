/**
 * R20 tripwire (docs/ADR-020-one-gated-tool-registry.md, NFR section 1): an action or private-read tool that returns
 * without the gate decision its class needs is audited in production and throws in strict mode.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { evaluate } from '../../src/safety/policy.js';
import { Hub } from '../../src/server/hub.js';
import type { ServerDeps } from '../../src/server/index.js';
import { NO_GATE_DECISION, registerGatedTool, type GateClass } from '../../src/server/registry.js';
import type { ActionKind } from '../../src/types.js';
import { req, safetyCfg, state } from '../safety/fixtures.js';
import { FakeAudit, FakeGate, FakeManager, makeEngine } from './fakes.js';

type Cb = (args: Record<string, unknown>) => Promise<CallToolResult>;

function harness(strict: boolean) {
  const tmp = mkdtempSync(join(tmpdir(), 'stephen-registry-'));
  const gate = new FakeGate();
  const audit = new FakeAudit();
  const tools: Record<string, Cb> = {};
  const mcp = {
    server: { getClientCapabilities: () => undefined },
    registerTool: (name: string, _cfg: unknown, cb: Cb) => {
      tools[name] = cb;
    },
  } as unknown as McpServer;
  const deps = {
    cfg: loadConfig(undefined, { HOME: tmp, STEPHEN_HOME: join(tmp, 'hub') }),
    manager: new FakeManager(),
    engine: makeEngine(),
    safetyFactory: () => ({ gate, audit }),
    ...(strict ? { strictGateDecisions: true } : {}),
  } as unknown as ServerDeps;
  const hub = new Hub(deps, mcp);
  const add = (gateClass: GateClass, checks: ActionKind[], isError = false) => {
    const name = `fake_${gateClass}_${checks.join('_') || 'none'}${isError ? '_err' : ''}`;
    registerGatedTool(mcp, [], hub, {
      name,
      title: name,
      description: name,
      inputSchema: {},
      annotations: {},
      gateClass,
      handler: async () => {
        for (const kind of checks) await hub.safety().gate.check({ kind, tool: name, browser: 'zen', tab: 'z1', pageUrl: 'https://example.com/', intent: '' });
        return { content: [{ type: 'text', text: 'done' }], ...(isError ? { isError: true } : {}) };
      },
    });
    return tools[name]!;
  };
  const tripped = () => audit.entries.filter((e) => e.error === NO_GATE_DECISION);
  return { add, audit, tripped };
}

describe('gated registry tripwire', () => {
  for (const [cls, wrongKinds] of [
    ['action', ['read']],
    ['privateRead', ['click']],
  ] as const) {
    it(`${cls} with no gate decision: strict mode throws`, async () => {
      const h = harness(true);
      await expect(h.add(cls, [])({})).rejects.toThrow(/without a gate decision/);
      await expect(h.add(cls, [...wrongKinds])({})).rejects.toThrow(/without a gate decision/);
    });

    it(`${cls} with no gate decision: production returns the result and writes the audit line`, async () => {
      const h = harness(false);
      const res = await h.add(cls, [])({});
      expect(res.isError).toBeFalsy();
      expect(h.tripped()).toEqual([expect.objectContaining({ tool: `fake_${cls}_none`, outcome: 'error', error: NO_GATE_DECISION })]);
    });
  }

  it('does not trip when the class decision was made, for an error result, or for public and self-checked tools', async () => {
    const h = harness(true);
    await expect(h.add('action', ['click'])({})).resolves.toBeTruthy();
    await expect(h.add('privateRead', ['read'])({})).resolves.toBeTruthy();
    await expect(h.add('action', [], true)({})).resolves.toBeTruthy();
    await expect(h.add('publicRead', [])({})).resolves.toBeTruthy();
    await expect(h.add('selfChecked', [])({})).resolves.toBeTruthy();
    expect(h.tripped()).toEqual([]);
  });
});

describe('policy for tab_focus and connect: only the blocked list and the rate limit apply', () => {
  const NOW = 1_000_000_000;
  const safety = safetyCfg({ blockedDomains: ['evil.example'], sensitiveDomains: ['bank.example'], maxActionsPerMinute: 2 });
  const tainted = { privateReads: [{ host: 'mail.google.com', scope: 'mail.google.com', at: NOW - 1000 }] };
  for (const kind of ['tab_focus', 'connect'] as const) {
    it(kind, () => {
      const at = (pageUrl: string, over = {}) => evaluate(req({ kind, pageUrl }), state({ safety, ...over }));
      expect(at('https://evil.example/x').rules).toEqual(['blocked-url']);
      expect(at('https://evil.example/x').verdict).toBe('deny');
      for (const ok of ['https://bank.example/', 'chrome://newtab/', 'about:blank']) expect(at(ok, tainted).verdict, ok).toBe('allow');
      expect(at('https://example.com/', { mutationTimes: [NOW - 2, NOW - 1] }).rules).toEqual(['rate-limit']);
    });
  }
});
