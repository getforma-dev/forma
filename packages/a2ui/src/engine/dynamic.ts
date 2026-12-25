// What a value in a component stands for: a literal, a place in the data, or a call.
import type { FunctionCall } from '../generated/types.js';
import { isBinding } from './check.js';
import { A2uiError } from './errors.js';
import { callFunction, spend } from './functions.js';
import { isObject, type Json } from './json.js';
import { MAX_EXPRESSION_INPUT, MAX_EXPRESSION_LENGTH, MAX_EXPRESSION_NESTING, MAX_EXPRESSION_OUTPUT, MAX_EXPRESSION_PARTS, MAX_VALUES } from './limits.js';
import { isDeep, readable, resolvePath } from './pointer.js';
import type { SurfaceModel } from './surface.js';

/** Where a value is resolved. Read it each time and never copy it out: a row that moves changes it in place. */
export interface Scope {
  /** What a relative path continues. */
  readonly path: string;
  /** The number of the row, inside a template. */
  readonly index?: number;
}

/** Reads the data at an absolute path. The caller decides whether a read is tracked. */
export type Read = (path: string) => Json | undefined;

/** What one evaluation may still spend, everything inside it included. */
export interface Budget {
  /** Calls inside the outermost one, and the work of `regex`. */
  steps: number;
  /** Levels of calls inside the outermost one. */
  depth: number;
  /** Characters of `${...}` templates to read. */
  text: number;
  /** Characters for templates to write. */
  output: number;
  /** Characters of the texts that functions work on. The bindings of one value, and the rules of one component, share it. */
  input: number;
  /** Values to look at, shared like `input`: 1 for each that is resolved, brought to a type or judged as a rule, 10 for a step of work on a pattern, and 50 for something that `once` makes. */
  values: number;
}

/** One resolution: every binding and every call in the value shares it. */
export interface Evaluation {
  readonly surface: SurfaceModel;
  readonly scope: Scope;
  readonly read: Read;
  /** Set only while a `${...}` template is resolved: the catalog that its calls run in. */
  readonly templateCatalogId?: string;
  /** True only in the handler of a gesture the browser vouches for. */
  readonly isUserActivated: boolean;
  /** Only in an action may a function write data. */
  readonly inAction: boolean;
  readonly budget: Budget;
  /**
   * Takes the failure of one binding, which then stands for null while the others keep resolving. A call and its
   * arguments are one binding, with a budget of its own but for `input`. Without it a failure is thrown, as an action needs it.
   */
  readonly failed?: ((error: unknown) => void) | undefined;
  /**
   * With `failed`: hears the length of each text that a call has made, before the next binding is resolved. What it
   * throws ends the whole value. A list may hold thousands of calls, and each may write up to its own budget.
   */
  readonly made?: (characters: number) => void;
  /**
   * Set only while a page takes over what a server drew: the functions of the Basic Catalog that the server worked out.
   * Every other function is late. A binding that reaches one stands for null, a check rule that reaches one is passed
   * over, and neither is a failure: `failed` is handed `LATE`, so that its caller can work the value out afterwards.
   * Without `failed`, `LATE` is thrown.
   */
  readonly computed?: ReadonlySet<string> | undefined;
}

/** What a function that waits until the page has taken over hands to `Evaluation.failed`, or throws: see `Evaluation.computed`. */
export const LATE: unique symbol = Symbol();
/** The standard's Basic Catalog: a server works out some of its functions, and no other. */
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
/** Whether a function waits until the page has taken over what a server drew. */
export const isLate = ({ computed }: Evaluation, catalogId: string, name: string): boolean => computed !== undefined && !(catalogId === BASIC && computed.has(name));

/** A full budget, or one for a part of an evaluation that shares its `input` and its `values` with the others. */
export const newBudget = (input = MAX_EXPRESSION_INPUT, values = MAX_VALUES): Budget => ({ steps: MAX_EXPRESSION_PARTS, depth: MAX_EXPRESSION_NESTING, text: MAX_EXPRESSION_LENGTH, output: MAX_EXPRESSION_OUTPUT, input, values });

/**
 * Runs one part of an evaluation with a budget of its own. Only the input and the values are the evaluation's: reading
 * a long text again and again takes time, and so does a part that is one of very many.
 */
export function withOwnBudget<T>(evaluation: Evaluation, run: (part: Evaluation) => T): T {
  const budget = newBudget(evaluation.budget.input, evaluation.budget.values);
  try {
    // What fails inside throws up to here.
    return run({ ...evaluation, failed: undefined, budget });
  } finally {
    evaluation.budget.input = budget.input;
    evaluation.budget.values = budget.values;
  }
}

/**
 * - `{"@path": p}` is the data at `p`, which continues the scope unless it starts with "/".
 * - `{"@call": name}` is what the function returns.
 * - Any other object, and any list, is resolved member by member. A key that starts with "@@" loses one "@".
 * - Everything else is itself.
 *
 * Throws A2uiError, unless the evaluation has `failed`.
 */
export function resolveDynamic(value: unknown, evaluation: Evaluation): unknown {
  // Counted before they are looked at. A literal list in a template is read again for every row.
  if (Array.isArray(value)) {
    spend(evaluation.budget, 'values', value.length);
    return value.map(item => resolveDynamic(item, evaluation));
  }
  if (!isObject(value)) return value;
  if (isBinding(value)) return resolveBinding(value, evaluation);
  const members = Object.entries(value);
  spend(evaluation.budget, 'values', members.length);
  return Object.fromEntries(members.map(([key, member]) => [key.startsWith('@@') ? key.slice(1) : key, resolveDynamic(member, evaluation)]));
}

function resolveBinding(value: Record<string, unknown>, evaluation: Evaluation): unknown {
  const { failed } = evaluation;
  if (failed !== undefined) {
    let result: unknown;
    try {
      result = withOwnBudget(evaluation, part => resolveBinding(value, part));
    } catch (error) {
      failed(error);
      return null;
    }
    // A text at a path is the data's own, and takes no room again.
    if (typeof result === 'string' && !Object.hasOwn(value, '@path')) evaluation.made?.(result.length);
    return result;
  }
  // Asked without a call, because every binding of every row comes through here.
  if ((evaluation.budget.values -= 1) < 0) spend(evaluation.budget, 'values', 0);
  if (Object.hasOwn(value, '@path')) {
    const path = value['@path'];
    if (typeof path !== 'string') throw new A2uiError('EXPRESSION_ERROR', 'The @path of a data binding must be a string.');
    // Each row of a template would write the whole path anew, as long as it is.
    return isDeep(readable(path)) ? undefined : evaluation.read(resolvePath(path, evaluation.scope.path));
  }
  if (value['@call'] === '@index') return rowNumber(value.args, evaluation);
  return callFunction(value as unknown as FunctionCall, evaluation);
}

/** `@index`, the one system function: the number of the row around the value, plus an offset. */
function rowNumber(args: unknown, evaluation: Evaluation): number {
  const { index } = evaluation.scope;
  if (index === undefined) throw new A2uiError('EXPRESSION_ERROR', '@index function can only be evaluated inside a collection template iteration scope.');
  const offset = isObject(args) && args.offset !== undefined ? resolveDynamic(args.offset, evaluation) : 0;
  if (typeof offset !== 'number') throw new A2uiError('EXPRESSION_ERROR', 'The offset of @index must be a number.');
  return index + offset;
}
