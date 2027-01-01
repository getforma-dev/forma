import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { bundle, measure } from '../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed. A page's bundler leaves out the same.
const SOURCE = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const ENTRY = (names: string): string => `export { createAgUiClient, ${names} } from ${JSON.stringify(SOURCE)};`;
/** What a page downloads at once. What reads and runs a tool call is a file of its own, which comes with the first call (FORMA-637). */
const page = async (names: string): Promise<Uint8Array> => (await bundle(ENTRY(names))).loaded;
/** And every file that its bundler writes, with those that a page asks for later. */
const files = async (names: string): Promise<Uint8Array> => (await bundle(ENTRY(names))).code;
const DRAWS = 'text, selectMessages, activities, selectActivities';
/** Strings of `families/tools.ts`, `tools.ts`, `tool-events.ts`, `tool-calls.ts` and `parameters.ts` that a minifier keeps. */
const OF_TOOLS = ['the arguments were cut off', 'the arguments are not JSON', 'tool-call-not-kept', 'this page has no tool of that name', 'cannot be checked', 'the person did not allow it'];
/** Of those, the ones that a page with the tools has from the start: what `selectToolCalls` says of arguments. */
const AT_ONCE = ['the arguments are not JSON'];
const TOOLS = `${DRAWS}, tools, selectToolCalls, selectPendingToolCalls, createToolRegistry`;

describe('what a page pays for', () => {
  it('a page that names only text() and activities() has nothing of the tool family, and still expands chunks', async () => {
    const holds = async (names: string, read = page) => {
      const code = new TextDecoder().decode(await read(names));
      return OF_TOOLS.filter(each => code.includes(each)).concat(code.includes('TOOL_CALL_ARGS') && code.includes('an item opens with') ? 'chunks' : []);
    };
    expect(await holds(DRAWS)).toEqual(['chunks']);
    // Nor does it ask for a file later: its one file names no other.
    expect(new TextDecoder().decode(await page(DRAWS))).not.toMatch(/\bimport\b/);
    expect(await holds(`${DRAWS}, tools, selectToolCalls, createToolRegistry`, files)).toEqual([...OF_TOOLS, 'chunks']);
    // A page with the tools has most of them in the file that comes with the first call.
    expect(await holds(`${DRAWS}, tools, selectToolCalls, createToolRegistry`)).toEqual([...AT_ONCE, 'chunks']);
  });

  it('a page with tools loads what reads and runs a call as one file, later, and that file shares none with the page', async () => {
    const { metafile: { outputs } } = await build({
      stdin: { contents: ENTRY(TOOLS), resolveDir: import.meta.dirname }, bundle: true, splitting: true, minify: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent',
    });
    const written = Object.entries(outputs).map(([path, { imports, inputs }]) => ({ path: path.replace(/-[A-Z0-9]{8}/, ''), imports: imports.map(({ path, kind }) => `${kind} ${path.replace(/-[A-Z0-9]{8}/, '')}`), inputs: Object.keys(inputs).map(input => input.replace(/^(?:.*\/)?src\//, '')).sort() }));
    const later = written.find(({ path }) => path === 'out/tool-calls.js');
    expect(later).toEqual({ path: 'out/tool-calls.js', imports: [], inputs: ['parameters.ts', 'tool-calls.ts', 'tool-events.ts'] });
    // The page's own file asks for that one, and has no file beside it that it loads at once.
    expect(written.filter(file => file !== later).map(({ path, imports }) => [path, imports])).toEqual([['out/stdin.js', ['dynamic-import out/tool-calls.js']]]);
  });

  it('the three files that come later import types, and each other, and nothing else that would run', () => {
    const running = (file: string): string[] => {
      const source = ts.createSourceFile(file, readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
      const found: string[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
          const names = node.importClause?.namedBindings;
          const isAllTypes = names !== undefined && ts.isNamedImports(names) && !node.importClause?.name && names.elements.every(each => each.isTypeOnly);
          if (!isAllTypes) found.push((node.moduleSpecifier as ts.StringLiteral).text);
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) found.push((node.moduleSpecifier as ts.StringLiteral).text);
        else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push(node.arguments[0]!.getText());
        node.forEachChild(visit);
      };
      visit(source);
      return found;
    };
    expect(running('tool-calls.ts')).toEqual(['./parameters.js', './tool-events.js']);
    expect(running('tool-events.ts')).toEqual([]);
    expect(running('parameters.ts')).toEqual([]);
    // The rule goes red: the family of the page has imports that run, and is what asks for the file.
    expect(running('families/tools.ts')).toContain("'../tool-calls.js'");
    // Only a development build has the file from the start.
    expect(running('development.ts')).toEqual(['./tool-calls.js', './tools.js', './index.js']);
    expect(running('tools.ts')).toEqual(['./families/tools.js']);
  });

  it('what a page with tools and a registry carries from the start stays under its line', async () => {
    const [without, withTools] = await Promise.all([page(`${DRAWS}, snapshots, interrupts`), page(`${DRAWS}, snapshots, interrupts, tools, selectPendingToolCalls, createToolRegistry`)]);
    const added = measure(withTools).gzip - measure(without).gzip;
    // Section 9 of docs/design/agent-ui/ARCHITECTURE.md: 3,390 before the file of its own, and about 1,200 since.
    expect(added).toBeLessThanOrEqual(1_300);
    expect(added).toBeGreaterThan(600);
  });

  it('text(), steps() and activities() together stay under the line of the byte plan', async () => {
    const { gzip } = measure(await page(`${DRAWS}, steps, selectSteps`));
    // Section 9 of docs/design/agent-ui/ARCHITECTURE.md. Below 5,000 the page would not have its families. It was 9,800
    // while a page put these parts together itself. A page of `conversation` has them in its own measure, so this line
    // is for the few that do not, and a failure that says more is worth 100 bytes to them (FORMA-615).
    expect(gzip).toBeLessThanOrEqual(9_900);
    expect(gzip).toBeGreaterThan(5_000);
  });
});
