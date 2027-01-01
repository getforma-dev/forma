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
import { watching } from './helpers/watch';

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
  const refusal = () => compiled().then(() => undefined, (error: Error & { diagnostics?: { code: string; file: string; line: number; message: string; fix: string }[] }) => error.diagnostics?.[0]);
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

const CREATE = "import { createList, createShow, h } from '@getforma/core';\n";
/** The guide's component, whose view hands `given` to a Box that stands in `file`, in the view's own file where none is named. */
function boxed(box: string, given: string, file?: string) {
  const app = club(`<Box ${given} />`);
  const text = readFileSync(app.at(VIEW), 'utf8');
  writeFileSync(app.at(VIEW), file === undefined ? text + box : `import { Box } from '${file}';\n${text}`);
  const at = file === undefined ? VIEW : `${join('src/club', file)}.tsx`.replaceAll('\\', '/');
  if (file !== undefined) app.write(at, CREATE + box);
  const edit = (path: string, from: string, to: string): void => {
    const before = readFileSync(app.at(path), 'utf8');
    expect(before.split(from), from).toHaveLength(2);
    writeFileSync(app.at(path), before.replace(from, () => to));
  };
  return { ...app, box: at, edit };
}

it('what a view draws with a function of its own, in any file: the refusal keeps its code and its line, the component gets the value, and with it the view builds', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const cases: [box: string, given: string, code: string, refused: string][] = [
    ['export function Box(props: { n: number }) { return <p>{() => props.n * 2}</p>; }\n', 'n={() => props.raised}', 'BUILD-610', 'props.n * 2'],
    ['export function Box(props: { n: string }) { return <p>{createShow(() => props.n, () => <b>x</b> as HTMLElement)}</p>; }\n', 'n={() => props.label}', 'BUILD-615', 'props.n'],
    // Its settings have the names of the component's, and they are still its own.
    ['export const Box = (props: { raised: number }) => <p>{() => props.raised * 2}</p>;\n', 'raised={() => props.target}', 'BUILD-610', 'props.raised * 2'],
  ];
  for (const file of ['../shared/Box', './parts/Box', './Box', undefined]) for (const [box, given, code, refused] of cases) {
    const which = `${file} ${refused}`, app = boxed(box, given, file);
    const found = await app.refusal();
    expect(found, which).toMatchObject({ code, file: realpathSync(app.at(app.box)) });
    const lines = readFileSync(app.at(app.box), 'utf8').split('\n');
    expect(found!.line, which).toBe(lines.findIndex(line => line.includes(box.trim())) + 1);
    // Nothing that the catalog does not have.
    expect(found!.fix, which).not.toMatch(/give Box|BoxDerive|here in place of/);
    expect(found!.fix, which).toContain(`In ${app.at(CATALOG)}, give Goal such as \`derive: { total: inPage(0) }\``);
    expect(found!.fix, which).toContain(`In Goal.tsx, write such as \`export const derive: GoalDerive = { total: ({ price, count }) => price * count };\``);
    expect(found!.fix, which).toContain(`Then the view reads \`() => props.total\`, and hands it to what ${file === undefined ? 'Box' : 'Box.tsx'} draws, as in \`total={() => props.total}\`, which reads it in the same way.`);
    app.edit(CATALOG, 'filled: inPage(0) }', `filled: inPage(0), total: inPage(${code === 'BUILD-615' ? 'false' : '0'}) }`);
    app.edit(VIEW, '/ target),\n};', `/ target),\n  total: ({ label, raised = 0 }) => ${code === 'BUILD-615' ? '!!label' : 'raised * 2'},\n};`);
    app.edit(VIEW, `<Box ${given} />`, '<Box total={() => props.total} />');
    app.edit(app.box, refused, 'props.total');
    const { manifest } = await app.compiled();
    expect(Object.values(manifest.catalogs!)[0]!.views, which).toHaveProperty('Goal');
  }
  // A list there has the same form, and what its rows work out is the component's too.
  const list = boxed('export function Box(props: { all: any[] }) { return <ul>{createList(props.all, row => row.id, row => (<li>{() => row.name}</li> as HTMLElement))}</ul>; }\n', 'all={() => props.givers}', '../shared/Box');
  const found = await list.refusal();
  expect(found?.code).toBe('BUILD-616');
  expect(found!.fix).toContain('createList(() => props.all, row => row.id,');
  expect(found!.fix).toContain("`rows('id', { ... })` and that the view of Goal hands on.");
  expect(found!.fix).toContain("under `derive` of Goal, as `'rows.shown': inPage(false)`, with the name of that setting before the dot,");
  // Two views that draw with one function: each refusal is for one component.
  const two = club('');
  two.write('src/shared/Line.ts', `${CREATE}export function Line(props: { n: number }) { return h('p', null, () => props.n * 2); }\n`);
  two.write(CATALOG, "import { defineCatalog, defineComponent, number } from '@getforma/a2ui/define';\nconst one = (description: string) => defineComponent({ description, props: { n: [number, 'A number.'] } });\nexport default defineCatalog({ catalogId: 'https://example.com/catalogs/club/v1/catalog.json', title: 'Club', description: 'Two.', components: { Goal: one('The first.'), Sum: one('The second.') } });\n");
  two.write(VIEW, `${CREATE}import { Line } from '../shared/Line';\nexport function Goal(props: { n: number }) { return <div><Line n={() => props.n} /></div>; }\n`);
  two.write('src/club/Sum.ts', `${CREATE}import { Line } from '../shared/Line';\nexport function Sum(props: { n: number }) { return h('div', null, Line({ n: () => props.n })); }\n`);
  const both = await two.compiled().then(() => [], (error: { diagnostics: { file: string; fix: string }[] }) => error.diagnostics);
  expect(both.map(({ file }) => file)).toEqual([realpathSync(two.at('src/shared/Line.ts')), realpathSync(two.at('src/shared/Line.ts'))]);
  expect(both.map(({ fix }) => /give (\w+) .*? In (\S+), write .*? with (\w+) of .*? as in `(.+?)`,/.exec(fix)?.slice(1))).toEqual([['Goal', 'Goal.tsx', 'GoalDerive', 'total={() => props.total}'], ['Sum', 'Sum.ts', 'SumDerive', 'total: () => props.total']]);
  // A watcher that starts with such a refusal prints it and goes on.
  rmSync(two.at(VIEW));
  two.write('src/club/Goal.ts', readFileSync(two.at('src/club/Sum.ts'), 'utf8').replace('Sum', 'Goal'));
  await watching({ ssr: true, outputDir: two.dist, catalogs: [two.at(CATALOG)], entryPoints: [], routes: {} }, watcher =>
    vi.waitFor(() => expect(watcher.output()).toMatch(/Line\.ts:2:\d+ {2}BUILD-610 [^]*give Goal such as[^]*give Sum such as[^]*The server has no views of/), { timeout: 10_000, interval: 50 }));
  // The component's own function may have another name.
  const named = club('<p>{() => props.target * 2}</p>');
  writeFileSync(named.at(VIEW), `${readFileSync(named.at(VIEW), 'utf8').replace('export function Goal', 'function View')}export { View as Goal };\n`);
  expect((await named.refusal())!.fix).toContain('`derive: { targetValue: inPage(0) }`');
  // There a helper in the same file is taken for the component, and a setting of its own still gets no lines.
  writeFileSync(named.at(VIEW), `${readFileSync(named.at(VIEW), 'utf8').replace('<p>{() => props.target * 2}</p>', '<Box n={() => props.raised} />')}export function Box(props: { n: number }) { return <p>{() => props.n * 2}</p>; }\n`);
  expect((await named.refusal())!.fix).toContain('such as `derive: { total: inPage(0) }`');
}, 120_000);

it('two refused expressions that begin with the same setting get two names, and each value is the one that was written', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const conditions = ['props.raised! > 100', 'props.raised! > props.target', 'props.givers', 'props.givers.length'];
  const app = club(conditions.map(condition => `{createShow(() => ${condition}, () => <b>x</b> as HTMLElement)}`).join(''));
  // A setting that is no text, number or yes or no has its name too.
  writeFileSync(app.at(CATALOG), readFileSync(app.at(CATALOG), 'utf8').replace('    note: [', () => "    raisedValue: [optional(rows('id', { id: [string, 'The id.'] })), 'A list.'],\n    note: ["));
  const names: string[] = [];
  for (const condition of conditions) {
    const found = await app.refusal();
    const [, name, body] = /GoalDerive = \{ (\w+): (.+?) \};`/.exec(found!.fix)!;
    expect(found!.fix).toContain(`in place of \`${condition}\`.`);
    names.push(name!);
    const edit = (file: string, from: string, to: string): void => writeFileSync(app.at(file), readFileSync(app.at(file), 'utf8').replace(from, () => to));
    edit(CATALOG, 'filled: inPage(0)', `filled: inPage(0), ${name}: inPage(false)`);
    edit(VIEW, '/ target),\n', `/ target),\n  ${name}: ${body},\n`);
    edit(VIEW, `() => ${condition},`, `() => props.${name},`);
  }
  await app.compiled();
  expect(names).toEqual(['raisedValue2', 'raisedValue3', 'hasGivers', 'hasGivers2']);
  const props = { raised: 500, target: 1000, givers: [] };
  expect(await Promise.all(names.map(async name => (await derived(app, name))(props)))).toEqual([true, false, true, false]);
}, 60_000);
