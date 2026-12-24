// The one reader of the generated tables: what is wrong with a message, and which children a component names.
import { check, MAX_PATHS, type Issue, type Schema } from '../../../shared/check.js';
import { A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, COMPONENT_ID, DATA_BINDING, EXTENSIONS, FUNCTION_CALL } from '../generated/schema.js';
import type { Component } from '../generated/types.js';
import type { Catalog, ComponentTable } from './catalog.js';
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

/** Problems of one rule that are kept, and of one component that are looked for. One is enough to refuse a message. */
const ENOUGH = 100;

const isName = (name: string): boolean => check(A2UI_SCHEMA, COMPONENT_ID, name).length === 0;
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

  const surface = operation === 'createSurface' ? body as { catalogId?: unknown } : scope.surface(String(surfaceId));
  if (surface === undefined) return [...found.values()];

  /** The catalog of a component or a call: the one it names, else the surface's default. There is no other fallback. */
  const catalogOf = (named: unknown, what: string, path: string): Catalog | undefined => {
    const id = named === undefined ? surface.catalogId : named;
    const catalog = typeof id === 'string' ? scope.catalog(id) : undefined;
    // A name that is no text was found by the table.
    if (catalog === undefined && (named === undefined || typeof named === 'string')) {
      add(path, named === undefined ? `${what} names no catalog, and surface "${surfaceId}" has no default catalogId.` : `Catalog not found: ${named} (named by ${what}).`, 'CATALOG_NOT_FOUND');
    }
    return catalog;
  };
  const checkPath = (value: unknown, path: string): void => {
    if (typeof value !== 'string') return;
    try {
      parsePointer(value);
    } catch (error) {
      if (/~(?![01])/.test(value)) add(path, `Invalid path syntax: "${value}".`);
      else add(path, (error as A2uiError).message, 'DATA_ERROR');
    }
  };
  const checkCall = (call: Record<string, unknown>, path: string): void => {
    run(A2UI_SCHEMA, FUNCTION_CALL, call, path);
    const { '@call': name, args = {}, catalogId } = call;
    // The one system function belongs to no catalog, and the table above holds it.
    if (typeof name !== 'string' || name.startsWith('@')) return;
    run(A2UI_SCHEMA, EXTENSIONS, args, `${path}/args`);
    // A name that no catalog could have is wrong with any settings.
    if (!isName(name)) return add(`${path}/@call`, `Function name '${name}' is not a Unicode identifier.`);
    const catalog = catalogOf(catalogId, `function call "${name}"`, path);
    if (catalog === undefined) return;
    const entry = own(catalog.functions, name);
    if (entry === undefined) add(path, `Unrecognized function '${name}': catalog ${catalog.id} does not have it.`, undefined, 'allowUnknownElements');
    else if (entry.allowedCallers === 'agentOnly') add(path, `Function '${name}' is agentOnly: the page may not call it.`);
    else run(entry.table.schema, entry.table.at, call, path);
  };
  /** Calls, bindings and reserved keys, wherever they are in a component's settings. At the top are the settings themselves. */
  const checkDynamic = (value: unknown, path: string, top = false): void => {
    if (full()) return;
    if (Array.isArray(value)) return value.forEach((item, index) => checkDynamic(item, `${path}/${index}`));
    if (!isObject(value)) return;
    if (!top && Object.hasOwn(value, '@call')) checkCall(value, path);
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
  if (operation === 'createSurface' && body.catalogId !== undefined && !catalogOf(body.catalogId, `surface "${surfaceId}"`, '/catalogId')) return [...found.values()];
  if (Array.isArray(components)) components.forEach((component: unknown, index) => {
    if (!isObject(component)) return;
    const path = `/components/${index}`;
    const { id, component: type, '@catalogId': named, '@metadata': _, ...settings } = component;
    if (typeof id === 'string' && isPrototypeKey(id)) add(`${path}/id`, `components/${index}/id is not valid.`);
    if (typeof type !== 'string') return;
    const catalog = catalogOf(named, `component "${id}"`, path);
    if (catalog !== undefined) {
      const entry = own(catalog.components, type);
      if (!isName(type)) add(`${path}/component`, `Component type '${type}' is not a Unicode identifier.`);
      else if (entry === undefined) add(`${path}/component`, `Unknown component type '${type}': catalog ${catalog.id} does not have it.`, undefined, 'allowUnknownElements');
      else {
        run(entry.table.schema, entry.table.at, component, path);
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

/** The children that a component names, in order. This is the only place that knows which settings hold children. */
export function references({ schema, at }: ComponentTable, component: Component): Reference[] {
  const found: Reference[] = [];
  const visit = (at: number | string | undefined, value: unknown, path: string): void => {
    const node = typeof at === 'number' ? schema[at] : undefined;
    if (node === undefined || node.r === 'value' || node.r === 'action' || node.r === 'checks') return;
    if (typeof value === 'string') {
      if (node.r === 'child') found.push({ path, componentId: asKey(value) });
    } else if (Array.isArray(value)) {
      if (node.r === 'children') value.forEach((id, index) => { if (typeof id === 'string') found.push({ path: `${path}/${index}`, componentId: asKey(id) }); });
      else value.forEach((item, index) => visit(node.i, item, `${path}/${index}`));
    } else if (isObject(value)) {
      const { componentId, path: template } = value;
      if (node.r === 'children') {
        if (typeof componentId === 'string' && typeof template === 'string') found.push({ path: `${path}/componentId`, componentId: asKey(componentId), template });
      } else if (node.m) {
        const chosen = node.d === undefined ? Object.keys(node.m).find(key => Object.hasOwn(value, key)) : value[node.d];
        visit(own(node.m, String(chosen)) ?? node.e, value, path);
      } else for (const [key, member] of Object.entries(value)) visit(own(node.p ?? {}, key) ?? node.a, member, join(path, key));
    }
    // Of a union only the member of the value's own type reads it.
    if (node.r !== 'children') node.u?.forEach(member => visit(member, value, path));
  };
  visit(at, component, '');
  return found;
}
