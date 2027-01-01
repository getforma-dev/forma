import { describe, expect, it, vi } from 'vitest';
import { MessageProcessor, type Catalog } from '../../src/engine.js';
import { CATALOG, start } from './support.js';

const catalog = (id: string, more: Partial<Catalog> = {}): Catalog => ({ ...CATALOG, id, ...more });
const documentOf = (id: string) => ({ catalogId: id, protocolVersion: '1.0' });

describe('the capabilities report', () => {
  it('the report lists the catalogs in order of preference', async () => {
    const processor = new MessageProcessor({ catalogs: [catalog('urn:b'), catalog('urn:a'), catalog('urn:b'), catalog('urn:c')] });
    expect(await processor.getRendererCapabilities()).toEqual({ '1.0': { supportedCatalogIds: ['urn:b', 'urn:a', 'urn:c'] } });
    expect(await new MessageProcessor({ catalogs: [] }).getRendererCapabilities()).toEqual({ '1.0': { supportedCatalogIds: [] } });
  });

  it('loads the documents only when it is asked for them, and leaves out what a catalog does not have', async () => {
    const document = vi.fn(() => Promise.resolve(documentOf('urn:a')));
    const processor = new MessageProcessor({ catalogs: [catalog('urn:a', { document }), catalog('urn:b')] });
    await processor.getRendererCapabilities();
    await processor.getRendererCapabilities({ includeInlineCatalogs: false });
    expect(document).not.toHaveBeenCalled();
    expect(await processor.getRendererCapabilities({ includeInlineCatalogs: true })).toEqual({ '1.0': { supportedCatalogIds: ['urn:a', 'urn:b'], inlineCatalogs: [documentOf('urn:a')] } });
    expect(document).toHaveBeenCalledTimes(1);
  });

  it('a document that does not load costs its description and nothing else', async () => {
    const lost = new Error('the chunk is gone');
    const { processor, reports } = start({ catalogs: [
      catalog('urn:late', { document: () => Promise.reject(lost) }), catalog('urn:throws', { document: () => { throw lost; } }),
      catalog('urn:text', { document: () => Promise.resolve('no document') }), catalog('urn:a', { document: () => Promise.resolve(documentOf('urn:a')) }),
    ] });
    expect(await processor.getRendererCapabilities({ includeInlineCatalogs: true })).toEqual({ '1.0': { supportedCatalogIds: ['urn:late', 'urn:throws', 'urn:text', 'urn:a'], inlineCatalogs: [documentOf('urn:a')] } });
    // For the page's own log. The agent does not hear of it.
    expect(reports).toMatchObject([{ origin: 'host', detail: lost }, { origin: 'host', detail: lost }]);
  });
});
