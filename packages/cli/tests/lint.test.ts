// The lint layer (step 1.4): CHECK-101 holds BUILD-304's rule under D44, so
// the reference cases of packages/compiler/tests/reactive-reads.test.ts are
// ported here and must give the same answers; CHECK-102 on build.ts shapes;
// the layer inside `forma check` on fake apps. The real templates run in
// tests/slow/check-templates.test.ts.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import { analyzeFile, LINT_CATALOGUE, reactiveReadsFrom } from '../src/core/lint.js';
import { ownVersion } from '../src/core/versions.js';
import { FAKE_COMPILER, makeCheckApp } from './check-fixtures.js';
import { tempDir, write } from './fixtures.js';

const HEAD = "import { h, mount, createSignal, createMemo, createComputed, createShow } from '@getforma/core';\n";

function codesAt(source: string, file = '/app/page.tsx'): string[] {
  return analyzeFile(source, file).findings.map((f) => `CHECK-101 ${f.line}:${f.column}`);
}

describe('lint: CHECK-101 flags a proved getter read once (BUILD-304 parity)', () => {
  it('reports a signal child at its line and column', () => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nfunction Counter() {\n  return <p>{count()}</p>;\n}\n`;
    expect(codesAt(source)).toEqual(['CHECK-101 4:14']);
    expect(analyzeFile(source, '/app/page.tsx').findings[0]).toMatchObject({ name: 'count', kind: 'signal', position: { kind: 'child' } });
  });

  it('reports a non-event attribute value, naming the attribute', () => {
    const source = `${HEAD}const [cls, setCls] = createSignal('a');\nconst Card = () => <div class={cls()} />;\n`;
    expect(codesAt(source)).toEqual(['CHECK-101 3:32']);
    expect(analyzeFile(source, '/app/page.tsx').findings[0].position).toEqual({ kind: 'attribute', name: 'class' });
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
    expect(codesAt(source, '/app/page.ts')).toEqual(['CHECK-101 5:26', 'CHECK-101 5:62']);
  });

  it('does not look through an angle-bracket cast, as BUILD-304 does not', () => {
    const read = `${HEAD}const [c, setC] = createSignal(0);\nfunction Page() {\n  return h('p', null, <any>c());\n}\n`;
    const declared = `${HEAD}const [c, setC] = <any>createSignal(0);\nfunction Page() {\n  return h('p', null, c());\n}\n`;
    expect(codesAt(read, '/app/page.ts')).toEqual([]);
    expect(codesAt(declared, '/app/page.ts')).toEqual([]);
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
    expect(codesAt(source)).toEqual(['CHECK-101 3:20', 'CHECK-101 4:41', 'CHECK-101 5:50', 'CHECK-101 6:25']);
  });

  it('authenticates an aliased core import and the formajs bridge', () => {
    const aliased = "import { createSignal as signal } from '@getforma/core';\nconst [n, setN] = signal(1);\nconst A = () => <b>{n()}</b>;\n";
    const bridge = "import { createSignal } from 'formajs';\nconst [n, setN] = createSignal(1);\nconst A = () => <b>{n()}</b>;\n";
    expect(codesAt(aliased)).toEqual(['CHECK-101 3:21']);
    expect(codesAt(bridge)).toEqual(['CHECK-101 3:21']);
  });
});

describe('lint: CHECK-101 near misses stay silent (BUILD-304 parity)', () => {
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
    const specifierType = "import { type createSignal } from '@getforma/core';\ndeclare const createSignal2: typeof createSignal;\nconst [count, setCount] = createSignal(0);\nconst P = () => <p>{count()}</p>;\n";
    expect(codesAt(local)).toEqual([]);
    expect(codesAt(typeOnly)).toEqual([]);
    expect(codesAt(other)).toEqual([]);
    expect(codesAt(specifierType)).toEqual([]);
  });

  it('a shadowing parameter, a let getter and an imported getter are not proved', () => {
    const shadow = `${HEAD}const [count, setCount] = createSignal(0);\nconst P = (count: () => number) => <p>{count()}</p>;\nconst Q = ({ count }: { count: () => number }) => <p>{count()}</p>;\n`;
    const reassigned = `${HEAD}let [count, setCount] = createSignal(0);\ncount = () => 1;\nconst P = () => <p>{count()}</p>;\n`;
    const imported = "import { count } from './store';\nconst P = () => <p>{count()}</p>;\n";
    expect(codesAt(shadow)).toEqual([]);
    expect(codesAt(reassigned)).toEqual([]);
    expect(codesAt(imported)).toEqual([]);
  });

  it('a block-scoped shadow, a catch parameter and a for-of binding are not proved', () => {
    const block = `${HEAD}const [count, setCount] = createSignal(0);\nfunction P() { { const count = () => 1; return <p>{count()}</p>; } }\n`;
    const caught = `${HEAD}const [count, setCount] = createSignal(0);\nfunction P() { try { return null; } catch (count: any) { return <p>{count()}</p>; } }\n`;
    const loop = `${HEAD}const [count, setCount] = createSignal(0);\nfunction P() { for (const count of [() => 1]) return <p>{count()}</p>; return null; }\n`;
    const hoisted = `${HEAD}const [count, setCount] = createSignal(0);\nfunction P() { if (true) { var count = () => 1; } return <p>{count()}</p>; }\n`;
    expect(codesAt(block)).toEqual([]);
    expect(codesAt(caught)).toEqual([]);
    expect(codesAt(loop)).toEqual([]);
    expect(codesAt(hoisted)).toEqual([]);
  });

  it('a source that does not parse has no findings', () => {
    expect(analyzeFile('const = <p>{', '/app/broken.tsx').findings).toEqual([]);
  });

  it('a .ts file keeps TypeScript angle-bracket syntax', () => {
    const source = `${HEAD}const [count, setCount] = createSignal(0);\nconst id = <T,>(v: T): T => v;\nfunction Page() { return h('p', null, count()); }\n`;
    expect(codesAt(source, '/app/page.ts')).toEqual(['CHECK-101 4:39']);
  });
});

describe('lint: CHECK-101 judges only a provably mutable getter (D44)', () => {
  const page = (declarations: string, tree: string) => `${HEAD}${declarations}\nexport function Page(props: any) { return ${tree}; }\n`;

  it('a signal with no setter is not flagged: it can never change', () => {
    expect(codesAt(page('const [count] = createSignal(0);', '<p>{count()}</p>'))).toEqual([]);
    expect(codesAt(`${HEAD}const [first] = createSignal('a');\nfunction Page() { return h('h1', null, first()); }\n`, '/app/page.ts')).toEqual([]);
  });

  it('a signal with its setter bound is flagged', () => {
    expect(codesAt(page('const [count, setCount] = createSignal(0);', '<p>{count()}</p>'))).toEqual(['CHECK-101 3:47']);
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
    ['a setter-less signal', 'const [n] = createSignal(1);\nconst a = createMemo(() => n() * 2);'],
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

describe('lint: the module graph (BUILD-304 parity)', () => {
  it('follows relative imports, re-exports and dynamic imports, never packages or styles', () => {
    const dir = tempDir();
    mkdirSync(path.join(dir, 'components'));
    writeFileSync(path.join(dir, 'app.tsx'), `${HEAD}import './styles.css';\nimport { Card } from './components';\nimport('./lazy');\nmount(() => <Card />, '#app');\n`);
    writeFileSync(path.join(dir, 'styles.css'), 'p { color: red }');
    writeFileSync(path.join(dir, 'components', 'index.ts'), "export { Card } from './Card';\n");
    writeFileSync(path.join(dir, 'components', 'Card.tsx'), `${HEAD}const [n, setN] = createSignal(1);\nexport const Card = () => <p>{n()}</p>;\n`);
    writeFileSync(path.join(dir, 'lazy.tsx'), `${HEAD}const [m, setM] = createSignal(1);\nexport default function () { return <p title={m()} />; }\n`);
    const found = reactiveReadsFrom(path.join(dir, 'app.tsx'), dir).flatMap(({ file, findings }) =>
      findings.map((f) => `${path.relative(dir, file).split(path.sep).join('/')}:${f.line}:${f.column}`),
    );
    expect(found.sort()).toEqual(['components/Card.tsx:3:31', 'lazy.tsx:3:47']);
  });

  it('never reads a module outside the app root', () => {
    const outside = tempDir();
    const root = tempDir();
    writeFileSync(path.join(outside, 'Card.tsx'), `${HEAD}const [n, setN] = createSignal(1);\nexport const Card = () => <p>{n()}</p>;\n`);
    const rel = path.relative(root, path.join(outside, 'Card')).split(path.sep).join('/');
    writeFileSync(path.join(root, 'app.tsx'), `${HEAD}import { Card } from '${rel}';\nmount(() => <Card />, '#app');\n`);
    expect(reactiveReadsFrom(path.join(root, 'app.tsx'), root)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The layer inside forma check, on fake apps (no typescript: types is n/a)
// ---------------------------------------------------------------------------

const ISLAND = `import { h, mount, activateIslands, createSignal } from '@getforma/core';

function Counter(props: { count: number }) {
  const [count, setCount] = createSignal(props.count);
  return (
    <section>
      <span>{count()}</span>
      <button onClick={() => setCount(count() + 1)}>+</button>
    </section>
  );
}

await activateIslands({ Counter });
mount(() => <main><Counter count={0} /></main>, '#app');
`;

const PASSING = `import { h, mount, createSignal } from '@getforma/core';
import { count as shared } from './store';

const [title] = createSignal('Fixed');

function rows() {
  return [<li>a</li>, <li>b</li>];
}

function Counter() {
  const [count, setCount] = createSignal(0);
  return (
    <section>
      <h1>{title()}</h1>
      <span>{() => count()}</span>
      <ul>{rows()}</ul>
      <p>{shared()}</p>
      <button onClick={() => setCount(count() + 1)}>+</button>
    </section>
  );
}

mount(() => <Counter />, '#app');
`;

const BROWSER_BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake-dashboard',
  entryPoints: [{ entry: 'src/app.tsx', outfile: 'dashboard.js', ssr: false }],
  routes: { '/': { js: ['dashboard'], css: [] } },
  outputDir: 'dist',
});
`;

const SSR_TABLE_BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  ssrEntryPoints: {
    home: 'src/home/app.tsx',
  },
  routes: { '/': { js: ['home'], css: [] }, '/about': { js: ['about'], css: [] } },
  outputDir: 'dist',
});
`;

async function check(cwd: string, args: Record<string, unknown> = {}) {
  return checkCommand.run(args, { cwd, cliVersion: ownVersion() });
}

const where = (r: Awaited<ReturnType<typeof check>>) => r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`);

beforeEach(() => {
  (globalThis as { __formaFakeCalls?: unknown[] }).__formaFakeCalls = [];
});

describe('lint: the layer in forma check', () => {
  it('flags {count()} with [count, setCount] in an island of an SSR page', async () => {
    const root = makeCheckApp(tempDir(), { home: ISLAND });
    const r = await check(root);
    expect(r.exit).toBe(2);
    expect(r.data.layers).toEqual({ compiler: 'ran', lint: 'ran', types: 'n/a' });
    expect(where(r)).toEqual(['CHECK-101 admin/src/home/app.tsx:7:14']);
    const d = r.data.diagnostics[0];
    expect(d).toMatchObject({ layer: 'lint', severity: 'error', page: 'home', title: LINT_CATALOGUE['CHECK-101'].title });
    expect(d.message).toBe(
      "signal 'count' is read once as a child: the component runs once, so {count()} renders its first value and never updates; write {() => count()} (admin/src/home/app.tsx:7:14)",
    );
    expect(d.fix).toMatch(/\{\(\) => count\(\)\}/);
    expect(JSON.stringify(r.data)).not.toContain(root);
  });

  it('flags it in an ssr:false page and in a component the page imports', async () => {
    const root = makeCheckApp(tempDir(), {}, BROWSER_BUILD_TS);
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'src', 'app.tsx'), "import { h, mount } from '@getforma/core';\nimport { Panel } from './pages/Panel';\nmount(() => <Panel />, '#app');\n");
    write(
      path.join(admin, 'src', 'pages', 'Panel.tsx'),
      "import { h, createSignal } from '@getforma/core';\nexport function Panel() {\n  const [open, setOpen] = createSignal(false);\n  return <div aria-expanded={open()} onClick={() => setOpen(!open())} />;\n}\n",
    );
    const r = await check(root);
    expect(r.data.layers).toMatchObject({ compiler: 'n/a', lint: 'ran' });
    expect(where(r)).toEqual(['CHECK-101 admin/src/pages/Panel.tsx:4:30']);
    expect(r.data.diagnostics[0]).toMatchObject({ page: 'dashboard' });
    expect(r.data.diagnostics[0].message).toContain("as the value of 'aria-expanded'");
  });

  it('passes {() => count()}, setter-less signals, a helper returning elements, event handlers and imported getters', async () => {
    const root = makeCheckApp(tempDir(), { home: PASSING });
    write(path.join(root, 'admin', 'src', 'home', 'store.ts'), "import { createSignal } from '@getforma/core';\nexport const [count, setCount] = createSignal(0);\n");
    const r = await check(root);
    expect(r.data.layers.lint).toBe('ran');
    expect(r.data.diagnostics.filter((d) => d.layer === 'lint')).toEqual([]);
    expect(r.exit).toBe(0);
  });

  it('reports a finding in a module two pages share once', async () => {
    const shared = "import { h, createSignal } from '@getforma/core';\nconst [n, setN] = createSignal(1);\nexport const Badge = () => <b>{n()}</b>;\n";
    const page = "import { h, mount } from '@getforma/core';\nimport { Badge } from '../shared/Badge';\nmount(() => <Badge />, '#app');\n";
    const root = makeCheckApp(tempDir(), { home: page, about: page });
    write(path.join(root, 'admin', 'src', 'shared', 'Badge.tsx'), shared);
    const r = await check(root);
    expect(where(r)).toEqual(['CHECK-101 admin/src/shared/Badge.tsx:3:32']);
  });

  it('skips CHECK-101 with one info line when the installed compiler reports BUILD-304 itself', async () => {
    const root = makeCheckApp(tempDir(), { home: ISLAND });
    const compiler = path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js');
    write(compiler, `${FAKE_COMPILER}\nexport function analyzeReactiveReadsFrom() { return []; }\n`);
    const r = await check(root);
    expect(r.data.diagnostics.filter((d) => d.layer === 'lint')).toEqual([]);
    expect(r.data.layers.lint).toBe('ran');
    expect(r.data.info).toContain(
      'CHECK-101 skipped: the installed @getforma/compiler 3.2.0 reports the same rule as BUILD-304 (server-rendered pages here, browser pages in forma verify build)',
    );
  });

  it('lint is n/a without a build.ts', async () => {
    const root = makeCheckApp(tempDir());
    const { rmSync } = await import('node:fs');
    rmSync(path.join(root, 'admin', 'build.ts'));
    const r = await check(root);
    expect(r.data.layers).toMatchObject({ compiler: 'n/a', lint: 'n/a' });
    expect(r.data.info).toContain('lint layer n/a: no build.ts in admin/');
  });
});

describe('lint: CHECK-102', () => {
  it('finds a mounted SSR page missing from the ssrEntryPoints table, as a note located in build.ts', async () => {
    const mounted = "import { h, mount } from '@getforma/core';\nmount(() => <main>About</main>, '#app');\n";
    const root = makeCheckApp(tempDir(), { about: mounted }, SSR_TABLE_BUILD_TS);
    const r = await check(root);
    expect(where(r)).toEqual(['CHECK-102 admin/build.ts:8:44']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'lint', severity: 'note', page: 'about', title: 'Mounted page missing from ssrEntryPoints' });
    expect(r.data.diagnostics[0].message).toBe(
      "page 'about' (admin/src/about/app.tsx) calls mount() at line 2 and is built in SSR mode, but ssrEntryPoints lists only 'home'",
    );
    // D45: a note is listed but does not fail the check.
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ ok: true, done: false, total: 1 });
  });

  it('stays silent when the page does not mount, is ssr:false, or build.ts keeps no table', async () => {
    const mounted = "import { h, mount } from '@getforma/core';\nmount(() => <main>About</main>, '#app');\n";
    const notMounted = makeCheckApp(tempDir(), { about: "import { mount } from '@getforma/core';\n" }, SSR_TABLE_BUILD_TS);
    const browser = makeCheckApp(tempDir(), { about: mounted }, SSR_TABLE_BUILD_TS.replace("outfile: 'about.js' }", "outfile: 'about.js', ssr: false }"));
    const noTable = makeCheckApp(tempDir(), { about: mounted });
    const ssrOff = makeCheckApp(tempDir(), { about: mounted }, SSR_TABLE_BUILD_TS.replace('  ssr: true,\n', ''));
    for (const root of [notMounted, browser, noTable, ssrOff]) {
      const r = await check(root);
      expect(r.data.diagnostics.filter((d) => d.code === 'CHECK-102')).toEqual([]);
    }
  });

  it('reads the minimal template shape (ssrEntryPoints in the --ssr spread)', async () => {
    const minimalShape = SSR_TABLE_BUILD_TS.replace('  ssr: true,\n', "  ssr: process.argv.includes('--ssr'),\n").replace(
      "  ssrEntryPoints: {\n    home: 'src/home/app.tsx',\n  },\n",
      "  ...(process.argv.includes('--ssr') ? { ssrEntryPoints: {\n    home: 'src/home/app.tsx',\n  } } : {}),\n",
    );
    const mounted = "import { h, mount } from '@getforma/core';\nmount(() => <main>About</main>, '#app');\n";
    const r = await check(makeCheckApp(tempDir(), { about: mounted }, minimalShape));
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.page}`)).toEqual(['CHECK-102 about']);
  });
});
