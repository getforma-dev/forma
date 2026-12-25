// What a page tells the agent about itself: what it can draw, and the data of its surfaces.
import type { CatalogDefinition, RendererCapabilities, RendererDataModel } from '../generated/types.js';
import type { Catalog } from './catalog.js';
import { copyJson, isObject } from './json.js';
import type { SurfaceModel } from './surface.js';

/**
 * The standard's `a2uiRendererCapabilities`: the ids of the catalogs, preferred first. With `inline` also the document
 * of each catalog that has one, which is loaded for this and not before. One that does not load is left out, because
 * its id says enough to an agent that has it, and `failed` hears why.
 */
export async function rendererCapabilities(catalogs: readonly Catalog[], inline: boolean, failed: (error: unknown) => void): Promise<RendererCapabilities> {
  const supportedCatalogIds = catalogs.map(({ id }) => id);
  if (!inline) return { '1.0': { supportedCatalogIds } };
  const documents = await Promise.all(catalogs.map(async catalog => {
    try {
      return await catalog.document?.();
    } catch (error) {
      failed(error);
      return undefined;
    }
  }));
  return { '1.0': { supportedCatalogIds, inlineCatalogs: documents.filter(isObject) as unknown as CatalogDefinition[] } };
}

/**
 * The standard's `a2uiRendererDataModel`: a copy of the data of each surface that was created with `sendDataModel`, and
 * of no other (AS-15). Undefined without such a surface.
 */
export function rendererDataModel(surfaces: readonly SurfaceModel[]): RendererDataModel | undefined {
  const returned = surfaces.flatMap(({ id, sendDataModel, dataModel }) => {
    const data = sendDataModel ? copyJson(dataModel.get('/')) : undefined;
    // The standard has an object for the data of a surface, and an agent refuses the whole for anything else.
    return isObject(data) ? [[id, data] as const] : [];
  });
  return returned.length === 0 ? undefined : { version: '1.0', surfaces: Object.fromEntries(returned) };
}
