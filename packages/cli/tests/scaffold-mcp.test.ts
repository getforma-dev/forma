// The MCP tool scaffold (plan §5, step 6.3): forma add's diff, never a write.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMANDS, commandTableProblems, findCommand, SHELL_COMMANDS } from '../src/core/commands.js';
import { UNTRUSTED_BANNER } from '../src/core/render.js';
import { makeStack, tempDir } from './fixtures.js';
import { call, connect, textOf } from './mcp-client.js';
import { forma, read, scaffold } from './scaffold-app.js';

type Answer = Record<string, unknown> & { next: string[]; diff: string };
const sc = (result: { structuredContent?: unknown }) => result.structuredContent as Answer;

const PAGE = { kind: 'page', name: 'settings', route: '/settings', props: 'theme:String,count:u32', island: 'Toggle' };
const PAGE_ARGV = ['add', 'page', 'settings', '--route', '/settings', '--props', 'theme:String,count:u32', '--island', 'Toggle'];
const FILES = ['src/main.rs', 'admin/build.ts', 'admin/src/about/app.tsx', 'admin/src/home/app.tsx'];
const APPLY = 'Apply the diff with your own edit tool, then call check';

describe('mcp: scaffold', () => {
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
      [{ ...PAGE, name: 'about' }, 'CLI-018', 'Pick another page name: forma add page <name> --route /settings'],
      [{ ...PAGE, route: '/about' }, null, 'forma add --help'],
      [{ kind: 'page', name: 'settings' }, null, 'forma add --help'],
      [{ kind: 'island', name: 'clock', page: 'about' }, null, 'forma add --help'],
    ] as const) {
      const result = await call(client, 'scaffold', args);
      expect(result.isError).toBe(true);
      expect(sc(result)).toMatchObject({ schema: 'forma-refusal/1', code, next: [next] });
    }
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('    pages.finalize()', '    let _ = pages.finalize()'));
    const result = await call(client, 'scaffold', PAGE);
    expect(sc(result)).toMatchObject({ code: 'CLI-004', sites: [{ file: 'src/main.rs', anchor: 'pages.finalize()', found: 0 }] });
    expect(sc(result).snippet).toContain('let settings_page = pages.bind::<SettingsProps>("settings")');
    expect(String(sc(result).snippet).split('\n').length).toBeGreaterThan(5);
    expect(textOf(result)).toContain('\nsnippet:\n// src/main.rs, before pages.finalize():\n    let settings_page = ');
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
