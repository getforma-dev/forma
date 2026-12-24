// A setting is drawn whole or not at all, whichever bound of SECURITY.md section 6 it meets. The catalog is the one of
// tests/fixtures/controls, and its view hands its props out.
import { h } from '@getforma/core';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_ROWS } from '../../src/engine/limits.js';
import { createCatalog, MessageProcessor, mountSurface, type A2uiReport, type CatalogParts, type ComponentImplementation, type Parts } from '../../src/index.js';
import { catalogFromDocument } from '../../src/testing.js';
import { parts } from '../fixtures/controls/generated/page.js';
import type { SheetProps } from '../fixtures/controls/generated/types.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

function sheet(settings: object, dataModel: object = {}) {
  let props: SheetProps | undefined;
  const draw = (given: SheetProps): unknown => { props = given; return h('div', null); };
  const catalog = createCatalog({ ...parts, components: { ...parts.components, Sheet: { ...parts.components.Sheet as Parts<never>, draw } as Parts<never> } } as CatalogParts);
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel, components: [{ id: 'root', component: 'Sheet', title: 'T', ...settings }] } });
  if (processor.surface('s') === undefined) throw new Error(JSON.stringify(reports));
  mountSurface(processor.surface('s')!, document.body);
  return {
    props: props as SheetProps,
    set: (path: string, value: unknown) => processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } }),
    codes: async () => { await null; return reports.map(({ code, componentId }) => `${code} ${componentId}`); },
  };
}
const lines = (count: number, more: object = {}): object[] => Array.from({ length: count }, (_, index) => ({ id: `l${index}`, amount: index, ...more }));

describe('the rows of the lists in the settings of a surface', () => {
  it('are 10,000 at most: a list of as many is drawn, and one with a row more is left out whole until it fits', async () => {
    const drawn = sheet({ lines: { '@path': '/lines' } }, { lines: lines(MAX_ROWS) });
    expect([drawn.props.lines.length, drawn.props.lines[MAX_ROWS - 1]!.amount, await drawn.codes()]).toEqual([MAX_ROWS, MAX_ROWS - 1, []]);
    drawn.set(`/lines/${MAX_ROWS}`, { id: 'more', amount: 1 });
    expect([drawn.props.lines.length, drawn.props.title, await drawn.codes()]).toEqual([0, 'T', ['RECURSION_LIMIT_EXCEEDED root']]);
    drawn.set('/lines', lines(MAX_ROWS));
    expect(drawn.props.lines).toHaveLength(MAX_ROWS);
  });

  it('count in a list inside a row as well, and a row that was sent and is no row counts too', async () => {
    const steps = Array.from({ length: 100 }, () => ({ text: 'done' }));
    // Each line is a row, and so is each of its steps.
    const fits = sheet({ lines: { '@path': '/lines' } }, { lines: lines(99, { steps }) });
    expect([fits.props.lines.length, fits.props.lines[98]!.steps!.length, await fits.codes()]).toEqual([99, 100, []]);
    const over = sheet({ lines: { '@path': '/lines' } }, { lines: lines(100, { steps }) });
    expect([over.props.lines.length, await over.codes()]).toEqual([0, ['RECURSION_LIMIT_EXCEEDED root']]);
    const holes = sheet({ lines: { '@path': '/lines' } }, { lines: [...lines(MAX_ROWS - 1), 'no row', 'no row'] });
    expect([holes.props.lines.length, await holes.codes()]).toEqual([0, ['RECURSION_LIMIT_EXCEEDED root']]);
  });
});

describe('what a list brings to its type', () => {
  it('is work of the drawing, a value for each entry: a list of a million is not walked, and one that fits is', async () => {
    // Nothing in it is text that counts for much, and no row of a list: only the work is over.
    const drawn = sheet({ tags: { '@path': '/tags' } }, { tags: Array.from({ length: 1_000_000 }, () => '') });
    expect([drawn.props.tags, await drawn.codes()]).toEqual([[], ['RECURSION_LIMIT_EXCEEDED root']]);
    const fits = sheet({ tags: { '@path': '/tags' } }, { tags: Array.from({ length: 400_000 }, () => '') });
    expect([fits.props.tags!.length, await fits.codes()]).toEqual([400_000, []]);
  });
});

describe('a setting that meets a limit of the drawing while it is resolved', () => {
  /** A component written by hand, whose one setting is a list of texts that may each be bound. */
  function loose(items: unknown[], dataModel: object) {
    const id = 'https://example.com/catalogs/loose/v1/catalog.json';
    const described = { catalogId: id, protocolVersion: '1.0', components: { Loose: { type: 'object', properties: { component: { const: 'Loose' }, items: { type: 'array', items: { $ref: 'common_types.json#/$defs/DynamicString' } }, note: { $ref: 'common_types.json#/$defs/DynamicString' } }, required: ['component'] } } };
    const { table } = catalogFromDocument(described).components.Loose!;
    const seen: { items?: () => unknown; note?: () => unknown } = {};
    const impl: ComponentImplementation = { render(context) { Object.assign(seen, { items: context.prop('items'), note: context.prop('note') }); return h('i', null, () => String((seen.items!() as unknown[] | undefined)?.length), () => String(seen.note!())); } };
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [createCatalog({ id, schema: table.schema, components: { Loose: { at: table.at, impl } }, document: async () => described })] });
    const reports: A2uiReport[] = [];
    processor.onReport(report => reports.push(report));
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: id, dataModel, components: [{ id: 'root', component: 'Loose', items, note: { '@path': '/note' } }] } });
    if (processor.surface('s') === undefined) throw new Error(JSON.stringify(reports));
    mountSurface(processor.surface('s')!, document.body);
    return { seen, reports, set: (path: string, value: unknown) => processor.processMessages({ version: '1.0', updateDataModel: { surfaceId: 's', path, value } }) };
  }

  it('is absent as a whole, and never the part of it that was resolved before', async () => {
    const binding = { '@path': '/tag' };
    const few = loose(Array.from({ length: 1000 }, () => binding), { tag: 'a', note: 'n' });
    expect([(few.seen.items!() as unknown[]).length, few.seen.note!(), few.reports]).toEqual([1000, 'n', []]);
    // A list of 600,000 bindings: with the list itself that is more than the million values of one drawing.
    const drawn = loose(Array.from({ length: 600_000 }, () => binding), { tag: 'a', note: 'n' });
    await null;
    expect([drawn.seen.items!(), drawn.reports.map(({ code, componentId }) => `${code} ${componentId}`)]).toEqual([undefined, ['RECURSION_LIMIT_EXCEEDED root']]);
    // What comes after it in the same drawing is left out too, because there is no work left for it. It read nothing, so
    // a write to the data does not wake it: the report asks for a paint that one drawing can do.
    expect(drawn.seen.note!()).toBeUndefined();
    await new Promise(next => setTimeout(next));
    drawn.set('/note', 'later');
    expect(drawn.seen.note!()).toBeUndefined();
  });
});
