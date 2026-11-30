// Cold start bench (docs/NFR-STEPHEN.md section 3): prints one Markdown table for a PR's before and after.
// Usage: npm run build && node scripts/bench/cold-start.mjs [--runs N]   (default 10)
// Runs in a temporary STEPHEN_HOME, so the owner's settings and data are never read. Every process it starts is ended.
// Close other heavy work first: a busy Mac adds 10 to 30%.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = join(root, 'dist', 'cli.js');
if (!existsSync(cli)) {
  console.error('dist/cli.js is missing. Run: npm run build');
  process.exit(1);
}
const i = process.argv.indexOf('--runs');
const runs = i > 0 ? Number(process.argv[i + 1]) : 10;
if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
  console.error('Usage: node scripts/bench/cold-start.mjs [--runs 1-100]');
  process.exit(2);
}

const home = mkdtempSync(join(tmpdir(), 'stephen-bench-'));
const env = { ...process.env, STEPHEN_HOME: home };
const ms = (n) => `${Math.round(n)} ms`;
const stats = (t) => {
  t.sort((a, b) => a - b);
  return `${ms(t[t.length >> 1])} | ${ms(t[0])} to ${ms(t.at(-1))}`;
};
const rows = [];

function timeCommand(label, cmd, args) {
  const t = [];
  for (let n = 0; n < runs; n++) {
    const s = performance.now();
    spawnSync(cmd, args, { stdio: 'ignore', env });
    t.push(performance.now() - s);
  }
  rows.push(`| ${label} | ${stats(t)} |`);
}

// Each import in a fresh process: a warm module cache would hide the cost.
function timeImport(label, specifier) {
  const t = [];
  for (let n = 0; n < runs; n++) {
    const code = `const s=performance.now();await import(${JSON.stringify(specifier)});console.log(performance.now()-s)`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd: root, env });
    const v = Number.parseFloat(r.stdout);
    if (Number.isFinite(v)) t.push(v);
  }
  rows.push(t.length ? `| import ${label} | ${stats(t)} |` : `| import ${label} | failed | |`);
}

/** Spawn serve, do MCP initialize and tools/list over stdio, then end it. */
async function serveOnce(args) {
  const t0 = performance.now();
  const p = spawn(process.execPath, [cli, 'serve', ...args], { stdio: ['pipe', 'pipe', 'ignore'], env });
  try {
    let buf = '';
    const waiting = new Map();
    p.stdout.on('data', (d) => {
      buf += d;
      for (let nl; (nl = buf.indexOf('\n')) >= 0; buf = buf.slice(nl + 1)) {
        const line = buf.slice(0, nl);
        try {
          const m = JSON.parse(line);
          waiting.get(m.id)?.({ m, bytes: line.length });
        } catch {
          // not a JSON-RPC line
        }
      }
    });
    const exited = new Promise((_, reject) => p.once('exit', () => reject(new Error('serve exited before it answered'))));
    const request = (id, method, params) => {
      const answer = new Promise((resolve) => waiting.set(id, resolve));
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      return Promise.race([answer, exited]);
    };
    await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '0' } });
    const init = performance.now() - t0;
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await request(2, 'tools/list', {});
    const rssMb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(p.pid)], { encoding: 'utf8' }).trim()) / 1024;
    return { init, tools: list.m.result.tools.length, schemaKb: list.bytes / 1024, rssMb };
  } finally {
    p.kill('SIGKILL');
  }
}

async function timeServe(label, args) {
  const r = [];
  for (let n = 0; n < runs; n++) r.push(await serveOnce(args));
  rows.push(`| ${label}: start to initialize | ${stats(r.map((x) => x.init))} |`);
  const mid = r[r.length >> 1];
  rows.push(`| ${label}: tools, schema, memory | ${mid.tools} tools, ${mid.schemaKb.toFixed(1)} KB, ${Math.round(mid.rssMb)} MB | |`);
}

try {
  timeCommand('node -e 0 (floor)', process.execPath, ['-e', '0']);
  for (const args of [['--version'], ['latency'], ['setup', '--status'], ['doctor', '--json']]) timeCommand(`stephen ${args.join(' ')}`, process.execPath, [cli, ...args]);
  await timeServe('serve', []);
  await timeServe('serve --voice', ['--confirm', 'app', '--voice']);
  for (const m of ['puppeteer-core', '@modelcontextprotocol/sdk/server/mcp.js', 'zod']) timeImport(m, m);
  for (const f of ['server/index.js', 'setup.js', 'selftest/index.js', 'helper/doctor.js', 'drivers/index.js', 'voice/tts/index.js']) {
    timeImport(`dist/${f}`, pathToFileURL(join(root, 'dist', f)).href);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}

console.log(`Cold start, ${runs} runs each, node ${process.version}\n`);
console.log('| What | Median | Min to max |\n|---|---|---|');
console.log(rows.join('\n'));
