#!/usr/bin/env node
// Loop (a) of plan §8, from its step 2, played as an agent plays it and with no
// model (step 5.3): what a coding agent does to a new app, and what it reads
// back, through both doors.
//
//   node scripts/agent-e2e.mjs [--keep]
//
// It packs packages/cli, makes a minimal app with the packed CLI (`forma new
// --agents claude`) and follows that answer's next lines. Then it plays one
// session twice, over the same app put back as it was: once with the shell for
// info, check and explain, and once with the MCP server, started from the
// app's .mcp.json. `forma verify full` is always the shell's. The session: a
// TaskList island with the mistakes loop (a) names; each finding read with its
// code, its place and the next line; each fixed the way the finding or `forma
// explain` says; a clean check, which is not done; verify full, which finds
// the props that do not bind; the fix; done. Last, it lists the tools of an
// app from each template through the configs that `forma agents` writes.
//
// Every step asserts the answer, not only its exit status. Exit 0, or 1 with
// what differed. Node built-ins only; it needs the npm registry and cargo.
// FORMA_CLI_E2E_WORK=<dir> is e2e.mjs's: the apps go there, and Rust's
// dependencies compile once for both scripts.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { baseEnv, buildAndPack, CLI_DIR, npm, NPX, shareCargoTarget } from './e2e-npm.mjs';

const VERSION = JSON.parse(readFileSync(path.join(CLI_DIR, 'package.json'), 'utf8')).version;
const ANSWER_TIMEOUT_MS = 120_000;
/** verify full compiles Rust: its own limit (--timeout, in seconds), and this script's a little after it. */
const VERIFY_SECONDS = 1500;
const TOOLS = ['check', 'docs', 'explain', 'info', 'scaffold'];

const log = (line) => process.stdout.write(`${line}\n`);

/** One named step: what it asserts, and the time it took. A step that fails names itself. */
async function step(name, run) {
  const t0 = performance.now();
  try {
    const result = await run();
    log(`  pass ${name} (${Math.round(performance.now() - t0)} ms)`);
    return result;
  } catch (err) {
    log(`  FAIL ${name}`);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// The two doors
// ---------------------------------------------------------------------------

/** One run of a program with an argv array; its exit status and its JSON answer. */
function runJson(argv, cwd, timeout = ANSWER_TIMEOUT_MS) {
  const r = spawnSync(process.execPath, argv, { cwd, env: baseEnv(), encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  let answer;
  try {
    answer = JSON.parse(r.stdout);
  } catch {
    throw new Error(`${argv.slice(1).join(' ')}: no JSON answer (exit ${r.status ?? r.signal ?? r.error?.code})\n${r.stdout}\n${r.stderr}`);
  }
  return { exit: r.status, answer };
}

/** `npx --offline --no-install @getforma/cli <args> --json` in admin/, as AGENTS.md tells an agent to run it. */
function forma(app, args, timeout) {
  return runJson([NPX, '--offline', '--no-install', '@getforma/cli', ...args, '--json'], path.join(app, 'admin'), timeout);
}

/** An MCP client over stdio: the server as a config's entry starts it, in `cwd`. */
class McpSession {
  constructor({ command, args }, cwd) {
    this.pending = new Map();
    this.nextId = 1;
    this.stderr = '';
    this.child = spawn(command, args, { cwd, env: baseEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    this.exited = new Promise((resolve) => {
      this.child.on('error', (err) => resolve(err.code));
      this.child.on('exit', (code, signal) => resolve(code ?? signal));
    });
    void this.exited.then((how) => this.fail(new Error(`the MCP server ended (${how})\n${this.stderr}`)));
    this.child.stdin.on('error', () => {});
    this.child.stderr.setEncoding('utf8').on('data', (text) => (this.stderr += text));
    let buffer = '';
    this.child.stdout.setEncoding('utf8').on('data', (text) => {
      buffer += text;
      for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) this.receive(buffer.slice(0, end));
    });
  }

  fail(err) {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.fail(new Error(`the MCP server wrote a line that is not JSON-RPC: ${line.slice(0, 200)}`));
      return;
    }
    const waiting = this.pending.get(message.id);
    if (!waiting) return;
    this.pending.delete(message.id);
    if (message.error) waiting.reject(new Error(`JSON-RPC error ${message.error.code}: ${message.error.message}`));
    else waiting.resolve(message.result);
  }

  send(message) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  async request(method, params) {
    const id = this.nextId++;
    const answered = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.send({ id, method, params });
    const timer = setTimeout(() => this.fail(new Error(`no answer to ${method} in ${ANSWER_TIMEOUT_MS / 1000} s`)), ANSWER_TIMEOUT_MS);
    try {
      return await answered;
    } finally {
      clearTimeout(timer);
    }
  }

  async start() {
    const init = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'forma-agent-e2e', version: '0.0.0' } });
    assert.equal(init.serverInfo.name, 'forma-stack');
    assert.equal(init.serverInfo.version, VERSION);
    this.send({ method: 'notifications/initialized' });
    return this;
  }

  async tools() {
    const { tools } = await this.request('tools/list', {});
    for (const tool of tools) assert.deepEqual(tool.annotations, { readOnlyHint: true, openWorldHint: false }, `the annotations of ${tool.name}`);
    return tools.map((tool) => tool.name).sort();
  }

  /** A tool's answer, as the shell would give it: ok:false is exit 2. */
  async call(name, args = {}) {
    const result = await this.request('tools/call', { name, arguments: args });
    assert.ok(!result.isError, `the tool ${name} refused: ${JSON.stringify(result.content)}`);
    return { exit: result.structuredContent.ok === false ? 2 : 0, answer: result.structuredContent };
  }

  /** Ends the session as a client does, by closing the server's stdin: the server exits by itself. */
  async close() {
    const kill = setTimeout(() => this.child.kill('SIGKILL'), 10_000);
    this.child.stdin.end();
    assert.equal(await this.exited, 0, 'the MCP server ends with status 0 when its stdin closes');
    clearTimeout(kill);
  }

  kill() {
    this.child.kill('SIGKILL');
  }
}

/** The forma-stack entry of a client config of the app. */
function launchEntry(app, rel) {
  const entry = JSON.parse(readFileSync(path.join(app, ...rel.split('/')), 'utf8')).mcpServers['forma-stack'];
  assert.equal(entry.command, 'node', `the command in ${rel}`);
  return entry;
}

const DOORS = {
  shell: async (app) => ({
    info: async () => forma(app, ['info']),
    check: async () => forma(app, ['check']),
    explain: async (code) => forma(app, ['explain', code]),
    close: async () => {},
    kill() {},
  }),
  mcp: async (app) => {
    const session = new McpSession(launchEntry(app, '.mcp.json'), app);
    try {
      await session.start();
    } catch (err) {
      session.kill();
      throw err;
    }
    return {
      info: () => session.call('info'),
      check: () => session.call('check'),
      explain: (code) => session.call('explain', { code }),
      close: () => session.close(),
      kill: () => session.kill(),
    };
  },
};

// ---------------------------------------------------------------------------
// The app's files
// ---------------------------------------------------------------------------

const PAGE = 'admin/src/home/app.tsx';
const SERVER = 'src/main.rs';

const at = (app, rel) => path.join(app, ...rel.split('/'));
const read = (app, rel) => readFileSync(at(app, rel), 'utf8');

/** The agent's edit tool: each `from` must be there once. */
function edit(app, rel, ...changes) {
  let text = read(app, rel);
  for (const [from, to] of changes) {
    assert.equal(text.split(from).length, 2, `${rel} holds ${JSON.stringify(from)} once`);
    text = text.replace(from, () => to);
  }
  writeFileSync(at(app, rel), text);
}

/** `<file>:<line>:<column>` of `needle` in a file of the app, where it stands once. */
function place(app, rel, needle, inNeedle = '') {
  const text = read(app, rel);
  assert.equal(text.split(needle).length, 2, `${rel} holds ${JSON.stringify(needle)} once`);
  const before = text.slice(0, text.indexOf(needle) + needle.indexOf(inNeedle)).split('\n');
  return `${rel}:${before.length}:${before.at(-1).length + 1}`;
}

/** The page as the agent first writes it, with loop (a)'s four mistakes. */
const FIRST_PAGE = `import { h, Fragment, mount, activateIslands, createSignal } from '@getforma/core';

type Task = { id: number; title: string; done: boolean };
type TaskListProps = { tasks: Task[]; doneCount: number };
type HomeProps = { tasks: Task[]; done_count: number };

function TaskList(props: TaskListProps) {
  const [count, setCount] = createSignal(props.doneCount);
  return (
    <section aria-label="Tasks">
      <p>Done: {count()}</p>
      <p>Left: {props.tasks.length - props.doneCount}</p>
      <ul>{props.tasks.map((task) => <li>{task.title}</li>)}</ul>
      <button onClick={() => setCount(count() + 1)}>One more done</button>
    </section>
  );
}

function Home(props: HomeProps) {
  return (
    <main class="page">
      <h1>Tasks</h1>
      <TaskList tasks={props.tasks} doneCount={props.done_count} />
      <p><a href="/about">About this app</a></p>
    </main>
  );
}

await activateIslands({ TaskList });
mount(() => Home({ tasks: [], done_count: 0 }), '#app');
`;

/** The server side of it: the struct the page binds, and the handler that fills it. */
const FIRST_SERVER = [
  [
    'struct HomeProps {\n    count: u32,\n}',
    'struct Task {\n    id: u32,\n    title: String,\n    done: bool,\n}\n#[derive(PageProps)]\nstruct HomeProps {\n    tasks: Vec<Task>,\n    done_count: u32,\n    left: u32,\n}',
  ],
  ['home.render(&HomeProps { count: 7 }, &ctx)', 'home.render(&home_props(), &ctx)'],
  [
    'async fn favicon() -> StatusCode {',
    [
      'fn home_props() -> HomeProps {',
      '    let tasks = vec![',
      '        Task { id: 1, title: "Read AGENTS.md".to_string(), done: true },',
      '        Task { id: 2, title: "Run forma verify full".to_string(), done: false },',
      '    ];',
      '    let done_count = tasks.iter().filter(|task| task.done).count() as u32;',
      '    HomeProps { left: tasks.len() as u32 - done_count, done_count, tasks }',
      '}',
      '',
      'async fn favicon() -> StatusCode {',
    ].join('\n'),
  ],
];

// ---------------------------------------------------------------------------
// What the answers say
// ---------------------------------------------------------------------------

const FIX_THEN_CHECK = 'Fix each finding at its file:line, then run forma check again';
const ONE_AT_A_TIME =
  'Findings can arrive one at a time: a refusal such as a props-type BUILD-610 hides the later findings of its page until it is fixed, so run forma check again after each fix';
const VERIFY_NEXT = 'forma verify full';

const findings = (answer) => answer.diagnostics.map((d) => `${d.file}:${d.line}:${d.column} ${d.code}`);
const finding = (answer, code) => answer.diagnostics.find((d) => d.code === code);

/** A check with findings: exactly these, exit 2, and the line that says what to do next. */
function assertFindings({ exit, answer }, expected) {
  assert.deepEqual(findings(answer), expected);
  assert.deepEqual(
    { exit, schema: answer.schema, ok: answer.ok, done: answer.done, next: answer.next },
    { exit: 2, schema: 'forma-check/1', ok: false, done: false, next: [FIX_THEN_CHECK, ONE_AT_A_TIME] },
  );
}

/** A clean check: exit 0, and still not done. */
function assertClean({ exit, answer }) {
  assert.deepEqual(findings(answer), []);
  assert.deepEqual(
    { exit, ok: answer.ok, done: answer.done, next: answer.next[0], layers: answer.layers },
    { exit: 0, ok: true, done: false, next: VERIFY_NEXT, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } },
  );
}

// ---------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------

/** The agent's session in `app`, with `doorName` for info, check and explain. The answers it read, in order. */
async function playSession(app, doorName, verify) {
  log(`agent-e2e: the session through the ${doorName} door`);
  const door = await DOORS[doorName](app);
  const heard = [];
  const ask = async (what, ...args) => {
    const said = await door[what](...args);
    heard.push([what, ...args, said]);
    return said;
  };
  const run = (name, fn) => step(`${doorName}: ${name}`, fn);
  const explain = async (code, pattern) => {
    const { exit, answer } = await ask('explain', code);
    assert.deepEqual({ exit, code: answer.code, schema: answer.schema }, { exit: 0, code, schema: 'forma-explain/1' });
    assert.match(answer.fix, pattern);
    return answer;
  };
  try {
    await run('info: both pages, and the struct the home page binds', async () => {
      const { exit, answer } = await ask('info');
      assert.deepEqual({ exit, mode: answer.mode, match: answer.match }, { exit: 0, mode: 'stack', match: true });
      assert.deepEqual(
        answer.pages.map((p) => [p.name, p.route, p.mode_declared, p.rust_struct.name]),
        [['home', '/', 'ssr', 'HomeProps'], ['about', '/about', 'ssr', 'AboutProps']],
      );
    });

    writeFileSync(at(app, PAGE), FIRST_PAGE);
    edit(app, SERVER, ...FIRST_SERVER);

    await run('check: the value computed in JSX and the signal read once, each in its place', async () => {
      const said = await ask('check');
      assertFindings(said, [`${place(app, PAGE, 'props.tasks.length - ')} BUILD-610`, `${place(app, PAGE, '{count()}', 'count')} CHECK-101`]);
      assert.match(finding(said.answer, 'BUILD-610').message, /computed declared values/);
      assert.match(finding(said.answer, 'BUILD-610').fix, /pass computed values as their own props from the handler/);
      assert.match(finding(said.answer, 'CHECK-101').message, /write \{\(\) => count\(\)\}/);
    });
    await run('explain: what to do about each', async () => {
      await explain('BUILD-610', /pass computed values as their own props from the handler/);
      await explain('CHECK-101', /\{\(\) => count\(\)\} for a child/);
    });
    edit(
      app,
      PAGE,
      ['{count()}', '{() => count()}'],
      ['{props.tasks.length - props.doneCount}', '{props.left}'],
      ['doneCount: number };', 'doneCount: number; left: number };'],
      ['done_count: number };', 'done_count: number; left: number };'],
      ['doneCount={props.done_count} />', 'doneCount={props.done_count} left={props.left} />'],
      ['done_count: 0 }', 'done_count: 0, left: 0 }'],
    );

    await run('check: the .map, which the refusal above hid', async () => {
      const said = await ask('check');
      // Loop (a) names BUILD-701 here. Seen with compiler 3.2.0: BUILD-610,
      // for a .map over a page prop, as here, and over a module-level array.
      assertFindings(said, [`${place(app, PAGE, 'props.tasks.map')} BUILD-610`]);
      assert.match(finding(said.answer, 'BUILD-610').message, /unsupported native binding expression CallExpression/);
    });
    await run('explain BUILD-701, which AGENTS.md names for .map: createList', async () => {
      assert.match(read(app, 'AGENTS.md'), /never `\.map\(\)` in JSX \(BUILD-701\)/);
      const answer = await explain('BUILD-701', /Render rows with createList\(source, keyFn/);
      assert.match(answer.examples.fail.excerpt, /items\.map\(/);
      assert.match(answer.examples.pass.excerpt, /createList\(rows, /);
    });
    edit(
      app,
      PAGE,
      ['{props.tasks.map((task) => <li>{task.title}</li>)}', '{createList(() => props.tasks, (task) => task.id, (task) => (<li>{task.title}</li>) as HTMLElement)}'],
      ['activateIslands, createSignal }', 'activateIslands, createList, createSignal }'],
    );

    await run('check: clean, done:false, and verify full is the next line', async () => assertClean(await ask('check')));

    await run('verify full: BIND-101, with its place in TypeScript and in Rust', () => {
      const { exit, answer } = verify();
      const declared = place(app, PAGE, 'done_count: number; left', 'done_count');
      assert.deepEqual(findings(answer), [`${declared} BIND-101`]);
      const [{ route, prop_path, ts, rust, fix }] = answer.diagnostics;
      assert.deepEqual(
        { route, prop_path, ts: `${ts.file}:${ts.line}:${ts.col}`, rust: `${rust.file}:${rust.line}:${rust.col}` },
        { route: '/', prop_path: 'done_count', ts: declared, rust: place(app, SERVER, 'struct HomeProps {', 'HomeProps') },
      );
      assert.match(fix, /rename when the Rust name differs in casing/);
      assert.deepEqual({ exit, ok: answer.ok, done: answer.done, bind: answer.steps.bind }, { exit: 2, ok: false, done: false, bind: 'failed' });
      assert.match(answer.next[0], /fix it and run forma verify full again/);
    });
    await run('explain BIND-101: the two names differ in casing', () => explain('BIND-101', /use the derive's rename when the Rust name differs in casing/));
    edit(
      app,
      PAGE,
      ['done_count: number; left', 'doneCount: number; left'],
      ['doneCount={props.done_count}', 'doneCount={props.doneCount}'],
      ['done_count: 0, left', 'doneCount: 0, left'],
    );

    await run('check: clean again', async () => assertClean(await ask('check')));
    await run('verify full: exit 0, done', () => {
      const { exit, answer } = verify();
      assert.deepEqual(findings(answer), []);
      assert.deepEqual(
        { exit, ok: answer.ok, done: answer.done, stale: answer.stale, dist_mode: answer.dist_mode, steps: answer.steps },
        { exit: 0, ok: true, done: true, stale: false, dist_mode: 'ssr', steps: { build: 'ok', dist: 'ok', cargo: 'ok', bind: 'ok', pages: 'ok' } },
      );
    });
    await door.close();
  } finally {
    door.kill();
  }
  return heard;
}

// ---------------------------------------------------------------------------
// The apps
// ---------------------------------------------------------------------------

/** A folder with only the packed CLI in it: where `forma new` runs, as `npx -y @getforma/cli@<version>` would. */
function makeHost(dir, tarball) {
  mkdirSync(dir, { recursive: true });
  // Its own package.json keeps npm from installing into an enclosing folder's.
  writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name: 'forma-agent-e2e', private: true }, null, 2)}\n`);
  npm(['install', '--no-audit', '--no-fund', tarball], dir);
}

/** `forma new <name> --template <template> --agents claude`: its answer, asserted. */
function newApp(host, name, template) {
  const bin = path.join('node_modules', '@getforma', 'cli', 'bin', 'forma.js');
  const { exit, answer } = runJson([bin, 'new', name, '--template', template, '--agents', 'claude', '--json'], host);
  assert.equal(exit, 0, JSON.stringify(answer));
  // The two files that have the router: 3.2.1 in place of the starter's 3.2.0 (FORMA-680).
  const router = template === 'minimal' ? [] : ['admin/package.json', 'admin/package-lock.json'];
  assert.deepEqual(
    { dir: answer.dir, files: answer.files, client: answer.client },
    { dir: name, files: ['AGENTS.md', 'CLAUDE.md', '.mcp.json', 'admin/.mcp.json', ...router].map((file) => `${name}/${file}`), client: 'claude' },
  );
  assert.match(answer.steps[0], /approve the project MCP server forma-stack from \.mcp\.json/);
  assert.deepEqual(answer.next, [
    `cd ${name}`,
    'Read AGENTS.md now: the Forma rules for this app',
    `MCP tools arrive in the next session started in ${name}/ (approve forma-stack when asked)`,
    `cd admin && npm ci && npm i -D -E @getforma/cli@${VERSION}`,
    'npx --offline --no-install @getforma/cli verify full',
  ]);
  return { app: path.join(host, name), next: answer.next };
}

/** The next lines' `npm ci && npm i -D -E @getforma/cli@<version>` in admin/, with the packed CLI for the published one. */
function install(app, tarball) {
  const admin = path.join(app, 'admin');
  npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], admin);
  npm(['install', '-D', '-E', '--no-audit', '--no-fund', tarball], admin);
}

/** The tools an MCP client lists through `entry` in `cwd`, and the app they serve. */
async function assertTools(entry, cwd, app) {
  const session = new McpSession(entry, cwd);
  try {
    await session.start();
    assert.deepEqual(await session.tools(), TOOLS);
    const { answer } = await session.call('info');
    assert.equal(realpathSync.native(answer.root), app);
    await session.close();
  } finally {
    session.kill();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.some((arg) => arg !== '--keep')) throw new Error('usage: node scripts/agent-e2e.mjs [--keep]');
  const shared = process.env.FORMA_CLI_E2E_WORK;
  if (shared) mkdirSync(shared, { recursive: true });
  const work = realpathSync.native(shared ? path.resolve(shared) : mkdtempSync(path.join(tmpdir(), 'forma-agent-e2e-')));
  shareCargoTarget(path.join(work, 'cargo-target'));
  const host = path.join(work, 'agent');
  try {
    log(`agent-e2e: packing @getforma/cli ${VERSION}, and making the apps in ${host}`);
    rmSync(host, { recursive: true, force: true });
    const tarball = await step('the CLI packs, and installs in an empty folder', () => {
      const packed = buildAndPack(work);
      makeHost(host, packed);
      return packed;
    });
    const { app, next } = await step('forma new shop: the app, its agent files and its next lines', () => newApp(host, 'shop', 'minimal'));
    await step('AGENTS.md: the rules, and the done command that forma new named last', () => {
      const rules = read(app, 'AGENTS.md');
      assert.match(rules, new RegExp(`^<!-- BEGIN:forma-agent-rules 3\\.2\\.0 cli=${VERSION.replaceAll('.', '\\.')} -->`));
      assert.ok(rules.includes(`Done only when \`${next.at(-1).replace(/ \(.*/, '')}\` exits 0`));
      assert.equal(read(app, 'CLAUDE.md'), '@AGENTS.md\n');
    });
    await step('the next line installs the app and the CLI', () => install(app, tarball));

    const verify = () => forma(app, ['verify', 'full', '--timeout', String(VERIFY_SECONDS)], (VERIFY_SECONDS + 120) * 1000);
    const start = [PAGE, SERVER].map((rel) => [rel, read(app, rel)]);
    const heard = {};
    for (const door of Object.keys(DOORS)) {
      for (const [rel, text] of start) writeFileSync(at(app, rel), text);
      heard[door] = await playSession(app, door, verify);
    }
    await step('both doors gave the same answers', () => {
      // The first info is of two apps: one not built yet, one that the first session built.
      assert.deepEqual(heard.mcp.slice(1), heard.shell.slice(1));
    });

    log('agent-e2e: the tools, through the configs that forma agents writes');
    const apps = { minimal: app };
    for (const template of ['native-router', 'dashboard']) {
      apps[template] = await step(`${template}: forma new, and the install`, () => {
        const made = newApp(host, template, template).app;
        install(made, tarball);
        return made;
      });
    }
    for (const [template, root] of Object.entries(apps)) {
      await step(`${template}: .mcp.json at the app root`, () => assertTools(launchEntry(root, '.mcp.json'), root, root));
      await step(`${template}: .mcp.json in admin/`, () => assertTools(launchEntry(root, 'admin/.mcp.json'), path.join(root, 'admin'), root));
      for (const client of ['vscode', 'cursor']) {
        await step(`${template}: forma agents --client ${client}`, async () => {
          const { exit, answer } = forma(root, ['agents', '--client', client]);
          assert.equal(exit, 0, JSON.stringify(answer));
          const rel = answer.files.at(-1).path;
          const entry = launchEntry(root, rel);
          assert.equal(entry.type, 'stdio');
          // cursor's path is absolute once the editor fills the folder in, so the server may start anywhere.
          const args = entry.args.map((arg) => arg.replace('${workspaceFolder}', () => root));
          await assertTools({ ...entry, args }, client === 'cursor' ? work : root, root);
        });
      }
    }
  } finally {
    if (argv.includes('--keep') || shared) log(`agent-e2e: the apps are in ${host}`);
    else rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  log('agent-e2e: PASS');
}

main().catch((err) => {
  process.stderr.write(`agent-e2e: FAIL: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
