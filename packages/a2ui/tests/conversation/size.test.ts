// @vitest-environment node
// What a page with `conversation` loads first, and what it loads with the first question of its agent. The forms are a
// file of their own behind `askPerson`, and that file shares none with the page: a bundler puts whatever a later file
// shares with the page into one more file that every page loads at once, whether the page names `askPerson` or not.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { bundle, measure } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src');
const ENTRY = JSON.stringify(`${SOURCE}/conversation.ts`);
/** What only the forms have: a class, and a rule of their subset. */
const FORMS = ['a2ui-questions-text', 'uniqueItems'];
/** A word of the forms. It stands in the table of every word of the package (renderer/messages.ts), so it comes with the list that the forms are handed. */
const WORD = 'Continue without an answer';

const read = async (names: string): Promise<{ first: string; all: string }> => {
  const { code, loaded } = await bundle(`export { ${names} } from ${ENTRY};`);
  const [all, first] = [code, loaded].map(bytes => new TextDecoder().decode(bytes)) as [string, string];
  return { first, all };
};

it('a page that names no askPerson loads nothing of the forms, and not their words', async () => {
  const { first } = await read('conversation, tellPerson, askYesOrNo, pageTools');
  expect([...FORMS, WORD].filter(mark => first.includes(mark))).toEqual([]);
});

it('a page that does not name showTalk has nothing of it, and one that does stays under its line', async () => {
  const read = async (names: string): Promise<[string, number]> => {
    const { loaded } = await bundle(`export { ${names} } from ${ENTRY};`);
    return [new TextDecoder().decode(loaded), measure(loaded).gzip];
  };
  /** Its sentence, and how it tells a list. */
  const marks = ['The assistant is working on it.', 'ol,ul'];
  const [[without, size], [named, more]] = [await read('conversation, tellPerson'), await read('conversation, tellPerson, showTalk')];
  const [every] = await read('conversation, tellPerson, askPerson, askYesOrNo, pageTools');
  for (const mark of marks) expect([mark, without.includes(mark), every.includes(mark), named.includes(mark)]).toEqual([mark, false, false, true]);
  // What a build for development says of a missing element is not in it.
  expect(named).not.toContain('The page goes without it');
  expect(more - size).toBeLessThan(450);
});

it('a production page has no word of what a build for development says about the words of an application', async () => {
  const { all } = await read('conversation, tellPerson, askPerson, askYesOrNo, pageTools');
  const source = readFileSync(resolve(SOURCE, 'conversation/index.ts'), 'utf8');
  for (const words of ['lists every name with its English sentence', 'A person reads these in English']) expect([words, source.includes(words), all.includes(words)]).toEqual([words, true, false]);
});

it('a production page has a number for whatever keeps it from holding a conversation, and a build for development has the reasons', async () => {
  const { all } = await read('conversation, tellPerson, askPerson, askYesOrNo, pageTools');
  const source = readFileSync(resolve(SOURCE, 'conversation/index.ts'), 'utf8');
  for (const words of ['`place` is no element', 'the place names no thread', 'is not the thread of the place', 'the place arrives drawn', '`tell` is no function']) expect([words, source.includes(words), all.includes(words)]).toEqual([words, true, false]);
  // The line that the guide says to look for.
  expect(all).toContain('conversation: ${');
});

it('a page that names askPerson loads the forms later, and first only the words that every word of the package stands with', async () => {
  const { first, all } = await read('conversation, tellPerson, askPerson');
  expect([...FORMS, WORD].filter(mark => first.includes(mark))).toEqual([WORD]);
  expect(FORMS.filter(mark => all.includes(mark))).toEqual(FORMS);
});

it('the forms are all of their file, and the page that loads them later is still one file: the two share none', async () => {
  const outputsOf = async (names: string) => {
    const { metafile: { outputs } } = await build({
      stdin: { contents: `export { ${names} } from ${ENTRY};`, resolveDir: import.meta.dirname }, bundle: true, splitting: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent',
      external: ['@getforma/core', '@getforma/core/*', '@getforma/ag-ui'],
    });
    return Object.entries(outputs).map(([path, { imports, inputs }]) => ({ path: path.replace(/-[A-Z0-9]{8}/, ''), imports: imports.filter(({ external }) => !external).map(({ path, kind }) => `${kind} ${path.replace(/-[A-Z0-9]{8}/, '')}`), inputs: Object.keys(inputs).map(input => input.replace(/^(?:.*\/)?src\//, '')) }));
  };
  const files = await outputsOf('conversation, tellPerson, askPerson');
  const forms = files.find(({ inputs }) => inputs.includes('approvals/forms.ts'));
  expect(forms).toEqual({ path: 'out/forms.js', imports: [], inputs: ['approvals/response-schema.ts', 'approvals/forms.ts'] });
  // The page's own file asks for the forms, and for nothing else. It has no file beside it that it loads at once.
  expect(files.filter(file => file !== forms).map(({ path, imports }) => [path, imports])).toEqual([['out/stdin.js', ['dynamic-import out/forms.js']]]);
  // A page that does not name the function is one file too, and asks for no other. A bundler may still write the forms
  // out, as a file that nothing names.
  expect((await outputsOf('conversation, tellPerson, askYesOrNo')).filter(({ inputs }) => !inputs.includes('approvals/forms.ts')).map(({ path, imports }) => [path, imports])).toEqual([['out/stdin.js', []]]);
});

it('the two files of the forms import types, and each other, and nothing else that would run', () => {
  const running = (file: string): string[] => {
    const source = ts.createSourceFile(file, readFileSync(resolve(SOURCE, file), 'utf8'), ts.ScriptTarget.Latest, true);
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
  expect(running('approvals/forms.ts')).toEqual(['./response-schema.js']);
  expect(running('approvals/response-schema.ts')).toEqual([]);
  // The rule goes red: the page's script has an import that runs, and the entry of the forms names the list.
  expect(running('conversation/person.ts')).toContain("'../approvals/forms.js'");
  expect(running('approvals.ts')).toEqual(['./renderer/forms-kit.js', './approvals/forms.js']);
});
