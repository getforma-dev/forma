// BB-117 and BB-118 (bug bash round 4, D.2 and D.3): Forma 3.2's types reject
// the two forms the AGENTS.md block and the skill order. A createList row that
// returns JSX is TS2322 and a browserOnly component used as a tag is TS2786,
// and check's fix line for both was "Fix the type error". The block and the
// skill show the form that passes, and check's fix line gives it.

import { cpSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const TEXTS = [
  ['the AGENTS.md block', read('../../templates/agents-block.md')],
  ['the skill', read('../../skills/forma-stack/SKILL.md')],
] as const;

const LIST_FORM = 'createList(() => props.rows, r => r.id, r => (<li>{r.label}</li>) as HTMLElement)';
const BROWSER_FORM = 'browserOnly(Impl) as (props: Props) => HTMLElement';

const LIST_FIX = "In a createList row, cast the JSX it returns: (<li>…</li>) as HTMLElement (Forma 3.2's types need it)";
const BROWSER_FIX = "Type the browserOnly component: browserOnly(Impl) as (props: Props) => HTMLElement (Forma 3.2.0's types need it). If @getforma/core is newer than 3.2.0, make Impl return an HTML element, a fragment or null instead, with any other result in a <div>";

// Forma 3.2.0's own declarations of the three names (its jsx.d.ts and index.d.ts).
const CORE_TYPES = `declare module '@getforma/core' {
  interface BrowserOnlyComponent<P> {
    (props: P): unknown;
    (el: HTMLElement, props: Record<string, unknown> | null): unknown;
  }
  export function createList<T>(items: () => T[], keyFn: (item: T) => string | number, renderFn: (item: T, index: () => number) => HTMLElement | string | number): DocumentFragment;
  export function browserOnly<P extends object>(component: (props: P) => unknown): BrowserOnlyComponent<P>;
}
declare namespace JSX {
  type Element = HTMLElement | DocumentFragment;
  interface IntrinsicElements { [name: string]: unknown }
}
`;
// The same names after 3.2.0 (#319): JSX takes a browserOnly component where it takes the one inside it.
const BROWSER_ONLY_320 = 'export function browserOnly<P extends object>(component: (props: P) => unknown): BrowserOnlyComponent<P>;';
const LATER_CORE_TYPES = CORE_TYPES
  .replace('interface BrowserOnlyComponent<P> {', 'interface BrowserOnlyComponent<P, R = unknown> {')
  .replace('(props: P): unknown;', '(props: P): R;')
  .replace('(el: HTMLElement, props: Record<string, unknown> | null): unknown;', '(el: HTMLElement, props: Record<string, unknown> | null): R;')
  .replace(BROWSER_ONLY_320, `export function browserOnly<P extends object, R extends HTMLElement | DocumentFragment | null>(component: (props: P) => R): BrowserOnlyComponent<P, R extends HTMLElement ? R | null : HTMLElement | DocumentFragment | null>;
  export function browserOnly<P extends object>(component: (props: P) => {} | null | undefined | void): BrowserOnlyComponent<P>;`);
const TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, jsx: 'preserve', lib: ['ES2022', 'DOM'], types: [] }, include: ['src'] });

const page = (row: string, component: string) => `import { browserOnly, createList } from '@getforma/core';
type Props = { title: string };
declare function Impl(props: Props): HTMLElement;
export const Chart = ${component};
export function Page(props: { rows: { id: number; label: string }[] }) {
  return <main><ul>{${row}}</ul><Chart title="Sales" /></main>;
}
export const wrong: string = 1;
`;

async function check(source: string, coreTypes = CORE_TYPES) {
  const root = makeTsOnly(tempDir());
  cpSync(OWN_TS, path.join(root, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(root, 'tsconfig.json'), TSCONFIG);
  write(path.join(root, 'src', 'core.d.ts'), coreTypes);
  write(path.join(root, 'src', 'page.tsx'), source);
  const r = await checkCommand.run({}, { cwd: root, cliVersion: ownVersion() });
  return r.data.diagnostics.map((d) => [d.code, d.fix]);
}

beforeEach(() => resetTypesSessions());

describe('BB-117, BB-118: the forms Forma 3.2\'s types take', () => {
  it('check\'s fix lines give them; another TS2322 keeps its own', async () => {
    const found = await check(page('createList(() => props.rows, r => r.id, r => <li>{r.label}</li>)', 'browserOnly(Impl)'));
    expect(found.map(([code]) => code)).toEqual(['TS2322', 'TS2786', 'TS2322']);
    expect(found[0][1]).toBe(LIST_FIX);
    expect(found[1][1]).toBe(BROWSER_FIX);
    expect(found[2][1]).toBe("Fix the type error the message names at its file:line; the code (TS<number>) is TypeScript's own.");
  }, 60_000);

  it('a row with a block body is TS2345, and gets the list line too', async () => {
    const found = await check(page('createList(() => props.rows, r => r.id, r => { return <li>{r.label}</li>; })', BROWSER_FORM));
    expect(found).toEqual([
      ['TS2345', LIST_FIX],
      ['TS2322', "Fix the type error the message names at its file:line; the code (TS<number>) is TypeScript's own."],
    ]);
    const cast = await check(page('createList(() => props.rows, r => r.id, r => { return (<li>{r.label}</li>) as HTMLElement; })', BROWSER_FORM));
    expect(cast.map(([code]) => code)).toEqual(['TS2322']);
  }, 60_000);

  it('the forms themselves are clean', async () => {
    expect((await check(page(LIST_FORM, BROWSER_FORM))).map(([code]) => code)).toEqual(['TS2322']);
  }, 60_000);

  it('after 3.2.0 the browserOnly form needs no cast, and the line says what TS2786 means there', async () => {
    const codes = async (component: string) => (await check(page(LIST_FORM, component), LATER_CORE_TYPES)).map(([code]) => code);
    expect(await codes('browserOnly(Impl)')).toEqual(['TS2322']);
    expect(await codes(BROWSER_FORM)).toEqual(['TS2322']);
    const text = await check(page(LIST_FORM, 'browserOnly((props: Props) => props.title)'), LATER_CORE_TYPES);
    expect(text.map(([code]) => code)).toEqual(['TS2786', 'TS2322']);
    expect(text[0][1]).toBe(BROWSER_FIX);
    expect(text[0][1]).toContain('newer than 3.2.0, make Impl return an HTML element');
  }, 60_000);

  it.each(TEXTS)('%s shows them, and not the forms the types reject', (_name, text) => {
    expect(text).toContain(`\`${LIST_FORM}\``);
    expect(text).toContain(`\`${BROWSER_FORM}\``);
    expect(text).not.toContain('r => <li>');
  });
});
