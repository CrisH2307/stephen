/**
 * One gated registry for MCP tools (docs/ADR-020-one-gated-tool-registry.md, NFR section 1). Every tool says which
 * gate it must reach. The handler builds its own gate request (only it knows the tab, page URL and element), so the
 * wrapper does not call the gate: it runs the handler in a call context, the Hub records each gate.check into that
 * context, and a tool that returns without the decision its class needs trips the wire.
 * ponytail: runtime tripwire, not a type-level guarantee; upgrade path is handlers that receive a decide().
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ShapeOutput, ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { ActionKind } from '../types.js';
import type { Hub } from './hub.js';
import { log, toErrorResult } from './util.js';

/**
 * action: acts, needs a gate.check of an action kind. privateRead: reads page or account content, needs a read
 * check. publicRead: Stephen's own state only. selfChecked: checks the gate's taint itself (announce).
 */
export type GateClass = 'action' | 'privateRead' | 'publicRead' | 'selfChecked';

export const NO_GATE_DECISION = 'no gate decision';

interface Decisions {
  action: boolean;
  read: boolean;
}

const decisions = new AsyncLocalStorage<Decisions>();

/** Called by the Hub for every gate.check; outside a registered tool call it records nothing. */
export function noteGateCheck(kind: ActionKind): void {
  const d = decisions.getStore();
  if (!d) return;
  if (kind === 'read') d.read = true;
  else d.action = true;
}

export interface GatedToolDef<S extends ZodRawShapeCompat> {
  name: string;
  title: string;
  description: string;
  inputSchema: S;
  annotations: ToolAnnotations;
  gateClass: GateClass;
  handler: (args: ShapeOutput<S>) => Promise<CallToolResult>;
}

function missing(cls: GateClass, d: Decisions): boolean {
  return (cls === 'action' && !d.action) || (cls === 'privateRead' && !d.read);
}

export function registerGatedTool<S extends ZodRawShapeCompat>(mcp: McpServer, names: string[], hub: Hub, def: GatedToolDef<S>): void {
  const { name, title, description, inputSchema, annotations, gateClass, handler } = def;
  const cb = (async (args: ShapeOutput<S>) => {
    const seen: Decisions = { action: false, read: false };
    let res: CallToolResult;
    try {
      hub.safety(); // created lazily on the first call, once client capabilities are known
      res = await decisions.run(seen, () => handler(args));
    } catch (e) {
      return toErrorResult(e);
    }
    if (!res.isError && missing(gateClass, seen)) {
      const what = `${name} (${gateClass}) returned without a gate decision`;
      if (hub.deps.strictGateDecisions) throw new Error(what);
      // The act already happened, so the reply stands; the safety log records the gap.
      log(what);
      await hub.audit({ tool: name, outcome: 'error', error: NO_GATE_DECISION, args: { gateClass } });
    }
    return res;
  }) as unknown as ToolCallback<S>; // the SDK's conditional callback type does not resolve for a generic S
  mcp.registerTool(name, { title, description, inputSchema, annotations: { title, ...annotations } }, cb);
  names.push(name);
}
