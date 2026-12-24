// The one reader of the generated tables: what is wrong with a message, and which children a component names.
import { check, MAX_PATHS, type Issue, type Schema, type SchemaNode } from '../../../shared/check.js';
import { A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, COMPONENT_ID, DATA_BINDING, EXTENSIONS, FUNCTION_CALL } from '../generated/schema.js';
import type { Component } from '../generated/types.js';
import type { Catalog, ComponentTable, FunctionEntry, FunctionTable } from './catalog.js';
import { A2uiError, describeIssue, type ReportCode } from './errors.js';
import { asKey, isObject, isPrototypeKey, own } from './json.js';
import { isPointer, parsePointer } from './pointer.js';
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
  /** From the component, such as `/children/0`. */
  readonly path: string;
  /** As a key: see asKey. */
  readonly componentId: string;
  /** The child is drawn once for each row of the list at this data path. */
  readonly template?: string;
}

/** Whether an object stands for something else, whatever else is in it. */
export const isBinding = (value: Readonly<Record<string, unknown>>): boolean => Object.hasOwn(value, '@path') || Object.hasOwn(value, '@call');

/** Problems of one rule that are kept, and of one component that are looked for. One is enough to refuse a message. */
const ENOUGH = 100;

const isName = (name: string): boolean => check(A2UI_SCHEMA, COMPONENT_ID, name).length === 0;
/** An id for a sentence. What is no text was found by the table, and to make a text of it could throw. */
const idOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const join = (path: string, key: string | number): string => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;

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
    // A component is read by the protocol's table and by its own, and both may say the same.
    const key = `${path} ${rule}`;
    if (!found.has(key)) found.set(key, { code, message, path, ...(typeof id === 'string' && { componentId: id }), ...(rule && { rule }) });
  };
  const run = (schema: Schema, at: number, value: unknown, path: string): void => {
    for (const issue of check(schema, at, value, ENOUGH)) {
      if (full()) return;
      add(path + issue.path, describeIssue(issue, path + issue.path), codeOf(issue));
    }
  };

  for (const issue of issues) {
    const path = `${issue.path}/`.startsWith(`/${operation}/`) ? issue.path.slice(operation.length + 1) : issue.path;
    add(path, describeIssue(issue, path), codeOf(issue), issue.kind === 'unknown' && !path.startsWith('/components/') ? 'allowUnknownProperties' : undefined);
  }
  if (typeof surfaceId === 'string' && isPrototypeKey(surfaceId)) add('/surfaceId', 'surfaceId is not valid.');
  if (operation === 'updateDataModel' && typeof body.path === 'string' && !isPointer(body.path)) add('/path', `Invalid path syntax: "${body.path}".`);

  const surface = operation === 'createSurface' ? body as { catalogId?: unknown } : scope.surface(idOf(surfaceId));
  if (surface === undefined) return [...found.values()];

  const judge: Judge = { surfaceId: idOf(surfaceId), catalog: (id = idOf(surface.catalogId)) => scope.catalog(id), say: add, run };
  const checkPath = (value: unknown, path: string): void => {
    if (typeof value !== 'string') return;
    try {
      parsePointer(value);
    } catch (error) {
      if (/~(?![01])/.test(value)) add(path, `Invalid path syntax: "${value}".`);
      else add(path, (error as A2uiError).message, 'DATA_ERROR');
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
      checkPath(value['@path'], `${path}/@path`);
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
    if (catalog !== undefined) {
      const entry = own(catalog.components, type);
      if (!isName(type)) add(`${path}/component`, `Component type '${type}' is not a Unicode identifier.`);
      else if (entry === undefined) add(`${path}/component`, `Unknown component type '${type}': catalog ${catalog.id} does not have it.`, undefined, 'allowUnknownElements');
      else {
        run(entry.table.schema, entry.table.at, component, path);
        checkBindings(entry.table.schema, entry.table.at, component, path, `Component "${idOf(id)}"`, add);
        for (const { path: at, template } of references(entry.table, component as Component)) if (template !== undefined) checkPath(template, `${path}${at.replace(/componentId$/, 'path')}`);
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

/** A message in another version, or one that is not exactly one operation. */
function envelopeProblem(message: object, { path, kind, expected, ...rest }: Issue): Problem {
  const problem = (message: string, path?: string, rule?: Problem['rule']): Problem => ({ code: 'VALIDATION_FAILED', message, ...(path !== undefined && { path }), ...(rule && { rule }) });
  if (path === '/version') {
    const { version } = message as { version?: unknown };
    return problem(kind === 'missing' ? 'Missing required version field.' : `Unsupported protocol version${typeof version === 'string' ? ` '${version}'` : ''}.`, path);
  }
  if (kind === 'conflict') return problem(`Message contains multiple conflicting update actions: ${[expected].flat().join(', ')}.`);
  if (kind === 'variant') {
    const unknown = Object.keys(message).find(key => key !== 'version');
    return unknown === undefined ? problem('The message holds no action.') : problem(`action '${unknown}' is not supported in protocol version 1.0.`, undefined, 'allowUnknownMessages');
  }
  return problem(describeIssue({ path, kind, expected, ...rest }, path), path);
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
  if (Object.hasOwn(value, '@call') && (value as Record<string, unknown>)['@call'] === '@index') return '';
  for (const [key, member] of Object.entries(value)) {
    const inside = indexCallIn(member);
    if (inside !== undefined) return join('', key) + inside;
  }
  return undefined;
}

/** Shows `look` each part of a value that a table describes, with its node, and what is inside the part if `look` gives false. Of a union, the member that the check chose. */
function walk(schema: Schema, at: number | string | undefined, value: unknown, path: string, look: (node: SchemaNode, value: unknown, path: string) => boolean): void {
  const visit = (at: number | string | undefined, value: unknown, path: string): void => {
    const node = typeof at === 'number' ? schema[at] : undefined;
    if (node === undefined || look(node, value, path)) return;
    const isList = Array.isArray(value);
    if (node.u) visit(node.u.find(member => schema[member]?.t === (isList ? 'array' : typeof value)), value, path);
    else if (isList) value.forEach((item, index) => visit(node.i, item, join(path, index)));
    else if (isObject(value)) {
      if (node.m) {
        const chosen = node.d === undefined ? Object.keys(node.m).find(name => Object.hasOwn(value, name)) : value[node.d];
        visit((typeof chosen === 'string' ? own(node.m, chosen) : undefined) ?? node.e, value, path);
      } else for (const [name, member] of Object.entries(value)) visit(own(node.p ?? {}, name) ?? node.a, member, join(path, name));
    }
  };
  visit(at, value, path);
}

/** The children that a component names, in order. This is the only place that knows which settings hold children. */
export function references(table: ComponentTable, component: Component): Reference[] {
  const found: Reference[] = [];
  const add = (path: string, id: unknown, template?: string): void => {
    if (typeof id === 'string') found.push({ path, componentId: asKey(id), ...(template !== undefined && { template }) });
  };
  walk(table.schema, table.at, component, '', ({ r }, value, path) => {
    if (r === 'child') add(path, value);
    else if (r === 'children') {
      if (Array.isArray(value)) value.forEach((id, index) => add(`${path}/${index}`, id));
      else if (isObject(value) && typeof value.path === 'string') add(`${path}/componentId`, value.componentId, value.path);
    }
    return r !== undefined;
  });
  return found;
}

/**
 * Finds a binding that stands where the table asks for an object of another kind. An open object lets a `@path` or a
 * `@call` through as one more name, and then the settings that were checked would give way to data that was not.
 */
function checkBindings(schema: Schema, at: number | string | undefined, value: unknown, path: string, what: string, say: Judge['say']): void {
  walk(schema, at, value, path, (node, part, place) => {
    if (!isObject(part) || !isBinding(part)) return false;
    // The node of a value that may be bound. Of any other the member has to be found first.
    if (node.u || node.m) return node.r === 'value';
    const asksForObject = node.p || node.c || node.a !== undefined || node.t === 'object';
    if (asksForObject && !isBinding(node.p ?? {})) {
      say(`${place}/${Object.hasOwn(part, '@path') ? '@path' : '@call'}`, `${what} has a binding where its schema has none: ${place.slice(1)}`, 'INVALID_RESERVED_KEY');
    }
    return true;
  });
}

/** How a call or a component is judged. A message goes on and collects what is wrong, and a call that runs stops at the first. */
export interface Judge {
  readonly surfaceId: string;
  /** The catalog of that id, or the default when no id is given. */
  catalog(id: string | undefined): Catalog | undefined;
  say(path: string, message: string, code?: ReportCode, rule?: Problem['rule']): void;
  /** Says what `check` finds. */
  run(schema: Schema, at: number, value: unknown, path: string): void;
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
  if (typeof name === 'string' && name !== '@index' && !isName(name)) say(`${path}/@call`, `Function name "${name}" is not a valid UAX #31 identifier.`);
  run(A2UI_SCHEMA, FUNCTION_CALL, call, path);
  if (typeof name !== 'string' || name.startsWith('@')) return undefined;
  const what = `Function "${name}"`;
  if (isObject(args)) for (const key of ['@path', '@call']) if (Object.hasOwn(args, key)) say(`${path}/args/${key}`, `${what} must have an object of named arguments, not a binding.`, 'INVALID_RESERVED_KEY');
  run(A2UI_SCHEMA, EXTENSIONS, args, `${path}/args`);
  if (!isName(name)) return undefined;
  const catalog = catalogOf(catalogId, `function "${name}"`, path, judge);
  if (catalog === undefined) return undefined;
  const entry = own(catalog.functions, name);
  if (entry === undefined) say(path, `${what} is not in catalog ${catalog.id}.`, undefined, 'allowUnknownElements');
  else if (entry.allowedCallers === 'agentOnly') say(path, `${what} cannot be called by renderer: it is agentOnly.`);
  else {
    run(entry.table.schema, entry.table.at, call, path);
    checkBindings(entry.table.schema, own(entry.table.schema[entry.table.at]?.p ?? {}, 'args'), args, `${path}/args`, what, say);
    return { catalog, entry };
  }
  return undefined;
}
