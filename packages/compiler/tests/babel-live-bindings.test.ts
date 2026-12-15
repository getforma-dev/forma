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
 * The weekly Compatibility Check runs the suite with the real newest Babel 7.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from '@babel/parser';
import _traverse, { Scope } from '@babel/traverse';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { inspectEntryMounts } from '../src/entry-policy';
import { generateRealIr } from '../src/esbuild-ssr-plugin';
import { readFmirContainer } from '../src/fmir';
import { analyzeReactiveReads } from '../src/reactive-reads';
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

const CORE = "import { h, mount, activateIslands, createList, createSignal } from '@getforma/core';\n";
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

  it("core's imported createSignal, so BUILD-304 still sees a signal read once", () => {
    const source = `${CORE}const [count, setCount] = createSignal(0);\nfunction Page() { return <p>{count()}</p>; }\n`;
    expect(analyzeReactiveReads(source, '/app/page.tsx').map(d => d.code)).toEqual(['BUILD-304']);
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

  it('a signal getter is not judged', () => {
    const source = `${CORE}let [count, setCount] = createSignal(0);\ncount = () => 1;\nfunction Page() { return <p>{count()}</p>; }\n`;
    expect(analyzeReactiveReads(source, '/app/page.tsx')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The flag itself
// ---------------------------------------------------------------------------

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const slashes = (path: string) => path.replace(/\\/g, '/');
const PROBE = `${slashes(SRC)}__probe.ts`;

/**
 * Every read of a Babel binding's `constant` in src/, as `file:line`. It asks
 * TypeScript whose property it is, since other things here have a `constant` of
 * their own (a hook's shape, the value rules' environment). A read through `any`
 * cannot be told from Babel's, so it counts as one. `probe` is one more file.
 */
function babelConstantReads(probe = ''): string[] {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, esModuleInterop: true, skipLibCheck: true, noEmit: true,
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = path => path === PROBE || fileExists(path);
  host.readFile = path => path === PROBE ? probe : readFile(path);
  host.getSourceFile = (path, ...rest) => path === PROBE
    ? ts.createSourceFile(path, probe, ...(rest.slice(0, 1) as [ts.ScriptTarget]), true) : getSourceFile(path, ...rest);
  const sources = ts.sys.readDirectory(SRC, ['.ts', '.tsx']);
  expect(sources.length, 'src/ must hold the compiler').toBeGreaterThan(20);
  const program = ts.createProgram([...sources, PROBE], options, host);
  const checker = program.getTypeChecker();
  const babels = (owner: ts.Node): boolean => {
    const type = checker.getApparentType(checker.getNonNullableType(checker.getTypeAtLocation(owner)));
    if (type.flags & ts.TypeFlags.Any) return true;
    return !!checker.getPropertyOfType(type, 'constant')?.declarations
      ?.some(declaration => /\/(?:@types\/babel__|@babel\/)traverse\//.test(slashes(declaration.getSourceFile().fileName)));
  };
  const reads: string[] = [];
  for (const file of program.getSourceFiles()) {
    if (!slashes(file.fileName).startsWith(slashes(SRC))) continue;
    const visit = (node: ts.Node): void => {
      // binding.constant, binding?.constant; binding['constant']; const { constant } = binding.
      const owner = ts.isPropertyAccessExpression(node) && node.name.text === 'constant' ? node.expression
        : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'constant' ? node.expression
        : ts.isBindingElement(node) && ts.isIdentifier(node.propertyName ?? node.name) && ((node.propertyName ?? node.name) as ts.Identifier).text === 'constant' ? node.parent
        : undefined;
      if (owner && babels(owner)) reads.push(`${slashes(relative(SRC, file.fileName))}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return reads;
}

describe("no read of a Babel binding's `constant`", () => {
  // Typing all of src/ takes a second or two here, and more on a busy runner.
  it('src/ asks constantViolations, which means the same under every Babel 7', () => {
    expect(babelConstantReads(),
      'since @babel/traverse 7.29.16 `constant` is false on every named or default import, reassigned or not; '
      + 'use neverReassigned (src/binding.ts), which reads constantViolations').toEqual([]);
  }, 60_000);

  it('the check sees each way to read it, and no other field of that name', () => {
    const probe = [
      "import type { Binding, NodePath } from '@babel/traverse';",
      'declare const binding: Binding; declare const path: NodePath; declare const untyped: any;',
      'export const a = binding.constant;',
      "export const b = path.scope.getBinding('x')?.constant;",
      "export const c = binding['constant'];",
      'export const { constant } = binding;',
      'export function f({ constant: d }: Binding) { return d; }',
      'export const e = untyped.constant;',
      'interface Shape { constant: boolean } declare const shape: Shape | { type: string };',
      "export const g = 'constant' in shape && shape.constant;",
      'declare const env: { constant(name: string): unknown };',
      "export const i = env.constant('x'), j = binding.constantViolations.length === 0;",
    ].join('\n');
    expect(babelConstantReads(probe).filter(read => read.startsWith('__probe')))
      .toEqual([3, 4, 5, 6, 7, 8].map(line => `__probe.ts:${line}`));
  }, 60_000);
});
