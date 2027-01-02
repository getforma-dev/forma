// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bound, CatalogError, defineCatalog, defineComponent, fromDocument, inPage, keyIn, listOf, missing, number, object, optional, rows, string, when, type Drawing } from '../../src/define.ts';
import { emitCatalog } from '../../src/build/index.ts';
import { declare, readJson, REPORTS, slashed, UPSTREAM, type Edit } from './support.ts';

const CATALOG = 'catalog.ts';
const change = (from: string, to: string): Edit => [CATALOG, from, to];

const ACTION = 'an action is a setting of the component, not of a row, an object or a list. Declare it beside them, and let the pressed row write a bound setting first';
const DEFAULT = 'a default belongs to a setting or a field, not to a shared type or to the items of a list. Give it where the type is used, as in optional(Tone, "plain")';
const SHARED = (name: string): string => `"${name}" cannot be the name of a shared type: the generated types could not have it beside their own. Choose another`;
const DOTTED = (name: string): string => `"${name}" has a dot in it, which stands between a list and a field of its rows. Choose another name`;
const KEY = (name: string): string => `"${name}" cannot be the name of a setting or a field: such a key has a meaning of its own in JavaScript. Choose another`;

/** One mistake, the call it is reported at, by its first words in the changed file, and what is said after the place. */
const MISTAKES: Record<string, readonly [edits: readonly Edit[], at: string, says: string]> = {
  'a setting has no sentence': [[change("asOf: [optional(bound(dateTime)), 'When the figures were read.']", 'asOf: [optional(bound(dateTime))]')],
    "defineComponent({\n  description: 'A table", '"asOf" has no sentence for the model'],
  'a field of a row has a blank sentence': [[change("'What the row is about.'", "' '")], "rows('id'", '"label" has no sentence for the model'],
  'the key of a list is no field': [[change("rows('id'", "rows('key'")], "rows('key'", 'rows: the key "key" is not a required text field. There is id, label, total, tone, change'],
  'the key of a list is a number': [[change("rows('id'", "rows('total'")], "rows('total'", 'rows: the key "total" is not a required text field. There is id, label, total, tone, change'],
  'the key of a list is optional': [[change("name: [string, 'A short, stable name for the period.']", "name: [optional(string), 'A short, stable name for the period.']")],
    "rows('name'", 'rows: the key "name" is not a required text field. There is name, from, to'],
  'a default is not one of the values': [[change("'plain'), 'plain')", "'plain'), 'level')")], "optional(choice('good', 'bad', 'plain'), 'level')", 'optional: the default "level" is not one of good, bad, plain'],
  'a default is of another type': [[change('optional(integer, 3)', 'optional(integer, 3.5)')], 'optional(integer', 'optional: the default 3.5 is not of type integer'],
  'a default for what takes none': [[change('optional(bound(dateTime))', "optional(action('read'), {} as never)")], "optional(action('read')", 'optional: the default {} is for a setting that takes none. Only a text, a number, a boolean and a choice do'],
  'a default on a bound setting': [[change('optional(bound(dateTime))', "optional(bound(dateTime), '2026-01-31T09:30:00Z')")], 'optional(bound(dateTime)',
    'a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then'],
  'a bound setting with a default inside': [[change('optional(bound(dateTime))', "bound(optional(dateTime, '2026-01-31T09:30:00Z'))")], 'bound(optional(dateTime',
    'a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then'],
  'an action in the data': [[change("optional(action('select_row', { row: 'selected' }))", "bound(action('select_row'))")], 'bound(action(', 'bound: a child or an action is written in the component, never in the data'],
  'an object in the data that nothing tells from a path': [[change('optional(bound(dateTime))', "bound(object({ day: [optional(date), 'The day.'] }))")], 'bound(object(', 'bound: an object needs one required field, which tells it from a path or a call'],
  'a value of a choice given twice': [[change("choice('one', 'several')", "choice('one', 'one')")], "choice('one', 'one')", 'choice(one, one): give each value once'],
  'one name for two shared things': [[change('tone: Tone,\n    apply', "tone: named('Tone', string, 'Any word.'),\n    pace: Tone,\n    apply")], 'defineComponent({\n  description: \'Lets', 'named("Tone") is used for two different things. Give one of them another name'],
  'an action in a row': [[change("total: [number, 'The figure.']", "total: [number, 'The figure.'],\n      open: [action('open', { row: 'nothing' }), 'Opens the row.']")], "rows('id'", ACTION],
  'an action in an object': [[change("percent: [number, 'The change since the period before, in percent.']", "percent: [optional(action('open')), 'Opens it.']")], 'object({\n        percent', ACTION],
  'a list of actions': [[change('listOf(string)', "listOf(action('open'))")], "listOf(action('open')", ACTION],
  "an action in an action's context": [[change("reason: [string, 'Why", "reason: [action('open'), 'Why")], "action('compare'", ACTION],
  'a shared type with a default': [[change("named('Tone', choice('good', 'bad', 'plain')", "named('Tone', optional(choice('good', 'bad', 'plain'), 'plain')")], "named('Tone'", DEFAULT],
  'a default for the items of a list': [[change('listOf(string)', "listOf(optional(string, 'May'))")], 'listOf(optional', DEFAULT],
  'a default that a shared type does not have': [[change('tone: Tone,\n    apply', "tone: optional(Tone, 'level'),\n    apply")], 'optional(Tone', 'optional: the default "level" is not one of good, bad, plain'],
  'a default on a bound shared type': [[change('tone: Tone,\n    apply', "tone: [bound(optional(Tone, 'plain')), 'What it means.'],\n    apply")], 'bound(optional(Tone',
    'a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then'],
  'a shared object in the data that nothing tells from a path': [[change('optional(bound(dateTime))', "bound(named('Day', object({ day: [optional(date), 'The day.'] }), 'A day.'))")], 'bound(named(', 'bound: an object needs one required field, which tells it from a path or a call'],
  'a shared type with a name no type has': [[change("named('Tone'", "named('tone'")], "named('tone'", 'named("tone"): a name is a capital letter, then letters, digits and "_"'],
  'a shared type with a name that the types import': [[change("named('Tone'", "named('Handlers'")], 'defineCatalog({', SHARED('Handlers')],
  'a shared type with a name that the types write': [[change("named('Tone'", "named('SummaryTableProps'")], 'defineCatalog({', SHARED('SummaryTableProps')],
  'a setting with a dot in its name': [[change('title: [bound(string)', "'rows.title': [bound(string)")], "defineComponent({\n  description: 'A table", `SummaryTable: ${DOTTED('rows.title')}`],
  'a field with a dot in its name': [[change("percent: [number", "'per.cent': [number")], "defineComponent({\n  description: 'A table", `SummaryTable: ${DOTTED('per.cent')}`],
  'a state with a dot in its name': [[change("state: { search: '' }", "state: { search: '', 'periods.open': false }")], "defineComponent({\n  description: 'Lets", `PeriodPicker: ${DOTTED('periods.open')}`],
  'a setting is called by a whole number': [[change('title: [bound(string)', '1: [bound(string)')], "defineComponent({\n  description: 'A table", `SummaryTable: ${KEY('1')}`],
  'a field that no view reads is called by a whole number': [[change("points: [bound(json), 'The points, as the charting library takes them.']", "points: [object({ 0: [number, 'The first.'] }), 'The points.']")], "defineComponent({\n  description: 'A line", `Trend: ${KEY('0')}`],
  'the catalog has an empty id': [[change("'https://example.com/catalogs/reports/v1/catalog.json'", "' '")], 'defineCatalog({', 'the document is not a catalog: it needs a "catalogId" and "components"'],
  "an action's context names no setting": [[change("{ row: 'selected' }", "{ row: 'selectd' }")], "action('select_row'", 'the context of "select" names "selectd", which is not a setting. There is title, rows, asOf, selected, select'],
  'a rule names no setting': [[change("keyIn('selected')", "keyIn('selectd' as never)")], "keyIn('selectd'", 'SummaryTable: derive["rows.current"] names "selectd", which is not a setting. There is title, rows, asOf, selected, select'],
  'a rule names no list': [[change("'rows.current'", "'row.current'")], "keyIn('selected')", 'SummaryTable: derive["row.current"]: "row" is not a list of objects. There is rows'],
  'keyIn for the component itself': [[change("'rows.current'", "'current'")], "keyIn('selected')", 'SummaryTable: derive["current"]: keyIn is for the rows of a list. Name the list too, as in "options.current"'],
  'keyIn over what holds no key': [[change("keyIn('selected')", "keyIn('select')")], "keyIn('select')", 'SummaryTable: derive["rows.current"]: "select" holds no key and no list of keys. It must be a text or a list of texts. For anything else use inPage'],
  'a rule misses a value': [[change(", several: 'checkbox'", '')], "when('mode'", 'PeriodPicker: derive["kind"] has no case for "several", which "mode" can be'],
  'a rule has a value too many': [[change("several: 'checkbox'", "several: 'checkbox', all: 'checkbox'")], "when('mode'", 'PeriodPicker: derive["kind"] has a case for "all", which "mode" cannot be. It can be one, several'],
  'a rule over what is no choice': [[change("when('mode'", "when('label'")], "when('label'", 'PeriodPicker: derive["kind"]: "label" is not a choice and not true or false'],
  'a rule reads another list': [[change("when('periods.picked'", "when('rows.picked'")], "when('rows.picked'", 'PeriodPicker: derive["periods.mark"] names "rows.picked", which is not in the same list'],
  'a rule gives a text and a number': [[change("several: 'checkbox'", 'several: 2')], "when('mode'", 'PeriodPicker: derive["kind"] is a string in one case and a number in another. Give every case one type'],
  'a value for each row is already a field of it': [[change("'rows.current'", "'rows.label'")], "keyIn('selected')", 'SummaryTable: derive["rows.label"] is already a field of the row. Choose another name'],
  'a setting has a name that every component has': [[change('title: [bound(string)', 'id: [bound(string)')], "defineComponent({\n  description: 'A table", 'SummaryTable: "id" is a name every component already has. Choose another'],
  'a setting is called component': [[change('title: [bound(string)', 'component: [bound(string)')], "defineComponent({\n  description: 'A table", 'SummaryTable: "component" is a name every component already has. Choose another'],
  "a setting starts with the standard's own sign": [[change('title: [bound(string)', "'@title': [bound(string)")], "defineComponent({\n  description: 'A table", 'SummaryTable: "@title" is a name every component already has. Choose another'],
  'a state is called error where there are checks': [[change("state: { search: '' }", "state: { search: '', error: '' }")], "defineComponent({\n  description: 'Lets", 'PeriodPicker: "error" is a name every component already has. Choose another'],
  'a rule is called domId': [[change("kind: when('mode'", "domId: when('mode'")], "when('mode'", 'PeriodPicker: "domId" is a name every component already has. Choose another'],
  'a state has the name of a setting': [[change("state: { search: '' }", "state: { search: '', label: '' }")], "defineComponent({\n  description: 'Lets", 'PeriodPicker: "label" is used twice among the settings, the state and the derived values. Choose another'],
  'a parent is no component': [[change("'Column', 'Card'", "'Colum', 'Card'")], "defineComponent({\n  description: 'A table", 'SummaryTable: allowedParents names "Colum", which is not a component of this catalog or of the Basic Catalog'],
  'any value, for a view': [[change('  browserOnly: true,\n', ''), ['Trend.ts', 'export const Trend = {', 'export const Trend = () => {']], "defineComponent({\n  description: 'A line", 'Trend: "points" can hold any value or one of several shapes, so a view cannot draw it. Declare its shape, or mark the component browserOnly'],
  'a component that draws itself has state': [[change('  browserOnly: true,\n', '  browserOnly: true, state: { zoom: 1 },\n')], "defineComponent({\n  description: 'A line", 'Trend: a browserOnly component draws itself. It takes no state and no derived value'],
  'a list of objects without a key': [[change('listOf(string)', "listOf(object({ day: [date, 'The day.'] }))")], "defineComponent({\n  description: 'Lets", 'PeriodPicker: "chosen" is a list of objects with no key. Name the field that tells its rows apart, or "@index" for their position'],
  'a component has no view': [[change('components: { SummaryTable,', 'components: { Other: SummaryTable, SummaryTable,')], "defineComponent({\n  description: 'A table", 'Other: there is no Other.tsx beside the declaration that exports Other'],
  'a file beside a view has its name but for the case': [[['periodPicker.ts', '', 'export const day = 1;\n']], "defineComponent({\n  description: 'Lets", 'PeriodPicker: periodPicker.ts and PeriodPicker.tsx differ only in case or ending, so on some computers one is taken for the other. Give periodPicker.ts another name, such as periodPicker-values.ts'],
  "a component's file is gone": [[['PeriodPicker.tsx', '']], "defineComponent({\n  description: 'Lets", 'PeriodPicker: there is no PeriodPicker.tsx beside the declaration that exports PeriodPicker'],
  'the function of an inPage value is not exported': [[['PeriodPicker.tsx', 'export const derive:', 'const derive:']], 'inPage(false)', 'PeriodPicker: PeriodPicker.tsx does not export "derive", which holds the function for "periods.hidden"'],
  'the name of a component is no name of a function': [[change('components: { SummaryTable,', "components: { 'Summary-table': SummaryTable,")], "defineComponent({\n  description: 'A table",
    '"Summary-table" cannot be the name of a component. It is also the name of a file and of a function in it: a capital letter, then letters and digits, and not "Surface"'],
};

it('each mistake is refused at the call that was wrong, in these words, and writes nothing', () => {
  const cases = Object.entries(MISTAKES);
  declare([[], ...cases.map(([, [edits]]) => edits)], (folders, [right, ...results]) => {
    expect(right?.error).toBeUndefined();
    expect(right?.written).toEqual([]);
    for (const [index, [name, [, at, says]]] of cases.entries()) {
      const folder = folders[index + 1] ?? '';
      const text = readFileSync(join(folder, CATALOG), 'utf8');
      const before = text.slice(0, text.indexOf(at));
      expect(text.split(at), `${name}: the call is there once`).toHaveLength(2);
      const line = before.split('\n').length;
      const column = before.length - before.lastIndexOf('\n');
      const { error } = results[index] ?? {};
      expect(error, name).toMatchObject({ name: 'CatalogError', message: `catalog.ts:${line}:${column}: ${says}`, file: slashed(join(folder, CATALOG)), line, column });
      expect(readFileSync(join(folder, 'generated/catalog.json'), 'utf8'), name).toBe(readFileSync(join(REPORTS, 'generated/catalog.json'), 'utf8'));
    }
  });
}, 60_000);

const basic = readJson(join(UPSTREAM, 'catalogs/basic/v1/catalog.json')) as { components: Record<string, object>; $defs: Record<string, object>; catalogId: string };
const document = (...names: string[]): object => ({ catalogId: basic.catalogId, $defs: { Weight: basic.$defs.Weight }, components: Object.fromEntries(names.map(name => [name, basic.components[name]])) });
const picker: Drawing = { keys: { options: 'value' }, derive: { type: when('variant', { multipleSelection: 'checkbox', mutuallyExclusive: 'radio' }) } };

it('a document that someone else wrote is refused in the same words, at the call that took it in', () => {
  const pending = { ChoicePicker: 'T-1' };
  const cases: [() => ReturnType<typeof fromDocument>, string][] = [
    [() => fromDocument({ components: {} }, {}), 'the document is not a catalog: it needs a "catalogId" and "components"'],
    [() => fromDocument(document('ChoicePicker'), { Picker: picker }, { pending }), '"Picker" in the drawing notes is not a component of this catalog. There is ChoicePicker'],
    [() => fromDocument(document('ChoicePicker'), { ChoicePicker: picker }, { pending: { Picker: 'T-1' } }), '"Picker" in pending is not a component of this catalog. There is ChoicePicker'],
    [() => fromDocument(document('ChoicePicker'), {}, { pending }), 'ChoicePicker: "options" is a list of objects with no key. Name the field that tells its rows apart, or "@index" for their position'],
    [() => fromDocument(document('ChoicePicker'), { ChoicePicker: { keys: { options: 'id' } } }, { pending }), 'ChoicePicker: the key of "options" is "id", which is not a text field of its rows. There is label, value'],
    [() => fromDocument(document('ChoicePicker'), { ChoicePicker: { keys: { options: 'value', value: 'id' } } }, { pending }), 'ChoicePicker: keys names "value", which is not a list of objects. There is options'],
    [() => fromDocument(document('ChoicePicker'), { ChoicePicker: { ...picker, state: { hint: '' } } }, { pending }), 'ChoicePicker: "hint" is a name every component already has. Choose another'],
    [() => fromDocument({ ...document('Text'), functions: { now: {} } }, {}, { pending: { Text: 'T-1' } }), 'catalog.json#/functions: a generated catalog has no functions of its own yet. Leave them out, and use those of the Basic Catalog'],
    [() => fromDocument({ ...document(), components: { Note: { type: 'object', properties: { component: { const: 'Note' }, text: { type: 'string', maxLength: 5 } }, required: ['component'] } } }, {}, { pending: { Note: 'T-1' } }),
      'catalog.json#/components/Note/properties/text/maxLength: unknown keyword "maxLength"'],
    [() => fromDocument({ ...document(), components: { SummaryTable: { type: 'object', properties: { component: { const: 'SummaryTable' } }, required: ['component'] } } }, {}, { pending: { SummaryTable: 'T-1' } }),
      'SummaryTable: is pending (T-1) and has a view, SummaryTable.tsx. Take it out of pending'],
  ];
  for (const [declared, says] of cases) {
    let message = '';
    try { emitCatalog(declared(), REPORTS); } catch (error) { message = (error as Error).message; }
    expect(message.replace(/^refusals\.test\.ts:\d+:\d+: /, '')).toBe(says);
    expect(message).toMatch(/^refusals\.test\.ts:\d+:\d+: /);
  }
  expect(emitCatalog(fromDocument(document('ChoicePicker'), { ChoicePicker: { ...picker, derive: { ...picker.derive, 'options.chosen': keyIn('value'), 'options.hidden': inPage(false) } } }, { pending }), REPORTS).size).toBe(5);
});

it('missing stands only where a check can say that a value is asked for', () => {
  const props = { answers: [bound(listOf(string)), 'What was answered.'] as const, lines: [optional(bound(rows('id', { id: [string, 'A name.'] }))), 'The lines.'] as const, size: [optional(bound(object({ length: [number, 'How long it is.'] }))), 'How large it is.'] as const };
  const written = (derive: Drawing['derive'], more: object = { checks: true }): string => {
    const declared = defineCatalog({ catalogId: 'https://example.com/v1', title: 'One', description: 'One.', components: { Ask: defineComponent({ description: 'A question.', props, state: { open: '0' }, derive: derive as {}, ...more }) } });
    try { return emitCatalog({ ...declared, pending: { Ask: 'T-1' } }, REPORTS).get('generated/server.json') ?? ''; } catch (error) { return (error as Error).message.replace(/^refusals\.test\.ts:\d+:\d+: /, ''); }
  };
  expect(JSON.parse(written({ asks: inPage(missing('answers')) }))).toEqual({ Ask: { keys: { lines: 'id' }, state: { open: '0' }, derive: { asks: { inPage: { missing: 'answers' } } } } });
  const says = 'missing is what a check of the component says. The component needs checks, and the value is none of a row';
  expect(written({ asks: inPage(missing('answers')) }, {})).toBe(`Ask: derive["asks"]: ${says}`);
  expect(written({ 'lines.asks': inPage(missing('answers')) })).toBe(`Ask: derive["lines.asks"]: ${says}`);
  expect(written({ asks: inPage(missing('answer')) })).toBe('Ask: derive["asks"] names "answer", which is not a setting. There is answers, lines, size, open');
  expect(written({ asks: inPage(missing('open')) })).toBe('Ask: derive["asks"]: "open" holds no value that an agent gives. Name a setting that does');
  expect(written({ asks: inPage(missing('size')) })).toBe('Ask: derive["asks"]: "size" is an object, and nobody could say when one holds nothing. Name a text, a number, a yes or no, or a list');
});

/** A document with one component, Note, whose settings are these. */
const note = (properties: object, $defs: object = {}, { own = {}, ...notes }: Drawing & { readonly own?: object } = {}): ReturnType<typeof fromDocument> =>
  fromDocument({ catalogId: 'https://example.com/v1', $defs, components: { Note: { type: 'object', ...own, properties: { component: { const: 'Note' }, ...properties }, required: ['component'] } } }, { Note: notes }, { pending: { Note: 'T-1' } });
const common = (name: string): object => ({ $ref: `common_types.json#/$defs/${name}` });
const shared = (name: string): object => ({ $ref: `#/$defs/${name}` });

it('what the vocabulary cannot say is refused in a document, in words that name the component', () => {
  const menu = { type: 'object', properties: { text: { type: 'string' }, next: shared('Menu') } };
  const tree = { type: 'object', properties: { id: { type: 'string' }, below: { type: 'array', items: shared('Tree') } }, required: ['id'] };
  const endless = (path: string, name: string): string => `Note: "${path}" is of the shared type "${name}" and inside it, so it has no end and a view cannot draw it. Declare as many levels as are drawn, or mark the component browserOnly`;
  const misfit = (value: string, name = 'a'): string => `Note: the default ${value} of "${name}" is not a value that it takes`;
  const isBound = 'Note: "a" can be bound, and a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then';
  const media = { 'x-a2ui-url-context': 'media' };
  const marked = (at: string): string => `catalog.json#/${at}/x-a2ui-url-context: is only read on a text, or beside a "$ref" to one`;
  const onNote = marked('components/Note/properties/a');
  const picture = { ...shared('N'), ...media };
  const words = { type: 'array', items: { type: 'string' } };
  const cases: [ReturnType<typeof fromDocument>, string][] = [
    [note({ menu: shared('Menu') }, { Menu: menu }), endless('menu.next', 'Menu')],
    [note({ tree: { type: 'array', items: shared('Tree') } }, { Tree: tree }, { keys: { tree: 'id', 'tree.below': 'id' } }), endless('tree.below', 'Tree')],
    [note({ a: { type: 'number', default: 'zz' } }), misfit('"zz"')],
    [note({ a: { type: 'integer', default: 1.5 } }), misfit('1.5')],
    [note({ a: { type: 'integer', minimum: 1, default: 0 } }), misfit('0')],
    [note({ a: { type: 'string', enum: ['x', 'y'], default: 'z' } }), misfit('"z"')],
    [note({ a: { ...shared('Word'), default: 'z' } }, { Word: { type: 'string', enum: ['x', 'y'] } }), misfit('"z"')],
    [note({ a: { type: 'boolean', default: null } }), misfit('null')],
    [note({ a: { type: 'array', items: { type: 'string' }, default: ['x'] } }), misfit('["x"]')],
    [note({ a: { ...common('Child'), default: 'x' } }), misfit('"x"')],
    [note({ o: { type: 'object', properties: { deep: { type: 'number', default: true } } } }), misfit('true', 'deep')],
    [note({ o: { type: 'object', properties: { deep: { type: 'number', default: true } } } }, {}, { browserOnly: true }), misfit('true', 'deep')],
    [note({ a: { ...common('DynamicString'), default: 'a' } }), isBound],
    [note({ a: { ...shared('Said'), default: 'a' } }, { Said: common('DynamicString') }), isBound],
    [note({ a: { oneOf: [{ type: 'integer' }, common('DataBinding')], default: 1 } }), isBound],
    [note({ a: shared('Word') }, { Word: { type: 'string', default: 'x' } }), 'the shared type "Word" has a default, which nobody reads there. Give it where the type is used, beside the "$ref"'],
    [note({ a: shared('my-word') }, { 'my-word': { type: 'string' } }), SHARED('my-word')],
    [note({ a: shared('NoteHandlers') }, { NoteHandlers: { type: 'string' } }), SHARED('NoteHandlers')],
    [note({ a: shared('Pair') }, { Pair: { type: 'object', properties: { 12: { type: 'string' } } } }), KEY('12')],
    [note(JSON.parse('{"o": {"type": "object", "properties": {"__proto__": {"type": "string"}}}}') as object), `Note: ${KEY('__proto__')}`],
    [note({ a: { type: 'string', enum: ['/a.png'], ...media } }), onNote],
    [note({ a: picture }, { N: words }), onNote],
    [note({ a: picture }, { N: words }, { browserOnly: true }), onNote],
    [note({ a: picture }, { N: { type: 'string', enum: ['/a.png'] } }), onNote],
    [note({ a: picture }, { N: { type: 'number' } }), onNote],
    [note({ a: picture }, { N: { type: 'object', properties: { src: { type: 'string' } } } }), onNote],
    [note({ a: picture }, { N: { oneOf: [{ type: 'integer' }, common('DataBinding')] } }), onNote],
    [note({ a: { ...common('DynamicStringList'), ...media } }), onNote],
    [note({ a: { type: 'array', items: picture } }, { N: words }), marked('components/Note/properties/a/items')],
    [note({}, { M: picture, N: words }), marked('$defs/M')],
    [note({ a: { type: 'string' } }, { Base: { type: 'object', properties: { a: { type: 'string', ...media } } } }, { own: { allOf: [shared('Base')] } }),
      'catalog.json#/components/Note/properties/a: one description says that the text is an address and the other does not'],
  ];
  for (const [declared, says] of cases) {
    let error: unknown;
    try { emitCatalog(declared, REPORTS); } catch (thrown) { error = thrown; }
    expect(error, says).toBeInstanceOf(CatalogError);
    expect((error as Error).message.replace(/^refusals\.test\.ts:\d+:\d+: /, '')).toBe(says);
  }
  // What stands right beside each of them is taken.
  const right = [
    note({ menu: shared('Menu') }, { Menu: menu }, { browserOnly: true }),
    note({ from: shared('Day'), to: shared('Day') }, { Day: { type: 'object', properties: { at: { type: 'string' } } } }),
    note({ a: { ...shared('Word'), default: 'x' }, b: { type: 'integer', minimum: 1, default: 1 }, c: { type: 'boolean', default: false }, d: { type: 'array', items: { type: 'string' }, default: [] } }, { Word: { type: 'string', enum: ['x', 'y'] } }),
    note({ a: picture, b: { type: 'array', items: picture }, c: { ...shared('Given'), ...media }, d: { ...common('DynamicString'), ...media } }, { N: shared('Text'), Text: { type: 'string' }, Given: common('DynamicString') }),
  ];
  for (const declared of right) expect(emitCatalog(declared, REPORTS).size).toBe(5);
});
