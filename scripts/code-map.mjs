// The code map: who imports whom in src/, the entry points, the safety paths, the hot spots, exports nobody
// imports, and which tests import each file. Reads the sources with the TypeScript parser (already a dev dependency)
// and `git log`; adds nothing to install.
//   node scripts/code-map.mjs                  writes docs/architecture/CODE-MAP.md (a dated snapshot)
//   node scripts/code-map.mjs --file src/x.ts  prints fresh facts for one file: imports, importers, tests, exports
//   node scripts/code-map.mjs --json           prints the whole graph as JSON
// The .md is a snapshot: line counts and commit counts move with every PR, so no check keeps it fresh. Before you
// change a file, ask the script (--file), not the snapshot.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { SAFETY_PATHS } from './safety-paths.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (abs) => relative(ROOT, abs).split(sep).join('/');

/** What each src/ folder owns. A new folder needs a line here (test/scripts/code-map.test.ts fails without one). */
export const OWNS = {
  cli: 'Top-level files that start things: cli.ts and cli-main.ts (every command), setup, update, install, serve-args, zen-launcher',
  core: 'Top-level files everything shares: config, types, errors, refs',
  accounts: 'Gmail, Calendar, Canvas, Notion and weather, read only',
  app: 'The app.sock server: every request the Mac window can make',
  checks: '`stephen mac-checks`',
  connect: 'Account sign-in commands and Keychain writes',
  desktop: 'Apps, media, volume, play on YouTube',
  drivers: 'Zen (WebDriver BiDi) and Chrome (CDP) browser drivers',
  eval: '`stephen eval`: real-model injection cases and the clicks eval',
  helper: 'Build, install and talk to the Swift helper',
  history: 'Conversation history, resume and purge',
  jobs: 'Background jobs: spec, manager, runner, state',
  lib: 'Shared helpers: private files and sockets, processes, Claude env',
  memory: 'Memory store, proposals, the "remember" grammar',
  page: 'In-page code for snapshots, refs, clicks and typing',
  phone: 'Phone link through Claude Code remote control',
  replay: 'Opt-in F5 recordings',
  safety: 'Safety gate, policy rules, egress, confirmers, audit log, untrusted wrapper',
  selftest: 'Browser self-test against a local page',
  server: 'The MCP tool server and its browser tools',
  telemetry: 'Latency records, incidents, `stephen latency`, `stephen report`',
  timers: 'Timers and reminders',
  voice: 'Listener, wake word, speech to text, routers, Claude runners, speech out, cost limit',
};

function listFiles(dir, ext) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, ext));
    else if (p.endsWith(ext) && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function resolveSpec(fromAbs, spec) {
  if (!spec.startsWith('.')) return null;
  // A script imports the built file (../dist/x.js): that is src/x.ts.
  const base = resolve(dirname(fromAbs), spec).replace(join(ROOT, 'dist') + sep, join(ROOT, 'src') + sep);
  for (const c of [base.replace(/\.js$/, '.ts'), `${base}.ts`, join(base, 'index.ts')]) if (existsSync(c) && statSync(c).isFile()) return rel(c);
  return null;
}

const isSafety = (f) => SAFETY_PATHS.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p));
/** Top-level src/*.ts files that import only each other and lib/: the shared "core". The other top-level files are "cli". */
const coreFiles = new Set();
/** src/voice/x.ts is module "voice"; src/config.ts is "core"; src/cli-main.ts is "cli". */
export const moduleOf = (f) => (f.split('/').length > 2 ? f.split('/')[1] : coreFiles.has(f) ? 'core' : 'cli');
const isTop = (f) => f.split('/').length === 2;
const plain = (s) => s.replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\|/g, '/');

/** Imports, exports and entry-point literals of one file. No type checker: syntax only. */
function scan(abs) {
  const text = readFileSync(abs, 'utf8');
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true);
  const file = rel(abs);
  const imports = []; // { to, names: string[] | '*', typeOnly, dynamic }
  const exports = []; // { name, line }
  const tools = [];
  const cases = [];
  const addImport = (spec, names, typeOnly, dynamic = false) => {
    const to = resolveSpec(abs, spec);
    if (to) imports.push({ to, names, typeOnly, dynamic });
    else if (spec.startsWith('.') && !/\.(mjs|json)$/.test(spec)) imports.push({ to: null, spec, names, typeOnly, dynamic });
  };
  const addExport = (node, name) => exports.push({ name, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  const exported = (n) => ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const c = st.importClause;
      const names = [];
      let all = !c; // `import './x.js'`: a side effect import uses the whole file
      if (c?.name) names.push('default');
      if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) all = true;
      if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) names.push((e.propertyName ?? e.name).text);
      const typeOnly = !!c && (c.isTypeOnly || (!c.name && !!c.namedBindings && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.length > 0 && c.namedBindings.elements.every((e) => e.isTypeOnly)));
      addImport(st.moduleSpecifier.text, all ? '*' : names, typeOnly);
    } else if (ts.isExportDeclaration(st)) {
      const named = st.exportClause && ts.isNamedExports(st.exportClause) ? st.exportClause.elements : null;
      if (st.moduleSpecifier) addImport(st.moduleSpecifier.text, named ? named.map((e) => (e.propertyName ?? e.name).text) : '*', st.isTypeOnly);
      if (named) for (const e of named) addExport(e, e.name.text);
    } else if (ts.isExportAssignment(st)) addExport(st, 'default');
    else if (exported(st)) {
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) addExport(d, d.name.text);
      } else if (st.name) addExport(st, ts.getModifiers(st).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ? 'default' : st.name.text);
    }
  }
  const consts = new Map();
  for (const st of sf.statements) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer && ts.isStringLiteralLike(d.initializer)) consts.set(d.name.text, d.initializer.text);
  const walk = (n) => {
    if (ts.isCallExpression(n)) {
      const a = n.arguments[0];
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword && a && ts.isStringLiteralLike(a)) addImport(a.text, '*', false, true);
      // MCP tools: a local `tool('name', ...)` helper, or `mcp.registerTool('name' or A_CONST, ...)` directly.
      if (ts.isIdentifier(n.expression) && n.expression.text === 'tool' && a && ts.isStringLiteralLike(a) && n.arguments.length >= 5) tools.push(a.text);
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'registerTool' && a) {
        const name = ts.isStringLiteralLike(a) ? a.text : ts.isIdentifier(a) ? consts.get(a.text) : undefined;
        if (name) tools.push(name);
      }
    }
    if (ts.isCaseClause(n) && ts.isStringLiteralLike(n.expression)) cases.push(n.expression.text);
    ts.forEachChild(n, walk);
  };
  walk(sf);
  const doc = /^\s*\/\*\*?([\s\S]*?)\*\//.exec(text)?.[1] ?? /^\s*\/\/(.*)/.exec(text)?.[1] ?? '';
  const about = plain(doc.replace(/^\s*\*\s?/gm, '').replace(/\s+/g, ' ').trim().split(/(?<=[.:])\s/)[0] ?? '').slice(0, 140);
  return { file, text, lines: text.split('\n').length - (text.endsWith('\n') ? 1 : 0), imports, exports, tools, cases, about };
}

/** Commits that touched each file: all time and the last 30 days. Empty in a shallow clone. */
function churn() {
  const count = (args) => {
    const m = new Map();
    let out = '';
    try {
      out = execFileSync('git', ['log', '--format=', '--name-only', ...args, '--', 'src', 'helper', 'test'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch {
      /* no git: churn stays empty */
    }
    for (const l of out.split('\n')) if (l) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  return { all: count([]), recent: count(['--since=30.days']) };
}

/** The whole graph. Pure apart from reading the repo. */
export function buildGraph() {
  const src = listFiles(join(ROOT, 'src'), '.ts').map(scan);
  const tests = listFiles(join(ROOT, 'test'), '.ts').map(scan);
  const scripts = listFiles(join(ROOT, 'scripts'), '.mjs').map(scan);
  const byFile = new Map([...src, ...tests, ...scripts].map((f) => [f.file, f]));
  const isSrc = (f) => f.startsWith('src/');
  /** Shipped code or a script, as opposed to a test. */
  const isProd = (f) => !f.startsWith('test/');
  coreFiles.clear();
  for (const f of src) if (isTop(f.file) && f.imports.every((i) => !i.to || i.typeOnly || isTop(i.to) || i.to.startsWith('src/lib/'))) coreFiles.add(f.file);
  // A top-level file that imports a "cli" file is not core. Repeat until nothing moves.
  for (let moved = true; moved; ) {
    moved = false;
    for (const f of src) if (coreFiles.has(f.file) && f.imports.some((i) => i.to && !i.typeOnly && isTop(i.to) && !coreFiles.has(i.to))) moved = coreFiles.delete(f.file);
  }
  const unresolved = [...src, ...tests].flatMap((f) => f.imports.filter((i) => !i.to).map((i) => `${f.file} -> ${i.spec}`));

  // Which names of each file somebody else imports. `export * from` passes a request on to the re-exported file.
  const used = new Map(); // file -> Map(name -> { src: bool, test: bool })
  const mark = (to, name, from, seen = new Set()) => {
    if (seen.has(to)) return;
    seen.add(to);
    const u = used.get(to) ?? used.set(to, new Map()).get(to);
    const e = u.get(name) ?? u.set(name, { src: false, test: false }).get(name);
    e[isProd(from) ? 'src' : 'test'] = true;
    for (const i of byFile.get(to)?.imports ?? []) if (i.to && i.names === '*' && !i.dynamic && byFile.get(to).text.includes('export *')) mark(i.to, name, from, seen);
  };
  for (const f of byFile.values()) for (const i of f.imports) if (i.to) for (const n of i.names === '*' ? ['*'] : i.names) mark(i.to, n, f.file);

  const importers = new Map(); // src file -> Set of src files and scripts that import it
  const testImporters = new Map(); // src file -> Set of test files that import it directly
  for (const f of byFile.values()) {
    for (const i of f.imports) {
      if (!i.to || !isSrc(i.to) || i.to === f.file) continue;
      const m = isProd(f.file) ? importers : testImporters;
      (m.get(i.to) ?? m.set(i.to, new Set()).get(i.to)).add(f.file);
    }
  }
  const { all, recent } = churn();
  const files = src.map((f) => {
    const u = used.get(f.file) ?? new Map();
    const whole = u.get('*');
    const dead = f.exports
      .filter((e) => !whole?.src && !u.get(e.name)?.src)
      .map((e) => ({
        ...e,
        // test: only tests import it. local: nobody imports it but the file itself uses it. unused: nobody at all.
        kind: whole?.test || u.get(e.name)?.test ? 'test' : (f.text.match(new RegExp(`\\b${e.name.replace(/\$/g, '\\$')}\\b`, 'g')) ?? []).length > 1 ? 'local' : 'unused',
      }));
    return {
      file: f.file,
      module: moduleOf(f.file),
      about: f.about,
      lines: f.lines,
      safety: isSafety(f.file),
      commits: all.get(f.file) ?? 0,
      commits30: recent.get(f.file) ?? 0,
      imports: [...new Set(f.imports.filter((i) => i.to && isSrc(i.to)).map((i) => i.to))].sort(),
      runtimeImports: [...new Set(f.imports.filter((i) => i.to && isSrc(i.to) && !i.typeOnly).map((i) => i.to))].sort(),
      importedBy: [...(importers.get(f.file) ?? [])].sort(),
      tests: [...(testImporters.get(f.file) ?? [])].sort(),
      exports: f.exports.map((e) => e.name),
      dead,
    };
  });

  const swift = listFiles(join(ROOT, 'helper'), '.swift').map((abs) => {
    const file = rel(abs);
    const text = readFileSync(abs, 'utf8');
    return { file, lines: text.split('\n').length - 1, safety: isSafety(file), commits: all.get(file) ?? 0, commits30: recent.get(file) ?? 0 };
  });

  const cli = byFile.get('src/cli-main.ts');
  const protocol = byFile.get('src/app/protocol.ts')?.text ?? '';
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const wf = join(ROOT, '.github', 'workflows');
  const entries = {
    bin: Object.entries(pkg.bin ?? {}).map(([k, v]) => `${k} -> ${v}`),
    cliCommands: [...new Set(cli?.cases.filter((c) => !c.startsWith('-')) ?? [])],
    mcpTools: src.flatMap((f) => f.tools.map((name) => ({ name, file: f.file }))),
    appRequests: [...(/APP_REQUEST_TYPES[^=]*=\s*\[([\s\S]*?)\]/.exec(protocol)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]),
    workflows: existsSync(wf) ? readdirSync(wf).sort() : [],
    scripts: readdirSync(join(ROOT, 'scripts')).sort(),
  };

  // Module level: runtime edges with how many file-to-file imports make each one.
  const edges = new Map(); // "a>b" -> count
  for (const f of files) for (const to of f.runtimeImports) if (moduleOf(to) !== f.module) edges.set(`${f.module}>${moduleOf(to)}`, (edges.get(`${f.module}>${moduleOf(to)}`) ?? 0) + 1);
  const modules = [...new Set(files.map((f) => f.module))].sort().map((name) => {
    const mine = files.filter((f) => f.module === name);
    const peers = (dir) => [...edges.keys()].map((k) => k.split('>')).filter((p) => p[dir] === name).map((p) => p[1 - dir]).sort();
    return {
      name,
      owns: OWNS[name] ?? '',
      files: mine.length,
      lines: mine.reduce((n, f) => n + f.lines, 0),
      safety: mine.some((f) => f.safety),
      commits30: mine.reduce((n, f) => n + f.commits30, 0),
      uses: peers(0),
      usedBy: peers(1),
      tests: new Set(mine.flatMap((f) => f.tests)).size,
    };
  });
  const mutual = [...edges.keys()].map((k) => k.split('>')).filter(([a, b]) => a < b && edges.has(`${b}>${a}`)).map(([a, b]) => ({
    a,
    b,
    files: files.filter((f) => (f.module === a && f.runtimeImports.some((t) => moduleOf(t) === b)) || (f.module === b && f.runtimeImports.some((t) => moduleOf(t) === a))).map((f) => f.file),
  }));
  let head = '';
  try {
    head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    /* no git */
  }
  return { head, files, swift, tests: tests.filter((t) => t.file.endsWith('.test.ts')).length, modules, edges: Object.fromEntries(edges), mutual, entries, unresolved, safetyPaths: SAFETY_PATHS };
}

const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const code = (s) => `\`${s}\``;
const top = (list, key, n) => [...list].sort((a, b) => b[key] - a[key] || a.file.localeCompare(b.file)).slice(0, n);
const count = (xs, key) => {
  const m = new Map();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

export function render(g) {
  const shown = (k) => !['lib', 'core'].some((m) => k.endsWith(`>${m}`));
  const mermaid = [
    'flowchart LR',
    ...g.modules.map((m) => `  ${m.name}["${m.name}<br/>${m.files} files, ${m.lines} lines"]${m.safety ? ':::safety' : ''}`),
    ...Object.entries(g.edges).filter(([k]) => shown(k)).sort().map(([k, n]) => `  ${k.split('>')[0]} -->|${n}| ${k.split('>')[1]}`),
    '  classDef safety stroke:#b00020,stroke-width:3px',
  ].join('\n');
  const noDirect = g.files.filter((f) => f.tests.length === 0);
  const deadOf = (kind) => g.files.flatMap((f) => f.dead.filter((d) => d.kind === kind).map((d) => ({ ...d, file: f.file, module: f.module })));
  const dead = (kind) => deadOf(kind).map((d) => `${code(`${d.file}:${d.line}`)} ${code(d.name)}`);
  const all = [...g.files, ...g.swift];
  const perModule = g.modules.map((m) =>
    [
      `### ${['cli', 'core'].includes(m.name) ? `src/*.ts (${m.name})` : `src/${m.name}/`}`,
      '',
      `${m.owns}.${m.safety ? ' **Holds safety paths.**' : ''}`,
      '',
      table(
        ['File', 'Lines', 'Commits', 'Imported by', 'Test files', 'What it says it does'],
        g.files.filter((f) => f.module === m.name).map((f) => [code(f.file.replace(/^src\//, '')) + (f.safety ? ' (safety)' : ''), f.lines, f.commits, f.importedBy.length, f.tests.length, f.about]),
      ),
    ].join('\n'),
  );
  return `# Code map

Made by \`node scripts/code-map.mjs\` at commit \`${g.head}\`. Do not edit by hand: change the script and run it again.
This file is a snapshot. Counts move with every PR. Before you change a file, ask for fresh facts:

\`\`\`bash
node scripts/code-map.mjs --file src/voice/assistant.ts
\`\`\`

That prints what the file imports, every file that imports it, the tests that import it, and which of its exports
nobody uses. Change a function only after you have read every importer in that list.

Size: ${g.files.length} TypeScript files in \`src/\` (${g.files.reduce((n, f) => n + f.lines, 0)} lines), ${g.swift.length} Swift files in \`helper/\` (${g.swift.reduce((n, f) => n + f.lines, 0)} lines), ${g.tests} test files.

## 1. Module graph

An arrow means "imports at runtime" (type-only imports are left out). The number is how many file-to-file imports
make the arrow. Arrows into \`lib\` and \`core\` are hidden, since almost every module has one. A red border
means the module holds safety paths. \`cli\` and \`core\` are the files directly under \`src/\`: \`core\` is the part
that imports nothing but itself and \`lib\` at runtime.

\`\`\`mermaid
${mermaid}
\`\`\`

${table(
    ['Module', 'Owns', 'Files', 'Lines', 'Commits, 30 days', 'Uses', 'Used by', 'Test files'],
    g.modules.map((m) => [code(m.name) + (m.safety ? ' (safety)' : ''), m.owns, m.files, m.lines, m.commits30, m.uses.join(', ') || 'none', m.usedBy.join(', ') || 'none', m.tests]),
  )}

"Test files" counts test files that import a file of the module directly.

### Modules that import each other

Each pair is a cycle at module level. A change on one side can break the other, so read both.

${g.mutual.length ? table(['Pair', 'Files that make the cycle'], g.mutual.map((p) => [`${code(p.a)} and ${code(p.b)}`, p.files.map(code).join(', ')])) : 'None.'}

## 2. Entry points

- **Binaries** (\`package.json\`): ${g.entries.bin.map(code).join(', ')}. Everything starts in \`src/cli.ts\`, which loads \`src/cli-main.ts\`.
- **CLI commands** (\`switch\` in \`src/cli-main.ts\`): ${g.entries.cliCommands.map(code).join(', ')}.
- **MCP tools** (every tool the code can register, ${g.entries.mcpTools.length} in all; some only in one mode, for example \`evaluate\`
  when it is turned on, \`announce\` for voice, and the phone bridge's three on its own server):
${[...new Set(g.entries.mcpTools.map((t) => t.file))].map((f) => `  - ${code(f)}: ${g.entries.mcpTools.filter((t) => t.file === f).map((t) => code(t.name)).join(', ')}`).join('\n')}
- **Voice pipeline**: \`stephen listen\` starts \`src/voice/index.ts\`. The helper app sends key and audio events
  over the helper socket (\`src/helper/client.ts\`, \`src/helper/protocol.ts\`).
- **Mac window requests** (app.sock, \`src/app/protocol.ts\`, served by \`src/app/server.ts\`; ${g.entries.appRequests.length} in all): ${g.entries.appRequests.map(code).join(', ')}.
- **Helper app** (Swift): starts in \`helper/main.swift\`. It is built and installed by \`src/helper/install.ts\`.
- **Start at login**: the helper registers itself as a login item (\`SMAppService\` in \`helper/SettingsPage.swift\`).
  There is no launchd plist in the repo. Background jobs are Claude runs started by \`src/jobs/\`, not launchd jobs.
- **CI workflows** (\`.github/workflows/\`): ${g.entries.workflows.map(code).join(', ')}.
- **Scripts** (\`scripts/\`): ${g.entries.scripts.map(code).join(', ')}.

## 3. Safety paths

The list lives in \`scripts/safety-paths.mjs\`. A PR that touches one needs \`[DEV REVIEW]\` in its title and an
independent review (\`AGENTS.md\`).

${g.safetyPaths.map((p) => `- ${code(p)}`).join('\n')}

Safety files in \`src/\` with the most importers (a change here reaches the most code):

${table(['File', 'Lines', 'Imported by', 'Test files'], g.files.filter((f) => f.safety).sort((a, b) => b.importedBy.length - a.importedBy.length).slice(0, 12).map((f) => [code(f.file), f.lines, f.importedBy.length, f.tests.length]))}

## 4. Hot spots

A file that is large, changes often and has many importers is where a change is most likely to break something.

### Changed most often (commits, all time)

${table(['File', 'Commits', 'Last 30 days', 'Lines', 'Safety'], top(all, 'commits', 20).map((f) => [code(f.file), f.commits, f.commits30, f.lines, f.safety ? 'yes' : '']))}

### Largest files

${table(['File', 'Lines', 'Commits', 'Safety'], top(all, 'lines', 20).map((f) => [code(f.file), f.lines, f.commits, f.safety ? 'yes' : '']))}

### Most importers

${table(['File', 'Imported by', 'Lines'], [...g.files].sort((a, b) => b.importedBy.length - a.importedBy.length).slice(0, 20).map((f) => [code(f.file), f.importedBy.length, f.lines]))}

## 5. Exports nobody imports

Candidates, not verdicts. The script reads imports only: a name used through a string, a config file or the
in-page runtime will look unused, and a name that a barrel file re-exports counts as used even when nobody imports
the barrel's copy. Check with \`grep\` before you delete anything.

### Used nowhere, not even in their own file (${dead('unused').length})

${dead('unused').map((d) => `- ${d}`).join('\n') || 'None.'}

### Imported only by tests (${dead('test').length})

Most are honest: a pure function exported so a test can call it. Some are not: code only a test keeps alive. The
files with the most are the place to look. For the names, run the script with \`--file\`.

${table(['File', 'Exports only tests import'], count(deadOf('test'), (d) => d.file).slice(0, 25).map(([f, n]) => [code(f), n]))}

### Used only inside their own file (${dead('local').length})

The \`export\` keyword can go. Low value, zero risk. Count per module; for the names, run the script with \`--file\`.

${table(['Module', 'Exports'], count(deadOf('local'), (d) => d.module).map(([m, n]) => [code(m), n]))}

## 6. Tests

${g.files.length - noDirect.length} of ${g.files.length} files in \`src/\` are imported by at least one test file directly.

### No test imports it directly (${noDirect.length})

Tests may still reach these through another file (six tests import \`src/cli-main.ts\`, which imports everything, so
"reached at all" says nothing and is not listed). A direct test is worth adding when the file has logic of its own.

${noDirect.map((f) => `- ${code(f.file)} (${f.lines} lines, imported by ${f.importedBy.length})`).join('\n') || 'None.'}

## 7. Every file, by module

"Imported by" counts files in \`src/\` and \`scripts/\`. "Test files" counts direct imports from \`test/\`. "What it says it does"
is the first sentence of the comment at the top of the file.

${perModule.join('\n\n')}

### helper/ (Swift)

Swift has one module, so there is no import graph here. Tests: \`test/helper/\` (TypeScript mirrors and
\`test/helper/swift/\`).

${table(['File', 'Lines', 'Commits', 'Last 30 days', 'Safety'], g.swift.map((f) => [code(f.file), f.lines, f.commits, f.commits30, f.safety ? 'yes' : '']))}
`;
}

export function describeFile(g, file) {
  const f = g.files.find((x) => x.file === file);
  if (!f) return `Not a file in src/: ${file}`;
  const list = (title, xs) => `${title} (${xs.length}):\n${xs.map((x) => `  ${x}`).join('\n') || '  none'}`;
  return [
    `${f.file}: ${f.lines} lines, ${f.commits} commits (${f.commits30} in 30 days)${f.safety ? ', SAFETY PATH: needs [DEV REVIEW] and an independent review' : ''}`,
    f.about,
    list('Imports', f.imports),
    list('Imported by', f.importedBy),
    list('Tests that import it', f.tests),
    list('Exports nobody else in src/ imports', f.dead.map((d) => `${d.name} (line ${d.line}, ${d.kind === 'test' ? 'tests only' : d.kind === 'local' ? 'used in this file only' : 'unused'})`)),
  ].filter(Boolean).join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const g = buildGraph();
  const at = process.argv.indexOf('--file');
  if (at > 0) console.log(describeFile(g, process.argv[at + 1] ?? ''));
  else if (process.argv.includes('--json')) console.log(JSON.stringify(g, null, 1));
  else {
    const out = join(ROOT, 'docs', 'architecture', 'CODE-MAP.md');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, render(g));
    console.log(`Wrote ${rel(out)}: ${g.files.length} files, ${g.modules.length} modules.`);
    if (g.unresolved.length) console.log(`Unresolved relative imports:\n${g.unresolved.join('\n')}`);
  }
}
