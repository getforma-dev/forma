// @vitest-environment node
// What an editor says about a declaration, its views and its generated page. The compiler reads the example catalog
// from disk, with one text changed in memory.
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { CONTROLS, edited, REPORTS, slashed, type Edit } from './support.ts';

const PACKAGE = resolve(__dirname, '../..');
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true, types: ['node'],
  jsx: ts.JsxEmit.React, jsxFactory: 'h', jsxFragmentFactory: 'Fragment', typeRoots: [resolve(PACKAGE, '../../node_modules/@types')],
  paths: { '@getforma/a2ui': [join(PACKAGE, 'src/index.ts')], '@getforma/a2ui/define': [join(PACKAGE, 'src/define.ts')] },
};
const ROOTS = ['catalog.ts', 'generated/page.ts', 'SummaryTable.tsx', 'PeriodPicker.tsx'].map(file => join(REPORTS, file));

const sources = new Map<string, ts.SourceFile | undefined>();
let last: ts.Program | undefined;
/** What the compiler says, as `file: message`. The files that no edit touches are read and checked once. */
function said(edits: readonly Edit[] = [], roots = ROOTS): string[] {
  const changed = new Map(edits.map(([file, from, to = '']) => [slashed(join(REPORTS, file)), edited(readFileSync(join(REPORTS, file), 'utf8'), from, to)]));
  const host = ts.createCompilerHost(options, true);
  const { getSourceFile } = host;
  host.getSourceFile = (name, version, ...rest) => {
    const text = changed.get(name);
    if (text !== undefined) return ts.createSourceFile(name, text, version, true);
    if (!sources.has(name)) sources.set(name, getSourceFile.call(host, name, version, ...rest));
    return sources.get(name);
  };
  const program = ts.createProgram(roots, options, host, last);
  last = program;
  return ts.getPreEmitDiagnostics(program).map(({ file, messageText }) => `${file ? slashed(relative(REPORTS, file.fileName)) : ''}: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`);
}

const VIEW = 'SummaryTable.tsx', PICKER = 'PeriodPicker.tsx', CATALOG = 'catalog.ts', TYPES = 'generated/types.ts';

it('the example catalog, its views and its generated page pass the compiler', () => {
  expect(said()).toEqual([]);
}, 60_000);

it('so do the controls, with children in rows, addresses and values of every type', () => {
  const views = ['Entry', 'Question', 'Amount', 'Sections', 'Panels', 'Popup', 'Photo', 'Sheet'].map(name => `${name}.tsx`);
  expect(said([], ['catalog.ts', 'generated/page.ts', ...views].map(file => join(CONTROLS, file)))).toEqual([]);
}, 60_000);

it('each of these mistakes is found in the editor, before anything runs', () => {
  const mistakes: Record<string, readonly [edits: readonly Edit[], says: RegExp]> = {
    'a setting is misspelt in a view': [[[VIEW, 'props.title', 'props.titel']], /^SummaryTable\.tsx: Property 'titel' does not exist on type 'SummaryTableProps'\. Did you mean 'title'\?$/],
    'a field of a row is misspelt in a view': [[[VIEW, 'row.change.percent', 'row.change.precent']], /Property 'precent' does not exist on type .* Did you mean 'percent'\?/],
    'a handler raises what is no action': [[[VIEW, "raise('select')", "raise('selct')"]], /^SummaryTable\.tsx: Argument of type '"selct"' is not assignable to parameter of type '"select"'\.$/],
    'a handler writes the wrong type': [[[VIEW, "set('selected', key)", "set('selected', 4)"]], /Argument of type 'number' is not assignable to parameter of type 'string'/],
    'a handler writes what is not bound': [[[PICKER, "set('chosen',", "set('mode',"]], /Argument of type '"mode"' is not assignable to parameter of type/],
    'a setting has no sentence': [[[CATALOG, "asOf: [optional(bound(dateTime)), 'When the figures were read.']", 'asOf: [optional(bound(dateTime))]']], /^catalog\.ts: .*(Source has 1 element|is not assignable to type 'Field')/],
    'the key of a list is no field': [[[CATALOG, "rows('id'", "rows('key'"]], /^catalog\.ts: Argument of type '"key"' is not assignable to parameter of type '"@index" \| TextFieldOf</],
    'a default is not one of the values': [[[CATALOG, "'plain'), 'plain')", "'plain'), 'level')"]], /^catalog\.ts: Argument of type '"level"' is not assignable to parameter of type '"good" \| "bad" \| "plain"/],
    'a default that a shared type does not have': [[[CATALOG, 'tone: Tone,\n    apply', "tone: optional(Tone, 'level'),\n    apply"]], /^catalog\.ts: Argument of type '"level"' is not assignable to parameter of type '"good" \| "bad" \| "plain"/],
    'a rule names no setting': [[[CATALOG, "keyIn('selected')", "keyIn('selectd')"]], /^catalog\.ts: .*"selectd".* is not assignable to type/],
    'what is missing is no setting': [[[CATALOG, 'inPage(false)', "inPage({ missing: 'serch' })"]], /^catalog\.ts: .*"serch".* is not assignable to type/],
    'the function of an inPage value is misspelt': [[[PICKER, "'periods.hidden': (props, period)", "'periods.hiden': (props: PeriodPickerProps, period: PeriodPickerProps['periods'][number])"]], /'periods\.hiden'' does not exist in type 'PeriodPickerDerive'/],
    'the function of an inPage value gives another type': [[[PICKER, '!period.name.toLowerCase().includes(props.search.toLowerCase())', 'period.name']], /Type 'string' is not assignable to type 'boolean'/],
    // After the files are generated again, which is what a build does on each save.
    'a setting is renamed in the declaration only': [[[TYPES, "  title?: string;", '  heading?: string;']], /^SummaryTable\.tsx: Property 'title' does not exist on type 'SummaryTableProps'/],
    'a handler writes a setting that is no longer bound': [[[TYPES, 'asOf: string; selected: string }', 'asOf: string }']], /^SummaryTable\.tsx: Argument of type '"selected"' is not assignable to parameter of type/],
    'a value is no longer one of a choice': [[[TYPES, "  mode: 'one' | 'several';", "  mode: 'single' | 'several';"]], /^(PeriodPicker\.tsx|generated\/page\.ts): This comparison appears to be unintentional/],
    'a view is of another component': [[['generated/page.ts', 'draw: SummaryTable,', 'draw: PeriodPicker,']], /^generated\/page\.ts: Type '\(props: PeriodPickerProps\) => .*' is not assignable to type '\(props: SummaryTableProps\)/],
  };
  for (const [name, [edits, says]] of Object.entries(mistakes)) {
    const found = said(edits);
    expect(found.some(each => says.test(each)), `${name}: ${found.join('\n') || 'accepted'}`).toBe(true);
  }
}, 120_000);

it('the vocabulary takes what it should', () => {
  const good: readonly Edit[][] = [
    [[CATALOG, "optional(choice('one', 'several'), 'one')", "optional(choice('one', 'several'))"]],
    [[CATALOG, "rows('id'", "rows('@index'"]],
    [[CATALOG, 'tone: Tone,\n    apply', "tone: optional(Tone, 'plain'),\n    apply"]],
    [[CATALOG, "keyIn('selected')", "keyIn('asOf')"]],
    [[CATALOG, 'bound(listOf(string))', 'bound(string)']],
  ];
  for (const edits of good) expect(said(edits, [join(REPORTS, CATALOG)]), edits.join()).toEqual([]);
}, 60_000);

it('an example written in the generated types is what an agent sends', () => {
  const component = `import type { SummaryTableComponent } from './generated/types';\nexport const table: SummaryTableComponent = `;
  const lines = {
    good: '{ id: "t", component: "SummaryTable", title: { "@path": "/title" }, rows: [{ id: "a", label: "A", total: 1 }] };',
    'no title': '{ id: "t", component: "SummaryTable", rows: [] };',
    'another word': '{ id: "t", component: "SummaryTable", title: "T", rows: [{ id: "a", label: "A", total: 1, tone: "great" }] };',
  };
  // The first line of the view, so the text stands in a file of the example.
  const first = "import { createList, h } from '@getforma/core';";
  const verdict = (line: string): string[] => said([[VIEW, first, `${first}\n${component}${line}`]], [join(REPORTS, VIEW)]);
  expect(verdict(lines.good)).toEqual([]);
  expect(verdict(lines['no title']).join()).toContain("Property 'title' is missing");
  expect(verdict(lines['another word']).join()).toContain(`Type '"great"' is not assignable`);
}, 60_000);
