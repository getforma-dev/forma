import { expect, it } from 'vitest';
import { createSurfaceBridge } from '../../src/ag-ui.js';
import { create, data, remove, start } from './support.js';

it("a request carries a data model only for a surface created with sendDataModel, and only that surface's", async () => {
  const { processor, reports } = start();
  const request = async (): Promise<unknown> => {
    const { forwardedProps } = await createSurfaceBridge(processor).input();
    return (forwardedProps as { forma: { a2ui: { a2uiRendererDataModel?: unknown } } }).forma.a2ui.a2uiRendererDataModel;
  };
  expect(await request()).toBeUndefined();
  processor.processMessages([
    create('form', { sendDataModel: true, dataModel: { note: '' } }), create('empty', { sendDataModel: true }),
    create('report', { dataModel: { secret: 1 } }), create('refused', { sendDataModel: false, dataModel: { secret: 2 } }),
  ]);
  // What a person types is written as this is.
  processor.surface('form')?.dataModel.set('/note', 'typed');
  expect(await request()).toEqual({ version: '1.0', surfaces: { form: { note: 'typed' }, empty: {} } });

  processor.processMessages([remove('form'), remove('empty')]);
  expect(await request()).toBeUndefined();
  expect(reports).toEqual([]);
});

it('gives a copy, which later typing does not change', () => {
  const { processor } = start();
  processor.processMessages(create('form', { sendDataModel: true, dataModel: { lines: [{ note: 'a' }] } }));
  const sent = processor.getRendererDataModel();
  processor.surface('form')?.dataModel.set('/lines/0/note', 'b');
  expect(sent?.surfaces).toEqual({ form: { lines: [{ note: 'a' }] } });
});

it('leaves out data that is no object, which would cost the others too', () => {
  const { processor } = start();
  processor.processMessages([create('list', { sendDataModel: true }), data('/', [1], 'list'), create('text', { sendDataModel: true }), data('/', 'x', 'text'), create('form', { sendDataModel: true })]);
  expect(processor.surface('list')?.dataModel.get('/')).toEqual([1]);
  expect(processor.getRendererDataModel()?.surfaces).toEqual({ form: {} });
});
