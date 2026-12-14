// The MCP tool scaffold (plan §5, step 6.3): forma add's diff, never a write.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS, commandTableProblems, findCommand, SHELL_COMMANDS } from '../src/core/commands.js';
import { ANSWER_CAP, UNTRUSTED_BANNER } from '../src/core/render.js';
import { install, makeStack, tempDir, write } from './fixtures.js';
import { call, connect, textOf } from './mcp-client.js';
import { forma, read, scaffold } from './scaffold-app.js';

type Answer = Record<string, unknown> & { next: string[]; diff: string };
const sc = (result: { structuredContent?: unknown }) => result.structuredContent as Answer;

const PAGE = { kind: 'page', name: 'settings', route: '/settings', props: 'theme:String,count:u32', island: 'Toggle' };
const PAGE_ARGV = ['add', 'page', 'settings', '--route', '/settings', '--props', 'theme:String,count:u32', '--island', 'Toggle'];
const FILES = ['src/main.rs', 'admin/build.ts', 'admin/src/about/app.tsx', 'admin/src/home/app.tsx'];
const ARGUMENTS = 'call scaffold with the arguments its inputSchema in tools/list names';
const APPLY = 'Apply the diff with your own edit tool, then call check';

describe('mcp: scaffold', () => {
  it('asks for both a new page name and a new route when both are taken', async () => {
    const root = scaffold('minimal');
    const client = await connect(root);
    const cli = await forma(root, ['add', 'page', 'about', '--route', '/about', '--json']);
    const tool = await call(client, 'scaffold', { kind: 'page', name: 'about', route: '/about' });
    for (const reply of [JSON.parse(cli.out), sc(tool)]) {
      expect(reply.code).toBe('CLI-018');
      expect.soft(reply.next[0]).toMatch(/name and .*route/i);
      expect.soft(reply.next[0]).not.toContain('--route /about');
    }
  });

  it('does not recommend reusing a route the Rust scan cannot resolve', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    const about = '.route("/about", get(about))';
    expect(main).toContain(about);
    writeFileSync(path.join(root, 'src/main.rs'), 'const HEALTH: &str = "/health";\n' + main.replace(about, about + '\n        .route(HEALTH, get(|| async { "ok" }))'));
    const client = await connect(root);
    const preview = async (name: string, route: string) => {
      const cli = await forma(root, ['add', 'page', name, '--route', route, '--json']);
      const tool = await call(client, 'scaffold', { kind: 'page', name, route });
      return [JSON.parse(cli.out), sc(tool)];
    };
    for (const reply of await preview('about', '/health')) {
      expect(reply.code).toBe('CLI-018');
      expect.soft(reply.next[0]).toMatch(/unused route/i);
      expect.soft(reply.next[0]).not.toContain('--route /health');
    }
    for (const reply of await preview('details', '/details')) {
      expect(reply.ok).toBe(true);
      expect.soft(reply.info.join(' ')).toMatch(/check.*\/details.*route/i);
    }
  });

  it('checks the literal path of Router::route before retrying or adding a page', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    expect(main).toContain('.with_state(state);');
    writeFileSync(path.join(root, 'src/main.rs'), main.replace('.with_state(state);', '.with_state(state);\n    let app = Router::route(app, "/health", get(|| async { "ok" }));'));
    const client = await connect(root);
    for (const name of ['about', 'details']) {
      const cli = await forma(root, ['add', 'page', name, '--route', '/health', '--json']);
      const tool = await call(client, 'scaffold', { kind: 'page', name, route: '/health' });
      for (const reply of [JSON.parse(cli.out), sc(tool)]) {
        expect.soft(reply.ok).toBe(false);
        if (name === 'about') expect.soft(reply.next[0]).toMatch(/unused route/i);
        else expect.soft(reply.message).toContain('already routes /health');
      }
    }
  });

  it('asks callers to check a route before reusing it even without a known conflict', async () => {
    const root = scaffold('minimal');
    const cli = await forma(root, ['add', 'page', 'about', '--route', '/details', '--json']);
    const tool = await call(await connect(root), 'scaffold', { kind: 'page', name: 'about', route: '/details' });
    for (const reply of [JSON.parse(cli.out), sc(tool)]) {
      expect(reply.code).toBe('CLI-018');
      expect.soft(reply.message).toMatch(/check.*route.*unused/i);
      expect.soft(reply.next[0]).not.toContain('--route /details');
    }
  });

  it('directs retries to the conflicting page argument in each interface', async () => {
    const root = scaffold('minimal');
    const client = await connect(root);
    for (const [name, route, conflict] of [
      ['visitors', '/about', 'route'],
      ['home_page', '/visitors', 'name'],
      ['home_page', '/about', 'both'],
    ] as const) {
      const cli = await forma(root, ['add', 'page', name, '--route', route, '--json']);
      const tool = await call(client, 'scaffold', { kind: 'page', name, route });
      for (const [reply, arg] of [[JSON.parse(cli.out), '--route'], [sc(tool), 'route']] as const) {
        expect(reply.kind).toBe('usage');
        const advice = String(reply.message).split('; ').at(-1);
        if (conflict !== 'route') expect.soft(advice).toContain('another page name');
        if (conflict !== 'name') expect.soft(advice).toContain(`set ${arg} to an unused path`);
        expect.soft(advice).not.toContain(' or ');
      }
    }
    const accepted = await call(client, 'scaffold', { kind: 'page', name: 'visitors', route: '/visitors' });
    expect(sc(accepted)).toMatchObject({ ok: true, written: false });
  });

  it.each([
    { field: 'name', args: { ...PAGE, name: 'soirée' }, argv: ['page', 'soirée', '--route', '/settings'] },
    { field: 'route', args: { ...PAGE, route: '/soirée' }, argv: ['page', 'settings', '--route', '/soirée'] },
    { field: 'island', args: { ...PAGE, island: 'Étape' }, argv: ['page', 'settings', '--route', '/settings', '--island', 'Étape'] },
    { field: 'name', args: { kind: 'island', name: 'Étape', page: 'about' }, argv: ['island', 'Étape', '--page', 'about'] },
  ])('explains the ASCII restriction for $args.kind $field in the refusal and the suggested help', async ({ field, args, argv }) => {
    const root = scaffold('minimal');
    const client = await connect(root);
    const cli = await forma(root, ['add', ...argv, '--json']);
    const tool = await call(client, 'scaffold', args);
    expect(cli.exit).toBe(2);
    expect(tool.isError).toBe(true);
    expect(JSON.parse(cli.out).message).toContain('ASCII');
    expect(sc(tool).message).toContain('ASCII');
    const spec = (await client.listTools()).tools.find((t) => t.name === 'scaffold')!;
    expect(spec.inputSchema.properties?.[field]).toMatchObject({ description: expect.stringContaining('ASCII') });
    const help = await forma(root, ['add', '--help']);
    const line = help.out.split('\n').find((s) => field === 'name' ? /page name/i.test(s) : s.trim().startsWith('--' + field + ' '));
    expect(line).toContain('ASCII');
  });

  it('attributes the ASCII and length limits on prop names to the generator', async () => {
    const root = scaffold('minimal');
    const client = await connect(root);
    for (const name of ['prénom', 'a'.repeat(65)]) {
      const props = name + ':String';
      const cli = await forma(root, ['add', 'page', 'guest', '--route', '/guest', '--props', props, '--json']);
      const tool = await call(client, 'scaffold', { kind: 'page', name: 'guest', route: '/guest', props });
      expect(cli.exit).toBe(2);
      expect(tool.isError).toBe(true);
      for (const result of [JSON.parse(cli.out), sc(tool)]) {
        expect(result.message).toMatch(/generator/i);
        expect(result.message).toContain(name === 'prénom' ? 'ASCII' : '64');
      }
    }
  });

  it.each([
    { kind: 'page', args: PAGE, argv: PAGE_ARGV, hoisted: false, npm: 'npm ci' },
    { kind: 'island', args: { kind: 'island', name: 'Clock', page: 'about' }, argv: ['add', 'island', 'Clock', '--page', 'about'], hoisted: true, npm: 'npm install --no-workspaces' },
  ])('repairs missing packages from the shell caller or MCP app root before planning a $kind', async ({ args, argv, hoisted, npm }) => {
    const root = scaffold('minimal');
    const admin = path.join(root, 'admin');
    const child = path.join(admin, 'handbook');
    write(path.join(child, 'package.json'), '{"name":"handbook"}');
    rmSync(path.join(admin, 'node_modules/@getforma/build'), { recursive: true });
    if (hoisted) install(root, { build: '3.2.0' });
    const before = FILES.map((f) => read(root, f));

    for (const [cwd, next] of [[root, `cd admin && ${npm}`], [child, `cd .. && ${npm}`], [admin, npm]] as const) {
      const cli = await forma(cwd, [...argv, '--json']);
      expect(cli.exit).toBe(3);
      expect(JSON.parse(cli.out)).toMatchObject({ code: 'CLI-003', dir: admin, next: [next] });
    }
    const tool = await call(await connect(root), 'scaffold', args);
    expect(sc(tool)).toMatchObject({ code: 'CLI-003', dir: admin, next: [`cd admin && ${npm}`] });
    expect(textOf(tool)).toContain(`next: cd admin && ${npm}`);
    expect(FILES.map((f) => read(root, f))).toEqual(before);
    expect(existsSync(path.join(admin, 'src/settings'))).toBe(false);
  });

  it('gives the diff of a page and of an island, the same as forma add, and writes nothing', async () => {
    for (const template of ['minimal', 'native-router'] as const) {
      const root = scaffold(template);
      const client = await connect(root);
      const before = FILES.map((f) => read(root, f));
      for (const [args, argv, files] of [
        [PAGE, PAGE_ARGV, 3],
        [{ kind: 'island', name: 'Clock', page: 'about' }, ['add', 'island', 'Clock', '--page', 'about'], 1],
      ] as const) {
        const result = await call(client, 'scaffold', args);
        expect(result.isError, textOf(result)).toBeFalsy();
        const s = sc(result);
        expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
        expect(s).toMatchObject({ done: false, next: [APPLY], schema: 'forma-add/1', ok: true, kind: args.kind, name: args.name, written: false, untrusted_fields: ['diff', 'files[].path'] });
        expect(s.files).toHaveLength(files);
        expect(s.diff).toBe(JSON.parse((await forma(root, [...argv, '--json'])).out).diff);
        expect(textOf(result)).toBe(`${UNTRUSTED_BANNER}\n${s.diff}next: ${APPLY}`);
      }
      expect(FILES.map((f) => read(root, f))).toEqual(before);
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
    }
  });

  it('has no write argument, and says that it writes nothing', async () => {
    const root = scaffold('minimal');
    const client = await connect(root);
    const tool = (await client.listTools()).tools.find((t) => t.name === 'scaffold')!;
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual(['island', 'kind', 'layout', 'name', 'page', 'props', 'route']);
    expect(tool.inputSchema.required).toEqual(['kind', 'name']);
    expect(tool.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    expect(tool.description).toContain('It writes nothing: apply the diff with your own edit tool');
    const refused = await call(client, 'scaffold', { ...PAGE, write: true });
    expect(refused.isError).toBe(true);
    expect(sc(refused).message).toContain('unknown argument write');
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it("refuses as forma add does, with the snippet to place by hand", async () => {
    const root = scaffold('native-router');
    const client = await connect(root);
    for (const [args, code, next] of [
      [{ kind: 'island', name: 'Clock', page: 'shell' }, 'CLI-012', 'forma docs recipes/add-layout'],
      [{ ...PAGE, layout: true }, 'CLI-012', 'forma docs recipes/add-layout'],
      [{ ...PAGE, name: 'about' }, 'CLI-018', 'Pick another page name, then call scaffold again'],
      [{ ...PAGE, route: '/about' }, null, ARGUMENTS],
      [{ kind: 'page', name: 'settings' }, null, ARGUMENTS],
      [{ kind: 'island', name: 'clock', page: 'about' }, null, ARGUMENTS],
      [{ kind: 'island', name: 'Clock', page: 'nope' }, null, 'info'],
    ] as const) {
      const result = await call(client, 'scaffold', args);
      expect(result.isError).toBe(true);
      expect(sc(result)).toMatchObject({ schema: 'forma-refusal/1', code, next: [next] });
    }
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('    pages.finalize()', '    let _ = pages.finalize()'));
    const result = await call(client, 'scaffold', PAGE);
    expect(sc(result)).toMatchObject({ code: 'CLI-004', sites: [{ file: 'src/main.rs', anchor: 'pages.finalize()', found: 0 }] });
    expect(sc(result).next).toEqual(['Place the snippet with your own edit tool, then call check']);
    expect(sc(result).snippet).toContain('let settings_page = pages.bind::<SettingsProps>("settings")');
    expect(String(sc(result).snippet).split('\n').length).toBeGreaterThan(5);
    expect(textOf(result)).toContain('\nsnippet:\n// admin/src/settings/app.tsx, a new file:\n');
    expect(textOf(result)).toContain('\n// src/main.rs, before pages.finalize():\n    let settings_page = ');
    // One that is cut cannot be placed.
    const props = Array.from({ length: 64 }, (_, i) => `field${'x'.repeat(50)}${i}:String`).join(',');
    const long = await call(client, 'scaffold', { ...PAGE, props });
    // forma is no command on PATH here: the app's own CLI, in admin/, as the server's instructions name it.
    const whole = `In your shell in admin/, run npx --offline --no-install @getforma/cli add page settings --route /settings --props "${props}" --island Toggle: it prints the whole snippet, to place by hand`;
    expect(sc(long).next).toEqual([whole]);
    expect(textOf(long)).toContain(`\nnext: ${whole}\nsnippet:\n`);
    expect(textOf(long)).toMatch(/\n\(the snippet is cut to \d+ of its \d+ lines\)$/);
    expect(textOf(long).length).toBeLessThanOrEqual(ANSWER_CAP);
  });

  it("speaks of the tool's arguments, and of no flag of the shell", async () => {
    const root = scaffold('minimal');
    const client = await connect(root);
    for (const [args, message] of [
      [{ kind: 'page', name: 'settings' }, 'a page needs route, the path of the page, such as /settings'],
      [{ ...PAGE, page: 'home' }, 'page is for an island; a page names its island with island'],
      [{ kind: 'island', name: 'Clock' }, 'an island needs page, the page it goes in, such as home (info lists them)'],
      [{ kind: 'island', name: 'Clock', page: 'about', route: '/x' }, 'route is for a page; an island takes page only'],
      [{ ...PAGE, route: 'x' }, 'route must be a path such as /settings: segments of letters, digits, ".", "_", "~" and "-", no parameters, no trailing slash, not "/"'],
      [{ ...PAGE, island: 'toggle' }, 'island must be a PascalCase component name such as Toggle'],
      [{ ...PAGE, island: 'Settings' }, "island Settings has the page component's own name; pick another"],
      [{ ...PAGE, props: 'a:int' }, 'props: a has type int; use one of String, string, bool, boolean, number, f64, f32, i8, i16, i32, i64, isize, u8, u16, u32, u64, usize'],
      [{ ...PAGE, props: 'userName:String,user_name:u32' }, 'props: user_name: fields "userName" and "user_name" both become Rust field user_name'],
      [{ ...PAGE, route: '/about' }, 'src/main.rs already routes /about; set route to an unused path'],
    ] as const) {
      const result = await call(client, 'scaffold', args);
      expect(sc(result)).toMatchObject({ code: null, kind: 'usage', message, next: [ARGUMENTS] });
    }
    // An argument that says no is none.
    expect((await call(client, 'scaffold', { kind: 'island', name: 'Clock', page: 'about', layout: false })).isError).toBeFalsy();
    const main = read(root, 'src/main.rs');
    writeFileSync(path.join(root, 'src/main.rs'), main.replace('struct AppState {', '// \u202e\nstruct AppState {'));
    expect(sc(await call(client, 'scaffold', PAGE)).info).toEqual(["the diff shows 1 character of the project's lines by name, as <U+XXXX>; leave those as they are in the file"]);
    // A diff that is cut cannot be applied.
    writeFileSync(path.join(root, 'src/main.rs'), main.replace('struct AppState {', `// ${'x'.repeat(20_000)}\nstruct AppState {`));
    const cut = sc(await call(client, 'scaffold', PAGE));
    expect(cut.info).toEqual([expect.stringMatching(/^the diff is cut to .* so it cannot be applied; the next command writes all of it$/)]);
    expect(cut.next).toEqual(['cd admin && npx --offline --no-install @getforma/cli add page settings --route /settings --props "theme:String,count:u32" --island Toggle --write']);
  });

  it.each(['x', '$'])('budgets the complete clipped answer with long %s prop names', async (fill) => {
    const root = scaffold('minimal');
    const props = Array.from({ length: 64 }, (_, i) => `field${fill.repeat(50)}n${i}:String`).join(',');
    const result = await call(await connect(root), 'scaffold', { ...PAGE, props });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(sc(result)).length).toBeLessThanOrEqual(ANSWER_CAP);
    expect(textOf(result).length).toBeLessThanOrEqual(ANSWER_CAP);
    const quotedProps = fill === '$' ? `'${props}'` : `"${props}"`;
    expect(sc(result).next).toEqual([`cd admin && npx --offline --no-install @getforma/cli add page settings --route /settings --props ${quotedProps} --island Toggle --write`]);
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('answers CLI-005 under --docs-only, with the shell line that does its work', async () => {
    const result = await call(await connect(makeStack(tempDir()), undefined, { docsOnly: true }), 'scaffold', PAGE);
    expect(sc(result)).toMatchObject({ code: 'CLI-005', next: ['npx --offline --no-install @getforma/cli add --help'] });
  });

  it('serves the app at its root, not one around it', async () => {
    const root = scaffold('minimal');
    const inner = path.join(root, 'inner');
    mkdirSync(inner);
    const result = await call(await connect(inner), 'scaffold', PAGE);
    expect(sc(result)).toMatchObject({ code: 'CLI-003' });
  });

  it('is a tool and no command of the shell door', async () => {
    const spec = COMMANDS.find((c) => c.mcpTool === 'scaffold')!;
    expect(spec.caps).toEqual({ writes: false, execs: false });
    expect(commandTableProblems(COMMANDS)).toEqual([]);
    expect(findCommand('scaffold')).toBeUndefined();
    expect(SHELL_COMMANDS.map((c) => c.name)).not.toContain('scaffold');
    const text = await forma(scaffold('minimal'), ['scaffold']);
    expect(text).toMatchObject({ exit: 2, err: 'forma: unknown command scaffold\nnext: forma --help\n' });
    expect((await forma(tempDir(), ['--help'])).out).not.toContain('scaffold');
  });
});
