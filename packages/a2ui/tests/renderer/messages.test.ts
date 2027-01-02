// @vitest-environment node
// One table for everything that the package itself says to a person (src/renderer/messages.ts), and nothing beside it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { QUESTIONS } from '../../src/approvals/response-schema.js';
import { formWords, iconWords, untold, wordsFor, WORKING, type MessageKey, type Messages } from '../../src/renderer/messages.js';

const SOURCE = resolve(import.meta.dirname, '../../src');
/** The words of the forms, as the forms ask for them. */
const questionWords = formWords(QUESTIONS);
/** What reads a text out or shows it. A single word in one of these is enough. */
const SAYS = /^(?:textContent|innerText|title|alt|placeholder|aria-label|aria-description|aria-roledescription|aria-valuetext)$/;
/** Two words, or one that starts like a sentence. */
const READS_LIKE_WORDS = /\p{L}{2,}[ ,.!?:]+\p{L}|^\p{Lu}\p{Ll}{2,}[.!?…]*$/u;
const KEYS = new Set(['Enter', 'Escape', 'Home', 'End', 'Arrow']);
/** For the browser, or for the build. */
const NOT_SAID = new Set(['a2ui:failed:', 'noopener,noreferrer', 'Canvas', 'input:invalid', '] :is(input, textarea)']);
/** The parts that a form is made of, by their names in the catalog. */
const PARTS = new Set(['Button', 'ChoicePicker', 'Column', 'DateTimeInput', 'Row', 'Text', 'TextField']);
const TAGS = new Set(['a', 'audio', 'b', 'button', 'code', 'dialog', 'em', 'fieldset', 'i', 'input', 'label', 'select', 'small', 'strong', 'textarea', 'video']);
/** A list of elements to look for: each is a tag, an attribute in brackets, or both. */
const isSelector = (text: string): boolean => text.includes(',') && text.split(',').map(part => part.trim()).filter(Boolean).every(part => /^[a-z]*(?:\[[^\]]+\]|:[a-z]+\([^)]+\))*$/.test(part) && (/^[[:]/.test(part) || TAGS.has(/^[a-z]*/.exec(part)![0])));

/** The texts in a file that a person could be shown. What is thrown or reported is for the developer and the agent. */
function said(code: string, name = 'view.tsx'): string[] {
  const found: string[] = [];
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node: ts.Node, isShown: boolean): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText())) return;
    if (ts.isCallExpression(node)) {
      const called = node.expression.getText().split('.').at(-1);
      if (called === 'report' || called === 'misfit') return;
      const [first, ...rest] = node.arguments;
      if (called === 'setAttribute' && first !== undefined && ts.isStringLiteral(first)) return rest.forEach(each => visit(each, SAYS.test(first.text)));
    }
    if (ts.isJsxText(node)) { if (/\p{L}/u.test(node.text)) found.push(node.text.trim()); return; }
    if (ts.isJsxAttribute(node)) return node.initializer && visit(node.initializer, SAYS.test(node.name.getText()));
    if (ts.isPropertyAssignment(node)) return visit(node.initializer, SAYS.test(node.name.getText().replace(/^'|'$/g, '')));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left)) return visit(node.right, SAYS.test(node.left.name.text));
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      const { text } = node;
      if ((isShown ? /\p{L}/u : READS_LIKE_WORDS).test(text) && !KEYS.has(text) && !NOT_SAID.has(text) && !isSelector(text)) found.push(text);
      return;
    }
    node.forEachChild(child => visit(child, isShown));
  };
  visit(file, false);
  return found;
}

it('no other file of the renderer or the Basic Catalog has a word for a person', () => {
  // Nor one of the forms for an agent's questions, but for their own table, which comes with them.
  // `basic/catalog.ts` runs in a build, in Node.
  const files = ['renderer', 'basic', 'approvals'].flatMap(folder => readdirSync(join(SOURCE, folder)).map(name => `${folder}/${name}`)).filter(name => !['renderer/messages.ts', 'basic/catalog.ts'].includes(name));
  expect(files.length).toBeGreaterThan(45);
  expect(Object.fromEntries(files.map(name => [name, said(readFileSync(join(SOURCE, name), 'utf8'), name).filter(text => !(name.startsWith('approvals/') && PARTS.has(text)) && !(name === 'approvals/response-schema.ts' && Object.values(QUESTIONS).includes(text)))] as const).filter(([, texts]) => texts.length > 0))).toEqual({});
});

it('finds the next one, wherever it is written', () => {
  const next: Record<string, string> = {
    'const View = () => <button>Undo</button>;': 'Undo', 'const View = () => <img alt="chart" />;': 'chart', "const View = () => <p>{() => (failed ? 'Try again later.' : '')}</p>;": 'Try again later.',
    "h('button', { 'aria-label': 'next' });": 'next', "label.textContent = 'busy';": 'busy', "element.setAttribute('aria-label', open ? 'open' : '');": 'open', "const NAME = 'Dialog';": 'Dialog', 'say(`Page ${page} of many`);': 'of many',
    "const what = name ?? 'Untitled';": 'Untitled', "say('now, later');": 'now, later',
  };
  for (const [code, word] of Object.entries(next)) expect(said(code).map(each => each.trim()), code).toEqual([word]);
  for (const code of ["throw new A2uiError('X', 'No such thing.');", "view.report({ message: `Component ${id} threw.` });", "if (key === 'Escape') close();", "const View = () => <p class='a2ui-text'>{() => props.text}</p>;", "type Word = 'Dialog';"]) expect(said(code), code).toEqual([]);
});

it('the words of an application replace those of the package one by one, each marked with its language', () => {
  expect(wordsFor('close')).toEqual({ text: 'Close', lang: 'en' });
  const messages = { lang: 'de', close: 'Schließen', icons: { shoppingCart: 'Warenkorb' } };
  expect(wordsFor('close', messages)).toEqual({ text: 'Schließen', lang: 'de' });
  // What it left out is still English, and says so.
  expect(wordsFor('dialog', messages)).toEqual({ text: 'Dialog', lang: 'en' });
  // Without a language they are in the page's.
  expect(wordsFor('close', { close: 'Fermer' })).toEqual({ text: 'Fermer', lang: undefined });
  expect([iconWords('shoppingCart', messages), iconWords('shoppingCart'), iconWords('moreVert', messages)]).toEqual([{ text: 'Warenkorb', lang: 'de' }, { text: 'shopping cart', lang: 'en' }, { text: 'more', lang: 'en' }]);
  // What stands in the braces is put in as it is, and only what the sentence is given.
  expect(wordsFor('news', messages, { label: '$& {left}' })).toEqual({ text: '$& {left}: new content', lang: 'en' });
  expect(wordsFor('filtered', { filtered: '{all}: {left} {other} {constructor}' }, { left: 3, all: 12 }).text).toBe('12: 3 {other} {constructor}');
  // The name is the agent's.
  expect([iconWords('constructor', messages).text, iconWords('__proto__', messages).lang]).toEqual(['constructor', 'en']);
});

it('messages.json of the package lists every sentence with its name, and a translation of all of it leaves nothing in English', () => {
  const list = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../messages.json'), 'utf8')) as Record<string, string> & { icons: Record<string, string> };
  const { icons, ...sentences } = list;
  // No language: whoever translates the file and leaves that line would have every word marked as English.
  expect('lang' in list).toBe(false);
  // Every name of the two tables, in their order, and then the one of `showTalk`, each with the sentence that the package says.
  const names = untold({}, []) as (MessageKey | 'working')[];
  expect(names.length).toBeGreaterThan(35);
  expect(Object.entries(sentences)).toEqual(names.map(name => [name, name === 'working' ? WORKING : questionWords(name).text]));
  // Every icon of the Basic Catalog, with what it says in a button that has no words.
  const catalog = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8')) as { components: { Icon: unknown } };
  const enums: string[][] = [];
  const find = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const { enum: values } = node as { enum?: unknown };
    if (Array.isArray(values) && values.includes('shoppingCart')) enums.push(values as string[]);
    Object.values(node).forEach(find);
  };
  find(catalog.components.Icon);
  expect(enums).toHaveLength(1);
  expect(Object.entries(icons)).toEqual(enums[0]!.map(name => [name, iconWords(name).text]));

  // A translation: the list with other words under every name. No name is left, and no sentence is the English one.
  const other = (text: string): string => text.replace(/[a-z]+(?![^{]*\})/gi, word => 'ש'.repeat(word.length));
  const translated = { ...Object.fromEntries(Object.entries(sentences).map(([name, text]) => [name, other(text)])), lang: 'he', icons: Object.fromEntries(Object.keys(icons).map(name => [name, 'ש'])) } as Messages;
  const all = Object.keys(icons);
  expect(untold(translated, all)).toEqual([]);
  // `icons` with a word for some of them is no whole translation, and with none it is as if it were not there.
  expect(untold({ ...translated, icons: { home: 'ש', send: 'ש' } }, all)).toEqual(all.filter(name => name !== 'home' && name !== 'send').map(name => `icons.${name}`));
  expect(untold({ ...translated, icons: {} }, all)).toEqual(['icons']);
  expect(untold({ ...translated, icons: {} }, [])).toEqual([]);
  // `working` is no sentence of a surface or a form: tests/conversation/talk.test.ts has its words.
  for (const name of names.filter(name => name !== 'working')) {
    const { text, lang: said } = questionWords(name, translated, { label: 'ת', number: 1, all: 2, left: 1, answer: 'ת', limit: 3 });
    expect([name, /[a-z]{2}/i.test(text), said]).toEqual([name, false, 'he']);
  }
  // One that leaves names out says which, with the icons as one name.
  expect(untold({ lang: 'he', close: 'סגור', news: 'חדש' }, all)).toEqual(['icons', ...names.filter(name => name !== 'close' && name !== 'news')]);
  expect(untold(Object.create({ close: 'inherited' }) as Messages, [])).toContain('close');
});
