// Random surfaces for gate G5: each is valid by the documents of the catalogs, and nobody has thought of it. The number of
// one is its seed, so the same number is the same surface on every machine and in every run.
import { isFields, readUpstreamJson, type Fields } from '../../../tests/conformance/suites.js';
import type { Surface } from '../../pages/parity.js';
import { HERE } from '../page.js';
import { BASIC, CATALOGS, type CatalogDocument } from './server.js';
import { surface, type Component } from './surfaces.js';

const COMMON = readUpstreamJson('specification/v1_0/json/common_types.json').$defs as Record<string, Fields>;

const TEXTS = [
  'Orders', 'Three orders are ready.', '', ' ', '  spaces  around  ', '0', 'null', 'a\nb', '\nfirst line is empty', 'a\r\nb\rc', '\ttab', 'nul\0here',
  '<b>bold</b> & "quoted" \'single\'', '</script><script>alert(1)</script>', '<!--f:l0-->', '<!--/f:t0--> --> ]]>', '&amp; &lt; &#39; &nope;', '</textarea></div>', '\\${not} ${/an/expression}',
  'Größe', 'e\u0301 und \u00e9', '注文は三件です', 'الطلبات جاهزة', 'שלום world', 'हिन्दी', '👩‍👩‍👧 🇩🇪 👍🏽', '\u200b', '\u200bx', '\ufeffx', 'a\u2028b\u2029c', '\u202eabc', 'z\u0336\u0327\u0335', '𝒳', '\ufffd',
  'Assistant', 'ASSISTANT!', 'Ａssistant', 'long '.repeat(80), 'x'.repeat(300),
];
const NUMBERS = [0, 1, 2, 3, 5, 10, 42, 100, -1, 0.1, 0.5, 1.25, 1e21, 1e-7, -0, 1234567.891, 9007199254740991, 0.30000000000000004];
const DATES = ['2026-12-24', '2026-02-30', '2026-12-24T10:30:00Z', '2026-12-24T10:30:00+02:00', '2026-12-24T10:30', '10:30:00', '', 'tomorrow'];
const ADDRESSES = [
  '/media/picture-96x96-150.svg', `${HERE}/media/picture-300x300-30.svg`, 'media/picture-160x160-20.svg?w=1#top', '/media/missing-picture.svg', '/media/tone.wav', '/x/../media/picture-96x96-150.svg',
  './media/picture-96x96-150.svg', `${HERE.toUpperCase()}/media/picture-96x96-150.svg`, `${HERE}:443/media/%2e/picture-96x96-150.svg`, '/media/größe.svg', 'https://elsewhere.example/a.png', '//page.test/a.png', 'javascript:alert(1)', 'data:image/svg+xml,x', '',
];
const PATTERNS = ['^[a-z]+$', '\\d{2,}', '^.{0,5}$', '[^<]', '(?:a|b)+', '^$'];
const IDS = ['part', 'größe', '項目', '_x', 'Name', 'ж'];
/** What a call may give, by what a setting takes. The first four are worked out on both sides, and the others are late. */
const CALLS: Record<string, readonly string[]> = {
  string: ['formatString', 'formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize'],
  boolean: ['and', 'or', 'not', 'required', 'length', 'numeric', 'email', 'regex'],
};
/** A button in a button is no HTML that a parser keeps, so what holds one is put in no button. The case has a surface of its own. */
const HOLDS_BUTTON = new Set(['Button', 'Tabs', 'Modal', 'Popup', 'Sections', 'PeriodPicker', 'SummaryTable']);
/** Where a component says what is chosen, and what of: `[chosen, list, name of an entry]`. */
const CHOICES: Readonly<Record<string, readonly [string, string, string]>> = { ChoicePicker: ['value', 'options', 'value'], PeriodPicker: ['chosen', 'periods', 'name'] };

/** Whether a catalog lets a component stand in a parent. */
const mayStandIn = (component: object | undefined, parent: string): boolean => {
  const { allowedParents } = component as { allowedParents?: string[] };
  return allowedParents === undefined || allowedParents.includes(parent);
};

/** The schemas that hold the settings of a component. */
const partsOf = ({ allOf, ...schema }: Fields): Fields[] => (Array.isArray(allOf) ? (allOf as Fields[]).filter(each => !('$ref' in each)) : [schema]);
const takesChildren = (schema: Fields): boolean => /\/(?:Child|ChildList)"/.test(JSON.stringify(schema));

/** Where bindings look: the data, or the rows that a template repeats something for. All rows get what a binding needs. */
interface Data { readonly rows: Fields[]; readonly isRoot: boolean }
interface Place { readonly data: Data; readonly depth: number; readonly inButton: boolean; readonly parent: string }

export function random(seed: number): Surface {
  // mulberry32
  let state = Math.imul(seed + 1, 0x9e3779b1);
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (count: number): number => Math.floor(next() * count);
  const pick = <T>(all: readonly T[]): T => all[below(all.length)] as T;
  const chance = (of: number): boolean => next() < of;

  const [basic, controls, reports] = CATALOGS as [CatalogDocument, CatalogDocument, CatalogDocument];
  const own = pick([basic, basic, basic, controls, reports]);
  const components: Component[] = [];
  const root: Fields = {};
  const top: Data = { rows: [root], isRoot: true };
  let names = 0;
  let left = 6 + below(30);
  /** What may stand in another place once more: a component that is whole, for the same data. */
  const whole: { id: string; data: Data; holdsButton: boolean; of: object | undefined }[] = [];

  /** Binds to a new place in the data, which gets what `make` gives, or now and then something else or nothing. */
  function bind(data: Data, make: () => unknown): Fields {
    const name = `v${names += 1}`;
    const into = !data.isRoot && chance(0.2) ? top : data;
    for (const row of into.rows) if (!chance(0.1)) row[name] = chance(0.1) ? pick<unknown>([null, 7, true, 'text', [], {}, [1, 'two'], { b: 1, 2: 'x', a: null }]) : make();
    return { '@path': into === data && !data.isRoot ? name : `/${name}` };
  }
  const address = (): string => (chance(0.6) ? ADDRESSES[below(5)] as string : pick(ADDRESSES));

  function call(name: string, place: Place): Fields {
    const { properties } = basic.functions?.[name] as { properties: { args: Fields } };
    const args = objectOf(properties.args, place, name);
    if (name === 'formatString') args.value = template(place);
    return { '@call': name, ...(own.catalogId !== BASIC && { catalogId: BASIC }), args };
  }
  function template(place: Place): string {
    const parts = Array.from({ length: 1 + below(3) }, () => {
      const path = bind(place.data, () => pick<unknown>([...TEXTS, ...NUMBERS]))['@path'] as string;
      return pick([pick(TEXTS).replace(/\\?\$\{/g, '{'), `\${${path}}`, `\${${path}}`, own.catalogId === BASIC && chance(0.3) ? `\${formatNumber(value:\${${path}})}` : ' and ']);
    });
    return parts.join('');
  }

  /** A value that a setting takes, as its schema says. `hint` is the name of the setting. */
  function value(schema: Fields, place: Place, hint: string, document: Pick<CatalogDocument, '$defs'> = own): unknown {
    const { $ref: ref, 'x-a2ui-url-context': context } = schema;
    if (typeof ref === 'string') {
      const name = ref.slice(ref.lastIndexOf('/') + 1);
      const literal = context === 'media' || /url|film|still|sound|source|link/i.test(hint) ? address : hint === 'pattern' ? () => pick(PATTERNS)
        : hint === 'currency' ? () => pick(['USD', 'EUR', 'JPY']) : hint === 'format' ? () => pick(['yyyy-MM-dd', 'MMM d', 'h:mm a']) : /date/i.test(hint) ? () => pick(DATES) : () => pick(TEXTS);
      const dynamic = (kind: string, make: () => unknown): unknown => {
        if (chance(0.45)) return bind(place.data, make);
        // Calls in calls end, and an address is no work of a function here.
        return CALLS[kind] !== undefined && literal !== address && place.depth < 9 && chance(0.25) ? call(pick(CALLS[kind]), { ...place, depth: place.depth + 2 }) : make();
      };
      switch (name) {
        case 'DynamicString': return dynamic('string', literal);
        case 'DynamicNumber': return !place.data.isRoot && chance(0.1) ? { '@call': '@index', args: { offset: 1 } } : dynamic('number', () => pick(NUMBERS));
        case 'DynamicBoolean': return dynamic('boolean', () => chance(0.5));
        case 'DynamicStringList': return dynamic('list', () => Array.from({ length: below(3) }, () => pick(['a', 'b', 'c', 'May', 'June'])));
        case 'DynamicValue': return dynamic('any', () => pick<unknown>([...DATES, ...NUMBERS]));
        case 'Child': return component({ ...place, depth: place.depth + 1 });
        case 'ChildList': return children(place);
        case 'Action': return { event: { name: 'pressed', ...(chance(0.5) && { context: { what: bind(place.data, () => pick(TEXTS)) } }) } };
        case 'Weight': return pick([0, 1, 2, 0.5, 1.25, 1e-7, 3]);
        case 'FunctionCall': case 'CheckRule': case 'AccessibilityAttributes': case 'DataBinding': throw new Error(`${name} has a place of its own`);
        default: return value(document.$defs?.[name] as Fields, place, hint);
      }
    }
    if (Array.isArray(schema.enum)) return pick(schema.enum);
    if ('const' in schema) return schema.const;
    // A limit of a date: what it holds as it stands has a format, and what it is bound to need not.
    if (Array.isArray(schema.allOf)) return chance(0.5) ? bind(place.data, () => pick(DATES)) : pick(['2026-12-01', '2026-12-31T23:59:00Z', '08:15:00Z']);
    if (Array.isArray(schema.oneOf)) {
      const forms = schema.oneOf as Fields[];
      const [first = {}] = forms;
      const isBound = forms.some(({ $ref }) => String($ref).endsWith('/DataBinding'));
      // An icon by its name, by a path, or bound.
      if (hint === 'name') return chance(0.7) ? value(first, place, hint) : chance(0.5) ? { svgPath: 'M4 4h16v16H4z' } : bind(place.data, () => pick(['home', 'search', 'nothing']));
      const plain = { ...place, depth: 99 };
      return isBound && chance(0.6) ? bind(place.data, () => value(first, plain, hint)) : value(first, isBound ? plain : place, hint);
    }
    switch (schema.type) {
      case 'string': return schema.format === 'date' ? pick(['2026-05-01', '2026-06-30']) : schema.format === 'date-time' ? '2026-12-24T10:30:00Z'
        : /^(?:id|name|value)$/.test(hint) ? `${pick(['a', 'b', 'c', 'ü', ' x"'])}${chance(0.8) ? names += 1 : ''}` : hint === 'pattern' ? pick(PATTERNS) : /source|url/.test(hint) ? address() : pick(TEXTS);
      case 'number': return pick(NUMBERS);
      case 'integer': return Math.max(Number(schema.minimum ?? 0), below(12));
      case 'boolean': return chance(0.5);
      case 'array': return Array.from({ length: Number(schema.minItems ?? 0) + below(3) }, () => value(schema.items as Fields, place, hint));
      case 'object': return objectOf(schema, place, hint);
      // Anything at all.
      default: return chance(0.5) ? bind(place.data, () => pick(TEXTS)) : pick<unknown>([...TEXTS, ...NUMBERS]);
    }
  }

  function objectOf(schema: Fields, place: Place, _hint: string): Fields {
    const { properties = {}, required = [], anyOf } = schema as { properties?: Record<string, Fields>; required?: string[]; anyOf?: { required: string[] }[] };
    const needed = new Set([...required, ...(anyOf ? pick(anyOf).required : [])]);
    return Object.fromEntries(Object.entries(properties).filter(([name]) => needed.has(name) || chance(0.4)).map(([name, each]) => [name, value(each, place, name)]));
  }

  function children(place: Place): unknown {
    const deeper = { ...place, depth: place.depth + 1 };
    if (chance(0.7)) {
      const ids = Array.from({ length: chance(0.1) ? 0 : 1 + below(3) }, () => {
        const again = whole.filter(({ data, holdsButton, of }) => data === place.data && !(holdsButton && place.inButton) && mayStandIn(of, place.parent));
        return again.length > 0 && chance(0.1) ? pick(again).id : component(deeper);
      });
      return ids;
    }
    // A list whose rows are objects, or for a text the words themselves.
    const rows: Fields[] = [];
    const path = bind(place.data, () => {
      const list: Fields[] = Array.from({ length: below(4) }, (_, at) => ({ id: chance(0.8) ? `row ${at}` : pick<unknown>(['row 0', 'ü/~', 7, null, true]) }));
      rows.push(...list);
      return list;
    })['@path'];
    return { componentId: component({ ...deeper, data: { rows, isRoot: false } }), path };
  }

  /** Makes a component and all that is in it, and gives its id. */
  function component(place: Place): string {
    left -= 1;
    const isLast = left <= 0 || place.depth >= 6;
    const usableOf = ({ components }: CatalogDocument): string[] => Object.keys(components)
      .filter(name => mayStandIn(components[name], place.parent) && !(isLast && takesChildren(components[name] as Fields)) && !(place.inButton && HOLDS_BUTTON.has(name)));
    const from = own !== basic && usableOf(own).length > 0 && chance(0.5) ? own : basic;
    const usable = usableOf(from);
    // What holds others is chosen more often as long as there is room, and nearly always for the root: it is the whole surface.
    const holding = usable.filter(name => takesChildren(from.components[name] as Fields));
    const name = holding.length > 0 && chance(place.depth === 0 ? 0.95 : place.depth < 2 ? 0.8 : 0.4) ? pick(holding) : pick(usable);
    const id = place.parent === 'Surface' ? 'root' : `${pick(IDS)}${names += 1}`;
    const start = components.length;
    const inside = { ...place, parent: name, inButton: place.inButton || name === 'Button' };
    const settings = Object.assign({}, ...partsOf(from.components[name] as Fields).map(schema => objectOf(schema, inside, name))) as Fields;
    // Mostly what the list has, and now and then more than one where one can be chosen.
    const [chosen = '', list = '', entry = ''] = CHOICES[name] ?? [];
    const known = Array.isArray(settings[list]) ? (settings[list] as Fields[]).map(each => each[entry]) : [];
    if (known.length > 0 && chance(0.8)) {
      const make = (): unknown[] => Array.from({ length: pick([0, 1, 1, 2, 3]) }, () => pick(known));
      settings[chosen] = chance(0.8) ? bind(place.data, make) : make();
    }
    // A weight is for what stands in a Row or a Column.
    if (!/^(?:Row|Column)$/.test(place.parent)) delete settings.weight;
    const isChecked = JSON.stringify(from.components[name]).includes('/Checkable"');
    const template = Object.values(settings).some(each => isFields(each) && 'componentId' in each);
    components.push({
      ...settings, id, component: name, ...(from.catalogId !== own.catalogId && { '@catalogId': from.catalogId }),
      ...(isChecked && chance(0.5) && { '@checks': Array.from({ length: 1 + below(2) }, () => ({ condition: chance(0.15) ? bind(place.data, () => pick<unknown>([true, false, { valid: false, severity: pick(['error', 'warning', 'info']), message: 'From the data' }])) : call(pick(CALLS.boolean as string[]), { ...inside, depth: 8 }), ...(chance(0.7) && { message: pick(TEXTS) }) })) }),
      ...(chance(0.2) && { '@accessibility': { ...(chance(0.7) && { label: value({ $ref: '/DynamicString' }, { ...inside, depth: 8 }, 'label') }), ...(chance(0.4) && { description: value({ $ref: '/DynamicString' }, { ...inside, depth: 8 }, 'description') }), ...(chance(0.2) && { live: pick(['off', 'polite', 'assertive']) }), ...(chance(0.15) && { hidden: value({ $ref: '/DynamicBoolean' }, { ...inside, depth: 8 }, 'hidden') }) } }),
      ...(template && chance(0.5) && { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: pick(['id', 'id', 'id', 'nothing', '.']) } } } }),
    });
    whole.push({ id, data: place.data, of: from.components[name], holdsButton: components.slice(start).some(each => HOLDS_BUTTON.has(each.component)) });
    return id;
  }

  component({ data: top, depth: 0, inButton: false, parent: 'Surface' });
  const id = `random-${seed}${chance(0.1) ? ' <ü>"' : ''}`;
  return surface(id, own.catalogId, components, root);
}
