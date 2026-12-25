// @vitest-environment node
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CatalogError, writeCatalog } from '../../src/build/index.ts';
import { choice, defineCatalog, defineComponent, optional, string, type DeclaredComponent } from '../../src/define.ts';

const scratch: string[] = [];
afterEach(() => { for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true }); });

const id = (version: string): string => `https://example.com/catalogs/notes/${version}/catalog.json`;
const note = (sentence = 'The words.'): DeclaredComponent => defineComponent({ description: 'A note.', props: { text: [string, sentence], tone: [optional(choice('good', 'bad')), 'What it means.'] } });
const catalog = (version = 'v1', components: Record<string, DeclaredComponent> = { Note: note() }) => defineCatalog({ catalogId: id(version), title: 'Notes', description: 'Notes.', components });

/** A folder whose catalog was released as v1, as an author does it: written, and copied to `published/`. */
function released(): { folder: string; read: (file: string) => string; write: (file: string, text: string) => void; publish: (version: string) => void } {
  const folder = mkdtempSync(join(tmpdir(), 'forma-a2ui-published-'));
  scratch.push(folder);
  for (const name of ['Note', 'Memo']) writeFileSync(join(folder, `${name}.ts`), `export const ${name} = () => null;\n`);
  mkdirSync(join(folder, 'published'));
  const publish = (version: string): void => cpSync(join(folder, 'generated/catalog.json'), join(folder, `published/${version}.json`));
  writeCatalog(catalog(), folder);
  publish('v1');
  return { folder, read: file => readFileSync(join(folder, file), 'utf8'), write: (file, text) => writeFileSync(join(folder, file), text), publish };
}

function refusal(run: () => unknown): CatalogError {
  try {
    run();
  } catch (error) {
    if (error instanceof CatalogError) return error;
    throw error;
  }
  throw new Error('nothing was refused');
}

it('a document with other content under a published id is refused, a changed sentence included, and no file changes', () => {
  const { folder, read } = released();
  const before = read('generated/catalog.json');
  const changed = catalog('v1', { Note: note('The text.') });
  for (const check of [false, true]) {
    const error = refusal(() => writeCatalog(changed, folder, { check }));
    expect(error.message.replace(/^published\.test\.ts:\d+:\d+: /, '')).toBe(
      `"${id('v1')}" is published, and a published catalog never changes: pages in use were built with it. Since published/v1.json, Note.text.description was "The words." and is "The text.". `
      + `Give the changed catalog the id "${id('v2')}" and keep published/v1.json, or take the change back`,
    );
    expect(error.line).toBeGreaterThan(0);
    // A tool knows it by this, and not by its words.
    expect(error.code).toBe('FORMA_E_CATALOG_PUBLISHED');
  }
  expect(read('generated/catalog.json')).toBe(before);

  // The advice works, and the same content is no change.
  expect(writeCatalog(catalog('v2', { Note: note('The text.') }), folder)).toContain('generated/catalog.json');
  expect(writeCatalog(catalog(), folder)).toContain('generated/catalog.json');
  expect(read('generated/catalog.json')).toBe(before);
});

it('says what changed in the words of the declaration', () => {
  const { folder } = released();
  const says = (components: Record<string, DeclaredComponent>): string => /published\/v1\.json, (.*)\. Give the changed/.exec(refusal(() => writeCatalog(catalog('v1', components), folder)).message)?.[1] ?? '';
  const other = (props: Parameters<typeof defineComponent>[0]['props']): DeclaredComponent => defineComponent({ description: 'A note.', props });
  const text = [string, 'The words.'] as const;
  expect(says({ Memo: note() })).toBe('Note is gone, Memo is new');
  expect(says({ Note: note(), Memo: note() })).toBe('Memo is new');
  expect(says({ Note: other({ text }) })).toBe('Note.tone is gone');
  expect(says({ Note: other({ text, tone: [optional(choice('good', 'ugly')), 'What it means.'] }) })).toBe('Note.tone.enum was "bad" and is "ugly"');
  expect(says({ Note: other({ text, tone: [optional(choice('good', 'bad', 'ugly')), 'What it means.'] }) })).toBe('Note.tone.enum was ["good","bad"] and is ["good","bad","ugly"]');
  expect(says({ Note: other({ text, tone: [choice('good', 'bad'), 'What it means.'] }) })).toBe('Note.required was ["component","text"] and is ["component","text","tone"]');
  expect(says({ Note: other({ properties: [string, 'One.'], items: [string, 'Two.'] }) })).toBe('Note.text is gone, Note.tone is gone, Note.properties is new, and 2 more');
});

it('how a file is laid out is no change, and the next version is one that no file has', () => {
  const { folder, read, write, publish } = released();
  const document = JSON.parse(read('published/v1.json')) as Record<string, unknown>;
  write('published/v1.json', JSON.stringify(Object.fromEntries(Object.entries(document).reverse())));
  expect(writeCatalog(catalog(), folder, { check: true })).toEqual([]);
  writeCatalog(catalog('v2'), folder);
  publish('v2');
  expect(refusal(() => writeCatalog(catalog('v1', { Memo: note() }), folder)).message).toContain(`the id "${id('v3')}"`);
  // A timestamp with milliseconds is past the whole numbers that a double can count.
  writeCatalog(catalog('v20261224120000001'), folder);
  publish('v20261224120000001');
  expect(refusal(() => writeCatalog(catalog('v20261224120000001', { Memo: note() }), folder)).message).toContain(`the id "${id('v20261224120000002')}"`);
  // A document may list less than it holds, so its lists count too.
  write('published/v2.json', JSON.stringify({ ...document, $id: id('v2'), catalogId: id('v2'), $defs: { anyComponent: { oneOf: [] }, anyFunction: { not: {} } } }));
  expect(refusal(() => writeCatalog(catalog('v2'), folder)).message).toContain('Since published/v2.json, anyComponent');
});

it('the order of components, of settings and of choices is no change', () => {
  const { folder, read, publish } = released();
  const [by, text] = [[string, 'Who wrote it.'], [string, 'The words.']] as const;
  const tone = (...values: [string, string]) => [optional(choice(...values)), 'What it means.'] as const;
  const of = (props: Parameters<typeof defineComponent>[0]['props']): DeclaredComponent => defineComponent({ description: 'A note.', props });
  writeCatalog(catalog('v2', { Note: of({ text, by, tone: tone('good', 'bad') }), Memo: note() }), folder);
  publish('v2');
  expect(writeCatalog(catalog('v2', { Memo: note(), Note: of({ tone: tone('bad', 'good'), by, text }) }), folder)).toContain('generated/catalog.json');
  // The control: the document on disk did get the other order.
  expect((JSON.parse(read('generated/catalog.json')) as { components: Record<string, { required: string[] }> }).components.Note?.required).toEqual(['component', 'by', 'text']);
  // A real change among moved ones is named alone.
  const changed = { Memo: note(), Note: of({ tone: [choice('bad', 'good'), 'What it means.'], by: [optional(string), 'Who wrote it.'], text }) };
  expect(refusal(() => writeCatalog(catalog('v2', changed), folder)).message).toContain('Since published/v2.json, Note.required was "by" and is "tone". Give');
});

it('a version that another catalog was released under is refused, whatever its content', () => {
  const { folder, read, publish } = released();
  const before = read('generated/catalog.json');
  const at = (catalogId: string) => defineCatalog({ catalogId, title: 'Notes', description: 'Notes.', components: { Note: note() } });
  // Another host has the same path, so the build would serve one document in place of the other.
  for (const other of ['https://other.example/catalogs/notes/v1/catalog.json', 'https://example.com/catalogs/memos/v1/catalog.json']) {
    expect(refusal(() => writeCatalog(at(other), folder)).message).toContain(
      `published/v1.json already holds "${id('v1')}", and a released document is never replaced. Give this catalog a version that no file there has: "${other.replace('v1', 'v2')}"`,
    );
    expect(read('generated/catalog.json')).toBe(before);
    expect(writeCatalog(at(other.replace('v1', 'v2')), folder)).toContain('generated/catalog.json');
    writeCatalog(catalog(), folder);
  }
  writeCatalog(catalog('v2'), folder);
  publish('v2');
  expect(refusal(() => writeCatalog(at('https://example.com/catalogs/memos/v1/catalog.json'), folder)).message).toContain('"https://example.com/catalogs/memos/v3/catalog.json"');
});

it('an id without a version, and a file in published/ that protects nothing, are refused', () => {
  const { folder, write, publish } = released();
  const unversioned = defineCatalog({ catalogId: 'https://example.com/notes.json', title: 'Notes', description: 'Notes.', components: { Note: note() } });
  expect(refusal(() => writeCatalog(unversioned, folder)).message).toContain('the id "https://example.com/notes.json" has no version of the form v1 or v1_0. ');
  expect(refusal(() => writeCatalog(catalog('v1.0'), folder)).message).toContain(`the id "${id('v1.0')}" has no version of the form v1 or v1_0. `);
  publish('v2');
  expect(refusal(() => writeCatalog(catalog('v3'), folder)).message).toContain(`published/v2.json holds "${id('v1')}". A released document is kept under the version of its id: that is published/v1.json`);
  for (const [text, says] of [['{', 'published/v2.json is not JSON: '], ['null', 'published/v2.json is not a released catalog'], ['{"catalogId":"notes"}', 'published/v2.json is not a released catalog']] as const) {
    write('published/v2.json', text);
    expect(refusal(() => writeCatalog(catalog('v3'), folder)).message).toContain(says);
  }
});
