# How a component and a catalog are declared (FORMA-487)

FORMA-488 builds this. The modules it touches are in [ARCHITECTURE.md](ARCHITECTURE.md), decision D23.

## 1. The decision

**An application declares its catalog in TypeScript, with a small vocabulary. The catalog document (JSON Schema) is written from that, and one generator writes everything else from the document. A catalog that already has a document, such as upstream's Basic Catalog, enters at the document.**

```
  catalogs/reports/catalog.ts ──▶ ┐                    ┌─▶ catalog.json     the contract: servers, agents, Rust builders (FORMA-502)
     defineCatalog(...)           │  the document      ├─▶ types.ts         what a view and its handlers are given; what an agent writes
                                  ├─ and its drawing ──┼─▶ page.ts          the check table joined to the views: what a page imports
  upstream's catalog.json ──────▶ │  notes             ├─▶ instructions.md  the text for a model
     fromDocument(json, notes)    ┘                    └─▶ server.json      list keys and derived values, for HTML from the server
```

**Why.** The document is what gets published, reviewed and compared, and what Rust reads. The merged generator already turns one into types and a check table. So the document is the right centre, and it is the wrong thing to type by hand. The vocabulary removes the typing and adds what an editor can check.

**Cost if wrong.** If the vocabulary is wrong, only `define.ts` changes (195 lines in the prototype). Documents, views, handlers and Rust stay, and an application can hand its own JSON to `fromDocument`. If developers cannot live with generated files, types worked out by TypeScript can be added later without changing a declaration.

## 2. The three sketches

Each drew the same two components, on the server and in the browser. They are throwaway code and are not merged. The last column is a prototype of the choice (section 12).

| | Schema first | Types first | Document first | **Chosen** |
|---|---|---|---|---|
| A component is | a TypeScript value; types inferred | a TypeScript type; a generator reads it | its entry in the JSON document | a TypeScript value; the document is written from it |
| Lines for an application's table: declaration, view | 18, 18 | 54 together | 55, 28 | 25, 20, imports counted |
| Lines for upstream's ChoicePicker: declaration, view | 22, 14 | 52 together | 7, 25 | 7, 27 with its filter, which no sketch drew |
| Change to the server compiler | a private API, and the source text replaced | 61 lines and 13 names of this package | none | none |
| A derived value | data, written once: two rules | a function, and a Rust twin by hand | data, written once: four functions | data, written once: two rules. Else a function in the page only |
| Of the 18 Basic components it can say | 12; nine constraints of the other six are lost | 14 | 17, from upstream's file | 18, from upstream's file |
| Rust types by the merged generator | yes | refuses its document | yes | yes |
| A mistake in the declaration is reported | in words, with no line | with file, line and column | with a JSON Pointer | with file, line and column |
| Mistakes caught before the page runs | 14 of 14 | 18 of 19 | not counted | 18 of 19, 11 of them in the editor |
| Page, gzip: checker, standard rows, adapter, both components | 3,752 | 3,544 | 3,883 | 4,552, with state, nested lists, the filter, hints and held typing |
| Valid first replies from a model | 10 of 10 | 10 of 10 | 10 of 10 | not run: the text is made as in the sketches |
| Two reviews, of 30 each: a developer's view; bytes, compiler, Rust and upkeep | 19; 20 | 23; 16 | 16; 27 | |

Bytes and model runs do not separate the sketches: 339 bytes apart against a ceiling of 68,500, and ten easy requests each. What lasts does. Types first needs hand-written Rust and a compiler that knows this package. Schema first needs two type engines that agree. Document first makes a developer write JSON Schema.
Kept from schema first: the vocabulary with a sentence beside each setting, and derived values as data. From types first: handlers that write only what is bound and raise only what is declared, positions in errors, and the event's name in the declaration. From document first: the document as the centre, upstream's file read as it is, drawing notes kept out of it, and a printed props type that the compiler reads unchanged.

## 3. An application's own component, in full

`catalogs/reports/catalog.ts`. A build runs this file in Node. It holds declarations only and never imports a view.

```ts
import { action, bound, choice, dateTime, defineCatalog, defineComponent, keyIn, number, object, optional, rows, string } from '@getforma/a2ui/define';
const SummaryTable = defineComponent({
  description: 'A table of figures, one row for each thing compared. A person can select one row.',
  props: {
    title: [bound(string), 'The heading above the table.'],
    rows: [bound(rows('id', {
      id: [string, 'A short, stable name for the row.'],
      label: [string, 'What the row is about.'],
      total: [number, 'The figure.'],
      change: [optional(object({
        percent: [number, 'The change since the period before, in percent.'],
        direction: [choice('up', 'down', 'flat'), 'Which way the figure went.'],
      })), 'Leave it out when the period before is not known.'],
    })), 'The rows, in the order to show them.'],
    asOf: [optional(bound(dateTime)), 'When the figures were read.'],
    selected: [optional(bound(string)), 'The id of the selected row. Bind it: pressing a row writes it.'],
    select: [optional(action('select_row', { row: 'selected' })), 'Raised when a person presses a row, after `selected` is written.'],
  },
  derive: { 'rows.current': keyIn('selected') },
  allowedParents: ['Surface', 'Column', 'Card'],
});
export default defineCatalog({
  catalogId: 'https://example.com/catalogs/reports/v1/catalog.json',
  title: 'Reports', description: 'What the reports page can draw.', components: { SummaryTable },
});
```

`catalogs/reports/SummaryTable.tsx`. The file and its function have the component's name. A page imports `catalog` from `./catalogs/reports/generated/page` and passes it to `MessageProcessor`.

```tsx
import { createList, h } from '@getforma/core';
import type { SummaryTableHandlers, SummaryTableProps } from './generated/types';

export function SummaryTable(props: SummaryTableProps) {
  return (
    <table class="summary-table">
      <caption>{() => props.title} <time>{() => props.asOf}</time></caption>
      <thead><tr><th scope="col">Name</th><th scope="col">Total</th><th scope="col">Change</th></tr></thead>
      <tbody>{createList(() => props.rows, row => row.id, row => (
        <tr>
          <th scope="row"><button type="button" data-key={() => row.id} aria-current={() => row.current}>{() => row.label}</button></th>
          <td>{() => row.total}</td>
          <td data-direction={() => row.change.direction}>{() => row.change.percent}</td>
        </tr> as HTMLElement
      ))}</tbody>
    </table>
  );
}
export const on: SummaryTableHandlers = {
  click({ key, set, raise }) { if (key !== undefined) { set('selected', key); raise('select'); } },
};
```

## 4. A component whose document upstream wrote, in full

`packages/a2ui/src/basic/catalog.ts`, the entry of ChoicePicker. Everything else about it is read from upstream's file.

```ts
export default fromDocument(document, {
  ChoicePicker: {
    keys: { options: 'value' }, state: { filter: '', stage: 0 },
    derive: {
      ...judged,   // `wrong`, `problem`, `advice` and `quiet`, as in each field: section 9
      // The data may name several options where one can be chosen. `spare` is each after the first: nothing is, until the page runs.
      group: inPage(''), picked: inPage(''), 'options.named': keyIn('value'), 'options.spare': inPage(false),
      'options.chosen': when('options.named', { true: when('options.spare', { true: false, false: true }), false: false }),
      'options.hidden': inPage(false),
      type: when('variant', { multipleSelection: 'checkbox', mutuallyExclusive: 'radio' }),
      role: when('variant', { multipleSelection: 'group', mutuallyExclusive: 'radiogroup' }),
    },
  },   // the other entries are in section 9
});
```

`packages/a2ui/src/basic/ChoicePicker.tsx`:

```tsx
import { createList, createShow, h } from '@getforma/core';
import type { ChoicePickerDerive, ChoicePickerHandlers, ChoicePickerProps } from '../generated/basic-props';
import { counted } from './choice-values';
import { notes } from './notes';
import { chosen, judged, visited } from './typed-values';

export function ChoicePicker(props: ChoicePickerProps) {
  return (
    <fieldset class="a2ui-choice" id={() => props.group} role={() => props.role} data-style={() => props.displayStyle} aria-invalid={() => props.wrong} aria-describedby={props.domId}>
      <legend>{() => props.label}</legend>
      {createShow(() => props.filterable, () => <input type="search" value={() => props.filter} aria-labelledby={() => props.group} aria-label="Filter" /> as HTMLElement)}
      <div class="a2ui-options">
        {createList(() => props.options, option => option.value, option => (
          <label hidden={() => option.hidden}>
            <input type={() => props.type} name={props.domId} data-key={() => option.value} checked={() => option.chosen} />
            <span>{() => option.label}</span>
          </label> as HTMLElement
        ))}
      </div>
      {createShow(() => props.filterable, () => <p class="a2ui-count" role="status" ref={counted(props)}></p> as HTMLElement)}
      {notes(props)}
    </fieldset>
  );
}
export const derive: ChoicePickerDerive = {
  ...judged,
  // The field above the options is named after all of them, also when the agent gives them another name.
  group: ({ domId }) => `${domId}-group`,
  picked({ options, value }) {
    const keys = new Set(options.map(option => option.value));
    return value.find(key => keys.has(key)) ?? '';
  },
  'options.spare': (props, option) => props.variant === 'mutuallyExclusive' && option.value !== props.picked,
  // Without the field nobody could take the filter away again.
  'options.hidden': (props, option) => props.filterable && !(option.label ?? '').toLowerCase().includes(props.filter.toLowerCase()),
};
export const on: ChoicePickerHandlers = {
  ...visited,   // whether a person was in the field: section 9
  input({ event, key, set }) { if (key === undefined) set('filter', (event.target as HTMLInputElement).value); },
  change(gesture) {
    const { event, key, props, set } = gesture;
    if (key === undefined) return;
    // Of several, one that is not among the options stays: the agent put it there, and nobody has taken it away.
    const others = props.variant === 'multipleSelection' ? props.value.filter(value => value !== key) : [];
    chosen(gesture, () => set('value', (event.target as HTMLInputElement).checked ? [...others, key] : others));
  },
};
```

## 5. The API

```ts
// @getforma/a2ui/define: no DOM, no import, never in a page
type Field = readonly [holds: SettingType, sentence: string] | Named;         // a setting without a sentence does not compile
const string, number, integer, boolean, date, time, dateTime, media, json, child, children: SettingType;
function choice<V extends string>(...values: V[]): SettingType<V>;  function listOf<T>(items: SettingType<T>): SettingType<T[]>;
function object(fields: Record<string, Field>): SettingType;                  // closed: no other field is allowed
function rows<F>(key: TextFieldOf<F> | '@index', fields: F): SettingType;     // a list of objects. Adds "No two rows share it." to the key's sentence.
                                                                       // '@index': rows with no key, each given its position as `key`
function named<T>(name: string, holds: SettingType<T>, sentence: string): Named<T>;   // `$defs/<name>`, for a type used twice. A capital first
function bound<T>(holds: SettingType<T>): SettingType<T>;                            // the value, `{"@path"}` or `{"@call"}`. An object needs one required field
function optional<T>(holds: SettingType<T>, fallback?: T): SettingType<T>;           // a setting is required unless this is said. No default with `bound`
function action(event: string, context?: Record<string, SettingName | Field>): SettingType;
function keyIn(name): Rule;  function when(name, cases): Rule;  function inPage(first: string | number | boolean | Missing): Rule;
function missing(name): Missing;                                        // for `inPage` alone: what the checks say while that setting holds nothing
interface Drawing {                                                    // private to the page and its server
  keys?: Record<ListName, FieldName | '@index'>;                       // `rows` gives these; `fromDocument` needs them written
  state?: Record<string, string | number | boolean>;                   // what a person changes that is not data, with its first value
  derive?: Record<string, Rule>;                                       // 'name' for the component, 'list.name' for each row. 'data.rows.cells.name': a list by its dotted path
  browserOnly?: true;                                                  // the file exports a ComponentImplementation, not a view. No state, no derive
  phrasing?: true;                                                     // its children stand where HTML takes no block, as in a `button`
}
function defineComponent(declared: { description: string; props: Record<string, Field>; checks?: true;
  allowedParents?: string[]; allowedChildren?: string[] } & Omit<Drawing, 'keys'>): DeclaredComponent;
function defineCatalog(declared: { catalogId: string; title: string; description: string; instructions?: string;
  components: Record<string, DeclaredComponent> }): DeclaredCatalog;           // a component's name is its key here
function fromDocument(document: object, drawing: Record<string, Drawing>, options?: { pending?: Record<string, Ticket> }): DeclaredCatalog;
// @getforma/a2ui/build: Node only. Returns the paths that changed, or with `check` would, from `folder`. Throws CatalogError { file?, line?, column? }
function writeCatalog(declared: DeclaredCatalog, folder: string, options?: { check?: boolean }): string[];
function emitCatalog(declared: DeclaredCatalog, folder: string): Map<string, string>;   // the same files as text
// @getforma/a2ui: what a generated page.ts calls. `root` runs once for each instance
function createCatalog(parts: CatalogParts): Catalog<ComponentImplementation>;
interface CatalogParts { id: string; schema: Schema; components: Record<string, ComponentParts | ComponentPlace>;
  document: () => Promise<unknown>; functions?: Record<string, FunctionEntry>; root?: (element: Element, context: RenderContext) => void }
interface ComponentPlace { at: number; allowedParents?: string[]; allowedChildren?: string[]; phrasing?: boolean; impl?: ComponentImplementation }   // no `impl`: checked, and drawn as the fallback
interface ComponentParts<P> extends Omit<ComponentPlace, 'impl'> { draw: (props: P) => unknown; on?: Handlers<P, never, never>;
  keys?: Record<string, string>; defaults?: Record<string, Value>; state?: Record<string, Value>;   // names as in `Drawing`: 'rows.tone' is a field of each row
  inside?: Record<string, string>;                                     // a setting that is one field of another's object form: { svgPath: 'name' }
  derive?: Record<string, (props: P, row: never, has: Has) => string | number | boolean | undefined>;    // `keyIn` and `when`, as expressions
  first?: Record<string, string | number | boolean | { missing: string }>; later?: object }                          // `inPage`: the first values, and the view file's `derive`
type PageLocale = { readonly locale: string; readonly timeZone: string | undefined };         // the third argument of a function of `later`: what the standard's functions write in
type Has = <T>(list: readonly T[], value: unknown, field?: keyof T) => boolean;   // is it in the list, which is read once for all rows that ask
function componentParts<P>(parts: ComponentParts<P>): ComponentParts<P>;                      // checks a view against its generated type; no code of its own
function extendSchema(base: string, rows: Schema): Schema;             // the rows after A2UI_SCHEMA; throws if `base` is another version's
type Handlers<P, Written, Raised extends string> = { [E in 'click' | 'change' | 'input' | 'focusin' | 'focusout' | 'mousedown' | 'pointerup' | 'keydown' | 'close']?: (gesture: Gesture<P, Written, Raised>) => void };
interface Gesture<P, Written, Raised extends string> { readonly event: Event; readonly props: Readonly<P>; readonly key: string | undefined;
  set<K extends keyof Written>(name: K, value: Written[K]): void; raise(name: Raised, how?: 'once'): void }
// @getforma/a2ui/basic. Each entry is laid over the generated one of that name, whose place and limits it keeps. An unknown name throws
function createBasicCatalog(options?: { components?: Record<string, { impl: ComponentImplementation } | { later: object }> }): Catalog<ComponentImplementation>;
const basicCatalog: Catalog<ComponentImplementation>;                  // createBasicCatalog()
const plainText: ComponentImplementation;                              // a Text as it is written, for `{ Text: { impl: plainText } }`
```

- Names are the document's own words: `catalogId`, `description`, `allowedParents`. What the vocabulary cannot say, such as a range, is said in the sentence, or the document is written by hand and given to `fromDocument`.
- `json` is any value. Neither a view nor a model can know its shape, so only a `browserOnly` component may use it. It exists for catalogs already in use: the reference dashboard's nine components, written this way, gave the document it has today, apart from key order and the action entries.
- A default is for a setting that is not `bound`: `optional(bound(string), 'x')` and `bound(optional(string, 'x'))` both throw. The data may hold nothing yet, and a blank says so. The sentence can say what is shown then.
- A default is given where a type is used, not in the type: `optional(Tone, 'plain')`. `named(..., optional(..., 'plain'), ...)` throws, and so does a default for the items of a list.
- A `child`, `children` or `action` inside `bound` throws. They are written in the component, never in the data.
- An `action` inside `object`, `rows` or `listOf` throws. A view raises a setting of the component, so a button on each row writes the row's key to a bound setting and raises one action beside the list.

## 6. What is generated, and where it goes

All of it goes to `generated/` beside `catalog.ts` and is **committed**. So a reviewer sees each change to the contract, `tsc` works before any build, and any bundler can build the page. An application names its `catalog.ts` files in build.ts, as `catalogs`. A catalog that a package brings is named there by the package, with its scope: `'@getforma/a2ui-data'`. The package has `./views.json`, with the catalog's id, its `server.json`, its compiled views and the file of its document (FORMA-604). The Forma build then writes the files before it bundles and on each save (FORMA-500). CI runs the check (FORMA-504).

The build also puts each document into the output at the path of its id, and so does each released document in `published/`. `https://example.com/catalogs/reports/v1/catalog.json` is `catalogs/reports/v1/catalog.json` there, and in the manifest's `assets`. So an id has to be an http or https address with a folder and a name that ends in `.json`. The file is not marked immutable, because it may change until it is released.

| File | Holds | Read by |
|---|---|---|
| `catalog.json` | The document, valid against `catalog_definition.json` | Reviewers; `forma-a2ui`; `src/build.rs`, for the Rust builders; the build, which publishes it at its address; the page, only when it sends its catalog in band |
| `types.ts` | For each component: `<Name>Props`, `<Name>Handlers`, `<Name>Derive` when it has `inPage` values, and `<Name>Component`, the settings as an agent writes them | `tsc`, and the server compiler's own declared-props reader. No code |
| `page.ts` | `parts`, and `catalog = createCatalog(parts)`: the rows of the check table, the places, defaults, keys, state, and each rule as one TypeScript expression | The page |
| `server.json` | `keys`, `state`, `derive` and `browserOnly` as data | `forma-a2ui` with `ssr`, beside the document, which has the types and defaults |
| `instructions.md` | This catalog's part of the text for a model: the types it uses, a signature per component, and its own `instructions` | The `agent` feature, as text built into the server. It adds the rules that hold for every catalog (FORMA-514) |

One compiled module per view, for the server, comes from the application's build when it has `ssr`, and is not committed. The manifest names it, with `server.json` beside it (FORMA-570, D42 in [ARCHITECTURE.md](ARCHITECTURE.md)).
For the Basic Catalog the same files are `packages/a2ui/src/generated/basic-{types,props,page,schema}.ts`, `basic-server.json` and `basic-instructions.md`. `scripts/agent-ui-codegen/index.mjs` writes the types and the table, `basic.mjs` beside it the other four. Its document stays upstream's file.

A model reads a signature per component. Nested fields stand one on a line with their sentences, and types, formats, allowed values, defaults and required marks all survive. A format comes with an example: `A fixed value is written as date-time "2026-01-31T09:30:00Z"`. An action comes with its whole event: `Write "select" as {"event": {"name": "select_row", "context": {"row": {"@path": <the path "selected" is bound to>}}}}`.

## 7. What a view and its handlers are given

A view is markup and bindings in the compiler's admitted subset ([subset.md](../../../packages/compiler/docs/subset.md)). It returns one element, reads each value in a function, and computes nothing: `!props.x`, a ternary and `String(x)` are refused with BUILD-610.

| Declared | The view gets | Absent, or of another type |
|---|---|---|
| Text, a date or a time | A string, by the standard's conversion (`a2ui_core.blueprint.md`, "Type Coercion Standards"). Of null, nothing | its default, else absent |
| `media` | The address, if `RenderContext.media` allows it | its default, else absent |
| `number`, `integer` | A finite number. Text that is a number counts, by the rule of the standard functions: `"1.5"`, not `"1.5 kg"`. An `integer` is whole, and `2.5` is none: nothing is rounded | its default, else absent |
| `choice` | One of its values | its default, else absent |
| `boolean` | By the standard's table, so another text is `false` | its default, else `false` |
| `object`, a list | Always there. An entry that is null is left out. So is a row that is not an object, has no key or repeats one, and a plain entry that is bound to a place where nothing is. In a list of booleans that one is `false`, as in a setting | absent fields; no entries |
| `child`, `children`, a list of `child` | The drawn components. Place it as `{props.child}` inside an element, also when it is a field of a row | nothing |
| `action` | `true` when the agent set it | `false` |
| `checks: true` | `invalid`: a rule of severity `error` failed. On a component that has an action it is also true, with an empty `error`, while a rule is not known yet (D57 in [ARCHITECTURE.md](ARCHITECTURE.md)). `error`: the message of the first one. `hint`: the message of the first failed `warning` or `info` | `false`, empty and empty |
| Always | `domId`, unique in the page | |

- **What did not change is the same.** A view reads one value in one place, and only that place runs again when it changes. A list of plain values is the same list while it holds the same, an object is one object for good, and a row keeps its view for as long as its key is there, whatever the data does.
- **A page says where media may come from.** `mountSurface` and `renderSurfaces` take `mediaOrigins`. The default is the page's own origin, and a list takes its place, so name your own origin in it too. An entry may have a path, and it means what it means in the page's policy: `https://media.example/shop/` is all below it. As there, `%2f` and `%5c` in an address separate nothing, so a host that reads one as a slash may serve another folder. `props.source` is the address as it was written, or absent.
- **An address is marked wherever it stands**: bound or not, shared, in a list, in a row. The mark is `w: 'media'` in the page's table, on the row of the text itself, or on the row of the union when it is declared as `bound(media)`. The adapter reads it there. Because the page may refuse any address, the type says `?` for one that the agent must send too.
- **Nothing is made up.** A missing figure is a blank, never 0, and an unknown word is never the first choice. The generated type says `?` wherever that can happen. In development, a value that is there and does not fit is reported once per component and setting, as a warning (`DATA_ERROR`) with its path: `/rows/total` for a field of the rows. It goes to `onReport`, never to the agent.
- **An attribute that may be absent needs a cast.** `value={() => props.value}` fails `tsc` when the type says `?`, because `@getforma/core` does not type an absent value there, though it draws one as no attribute. Until it does (FORMA-541), write `value={() => props.value as string}`, and the same for `placeholder`, `src`, `href`, `title`, `min` and `max`. The compiler accepts the cast and refuses `?? ''`. Text, `data-*` and `aria-*` need none. Three more are typed too narrowly: `poster` takes no function, so write `poster={(() => props.posterUrl) as unknown as string}`. `controls` is not known on `<audio>`, so write that element as `h('audio', { controls: true, src: () => props.url as string })`. The attribute `tabindex` is written `tabIndex`.
- **Only an error makes a control invalid**, and only that disables it. A warning or an info leaves it enabled and shows as `hint`. A plain `false` is an error. For a rule whose condition is a call, the rule's message wins over the result's. For one bound to data, the result's wins (`a2ui_protocol.md`, "`DynamicBoolean` and `CheckRule` Coercion").
- **A server holds a value to its format before it is sent.** The page's table checks `uri` only, so it never refuses a date that a server let through. A date-time may leave out its zone: a date field writes it that way.
- **Handlers run in the browser only.** The adapter listens on the instance's own element. An event from a nested component reaches its parents too, and `key` is the nearest `data-key` in the component's own markup, so an option inside a tab cannot switch the tab. `set` takes a bound setting or a state, and `raise` a setting that holds an action. Both are `RenderContext.bind` and `RenderContext.action` underneath. `raise(name, 'once')` counts a double click as one press, by the rule for Button in section 9. A handler runs under no owner, because what it opens must outlive it. `openDialog` opens a dialog of the component's own markup: see section 9.
- **`set` writes where the agent bound the setting, at once.** A setting with a fixed value, with a call or left out has no place to write to: nothing happens, what the person did stays in the control, and development says so. The same goes for a component that has left. A path that cannot be written is reported as `DATA_ERROR`. Nothing else writes: not a drawing, not a value that comes in.
- **Do not write a list of rows.** `set('rows', props.rows.filter(...))` replaces the agent's list with what the view was given of it. An address that this page refuses, a field that is not declared and a row without a key are then gone from the data, and a boolean that was left out is `false`. While a person types, it also writes back the other rows as they were. For a field in each row, take a child template (`children`) with a field component bound to a relative path: each cell then has a binding of its own. A list of plain values, such as the chosen keys, is written whole and loses nothing but entries that do not fit.
- **`close` is the exception.** A `<dialog>` fires it, for Escape too, and it does not bubble. The adapter listens for it in the capture phase and gives it only to the component whose own markup fired it, so closing a modal inside a modal leaves the outer one open.
- **Typing is never overwritten.** When a handler of an `input` event calls `set` on a bound setting and the field has the focus, the adapter calls `editing(true)` on that binding, and `editing(false)` when the focus leaves that field. An update that arrives between the two waits, for this setting of this component only. **What they typed after their last action on the surface wins over it**: it is written into the data again when they leave the field, or before their next action is sent, whichever comes first. What stood in the field at an action has been sent with it, so there the agent's value counts, and so it does when they typed nothing. Then the field shows what the data holds, and nothing where that is nothing the view can have. An action counts once it goes to the page's listeners, sent or not. A function that runs on the page is none: what it writes in their place counts, as with a button that empties the field, and words that it did not touch stay. The words of a row that moves go with it by its key; without a key a row is its place. A field that the agent bound to another path shows that one, and the words stay where they were written. Where the person changed the same data in another control since, without leaving the field, that counts. Losing the window, or a row that moves, is not leaving. A view does nothing for it, but a field a person types in must write from `input`, not from `change`.
- **A handler may write less than was typed**: `"1."` on its way to `"1.5"`, a text without the blanks around it, a date in another form. The data has what was written at each key. The view follows only what reads exactly like the field, and shows the rest when the person leaves. The `input` handler writes the setting that the field is bound to first: that one is what the field shows. What a handler writes to that setting from another event, such as Enter or a button that empties the field, shows at once. So write what is typed from `input` only: the same write from `keyup` too would show the shorter value between two keys, and `"1."` would never become `"1.5"`. A boolean follows at once, and so does a state. A number needs no more than `set('amount', parseFloat(field.value))`, or `field.valueAsNumber` with `type="number"`: `set` empties the path for `NaN`. `Number('')` is 0, which nobody typed.
- **A field that a person types in binds its value** to the setting that its `input` handler writes: `value={() => props.amount as number}`, or for a `<textarea>` its text. The adapter puts the field back to what the view gave it last, so one that is given nothing is emptied when the person leaves, if its handler wrote less than was typed.
- **What is picked and not typed is never held**: a slider, a checkbox, a radio button, a colour, a file, a `<select>`. It follows the data also while it has the focus.

## 8. Derived values, state, actions, parents and keys

| Concern | Declared as | In the page | On the server |
|---|---|---|---|
| Is this row chosen? | `keyIn(setting)`: the row's key is the setting, or is in it | An expression in `page.ts` | The same rule, from `server.json` |
| One value for another | `when(name, { value: result, ... })`, one case for every value. A case may be another `when`. In a list, `'list.name'` reads the row, and an earlier derived value of it | The same | The same |
| Anything else | `inPage(first)`, and a function under that name in the view file's `derive` | `first` until the server's HTML is taken over, then the function | Always `first` |
| What do the checks say of an empty field? | `inPage(missing(setting))`, in a component with checks | As above. Until then `first` is worked out: `error` while the setting holds nothing | The same sentence |
| What a person changes that is not data | `state: { open: '0' }` | A signal per instance. Handlers `set` it. When `keyIn` reads a state and no row has its key, the state counts as its first value | The first value |
| An action | `action(event, context)`. A context entry names the setting whose value it carries, or is a `[node, sentence]` the agent fills | `raise` sends what the agent wrote | Not involved |
| Parents and children | `allowedParents`, `allowedChildren`: names from this catalog, the Basic Catalog, or `Surface` | Checked by `topology.ts` | Checked by `validate.rs` |
| The key of a list | `rows(key, ...)`, or `keys` for a document from elsewhere. `'@index'` in either when rows have none: each row then has its position as `key` | The key of `createList` | The same |
| Where HTML takes no block | `phrasing: true`: the component's children stand in a `button` or another element that takes text alone | `RenderContext.phrasing` is true in every component inside it, however deep | The same, for a Text of the Basic Catalog: its words, with emphasis and code |

- **`keyIn` reads a text or a list of texts**, because the key of a row is a text. For a rating whose value is a number, declare `inPage(false)` and compare in the function. `when` reads a choice or a boolean: a setting, a state, or in a list a field of the row and an earlier derived value of it. `invalid` is none of these.
- **A rule stands on any list of objects, by its path from the settings** (FORMA-604): `'rows.current'` for a setting that is a list, `'data.rows.said'` for a list in an object, and `'data.rows.cells.said'` for a list in each row of that one. The row that a rule or a function is given is a row of that list, with its key and the values that earlier rules gave it. A `when` reads the same list, named by the same path. `keyIn` over a state is refused for a list in each row of another: a state that names no row counts as its first value, and nobody could say of which of the lists.
- **A function of `derive` is given the page's language and time zone** as its third argument, after the settings and the row, which is `undefined` for a value of the component: `count: (props, _, page) => new Intl.NumberFormat(page.locale).format(props.rows.length)`. They are `locale` and `timeZone` of the `MessageProcessor`, so a number that it writes is the one that `formatNumber` writes on the same surface. A time zone that is absent is the browser's own.
- **A catalog with words of its own takes them from the application by making its functions from them.** The view's file exports a function that makes its `derive` from words, and `derive` itself in English. The catalog's entry lays the functions over the generated parts: `createCatalog({ ...parts, components: { ...parts.components, Table: { ...parts.components.Table, later: tableValues(words) } } })`. Nothing of this is in a page that does not use the catalog. `@getforma/a2ui-data` does it (`createDataCatalog`). The words reach only what the page writes: a server draws the first value.
- **A function in `derive` must give a value whatever is absent.** One that throws is reported as a warning (`DATA_ERROR`) with the component and the rule, and the value is then `first`, until something that it read changes.
- **It may see half a message.** A list may arrive after the settings of the same message, so for a moment a setting can name a key that no row has yet: `props.lines.find(...)?.text ?? ''`. The function then runs again with both.
- **`missing(setting)` is a first value and no rule of its own** (FORMA-681, D89 in [ARCHITECTURE.md](ARCHITECTURE.md)), because what stands under a field changes with what a person does, which only a function can say. It is a text: `error` while the setting holds nothing, which is the sentence of the first check that fails, and `""` while it holds something. To hold nothing is `""`, an empty list, `false`, or no value, and 0 is a number. An object is refused, because nobody could say when one holds nothing. The function of the view has to give the same sentence for an empty field that nobody was in, or the page writes another one when it has taken over: `needs: ({ answer, error }) => (answer ? '' : error)` for a text. For a list it asks for the length: `({ picked, error }) => (picked?.length ? '' : error)`.
- **There are two rules and there will be no third without a new decision.** A value that needs more is `inPage`, or belongs in the data. So no derived value is ever written in Rust by hand. The price is that an `inPage` value is right only once the page runs.
- **An action carries only what the agent wrote.** The standard defines the context as the agent's own entries, resolved. So a component writes the value to a bound setting first, and the agent binds the context to the same path. The document says which, in the component's `metadata.extensions`: `"dev_getforma_actions": { "version": 1, "actions": { "select": { "event": "select_row", "context": { "row": { "setting": "selected" } } } } }`. A context entry is that, or the JSON Schema of a value the agent fills. FORMA-502 can write the binding itself from it.
- **No declaration can say that a setting is Markdown.** The page draws Markdown in one place, the Text of the Basic Catalog, with an `impl` of the package. The server's note for that Text, `markdown`, is written by the generator of the Basic Catalog and is no word of `defineComponent` or `fromDocument`: the view of any other component draws a text as it is written, and a page would refuse what a server had written of it. `Views::new` refuses the note at startup where a server could not keep it.
- Keys, state, derived values and `phrasing` stay out of the document. A published catalog never changes, and how a page draws must be free to.

## 9. The 18 Basic components

Upstream's vendored file is their only declaration. When it changes, the generator runs, and a new setting or value reaches the types, the table and the instructions with no edit. What no longer fits stops the run: a key that is gone, a value with no case.

| Component | Its entry in `basic/catalog.ts`, beside upstream's document |
|---|---|
| Text, Video, AudioPlayer, Row, Column, List, Card, Divider, Button | none |
| CheckBox | `state: { stage: 0 }`, and `wrong`, `problem`, `advice` and `quiet`: `inPage`, for its checks. They are the same four in each of the five fields, in one constant, `judged`. The first value of `quiet`, the line that is seen and not read out, is `missing('value')`, and the others begin with nothing |
| Image | `alt`: `inPage('')`, from `description`, which may be absent. An image without the attribute is read out by its address |
| ChoicePicker | section 4. `group`, the id by which its filter is named: `inPage('')`, from `domId` |
| Tabs | `keys: { tabs: '@index' }`, `state: { open: '0' }`. `tabs.selected` is `keyIn('open')`; `tabs.state` and `tabs.tabindex` are `when('tabs.selected', ...)`. `tabs.tab` and `tabs.panel`, the ids with which a tab and its panel name each other: `inPage('')`, from `domId` and `key` |
| Modal | `state: { open: false, title: '' }`. `title` is the name of the dialog: the label in `@accessibility`, or else read out of the trigger when a person presses it |
| TextField | `multiline`, `secret` and `keyboard`: `when('variant', ...)`. `state: { stage: 0 }`, and the four of CheckBox for its checks |
| DateTimeInput | `type`: `when('enableDate', ...)` over `when('enableTime', ...)`. `shown`, `earliest` and `latest`: `inPage('')`, from `value`, `min` and `max`. The four of CheckBox for its checks. `state: { stage: 0, form: '' }`: beside the stage, the last value that was one |
| Slider | `step`: `inPage('any')`, from `min`, `max` and `steps` (`basic/slider-values.ts`). `empty`: `inPage(false)`, and `said`, what a reader hears: `inPage('')`, both from `value`. A browser moves a slider into its range. The adapter puts it back on its value when `min`, `max` or `step` change, so the view does nothing for it. The state and the four of CheckBox for its checks |
| Icon | `path`: `inPage('')`, from `svgPath`. `name` can be a word or an object with `svgPath`, and the view gets both as `name` and `svgPath`. A word with no `path` is drawn from the default set |

- **Only what is open is in the tree**, as upstream's `tabs_switch_content` and `modal_open_shows_content` require. Tabs draws a panel in `createShow(() => tab.selected, ...)`, and Modal its dialog and content in `createShow(() => props.open, ...)`. What a closed panel held in state is gone. What it held in the data is not.
- **Tabs moves focus from its `keydown` handler**: the arrow keys, Home and End `set` the open tab and focus its button, since only that one can be reached with Tab. When the open tab disappears in an update, the first one opens, as section 8 says of a state whose row is gone.
- **A dialog is opened with `openDialog`, never with `showModal()`.** The browser's top layer covers everything, also the label that says who drew the surface (AS-12). Modal's `click` handler calls `set('open', true)`, then `openDialog(dialog)`, and its close button calls `close()`. Its `close` handler sets `open` back. What `openDialog` does is the table below.
- **What opens a Modal need not be a button.** The agent may name a text or a picture. The view marks the box around it with `data-press`, directly in its element: while nothing in it can take the focus, the box is itself a button, for Enter, Space and a screen reader. While it is empty, because the trigger has not arrived, it is none.
- **Row, Column and List say their settings in attributes**: `data-justify`, `data-align` and `data-direction`, always there and always one of the catalog's words, on `a2ui-row`, `a2ui-column` and `a2ui-list`. A stylesheet arranges them (FORMA-496). Without one everything is there, in order and usable, and nothing is arranged. A List has no `role="list"`, because that role takes only list items, and a child may be a button or a field.

| A dialog that `openDialog` opened | |
|---|---|
| Where it is | In a box of the class `a2ui-surface-layer` at the end of `a2ui-surface-content`, which it cannot leave. That box becomes as high as the dialog needs. A dialog is never higher than the window without the label: what is in it scrolls |
| The label | Stays at the top edge of the window while the surface is there, in front of the dialog. If it has no background of its own it gets the browser's. A page that covers the top of the window itself, with a sticky or fixed header, sets the custom property `--a2ui-top` to that height, on `:root` or on anything around the surface: `--a2ui-top: 64px`. It is a length, so a zero is `0px`. Without it the label is behind the header. The label and the dialog then stay below it, and the dialog is that much lower |
| The rest of the surface | `inert`, for the pointer, the keyboard and a screen reader. So is what arrives in it meanwhile. `basic.css` dims it with the box around the dialog, `.a2ui-surface-layer`, which lies over it. The page around the surface stays as it was, so there is no `aria-modal` |
| Focus | Goes to the dialog, which is read out by its name. Tab goes round in it. Afterwards it goes back to what was pressed, also in Safari, which gives a button that is pressed no focus, else to the first thing in the component that takes it, else to the dialog below or to the surface. Never away from something else on the page. An element that contains the surface, such as a `<main tabindex="-1">`, is not something else: focus on it counts as nowhere, because a click on the label puts it there |
| Escape | Closes it, also when nothing has the focus because the agent took it away, or when a click on the label gave it to something around the surface. Not when the focus is elsewhere on the page, which includes a field in the shadow root of a component that the surface is slotted into. If that root is closed, the focus of anything in it counts as elsewhere, unless the component itself has a `tabindex`: then it counts as the component's. Of several dialogs, the one the person is in |
| Its end | `close()`, Escape, the component leaving, or its part of the view leaving, alone or with an element around it. The view hears `close` for the first two |
| The handlers | Go on hearing what happens in it. `event.currentTarget` is then the dialog |
| A server | Draws nothing for it: no dialog is open before a person opens one |
| A style of its own | `position`, `top`, `max-width`, `max-height`, `overflow` and `box-sizing` of the dialog are set, because the label depends on them. The rest is a stylesheet's. It can keep the close button in sight while a long content scrolls |
| Its name | `aria-label`. An `aria-labelledby` that points at the trigger reads nothing in Chrome, because the trigger is inert then |
- **Button is disabled with `aria-disabled`**, so the Tab key still finds it and a screen reader says why nothing happens. The reason stands inside the button, which is the component's one element, and is hidden there from the button's name.
- **A double click on a Button is one press.** Its second click is dropped when the first one ran the same action of the same Button, and that action is an event, or a function that needs a person's gesture, such as `openUrl`. Nothing else is dropped: not the third click of a quick row, not a click after a refused one, not a click on another Button or a new action that has just come to stand there. Any other function that runs here, such as a step up, counts every click. The action is compared as the agent wrote it, so a double click sends one event also when the data changed between its clicks. `renderer/double-click.ts` does this for `raise('action', 'once')`.
- **Enter held down is one press**, and a control inside the button has its own press. A press that a script makes sends an event too, but never counts as a person's: what needs one, such as `openUrl`, is refused. "On its way" can mean no more here than these: the page knows when an action has left, and nothing in the standard says that the agent took it or is done with it. The application knows whether a run is open, and ignores a press while one is ([ARCHITECTURE.md](ARCHITECTURE.md), D17).
- **A press is lost when its label is replaced under the mouse.** An update that gives a Button another `child`, or a child of another type, between the press and the release takes away the element that was pressed, and a browser then fires no click. New text, new data and a new `variant` lose nothing. `basic.css` ends this for a label that holds no control, with `pointer-events: none` on it. A page without that stylesheet still loses the press.
- **ChoicePicker writes a list of texts in both variants.** Of several, a value that is not among the options stays in the list, because the agent put it there. Of one, it gives way. The filter is not data: it hides options and changes no choice, and it does nothing once `filterable` is gone. The options are a list in the component, as upstream has it, and only their labels can be bound. A list with several values where one can be chosen is the agent's mistake: the first that is an option is shown, and the data stays as it is until a person chooses. HTML from the server marks each of them, because only the page can tell the first one.
- **Slider writes at every step while it is dragged**, not at the end. What else shows the number follows the hand, and the agent hears nothing before an action. With `steps` it writes the number of the step without what a division leaves behind, and the last step is `max` also where 100 is divided in three. Without, it writes thousandths of the range or less, not the fifteen digits of a pixel. The number beside it is what the data holds. Without a number a native slider still stands in the middle. It then has `data-empty`, a reader hears a dash and not that number, and a press where it stands writes it.
- **DateTimeInput converts both ways**, because a native control accepts only its own format: `2026-01-31T09:30:00Z` would draw an empty field. Its `input` handler converts back before `set` (`basic/date-time-values.ts`). HTML from the server shows the field empty until the page runs.
  - A date with a time and a zone names a moment. A control that shows a time shows it on the person's clock, and it is written back with that clock's zone: `2026-01-31T11:00:00+01:00`. An empty field that takes a date and a time is written with a zone if `min` or `max` has one. A time alone, in an empty field, is written without: `min` and `max` do not say on which clock it is meant.
  - A moment that falls outside the years 1 to 9999 on the person's clock is shown as none, because a control has no such date. So a `max` of `9999-12-31T23:59:59Z` is no limit east of UTC either.
  - Anything else is shown as it is written: a value without a zone, a time without a date, and the day of a value where only a day can be picked, so midnight UTC is the same day in New York. What the control does not show stays in the value as it was.
  - Seconds stay, also when they are zero and the browser leaves them out: `two_way_binding_inputs_checkbox_choice_slider_datetime` expects that. Only a value with neither seconds nor a zone stays without them.
  - An hour that the clocks skip becomes the one after it. Of an hour that comes twice, the one with the zone that the value had is written, or else the first. A zone with seconds, from before 1900, cannot be written, so that moment is written in UTC.
  - A `min` or `max` that is no date, such as `soon`, is no limit, and in development it is a warning in `onReport`, as any setting that does not fit.
  - What is no date leaves the field empty. Where a browser has no such control, the field is a line of text, and what is typed there and is no date is written as `""`.
  - A date outside `min` and `max` is written and marked invalid, with the browser's own sentence, whether a person entered it, the agent sent it or a limit moved. The sentence comes from a control that is not on the page (`rangeSentence`), so it is always about the value and the limits of now. It disables nothing: only a check does.
- **The five fields are judged by one rule** (`basic/typed-values.ts`, D84 in [ARCHITECTURE.md](ARCHITECTURE.md)). From the start the sentence of a rule that failed is seen under the field and is its description, but the field is not marked invalid and nothing is read out. It is marked when a person leaves it wrong. An empty field that nobody was in is not, and any other value that came wrong is marked at once. What is marked stays so until it is right. While a person corrects what they typed, the sentence of the rule that fails now is only seen, and it is read out if one still fails when they leave. So a sentence is read out once each time they leave, and never at a letter.
  - In a TextField and a DateTimeInput a person was when they typed something. Who passes through has given no answer.
  - In a ChoicePicker, a CheckBox and a Slider they were when the focus came and went. A choice is whole, so what they choose is judged at once, also without the focus, as a screen reader chooses. On a slider that is when the hand lets go, and each key. The way from one option to the next, or from the filter to an option, does not leave the field, and neither does a press on an option that is let go beside it. A press on the legend, or on the sentence under the field, does.
  - Empty is `""`, no choice, not ticked, and on a slider no number.
  - Another value of the agent's makes the field what it was before anybody was in it. What a person enters does not: a handler writes it with the stage, by `follow`, `chosen` or `visited`.
- **Every input marks its notes in one way**: a box of the class `a2ui-notes` with the id of the component, which describes the control. In it `.a2ui-error` and `.a2ui-hint` have `aria-live="polite"`. Not `role="alert"`: that one interrupts, and a person who goes on to the next field would not hear its name. It is also read out when a surface arrives with it. Button has its notes inside itself, where they are read with it and never by themselves.
- **A view marks its control with `data-control`**, where that is not its own element: the `<input>` in its label, the `<video>` in its box, the list of tabs. What an agent says with `@accessibility` goes there (D33 in [ARCHITECTURE.md](ARCHITECTURE.md)). Name the control with a label, a legend or a text that is seen, and give it no `aria-label` that changes: the agent's would be overwritten.
- **The filter of a ChoicePicker** has the name of the whole picker, also the one an agent gives, or else "Filter". The line `.a2ui-count` under the options says how many are left, such as "3 of 12", when the person stops typing.
- **A number field writes a point for a decimal comma.** `1,234` has two readings: it is written as `1.234` if the person's own language has the comma, and as typed if not. What has marks of both kinds is written as typed, and a `numeric` check then refuses it. A point is always a decimal one: `1.234` is written as it is, also for a person who means one thousand two hundred and thirty-four, and no check on the form of a number sees it. So an agent that asks for an amount gives its `numeric` check a sensible `min` and `max`.
- **A secret is not in the page's markup.** `value` as a binding is also an attribute, which a style sheet and a recorder of the page can read. So the field for `obscured` is filled by `unseen` in `basic/text-values.ts`, and is empty in HTML from the server. `unseen` also answers for the field's `defaultValue`, which the adapter reads to put a field back when a person leaves it. Its text is in the data like any other, and travels where the agent binds it. A browser is asked not to fill in a saved password (`autocomplete="new-password"`): an agent's form is not the application's sign-in.
- **Image, Video and AudioPlayer say whether there is something to see or hear**, as `data-state` on their element: `absent` (no address, or one that the page refuses), `loading`, `ready` or `failed` (`basic/media-values.ts`). The stylesheet finds the state there, and `data-variant` and `data-fit`.
  - An Image shows its description where the picture is missing, which is the browser's own doing. Without a description it is decoration, and a screen reader passes it by.
  - A player says in a sentence that it is not available, but not while its address may still be on its way ([ARCHITECTURE.md](ARCHITECTURE.md) D32). A component of your own asks `RenderContext.awaited(name)` for that. The sentence is one of `MountOptions.messages`, where an application replaces or translates it. The description of an AudioPlayer stands above it and is its name. A Video has no setting for a name but `@accessibility`: without it there is a warning in development.
  - A player never starts by itself. Another address stops it. One that is taken away stops it and empties it, which a browser does not do when only the attribute goes.
- **The default icons are a file of their own** (`basic/icons.ts`), which a page asks for when it draws the first icon that has no path. They are drawn for this package on a grid of 24, with a round pen of 2, and come under its license. The path of an agent or of an application is filled, on the same grid. An icon is 1.5 times as large as the text around it, from the start.
- **What reads a pattern is a file of its own too** (`basic/regex.ts`), which a page asks for with its first `regex` (D57 in [ARCHITECTURE.md](ARCHITECTURE.md)). Until it is there a rule with a pattern is not known: a field is not marked, and a Button is held back. **So is what writes a date** (`basic/date.ts`, D60), which a page asks for with its first `formatDate`: the date is missing for the time of one request, as it is on a page that a server drew until the page has taken over. An application that builds with `@getforma/build` has the three files apart from its page only with `codeSplitting: true`. Without it they are in the page's script, and count there.
- **An icon is decoration, unless a button has nothing else in it.** Then it says its name in words: `shoppingCart` is "shopping cart", and `moreVert` is "more" (`basic/icon-values.ts`). These words are English unless the application gives its own in `MountOptions.messages.icons`, and a path has none. The label an agent gives is better: `@accessibility` on the button, or on the icon. The name stands in `data-name`, so a stylesheet can turn `arrowBack`, `arrowForward`, `send` and the volumes around in a text that runs from right to left (FORMA-496).
- **Text draws the Markdown that an agent wrote in it** (FORMA-622, D60 in [ARCHITECTURE.md](ARCHITECTURE.md)). The catalog has no setting for a heading, so a model writes `## Your order has shipped`, and that is an `h2`. Headings, lists up to 8 deep, emphasis, strong and code are elements and text nodes in the Text's `span` (`basic/markdown.ts`, drawn by `basic/rich-text.ts`). HTML is shown as text, a link as its words and a picture as its description. Tables, quotes and rules are not read.
  - **Words alone are one text in the `span`**, as before: a text that the reader makes one paragraph of, with nothing but words in it, has no `p`. What it shows is the paragraph's words: without the spaces around its lines, and with `\*` as `*`. Two paragraphs are two `p`.
  - **In a Button a text has no block.** HTML takes no heading and no list in a `button`, and a screen reader says the words of a button as one name. So the words of each block stand on a line of their own, with their emphasis and their code: `## Save *now*` is `Save <em>now</em>`. The declaration says it of Button with `phrasing: true`, and it holds for every Text inside, however deep.
  - **`# Title` is an `h1`, also on a page that has one.** A level is what the agent wrote. No setting moves the levels: the same text of the data would be another heading on each page. A surface stands in a frame that is a region with the application's label, so a reader who goes by regions finds the headings of the agent under that label, and one who goes by headings finds two of the first level on a page like the example's, whose own `h1` is "Shopping". An application that minds says so to its model, in its own sentence beside the request: "Write headings from `##` down." The stylesheet sizes an `h1` by `--a2ui-font-size-2xl`, an `h2` by `-xl` and an `h3` by `-l`, so a page makes them as small as it wants.
  - A text of more than 100,000 characters is drawn as written. Each element counts for 1,000 characters of what a surface may draw, but for a paragraph that is alone and has only words. While a text grows, the nodes before the change stay as they are, also the ones that a server wrote.
  - **`plainText` shows a text as it is written**, with its `#` and `*`: `createBasicCatalog({ components: { Text: { impl: plainText } } })`. Such a page still has the reader in its script. A server that draws for it is told the same in one place, `Views::plain("Text")`: without that the page refuses the frame of a text with a sign and draws the surface itself, and nothing is lost but the takeover.
- **An application replaces a part of a component with `createBasicCatalog`**, and passes the result in place of `basicCatalog`. Its own icons: `{ Icon: { later: { path } } }`, where `path` is typed by `IconDerive['path']`, which `./basic` exports. A name for which it gives `''` comes from the default set, and a page that has a path for every name never asks for that set. Such a `path` also has to give `svgPath`, if agents may send one. The server draws the generated entry: no path for an icon.
- `basic/index.ts` calls `createCatalog({ ...parts, functions, root })`, with the replacements laid over `parts.components`. `weight` is on all 18 and is drawn by none: `root` sets it as `flex-grow` on the instance's element, as a style property, which a strict policy allows. The server leaves it out.
- `pending`, the last argument of `fromDocument`, names components that have no view yet, each with its ticket. They are checked and drawn as the fallback. A listed component that has a view stops the run. The Basic Catalog has none: FORMA-489 to FORMA-492 wrote the last twelve.

### How to add a component of the Basic Catalog

The adapter does the rest of section 7, so a component is one file, one line less in a list and its tests. For `Image`:

1. **Write `packages/a2ui/src/basic/Image.tsx`.** It exports `Image(props: ImageProps)`, which returns one element with the class `a2ui-image`. If it needs them, also `on: ImageHandlers` and `derive: ImageDerive`. The types are in `../generated/basic-props`, imported without `.js`.
2. **Take its line out of `pending`** in `basic/catalog.ts`. Its keys, states and rules are there already (the table above). A view that needs another value may add a rule to its own entry there.
3. **Run `node scripts/agent-ui-codegen/basic.mjs`** and commit `generated/basic-page.ts`. When it conflicts in a merge, run it again. Never edit it.
4. **Test it.** Upstream's cases for it run in `packages/a2ui/e2e/conformance.spec.ts`, and each of them has to pass.

| | |
|---|---|
| May import | `h`, `createList` and `createShow` from `@getforma/core`; types from `../generated/basic-props`; for its handlers and `derive`, plain functions in `basic/<name>-values.ts`. Never `basic/<name>.ts`: where file names are compared without their case, as on macOS, `Icon.js` then finds `icon.ts` in place of `Icon.tsx`. The generator refuses it |
| May not import | `engine/`, `renderer/`, another component. A view has no context: what it needs is in `props`, `set` and `raise` |
| Leave alone | `renderer/`, `basic/index.ts`, `generated/`. When the adapter cannot do something, say so in this document first: three others build on it |
| Is tested for you | It compiles for a server, and a view outside the subset fails: `tests/basic/components.test.ts`. `basicCatalog` draws it |
| Test yourself | Values and markup in `tests/basic/<name>.test.ts`; what a person does in `e2e/<name>.spec.ts`, with `rig.draw({ components: [...] })`. `e2e/controls.spec.ts` has a field, tabs, a dialog and a picture to copy from. A new kind of step in upstream's cases goes into `e2e/support/cases.ts` |
| Run | `npx tsc --noEmit -p packages/a2ui`, `npm test -w packages/a2ui`, `npm run build -w packages/a2ui`, `npm run test:browser -w packages/a2ui`, `node scripts/agent-ui-size.mjs --write`. The last one writes the new size of the entry to `scripts/agent-ui-size.json`, which only `--write` lets grow. When that file conflicts in a merge, run it again |

What goes wrong first:

- Read each value in a function: `{() => props.label}`. `!props.x`, a ternary, `String(x)` and `?? ''` do not compile for a server. Declare a rule instead.
- `true` and `false` on `aria-*`: `false` takes the attribute away. Where a reader must hear "false", use a `when` rule that gives the words, as Tabs does.
- Place `{props.child}` once, inside an element. In a part that comes and goes, place it in the branch of a `createShow`.
- `key` is the nearest `data-key` of your own markup. An event of a component inside yours arrives too, with your key around it or none, so ask for the key before you act.
- `event.currentTarget` is your element, or your dialog while that is open. `set` has drawn when it returns: `set('open', true)`, then `openDialog(own.querySelector('dialog'))`.
- An address that is not allowed is absent, and `src` then is no attribute.
- There is one id, `props.domId`, and a text joined to it does not compile. A field manages with it: put the input inside its label, and the hint and the error in one element with the id, for `aria-describedby`. Any further id comes from an `inPage` rule, as in Tabs.

## 10. What happens on a mistake

From one mistake at a time in the prototype. "Generator" means `writeCatalog`, and so the build and the check. Its line and column are those of the call that was wrong, such as `keyIn('selectd')`: each call keeps its own stack. A build that bundles `catalog.ts` before running it leads the place back through its source map: ours prints `catalogs/reports/catalog.ts:9:18  SummaryTable: ...`, a syntax error and an error of the author's own code included.
A message starts with that place, `catalog.ts:9:18: `, and then with the component's name where the generator knows it, `SummaryTable: `. The table leaves both out. `packages/a2ui/tests/build/refusals.test.ts` has every message in full, and `published.test.ts` beside it those about released documents. `forma catalog` prints each with a code that [DIAGNOSTICS.md](../../DIAGNOSTICS.md#catalog-diagnostics) explains.

| Mistake | Found by | Says |
|---|---|---|
| A setting or a row's field misspelt in a view, or renamed in the declaration only | Editor; server compiler | `Property 'titel' does not exist on type 'SummaryTableProps'. Did you mean 'title'?` |
| A handler writes a setting that is not bound, writes the wrong type, or raises what is not an action | Editor | `Argument of type '"selct"' is not assignable to parameter of type '"select"'` |
| A file beside a view has its name but for the case or the ending | Generator | `periodPicker.ts and PeriodPicker.tsx differ only in case or ending, so on some computers one is taken for the other. ...` |
| A setting has no sentence | Editor; generator | `"asOf" has no sentence for the model` |
| The key is no field; a default is not one of the values; a rule names no setting | Editor; generator | `catalog.ts:9:18: rows: the key "key" is not a required text field. There is id, label, total, change` |
| An action in a row, an object or a list | Generator | `an action is a setting of the component, not of a row, an object or a list. Declare it beside them, and let the pressed row write a bound setting first` |
| A default in a shared type, or for the items of a list | Generator | `a default belongs to a setting or a field, not to a shared type or to the items of a list. ...` |
| A default that does not fit its setting, in a document from elsewhere | Generator | `the default "zz" of "size" is not a value that it takes` |
| A default on a bound setting, in either order | Generator | `a bound setting takes no default: the data may hold nothing yet. Say in its sentence what is shown then` |
| A setting, a state or a derived value is named `id`, `component` or `domId`, or `invalid`, `error` or `hint` where there are checks; starts with `@`; or is used twice | Generator | `"id" is a name every component already has. Choose another` |
| A setting, a field or a state has a dot in its name | Generator | `"rows.title" has a dot in it, which stands between a list and a field of its rows. Choose another name` |
| A setting or a field is named with a whole number | Generator | `"1" cannot be the name of a setting or a field: such a key has a meaning of its own in JavaScript. Choose another` |
| A shared type has a name that `types.ts` uses, such as `Handlers` or `<Name>Props` | Generator | `"Handlers" cannot be the name of a shared type: the generated types could not have it beside their own. Choose another` |
| A document marks something other than a text as an address | Generator | `catalog.json#/components/Note/properties/a/x-a2ui-url-context: is only read on a text, or beside a "$ref" to one` |
| A type holds itself, such as a menu in a menu, and a view is to draw it | Generator | `"menu.next" is of the shared type "Menu" and inside it, so it has no end and a view cannot draw it. ...` |
| A rule names no list, or misses a value; an action's context names no setting | Generator | `derive["type"] has no case for "mutuallyExclusive", which "variant" can be` |
| `missing` names no setting, or a state, a child, an action or an object; its component has no checks; it is for a row | Editor for a name that is none; generator. `Views::new` refuses such a note too | `derive["needs"]: missing is what a check of the component says. The component needs checks, and the value is none of a row` |
| A parent or child that is no component | Generator | `allowedParents names "Colum", which is not a component of this catalog or of the Basic Catalog` |
| The note `markdown` on a setting whose place a server cannot keep, such as in a `p`, a heading or a `button` | `Views::new`, before the server listens | `Note: its view shows "body" inside a p, where a browser does not leave a heading or a list, and the notes say that it is Markdown` |
| No view, or no function for an `inPage` value | Generator | `there is no Other.tsx beside the declaration that exports Other` |
| The files were not generated again, after an edit or after an update of the package | The check, in CI, and `extendSchema` at start. A Forma build cannot meet it | `generated/types.ts is out of date` |
| A published document changed under its id | Generator (FORMA-503) | `"https://.../v1/catalog.json" is published, and a published catalog never changes: pages in use were built with it. Since published/v1.json, SummaryTable.title.description was "..." and is "...". Give the changed catalog the id "https://.../v2/catalog.json" and keep published/v1.json, or take the change back` |
| A released document was edited or deleted | `forma catalog check`, which compares `published/` with the last commit (FORMA-504). Nothing else can tell | `published/v1.json was there in commit 3f2a1c9b04de` |
| Another catalog was released under the version | Generator | `published/v1.json already holds "https://.../reports/v1/catalog.json", and a released document is never replaced. Give this catalog a version that no file there has: "https://.../figures/v2/catalog.json"` |
| An id without a version | Generator | `the id "https://example.com/reports.json" has no version of the form v1 or v1_0. ...` |
| A file in `published/` that is no catalog, or has another version's name | Generator | `published/v2.json holds "https://.../v1/catalog.json". A released document is kept under the version of its id: that is published/v1.json` |
| A view that a server cannot draw, in a build with `ssr` | The build | `catalogs/reports/SummaryTable.tsx:8:21  BUILD-610  ...`, the compiler's own diagnostic, with its fix. Or mark the component `browserOnly` |
| A view that cannot be parsed, or is exported as something other than a function, in a build with `ssr` | The build | `catalogs/reports/SummaryTable.tsx:1:1  BUILD-602  ... could not be parsed (Unexpected token (7:15))`: the place is the one in the message. Correct the file, or mark the component `browserOnly` if it is a `ComponentImplementation` |
| An id that is no address to serve a file at | The build | `"reports/v1" is not an address the catalog can be served at. ...` |
| `catalogs` in build.ts, and no `@getforma/a2ui` in the application | The build | `BUILD-809 catalogs needs @getforma/a2ui, ... Install @getforma/a2ui in the application that has the catalog, or take the catalog out of catalogs` |
| `bound` forgotten on data | **Nobody.** It shows in the diff of `catalog.json` | |
| An agent sends a wrong setting; or it binds data of the wrong shape | `check.ts` and `check.rs`; the adapter | the message is refused; a blank, and a warning in development |

**Published ids.** When a catalog is released, its document is copied to `published/v1.json` beside `catalog.ts`. The generator refuses to write a document that has the id of a file there and other content. A sentence is part of the document, so a better sentence is a new version too. How a file is laid out, and the order of its members, components, required settings and choices, is no change. The version is the last part of the id's path that reads `v1` (or `v1_0`, as upstream writes it), and the file has its name. So a catalog that gets another name or host also takes the next free version. The folder also holds the older documents a server still accepts, and the build goes on serving each at its address. The server reads them with `Catalog::from_json` and gives them to `ServedCatalogs::older` with the end of their window.

## 11. What ships in the page, and without the Forma build

**In the page:** the views and handlers, the rows of the check table, keys, defaults and rules (710 bytes gzip for all of SummaryTable), and once the adapter in `renderer/compiled.ts` and beside it (2,900). A page with one component of its own, with two settings, is 20,720 bytes gzip in all, of which 17,550 are the engine and the renderer. A catalog that is imported and not used adds nothing.
**Only in development:** the sentences about a value that does not fit. They stand behind `process.env.NODE_ENV`, which every bundler replaces.
**Not in the page:** `catalog.ts`, `define.ts`, `build/`, every sentence, type and event name, `server.json` and `instructions.md`. `catalog.json` is a chunk of its own, loaded only when a page sends its catalog in band.

**Without the Forma build** a developer still declares and generates, with `writeCatalog(declared, import.meta.dirname)` in a three-line script. Node 22.18 and later runs `catalog.ts` as it is. Any bundler that turns JSX into `h` calls builds the page, and a view may also be written as `h()` calls. The prototype's page ran in Chrome with and without Forma's plugin. A `Catalog` is a plain object too, so a hand-written `ComponentImplementation` needs no generator. What is lost: files written again on save, HTML from the server, and the size check of the route.

## 12. What was run, and what is left

The prototype declared SummaryTable, and ChoicePicker, Tabs, Modal, TextField, DateTimeInput, Slider, Icon, Text and Column from upstream's file, over the merged generator and the unchanged compiler. All ten views compiled for the server with no diagnostics. The Rust side drew one surface of SummaryTable, Tabs, ChoicePicker and Column with null, repeated, keyless and mistyped rows. Chrome adopted it with its first element kept and no error, and the same page mounted without it had the same rows, inputs and tabs. Writes, the action, the filter, a press inside a tab and a change to one cell were checked. In Chrome alone: only the open tab and the open modal in the tree, the arrow keys, Escape in a modal inside a modal, focus back on the trigger, fewer tabs than the open one, a warning against an error, an update in the middle of a word, dates with and without a zone, and `createBasicCatalog` with other icons and another Text. The table and a JSON Schema validator agreed on 13 components, 8 of them wrong. All 18 upstream components were read.

Since FORMA-488 every view compiles for the server in CI, those of the example catalogs too (`packages/a2ui/tests/basic/components.test.ts`). Left to others: property tests that the page's expressions and Rust's rules agree (FORMA-508); the 20 requests of the model evaluation on this text (FORMA-515).
Views import their types without `.js`, which the compiler's reader does not resolve, and write `as HTMLElement` on a list row until `@getforma/core` types a row as an element (FORMA-541).
Not in the vocabulary until an application needs one: its own functions, a parent from a third catalog, and ranges.
