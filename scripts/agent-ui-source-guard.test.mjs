// What an agent sends reaches a page through @getforma/ag-ui and @getforma/a2ui, so
// neither package may hold a way to turn a string into markup or code. The source and
// the production bundles are parsed, not searched: a comment or a longer name that
// mentions a sink is not a finding, and a property reached through brackets is. A name
// put together at run time, or a method kept in a variable first, is beyond a parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';
import { EXPERIMENTAL_NPM_PACKAGES } from './experimental-line.mjs';
import { ROOT, bundle, publicEntries, serverEntries } from './agent-ui-size.mjs';

const HTML_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'createContextualFragment',
  'parseFromString', 'srcdoc', 'dangerouslySetInnerHTML', 'trustedHtml']);
/** Exports of @getforma/core that parse an HTML string, under names too common to refuse everywhere. */
const CORE_HTML_IMPORTS = new Set(['template', 'templateMany']);

/** The last name in the expression a member is read from: `ownerDocument` for `node.ownerDocument!`. */
function receiverName(node) {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) node = node.expression;
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : '';
}

/** Every use of a refused construct in one file, as `rule: text`. */
function violations(code, fileName = 'source.ts') {
  const found = [];
  const report = (rule, node) => found.push(`${rule}: ${node.getText().slice(0, 60)}`);
  const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined;
  const writesDocument = (node, member) => /^write(ln)?$/.test(member) && /doc(ument)?$/i.test(receiverName(node.expression));
  const visit = node => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      if (HTML_SINKS.has(node.text)) report('HTML sink', parent);
      if (node.text === 'eval') report('eval', parent);
      if (node.text === 'Function' && !ts.isTypeNode(parent) && !(ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword)) report('Function constructor', parent);
      if (node.text === 'console') report('console', parent);
    } else if (ts.isElementAccessExpression(node)) {
      const name = literal(node.argumentExpression);
      if (HTML_SINKS.has(name) || writesDocument(node, name)) report('HTML sink', node);
      if (name === 'eval') report('eval', node);
      if (name === 'Function') report('Function constructor', node);
      if (name === 'console') report('console', node);
    } else if (ts.isPropertyAssignment(node)) {
      if (HTML_SINKS.has(literal(node.name))) report('HTML sink', node);
    } else if (ts.isComputedPropertyName(node)) {
      if (HTML_SINKS.has(literal(node.expression))) report('HTML sink', node.parent);
    } else if (ts.isPropertyAccessExpression(node)) {
      if (writesDocument(node, node.name.text)) report('HTML sink', node);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText().split('.').at(-1);
      if (/^set(Attribute|AttributeNS|Attr)$/.test(callee) && node.arguments.some(argument => HTML_SINKS.has(literal(argument)))) report('HTML sink', node);
      if (/(^|\.)(Reflect\.(get|set|defineProperty)|Object\.defineProperty)$/.test(node.expression.getText()) && HTML_SINKS.has(literal(node.arguments[1]))) report('HTML sink', node);
      if (/^set(Timeout|Interval)$/.test(callee) && literal(node.arguments[0]) !== undefined) report('eval', node);
    } else if (ts.isImportDeclaration(node) && literal(node.moduleSpecifier)?.startsWith('@getforma/core')) {
      const names = node.importClause?.namedBindings;
      if (names && ts.isNamedImports(names)) for (const each of names.elements) if (CORE_HTML_IMPORTS.has((each.propertyName ?? each.name).text)) report('HTML sink', each);
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /javascript:/i.test(node.text)) report('javascript: address', node);
    if (ts.isRegularExpressionLiteral(node) && /javascript:/i.test(node.text)) report('javascript: address', node);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true));
  return found;
}

/** What the module graph of a built file reaches outside `directory`, by the bundler's own account. */
async function outsideImports(entry, directory) {
  const { metafile } = await build({ entryPoints: [entry], absWorkingDir: directory, bundle: true, write: false, metafile: true, format: 'esm', platform: 'neutral', packages: 'external', logLevel: 'silent' });
  return Object.entries(metafile.inputs).flatMap(([input, { imports }]) => [
    ...(input.startsWith('..') ? [input] : []), ...imports.filter(each => each.external).map(each => each.path)]);
}

/** The same for its type declarations: a type from an absent package breaks an application's type check. */
function outsideTypes(entry, seen = new Set()) {
  if (seen.has(entry)) return [];
  seen.add(entry);
  const { importedFiles, typeReferenceDirectives } = ts.preProcessFile(readFileSync(entry, 'utf8'));
  return [...typeReferenceDirectives, ...importedFiles].flatMap(({ fileName }) =>
    fileName.startsWith('.') ? outsideTypes(resolve(dirname(entry), fileName.replace(/\.js$/, '.d.ts')), seen) : [fileName]);
}

function manifestFailures(manifest) {
  const failures = ['dependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies'].filter(kind => manifest[kind] && Object.keys(manifest[kind]).length);
  return [...failures, ...Object.keys(manifest.peerDependencies ?? {}).filter(name => !name.startsWith('@getforma/')).map(name => `peer ${name}`)];
}

for (const name of EXPERIMENTAL_NPM_PACKAGES) {
  test(`@getforma/${name}: no HTML sink, no code from a string and no javascript: address in the source`, () => {
    const directory = resolve(ROOT, `packages/${name}/src`);
    const files = readdirSync(directory, { recursive: true }).filter(file => /\.[cm]?[jt]sx?$/.test(file));
    assert(files.includes('index.ts'), 'the scan must read the package');
    const found = files.flatMap(file => violations(readFileSync(join(directory, file), 'utf8'), file)
      .filter(each => !each.startsWith('console:')).map(each => `${file}: ${each}`));
    assert.deepEqual(found, []);
  });
  test(`@getforma/${name}: no runtime dependency`, () => {
    assert.deepEqual(manifestFailures(JSON.parse(readFileSync(resolve(ROOT, `packages/${name}/package.json`), 'utf8'))), []);
  });
}

test('the production bundle of every page entry is free of the same constructs, and of console calls', async () => {
  // Also the entries that only some pages have: the forms, the takeover, and the catalog of `@getforma/a2ui-data`.
  const pages = publicEntries().filter(entry => entry.page || entry.adds !== undefined);
  assert(pages.length >= 9);
  for (const { specifier } of pages) {
    const { code, inputs } = await bundle(`export * from ${JSON.stringify(specifier)};`);
    assert(inputs.some(input => /^packages\/(a2ui|ag-ui|a2ui-data)\/dist\//.test(input)), `${specifier}: the built package was not read`);
    assert.deepEqual(violations(Buffer.from(code).toString(), 'bundle.js'), [], specifier);
  }
});

/** The files of a built package that a page downloads when it imports `entry`. What it loads later stays out. */
function loadedFrom(entry, metafile) {
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { path, kind, external } of metafile.inputs[file].imports) if (!external && kind !== 'dynamic-import') visit(path);
  };
  visit(entry);
  return seen;
}

test('no page entry loads the vocabulary or the generator, and a page that asks for the generator does not bundle', async () => {
  const directory = resolve(ROOT, 'packages/a2ui');
  const { metafile } = await build({ entryPoints: ['dist/*.js'], absWorkingDir: directory, outdir: 'out', bundle: true, write: false, metafile: true, format: 'esm', platform: 'node', packages: 'external', logLevel: 'silent' });
  const filesOf = specifier => loadedFrom(`dist/${specifier.split('/')[2] ?? 'index'}.js`, metafile);
  const entries = publicEntries().filter(({ specifier }) => /^@getforma\/a2ui(?:\/|$)/.test(specifier));
  const forNode = new Set(entries.filter(({ node }) => node).flatMap(({ specifier }) => [...filesOf(specifier)]));
  assert.deepEqual(entries.filter(({ node }) => node).map(({ specifier }) => specifier), ['@getforma/a2ui/define', '@getforma/a2ui/build']);
  assert(forNode.has('dist/define.js') && forNode.has('dist/build.js') && forNode.size >= 3, 'the graph must be read');
  const pages = entries.filter(({ page }) => page).map(({ specifier }) => specifier);
  assert(pages.length >= 4);
  for (const specifier of pages) {
    assert.deepEqual([...filesOf(specifier)].filter(file => forNode.has(file)), [], specifier);
    // A sentence of the vocabulary, one of the generator, and a word of the vendored schemas.
    assert.doesNotMatch(Buffer.from((await bundle(`export * from ${JSON.stringify(specifier)};`)).code).toString(), /has no sentence for the model|beside the declaration|A JSON Pointer path to a value/, specifier);
  }
  await assert.rejects(bundle('export * from "@getforma/a2ui/build";'), /Could not resolve "node:(fs|crypto|path)"/);
});

test('no entry reads the compiled views, which are for a server, and none can be bundled into a page', async () => {
  const [{ specifier, file }, ...others] = serverEntries();
  // The catalog of `@getforma/a2ui-data` has the same list, and its document beside it.
  assert.deepEqual([specifier, others.map(each => each.specifier)], ['@getforma/a2ui/views.json', ['@getforma/a2ui-data/views.json', '@getforma/a2ui-data/catalog.json']]);
  const { views } = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(Object.keys(views).length, 18);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(others[0].file, 'utf8')).views), ['Figure', 'Table']);
  // The bundler names each file it read, so a page that imports the list shows what the others must not.
  const isForServer = input => /^packages\/a2ui(?:-data)?\/dist\/views/.test(input);
  assert.deepEqual((await bundle(`export { default } from ${JSON.stringify(specifier)};`)).inputs.filter(isForServer), ['packages/a2ui/dist/views.json']);
  assert.deepEqual((await bundle(`export { default } from ${JSON.stringify(others[0].specifier)};`)).inputs.filter(isForServer), ['packages/a2ui-data/dist/views.json']);
  for (const entry of publicEntries().filter(({ style }) => !style)) {
    const { inputs } = await bundle(`export * from ${JSON.stringify(entry.specifier)};`, ROOT, entry.node ? 'node' : 'browser');
    assert.deepEqual(inputs.filter(isForServer), [], entry.specifier);
  }
  await assert.rejects(bundle(`import ${JSON.stringify(resolve(dirname(file), views.Text))};`), /No loader is configured for "\.ir" files/);
});

test("@getforma/ag-ui's base entry reaches nothing outside its package, in code or in types", async () => {
  const directory = resolve(ROOT, 'packages/ag-ui');
  assert.deepEqual(await outsideImports('dist/index.js', directory), []);
  assert.deepEqual(outsideTypes(join(directory, 'dist/index.d.ts')), []);
});

test('@getforma/ag-ui/forma reaches @getforma/core and nothing else, and is the only source file that names it', async () => {
  const directory = resolve(ROOT, 'packages/ag-ui');
  assert.deepEqual(await outsideImports('dist/forma.js', directory), ['@getforma/core']);
  const sources = readdirSync(join(directory, 'src'), { recursive: true }).map(String).filter(name => name.endsWith('.ts'));
  assert.deepEqual(sources.filter(name => /from ['"]@getforma\/core/.test(readFileSync(join(directory, 'src', name), 'utf8'))), ['forma.ts']);
});

test('@getforma/a2ui/ag-ui and ./approvals reach @getforma/core and nothing else at run time, and only ./conversation loads @getforma/ag-ui', async () => {
  const directory = resolve(ROOT, 'packages/a2ui');
  assert.deepEqual(await outsideImports('dist/ag-ui.js', directory), ['@getforma/core']);
  assert.deepEqual([...new Set(await outsideImports('dist/approvals.js', directory))], ['@getforma/core']);
  // Their types are where the two packages meet: a page without the protocol leaves all of it out.
  // Its script entries: the stylesheet of the Basic Catalog and the list of its views have neither types nor imports.
  const names = Object.keys(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).exports).filter(entry => !/\.(css|json)$/.test(entry)).map(entry => entry.slice(2) || 'index');
  assert(names.length > 4);
  const naming = names.filter(name => [...outsideTypes(join(directory, `dist/${name}.d.ts`)), readFileSync(join(directory, `dist/${name}.js`), 'utf8')].some(text => text.includes('@getforma/ag-ui')));
  assert.deepEqual(naming, ['ag-ui', 'approvals', 'conversation']);
  // One entry holds a conversation, and so has the client: it loads @getforma/ag-ui, and nothing else of the package does.
  assert.deepEqual([...new Set(await outsideImports('dist/conversation.js', directory))].sort(), ['@getforma/ag-ui', '@getforma/core']);
  for (const name of names.filter(name => name !== 'conversation')) assert(!(await outsideImports(`dist/${name}.js`, directory)).some(from => from.startsWith('@getforma/ag-ui')), name);
  const sources = readdirSync(join(directory, 'src'), { recursive: true }).map(String).filter(name => /\.tsx?$/.test(name));
  const code = sources.map(name => [name, readFileSync(join(directory, 'src', name), 'utf8')]);
  const CONVERSATION = ['conversation/index.ts', 'conversation/person.ts', 'conversation/tools.ts'];
  assert.deepEqual(code.filter(([, text]) => /from ['"]@getforma\/ag-ui/.test(text)).map(([name]) => name).sort(), ['approvals/forms.ts', 'bridge/carriage.ts', 'bridge/index.ts', ...CONVERSATION]);
  // At run time, and not for its types alone: the files of the one entry, and no other.
  assert.deepEqual(code.filter(([, text]) => /^(?!import type ).*from ['"]@getforma\/ag-ui/m.test(text)).map(([name]) => name).sort(), CONVERSATION);
  // And nothing imports that entry or its files, so no other entry can come to load the client through it.
  const importers = code.filter(([name, text]) => !name.startsWith('conversation') && /from '[^']*\/conversation(\/[\w-]+)?\.js'/.test(text)).map(([name]) => name);
  assert.deepEqual(importers, []);
  assert.deepEqual(code.filter(([name]) => name === 'conversation.ts').flatMap(([, text]) => [...text.matchAll(/from '([^']+)'/g)].map(match => match[1])).sort(), CONVERSATION.map(name => `./${name.replace('.ts', '.js')}`));
  // The bridge works with the engine alone, so it knows neither what draws nor any catalog.
  const reached = folder => code.filter(([name]) => name.startsWith(folder)).flatMap(([, text]) => [...text.matchAll(/from '([^']+)'/g)].map(match => match[1]));
  assert.deepEqual(reached('bridge/').filter(from => !/^(\.|\.\.\/engine|\.\.\/generated|(\.\.\/){3}shared)\/[\w-]+\.js$|^@getforma\/(core|ag-ui)$/.test(from)), []);
  // The conversation holds the engine, the bridge and what draws, and knows no catalog: the page gives it its own.
  assert(reached('conversation/').length > 8);
  assert.deepEqual(reached('conversation/').filter(from => !/^(\.|\.\.\/adopt|\.\.\/bridge|\.\.\/engine|\.\.\/renderer)\/[\w-]+\.js$|^@getforma\/ag-ui$/.test(from)), []);
  // The forms for an agent's questions draw, with whatever catalog the page gives them. They know neither the bridge nor a catalog.
  assert(reached('approvals/').length > 4);
  assert.deepEqual(reached('approvals/').filter(from => !/^(\.|\.\.\/engine|\.\.\/generated|\.\.\/renderer)\/[\w-]+\.js$|^@getforma\/(core|ag-ui)$/.test(from)), []);
});

test('each source rule goes red on the construct it refuses and stays quiet on its neighbours', () => {
  const red = {
    'HTML sink': ['node.innerHTML = text;', 'node["outerHTML"] = text;', 'node.insertAdjacentHTML("beforeend", text);', 'const { innerHTML } = node;',
      'import { setHTMLUnsafe } from "@getforma/core";', 'import { template as t } from "@getforma/core";', 'document.write(text);', 'window.document.writeln(text);',
      'node.ownerDocument.write(text);', 'node.ownerDocument!.write(text);', 'document["write"](text);', 'frame["contentDocument"].write(text);', 'const draw = (doc: Document) => doc.write(text);',
      'Reflect.set(node, "innerHTML", text);', 'Object.defineProperty(node, "innerHTML", { value: text });', '({ ["innerHTML"]: text });', 'const { ["innerHTML"]: markup } = node;',
      'h("div", { dangerouslySetInnerHTML: { __html: text } });', 'h("iframe", { "srcdoc": text });', 'frame.setAttribute("srcdoc", text);', 'new DOMParser().parseFromString(text, "text/html");'],
    eval: ['eval(text);', '(0, eval)(text);', 'globalThis["eval"](text);', 'setTimeout("run()", 1);'],
    'Function constructor': ['new Function(text);', 'Function("return 1")();', 'const Make = globalThis.Function;', 'const Make = Function;'],
    'javascript: address': ['link.href = "javascript:run()";', 'const url = `JavaScript:${text}`;', 'const test = /^javascript:/;'],
    console: ['console.log(text);', 'globalThis.console.warn(text);', 'globalThis["console"].warn(text);'],
  };
  for (const [rule, cases] of Object.entries(red)) for (const code of cases) {
    const found = violations(code);
    assert(found.length > 0 && found.every(each => each.startsWith(`${rule}:`)), `${code} -> ${JSON.stringify(found)}`);
  }
  for (const code of ['// node.innerHTML = eval(text)\nnode.textContent = text;', 'const refused = new Set(["innerHTML", "srcdoc"]);', 'stream.write(text);', 'stream["write"](text);', 'Reflect.set(node, "title", "innerHTML");', '({ ["title"]: text });', 'let f: Function; f instanceof Function;',
    'const template = component.template;', 'const evaluate = 1; const url = "https://example.com/javascript";', 'setTimeout(() => run(), 1);', 'node.setAttribute("title", "innerHTML is refused");'])
    assert.deepEqual(violations(code), [], code);
});

test('the graph and manifest rules go red', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'forma-agent-ui-guard-'));
  try {
    const write = (path, text) => { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), text); };
    write('package/dist/index.js', 'import "./chunk.js"; export const base = 1;');
    write('package/dist/chunk.js', 'export { value } from "../src-only.js";');
    write('package/src-only.js', 'export const value = 1;');
    write('outside.js', 'globalThis.outside = 1;');
    const inside = join(directory, 'package');
    assert.deepEqual(await outsideImports('dist/index.js', inside), []);
    for (const [text, expected] of [['import { createSignal } from "@getforma/core"; export const value = createSignal;', '@getforma/core'], ['export const value = () => import("late");', 'late'],
      ['import "node:fs"; export const value = 1;', 'node:fs'], ['import "../../outside.js"; export const value = 1;', '../outside.js']]) {
      write('package/dist/chunk.js', text);
      assert.deepEqual(await outsideImports('dist/index.js', inside), [expected]);
    }
    write('package/dist/index.d.ts', 'export type { Chunk } from "./chunk.js";');
    write('package/dist/chunk.d.ts', 'export type Chunk = import("@getforma/core").SignalGetter<string>;');
    assert.deepEqual(outsideTypes(join(inside, 'dist/index.d.ts')), ['@getforma/core']);
  } finally { rmSync(directory, { recursive: true, force: true }); }
  assert.deepEqual(manifestFailures({ dependencies: { left: '1' }, optionalDependencies: { right: '1' }, peerDependencies: { '@getforma/core': '^3.2.0', react: '19' } }), ['dependencies', 'optionalDependencies', 'peer react']);
});
