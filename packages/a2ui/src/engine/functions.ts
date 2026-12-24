// Runs a function of a catalog, and the checks of a component.
import { check, type Schema } from '../../../shared/check.js';
import type { FunctionCall, ValidationResult } from '../generated/types.js';
import type { FunctionContext } from './catalog.js';
import { coerce, toBoolean } from './coerce.js';
import { isBinding, resolveDynamic, withOwnBudget, type Budget, type Evaluation } from './dynamic.js';
import { A2uiError, describeIssue, reportOf } from './errors.js';
import { isObject, own } from './json.js';
import { resolvePath } from './pointer.js';

/** How many things a surface keeps for its functions. A page needs a few; an agent that asks for more only makes it slower. */
const MAX_KEPT = 100;

function spend(budget: Budget, what: keyof Budget, amount: number): void {
  budget[what] -= amount;
  if (budget[what] < 0) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `One evaluation may not use more ${what}: its limit is reached.`);
}

/**
 * The path of a binding that stands where the table asks for an object of another kind. An open object lets a `@path`
 * or a `@call` through as one more name, and then the settings that were checked would give way to data that was not.
 * `value` conforms to the table, but for unknown names. A call inside it checks its own arguments when it runs.
 */
function misplacedBinding(schema: Schema, at: number | string | undefined, value: unknown, path: string): string | undefined {
  const node = typeof at === 'number' ? schema[at] : undefined;
  if (node === undefined || value === null || typeof value !== 'object') return undefined;
  const isBound = isObject(value) && isBinding(value);
  if (isBound && node.r === 'value') return undefined;
  if (node.u) return misplacedBinding(schema, node.u.find(member => schema[member]?.t === (isObject(value) ? 'object' : 'array')), value, path);
  if (isObject(value)) {
    if (node.m) {
      const chosen = node.d === undefined ? Object.keys(node.m).find(name => Object.hasOwn(value, name)) : value[node.d];
      return misplacedBinding(schema, own(node.m, String(chosen)) ?? node.e, value, path);
    }
    if (isBound) {
      const asksForObject = node.p || node.c || node.a !== undefined || node.t === 'object';
      return asksForObject && !isBinding(node.p ?? {}) ? path : undefined;
    }
  }
  for (const [name, member] of Object.entries(value)) {
    const found = misplacedBinding(schema, isObject(value) ? own(node.p ?? {}, name) ?? node.a : node.i, member, `${path}/${name}`);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Whether a value, as it is written, takes anything from somewhere else. */
const holdsBinding = (value: unknown): boolean => value !== null && typeof value === 'object' && ((isObject(value) && isBinding(value)) || Object.values(value).some(holdsBinding));

/**
 * What the function returns. It runs in the catalog the call names, else, in a template, in that of the `formatString`
 * around it, else in the surface's default. There is no other fallback.
 *
 * Who may call, and whether a gesture is needed, is decided here, where the function runs. The arguments are checked as
 * they are written, then resolved, then given the types the function asks for.
 *
 * Throws A2uiError, or whatever the function throws. The evaluation must have no `failed`.
 */
export function callFunction(call: FunctionCall, evaluation: Evaluation): unknown {
  const { '@call': name, catalogId, args = {} } = call as { '@call': unknown; catalogId?: unknown; args?: unknown };
  const failure = (problem: string): A2uiError => new A2uiError('EXPRESSION_ERROR', `Function ${JSON.stringify(name)} ${problem}`);
  if (typeof name !== 'string' || name.startsWith('@')) throw failure('is not a function of the standard.');
  if (catalogId !== undefined && typeof catalogId !== 'string') throw failure('must name its catalog with a string.');

  const { surface, budget } = evaluation;
  const catalog = surface.resolveCatalog(catalogId ?? evaluation.templateCatalogId);
  if (catalog === undefined) {
    throw new A2uiError('CATALOG_ERROR', catalogId === undefined
      ? `Function "${name}" names no catalog, and surface "${surface.id}" has no default catalogId.`
      : `Catalog not found: ${catalogId} (named by function "${name}").`);
  }
  const entry = own(catalog.functions, name);
  if (entry === undefined) throw failure(`is not in catalog ${catalog.id}.`);
  if (entry.allowedCallers === 'agentOnly') throw failure('cannot be called by renderer: it is for the agent.');
  if (entry.requiresUserActivation && !evaluation.isUserActivated) throw failure('runs only while a person uses the page.');
  if (entry.execute === undefined) throw failure('has no implementation in this page.');

  // The outermost call is free, so a template of 1,000 calls, or of calls 100 levels deep, still runs.
  if (budget.steps < 0 || budget.depth < 0) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', 'One evaluation may not make more calls or nest them deeper.');
  budget.steps -= 1;
  budget.depth -= 1;
  try {
    if (isObject(args) && isBinding(args)) throw failure('must have an object of named arguments, not a binding.');
    const issue = check(entry.table.schema, entry.table.at, { ...call, args }).find(({ kind }) => kind !== 'unknown');
    if (issue !== undefined) throw failure(`has a wrong argument: ${describeIssue(issue, issue.path)}`);
    const misplaced = misplacedBinding(entry.table.schema, own(entry.table.schema[entry.table.at]?.p ?? {}, 'args'), args, 'args');
    if (misplaced !== undefined) throw failure(`has a binding where its schema has none: ${misplaced}`);

    const resolved = coerce(entry.table, { args: resolveDynamic(args, evaluation) }, characters => spend(budget, 'input', characters)).args as Record<string, unknown>;
    const { dataModel, kept } = surface;
    const place = (path: string): string => resolvePath(path, evaluation.scope.path);
    let hasTaken = holdsBinding(args);
    /** What is made from the data may be what a person typed, and an error is sent to the agent. So its words stay on the page. */
    const withoutItsWords = <T>(sentence: string, run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (hasTaken && error instanceof A2uiError) throw new A2uiError(error.code, sentence, { cause: error });
        throw error;
      }
    };
    const PATH_FAILED = 'A path that a function made from the data failed.';
    const context: FunctionContext = {
      ...surface.environment,
      data: {
        get(path) {
          const value = withoutItsWords(PATH_FAILED, () => evaluation.read(place(path)));
          hasTaken = true;
          return value;
        },
        set(path, value) {
          if (!evaluation.inAction) throw failure('may write data only in an action.');
          withoutItsWords(PATH_FAILED, () => dataModel.set(place(path), value));
        },
      },
      resolve(part) {
        const value = withoutItsWords('A part of a template failed.', () => resolveDynamic(part, { ...evaluation, templateCatalogId: catalog.id }));
        hasTaken ||= holdsBinding(part);
        return value;
      },
      spend: (what, amount) => spend(budget, what, amount),
      once<T>(key: string, make: () => T): T {
        // A key is the function's own: another function may use the same one, or build one from an agent's text.
        const place = `${catalog.id} ${name} ${key}`;
        if (!kept.has(place)) {
          const made = make();
          if (kept.size >= MAX_KEPT) kept.clear();
          kept.set(place, made);
        }
        return kept.get(place) as T;
      },
    };
    return entry.execute(resolved, context);
  } finally {
    budget.depth += 1;
  }
}

/** What the `@checks` of a component say now. */
export interface CheckResults {
  /** False when a check failed as an error, which disables what depends on it. A warning and an information do not. */
  readonly isValid: boolean;
  /** The sentence of each error, in the order of the rules. */
  readonly validationErrors: readonly string[];
  /** Every rule that did not pass, in order, each with its `severity`. */
  readonly validationResults: readonly ValidationResult[];
}

/**
 * Runs the check rules of a component. A rule whose condition cannot be resolved has failed, and its failure goes to
 * `evaluation.failed` when that is there. Each rule has a budget of its own, but for the input, which all of them share.
 */
export function evaluateChecks(rules: unknown, evaluation: Evaluation): CheckResults {
  const validationResults = (Array.isArray(rules) ? rules : []).flatMap((rule: unknown) => failedCheck(isObject(rule) ? rule : {}, evaluation) ?? []);
  const errors = validationResults.filter(({ severity }) => severity === 'error');
  return { isValid: errors.length === 0, validationErrors: errors.flatMap(({ message }) => message ?? []), validationResults };
}

/** The result of a rule that did not pass. */
function failedCheck({ condition, message }: Record<string, unknown>, evaluation: Evaluation): ValidationResult | undefined {
  const said = typeof message === 'string' ? message : undefined;
  let value: unknown;
  try {
    value = withOwnBudget(evaluation, part => resolveDynamic(condition, part));
  } catch (error) {
    evaluation.failed?.(error);
    return { valid: false, message: said ?? reportOf(error).message, severity: 'error' };
  }
  if (toBoolean(value)) return undefined;
  // Only an object with a boolean `valid` is a check result.
  const result = isObject(value) && value.valid === false ? value : {};
  const found = typeof result.message === 'string' ? result.message : undefined;
  // A rule speaks for the function it calls. Data at a path speaks for itself.
  const text = isObject(condition) && Object.hasOwn(condition, '@call') ? said ?? found : found ?? said;
  const { message: _, ...rest } = result;
  return { ...rest, valid: false, ...(text !== undefined && { message: text }), severity: rest.severity === 'warning' || rest.severity === 'info' ? rest.severity : 'error' };
}
