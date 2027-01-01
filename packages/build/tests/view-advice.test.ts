/**
 * FORMA-665: in the view of a catalog's component, `BUILD-615` and `BUILD-610` name only what such a view may use. What
 * the message says is written here word for word into the component of the guide, and then it builds.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { build as bundle } from 'esbuild';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { application } from './helpers/application';
import { installA2ui } from './helpers/a2ui';
import { build } from './helpers/named-build';

let installed = '';
beforeAll(async () => { installed = realpathSync(mkdtempSync(join(tmpdir(), 'forma-view-advice-'))); await installA2ui(installed); }, 60_000);
afterAll(() => rmSync(installed, { recursive: true, force: true }));

const GUIDE = resolve(__dirname, '../../../e2e/agent-ui/guides/components/src/catalogs/club');
const CATALOG = 'src/club/catalog.ts', VIEW = 'src/club/Goal.tsx';

/** The component of the guide on components, with an optional text and the line of a view that shows it. `plain` has no `derive` yet. */
function club(line: string, plain = false) {
  const app = application();
  cpSync(installed, app.at('node_modules/@getforma/a2ui'), { recursive: true });
  const edit = (file: string, from: string | RegExp, to: string): void => {
    const text = readFileSync(app.at(file), 'utf8').replaceAll('\r\n', '\n');
    expect(text.split(from), String(from)).toHaveLength(2);
    writeFileSync(app.at(file), text.replace(from, () => to));
  };
  for (const [file, name] of [[CATALOG, 'catalog.ts'], [VIEW, 'Goal.tsx']] as const) app.write(file, readFileSync(join(GUIDE, name), 'utf8').replaceAll('\r\n', '\n'));
  edit(CATALOG, '    note: [', "    thanks: [optional(string), 'A line of thanks.'],\n    givers: [optional(rows('id', { id: [string, 'The id.'], name: [string, 'The name.'], word: [optional(string), 'A word.'] })), 'Who gave.'],\n    note: [");
  edit(CATALOG, 'optional, string', 'optional, rows, string');
  edit(VIEW, '{ createShow, h }', '{ createList, createShow, h }');
  edit(VIEW, '      {props.note}\n', `      ${line}\n`);
  if (plain) {
    edit(CATALOG, "  derive: { step: when('unit', { euros: 5, hours: 1 }), filled: inPage(0) },\n", '');
    edit(VIEW, /export const derive: GoalDerive = \{\n.*\n\};\n/, '');
    edit(VIEW, '      <progress class="goal-bar" max="100" value={() => props.filled} aria-label={() => props.label} />\n', '');
    edit(VIEW, 'step={() => props.step} ', '');
  }
  const compiled = (outputDir = app.dist) => build({ ssr: true, outputDir, catalogs: [app.at(CATALOG)], entryPoints: [], routes: {} });
  const refusal = () => compiled().then(() => undefined, (error: Error & { diagnostics?: { code: string; message: string; fix: string }[] }) => error.diagnostics?.[0]);
  /** Writes each line that the fix gives where it says. */
  const follow = (fix: string): string => {
    const [, declared, worked] = /give Goal `derive: \{ (.+?) \}`.*?In Goal\.tsx, write `export const derive: GoalDerive = \{ (.+) \};`/.exec(fix) ?? [];
    const [, now, written] = /Then write `(.+?)` here in place of `(.+)`\./.exec(fix) ?? [];
    expect([declared, worked, now, written]).not.toContain(undefined);
    if (plain) {
      edit(CATALOG, '  },\n});\n\nexport default', `  },\n  derive: { ${declared} },\n});\n\nexport default`);
      writeFileSync(app.at(VIEW), `${readFileSync(app.at(VIEW), 'utf8')}export const derive: GoalDerive = { ${worked} };\n`);
    } else {
      edit(CATALOG, 'filled: inPage(0) }', `filled: inPage(0), ${declared} }`);
      edit(VIEW, '/ target),\n};', `/ target),\n  ${worked},\n};`);
    }
    edit(VIEW, line, line.replace(written!, () => now!));
    return now!.slice('props.'.length);
  };
  return { ...app, compiled, refusal, follow };
}

/** The function that the view exports under `derive`, as the page runs it. */
async function derived(app: { at(file: string): string }, name: string): Promise<(props: object) => unknown> {
  await bundle({ entryPoints: [app.at(VIEW)], outfile: app.at('view.mjs'), bundle: true, format: 'esm', jsx: 'transform', jsxFactory: 'h', logLevel: 'silent' });
  return ((await import(app.at('view.mjs'))) as { derive: Record<string, (props: object) => unknown> }).derive[name]!;
}

it('the optional text of the guide: the message of BUILD-615 gives the lines for a yes or no under `derive`, and with them it builds', async () => {
  const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const plain of [false, true]) {
    const app = club('{createShow(() => props.thanks, () => <p class="goal-thanks">{() => props.thanks}</p> as HTMLElement)}', plain);
    const found = await app.refusal();
    expect(found).toMatchObject({ code: 'BUILD-615', message: expect.stringMatching(/condition `\(\) => props\.thanks` is not boolean-typed: the server would pick the branch by truthiness, which the page only imitates$/) });
    expect(found!.fix).toBe(`The server draws a view from its settings and runs none of its script, so a view works nothing out. What is worked out is a value under \`derive\`. In ${app.at(CATALOG)}, give Goal \`derive: { hasThanks: inPage(false) }\`, with inPage of '@getforma/a2ui/define'. `
      + "In Goal.tsx, write `export const derive: GoalDerive = { hasThanks: ({ thanks }) => !!thanks };`, with GoalDerive of './generated/types'. Where there is a `derive` already, add the value to it. Then write `props.hasThanks` here in place of `props.thanks`. "
      + `Or mark the component browserOnly in ${app.at(CATALOG)}, and let its file export a ComponentImplementation: the server then leaves it to the page.`);
    // The compiler's own line, which it prints as it goes, is for a page.
    expect(said.mock.calls.flat().join('\n')).not.toMatch(/BUILD-615|compare explicitly/);
    expect(app.follow(found!.fix)).toBe('hasThanks');
    const { manifest } = await app.compiled();
    expect(Object.values(manifest.catalogs!).map(({ views }) => Object.keys(views))[0]).toEqual(['Goal']);
    expect(readFileSync(app.at('src/club/generated/types.ts'), 'utf8')).toContain('  hasThanks: boolean;');
    const has = await derived(app, 'hasThanks');
    expect([has({ thanks: 'Thank you.' }), has({ thanks: '' }), has({})]).toEqual([true, false, false]);
  }
}, 60_000);

it('whatever else a view works out from its settings: the lines of the message build, and the value is the one that was written', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const props = { raised: 1250, target: 5000, give: true, thanks: 'Thank you.', label: 'A new roof', unit: 'euros', givers: [{}, {}] };
  const cases: [line: string, code: string, first: string, value: unknown][] = [
    ['{createShow(props.thanks, () => <b>x</b> as HTMLElement)}', 'BUILD-615', 'false', true],
    ['<p>{() => (props.thanks ? "yes" : "no")}</p>', 'BUILD-615', 'false', true],
    ["{createShow(() => props.thanks !== '', () => <b>x</b> as HTMLElement)}", 'BUILD-610', 'false', true],
    ['{createShow(() => !!props.thanks && !props.give, () => <b>x</b> as HTMLElement)}', 'BUILD-610', 'false', false],
    ['<p hidden={() => !props.give}>x</p>', 'BUILD-610', 'false', false],
    ['<p>{() => `${props.raised} euros`}</p>', 'BUILD-610', "''", '1250 euros'],
    ['<p>{() => (props.label as string).toUpperCase()}</p>', 'BUILD-610', "''", 'A NEW ROOF'],
    ["<p class={() => props.thanks ? 'a' : 'b'}>x</p>", 'BUILD-610', "''", 'a'],
    ['<progress value={() => Math.min(1, props.raised! / props.target)} />', 'BUILD-610', '0', 0.25],
    ['<p>{() => props.target - 1}</p>', 'BUILD-610', '0', 4999],
    // All of a condition is one yes or no, whatever the code and the part of it that is refused.
    ['{createShow(() => props.thanks && props.give, () => <b>x</b> as HTMLElement)}', 'BUILD-610', 'false', true],
    ["{createShow(() => props.give && props.thanks !== '', () => <b>x</b> as HTMLElement)}", 'BUILD-610', 'false', true],
    ['{createShow(() => props.thanks?.length, () => <b>x</b> as HTMLElement)}', 'BUILD-610', 'false', true],
    ['{createShow(() => (props.thanks ? props.label : props.note), () => <b>x</b> as HTMLElement)}', 'BUILD-610', 'false', true],
    // Of a setting alone the kind is the one that the catalog gives it.
    ['<p>{() => props.label + props.unit}</p>', 'BUILD-610', "''", 'A new roofeuros'],
    ['<p>{() => props.raised + props.target}</p>', 'BUILD-610', '0', 6250],
    ['<p>{() => props.givers.length}</p>', 'BUILD-610', '0', 2],
  ];
  for (const [line, code, first, value] of cases) {
    const app = club(line);
    const found = await app.refusal();
    expect(found?.code, line).toBe(code);
    expect(`${found!.message} ${found!.fix}`, line).not.toMatch(/compare explicitly|handler|literal-default|declared prop,|count\(\)|browserOnly boundary/i);
    expect(found!.fix, line).toContain(`inPage(${first})`);
    const name = app.follow(found!.fix);
    await app.compiled();
    expect((await derived(app, name))(props), line).toBe(value);
  }
}, 120_000);

it('a list in another form than the one of a view: each refusal names that form, and with it the view builds', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const ROW = 'row => (<li>{() => row.name}</li> as HTMLElement)', KEY = 'row => row.id';
  const cases: [list: string, code: string][] = [
    [`createList(props.givers, ${KEY}, ${ROW})`, 'BUILD-610'],
    [`createList(() => props.givers, ${ROW}, ${KEY})`, 'BUILD-612'],
    [`createList(${KEY}, () => props.givers, ${ROW})`, 'BUILD-612'],
    [`createList(() => props.givers, ${ROW})`, 'BUILD-610'],
    [`createList({ each: () => props.givers, key: 'id' }, ${ROW})`, 'BUILD-610'],
    [`createList(() => props.givers, 'id', ${ROW})`, 'BUILD-612'],
    [`createList(() => props.givers ?? [], ${KEY}, ${ROW})`, 'BUILD-610'],
    [`createList(() => props.givers.filter(row => row.word), ${KEY}, ${ROW})`, 'BUILD-610'],
    [`createList(() => props.givers, ${KEY}, ({ name }) => (<li>{() => name}</li> as HTMLElement))`, 'BUILD-610'],
    ['props.givers.map(row => <li>{() => row.name}</li>)', 'BUILD-610'],
    ['() => props.givers.map(row => <li>{() => row.name}</li>)', 'BUILD-610'],
  ];
  for (const [list, code] of cases) {
    const app = club(`{${list}}`);
    const found = await app.refusal();
    expect(found?.code, list).toBe(code);
    expect(found!.fix, list).toContain(`\`createList(() => props.givers, ${KEY}, ${ROW})\``);
    expect(`${found!.message} ${found!.fix}`, list).not.toMatch(/inPage\(''\)|declared prop,|browserOnly boundary/);
    const [, form] = /has one form: `(.+?)`, with createList/.exec(found!.fix)!;
    writeFileSync(app.at(VIEW), readFileSync(app.at(VIEW), 'utf8').replace(list, () => form!));
    const { manifest } = await app.compiled();
    expect(Object.values(manifest.catalogs!)[0]!.views, list).toHaveProperty('Goal');
  }
  // What to leave out of a row, as the message says it.
  const shown = club('{createList(() => props.givers, row => row.id, row => (<li>{createShow(() => row.shown, () => <b>x</b> as HTMLElement)}</li> as HTMLElement))}');
  const text = readFileSync(shown.at(CATALOG), 'utf8');
  writeFileSync(shown.at(CATALOG), text.replace('filled: inPage(0) }', "filled: inPage(0), 'givers.shown': inPage(false) }"));
  writeFileSync(shown.at(VIEW), readFileSync(shown.at(VIEW), 'utf8').replace('/ target),\n};', "/ target),\n  'givers.shown': (_, row) => !!row.word,\n};"));
  await shown.compiled();
}, 120_000);

it('what the settings alone do not give has the same advice with an example, and a page keeps the words it had', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const line of ['{createList(() => props.givers, giver => giver.id, giver => <p>{createShow(() => giver.word, () => <b>x</b> as HTMLElement)}</p>)}', '{() => props.give && <b>x</b>}', '{createShow(() => { return props.thanks; }, () => <b>x</b> as HTMLElement)}', '<p>{() => props.raised > props.target}</p>', "{h('p', null, () => props.raised > props.target)}"]) {
    const found = await club(line).refusal();
    expect(found?.code, line).toMatch(/^BUILD-61[05]$/);
    expect(found!.fix, line).toContain("such as `derive: { total: inPage(0) }`");
    expect(found!.fix, line).toContain("For a row of a list the name has the list before it, as in `'rows.total'`");
    expect(found!.message, line).not.toMatch(/compare explicitly|handler|browserOnly/);
  }
  const app = application();
  app.write('src/home.ts', "import { createShow, h, mount } from '@getforma/core';\nfunction Home(props: { name: string; count: number }) { return h('main', null, createShow(() => props.name, () => h('p', null, 'x'))); }\nmount(() => Home({ name: '', count: 0 }), '#app');\n");
  const config = { ssr: true, entryPoints: [{ entry: app.at('src/home.ts'), outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } }, outputDir: app.dist };
  await expect(build(config)).rejects.toThrow("compare explicitly (count() > 0, name() !== '', item() !== null)");
  app.write('src/home.ts', readFileSync(app.at('src/home.ts'), 'utf8').replace('() => props.name,', "() => props.name !== '',"));
  await expect(build(config)).rejects.toThrow('pass the result as its own declared prop, or move the component behind a registered browserOnly boundary');
}, 60_000);
