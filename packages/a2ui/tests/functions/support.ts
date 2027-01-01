import { functions } from '../../src/basic/functions.js';
import { parsePattern as parse, type Pattern } from '../../src/basic/regex.js';
import { A2uiError, resolveDynamic, type Catalog, type Evaluation, type FunctionEntry, type ProcessorOptions } from '../../src/engine.js';
import { MAX_REGEX_PATTERN, MAX_REGEX_VALUE } from '../../src/engine/limits.js';
import { CATALOG, evaluationOf, startSurface } from '../engine/support.js';

/** The matcher as `regex` calls it: with the engine's error and its two caps, which its file does not import. */
export const parsePattern = (pattern: string): Pattern => parse(pattern, A2uiError, MAX_REGEX_PATTERN, MAX_REGEX_VALUE);

/** A catalog with the standard's functions, whose id is also the default of a surface of `startSurface`. */
export const BASIC: Catalog = { ...CATALOG, functions };
/** A function without a schema. */
export const local = (execute: FunctionEntry['execute'], more: Partial<FunctionEntry> = {}): FunctionEntry => ({ returnType: 'any', table: { schema: [{}], at: 0 }, execute, ...more });
export const withFunctions = (more: Catalog['functions'], id = CATALOG.id): Catalog => ({ id, protocolVersion: '1.0', components: {}, functions: { ...functions, ...more } });

export const call = (name: string, args: Record<string, unknown> = {}): Record<string, unknown> => ({ '@call': name, args });
export const format = (value: unknown): Record<string, unknown> => call('formatString', { value });

/** A surface with the standard's functions and this data, and a way to evaluate a value on it. */
export function page(dataModel: Record<string, unknown> = {}, options: Partial<ProcessorOptions> = {}) {
  const started = startSurface({ dataModel }, { catalogs: [BASIC], locale: 'en-US', ...options });
  return { ...started, evaluate: (value: unknown, more: Partial<Evaluation> = {}): unknown => resolveDynamic(value, evaluationOf(started.surface, more)) };
}

/** The code and the sentence of the failure of `run`. */
export function failureOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    const { code = 'none', message } = error as Error & { code?: string };
    return `${code}: ${message}`;
  }
  return 'it did not fail';
}

