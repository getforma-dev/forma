// Takes out of a recording what a person or an agent wrote, and leaves how it is built. A word stays only when it is
// known to say nothing about anybody: it is a standard's, or a name in a catalog of the page, in a place for such a
// name. Everything else gets a stand-in of the same length, with letters for letters and digits for digits. One text
// always has the same stand-in, and two texts have two, so an id still finds its component and a choice its option.
// Verified by: packages/a2ui/tests/inspector/scrub.test.ts > "a name, an address, a card number and a token are in no place of a scrubbed file"
import { check, type Look } from '../../../shared/check.js';
import type { Catalog } from '../engine/catalog.js';
import { isObject, nestsDeeper, own } from '../engine/json.js';
import { pointerTo } from '../engine/check.js';
import { indexOf } from '../engine/data-model.js';
import type { Action } from './engine.js';
import { failureCodes, isKnownWarning, REPORT_CODES } from './explain.js';
import type { Named } from './meter.js';
import type { Recording } from './recording.js';
import { BRIDGE_KEYS, EVENT_KEYS, EVENT_TYPES, KINDS } from './words.js';

type Fields = Record<string, unknown>;

const LETTERS = 'xyzabcdefghijklmnopqrstuvw';
const DIGITS = '123456789';
/** A message that was refused may nest deeper than any that is read. */
const DEEPEST = 100;
const OPERATIONS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];
/** Members of an event, a request and a message that hold data from its root. */
const DOCUMENTS = ['dataModel', 'snapshot', 'state', 'content'];
const DATE = /^\d{4}-\d\d-\d\d(?=$|[T ])/;
const TIME = /^\d\d:\d\d(?=$|:)/;
const SCHEME = /^(?:https?:\/\/|data:|mailto:|tel:)/i;
/** The parts of a `${...}` template, as engine/expression.ts reads them. */
const PARTS = /\\?\$\{|\}|'(?:[^'\\]|\\[^])*'|"(?:[^"\\]|\\[^])*"|[\p{XID_Continue}@~/.-]+|[^]/gu;

/** Gives each text its stand-in. */
class StandIns {
  readonly #given = new Map<string, string>([['', ''], ['root', 'root']]);
  readonly #taken = new Set(this.#given.values());
  readonly #counts = new Map<string, number>();

  of(text: string): string {
    const known = this.#given.get(text);
    if (known !== undefined) return known;
    const { shape, make } = makerFor(text);
    let count = this.#counts.get(shape) ?? 0;
    let made: string;
    do {
      made = make(count);
      count += 1;
    } while (this.#taken.has(made) || (made === text && /[\p{L}\p{N}]/u.test(text)));
    this.#counts.set(shape, count);
    this.#taken.add(made);
    this.#given.set(text, made);
    return made;
  }
}

const two = (number: number): string => String(number).padStart(2, '0');
/** What follows a date, or the minutes of a time. */
const clockOf = (rest: string): string => (/^[T \d:.,Z+-]*$/.test(rest) ? rest.replace(/\d/g, '0') : fill(shapeOf(rest), 0));

/** Another stand-in for each number, and what the texts have in common that share them. A date stays a date, a time a time, and an address keeps its scheme, so that what draws them still can. */
function makerFor(text: string): { readonly shape: string; make(count: number): string } {
  const more = (count: number, most: number): string => 'x'.repeat(Math.floor(count / most));
  if (DATE.test(text)) {
    const rest = clockOf(text.slice(10));
    return { shape: `date ${rest}`, make: count => `20${two(1 + Math.floor(count / 336) % 99)}-${two(1 + Math.floor(count / 28) % 12)}-${two(1 + count % 28)}${rest}${more(count, 33_264)}` };
  }
  if (TIME.test(text)) {
    const rest = clockOf(text.slice(5));
    return { shape: `time ${rest}`, make: count => `${two(Math.floor(count / 60) % 24)}:${two(count % 60)}${rest}${more(count, 1_440)}` };
  }
  const scheme = SCHEME.exec(text)?.[0] ?? '';
  const rest = shapeOf(text.slice(scheme.length));
  return { shape: `${scheme} ${rest}`, make: count => scheme + fill(rest, count) };
}

/** A for a capital, a for any other letter or sign, 0 for a digit. Spaces and the punctuation of ASCII stay. */
const shapeOf = (text: string): string => text.replace(/\p{Lu}/gu, found => 'A'.repeat(found.length)).replace(/\p{Nd}/gu, found => '0'.repeat(found.length)).replace(/[^\s!-~]/g, 'a').replace(/[a-z]/g, 'a');

/** The text of a shape that has this number: the last letter counts first. One that is too short for the number gets longer. */
function fill(shape: string, count: number): string {
  let left = count;
  const made = [...shape].reverse().map(mark => {
    const from = mark === '0' ? DIGITS : /[Aa]/.test(mark) ? LETTERS : '';
    if (from === '') return mark;
    const found = from[left % from.length] as string;
    left = Math.floor(left / from.length);
    return mark === 'A' ? found.toUpperCase() : found;
  }).reverse().join('');
  return left > 0 ? made + fill(/A|a/.test(shape) ? 'a' : '0', left - 1) : made;
}

const unescaped = (segment: string): string => segment.replace(/~1/g, '/').replace(/~0/g, '~');

/** What is known of the names in one kind of place: how long the longest list of a name is, and which names hold an object. */
interface Known { readonly lists: Map<string, number>; readonly objects: Set<string> }
const known = (): Known => ({ lists: new Map(), objects: new Set() });

/** Where a value is: what it is called, and whether that is a name in a message or in the data. The data itself has the name "". */
interface Spot { readonly name: string; readonly isSetting: boolean }
const DATA: Spot = { name: '', isSetting: false };

/** The spot of a member. Below an operation are the names of its message, up to the data that it brings. */
function below({ name, isSetting }: Spot, key: string): Spot {
  if (OPERATIONS.includes(key)) return { name: key, isSetting: true };
  const isData = (name === 'createSurface' && key === 'dataModel') || (name === 'updateDataModel' && key === 'value');
  return isSetting && isData ? DATA : { name: key, isSetting };
}

const mapped = (value: Fields, member: (key: string, value: unknown) => [string, unknown]): Fields => Object.fromEntries(Object.entries(value).map(([key, each]) => member(key, each)));

class Scrubber {
  readonly #standIns = new StandIns();
  readonly #catalogs: readonly Catalog[];
  /** The names in the tables of the catalogs: settings, and members of what a setting holds. */
  readonly #names = new Set<string>(['componentId', 'path']);
  /** Members of objects that look like the index of a list. */
  readonly #digits = new Set<string>();
  /** A number below a name that holds an object may be the name of anybody. */
  readonly #data = known();
  /** The lists of the messages, such as `components`, and what the components are set to. One name may be here and in the data. */
  readonly #settings = known();

  constructor(catalogs: readonly Catalog[]) {
    this.#catalogs = catalogs;
    const schemas = new Set(catalogs.flatMap(({ components, functions }) => [...Object.values(components), ...Object.values(functions)].map(({ table }) => table.schema)));
    for (const schema of schemas) for (const { p = {}, m = {}, d } of schema) {
      for (const name of [...Object.keys(p), ...(d === undefined ? Object.keys(m) : [])]) this.#names.add(name);
    }
  }

  readonly #knownOf = ({ isSetting }: Spot): Known => (isSetting ? this.#settings : this.#data);

  /**
   * Has to see everything before anything is replaced: "7" may be a row in one place, and the name of a member in another.
   * `spot` is absent for what is neither in a message nor data. `isRow` says that the value is in a list of that name.
   */
  look(value: unknown, spot?: Spot, isRow = false): void {
    if (Array.isArray(value)) {
      if (spot !== undefined) {
        const { lists } = this.#knownOf(spot);
        lists.set(spot.name, Math.max(value.length, lists.get(spot.name) ?? 0));
      }
      for (const each of value) this.look(each, spot, true);
    } else if (isObject(value)) {
      const numbers = Object.keys(value).filter(key => /^\d+$/.test(key));
      for (const key of numbers) this.#digits.add(key);
      // The names in a setting are a catalog's, unless one is a number.
      if (spot !== undefined && !isRow && (!spot.isSetting || numbers.length > 0)) this.#knownOf(spot).objects.add(spot.name);
      // The path of an operation may be left out, and is the root then.
      const { surfaceId, path = surfaceId === undefined ? undefined : '/' } = value;
      const isWritten = typeof path === 'string' && (spot === undefined || (spot.isSetting && spot.name === 'updateDataModel'));
      for (const [key, each] of Object.entries(value)) {
        if (isWritten && key === 'value') this.look(each, ...this.#written(path));
        else if (spot !== undefined || OPERATIONS.includes(key)) this.look(each, below(spot ?? DATA, key));
        else this.look(each, DOCUMENTS.includes(key) ? DATA : undefined);
      }
    }
  }

  /** The spot of a value that is written at a path, and whether it is in a list. A list gets longer by what is written after its last item. */
  #written(path: string): [spot: Spot, isRow: boolean] {
    let spot = DATA;
    let isRow = false;
    for (const segment of path.split('/').filter(Boolean).map(unescaped)) {
      const { lists } = this.#knownOf(spot);
      const length = lists.get(spot.name) ?? 0;
      const index = segment === '-' ? length : indexOf(segment);
      isRow = index >= 0 && index <= length;
      if (!isRow) spot = below(spot, segment);
      else if (index === length) lists.set(spot.name, length + 1);
    }
    return [spot, isRow];
  }

  /**
   * Whether a number in a path says nothing about anybody: it has one digit, or a list of this name in the recording is as long.
   * `places` are the kinds of place that the path may lead to. `isFirst` says that the number comes right after the name.
   */
  #isIndex(segment: string, name: string, places: readonly Known[], isFirst: boolean): boolean {
    const index = indexOf(segment);
    if (index < 0) return false;
    const isIn = ({ lists }: Known): boolean => index <= (lists.get(name) ?? -1);
    const isListed = places.some(isIn) && !places.some(({ objects }) => objects.has(name));
    // A member elsewhere may have this number for its name. Right after the name of a list in a message it is an index all the same.
    if (this.#digits.has(segment)) return isListed && isFirst && places.includes(this.#settings) && isIn(this.#settings);
    return index < 10 || isListed;
  }

  readonly text = (value: string): string => (this.#catalogs.some(({ id }) => id === value) ? value : this.#standIns.of(value));

  readonly #key = (name: string): string => {
    if (this.#names.has(name) || EVENT_KEYS.has(name) || BRIDGE_KEYS.has(name)) return name;
    return this.#standIns.of(name);
  };

  /** The path of an error may lead into its message, into one component of it, or into the data, and does not say which. */
  readonly pointer = (path: string, isOfError = false): string => {
    let spot = DATA;
    let isFirst = true;
    return path.split('/').map(segment => {
      if (segment === '' || segment === '.' || segment === '-') return segment;
      if (this.#isIndex(segment, spot.name, isOfError ? [this.#settings, this.#data] : [this.#knownOf(spot)], isFirst)) {
        isFirst = false;
        return segment;
      }
      const name = unescaped(segment);
      spot = below(spot, name);
      isFirst = true;
      return this.#key(name).replace(/~/g, '~0').replace(/\//g, '~1');
    }).join('/');
  };

  /** A number of the same length. One digit stays: it is a count, a weight or a level. */
  #number(value: number): number {
    const text = String(Math.abs(value));
    if (text.length < 2 || !/^[\d.]+$/.test(text)) return text.length < 2 ? value : 1;
    const isPart = text.startsWith('0.');
    const made = Number(isPart ? `0.${this.#standIns.of(text.slice(2))}` : this.#standIns.of(text));
    return (Number.isFinite(made) ? made : 1) * Math.sign(value);
  }

  /** Anything whose place says nothing about it. */
  readonly data = (value: unknown): unknown => {
    if (typeof value === 'string') return this.text(value);
    if (typeof value === 'number') return this.#number(value);
    if (Array.isArray(value)) return value.map(this.data);
    return isObject(value) ? mapped(value, (key, each) => [this.#key(key), this.data(each)]) : value;
  };

  #template(text: string): string {
    let depth = 0;
    let literal = '';
    let made = '';
    const parts = text.match(PARTS) ?? [];
    for (const [index, part] of parts.entries()) {
      if (part === '${') {
        made += (depth === 0 ? this.#standIns.of(literal) : '') + part;
        literal = '';
        depth += 1;
      } else if (depth === 0) literal += part;
      else if (part === '}') {
        depth -= 1;
        made += part;
      } else if (/^['"]/.test(part)) made += part[0] + this.#standIns.of(part.slice(1, -1)) + part[0];
      else if (/^[+-]?\.?\d/.test(part)) made += this.#standIns.of(part);
      else if (part.length === 1 && /[^\p{XID_Continue}]/u.test(part)) made += part;
      else {
        const next = parts.slice(index + 1).find(each => /\S/.test(each));
        if (next === '(') made += this.#functionName(part);
        else made += /^(true|false|null)$/.test(part) ? part : next === ':' ? this.#key(part) : this.pointer(part);
      }
    }
    return made + (depth === 0 ? this.#standIns.of(literal) : '');
  }

  #functionName(name: string): string {
    return name === '@index' || this.#catalogs.some(({ functions }) => Object.hasOwn(functions, name)) ? name : this.#standIns.of(name);
  }

  /** What a component is set to, by the table of its catalog. `kept` names the places that hold one of the words a table lists. */
  #setting(value: unknown, key: string, way: string, kept: ReadonlySet<string>): unknown {
    if (typeof value === 'string') {
      if (key === '@path' || key === 'path') return this.pointer(value);
      if (key === '@call') return this.#functionName(value);
      if (kept.has(way)) return value;
      return value.includes('${') ? this.#template(value) : this.text(value);
    }
    if (Array.isArray(value)) return value.map((each, index) => this.#setting(each, '', `${way}/${index}`, kept));
    return isObject(value) ? mapped(value, (name, each) => [this.#key(name), this.#setting(each, name, way + pointerTo([name]), kept)]) : this.data(value);
  }

  readonly #component = (component: unknown): unknown => {
    if (!isObject(component)) return this.data(component);
    const { component: type } = component;
    const entries = typeof type === 'string' ? this.#catalogs.flatMap(({ components }) => own(components, type) ?? []) : [];
    const kept = new Set<string>();
    const look: Look = ({ v }, value, way) => { if (typeof value === 'string' && v?.includes(value)) kept.add(pointerTo(way)); };
    for (const { table } of entries) check(table.schema, table.at, component, undefined, look);
    if (entries.length > 0) kept.add('/component');
    return this.#setting(component, '', '', kept);
  };

  readonly #operation = (body: unknown): unknown => (isObject(body) ? mapped(body, (key, value) => {
    if (key === 'components' && Array.isArray(value)) return [key, value.map(this.#component)];
    if (key === 'path' && typeof value === 'string') return [key, this.pointer(value)];
    return [this.#key(key), key === 'metadata' ? this.#setting(value, '', '', new Set()) : this.data(value)];
  }) : this.data(body));

  /** An event, a request, or a message for a surface wherever one is in them. */
  readonly any = (value: unknown, key = ''): unknown => {
    if (typeof value === 'string') {
      if (own(KINDS, key)?.has(value)) return value;
      return (key === 'path' || key === 'from') && value.startsWith('/') ? this.pointer(value) : this.text(value);
    }
    if (Array.isArray(value)) return value.map(each => this.any(each));
    if (!isObject(value)) return this.data(value);
    return mapped(value, (name, each) => (OPERATIONS.includes(name) ? [name, this.#operation(each)] : [this.#key(name), this.any(each, name)]));
  };
}

/** The recording without what anybody wrote. `catalogs` are the page's: their names stay. */
export function scrub(recording: Recording, catalogs: readonly Catalog[]): Recording {
  const scrubber = new Scrubber(catalogs);
  const { text, pointer, any } = scrubber;
  const { startedAt: _, locale, timeZone, labels, before, steps, runs, reports, ...rest } = recording;
  const isDeep = (value: unknown): boolean => nestsDeeper(value, DEEPEST);
  for (const value of [...before, ...steps].map(({ message }) => message).concat(runs.flatMap(({ request, events }) => [request, ...events.map(({ event }) => event)]))) if (!isDeep(value)) scrubber.look(value);
  const safely = (value: unknown): unknown => (isDeep(value) ? null : any(value));
  const names = (list: readonly Named[]): Named[] => list.map(({ surfaceId, id, places }) => ({ surfaceId: text(surfaceId), id: text(id), places }));
  const action = <A extends Action>({ message, surfaceId, ...more }: A) => ({
    ...more, ...(message !== undefined && { message: safely(message) }), ...(surfaceId !== undefined && { surfaceId: text(surfaceId) }),
  });
  /** `unreduced-event:RAW` stays, and of `not-an-activity:chart-1` the first word. */
  const warning = (said: string): string => said.split(':').map((part, index) => ((index === 0 && isKnownWarning(part)) || EVENT_TYPES.has(part) ? part : text(part))).join(':');
  return {
    ...rest, scrubbed: true, startedAt: '2001-01-01T00:00:00.000Z', ...(locale !== undefined && { locale: 'en-US' }), ...(timeZone !== undefined && { timeZone: 'UTC' }),
    labels: labels.map(({ surfaceId, label }) => ({ surfaceId: text(surfaceId), label: text(label) })),
    before: before.map(action),
    steps: steps.map(({ drawn, ...step }) => ({ ...action(step), ...(drawn && { drawn: { ...drawn, builtNames: names(drawn.builtNames), changedNames: names(drawn.changedNames) } }) })),
    runs: runs.map(({ id, failure, warnings, request, events, ...run }) => ({
      ...run, warnings: warnings.map(warning), events: events.map(({ at, event }) => ({ at, event: safely(event) })),
      ...(id !== undefined && { id: text(id) }), ...(request !== undefined && { request: safely(request) }),
      // What kind of failure it was is the reader's own word, and so is the cap. The rest is the server's.
      ...(failure && { failure: Object.fromEntries(Object.entries(failure).flatMap(([key, value]) => {
        if (['kind', 'status', 'rule', 'limit'].includes(key)) return [[key, value]];
        if (key === 'code' && typeof value === 'string') return [[key, failureCodes.has(value) ? value : text(value)]];
        return key === 'message' && typeof value === 'string' ? [[key, text(value)]] : [];
      })) }),
    })),
    reports: reports.map(({ at, step, code, level, origin, message, surfaceId, path, componentId, detail }) => ({
      at, code: REPORT_CODES.has(code) ? code : 'EXECUTION_ERROR', level: level === 'warning' ? level : 'error', origin: ['message', 'renderer', 'host'].includes(origin) ? origin : 'host',
      message: text(message), surfaceId: text(surfaceId), ...(step !== undefined && { step }), ...(path !== undefined && { path: pointer(path, true) }),
      ...(componentId !== undefined && { componentId: text(componentId) }), ...(detail !== undefined && { detail: text(detail) }),
    })),
  };
}
