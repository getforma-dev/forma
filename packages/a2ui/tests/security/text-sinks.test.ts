// AS-1: whatever an agent writes, a page shows it as characters.
import { afterEach, expect, it } from 'vitest';
import { basicCatalog, createBasicCatalog, richText } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type A2uiReport } from '../../src/index.js';
import catalog from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };

const HOSTILE = '<img src=x onerror="alert(1)"><script>alert(1)</script><b>"\'</b>';
const components: object = catalog.components;
afterEach(() => document.body.replaceChildren());

type Schema = { $ref?: string; type?: string; const?: unknown; enum?: unknown[]; default?: unknown; minItems?: number; properties?: Record<string, Schema>; items?: Schema; allOf?: Schema[]; oneOf?: Schema[]; anyOf?: Schema[] };

/** A value for each setting of a component: the hostile text wherever a text goes, and else what the document allows. */
function valueOf(name: string, schema: Schema): unknown {
  const { $ref = '' } = schema;
  if ($ref.endsWith('/DynamicString')) return HOSTILE;
  if ($ref.endsWith('/DynamicStringList')) return [HOSTILE];
  if ($ref.endsWith('/DynamicBoolean')) return true;
  if ($ref.endsWith('/DynamicNumber')) return 1;
  if ($ref.endsWith('/Child')) return 'words';
  if ($ref.endsWith('/ChildList')) return ['words'];
  if ($ref.endsWith('/Action')) return { event: { name: 'press', context: { said: HOSTILE } } };
  if ($ref !== '') return undefined;
  if (schema.const !== undefined) return schema.const;
  if (schema.enum !== undefined) return schema.default ?? schema.enum[0];
  if (schema.type === 'boolean') return true;
  if (schema.type === 'number' || schema.type === 'integer') return 5;
  if (schema.type === 'string') return HOSTILE;
  if (schema.type === 'array' && schema.items) return [valueOf(name, schema.items)];
  if (schema.properties) return Object.fromEntries(Object.entries(schema.properties).map(([key, member]) => [key, valueOf(key, member)]).filter(([, value]) => value !== undefined));
  // Icon: the form that holds a text, rather than one of the words.
  const form = (schema.oneOf ?? schema.anyOf ?? []).find(({ properties }) => properties) ?? (schema.oneOf ?? schema.anyOf)?.[0];
  return form && valueOf(name, form);
}
const settingsOf = (schema: Schema): Record<string, Schema> => Object.assign({}, schema.properties, ...(schema.allOf ?? []).map(settingsOf));

const drawn = Object.keys(components).filter(name => basicCatalog.components[name]?.impl !== undefined).map((name): [string, typeof basicCatalog] => [name, basicCatalog]);
const rich = createBasicCatalog({ components: { Text: { impl: richText } } });

it.each([...drawn, ['Text', rich] as [string, typeof basicCatalog]])('hostile markup in every string setting of %s stays text', (name, catalog) => {
  const settings = Object.fromEntries(Object.entries(settingsOf(components[name as never])).map(([key, schema]) => [key, valueOf(key, schema)]).filter(([, value]) => value !== undefined));
  const processor = new MessageProcessor({ catalogs: [catalog] });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, components: [
    { id: 'root', component: 'Column', children: ['subject'] }, { ...settings, id: 'subject' }, { id: 'words', component: 'Text', text: HOSTILE },
  ] } }]);
  expect(reports.filter(({ level }) => level === 'error')).toEqual([]);
  mountSurface(processor.surface('s')!, document.body);

  const subject = document.querySelector('[data-a2ui-id=subject]')!;
  expect(subject.closest('[data-a2ui-id=root]')).not.toBeNull();
  const elements = [subject, ...subject.querySelectorAll('*')];
  // The words are there, as text, as the value of an attribute or in a field, or in the Text inside. These two show none.
  const said = [subject.textContent, ...elements.flatMap(element => [...element.attributes].map(({ value }) => value)), ...elements.map(element => (element as HTMLInputElement).value)];
  expect(said.some(text => typeof text === 'string' && text.includes(HOSTILE))).toBe(!['Video', 'Divider'].includes(name));
  // And nothing came of them.
  expect(elements.filter(element => element.matches('script, b, [onerror], [src]'))).toEqual([]);
  expect(elements.flatMap(element => element.getAttributeNames()).filter(attribute => attribute.startsWith('on') || attribute === 'style')).toEqual([]);
});

it('every component that has a view is among them', () => {
  expect(drawn.map(([name]) => name)).toEqual(expect.arrayContaining(['Text', 'Image', 'Icon', 'Video', 'AudioPlayer', 'Divider', 'Row', 'Column', 'List', 'Card', 'Button']));
});
