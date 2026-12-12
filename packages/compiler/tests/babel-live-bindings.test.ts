/**
 * BB-121: `binding.constant` is not "never reassigned".
 *
 * Until @babel/traverse 7.29.15 a binding's `constant` was false only when
 * `constantViolations` held something. Since 7.29.16 Babel also clears it on
 * every named or default import, because an import is a live view of another
 * module's variable; nothing reassigns it here, and `constantViolations` stays
 * empty. The compiler read the flag to know its own imports, so every page was
 * refused with a false BUILD-611.
 *
 * The repository's lockfile holds a Babel older than that, the one the
 * templates' lockfiles pin under the compiler, so the pages below are compiled
 * with Babel made to answer as 7.29.16 and later do: they fail without the fix
 * whichever Babel is installed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from '@babel/parser';
import _traverse, { Scope } from '@babel/traverse';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectEntryMounts } from '../src/entry-policy';
import { generateRealIr } from '../src/esbuild-ssr-plugin';
import { readFmirContainer } from '../src/fmir';
import { getStrings } from './helpers/fmir';
import { renderDefaults } from './helpers/render';

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/**
 * Babel as 7.29.16 and later: a named or default import's binding is registered
 * with `constant` false, and no constantViolations. The compiler loads this same
 * module. The file's afterEach undoes it.
 */
function importsAreLive(): void {
  const register = Scope.prototype.registerBinding;
  vi.spyOn(Scope.prototype, 'registerBinding').mockImplementation(function (this: Scope, kind, path, bindingPath) {
    register.call(this, kind, path, bindingPath);
    const declaration = path.parent;
    if (String(kind) !== 'module' || path.isImportNamespaceSpecifier()) return;
    if (declaration.type === 'ImportDeclaration' && declaration.phase === 'source') return;
    for (const name of Object.keys(path.getBindingIdentifiers())) this.getOwnBinding(name)!.constant = false;
  });
}

/** What Babel itself says of each binding at the top of `source`: its `constant`, and how often it is reassigned. */
function bindingsOf(source: string): Record<string, [constant: boolean, violations: number]> {
  const traverse = (typeof _traverse === 'function' ? _traverse : (_traverse as any).default) as typeof _traverse;
  let found: Record<string, [boolean, number]> = {};
  traverse(parse(source, { sourceType: 'module' }), {
    Program(path) {
      found = Object.fromEntries(Object.entries(path.scope.bindings)
        .map(([name, binding]) => [name, [binding.constant, binding.constantViolations.length]]));
    },
  });
  return found;
}

describe('Babel made to answer as 7.29.16 and later', () => {
  const source = "import fallback, { named, named as alias } from './a';\nimport * as space from './b';\nconst local = 1;\nlet moved = 1;\nmoved = 2;\nalias = 3;\n";
  const newest = { fallback: [false, 0], named: [false, 0], alias: [false, 1], space: [true, 0], local: [true, 0], moved: [false, 1] };
  const installed = bindingsOf(source);

  it('a named or default import is not constant, though nothing reassigns it', () => {
    importsAreLive();
    expect(bindingsOf(source)).toEqual(newest);
  });

  it('and nothing of it stays for the next test', () => {
    expect(bindingsOf(source)).toEqual(installed);
    importsAreLive();
    vi.restoreAllMocks();
    expect(bindingsOf(source)).toEqual(installed);
  });
});

const CORE = "import { h, mount, activateIslands, createList } from '@getforma/core';\n";
function emit(files: Record<string, string>): Uint8Array {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'forma-live-bindings-'))); dirs.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = generateRealIr(join(dir, 'app.tsx'));
  expect(result, 'the page must emit native IR').not.toBeNull();
  return result!.binary;
}
const html = (files: Record<string, string>) => renderDefaults(emit(files), { stripMarkers: true });

describe('an imported binding that nothing reassigns is proved', () => {
  beforeEach(importsAreLive);

  it('a page entry with a named core mount import', () => {
    const entry = "import { mount } from '@getforma/core';\nfunction Page() { return <p>hello</p>; }\nmount(() => Page(), '#app');\n";
    expect(inspectEntryMounts(entry, 'app.tsx')).toMatchObject({ start: entry.indexOf('mount(()') });
    expect(html({ 'app.tsx': entry })).toBe('<p>hello</p>');
  });

  it.each([
    ['named', '{ Page }', 'export function Page()'],
    ['aliased', '{ Home as Page }', 'export function Home()'],
    ['default', 'Page', 'export default function Page()'],
  ])('a page component by %s import', (_name, clause, declaration) => {
    expect(html({
      'app.tsx': `${CORE}import ${clause} from './page';\nmount(() => Page(), '#app');\n`,
      'page.tsx': `${CORE}${declaration} { return <main>page</main>; }\n`,
    })).toBe('<main>page</main>');
  });

  it('an imported component inside the page', () => {
    expect(html({
      'app.tsx': `${CORE}import { Title } from './title';\nexport function Page() { return <main><Title /></main>; }\nmount(() => Page(), '#app');\n`,
      'title.tsx': `${CORE}export function Title() { return <h1>title</h1>; }\n`,
    })).toBe('<main><h1>title</h1></main>');
  });

  it('a list by the imported createList keeps its key', () => {
    const binary = emit({
      'app.tsx': `${CORE}import { Rows } from './rows';\nmount(() => Rows({ rows: [{ id: 'a' }] }), '#app');\n`,
      'rows.tsx': `${CORE}export function Rows(p: { rows: { id: string }[] }) { return <ul>{createList(() => p.rows, r => r.id, r => <li>{r.id}</li>)}</ul>; }\n`,
    });
    // Section 6 holds the key of each proved list; its first word counts them.
    const keys = readFmirContainer(binary).sections.find(section => section.id === 6);
    expect(new DataView(keys!.bytes.buffer, keys!.bytes.byteOffset).getUint32(0, true)).toBe(1);
  });

  it('an island whose root is an imported helper', () => {
    const binary = emit({
      'app.tsx': `${CORE}import { Box } from './box';\nexport function Badge() { return Box(); }\nexport function Page() { return h('main', null, Badge()); }\nactivateIslands({ Badge });\nmount(() => Page(), '#app');\n`,
      'box.tsx': `${CORE}export function Box() { return <section>box</section>; }\n`,
    });
    expect(getStrings(binary)).toEqual(expect.arrayContaining(['section', 'box']));
  });
});

describe('a binding that is really reassigned is still refused', () => {
  beforeEach(importsAreLive);

  it.each([
    ['mount', "import { mount } from '@getforma/core';\nmount = other;\nmount(() => Page(), '#app');\n", /BUILD-611 app\.tsx:3:.*must be called directly/s],
    ['a core namespace', "import * as core from '@getforma/core';\ncore = other;\ncore.h('p', null);\n", /BUILD-611 app\.tsx:3:.*core namespace/s],
  ])('the import of %s', (_name, source, message) => {
    // A write is no reference to Babel, so the refusal is at the first read.
    expect(() => inspectEntryMounts(source, 'app.tsx')).toThrow(message);
  });

  it.each([
    ['a local page', { 'app.tsx': `${CORE}function Page() { return <p>one</p>; }\nPage = () => <p>two</p>;\nmount(() => Page(), '#app');\n` }, /BUILD-610.*reassigned/s],
    ['an imported page', { 'app.tsx': `${CORE}import { Page } from './page';\nPage = () => <p>two</p>;\nmount(() => Page(), '#app');\n`, 'page.tsx': 'export function Page() { return <p>one</p>; }\n' }, /BUILD-610.*reassigned/s],
    ['an island root helper', { 'app.tsx': `${CORE}let Box = () => h('section', null, 'one');\nBox = () => h('section', null, 'two');\nexport function Badge() { return Box(); }\nexport function Page() { return h('main', null, Badge()); }\nactivateIslands({ Badge });\nmount(() => Page(), '#app');\n` }, /BUILD-621.*immutable lexical helper/s],
  ])('%s', (_name, files, message) => {
    expect(() => emit(files as Record<string, string>)).toThrow(message);
  });
});
