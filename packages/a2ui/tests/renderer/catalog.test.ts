// What a page makes of its generated parts: a catalog, and in the Basic Catalog's case one with parts of its own.
import { createShow, h } from '@getforma/core';
import { afterEach, describe, expect, it } from 'vitest';
import { basicCatalog, BASIC_CATALOG_ID, createBasicCatalog } from '../../src/basic.js';
import { A2UI_BASIC_SCHEMA, ICON_COMPONENT } from '../../src/generated/basic-schema.js';
import type { IconProps } from '../../src/generated/basic-props.js';
import { componentParts, createCatalog, MessageProcessor, mountSurface, type A2uiReport, type Catalog, type ComponentImplementation, type Gesture, type MountOptions, type ComponentParts, type RenderContext } from '../../src/index.js';
import { parts as controls } from '../fixtures/controls/generated/page.js';
import type { SheetProps } from '../fixtures/controls/generated/types.js';
import { catalog as reports, parts } from '../fixtures/reports/generated/page.js';
import type { PeriodPickerProps, SummaryTableProps } from '../fixtures/reports/generated/types.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

function draw(catalog: Catalog<ComponentImplementation>, components: object[], dataModel: object = {}, options?: MountOptions) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const seen: A2uiReport[] = [];
  processor.onReport(report => seen.push(report));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel, components } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(seen));
  const { element } = mountSurface(surface, document.body, options);
  const find = <E extends HTMLElement>(selector: string): E => element.querySelector<E>(selector)!;
  return { processor, surface, find, reports: seen, send: (...components: object[]) => processor.processMessages({ version: '1.0', updateComponents: { surfaceId: 's', components } }) };
}

describe('createCatalog', () => {
  it('makes an adapter for a view, passes on what draws itself, and leaves the rest to the fallback', async () => {
    const { Trend, SummaryTable } = parts.components;
    expect(reports.components.Trend!.impl).toBe((Trend as { impl: unknown }).impl);
    expect(Object.keys(reports.components)).toEqual(['SummaryTable', 'PeriodPicker', 'Trend']);
    expect(reports.components.SummaryTable!.table).toEqual({ schema: parts.schema, at: SummaryTable!.at, allowedParents: ['Surface', 'Column', 'Card'] });
    expect([reports.id, reports.protocolVersion, reports.functions, reports.document === parts.document]).toEqual([parts.id, '1.0', {}, true]);
    expect(await reports.document!()).toMatchObject({ catalogId: parts.id });
    const { at } = SummaryTable!;
    expect(createCatalog({ ...parts, components: { SummaryTable: { at } } }).components.SummaryTable).toEqual({ table: { schema: parts.schema, at } });
  });

  it('`root` runs once for the element of each instance, also of a component that draws itself', () => {
    const seen: string[] = [];
    const root = (element: Element, { componentId }: RenderContext): void => { seen.push(`${componentId} ${element.localName}`); };
    const { send } = draw(createCatalog({ ...parts, root, components: Object.fromEntries(Object.entries(parts.components).map(([name, part]) => [name, { ...part, allowedParents: [] }])) }), [{ id: 'root', component: 'SummaryTable', title: 'T', rows: [] }]);
    send({ id: 'root', component: 'SummaryTable', title: 'U', rows: [] });
    expect(seen).toEqual(['root table']);
    send({ id: 'root', component: 'Trend', points: [], tone: 'good' });
    expect(seen).toEqual(['root table', 'root canvas']);
  });

  it('an action is true for a view when the agent sent one', () => {
    let props: SummaryTableProps | undefined;
    const SummaryTable = componentParts<SummaryTableProps>({ ...parts.components.SummaryTable as ComponentParts<never> as ComponentParts<SummaryTableProps>, draw: given => { props = given; return h('p', null); } });
    const table = { id: 'root', component: 'SummaryTable', title: 'T', rows: [] };
    const { send } = draw(createCatalog({ ...parts, components: { SummaryTable } }), [table]);
    expect(props!.select).toBe(false);
    send({ ...table, select: { event: { name: 'select_row' } } });
    expect(props!.select).toBe(true);
  });

  it('a function for an inPage value is given the row, and the language and the time zone of the page', () => {
    let props: PeriodPickerProps | undefined;
    const seen: unknown[][] = [];
    const later = { 'periods.hidden': (...given: unknown[]): boolean => { seen.push(given.slice(1)); return true; } };
    const PeriodPicker = { ...parts.components.PeriodPicker as ComponentParts<never> as ComponentParts<PeriodPickerProps>, draw: (given: PeriodPickerProps) => { props = given; return h('p', null); }, later };
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [createCatalog({ ...parts, components: { PeriodPicker } })], ...optionsFor('permissive'), locale: 'de-CH', timeZone: 'Europe/Zurich' });
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: parts.id, components: [{ id: 'root', component: 'PeriodPicker', periods: [{ name: 'May', from: '2026-05-01' }], chosen: [], tone: 'plain', apply: { event: { name: 'compare' } } }] } });
    mountSurface(processor.surface('s')!, document.body);
    const [row] = props!.periods;
    expect(row!.hidden).toBe(true);
    expect(seen).toEqual([[row, expect.objectContaining({ locale: 'de-CH', timeZone: 'Europe/Zurich' })]]);
  });

  it('a setting with an object form gives a view its fields by name, and is then absent itself', async () => {
    let props: IconProps | undefined;
    const Icon = componentParts<IconProps>({ at: ICON_COMPONENT, draw: given => { props = given; return h('i', null); }, inside: { svgPath: 'name' }, first: { path: '' }, later: { path: ({ name, svgPath }: IconProps) => svgPath ?? `icon ${name}` } });
    const { surface, send, reports } = draw(createCatalog({ ...parts, id: 'icons', schema: A2UI_BASIC_SCHEMA, components: { Icon } }), [{ id: 'root', component: 'Icon', name: { svgPath: { '@path': '/p' } } }], { p: 'M0 0' });
    const now = (): unknown[] => [props!.name, props!.svgPath, props!.path];
    expect(now()).toEqual([undefined, 'M0 0', 'M0 0']);
    surface.dataModel.set('/p', 5);
    expect(now()).toEqual([undefined, '5', '5']);
    // A warning comes when the drawing is done.
    await null;
    expect(reports).toEqual([]);
    send({ id: 'root', component: 'Icon', name: { '@path': '/p' } });
    expect(now()).toEqual([undefined, undefined, 'icon undefined']);
    surface.dataModel.set('/p', 'check');
    expect(now()).toEqual(['check', undefined, 'icon check']);
    surface.dataModel.set('/p', { svgPath: 'M1 1' });
    expect(now()).toEqual([undefined, 'M1 1', 'M1 1']);
    // "5" is the name of no icon.
    await null;
    expect(reports.map(({ path }) => path)).toEqual(['/name']);
  });

  it('also when its other form is any text, and when a field of the object can be one word only', async () => {
    let props: { mark?: string; shape?: string } | undefined;
    const Mark = componentParts<{ mark?: string; shape?: string }>({ at: 0, draw: given => { props = given; return h('i', null); }, inside: { shape: 'mark' } });
    const schema = [{ p: { id: 2, component: 'Mark', mark: 1 }, q: 2, c: 1 }, { u: [2, 3] }, { t: 'string' }, { t: 'object', p: { shape: 'round' } }] as const;
    const { send, reports } = draw(createCatalog({ ...parts, id: 'marks', schema, components: { Mark } }), [{ id: 'root', component: 'Mark', mark: { shape: 'round' } }]);
    expect([props!.mark, props!.shape]).toEqual([undefined, 'round']);
    send({ id: 'root', component: 'Mark', mark: 'plain' });
    expect([props!.mark, props!.shape]).toEqual(['plain', undefined]);
    await null;
    expect(reports).toEqual([]);
  });
});

describe('a handler', () => {
  /** The Sheet with one handler: what it is given is handed out. */
  function press(handle: (gesture: Gesture<SheetProps, { lines: object[]; tags: string[]; title: string }, never>) => void) {
    const Sheet = componentParts<SheetProps>({
      ...controls.components.Sheet as ComponentParts<never> as ComponentParts<SheetProps>,
      draw: props => h('div', { 'data-key': 'whole' }, h('b', null, 'x'), h('p', { 'data-key': () => props.title }, h('i', null))),
      on: { click: handle as never },
    });
    const settings = Object.fromEntries(['title', 'tags', 'lines'].map(name => [name, { '@path': `/${name}` }]));
    return draw(createCatalog({ ...controls, components: { ...controls.components, Sheet } }), [{ id: 'root', component: 'Sheet', ...settings }], { title: 'T', tags: ['a'], lines: [{ id: 'a', amount: 1, by: { name: 'Bo' } }, { id: 'b', amount: '2' }] });
  }

  it('is told the nearest mark, writes rows as it was given them, and reads what it wrote', () => {
    const seen: unknown[] = [];
    const { surface, find } = press(({ key, props, set }) => {
      set('lines', props.lines.filter(({ id }) => id !== 'a'));
      set('tags', [...props.tags, 'b']);
      seen.push(key, props.lines.map(({ id, tagged }) => [id, tagged]), props.tags);
    });
    find('i').click();
    expect(seen).toEqual(['T', [['b', true]], ['a', 'b']]);
    // Only what the declaration has: nothing that was worked out for the row.
    expect(surface.dataModel.get('/')).toEqual({ title: 'T', tags: ['a', 'b'], lines: [{ id: 'b', amount: 2, tone: 'plain', sent: false, by: { tone: 'good' }, marks: [], steps: [] }] });
    seen.length = 0;
    find('b').click();
    expect(seen[0]).toBe('whole');
  });

  it('that waits for something can still write, until its component has left', async () => {
    const waiting: (() => void)[] = [];
    const { surface, find, send } = press(({ set }) => { waiting.push(() => set('title', 'later')); });
    find('b').click();
    await null;
    waiting[0]!();
    expect(surface.dataModel.get('/title')).toBe('later');
    find('b').click();
    surface.dataModel.set('/title', 'T');
    // What comes in its place has a setting of the same name, bound to the same path.
    send({ id: 'root', component: 'Popup', title: { '@path': '/title' }, content: 'x' });
    waiting[1]!();
    expect(surface.dataModel.get('/title')).toBe('T');
  });
});

const button = { id: 'root', component: 'Button', child: 'label', action: { event: { name: 'go' } } };
const label = { id: 'label', component: 'Text', text: 'Go' };

describe('the Basic Catalog', () => {
  it('has the parts that upstream declares, and its document only when it is asked for', async () => {
    expect([basicCatalog.id, Object.keys(basicCatalog.components).length, Object.keys(basicCatalog.functions).length]).toEqual([BASIC_CATALOG_ID, 18, 14]);
    expect(await basicCatalog.document!()).toMatchObject({ catalogId: BASIC_CATALOG_ID });
  });

  it('sets the weight of each component as its share of the room, and takes it away again', () => {
    const { find, send } = draw(basicCatalog, [{ ...button, weight: 2 }, label]);
    expect([find('button').style.flexGrow, find('span').getAttribute('style')]).toEqual(['2', null]);
    send({ ...button, weight: 0.5 }, { ...label, weight: 1 });
    expect([find('button').style.flexGrow, find('span').style.flexGrow]).toEqual(['0.5', '1']);
    send(button);
    expect(find('button').style.flexGrow).toBe('');
  });

  it("takes an application's component in place of a part, which keeps its place and its limits", () => {
    const impl: ComponentImplementation = { render: context => h('em', null, context.prop('text', value => String(value).toUpperCase())) };
    const catalog = createBasicCatalog({ components: { Text: { impl } } });
    expect(catalog.components.Text!.table).toEqual(basicCatalog.components.Text!.table);
    const { find } = draw(catalog, [button, { ...label, weight: 3 }]);
    expect([find('button em').textContent, find('em').style.flexGrow]).toEqual(['GO', '3']);
    expect(draw(basicCatalog, [button, label]).find('button').textContent).toBe('Go');
    expect(() => createBasicCatalog({ components: { Txt: { impl } } })).toThrow('"Txt" is not a component of the Basic Catalog. There is Text, Image,');
  });
});

describe('what a component is given to draw with', () => {
  const own = (render: ComponentImplementation['render']): Catalog<ComponentImplementation> => createBasicCatalog({ components: { Card: { impl: { render } } } });

  it('a child in a list of objects is named by its way there', () => {
    const catalog = createBasicCatalog({ components: { Tabs: { impl: { render: context => h('div', null, context.child('tabs/1/child')) } } } });
    const { find, send } = draw(catalog, [{ id: 'root', component: 'Tabs', tabs: [{ title: 'A', child: 'a' }, { title: 'B', child: 'label' }] }, label, { ...label, id: 'a', text: 'A' }]);
    expect(find('.a2ui-text').textContent).toBe('Go');
    send({ id: 'root', component: 'Tabs', tabs: [{ title: 'B', child: 'label' }, { title: 'A', child: 'a' }] });
    expect(find('.a2ui-text').textContent).toBe('A');
  });

  it('`bind` gives one getter and a way to write, and says when there is no path', async () => {
    const written: unknown[] = [];
    let weight: ReturnType<RenderContext['bind']> | undefined;
    const catalog = own(context => { weight = context.bind('weight'); return h('div', null, () => String(weight!.value())); });
    const { find, reports } = draw(catalog, [{ id: 'root', component: 'Card', child: 'x', weight: 1 }]);
    written.push(weight!.set(2), find('div[data-a2ui-id]').textContent);
    expect(written).toEqual([false, '1']);
    await null;
    expect(reports.map(({ level, path, message }) => [level, path, message])).toEqual([['warning', '/weight', 'Component "root": "weight" is not bound to a path, so what a person enters there is lost.']]);
  });

  it('`report` tells the application, for this component and when the drawing is done', async () => {
    const { reports } = draw(own(context => { context.report({ code: 'DATA_ERROR', level: 'warning', message: 'Odd.', path: '/child' }); return h('div', null); }), [{ id: 'root', component: 'Card', child: 'x' }]);
    expect(reports).toEqual([]);
    await null;
    expect(reports).toEqual([{ code: 'DATA_ERROR', level: 'warning', origin: 'message', message: 'Odd.', path: '/child', componentId: 'root', surfaceId: 's' }]);
  });

  it('`adopting` is false where no server drew', () => {
    const { find } = draw(own(context => h('div', null, createShow(() => context.adopting(), () => 'yes', () => 'no'))), [{ id: 'root', component: 'Card', child: 'x' }]);
    expect(find('div[data-a2ui-id]').textContent).toBe('no');
  });
});
