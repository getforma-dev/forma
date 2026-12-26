// The corpus that the page's engine and the evaluator of `forma-a2ui` both answer: spec/agent-ui/corpus/expressions/.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { patterns } from '../../../../scripts/a2ui-regex-patterns.mjs';
import { functions } from '../../src/basic/functions.js';
import { parsePattern } from '../../src/basic/regex.js';
import { MessageProcessor, newBudget, resolveDynamic, type A2uiError, type Catalog, type Evaluation, type FunctionEntry, type Scope, type SurfaceModel } from '../../src/engine.js';
import { readable } from '../../src/engine/pointer.js';
import { catalogFromDocument } from '../../src/testing.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
export const FOLDER = resolve(ROOT, 'spec/agent-ui/corpus/expressions');
const read = <T>(path: string): T => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8')) as T;

interface Place { readonly name: string; readonly path?: string; readonly index?: number }
export interface ExpressionCase extends Place { readonly value: unknown; readonly expect?: unknown; readonly code?: string; readonly late?: true; readonly catalog?: string | null }
export interface CheckCase extends Place { readonly rules: unknown[]; readonly expect: { message?: string; severity: string; failed?: string }[]; readonly values?: number }
export const corpus = read<{ locale: string; timeZone: string; basic: string; own: object; data: Record<string, unknown>; cases: (ExpressionCase | { group: string })[]; checks: CheckCase[] }>('spec/agent-ui/corpus/expressions/cases.json');
const grammar = read<{ seed: number; count: number; levels: number; start: string; scopes: [string, number | null][]; rules: Record<string, string[]> }>('spec/agent-ui/corpus/expressions/grammar.json');

const document = catalogFromDocument(corpus.own);
/** What the functions of the application's own catalog do. */
const DOES: Record<string, NonNullable<FunctionEntry['execute']>> = { shout: ({ text }) => String(text).toUpperCase(), email: ({ text }) => `to ${String(text)}` };
const own: Catalog = { ...document, functions: Object.fromEntries(Object.entries(document.functions).map(([name, entry]) => [name, { ...entry, ...(DOES[name] && { execute: DOES[name] }) }])) };
const basic: Catalog = { ...catalogFromDocument(read(corpus.basic)), functions };

/** A surface with the data of the corpus. */
export function surfaceOf(catalogId: string | null = basic.id, catalogs = [basic, own]): SurfaceModel {
  const processor = new MessageProcessor({ catalogs, locale: corpus.locale, timeZone: corpus.timeZone });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', ...(catalogId !== null && { catalogId }), dataModel: structuredClone(corpus.data) } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error('the surface was refused');
  return surface;
}

/** Reads as a component that is drawn does. */
export function evaluationOf(surface: SurfaceModel, { path = '/', index }: { path?: string | undefined; index?: number | undefined }, more: Partial<Evaluation> = {}): Evaluation {
  const scope: Scope = { path, ...(index !== undefined && { index }) };
  return { surface, scope, read: at => surface.dataModel.get(readable(at)), isUserActivated: false, inAction: false, budget: newBudget(), ...more };
}

/** Xorshift, on 32 bits. */
function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % below;
  };
}

/** Random expressions with the row they stand in. `crates/forma-a2ui/tests/eval/pairs.rs` makes the same ones, step by step. */
export function* expressions(): Generator<{ text: string; path: string; index: number | undefined }> {
  const { seed, count, levels, start, scopes, rules } = grammar;
  const random = randomOf(seed);
  const write = (name: string, level: number): string => {
    const all = rules[name] as string[];
    const flat = level > 0 ? [] : all.filter(rule => !/<[a-z]+>/.test(rule));
    const list = flat.length > 0 ? flat : all;
    return (list[random(list.length)] as string).replace(/<([a-z]+)>/g, (_, inside: string) => write(inside, level - 1));
  };
  for (let made = 0; made < count; made += 1) {
    const [path, index] = scopes[random(scopes.length)] as [string, number | null];
    yield { text: write(start, levels), path, index: index ?? undefined };
  }
}

/** What the page says while it takes a server's drawing over: a function that the server does not compute is late as soon as it is found. */
class Late extends Error {}
const COMPUTED = ['required', 'regex', 'length', 'numeric', 'email', 'formatString', 'and', 'or', 'not', 'openUrl'];
const lateIn = (catalog: Catalog, computed: readonly string[]): Catalog => ({
  ...catalog,
  functions: Object.fromEntries(Object.entries(catalog.functions).map(([name, entry]) => {
    if (computed.includes(name) || entry.allowedCallers === 'agentOnly') return [name, entry];
    // Asked for before the arguments are resolved, and the table lets any of them through.
    return [name, { returnType: entry.returnType, table: { schema: [{}], at: 0 }, get execute(): never { throw new Late(); } }];
  })),
});

/** One line for each expression: what it stands for, the characters its functions worked on, and the values looked at. */
export function answers(): string[] {
  const surface = surfaceOf(basic.id, [lateIn(basic, COMPUTED), lateIn(own, [])]);
  const full = newBudget();
  return [...expressions()].map(({ text, path, index }) => {
    const [value, budget] = [JSON.parse(text) as unknown, newBudget()];
    // A pattern counts when it is read first, so each expression starts as a drawing does.
    surface.kept.clear();
    let answer: string;
    try {
      answer = JSON.stringify(resolveDynamic(value, evaluationOf(surface, { path, index }, { budget }))) ?? '';
    } catch (error) {
      answer = error instanceof Late ? 'late' : (error as A2uiError).code;
    }
    return `${answer} ${full.input - budget.input} ${full.values - budget.values}`;
  });
}

const LETTERS = ['a', 'a', 'b', 'c', 'foo', '\u{1F600}', '1', ' ', '\n', 'é', 'A', '_', '.', 'ſ', '\u2028', '\0', 'aaaaaaaaaaaaaaaaa', 'abcdefghijklmnop'];
/**
 * For each pattern of `scripts/a2ui-regex-patterns.mjs` and a random value: "y" when it matches, "n" when it does not,
 * "." when the pattern is refused. After each thousand, the work that took.
 */
export function matches(): { answers: string; work: number[] } {
  const random = randomOf(grammar.seed);
  let said = '';
  const work: number[] = [];
  patterns().forEach((pattern, place) => {
    if (place % 1000 === 0) work.push(0);
    const value = Array.from({ length: random(8) }, () => LETTERS[random(LETTERS.length)]).join('');
    let parsed;
    try {
      parsed = parsePattern(pattern);
    } catch {
      said += '.';
      return;
    }
    said += parsed.matches(value, amount => { work[work.length - 1]! += amount; }) ? 'y' : 'n';
  });
  return { answers: said, work };
}
