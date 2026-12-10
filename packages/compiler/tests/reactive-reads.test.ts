/**
 * BUILD-304: a signal read once in a reactive position (FORMA-385).
 * The analysis flags only what it proves; every near miss below stays silent.
 */
import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

import { analyzeReactiveReads, analyzeReactiveReadsFrom } from '../src/reactive-reads';
import { collectDiagnostics, diagnosticEntry } from '../src/diagnostics';
import { generateRealIr } from '../src/esbuild-ssr-plugin';

const HEAD = "import { h, mount, createSignal, createMemo, createComputed, createShow } from '@getforma/core';\n";

function codesAt(source: string, file = '/app/page.tsx'): string[] {
  return analyzeReactiveReads(source, file).map((d) => `${d.code} ${d.line}:${d.column}`);
}

describe('BUILD-304 flags a proved getter read once', () => {
  it('reports a signal child with the file, line, column and catalogue text', () => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nfunction Counter() {\n  return <p>{count()}</p>;\n}\n`;
    const [d, ...rest] = analyzeReactiveReads(source, '/app/page.tsx');
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ code: 'BUILD-304', file: '/app/page.tsx', line: 4, column: 14, strict: true });
    expect(d!.why).toBe(diagnosticEntry('BUILD-304').why);
    expect(d!.fix).toContain('{() => count()}');
    expect(d!.message).toContain("signal 'count' is read once as a child");
    expect(d!.message).toContain('/app/page.tsx:4:14');
  });

  it('reports a non-event attribute value, naming the attribute', () => {
    const source = `${HEAD}const [cls, setCls] = createSignal('a');\nconst Card = () => <div class={cls()} />;\n`;
    const [d] = analyzeReactiveReads(source, '/app/page.tsx');
    expect(d).toMatchObject({ code: 'BUILD-304', line: 3, column: 32 });
    expect(d!.message).toContain("as the value of 'class'");
    expect(d!.message).toContain('class={() => cls()}');
  });

  it.each([
    ['a memo over a mutable signal', 'const [n, setN] = createSignal(1);\nconst double = createMemo(() => n() * 2);', '<p>{double()}</p>'],
    ['a computed over a mutable signal', 'const [n, setN] = createSignal(1);\nconst double = createComputed(() => { return n() * 2; });', '<p>{double()}</p>'],
    ['a fragment child', 'const [count, setCount] = createSignal(0);', '<>{count()}</>'],
    ['a casted read', 'const [count, setCount] = createSignal(0);', '<p>{count()!}</p>'],
    ['an aria attribute', "const [open, setOpen] = createSignal('false');", '<p aria-expanded={open()} />'],
    ['an input value', "const [text, setText] = createSignal('');", '<input value={text()} />'],
  ])('reports %s', (_name, declaration, tree) => {
    expect(codesAt(`${HEAD}${declaration}\nexport function Page() { return ${tree}; }\n`)).toHaveLength(1);
  });

  it('reads h() calls with core h as JSX: a child argument and a props value', () => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nconst [cls, setCls] = createSignal('a');\nfunction Page() {\n  return h('p', { class: cls(), onClick: () => {} }, 'n = ', count());\n}\n`;
    expect(codesAt(source, '/app/page.ts')).toEqual(['BUILD-304 5:26', 'BUILD-304 5:62']);
  });

  it('judges the mount callback, a default export, a nested component and module scope', () => {
    const source = [
      HEAD.trimEnd(),
      'const [count, setCount] = createSignal(0);',
      "mount(() => <main>{count()}</main>, '#app');",
      'export default function () { return <p>{count()}</p>; }',
      'function Outer() { function Inner() { return <i>{count()}</i>; } return <Inner />; }',
      'const header = <header>{count()}</header>;',
    ].join('\n');
    expect(codesAt(source)).toEqual(['BUILD-304 3:20', 'BUILD-304 4:41', 'BUILD-304 5:50', 'BUILD-304 6:25']);
  });

  it('authenticates an aliased core import and the formajs bridge', () => {
    const aliased = "import { createSignal as signal } from '@getforma/core';\nconst [n, setN] = signal(1);\nconst A = () => <b>{n()}</b>;\n";
    const bridge = "import { createSignal } from 'formajs';\nconst [n, setN] = createSignal(1);\nconst A = () => <b>{n()}</b>;\n";
    expect(codesAt(aliased)).toEqual(['BUILD-304 3:21']);
    expect(codesAt(bridge)).toEqual(['BUILD-304 3:21']);
  });
});

describe('BUILD-304 near misses stay silent', () => {
  const silent: Array<[string, string]> = [
    ['a wrapped child', '<p>{() => count()}</p>'],
    ['a wrapped attribute', '<p class={() => count()} />'],
    ['an event handler', '<button onClick={count()} />'],
    ['a lowercase event-like name', '<button onclick={count()} />'],
    ['a ref', '<div ref={count()} />'],
    ['a key', '<div key={count()} />'],
    ['a component prop', '<Card value={count()} />'],
    ['a component child', '<Card>{count()}</Card>'],
    ['an expression around the read', '<p>{count() + 1}</p>'],
    ['a template around the read', '<p>{`${count()}`}</p>'],
    ['a call with an argument', '<p>{count(1)}</p>'],
    ['a helper returning elements', '<div>{renderRows()}</div>'],
    ['a plain function', '<p>{label()}</p>'],
    ['the setter', '<p>{setCount()}</p>'],
    ['a one-time read held in a local', '<p>{initial}</p>'],
    ['a read inside a reactive child', '<div>{() => <p>{count()}</p>}</div>'],
    ['a read inside a createShow branch', '<div>{createShow(() => true, () => <p>{count()}</p>)}</div>'],
  ];
  it.each(silent)('%s', (_name, tree) => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nfunction label() { return 'x'; }\nfunction renderRows() { return [<li />]; }\nfunction Card(props: any) { return <i />; }\nfunction Page() { const initial = count(); return ${tree}; }\n`;
    expect(codesAt(source)).toEqual([]);
  });

  it('a lowercase helper that builds elements is not judged', () => {
    expect(codesAt(`${HEAD}const [count, setCount] = createSignal(0);\nfunction row() { return <li>{count()}</li>; }\nconst Page = () => <ul>{() => row()}</ul>;\n`)).toEqual([]);
  });

  it('a non-const or lowercase const function is not a component', () => {
    expect(codesAt(`${HEAD}const [count, setCount] = createSignal(0);\nlet Page = () => <p>{count()}</p>;\nconst view = () => <p>{count()}</p>;\n`)).toEqual([]);
  });

  it('a createSignal that is not core, or only a type, is not a signal', () => {
    const local = "function createSignal(v: number) { return [() => v] as const; }\nconst [count, setCount] = createSignal(0);\nconst P = () => <p>{count()}</p>;\n";
    const typeOnly = "import type { createSignal } from '@getforma/core';\ndeclare const make: typeof createSignal;\nconst [count] = make(0);\nconst P = () => <p>{count()}</p>;\n";
    const other = "import { createSignal } from 'solid-js';\nconst [count, setCount] = createSignal(0);\nconst P = () => <p>{count()}</p>;\n";
    expect(codesAt(local)).toEqual([]);
    expect(codesAt(typeOnly)).toEqual([]);
    expect(codesAt(other)).toEqual([]);
  });

  it('a shadowing parameter, a let getter and an imported getter are not proved', () => {
    const shadow = `${HEAD}const [count, setCount] = createSignal(0);\nconst P = (count: () => number) => <p>{count()}</p>;\nconst Q = ({ count }: { count: () => number }) => <p>{count()}</p>;\n`;
    const reassigned = `${HEAD}let [count, setCount] = createSignal(0);\ncount = () => 1;\nconst P = () => <p>{count()}</p>;\n`;
    const imported = "import { count } from './store';\nconst P = () => <p>{count()}</p>;\n";
    expect(codesAt(shadow)).toEqual([]);
    expect(codesAt(reassigned)).toEqual([]);
    expect(codesAt(imported)).toEqual([]);
  });

  it('a source that does not parse has no findings', () => {
    expect(analyzeReactiveReads('const = <p>{', '/app/broken.tsx')).toEqual([]);
  });

  it('a .ts file keeps TypeScript angle-bracket syntax', () => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nconst id = <T,>(v: T): T => v;\nfunction Page() { return h('p', null, count()); }\n`;
    expect(codesAt(source, '/app/page.ts')).toEqual(['BUILD-304 4:39']);
  });
});

describe('BUILD-304 judges only a provably mutable getter (D44)', () => {
  const page = (declarations: string, tree: string) => `${HEAD}${declarations}\nexport function Page(props: any) { return ${tree}; }\n`;

  it('a signal with no setter is not flagged: it can never change', () => {
    expect(codesAt(page('const [count] = createSignal(0);', '<p>{count()}</p>'))).toEqual([]);
    expect(codesAt(`${HEAD}const [first] = createSignal('a');\nfunction Page() { return h('h1', null, first()); }\n`, '/app/page.ts')).toEqual([]);
  });

  it('a signal with its setter bound is flagged', () => {
    expect(codesAt(page('const [count, setCount] = createSignal(0);', '<p>{count()}</p>'))).toEqual(['BUILD-304 3:47']);
  });

  it.each([
    ['an empty setter slot', 'const [value, ] = createSignal(0);'],
    ['a hole before nothing', 'const [value, , ] = createSignal(0);'],
    ['no setter slot', 'const [value] = createSignal(0);'],
    ['a setter with a default', 'const [value, setValue = () => {}] = createSignal(0);'],
    ['a rest setter', 'const [value, ...rest] = createSignal(0);'],
  ])('a destructuring with %s is not flagged', (_name, declaration) => {
    expect(codesAt(page(declaration, '<p>{value()}</p>'))).toEqual([]);
  });

  it('a memo over a mutable signal is flagged, as an expression body or a block body', () => {
    const declarations = 'const [n, setN] = createSignal(1);\nconst a = createMemo(() => n() * 2);\nconst b = createComputed(function () { return String(n()); });';
    expect(codesAt(page(declarations, '<p title={b()}>{a()}</p>'))).toHaveLength(2);
  });

  it.each([
    ['props only', 'const a = createMemo(() => props.title);'],
    ['a setter-less signal', "const [n] = createSignal(1);\nconst a = createMemo(() => n() * 2);"],
    ['another memo, not a signal', 'const [n, setN] = createSignal(1);\nconst m = createMemo(() => n());\nconst a = createMemo(() => m() + 1);'],
    ['a signal read only inside a nested function', 'const [n, setN] = createSignal(1);\nconst a = createMemo(() => [1].map(() => n()));'],
    ['a shadowed name', 'const [n, setN] = createSignal(1);\nconst a = createMemo((n: () => number) => n());'],
    ['a literal', 'const a = createMemo(() => 2);'],
  ])('a memo over %s is not flagged', (_name, declarations) => {
    expect(codesAt(page(declarations, '<p>{a()}</p>'))).toEqual([]);
  });

  it('a memo over props inside the component is not flagged', () => {
    const source = `${HEAD}export function Title(props: { title: string }) {\n  const a = createMemo(() => props.title.toUpperCase());\n  return <h1>{a()}</h1>;\n}\n`;
    expect(codesAt(source)).toEqual([]);
  });
});

describe('analyzeReactiveReadsFrom', () => {
  it('follows relative imports, re-exports and dynamic imports, never packages or styles', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'forma-reactive-reads-')));
    try {
      mkdirSync(join(dir, 'components'));
      writeFileSync(join(dir, 'app.tsx'), `${HEAD}import './styles.css';\nimport { Card } from './components';\nimport('./lazy');\nmount(() => <Card />, '#app');\n`);
      writeFileSync(join(dir, 'styles.css'), 'p { color: red }');
      writeFileSync(join(dir, 'components', 'index.ts'), "export { Card } from './Card';\n");
      writeFileSync(join(dir, 'components', 'Card.tsx'), `${HEAD}const [n, setN] = createSignal(1);\nexport const Card = () => <p>{n()}</p>;\n`);
      writeFileSync(join(dir, 'lazy.tsx'), `${HEAD}const [m, setM] = createSignal(1);\nexport default function () { return <p title={m()} />; }\n`);
      const found = analyzeReactiveReadsFrom(join(dir, 'app.tsx')).map((d) => `${relative(dir, d.file).split(sep).join('/')}:${d.line}:${d.column}`);
      expect(found.sort()).toEqual(['components/Card.tsx:3:31', 'lazy.tsx:3:47']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the SSR walk reports BUILD-304 over the page and the modules it imports', () => {
  it('locates a read in an imported component in its own file, and refuses the page', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'forma-reactive-ssr-')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      writeFileSync(join(dir, 'app.tsx'), `${HEAD}import { Card } from './Card';\nmount(() => <main><Card /></main>, '#app');\n`);
      writeFileSync(join(dir, 'Card.tsx'), `${HEAD}const [n, setN] = createSignal(1);\nexport function Card() {\n  return <p>{n()}</p>;\n}\n`);
      const { diagnostics } = collectDiagnostics(() => { try { return generateRealIr(join(dir, 'app.tsx')); } catch { return null; } });
      const reads = diagnostics.filter((d) => d.code === 'BUILD-304');
      expect(reads).toHaveLength(1);
      expect(reads[0]).toMatchObject({ file: join(dir, 'Card.tsx'), line: 4, column: 14, strict: true });
    } finally {
      warn.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
