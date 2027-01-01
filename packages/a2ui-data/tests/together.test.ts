// The two catalogs in one surface, as the gallery has them: every entry is drawn, and nothing is reported.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MessageProcessor, renderSurfaces, type A2uiReport, type ComponentImplementation } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import { afterEach, expect, it } from 'vitest';
import { dataCatalog } from '../src/index.js';

afterEach(() => document.body.replaceChildren());
interface Entry { readonly id: string; readonly messages: readonly object[] }
const { entries } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../gallery/gallery.json'), 'utf8')) as { entries: Entry[] };

it('every entry of the gallery is drawn without a report, alone and beside the components of the Basic Catalog', async () => {
  for (const { id, messages } of entries) {
    const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog, dataCatalog], locale: 'en-US', timeZone: 'UTC' });
    const reports: A2uiReport[] = [];
    processor.onReport(report => reports.push(report));
    renderSurfaces(processor, document.body);
    processor.processMessages(messages);
    processor.complete();
    await null;
    expect(reports.map(({ code, message }) => `${code} ${message}`), id).toEqual([]);
    expect(document.querySelectorAll('.a2ui-figure, .a2ui-table').length, id).toBeGreaterThan(0);
    document.body.replaceChildren();
  }
  const together = entries.find(({ id }) => id === 'together');
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog, dataCatalog], locale: 'en-US', timeZone: 'UTC' });
  renderSurfaces(processor, document.body);
  processor.processMessages(together?.messages);
  expect([...document.querySelectorAll('.a2ui-figure-number > .a2ui-said')].map(said => said.textContent)).toEqual(['48,210', '12']);
  expect(document.querySelectorAll('.a2ui-column .a2ui-table tbody tr')).toHaveLength(5);
});
