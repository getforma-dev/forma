// The one reader of the generated tables: what is wrong with a message, and which children a component names.
import { check, MAX_PATHS, type Issue, type Look, type Schema } from '../../../shared/check.js';
import { A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, COMPONENT_ID, DATA_BINDING, EXTENSIONS, FUNCTION_CALL } from '../generated/schema.js';
import type { Component } from '../generated/types.js';
import type { Catalog, ComponentTable, FunctionEntry, FunctionTable } from './catalog.js';
import { A2uiError, describeIssue, type ReportCode } from './errors.js';
import { asKey, isObject, isPrototypeKey, own } from './json.js';
import { formatPointer, isPointer, parsePointer } from './pointer.js';
import type { ValidationConfig } from './validation.js';

/** One thing that is wrong with a message. */
export interface Problem {
  readonly code: ReportCode;
  /** Fit for a report: see `A2uiReport.message`. */
  readonly message: string;
  /** From the body of the message's operation, such as `/components/0/text`. Absent when the message has no one operation. */
  readonly path?: string;
  readonly componentId?: string;
  /** The setting that lets this through. Without one, no setting does. */
  readonly rule?: 'allowUnknownElements' | 'allowUnknownMessages' | 'allowUnknownProperties';
}

/** What a message is checked against. */
export interface CheckScope {
  catalog(id: string): Catalog | undefined;
  /** A surface that is there, with its default catalog. */
  surface(id: string): { readonly catalogId: string | undefined } | undefined;
}

/** A child that a component names. */
export interface Reference {
  /** From the component, such as `children` and 0. */
  readonly way: readonly (string | number)[];
  /** As a key: see asKey. */
  readonly componentId: string;
  /** The child is drawn once for each row of the list at this data path. */
  readonly template?: string;
}

/** Whether an object stands for something else, whatever else is in it. */
export const isBinding = (value: Readonly<Record<string, unknown>>): boolean => Object.hasOwn(value, '@path') || Object.hasOwn(value, '@call');

/** Problems of one rule that are kept, and of one component that are looked for. One is enough to refuse a message. */
const ENOUGH = 100;

/**
 * Asks for the file of each function of a page that is called in a text of `JSON.stringify`
 * (`FunctionEntry.load`), and gives what to wait for. A call is an `@call`, or stands in a `${...}` template,
 * which may be any text of a message, also one in the data. Nothing is parsed: what only looks like a call costs a
 * request, and one that is missed is late.
 */
export const loadCalled = (json: string, catalogs: readonly Catalog[]): unknown[] => catalogs.flatMap(({ functions }) => Object.entries(functions)).map(([name, { load }]) =>
  // In a template there may be space before the bracket, and JSON writes a line break as `\n`.
  load && new RegExp(`@call":"${name}"${json.includes('${') ? `|${name}(\\s|\\\\.)*\\(` : ''}`).test(json) && load());

const isName = (name: string): boolean => check(A2UI_SCHEMA, COMPONENT_ID, name).length === 0;
/** An id for a sentence. What is no text was found by the table, and to make a text of it could throw. */
const idOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const join = (path: string, key: string): string => path + formatPointer([key]);
/** The pointer for a way into a value. */
export const pointerTo = (way: readonly (string | number)[]): string => way.reduce<string>((path, key) => join(path, String(key)), '');

/**
 * Everything wrong with one message, apart from what takes the tree of its surface to see: that is topology.ts. Every
 * problem is found whatever the settings are, and `refusalOf` says what they make of it. A message for a surface that
 * is not there is checked against the protocol only.
 */
export function checkMessage(message: unknown, scope: CheckScope): Problem[] {
  const issues = check(A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, message);
  // Of a message in another version, or with no one operation, nothing else can be said.
  const whole = issues.find(({ path }) => path === '/version') ?? issues.find(({ path }) => path === '');
  if (whole !== undefined) return [envelopeProblem(message as object, whole)];

  const operations = A2UI_SCHEMA[AGENT_TO_RENDERER_MESSAGE]?.m ?? {};
  const [operation, body] = Object.entries(message as object).find(([key]) => Object.hasOwn(operations, key)) as [string, unknown];
  if (!isObject(body)) return [{ code: 'VALIDATION_FAILED', message: `${operation} must be an object.`, path: '' }];
  const { components, surfaceId } = body;
  const found = new Map<string, Problem>();
  /**
   * What the problems of each rule took of MAX_PATHS. A path holds names the sender chose, so a count is no bound. Each
   * rule has its own, because behind many problems that a setting lets through there may be one that none does.
   */
  const spent = new Map<Problem['rule'], number>();
  const full = (rule?: Problem['rule']): boolean => (spent.get(rule) ?? 0) >= MAX_PATHS;
  // Nothing reads the characters of a path before there is room for them: put together from parts, it costs nothing until then.
  const add = (path: string, message: string, code: ReportCode = 'VALIDATION_FAILED', rule?: Problem['rule']): void => {
    if (full(rule)) return;
    spent.set(rule, (spent.get(rule) ?? 0) + MAX_PATHS / ENOUGH + path.length + message.length);
    const index = /^\/components\/(\d+)/.exec(path)?.[1];
    const id = index === undefined ? undefined : (components as Component[])[Number(index)]?.id;
    // What a table found may be said again, in better words. Another fault at the same place is not that.
    const key = `${path} ${rule}`;
    if ((found.get(key)?.code ?? code) === code) found.set(key, { code, message, path, ...(typeof id === 'string' && { componentId: id }), ...(rule && { rule }) });
  };
  const run: Judge['run'] = (schema, at, value, path, look) => {
    for (const issue of check(schema, at, value, ENOUGH, look)) {
      if (full()) return;
      const place = path + issue.path;
      // A component is read by the protocol's table and by its own, and both may find the same.
      if (!found.has(`${place} undefined`)) add(place, describeIssue(issue, place), codeOf(issue));
    }
  };

  for (const issue of issues) {
    const path = `${issue.path}/`.startsWith(`/${operation}/`) ? issue.path.slice(operation.length + 1) : issue.path;
    add(path, describeIssue(issue, path), codeOf(issue), issue.kind === 'unknown' && !/^\/(components|metadata)\//.test(path) ? 'allowUnknownProperties' : undefined);
  }
  // The table lets any text through here, and no DOM id can be made of half a character.
  if (typeof surfaceId === 'string' && (isPrototypeKey(surfaceId) || /\p{Surrogate}/u.test(surfaceId))) add('/surfaceId', 'surfaceId is not valid.');
  if (operation === 'updateDataModel' && typeof body.path === 'string' && !isPointer(body.path)) add('/path', `Invalid path syntax: "${body.path}".`);

  // What follows is about components, and two messages bring them. In any other, a member of that name is unknown.
  const surface = operation === 'createSurface' ? body as { catalogId?: unknown } : operation === 'updateComponents' && scope.surface(idOf(surfaceId));
  if (!surface) return [...found.values()];

  const judge: Judge = { surfaceId: idOf(surfaceId), catalog: (id = idOf(surface.catalogId)) => scope.catalog(id), say: add, run };
  const checkPath = (value: unknown, path: () => string): void => {
    if (typeof value !== 'string') return;
    try {
      parsePointer(value);
    } catch (error) {
      if (/~(?![01])/.test(value)) add(path(), `Invalid path syntax: "${value}".`);
      else add(path(), (error as A2uiError).message, 'DATA_ERROR');
    }
  };
  /** Calls, bindings and reserved keys, wherever they are in a component's settings. At the top are the settings themselves. */
  const checkDynamic = (value: unknown, path: string, top = false): void => {
    if (full()) return;
    if (Array.isArray(value)) return value.forEach((item, index) => checkDynamic(item, `${path}/${index}`));
    if (!isObject(value)) return;
    if (!top && Object.hasOwn(value, '@call')) {
      checkCall(value, path, { ...judge, say: (at, message, code, rule) => add(at, rule === undefined ? message : `Unrecognized function '${idOf(value['@call'])}'. ${message}`, code, rule) });
    }
    else if (!top && Object.hasOwn(value, '@path')) {
      run(A2UI_SCHEMA, DATA_BINDING, value, path);
      checkPath(value['@path'], () => `${path}/@path`);
    }
    for (const [key, member] of Object.entries(value)) {
      if (full()) return;
      const place = join(path, key);
      if (/^@(?!@)/.test(key) && !(top ? /^@(accessibility|checks)$/ : /^@(call|path)$/).test(key)) add(place, `${place.slice(1)} is a reserved key. Write "@${key}" for data.`, 'INVALID_RESERVED_KEY');
      checkDynamic(member, place);
    }
  };

  // Without its default catalog nothing more can be said of the components.
  if (operation === 'createSurface' && body.catalogId !== undefined && !catalogOf(body.catalogId, `surface "${judge.surfaceId}"`, '/catalogId', judge)) return [...found.values()];
  if (Array.isArray(components)) components.forEach((component: unknown, index) => {
    if (!isObject(component)) return;
    const path = `/components/${index}`;
    const { id, component: type, '@catalogId': named, '@metadata': _, ...settings } = component;
    if (typeof id === 'string' && isPrototypeKey(id)) add(`${path}/id`, `components/${index}/id is not valid.`);
    if (typeof type !== 'string') return;
    const catalog = catalogOf(named, `component "${idOf(id)}"`, path, judge);
    if (catalog) {
      const entry = own(catalog.components, type);
      if (!isName(type)) add(`${path}/component`, `Component type '${type}' is not a Unicode identifier.`);
      else if (!entry) add(`${path}/component`, `Unknown component type '${type}': catalog ${catalog.id} does not have it.`, undefined, 'allowUnknownElements');
      else {
        runTable(entry.table, component, path, `Component "${idOf(id)}"`, judge);
        for (const { way, template } of references(entry.table, component as Component)) if (template !== undefined && !full()) checkPath(template, () => `${path}${pointerTo(way.slice(0, -1))}/path`);
      }
    }
    checkDynamic(settings, path, true);
  });
  return [...found.values()];
}

/** A key that starts with one "@" has a code of its own, unless it is the value there that is wrong. */
function codeOf({ kind, path }: Issue): ReportCode {
  return /\/@(?!@)[^/]*$/.test(path) && (kind === 'unknown' || (kind === 'pattern' && !path.endsWith('/@call'))) ? 'INVALID_RESERVED_KEY' : 'VALIDATION_FAILED';
}

/** A message in another version, or one that is not exactly one operation. The last two kinds have no place in it. */
function envelopeProblem(message: object, issue: Issue): Problem {
  const { path, kind, expected } = issue;
  const code = 'VALIDATION_FAILED';
  if (kind === 'conflict') return { code, message: `Message contains multiple conflicting update actions: ${[expected].flat().join(', ')}.` };
  if (kind === 'variant') {
    const unknown = Object.keys(message).find(key => key !== 'version');
    return unknown === undefined ? { code, message: 'The message holds no action.' } : { code, message: `action '${unknown}' is not supported in protocol version 1.0.`, rule: 'allowUnknownMessages' };
  }
  if (path !== '/version') return { code, message: describeIssue(issue, path), path };
  const { version } = message as { version?: unknown };
  return { code, message: kind === 'missing' ? 'Missing required version field.' : `Unsupported protocol version${typeof version === 'string' ? ` '${version}'` : ''}.`, path };
}

/** The error a message is refused with under these settings: one for a message, whatever is wrong with it. Undefined when it passes. */
export function refusalOf(problems: readonly Problem[], config: ValidationConfig): A2uiError | undefined {
  const refused = problems.filter(({ rule }) => rule === undefined || !config[rule]);
  const first = refused[0];
  if (first === undefined) return undefined;
  const { code, message, path = '', componentId } = first;
  // A component with several problems is reported at the place that holds them all.
  const component = /^\/components\/\d+(?=\/|$)/.exec(path)?.[0];
  const same = component === undefined ? [first] : refused.filter(problem => `${problem.path}/`.startsWith(`${component}/`));
  if (same.length === 1) return new A2uiError(code, message, first);
  let place = path;
  while (!same.every(problem => `${problem.path}/`.startsWith(`${place}/`))) place = place.slice(0, place.lastIndexOf('/'));
  return new A2uiError(code, `${place.slice(1)} has ${same.length} problems. The first: ${message}`, { path: place, ...(componentId !== undefined && { componentId }) });
}

/** Where a value calls `@index`, as a path into it. */
export function indexCallIn(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  if ((value as Record<string, unknown>)['@call'] === '@index') return '';
  for (const [key, member] of Object.entries(value)) {
    const inside = indexCallIn(member);
    if (inside !== undefined) return join('', key) + inside;
  }
  return undefined;
}

/** Whether a component's table has a setting of this name. */
export const describes = ({ schema, at }: ComponentTable, name: string): boolean => Object.hasOwn(schema[at]?.p ?? {}, name);

/** The children that a component names, in order. This is the only place that knows which settings hold children. */
export function references({ schema, at }: ComponentTable, component: Component): Reference[] {
  const found: Reference[] = [];
  check(schema, at, component, undefined, ({ r, i = -1 }, value, way) => {
    const add = (id: unknown, last: readonly (string | number)[], template?: string): void => {
      if (typeof id === 'string') found.push({ way: [...way, ...last], componentId: asKey(id), ...(template !== undefined && { template }) });
    };
    if (r === 'child') add(value, []);
    else if (r === 'children' && Array.isArray(value)) {
      // Where the items are marked as children themselves, each of them is still to come.
      if (schema[i]?.r !== 'child') value.forEach((id, index) => add(id, [index]));
    }
    else if (r === 'children' && isObject(value) && typeof value.path === 'string') add(value.componentId, ['componentId'], value.path);
  });
  return found;
}

/** How a call or a component is judged. A message goes on and collects what is wrong, and a call that runs stops at the first. */
export interface Judge {
  readonly surfaceId: string;
  /** The catalog of that id, or the default when no id is given. */
  catalog(id: string | undefined): Catalog | undefined;
  say(path: string, message: string, code?: ReportCode, rule?: Problem['rule']): void;
  /** Says what `check` finds. */
  run(schema: Schema, at: number, value: unknown, path: string, look?: Look): void;
}

/**
 * Checks a component or a call by its own table. That table cannot refuse a `@path` or a `@call` where it asks for an
 * open object of settings: it lets the key through as one more name, and then the settings that were checked would give
 * way to data that was not. So such a binding is looked for.
 */
function runTable({ schema, at }: FunctionTable, value: unknown, path: string, what: string, { say, run }: Judge): void {
  const hidden: (string | number)[][] = [];
  /** The last value that may be bound. The nodes after the one that says so read it again. */
  let free: unknown;
  run(schema, at, value, path, (node, part, way) => {
    if (node.r === 'value') free = part;
    if (part === free || !isObject(part) || !isBinding(part) || hidden.length >= ENOUGH) return;
    // Of a union, the member that was chosen is still to come.
    const asksForObject = !node.u && !node.m && (node.p || node.c || node.a !== undefined || node.t === 'object');
    if (asksForObject && !isBinding(node.p ?? {})) hidden.push([...way, Object.hasOwn(part, '@path') ? '@path' : '@call']);
  });
  for (const way of hidden) {
    const place = path + pointerTo(way.slice(0, -1));
    say(`${place}/${way.at(-1)}`, `${what} has a binding where its schema has none: ${place.slice(1)}`, 'INVALID_RESERVED_KEY');
  }
}

/** The catalog of a component or a call: the one it names, else the default. There is no other fallback. */
function catalogOf(named: unknown, what: string, path: string, { surfaceId, catalog, say }: Judge): Catalog | undefined {
  // The table says it of a name that is no text.
  if (named !== undefined && typeof named !== 'string') return undefined;
  const found = catalog(named);
  if (found === undefined) {
    say(path, named === undefined ? `${what[0]?.toUpperCase()}${what.slice(1)} names no catalog, and surface "${surfaceId}" has no default catalogId.` : `Catalog not found: ${named} (named by ${what}).`, 'CATALOG_NOT_FOUND');
  }
  return found;
}

/**
 * Everything that is wrong with a call as it is written, for the message that brings it and for the page that runs it.
 * What is inside its arguments is judged on its own. Gives what it calls. For the system function `@index`, which
 * belongs to no catalog, that is nothing.
 */
export function checkCall(call: { readonly '@call'?: unknown; readonly args?: unknown; readonly catalogId?: unknown }, path: string, judge: Judge): { readonly catalog: Catalog; readonly entry: FunctionEntry } | undefined {
  const { say, run } = judge;
  const { '@call': name, args = {}, catalogId } = call;
  run(A2UI_SCHEMA, FUNCTION_CALL, call, path);
  if (typeof name === 'string' && name !== '@index' && !isName(name)) say(`${path}/@call`, `Function name "${name}" is not a valid UAX #31 identifier.`);
  if (typeof name !== 'string' || name.startsWith('@')) return undefined;
  const what = `Function "${name}"`;
  if (isObject(args)) for (const key of ['@path', '@call']) if (Object.hasOwn(args, key)) say(`${path}/args/${key}`, `${what} must have an object of named arguments, not a binding.`, key === '@path' ? 'INVALID_RESERVED_KEY' : undefined);
  run(A2UI_SCHEMA, EXTENSIONS, args, `${path}/args`);
  if (!isName(name)) return undefined;
  const catalog = catalogOf(catalogId, `function "${name}"`, path, judge);
  if (catalog === undefined) return undefined;
  const entry = own(catalog.functions, name);
  if (entry === undefined) say(path, `${what} is not in catalog ${catalog.id}.`, undefined, 'allowUnknownElements');
  else if (entry.allowedCallers === 'agentOnly') say(path, `${what} cannot be called by renderer: it is agentOnly.`);
  else {
    runTable(entry.table, call, path, what, judge);
    return { catalog, entry };
  }
  return undefined;
}
