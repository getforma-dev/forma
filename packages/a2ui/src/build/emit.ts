/** The TypeScript and the data that are written for a catalog: the types a view draws with, the page's parts, and the server's notes. */
import type { CheckTable } from './checks.ts';
import { isAbsent, type Given, type GivenField } from './derive.ts';
import { CHECKED, EVERY, listAt, type Derived, type ReadCatalog, type ReadComponent } from './read.ts';
import { doc, key, literal, placeName, tableRows } from './typescript.ts';

const block = (fields: readonly string[]): string => (fields.length === 0 ? '{}' : `{ ${fields.join('; ')} }`);
type Entry = string | number | boolean | { readonly missing: string };
const entries = (record: Readonly<Record<string, Entry>>): string => `{ ${Object.entries(record).map(([name, value]) => `${key(name)}: ${typeof value === 'object' ? entries({ ...value }) : literal(value)}`).join(', ')} }`;

/** The fields that a rule gives each row of a list, by the list's dotted path. */
type Worked = (list: string) => readonly string[];
const NOTHING: Worked = () => [];

/** The TypeScript type of a value. `path` is its name, with a dot before each field: the rows of a list there have what `worked` gives them beside their own. */
function typeOf(type: Given, path = '', worked = NOTHING): string {
  if (type.kind === 'object') return block(type.fields.map(field => typed(field, `${path}.${field.name}`, worked)));
  if (type.kind === 'list') {
    const item = type.item.kind === 'object' ? block([...type.item.fields.map(field => typed(field, `${path}.${field.name}`, worked)), ...worked(path)]) : typeOf(type.item);
    return / \| /.test(item) && type.item.kind !== 'object' ? `(${item})[]` : `${item}[]`;
  }
  return type.values?.map(literal).join(' | ') ?? type.kind;
}
const typed = (field: GivenField, path = field.name, worked = NOTHING): string => `${key(field.name)}${isAbsent(field) ? '?' : ''}: ${typeOf(field.type, path, worked)}`;
const typedRule = ({ name, type, absent }: Derived): string => `${key(name)}${absent ? '?' : ''}: ${typeOf(type)}`;

/** The type of one row of the list at a dotted path: `TableProps['data']['rows'][number]['cells'][number]`. */
function rowOf({ name, settings }: Pick<ReadComponent, 'name' | 'settings'>, list: string): string {
  return list.split('.').reduce((written, part, index, parts) => {
    const here = listAt(settings, parts.slice(0, index + 1).join('.')).type;
    return `${written}[${literal(part)}]${here?.kind === 'list' ? '[number]' : ''}`;
  }, `${name}Props`);
}

/** For each component with a view: `<Name>Props`, `<Name>Handlers`, and `<Name>Derive` for the functions of its `inPage` values. */
export function emitProps(components: readonly ReadComponent[]): string {
  return components.filter(({ browserOnly }) => !browserOnly).map(component => {
    const { name, doc: about, settings, state, derived, checks } = component;
    const states = Object.entries(state).map(([own, first]) => `${key(own)}: ${typeof first}`);
    const worked: Worked = path => derived.filter(({ list }) => list === path).map(typedRule);
    const lines = [
      ...settings.map(field => `${doc(field.doc, '  ')}  ${typed(field, field.name, worked)};\n`),
      ...states.map(field => `  /** State of the page. */\n  ${field};\n`),
      ...derived.filter(({ list }) => list === undefined).map(rule => `  /** Worked out from the others. */\n  ${typedRule(rule)};\n`),
      ...Object.entries({ ...(checks && CHECKED), ...EVERY }).map(([own, kind]) => `  ${own}: ${kind};\n`),
    ];
    const written = [...settings.filter(({ bound }) => bound).map(field => `${key(field.name)}: ${typeOf(field.type)}`), ...states];
    const raised = settings.filter(({ type }) => type.kind === 'boolean' && type.role === 'action').map(field => literal(field.name));
    const later = derived.filter(({ first }) => first !== undefined)
      .map(({ target, list, type }) => `  ${key(target)}: (props: ${name}Props, row: ${list === undefined ? 'undefined' : rowOf(component, list)}, page: PageLocale) => ${typeOf(type)};\n`);
    return `${doc(about)}export interface ${name}Props {\n${lines.join('')}}\n`
      + `export type ${name}Handlers = Handlers<${name}Props, ${block(written)}, ${raised.join(' | ') || 'never'}>;\n`
      + (later.length > 0 ? `export interface ${name}Derive {\n${later.join('')}}\n` : '');
  }).join('\n');
}

/** Where a page's file stands, and what it imports. */
export interface PageLayout {
  readonly header: string;
  /** The module with `component`, `createCatalog` and the types of the parts. */
  readonly runtime: string;
  readonly types: string;
  readonly views: string;
  readonly document: string;
  /** The catalog's rows, written into the page. A string names a module that has them already, as `A2UI_BASIC_MEMBERS`. */
  readonly rows: { readonly id: string; readonly table: CheckTable } | string;
}

/** The page's half of a catalog: its table, and for each component its place, its view and what the view is drawn with. */
export function emitPage({ id, components }: ReadCatalog, { header, runtime, types, views, document, rows }: PageLayout): string {
  const drawn = components.filter(({ pending, browserOnly }) => !pending && !browserOnly);
  const withView = components.filter(({ pending }) => !pending);
  const local = (name: string, part: 'on' | 'derive'): string => `${name.slice(0, 1).toLowerCase()}${name.slice(1)}${part === 'on' ? 'On' : 'Derive'}`;
  const own = typeof rows !== 'string';

  const parts = components.map(component => {
    const { name, settings, derived, state, keys, exports, pending, browserOnly, phrasing, allowedParents, allowedChildren } = component;
    const place = placeName(`${name}Component`);
    const limits = Object.entries({ allowedParents, allowedChildren }).flatMap(([limit, all]) => (all ? [`${limit}: [${all.map(literal).join(', ')}]`] : []));
    const placed = [`at: ${own ? rows.table.definitions.get(`${name}Component`) : place}`, ...limits, ...(phrasing ? ['phrasing: true'] : [])];
    if (pending) return `    ${name}: { ${placed.join(', ')} },\n`;
    if (browserOnly) return `    ${name}: { ${[...placed, `impl: ${name}`].join(', ')} },\n`;

    const inside = Object.fromEntries(settings.flatMap(each => (each.inside === undefined ? [] : [[each.name, each.inside]])));
    const first = Object.fromEntries(derived.flatMap(each => (each.first === undefined ? [] : [[each.target, each.first]])));
    const rules = derived.flatMap(({ target, list, expression }) => (expression === undefined ? [] : [
      `        ${key(target)}: ${list === undefined ? 'props' : `(props, row: ${rowOf(component, list)}${/\bhas\(/.test(expression) ? ', has' : ''})`} => ${expression},\n`,
    ]));
    const some = (field: string, record: Readonly<Record<string, Entry>>): string[] => (Object.keys(record).length > 0 ? [`${field}: ${entries(record)}`] : []);
    const lines = [
      ...placed, `draw: ${name}`, ...(exports.on ? [`on: ${local(name, 'on')}`] : []),
      ...some('keys', keys), ...some('defaults', defaultsOf(settings)), ...some('inside', inside), ...some('state', state),
      ...(rules.length > 0 ? [`derive: {\n${rules.join('')}      }`] : []),
      ...some('first', first), ...(exports.derive ? [`later: ${local(name, 'derive')}`] : []),
    ];
    return `    ${name}: /* @__PURE__ */ componentParts<${name}Props>({\n${lines.map(line => `      ${line},\n`).join('')}    }),\n`;
  });

  const names = [...(drawn.length > 0 ? ['componentParts'] : []), ...(own ? ['createCatalog', 'extendSchema'] : [])];
  const imports = [
    names.length > 0 ? `import { ${names.join(', ')}, type CatalogParts } from '${runtime}';\n` : `import type { CatalogParts } from '${runtime}';\n`,
    own ? '' : `import { A2UI_BASIC_MEMBERS, ${components.map(({ name }) => placeName(`${name}Component`)).join(', ')} } from '${rows}';\n`,
    drawn.length > 0 ? `import type { ${drawn.map(({ name }) => `${name}Props`).join(', ')} } from '${types}';\n` : '',
    ...withView.map(({ name, exports, browserOnly }) => {
      const more = browserOnly ? [] : [...(exports.on ? [`on as ${local(name, 'on')}`] : []), ...(exports.derive ? [`derive as ${local(name, 'derive')}`] : [])];
      return `import { ${[name, ...more].join(', ')} } from '${views}/${name}.js';\n`;
    }),
  ];
  const schema = own ? `/* @__PURE__ */ extendSchema(${literal(rows.id)}, [\n${tableRows(rows.table).map(row => `    ${row}`).join('')}  ])` : 'A2UI_BASIC_MEMBERS';
  return `${header}
${imports.join('')}
export const parts: CatalogParts = {
  id: ${literal(id)},
${own ? `  // Added to the ${rows.table.base} rows of A2UI_SCHEMA. The comment on a row is its place.\n` : ''}  schema: ${schema},
  components: {
${parts.join('')}  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('${document}', { with: { type: 'json' } }).then(module => module.default),
};
${own ? '\nexport const catalog = /* @__PURE__ */ createCatalog(parts);\n' : ''}`;
}

/** What a view gets for a setting that the agent left out, by dotted path. A boolean is `false` without being told. */
function defaultsOf(fields: readonly GivenField[], path = ''): Record<string, string | number | boolean> {
  return Object.assign({}, ...fields.map(({ name, type, default: fallback }) => {
    const group = type.kind === 'list' ? type.item : type;
    return {
      ...(fallback !== undefined && fallback !== false && { [path + name]: fallback }),
      ...(group.kind === 'object' && defaultsOf(group.fields, `${path}${name}.`)),
    };
  })) as Record<string, string | number | boolean>;
}

/** The keys, the states and the rules as data, for HTML from the server. A component without any is left out. */
export const emitServer = (components: readonly ReadComponent[]): string =>
  `${JSON.stringify(Object.fromEntries(components.filter(({ drawing }) => Object.keys(drawing).length > 0).map(({ name, drawing }) => [name, drawing])), null, 2)}\n`;
