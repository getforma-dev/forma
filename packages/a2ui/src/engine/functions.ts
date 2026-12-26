// Runs a function of a catalog, and the checks of a component.
import { check } from '../../../shared/check.js';
import type { FunctionCall, ValidationResult } from '../generated/types.js';
import type { FunctionContext } from './catalog.js';
import { checkCall, isBinding } from './check.js';
import { coerce, toBoolean } from './coerce.js';
import { LATE, resolveDynamic, withOwnBudget, type Budget, type Evaluation } from './dynamic.js';
import { A2uiError, describeIssue, reportOf } from './errors.js';
import { isObject } from './json.js';
import { resolvePath } from './pointer.js';

/** How many things a surface keeps for its functions. A page needs a few; an agent that asks for more only makes it slower. */
const MAX_KEPT = 100;
/** What making one of them counts for, in values: an Intl formatter takes as long as some ten. An agent that names 200 currencies in turn has each made again. */
const MAKING = 50;

/** Takes work from a budget. Throws RECURSION_LIMIT_EXCEEDED when that is used up. */
export function spend(budget: Budget, what: keyof Budget, amount: number): void {
  budget[what] -= amount;
  if (budget[what] < 0) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `One evaluation may not use more ${what}: its limit is reached.`);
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
  const { surface, budget, templateCatalogId } = evaluation;
  const failure = (problem: string): A2uiError => new A2uiError('EXPRESSION_ERROR', `Function ${JSON.stringify(call['@call'])} ${problem}`);
  const called = checkCall(call, '', {
    surfaceId: surface.id,
    catalog: (id = templateCatalogId) => surface.resolveCatalog(id),
    say: (_, message, code) => { throw new A2uiError(code === 'CATALOG_NOT_FOUND' ? 'CATALOG_ERROR' : 'EXPRESSION_ERROR', message); },
    run: (schema, at, value, path, look) => {
      const issue = check(schema, at, value, undefined, look).find(({ kind }) => kind !== 'unknown');
      if (issue !== undefined) throw failure(`has a wrong argument: ${describeIssue(issue, path + issue.path)}`);
    },
  });
  if (called?.entry.requiresUserActivation && !evaluation.isUserActivated) throw failure('runs only while a person uses the page.');
  if (called?.entry.execute === undefined) throw failure('has no implementation in this page.');
  const { catalog, entry } = called;
  // A server stops here too: at a function it has not, whatever its arguments would come to.
  if (evaluation.computed?.has(`${catalog.id} ${call['@call']}`) === false) throw LATE;

  // The outermost call is free, so a template of 1,000 calls, or of calls 100 levels deep, still runs.
  if (budget.steps < 0 || budget.depth < 0) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', 'One evaluation may not make more calls or nest them deeper.');
  budget.steps -= 1;
  budget.depth -= 1;
  try {
    const resolved = coerce(entry.table, { args: resolveDynamic(call.args ?? {}, evaluation) }, characters => spend(budget, 'input', characters)).args as Record<string, unknown>;
    const { dataModel, kept } = surface;
    const place = (path: string): string => resolvePath(path, evaluation.scope.path);
    let hasTaken = holdsBinding(call.args);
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
      spend(what, amount) {
        spend(budget, what, amount);
        // A step is some ten microseconds of work on a pattern: ten of the values that a drawing may look at.
        if (what === 'steps') spend(budget, 'values', amount * 10);
      },
      once<T>(key: string, make: () => T): T {
        // A key is the function's own: another function may use the same one, or build one from an agent's text.
        const place = `${catalog.id} ${call['@call']} ${key}`;
        if (!kept.has(place)) {
          spend(budget, 'values', MAKING);
          const made = make();
          if (kept.size >= MAX_KEPT) kept.clear();
          kept.set(place, made);
        }
        return kept.get(place) as T;
      },
    };
    return called.entry.execute(resolved, context);
  } finally {
    budget.depth += 1;
  }
}

/** What the `@checks` of a component say now. */
export interface CheckResults {
  /** False when a check failed as an error, or is not known yet, which disables what depends on it. A warning and an information do not. */
  readonly isValid: boolean;
  /** The sentence of each error, in the order of the rules. */
  readonly validationErrors: readonly string[];
  /**
   * Every rule that did not pass, in order, each with its `severity`. One without a `severity` is not known yet: its
   * function waits for a file of its own (`FunctionEntry.load`). It has failed nothing, so it has no sentence.
   */
  readonly validationResults: readonly ValidationResult[];
}

/**
 * Runs the check rules of a component. A rule whose condition cannot be resolved has failed, and its failure goes to
 * `evaluation.failed` when that is there. Each rule has a budget of its own, but for the input and the values, which
 * all of them share. Throws RECURSION_LIMIT_EXCEEDED when there are more rules than the evaluation may still look at.
 */
export function evaluateChecks(rules: unknown, evaluation: Evaluation): CheckResults {
  const all: readonly unknown[] = Array.isArray(rules) ? rules : [];
  // Every row of a template judges every rule again. A component without rules has nothing to judge, also in a drawing
  // that has done all its work: it is not left out.
  if (all.length > 0) spend(evaluation.budget, 'values', all.length);
  const validationResults = all.flatMap(rule => failedCheck(isObject(rule) ? rule : {}, evaluation) ?? []);
  // One that is not known yet stops as an error does, and has no sentence.
  const errors = validationResults.filter(({ severity }) => !severity || severity === 'error');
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
    // Of a rule that waits nobody knows yet whether it holds, so it says nothing. One that waits for the page to take
    // over is passed over, as the server did. One that waits for a file is in the list, for what a person acts with.
    if (error === LATE) return evaluation.computed ? undefined : { valid: false };
    return { valid: false, message: said ?? reportOf(error).message, severity: 'error' };
  }
  if (toBoolean(value)) return undefined;
  // Only an object with a boolean `valid` is a check result.
  const result = isObject(value) && value.valid === false ? value : {};
  const found = typeof result.message === 'string' ? result.message : undefined;
  // A rule speaks for the function it calls. Data at a path speaks for itself.
  const text = isObject(condition) && Object.hasOwn(condition, '@call') ? said ?? found : found ?? said;
  // Data may be an object of any size, and every row of a template makes a copy of it. The four members that the standard
  // names are part of the rule.
  spend(evaluation.budget, 'values', Math.max(0, Object.keys(result).length - 4));
  const { message: _, ...rest } = result;
  return { ...rest, valid: false, ...(text !== undefined && { message: text }), severity: rest.severity === 'warning' || rest.severity === 'info' ? rest.severity : 'error' };
}
